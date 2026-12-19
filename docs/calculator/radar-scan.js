const historyCache = new Map();
function seekerEntry(
  age,
  delay,
  inertial,
  valid,
  relative,
  heading,
  threshold,
  limit,
) {
  const f = Math.fround;
  if (f(age) <= f(delay)) return false;
  if (!inertial || !valid) return true;
  const [x, y, z] = relative.map(f);
  const sq = (v) => f(v * v);
  const distance = f(f(sq(z) + sq(y)) + sq(x));
  const along = f(
    f(z * f(heading[2])) + f(f(y * f(heading[1])) + f(x * f(heading[0]))),
  );
  return (
    f(Math.abs(along) * along) > f(f(threshold) * distance) &&
    distance < sq(f(limit))
  );
}
const flightStep = 0.05;
const pointM = (u) => [u.x * 1000, u.y * 1000, u.z * 1000];
const speedM = (u) => {
  const angle = (u.course ?? u.h) * D;
  return [u.v * sin(angle), u.climb || 0, u.v * cos(angle)];
};
const difference = (a, b) => a.map((x, k) => x - b[k]);
const advance = (p, v, t) => p.map((x, k) => x + v[k] * t);
function simulateSortie(i, j, round, history, plan, model, scene) {
  const pair = scene?.pair ?? units,
    end = scene?.duration ?? horizon,
    a = pair[i],
    b = pair[j],
    tx = radar(a),
    cfg = round.seeker ?? {};
  const manual = !round.seeker;
  const optical = round.kind === "ir",
    passive = round.kind === "radar_semi_active";
  const events = [],
    frames = [];
  const record = (t, label) => events.push({ t, i, j, label });
  const result = { i, j, events, frames, round, launch: null, optical, manual };
  if (a.team === b.team || catalog[b.t].ground) {
    record(0, "需要对方空中目标");
    return result;
  }
  if (!manual && !optical && (!tx?.track || a.off)) {
    record(0, a.off ? "雷达静默" : "当前模式未接入跟踪");
    return result;
  }
  const env = scene?.env ?? surfaceSettings();
  const within = (u, v, capturing = false) => {
    const m = sample(u, v, scene?.method ?? method(), 0, env);
    if (optical) {
      const angle =
        Math.acos(clamp(cos(m.bearing * D) * cos(m.elevation * D), -1, 1)) / D;
      return (
        angle <= cfg.acquire && m.dist * 1000 <= (cfg.distance ?? cfg.range)
      );
    }
    if (capturing && tx.acm && hypot(m.bearing, m.elevation) > tx.acm[0])
      return false;
    const stage = tx.stt || tx;
    return (
      m.bearing >= tx.limits[0] &&
      m.bearing <= tx.limits[1] &&
      m.elevation >= tx.elevation[0] &&
      m.elevation <= tx.elevation[1] &&
      m.dist * 1000 >= (stage.rangeMinM ?? 0) &&
      m.dist * 1000 <= min(m.reach * 1000, stage.rangeMaxM ?? Infinity)
    );
  };
  const coast = optical ? 0 : (tx?.coast ?? 0);
  let lockStart = null,
    lastTrack = -Infinity,
    attempt = 0,
    phase = "搜索";
  const transition = (t, next) => {
    if (phase !== next) {
      phase = next;
      record(t, next);
    }
  };
  record(
    0,
    manual ? "仅自由飞行 · 未输入指令" : optical ? "红外搜索" : "雷达搜索",
  );
  let start = 0;
  for (let n = 0; n * flightStep <= end; n++) {
    const t = n * flightStep;
    if (manual) {
      if (t < plan.earliest) continue;
      start = t;
      result.launch = t;
      break;
    }
    let hit = false;
    while (attempt < history.length && history[attempt].t <= t) {
      hit ||= history[attempt].hit;
      attempt++;
    }
    if (!optical && lockStart == null && !hit) continue;
    const u = at(a, t),
      v = at(b, t);
    const visible = within(u, v, lockStart == null);
    if (!visible) {
      if (lockStart != null) {
        if (t - lastTrack <= coast && !optical) transition(t, "载机外推");
        else {
          transition(t, "捕获中止 · 返回搜索");
          lockStart = null;
        }
      }
      continue;
    }
    if (lockStart == null) {
      if (!optical && !hit) continue;
      lockStart = t;
      transition(t, optical ? "热源候选" : "扫中 · 开始捕获");
    }
    lastTrack = t;
    const ready = lockStart + (optical ? 0 : (tx.acquire ?? flightStep));
    if (t + 1e-8 < ready) continue;
    transition(t, optical ? "红外捕获" : "载机锁定");
    if (t + 1e-8 < max(plan.earliest, cfg.warm, ready)) continue;
    const range = hypot(...difference(pointM(v), pointM(u)));
    if (
      !optical &&
      (!cfg.afterLaunch || passive) &&
      range > (cfg.distance ?? cfg.range ?? Infinity)
    )
      continue;
    start = t;
    result.launch = t;
    break;
  }
  if (result.launch == null) {
    record(end, "窗口结束 · 未发射");
    return result;
  }
  let p = pointM(at(a, start));
  const initial = difference(pointM(at(b, start)), p);
  if (hypot(...initial) < 1) {
    result.launch = null;
    record(start, "位置重合 · 取消");
    return result;
  }
  if (plan.launchOnly) return result;
  const launch = at(a, start);
  const carrier = speedM(launch);
  const theta = launch.pitch || 0;
  const nose = [
    sin(launch.h * D) * cos(theta),
    sin(theta),
    cos(launch.h * D) * cos(theta),
  ];
  let velocity = advance(carrier, nose, round.flight.start);
  let traveled = 0,
    engine = "",
    lofting = false,
    loftClosed = plan.loft === false,
    armed = false,
    steering = false;
  record(start, "发射 · " + round.name);
  let sensor = manual ? "非自导" : "待捕获",
    channel = "",
    lastSeen = -Infinity,
    lastUpdate = start;
  let measured = pointM(at(b, start)),
    motion = speedM(at(b, start)),
    everLocked = false;
  let entered = optical,
    closest = Infinity,
    closestAt = 0,
    approached = false;
  const threshold = cos(cfg.acquire * D) ** 2;
  const fuse = round.flight.fuse;
  for (let n = 0; start + n * flightStep <= end; n++) {
    const age = n * flightStep,
      t = start + age;
    const target = at(b, t),
      truth = pointM(target),
      actualSpeed = speedM(target);
    const rel = difference(truth, p),
      geom = model.encounterGeometry(rel, actualSpeed, velocity);
    const range = geom.rangeM;
    const speed = hypot(...velocity);
    const heading = speed > 1e-6 ? velocity.map((x) => x / speed) : nose;
    const motor = model.motorAt(round, age);
    if (motor.phase !== engine) {
      engine = motor.phase;
      record(t, engine);
    }
    if (fuse && !armed && age >= fuse[0] && traveled >= fuse[2]) {
      armed = true;
      record(t, "近炸窗开启");
    }
    const interrupt = age >= plan.cutAge && age < plan.cutAge + plan.length;
    const muted = interrupt && ["carrier", "both"].includes(plan.cut);
    const blind = interrupt && ["seeker", "both"].includes(plan.cut);
    let support = false;
    if (!manual && !optical) {
      if (
        !muted &&
        within(at(a, t), target, t - lastTrack > coast + flightStep + 1e-7)
      ) {
        if (t - lastTrack > coast + flightStep + 1e-7) {
          while (
            attempt < history.length &&
            history[attempt].t < t - flightStep
          )
            attempt++;
          const next = history[attempt];
          support = !!(next?.hit && next.t <= t);
        } else support = true;
      }
      if (support) lastTrack = t;
      transition(
        t,
        support ? "载机锁定" : t - lastTrack <= coast ? "载机外推" : "载机脱锁",
      );
    }
    const angle =
      Math.acos(
        clamp(
          geom.los.reduce((s, x, k) => s + x * heading[k], 0),
          -1,
          1,
        ),
      ) / D;
    if (
      !manual &&
      !entered &&
      seekerEntry(
        age,
        cfg.lock,
        round.inertial,
        true,
        rel,
        heading,
        threshold,
        cfg.distance ?? Infinity,
      )
    ) {
      entered = true;
      record(t, "弹上搜索开启");
    }
    const rangeLimit = cfg.range;
    const inView =
      angle <= (sensor === "锁定" ? cfg.limit : cfg.acquire) &&
      range <= (rangeLimit ?? Infinity) &&
      geom.losRateDegS <= (cfg.rate ?? Infinity);
    const sees =
      entered &&
      (sensor !== "脱锁" || cfg.reacquire) &&
      !blind &&
      age < cfg.life &&
      inView &&
      (!passive || support);
    if (sees) lastSeen = t;
    const next = manual
      ? "非自导"
      : sees
        ? "锁定"
        : !everLocked
          ? "待捕获"
          : t - lastSeen <= cfg.prolong
            ? "记忆"
            : "脱锁";
    if (next !== sensor) {
      const reason = blind
        ? "人工中断"
        : passive && !support
          ? "照射中断"
          : age >= cfg.life
            ? "工作时间结束"
            : "超出观测窗";
      record(
        t,
        next === "锁定"
          ? everLocked
            ? "弹上重捕"
            : "弹上锁定"
          : "弹上" + next + " · " + reason,
      );
      sensor = next;
    }
    everLocked ||= sees;
    const link = round.link && support;
    const mode = sees
      ? optical
        ? "红外"
        : passive
          ? "半主动"
          : "主动雷达"
      : link
        ? "数据链"
        : sensor === "记忆"
          ? "短时外推"
          : round.inertial
            ? "惯导外推"
            : "无修正";
    if (mode !== channel) {
      channel = mode;
      record(t, "制导 · " + mode);
    }
    if (sees || link) {
      measured = truth;
      motion = actualSpeed;
      lastUpdate = t;
    }
    const estimate = advance(measured, motion, t - lastUpdate);
    const predicted = model.encounterGeometry(
      difference(estimate, p),
      motion,
      velocity,
    );
    const command = manual
      ? { gain: 0, acceleration: [0, 0, 0] }
      : model.guidanceCommand(round.profile, predicted, velocity, age);
    if (geom.closingMps > 0) approached = true;
    if (range < closest) {
      closest = range;
      closestAt = t;
    }
    frames.push({
      t,
      p,
      range,
      phase,
      sensor,
      channel,
      muted,
      speed,
      mass: motor.mass,
      engine,
      armed,
      burning: motor.force > 0,
      guide: command.gain > 0 && mode !== "无修正",
    });
    if (
      age >= round.life ||
      p[1] < env.floor ||
      (!manual && !sees && !link && t - lastUpdate > cfg.breakTime)
    ) {
      record(
        t,
        age >= round.life
          ? "寿命结束"
          : p[1] < env.floor
            ? "到达地面"
            : "连续失去观测超时",
      );
      break;
    }
    if (approached && t - closestAt > 0.25 && geom.closingMps < 0) {
      record(
        t,
        "交会结束 · 最近 " +
          closest.toFixed(1) +
          " m" +
          (fuse ? " · 未触发近炸" : " · 无近炸配置"),
      );
      break;
    }
    const dt = min(flightStep, end - t, round.life - age);
    if (dt < 1e-8) break;
    const guided = frames.at(-1).guide;
    if (guided !== steering) {
      steering = guided;
      record(t, guided ? "制导修正生效" : "暂停修正");
    }
    const nextFrame = model.advanceFlight(
      round,
      p,
      velocity,
      age,
      dt,
      guided ? command : { acceleration: [0, 0, 0], gain: 0 },
      difference(estimate, p),
      predicted,
      !loftClosed,
      nose,
    );
    if (nextFrame.climbing !== lofting) {
      if (lofting) loftClosed = true;
      lofting = nextFrame.climbing;
      record(t, lofting ? "跃升" : "退出跃升");
    }
    frames.at(-1).loft = lofting;
    const endRel = difference(pointM(at(b, t + dt)), nextFrame.p);
    const pass = model.passWindow(
      rel,
      endRel,
      age,
      dt,
      traveled,
      nextFrame.travel,
      fuse,
    );
    if (pass.miss < closest) {
      closest = pass.miss;
      closestAt = t + dt * pass.nearest;
    }
    if (pass.contact !== null) {
      const eventTime = t + dt * pass.contact;
      const hit = advance(p, difference(nextFrame.p, p), pass.contact);
      const separation = hypot(...difference(pointM(at(b, eventTime)), hit));
      if (!armed) record(eventTime, "近炸窗开启");
      result.proximity = eventTime;
      record(eventTime, "近炸候选 · " + separation.toFixed(1) + " m · 未判伤");
      frames.push({
        ...frames.at(-1),
        p: hit,
        t: eventTime,
        range: separation,
        armed: true,
        terminal: true,
      });
      break;
    }
    traveled += nextFrame.travel;
    velocity = nextFrame.v;
    p = nextFrame.p;
  }
  if (
    frames.at(-1)?.t + flightStep > end &&
    !result.proximity &&
    events.at(-1)?.t < end
  )
    record(end, "到达时间轴末端");
  return result;
}
let combatKit,
  shotReplay = null,
  shotContext,
  shotPair,
  shotIndex = -1;
const shotInputs = ["fireTime", "flightPath", "cutType", "cutAge", "cutLength"];
function clearReplay() {
  if (shotReplay) $("shotHint").textContent = "参数已更改，请重新执行交战。";
  shotReplay = null;
  shotIndex = -1;
  $("markResult").replaceChildren();
  $("shotHud").replaceChildren();
  $("shotEvents").replaceChildren();
  $("nextShot").disabled = true;
  dirty = true;
}
function syncRounds() {
  if (!combatKit) return;
  const key = [sel, obs, units[sel].t, units[obs].t].join("/");
  if (shotPair === key) return;
  shotPair = key;
  clearReplay();
  const fields = [sel, obs].map((i, n) => {
    const u = units[i],
      d = catalog[u.t];
    const box = document.createElement("select");
    box.id = "shot" + n;
    const rounds = combatKit.rounds.filter((r) => r.aircraft.includes(d.code));
    for (const r of rounds) box.add(new Option(r.name + " · " + r.tag, r.id));
    box.add(new Option(rounds.length ? "不发射" : "未选自导弹", ""));
    for (const r of combatKit.manual.filter((r) =>
      r.aircraft.includes(d.code),
    )) {
      const opt = new Option(r.name + " · 自由飞行", r.id);
      box.add(opt);
    }
    box.disabled = !rounds.length && box.length === 1;
    if (
      u.weapon != null &&
      (u.weapon === "" || rounds.some((r) => r.id === u.weapon))
    )
      box.value = u.weapon;
    box.onchange = () => {
      u.weapon = box.value;
      clearReplay();
    };
    const label = document.createElement("label");
    label.textContent = letter(i) + " → " + letter(n ? sel : obs);
    label.style.color = colors[i];
    label.append(box);
    return label;
  });
  $("armament").replaceChildren(...fields);
  $("runShot").disabled = fields.every(
    (f) => !Array.from(f.lastChild.options).some((o) => o.value && !o.disabled),
  );
  $("shotHint").textContent = "各一发 · 继承载机速度，分段推进。点事件回看。";
}
async function loadCombat() {
  try {
    const [data, model] =
      window.localEncounter ??
      (await Promise.all([
        fetch("./radar-data.json", { cache: "no-cache" }).then((r) => r.json()),
        import("./air-model.mjs"),
      ]));
    const profiles = new Map(data.weapons.map((r) => [r.id, r]));
    const kinds = { radar_active: "ARH", radar_semi_active: "SARH", ir: "IR" };
    const rounds = data.inventory
      .filter((r) => r.seeker && kinds[r.kind])
      .map((r) => ({
        ...r,
        profile: r.optical ?? profiles.get(r.id),
        tag: kinds[r.kind],
      }));
    if (!rounds.length || !model.guidanceModulation) throw Error("version");
    rounds.sort(
      (a, b) =>
        Number(!!a.optical) - Number(!!b.optical) ||
        Number(a.id.includes("_default")) - Number(b.id.includes("_default")),
    );
    combatKit = {
      rounds,
      model,
      manual: data.inventory
        .filter((r) => !r.seeker)
        .map((r) => ({ ...r, tag: "自由" })),
    };
    syncRounds();
    dirty = true;
  } catch {
    $("shotHint").textContent =
      "空空弹数据未加载，请刷新或使用新版离线包。雷达扫描仍可用。";
  }
}
function executeShots() {
  if (!combatKit) return;
  for (const id of shotInputs)
    if (id !== "cutType" && (!$(id).value || !$(id).checkValidity())) {
      $(id).reportValidity();
      $("shotHint").textContent = "请检查输入范围";
      return;
    }
  if (routing) setRouting(false);
  clearReplay();
  syncRounds();
  const plan = {
    earliest: +$("fireTime").value,
    loft: $("flightPath").value !== "flat",
    cut: $("cutType").value,
    cutAge: +$("cutAge").value,
    length: +$("cutLength").value,
  };
  const tracks = [];
  for (const [n, i, j] of [
    [0, sel, obs],
    [1, obs, sel],
  ]) {
    const r = combatKit.rounds
      .concat(combatKit.manual)
      .find((r) => r.id === $("shot" + n).value);
    if (!r) continue;
    const a = units[i],
      b = units[j],
      history = trace(i, j, observe(a, b, method(), 0)).history;
    tracks.push(simulateSortie(i, j, r, history, plan, combatKit.model));
  }
  if (!tracks.length) {
    $("shotHint").textContent = "请选择至少一枚适配弹";
    return;
  }
  const events = tracks
    .flatMap((track) => track.events)
    .sort((a, b) => a.t - b.t);
  shotReplay = { tracks, events };
  shotContext = scenarioKey();
  $("shotEvents").replaceChildren(
    ...events.map((event) => {
      const button = document.createElement("button");
      button.textContent =
        event.t.toFixed(2) +
        " s  " +
        letter(event.i) +
        " → " +
        letter(event.j) +
        "  " +
        event.label;
      button.style.color = colors[event.i];
      button.onclick = () => jumpShot(event.t);
      return button;
    }),
  );
  $("shotEvents").scrollTop = 0;
  $("nextShot").disabled = false;
  $("shotHint").textContent =
    tracks.filter((s) => s.launch != null).length +
    " 发 · " +
    events.length +
    " 条事件 · 近炸候选 " +
    tracks.filter((x) => x.proximity != null).length +
    " · 未判伤";
  time = 0;
  playing = true;
  dirty = true;
}
function compareMarks() {
  const box = $("markResult");
  if (!shotReplay) {
    box.textContent = "先执行交战，再对照回放。";
    return;
  }
  const rows = $("replayMarks").value.trim().split(/\r?\n/);
  const used = new Set();
  const labels = new Map([
    ["锁定", "弹上锁定"],
    ["脱锁", "弹上脱锁"],
    ["重捕", "弹上重捕"],
    ["命中", "近炸候选"],
    ["未命中", "近炸候选"],
  ]);
  const lines = rows.map((row, index) => {
    const parts = row.split(/[,，]/).map((x) => x.trim());
    const [unit, seconds, kind] = parts;
    const track = shotReplay.tracks.find(
      (s) => letter(s.i) === unit?.toUpperCase(),
    );
    const age = Number(seconds);
    const key = labels.get(kind);
    if (
      parts.length !== 3 ||
      !seconds ||
      !Number.isFinite(age) ||
      age < 0 ||
      !track ||
      !key
    )
      return "第 " + (index + 1) + " 行格式或平台不符";
    const title = unit + " · " + track.round.name + " · " + kind + "  ";
    if (track.launch == null) return title + "未发射";
    if (age > horizon - track.launch) return title + "超出时间轴";
    const events = track.events.filter(
      (e) => e.label.startsWith(key) && !used.has(e),
    );
    const event = events.sort(
      (a, b) =>
        Math.abs(a.t - track.launch - age) - Math.abs(b.t - track.launch - age),
    )[0];
    if (!event)
      return title + (key === "近炸候选" ? "未见近炸候选" : "未见对应事件");
    used.add(event);
    const delta = event.t - track.launch - age;
    return (
      title +
      (key === "近炸候选" ? "近炸候选 " : "推演 ") +
      (delta >= 0 ? "+" : "") +
      delta.toFixed(2) +
      " s"
    );
  });
  box.textContent = lines.join("\n");
}
function jumpShot(t) {
  time = t;
  playing = false;
  dirty = true;
}
function currentShot(s) {
  if (s.launch == null || time < s.launch) return;
  if (s.proximity != null && time >= s.proximity) return;
  return s.frames[Math.floor((time - s.launch + 1e-8) / flightStep)];
}
function drawShots() {
  if (!shotReplay) return;
  const { tracks, events } = shotReplay;
  const index = events.findLastIndex((e) => e.t <= time);
  if (index !== shotIndex) {
    const list = $("shotEvents");
    list.children[shotIndex]?.classList.remove("current");
    const el = list.children[index];
    el?.classList.add("current");
    if (el && playing)
      list.scrollTop = el.offsetTop - list.firstElementChild.offsetTop - 55;
    shotIndex = index;
  }
  const lines = [];
  for (const s of tracks) {
    const f = currentShot(s),
      color = colors[s.i];
    const status = document.createElement("div");
    status.style.color = color;
    const event = s.events.findLast((e) => e.t <= time);
    status.textContent =
      letter(s.i) +
      " › " +
      letter(s.j) +
      "  " +
      (f
        ? (s.optical || s.manual ? "" : f.phase + " · ") +
          f.channel +
          " · " +
          f.sensor +
          (f.loft ? " · 跃升" : !f.guide ? " · 无修正" : "") +
          "  " +
          (f.range / 1000).toFixed(2) +
          " km · " +
          f.speed.toFixed(0) +
          " m/s · " +
          f.p[1].toFixed(0) +
          " m · " +
          f.engine
        : event?.label || "搜索");
    lines.push(status);
    if (s.launch == null || time < s.launch) continue;
    const points = [];
    const end = min(
      s.frames.length - 1,
      Math.floor((time - s.launch) / flightStep),
    );
    const projectShot = (p) => screen(p[0] / 1000, p[1] / 1000, p[2] / 1000);
    for (let n = 0; n < end; n += 4) points.push(projectShot(s.frames[n].p));
    const tip = projectShot(
      s.proximity != null && time >= s.proximity
        ? s.frames.at(-1).p
        : s.frames[end].p,
    );
    points.push(tip);
    if (points.length > 1) path(points, color + (f ? "ca" : "56"), false, 2);
    if (s.proximity != null && time >= s.proximity) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.arc(tip[0], tip[1], 7, 0, 2 * Math.PI);
      ctx.stroke();
    }
    if (!f) continue;
    if (!s.optical && !s.manual && f.phase === "载机锁定") {
      ctx.setLineDash([3, 4]);
      path([hits[s.i], hits[s.j]], color + "72", false, 1.5);
      ctx.setLineDash([]);
    }
    const prev = projectShot(s.frames[max(0, end - 1)].p);
    const [x, y] = tip;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(atan2(y - prev[1], x - prev[0]));
    ctx.fillStyle = color;
    ctx.shadowBlur = 7;
    ctx.shadowColor = color;
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(-6, -2);
    ctx.lineTo(-10, -5);
    ctx.lineTo(-9, 5);
    ctx.lineTo(-6, 2);
    ctx.fill();
    if (f.burning) {
      ctx.fillStyle = "#ffc665";
      ctx.fillRect(-16, -1, 7, 2);
    }
    ctx.restore();
    if (x >= 0 && x <= W && y >= 0 && y <= H)
      textAt(
        s.round.tag + " · " + (time - s.launch).toFixed(1) + "s",
        clamp(x + 8, 2, W - 88),
        clamp(y + (s.i === sel ? -24 : 28), 15, H - 6),
        color,
      );
  }
  $("shotHud").replaceChildren(...lines);
}
function surfaceSettings() {
  return { floor: +$("terrain").value, surface: $("surface").checked };
}
function response(tx, target, m, env, t) {
  const { agl, echo, offset } = m.path ?? reflection(tx, target, env);
  const clutter = tx.clutter && (m.slope ?? m.elevation) < 0 ? env.clutter : 0;
  const pulse =
    env.interference && t >= env.start && t < env.start + env.duration
      ? env.interference
      : 0;
  const eligible = m.state === "扫中";
  const scatter =
    tx.clutter && (m.slope ?? m.elevation) < 0 && tx.scatter?.length
      ? scatterAt(tx.scatter, -(m.slope ?? m.elevation))
      : null;
  return { echo, offset, clutter, pulse, eligible, scatter, agl };
}
function scatterAt(points, angle) {
  let [x, y] = points[0];
  for (const [u, v] of points.slice(1)) {
    if (angle <= u) return y + (v - y) * clamp((angle - x) / (u - x), 0, 1);
    x = u;
    y = v;
  }
  return y;
}
function trial(index, seed) {
  let x = (Math.imul(index + 1024, 0x9e3779b1) ^ seed) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
function eventsFor(a, b, method, env, seed, duration = horizon) {
  const tx = radar(a),
    events = [];
  if (!tx || a.off) return events;
  const stride = tx.period / tx.bars;
  const start = a.phase * tx.period;
  let lastHit = -Infinity,
    hits = 0,
    attempts = 0,
    expected = 0,
    variance = 0;
  const memory =
    tx.memory ?? tx.period * radarGlobals.radarDetectedTargetActivityTimeMult;
  for (
    let n = Math.floor(start / stride);
    n * stride - start <= duration;
    n++
  ) {
    const begin = n * stride - start;
    let t = begin + stride / 2;
    const row = n % tx.bars;
    for (let k = 0; k < 4; k++) {
      const atTime = a.motion || b.motion ? clamp(t, 0, duration) : t;
      const u = at(a, atTime, true),
        v = at(b, atTime, true);
      const f = clamp(
        ((u.pitch
          ? sightLine(u, v, env).bearing
          : wrap(atan2(v.x - u.x, v.z - u.z) / D - u.h)) /
          tx.width +
          1) /
          2,
        0,
        1,
      );
      t = begin + sweepFraction(row, f) * stride;
    }
    if (t < 0 || t > duration) continue;
    const u = at(a, t),
      v = at(b, t),
      m = sample(u, v, method, t, env);
    if (
      !m.beam ||
      m.beam.row !== row ||
      Math.abs(wrap(m.beam.az - m.bearing)) > tx.beam[0]
    )
      continue;
    if (Math.abs(m.elevation - m.beam.elevation) > tx.beam[1]) continue;
    if (["模式外", "垂直重叠", "方位外"].includes(m.state)) continue;
    const conditions = response(tx, v, m, env, t);
    const hit =
      conditions.eligible &&
      trial(n, seed) >= conditions.pulse &&
      trial(n, seed ^ 0xa293) >= conditions.clutter;
    if (hit) {
      lastHit = t;
      hits++;
    }
    const pass = conditions.eligible
      ? (1 - conditions.clutter) * (1 - conditions.pulse)
      : 0;
    expected += pass;
    variance += pass * (1 - pass);
    attempts++;
    events.push({
      t,
      hit,
      hits,
      attempts,
      lastHit,
      reason: m.state,
      expected,
      variance,
      pass,
      until: lastHit + memory,
      ...conditions,
    });
  }
  return events;
}
function trace(i, j, m) {
  const tx = radar(units[i]);
  if (!m.beam)
    return { status: m.state, summary: "—", effects: "未发射", history: [] };
  const env = {
    floor: +$("terrain").value,
    surface: $("surface").checked,
    clutter: +$("clutter").value / 100,
    interference: +$("jam").value / 100,
    start: +$("start").value,
    duration: +$("duration").value,
  };
  const key = i + "-" + j;
  const sig = JSON.stringify([units[i], units[j], env, method(), horizon]);
  let entry = historyCache.get(key);
  if (entry?.sig !== sig) {
    entry = {
      sig,
      events: eventsFor(units[i], units[j], method(), env, 3197 + i * 97 + j),
    };
    historyCache.set(key, entry);
  }
  const history = entry.events;
  const last = history.findLast((e) => e.t <= time);
  const recent = last && time <= last.until;
  const status = !recent
    ? last?.hits
      ? "已超时"
      : "搜索"
    : !last.hit
      ? "保留推演"
      : tx.memory
        ? "TWS 候选"
        : "通过";
  const c = response(tx, units[j], m, env, time);
  const effects =
    [
      c.echo ? "多径区" : "",
      m.window?.main || m.window?.zero ? "凹口内" : "",
      tx.clutter && (m.slope ?? m.elevation) < 0 ? "地杂波" : "",
      c.pulse ? "干扰" : "",
    ]
      .filter(Boolean)
      .join(" · ") || (m.state === "速度外" ? "速度外" : "无标记");
  const summary = last ? last.hits + "/" + last.attempts : "未采样";
  return { status, summary, effects, history, last, current: c };
}
function drawEvents(forward, reverse) {
  const graph = $("events"),
    d = Math.min(2, devicePixelRatio);
  graph.width = Math.round(graph.clientWidth * d);
  graph.height = 44 * d;
  const c = graph.getContext("2d");
  c.scale(d, d);
  const w = graph.clientWidth,
    left = 39,
    scale = (w - left - 5) / horizon;
  if (+$("jam").value) {
    c.fillStyle = "#fcaa6233";
    c.fillRect(
      left + scale * +$("start").value,
      0,
      scale * +$("duration").value,
      44,
    );
  }
  for (const [row, info, i, j] of [
    [0, forward, sel, obs],
    [1, reverse, obs, sel],
  ]) {
    const y = row * 21 + 4;
    c.fillStyle = colors[i];
    c.font = "11px monospace";
    c.fillText(letter(i) + "→" + letter(j), 3, y + 10);
    c.fillStyle = "#1d2a36";
    c.fillRect(left, y + 5, w - left - 4, 2);
    for (const e of info.history) {
      c.globalAlpha = e.t <= time ? 1 : 0.48;
      c.fillStyle = e.hit ? colors[i] : "#89949e";
      c.fillRect(left + scale * e.t, y + (e.hit ? 0 : 4), 2, e.hit ? 13 : 5);
    }
    c.globalAlpha = 1;
  }
  for (const e of activeLog().rows) {
    c.fillStyle =
      e.type === "L"
        ? "#ffcd6b"
        : ["M", "D"].includes(e.type)
          ? "#f68574"
          : isTrial(e)
            ? "#c9fff5"
            : "#b39dec";
    c.fillRect(left + scale * e.t, 0, 3, 5);
  }
  c.fillStyle = "#ffffff";
  c.fillRect(left + scale * time, 0, 1.5, 44);
}
function measured() {
  const n = $("trials").valueAsNumber,
    k = $("positives").valueAsNumber;
  if (
    !Number.isSafeInteger(n) ||
    !Number.isSafeInteger(k) ||
    n <= 0 ||
    k < 0 ||
    k > n
  ) {
    $("measured").textContent =
      "填写同一机型、模式、场景的有效照射数及检出数（0 至总数）。";
    return;
  }
  $("measured").textContent = "实测 " + interval95(k, n);
}
function interval95(k, n) {
  const p = k / n,
    z = 1.96,
    h = 1 + (z * z) / n,
    mid = (p + (z * z) / (2 * n)) / h,
    err = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / h;
  const pct = (x) => (100 * clamp(x, 0, 1)).toFixed(1) + "%";
  return (
    pct(p) + " · 95% Wilson 区间 " + pct(mid - err) + " – " + pct(mid + err)
  );
}

const fieldLogs = new Map();
const blankLog = { rows: [], text: "" };
function scenarioKey() {
  return JSON.stringify([
    horizon,
    sel,
    obs,
    units[sel],
    units[obs],
    method(),
    ...["terrain", "clutter", "jam", "start", "duration"].map(
      (id) => $(id).value,
    ),
    $("surface").checked,
  ]);
}
function activeLog() {
  return fieldLogs.get(scenarioKey()) ?? blankLog;
}
const isTrial = (e) => ["H", "M", "L"].includes(e.type);
function populateCounts(rows) {
  const trials = rows.filter(isTrial);
  $("trials").value = trials.length || "";
  $("positives").value = trials.length
    ? trials.filter((r) => r.type !== "M").length
    : "";
  measured();
  const names = { N: "对照", C: "杂波", P: "多径", J: "干扰", X: "未分组" };
  const summary = [];
  if (trials.some((e) => e.group)) {
    const clean = trials.filter((e) => e.group === "N");
    const baseline = clean.filter((e) => e.type !== "M").length / clean.length;
    for (const [id, label] of Object.entries(names)) {
      const group = trials.filter((e) => (e.group || "X") === id);
      if (!group.length) continue;
      const k = group.filter((e) => e.type !== "M").length;
      summary.push(
        label +
          " " +
          k +
          "/" +
          group.length +
          " · " +
          interval95(k, group.length) +
          (clean.length && ["C", "P", "J"].includes(id)
            ? " · 相对对照 " +
              ((k / group.length - baseline) * 100).toFixed(1) +
              " 个百分点"
            : ""),
      );
    }
  }
  $("strata").textContent = summary.join("\n");
}
function applyLog(text) {
  const rows = [];
  for (const line of text.trim().split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = line
      .trim()
      .match(
        /^(\d+(?:\.\d+)?)\s*[,，\s]\s*([HMLAVDUR])(?:\s*[,，\s]\s*([NCPJ]))?$/i,
      );
    if (!match || +match[1] > horizon || +match[1] <= (rows.at(-1)?.t ?? -1)) {
      $("logState").textContent =
        "第 " + (rows.length + 1) + " 行格式或时间有误，原记录未变。";
      return;
    }
    rows.push({
      t: +match[1],
      type: match[2].toUpperCase(),
      group: match[3]?.toUpperCase(),
    });
  }
  if (rows.length) fieldLogs.set(scenarioKey(), { rows, text });
  else fieldLogs.delete(scenarioKey());
  populateCounts(rows);
  $("logState").textContent = rows.length
    ? "已载入 " + rows.length + " 条标记"
    : "已清空";
  dirty = true;
}
function observedState(rows, tx, t) {
  const i = rows.findLastIndex((e) => e.t <= t);
  if (i < 0 || !tx) return "暂无观测";
  const e = rows[i];
  const names = {
    A: "开始捕获",
    V: "画面有框",
    R: "TRK MEM",
    D: "失锁",
    U: "不可判读",
    L: "锁定",
    H: "检出",
    M: "漏检",
  };
  let status = names[e.type];
  let last = null,
    acquisition = null,
    first = null,
    delay = null,
    memoryAt = null,
    loss = null;
  for (let j = 0; j <= i; j++) {
    const r = rows[j];
    if (r.type === "R") memoryAt ??= r.t;
    if (r.type === "D" && memoryAt != null) loss = r.t - memoryAt;
    if (["U", "D", "A", "L", "H"].includes(r.type)) memoryAt = null;
    if (["U", "D", "A"].includes(r.type)) {
      last = null;
      acquisition = r.type === "A" ? r.t : null;
    }
    if (r.type === "L") {
      first ??= r.t;
      if (acquisition != null) delay = r.t - acquisition;
      acquisition = null;
    }
    if (r.type === "L" || r.type === "H") last = r;
  }
  const held = last?.type === "L" ? tx.coast : tx.memory;
  if (last && held != null && t - last.t > held) status += " · 已过配置时限";
  else if (e.type === "M" && last && held != null) status += " · 外推窗口";
  if (acquisition != null && tx.acquire && t - acquisition > tx.acquire)
    status += " · 已过一次捕获扫描";
  return (
    "最近观测 " +
    e.t +
    " s · " +
    status +
    (loss != null ? " · 最近 MEM 至失锁 " + loss.toFixed(2) + " s" : "") +
    (first != null ? " · 首次锁定 " + first + " s" : "") +
    (delay != null ? " · 上次捕获耗时 " + delay.toFixed(2) + " s" : "")
  );
}

function signalReport(tx, m, c, last) {
  if (!tx || !c) return "";
  const lines = [];
  for (const [name, sig] of [
    ["搜索", tx],
    ["复扫", tx.revisit],
    ["跟踪起始", tx.stt],
  ]) {
    if (!sig) continue;
    const v = velocityWindow(sig, m.closing, m.ground, m.slope ?? m.elevation);
    const tags = [name + " / " + sig.signal];
    if (sig.period && sig !== tx)
      tags.push((sig.period * 1000).toFixed(1) + " ms");
    if (sig.rangeMinM != null) tags.push("近界 " + sig.rangeMinM + " m");
    if (sig.notch > 0)
      tags.push(
        "主瓣 ±" +
          sig.notch / 2 +
          " m/s" +
          (m.elevation >= sig.elevationCap
            ? "（仰角外）"
            : v.main
              ? "（内）"
              : "（外）"),
      );
    if (sig.zero > 0)
      tags.push(
        "零速 ±" + sig.zero / 2 + " m/s" + (v.zero ? "（内）" : "（外）"),
      );
    if (sig.speedWidth > 0)
      tags.push("速度分辨单元 " + sig.speedWidth + " m/s");
    lines.push(tags.join(" · "));
  }
  if (!tx.groundMultipath) lines.push("当前信号明确关闭多径");
  else if (c.offset)
    lines.push(
      "离地 " +
        c.agl.toFixed(1) +
        " m · 回波高度下移 " +
        c.offset.toFixed(1) +
        " m",
    );
  if (last)
    lines.push(
      "人工丢失模型 · 预计通过 " +
        last.expected.toFixed(1) +
        "/" +
        last.attempts +
        " 次 · 标准差 " +
        Math.sqrt(last.variance).toFixed(1),
    );
  return lines.join("\n");
}
