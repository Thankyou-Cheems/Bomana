const $ = (id) => document.getElementById(id),
  canvas = $("scene"),
  ctx = canvas.getContext("2d");
const colors = [
  "#60e8d4",
  "#ff9576",
  "#88abff",
  "#f7d26d",
  "#c69aff",
  "#9cde75",
];
const letter = (i) =>
    i < 26 ? String.fromCharCode(65 + i) : "A" + String.fromCharCode(39 + i),
  name = (i) => letter(i) + " · " + catalog[units[i].t].name;
let units,
  sel,
  obs,
  playing = false,
  time = 0,
  rot = 0,
  tilt = 0.65,
  zoom = 1,
  W,
  H,
  S,
  cx,
  cz,
  drag,
  dirty = true,
  hits = [];
let horizon = 100,
  routing = false;
const capacity = 32;
const teams = ["#60e8d4", "#ff9576"];
const sceneOptions = [
  "terrain",
  "clutter",
  "jam",
  "start",
  "duration",
  "method",
];
function setSpan(n) {
  horizon = n;
  const options = $("span");
  options.querySelector("[data-clip]")?.remove();
  if (![100, 600, 1200].includes(n)) {
    const option = new Option(Number(n.toFixed(3)) + " 秒 · 复盘", n);
    option.dataset.clip = "";
    options.add(option);
  }
  options.value = n;
  $("time").max = n;
  $("start").max = n - 1;
  time = min(time, n);
  dirty = true;
}
function showRoute() {
  const u = units[sel],
    points = u.route || [];
  $("east").value = u.x.toFixed(2);
  $("north").value = u.z.toFixed(2);
  $("route").classList.toggle("on", routing);
  $("route").textContent = routing ? "结束绘制" : "绘制航线";
  $("undoPoint").disabled = $("clearRoute").disabled = !points.length;
  $("heading").disabled =
    $("turn").disabled =
    $("velocity").disabled =
      !!points.length;
  $("routeInfo").textContent = points.length
    ? points.length +
      " 个航点 · 末点 " +
      points.at(-1).sec.toFixed(1) +
      " s · 到达后沿末段航向飞行。速度与航向由航点决定。"
    : "起点坐标 · 航向 " + u.h + "° · " + u.v + " m/s";
  canvas.style.cursor = routing ? "crosshair" : "";
}
function setRouting(v) {
  routing = v;
  if (v) {
    playing = false;
    time = 0;
  }
  showRoute();
  dirty = true;
}
function appendPoint(x, y) {
  const u = units[sel],
    altitude = clamp(+$("pointY").value, 0, 20000) / 1000;
  const b = (y - H * 0.56 + S * altitude * cos(tilt)) / S / sin(tilt),
    a = (x - W / 2) / S;
  const p = {
    x: cx + a * cos(rot) + b * sin(rot),
    z: cz + a * sin(rot) - b * cos(rot),
    y: altitude,
  };
  const prev = u.route?.at(-1) || u;
  const distance = hypot(p.x - prev.x, p.z - prev.z);
  if (distance < 0.05 || !u.v) return notifyResult("请设置速度并拉开航点间距");
  p.sec = (prev.sec || 0) + (distance * 1000) / u.v;
  if (
    p.sec > 1200 ||
    max(Math.abs(p.x), Math.abs(p.z)) > 500 ||
    (u.route?.length || 0) >= 1500
  )
    return notifyResult("超出沙盘范围或 20 分钟时长");
  if (p.sec > horizon) setSpan(p.sec <= 600 ? 600 : 1200);
  (u.route ??= []).push(p);
  showRoute();
  dirty = true;
}
function moveRoute(u, x, z) {
  for (const p of u.route || []) {
    p.x += x - u.x;
    p.z += z - u.z;
  }
  u.x = x;
  u.z = z;
}
function snapshotScene() {
  return {
    version: 1,
    horizon,
    sel,
    obs,
    units: units.map(({ t, ...u }) => ({ ...u, code: catalog[t].code })),
    options: Object.fromEntries(sceneOptions.map((id) => [id, $(id).value])),
    surface: $("surface").checked,
    engagement: Object.fromEntries(shotInputs.map((id) => [id, $(id).value])),
  };
}
function loadScene(doc) {
  const within = (n, low, high) => Number.isFinite(n) && n >= low && n <= high;
  if (
    doc.version !== 1 ||
    !within(doc.horizon, 1, 1200) ||
    !Array.isArray(doc.units) ||
    !within(doc.units.length, 2, capacity)
  )
    throw Error("场景版本、时长或数量不对");
  const xyz = (p) =>
    within(p.x, -500, 500) &&
    within(p.z, -500, 500) &&
    within(p.y, 0, 20) &&
    (p.motion == null ||
      (Array.isArray(p.motion) &&
        p.motion.length === 6 &&
        p.motion.every((n) => within(n, -500, 500))));
  const additions = [];
  const next = doc.units.map((u, i) => {
    let t = catalog.findIndex((d) => d.code === u.code);
    if (t < 0) {
      const jet = jets.find((d) => d.code === u.code);
      if (!jet) throw Error("未识别机型");
      t =
        catalog.length +
        additions.push({ ...jet, shape: "generic", scans: [], ground: false }) -
        1;
    }
    const route = u.route ?? [];
    if (
      !xyz(u) ||
      ![0, 1].includes(u.team) ||
      !within(u.h, 0, 360) ||
      !within(u.v, 0, 1500) ||
      !within(u.phase, 0, 1) ||
      !Number.isInteger(u.mode) ||
      !within(u.mode, 0, max(0, (catalog[t]?.scans.length || 0) - 1)) ||
      !within(u.rcs, catalog[t]?.unknown ? 0 : 0.01, 1000) ||
      !Array.isArray(route) ||
      route.length > 1500 ||
      !route.every(
        (p, k) =>
          xyz(p) &&
          within(p.sec, 0, 1200) &&
          p.sec > (k ? route[k - 1].sec : 0),
      )
    )
      throw Error("检查平台 " + letter(i) + " 的坐标、时间与参数");
    return {
      t,
      x: u.x,
      y: u.y,
      z: u.z,
      h: u.h,
      v: u.v,
      phase: u.phase,
      rcs: u.rcs,
      mode: u.mode,
      team: u.team,
      off: !!u.off,
      motion: u.motion,
      weapon: typeof u.weapon === "string" ? u.weapon : undefined,
      route: route.map(({ x, y, z, sec, motion }) => ({
        x,
        y,
        z,
        sec,
        motion,
      })),
    };
  });
  catalog.push(...additions);
  units = next;
  sel = Number.isInteger(doc.sel) && units[doc.sel] ? doc.sel : 0;
  obs = Number.isInteger(doc.obs) && units[doc.obs] ? doc.obs : 1;
  setSpan(doc.horizon);
  for (const id of sceneOptions)
    if (doc.options?.[id] != null) $(id).value = doc.options[id];
  if (!$("method").value) $("method").value = "client";
  $("surface").checked = doc.surface !== false;
  for (const id of shotInputs)
    if (doc.engagement?.[id] != null) $(id).value = doc.engagement[id];
  $("flightPath").value =
    doc.engagement?.flightPath === "flat" ? "flat" : "auto";
  shotPair = null;
  clearReplay();
  beginScene();
}
function beginScene() {
  shotPair = null;
  clearReplay();
  time = 0;
  playing = false;
  routing = false;
  zoom = 1;
  tilt = Math.PI / 2;
  rot = 0;
  $("preset").selectedIndex = 6;
  $("sceneNote").textContent =
    "自由沙盘 · 鼠标拖动平台，点航线布置转向和爬降。导出可保存当前编组及环境。";
  sync();
}
$("battle").onclick = () => {
  units = [];
  for (let side = 0; side < 2; side++)
    for (let i = 0; i < 4; i++) {
      const sign = side ? -1 : 1;
      units.push({
        ...unit(
          side ? [10, 7, 2, 12][i] : [11, 6, 0, 8][i],
          -sign * (48 + (i % 2) * 5),
          (i - 1.5) * 14,
          side ? 270 : 90,
          1.2 + i * 0.7,
          280,
        ),
        team: side,
        phase: i / 4,
      });
    }
  sel = 0;
  obs = 4;
  setSpan(600);
  $("jam").value = $("clutter").value = $("terrain").value = 0;
  beginScene();
};
$("wing").onclick = () => {
  if (units.length >= capacity) return;
  const u = structuredClone(units[sel]);
  moveRoute(u, u.x + (u.team ? 9 : -9), u.z - 6);
  u.phase = (u.phase + 0.17) % 1;
  units.push(u);
  sel = units.length - 1;
  routing = false;
  sync();
};
$("side").onchange = () => {
  units[sel].team = +$("side").value;
  sync();
};
$("span").onchange = () => setSpan(+$("span").value);
$("route").onclick = () => setRouting(!routing);
$("undoPoint").onclick = () => {
  units[sel].route.pop();
  showRoute();
  dirty = true;
};
$("clearRoute").onclick = () => {
  units[sel].route = [];
  setRouting(false);
};
for (const id of ["east", "north"])
  $(id).onchange = () => {
    const u = units[sel];
    moveRoute(
      u,
      clamp(+$("east").value, -500, 500),
      clamp(+$("north").value, -500, 500),
    );
    showRoute();
    dirty = true;
  };
$("saveScene").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(snapshotScene(), null, 2)], {
      type: "application/json",
    }),
  );
  a.download = "bomana-battle.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$("loadScene").onclick = () => $("sceneFile").click();
$("sceneFile").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    loadScene(JSON.parse(await file.text()));
  } catch (error) {
    $("sceneNote").textContent = "导入失败 · " + error.message;
  }
  e.target.value = "";
};
let fsmOwner,
  stepLog = [];
function syncMachine() {
  const u = units[sel],
    graph = machines[catalog[u.t].fsm] || {};
  if (fsmOwner?.unit === u && fsmOwner.type === u.t && fsmOwner.mode === u.mode)
    return;
  fsmOwner = { unit: u, type: u.t, mode: u.mode };
  $("machine").replaceChildren(
    ...Object.keys(graph).map((key) => new Option(key, key)),
  );
  if (graph.radarBvrTrack) $("machine").value = "radarBvrTrack";
  else if (graph.track) $("machine").value = "track";
  startMachine();
}
function activeMachine() {
  return machines[catalog[units[sel].t].fsm]?.[$("machine").value];
}
function startMachine() {
  const m = activeMachine();
  const states = new Set(
    m
      ? [
          m[0],
          ...m[1].flatMap((k) => [transitions[k][1], transitions[k][3]]).flat(),
        ]
      : [],
  );
  $("state").replaceChildren(
    ...[...states].filter(Boolean).map((s) => new Option(s, s)),
  );
  stepLog = [];
  renderMachine();
}
function renderMachine() {
  const state = $("state").value,
    m = activeMachine();
  $("steps").textContent = m
    ? stepLog.slice(-6).join("\n")
    : "此平台无状态配置";
  const edges = [];
  for (const id of m?.[1] || []) {
    const [key, from, trigger, to, calls] = transitions[id];
    if (from && ![from].flat().includes(state)) continue;
    const button = document.createElement("button");
    button.textContent =
      (trigger || key) +
      " → " +
      (to || state || "保持") +
      "\n" +
      calls.join(" · ");
    button.title = key;
    button.onclick = () => {
      stepLog.push(state + " › " + (trigger || key) + " › " + (to || state));
      if (to) $("state").value = to;
      renderMachine();
    };
    edges.push(button);
  }
  $("edges").replaceChildren(...edges);
}
$("machine").onchange = $("restartFsm").onclick = startMachine;
$("state").onchange = () => {
  stepLog = [];
  renderMachine();
};

function gainReadout(tx, m) {
  if (!tx) return "";
  const notes = ["客户端分窗诊断 · 非检出率"];
  if (tx.gainControl != null)
    notes.push("时间增益控制" + (tx.gainControl ? "开" : "关"));
  if (tx.sideDb != null) notes.push("旁瓣衰减 " + tx.sideDb + " dB");
  if (tx.rangeWidth > 0 && tx.speedWidth > 0 && tx.doppler) {
    const w = tx.speedWidth,
      r = tx.rangeWidth;
    const windowGain = (x, width, lo, hi, leak) =>
      axisGain(x - width / 2, x + width / 2, lo, hi, width, leak, 1 / width);
    const range = windowGain(
      m.dist * 1000,
      r,
      tx.rangeMinM ?? 0,
      tx.rangeMaxM ?? Infinity,
      tx.rangeLeak,
    );
    const cuts = [];
    if (tx.zero > 0) cuts.push([-tx.zero / 2, tx.zero / 2]);
    if (tx.notch > 0 && m.elevation < tx.elevationCap)
      cuts.push([
        m.window.center - tx.notch / 2,
        m.window.center + tx.notch / 2,
      ]);
    cuts.sort((a, b) => a[0] - b[0]);
    if (cuts.length === 2 && cuts[0][1] > cuts[1][0]) {
      const end = max(cuts[0][1], cuts[1][1]);
      cuts.pop();
      cuts[0][1] = end;
    }
    const speed =
      axisWithCuts(
        m.window.speed - w / 2,
        m.window.speed + w / 2,
        ...tx.doppler,
        w,
        tx.speedLeak,
        cuts,
      ) / w;
    notes.push(
      "矩形窗重叠 " +
        (100 * combinedGain(range, speed, 1)).toFixed(1) +
        "%（角度权重取 1，含适用凹口）",
    );
  }
  return notes.join(" · ");
}
function at(u, dt = time, bearingOnly = false) {
  if (u.route?.length) {
    let lo = 0,
      hi = u.route.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (u.route[mid].sec <= dt) lo = mid + 1;
      else hi = mid;
    }
    const p = lo ? u.route[lo - 1] : u,
      q = u.route[lo],
      start = p.sec || 0,
      span = q.sec - start;
    const f = (dt - start) / span,
      dx = q.x - p.x,
      dz = q.z - p.z;
    if (p.motion && q.motion && f >= 0 && f <= 1) {
      const lerp = (i) => {
        const v = p.motion[i], diff = q.motion[i] - v;
        return v + (i === 3 || i === 5 ? wrap(diff) : diff) * f;
      };
      const h = lerp(3), pitch = lerp(4);
      const pose = {
        t: u.t,
        mode: u.mode,
        x: p.x + dx * f,
        y: p.y + (q.y - p.y) * f,
        z: p.z + dz * f,
        h: (h + 360) % 360,
        pitch: pitch * D,
      };
      if (bearingOnly) return pose;
      const vx = lerp(0), climb = lerp(1), vz = lerp(2), bank = lerp(5);
      const motion = [vx, climb, vz, h, pitch, bank];
      return {
        ...u,
        ...pose,
        bank: wrap(bank) * D,
        course: atan2(vx, vz) / D,
        v: hypot(vx, vz),
        climb,
        motion,
      };
    }
    return {
      ...u,
      x: p.x + f * dx,
      z: p.z + f * dz,
      y: p.y + clamp(f, 0, 1) * (q.y - p.y),
      h: dx || dz ? (atan2(dx, dz) / D + 360) % 360 : u.h,
      v: (hypot(dx, dz) * 1000) / span,
      climb: dt >= q.sec ? 0 : ((q.y - p.y) * 1000) / span,
    };
  }
  return {
    ...u,
    x: u.x + (sin(u.h * D) * u.v * dt) / 1000,
    z: u.z + (cos(u.h * D) * u.v * dt) / 1000,
  };
}
function unit(t, x, z, h, y = 4, v = 215) {
  return {
    t,
    mode: 0,
    phase: 0,
    off: false,
    x,
    z,
    h,
    y: catalog[t].ground ? 0 : y,
    v: catalog[t].ground ? 0 : v,
    rcs: 3,
  };
}
function reset() {
  shotPair = null;
  clearReplay();
  routing = false;
  setSpan(100);
  if ($("preset").selectedIndex === 6) return $("battle").click();
  $("feedback").textContent = "";
  let i = $("preset").selectedIndex;
  units =
    i === 1
      ? [
          unit(4, -14, -8, 45),
          unit(3, 6, 5, 230, 1, 65),
          unit(5, 19, -10, 300),
          unit(0, -12, 17, 125, 5),
        ]
      : [unit(0, -18, -8, 59, 4), unit(1, 18, 9, 258, 6)];
  if (i === 2) units.push(unit(2, 1, -17, 10, 3));
  if (i === 3 || i === 4) {
    units = [unit(6, -11, -7, 54, 3.8, 130), unit(7, 11, 7, 242, 4.2, 130)];
    if (i === 4)
      units.push(unit(10, -13, 13, 135, 4), unit(9, 12, -13, 315, 6));
  }
  if (i === 5)
    units = [unit(0, -9, -3, 72, 0.09, 72), unit(6, 9, 3, 252, 0.03, 72)];
  if (i === 5) units[0].mode = 1;
  $("terrain").value = 0;
  $("surface").checked = true;
  $("clutter").value = 0;
  $("jam").value = i === 5 ? 95 : 0;
  $("start").value = 15;
  $("duration").value = 12;
  units[1].phase = 0.25;
  sel = 0;
  obs = 1;
  time = 0;
  playing = false;
  rot = -0.09;
  tilt = 0.65;
  zoom = 1;
  sync();
}
function updateMissileLink() {
  const d = catalog[units[sel].t];
  $("missiles").hidden = !!d.ground || !$("clearReplay").hidden;
  if ($("missiles").hidden) $("missiles").removeAttribute("href");
  else
    $("missiles").href =
      (location.protocol === "file:" ? "https://bomana.ruikang.wang" : "") +
      "/calculator/?aircraft=" +
      encodeURIComponent(d.code) +
      "#airCombat";
}
function sync() {
  const u = units[sel],
    t = radar(u);
  units.forEach((platform, i) => {
    platform.team ??= i % 2;
    colors[i] = teams[platform.team];
  });
  $("teams").textContent = teams
    .map((_, j) => units.filter((o) => o.team === j).length)
    .join(" × ");
  $("side").value = u.team;
  $("pointY").value = Math.round((u.route?.at(-1)?.y ?? u.y) * 1000);
  syncMachine();
  $("mode").replaceChildren(
    ...catalog[u.t].scans.map(
      (s, i) => new Option(s.label, i, false, i === u.mode),
    ),
  );
  $("mode").disabled = catalog[u.t].scans.length < 2;
  if (obs === sel || obs >= units.length) obs = sel === 0 ? 1 : 0;
  $("fleet").innerHTML = units
    .map(
      (a, i) =>
        '<button style="color:' +
        colors[i] +
        ";" +
        (i === sel
          ? "border-color:" + colors[i] + ";background:" + colors[i] + "18"
          : "") +
        '" data-i="' +
        i +
        '">' +
        name(i) +
        "</button>",
    )
    .join("");
  $("observer").replaceChildren(
    ...units.flatMap((a, i) =>
      i === sel ? [] : [new Option(name(i), i, false, i === obs)],
    ),
  );
  if (
    $("findModel").value ||
    !$("model").options.length ||
    !$("model").querySelector(`option[value="${u.t}"]`)
  ) {
    $("findModel").value = "";
    listPlatforms();
  }
  $("model").value = u.t;
  $("wing").disabled = $("add").disabled = units.length >= capacity;
  $("remove").disabled = units.length <= 2;
  for (let [id, val, str] of [
    ["heading", u.h, u.h + "°"],
    ["alt", u.y, Math.round(u.y * 1000) + " m"],
    ["velocity", u.v, u.v + " m/s"],
    ["phase", Math.round(u.phase * 100), Math.round(u.phase * 100) + "%"],
    ["base", Math.log10(u.rcs), u.rcs.toFixed(2) + " m²"],
  ]) {
    $(id).value = val;
    $(id).nextElementSibling.textContent = str;
    $(id).disabled = id === "alt" && catalog[u.t].ground;
  }
  const d = catalog[u.t];
  updateMissileLink();
  $("radar").textContent = letter(sel) + "　" + (d.radar || "未配雷达");
  $("ref").textContent = t
    ? "参考 " +
      t.ref +
      " m² / " +
      t.km +
      " km　上限 " +
      t.cap +
      " km · " +
      t.period.toFixed(2) +
      " s / " +
      t.bars +
      " 行"
    : "未接入雷达 · 可选匹配的非雷达弹";
  $("source").textContent =
    d.code +
    (t
      ? " · " +
        d.sensor +
        " / " +
        t.key +
        " / " +
        t.pattern +
        "　扫描 ±" +
        t.width +
        "°" +
        (t.acm ? " · 近距捕获 " + t.acm[0] + "°" : "")
      : "");

  $("base").parentElement.style.display =
    method() === "client" && d.length ? "none" : "flex";
  $("baseTitle").textContent = method() === "proxy" ? "正面" : "固定";
  $("notice").textContent =
    method() === "client" && d.length
      ? "机长 " +
        d.length +
        " m · 翼展 " +
        d.span +
        " m　前 / 侧 / 后 " +
        [0, 90, 180]
          .map((az) => displayArea(section(u, az, "client")))
          .join(" / ") +
        " m²"
      : method() === "proxy"
        ? "自绘模型的轮廓估算，非游戏数据。"
        : "使用固定假设值，未计旋翼和车船反射。";
  showRoute();
  $("emit").disabled = $("phase").disabled = !t;
  $("emit").textContent = u.off || !t ? "已静默" : "发射中";
  $("emit").classList.toggle("on", !!t && !u.off);
  dirty = true;
}
const method = () => $("method").value;
const normalize = (s) => s.toLowerCase().replace(/[^a-z0-9\u3400-\u9fff]/g, "");
function listPlatforms() {
  const q = normalize($("findModel").value);
  const choices = [];
  for (const [i, t] of catalog.entries()) {
    const label = t.name + (t.scans.length ? "" : " · 无雷达");
    if (
      i === units[sel].t ||
      !q ||
      normalize([label, t.code, t.radar, t.sensor].join(" ")).includes(q)
    )
      choices.push(new Option(label, i, false, i === units[sel].t));
  }
  $("model").replaceChildren(...choices);
}
$("findModel").oninput = listPlatforms;
$("phase").oninput = (e) => change({ phase: +e.target.value / 100 });
$("emit").onclick = () => change({ off: !units[sel].off });
$("fleet").onclick = (e) => {
  if (e.target.dataset.i != null) {
    sel = +e.target.dataset.i;
    sync();
  }
};
$("observer").onchange = (e) => {
  obs = +e.target.value;
  dirty = true;
};
$("method").onchange = sync;
function change(p) {
  $("feedback").textContent = "";
  let u = units[sel],
    old = at(u);
  Object.assign(u, p);
  let now = at(u);
  moveRoute(u, u.x + old.x - now.x, u.z + old.z - now.z);
  sync();
}
$("mode").onchange = (e) => change({ mode: +e.target.value });
$("model").onchange = (e) => {
  let t = +e.target.value,
    u = units[sel];
  change({
    t,
    route: catalog[t].ground ? [] : u.route,
    mode: 0,
    off: false,
    y: catalog[t].ground ? 0 : u.y || 3,
    v: catalog[t].ground ? 0 : u.v || (t === 3 ? 60 : 200),
  });
};
$("turn").onclick = () => change({ h: (units[sel].h + 90) % 360 });
for (let [id, key] of [
  ["heading", "h"],
  ["alt", "y"],
  ["velocity", "v"],
  ["base", "rcs"],
])
  $(id).oninput = (e) =>
    change({ [key]: key === "rcs" ? 10 ** +e.target.value : +e.target.value });
$("add").onclick = () => {
  let t = [0, 1, 2, 4, 5, 3].find((t) => !units.some((u) => u.t === t));
  t ??= units[sel].t;
  let n = units.length;
  obs = sel;
  sel = n;
  units.push(
    unit(
      t,
      ((n % 6) - 3) * 8,
      (n % 2 ? 17 : -16) + Math.floor(n / 6) * 5,
      0,
      t === 3 ? 1 : 3,
      215,
    ),
  );
  sync();
};
$("remove").onclick = () => {
  units.splice(sel, 1);
  sel = 0;
  obs = 1;
  sync();
};
$("preset").onchange = reset;
$("reset").onclick = () => {
  $("method").value = "client";
  $("speed").value = 1;
  reset();
};
$("iso").onclick = () => {
  tilt = 0.65;
  rot = -0.09;
  dirty = true;
};
$("over").onclick = () => {
  tilt = Math.PI / 2;
  rot = 0;
  dirty = true;
};
$("play").onclick = () => {
  $("feedback").textContent = "";
  if (routing) setRouting(false);
  if (time === horizon) time = 0;
  playing = !playing;
  dirty = true;
};
$("time").oninput = (e) => {
  playing = false;
  $("feedback").textContent = "";
  time = +e.target.value;
  dirty = true;
};
function magnify(k) {
  zoom = clamp(zoom * k, 0.3, 5);
  dirty = true;
}
$("in").onclick = () => magnify(1.2);
$("out").onclick = () => magnify(1 / 1.2);
$("fit").onclick = () => {
  zoom = 1;
  dirty = true;
};
canvas.onwheel = (e) => {
  e.preventDefault();
  magnify(e.deltaY < 0 ? 1.1 : 0.91);
};
const pointer = (e) => {
  let b = canvas.getBoundingClientRect();
  return [e.clientX - b.left, e.clientY - b.top];
};
canvas.onpointerdown = (e) => {
  const [x, y] = pointer(e);
  if (routing) return appendPoint(x, y);
  let i = -1,
    distance = units.length > 6 ? 22 : 42;
  hits.forEach(([a, b], k) => {
    const d = hypot(a - x, b - y);
    if (d < distance) {
      i = k;
      distance = d;
    }
  });
  canvas.setPointerCapture(e.pointerId);
  if (i >= 0) {
    if (i !== sel) obs = sel;
    sel = i;
    playing = false;
    sync();
  }
  drag = { x, y, i, rot, tilt, S, u: { ...units[sel] } };
};
canvas.onpointermove = (e) => {
  if (!drag) return;
  let [x, y] = pointer(e),
    a = x - drag.x,
    b = y - drag.y;
  if (drag.i < 0) {
    rot = drag.rot + a * 0.008;
    tilt = clamp(drag.tilt - b * 0.006, 0.2, Math.PI / 2);
  } else {
    let u = units[sel];
    moveRoute(
      u,
      drag.u.x + (a * cos(rot) + (b * sin(rot)) / sin(tilt)) / drag.S,
      drag.u.z + (a * sin(rot) - (b * cos(rot)) / sin(tilt)) / drag.S,
    );
    showRoute();
  }
  dirty = true;
};
canvas.onlostpointercapture = () => {
  drag = null;
  dirty = true;
};
function project(x, y, z, s = S) {
  return [
    s * (x * cos(rot) + z * sin(rot)),
    s * ((x * sin(rot) - z * cos(rot)) * sin(tilt) - y * cos(tilt)),
    s * ((x * sin(rot) - z * cos(rot)) * cos(tilt) + y * sin(tilt)),
  ];
}
function screen(x, y, z) {
  let [a, b, c] = project(x - cx, y, z - cz);
  return [a + W / 2, b + H * 0.56, c];
}
function path(points, color, fill = false, line = 1, c = ctx) {
  c.beginPath();
  for (let [x, y] of points) c.lineTo(x, y);
  if (fill) {
    c.closePath();
    c.fillStyle = color;
    c.fill();
  } else {
    c.lineWidth = line;
    c.strokeStyle = color;
    c.stroke();
  }
}
function textAt(str, x, y, color, size = 11) {
  ctx.fillStyle = color;
  ctx.font = "600 " + size + "px system-ui";
  ctx.fillText(str, x, y);
}
function arc(u, r, from, to, y = 0) {
  return Array.from({ length: 101 }, (_, i) => {
    let a = (from + ((to - from) * i) / 100) * D;
    return screen(u.x + sin(a) * r, y, u.z + cos(a) * r);
  });
}
const placed = [];
function drawPlane(
  ctx,
  geometry,
  project,
  X,
  Y,
  sz,
  side,
  h,
  pitch = 0,
  bank = 0,
) {
  let polys = geometry
    .map(([l, ps]) => {
      let pts = ps.map(([x, y, z]) => {
        const altitude = y * cos(bank) - x * sin(bank);
        const right = x * cos(bank) + y * sin(bank);
        const forward = z * cos(pitch) - altitude * sin(pitch);
        return project(
          right * cos(h) + forward * sin(h),
          altitude * cos(pitch) + z * sin(pitch),
          forward * cos(h) - right * sin(h),
          sz,
        );
      });
      return [l, pts, pts.reduce((a, p) => a + p[2], 0) / pts.length];
    })
    .sort((a, b) => a[2] - b[2]);
  ctx.save();
  ctx.translate(X, Y);
  let hue = side ? 16 : 174;
  for (let [l, p] of polys) {
    const [u, v, w] = p;
    const dx = v[0] - u[0],
      dy = v[1] - u[1],
      dz = v[2] - u[2],
      ex = w[0] - u[0],
      ey = w[1] - u[1],
      ez = w[2] - u[2];
    const nx = dy * ez - dz * ey,
      ny = dz * ex - dx * ez,
      nz = dx * ey - dy * ex;
    const glow = Math.abs(
      (-0.4 * nx - 0.65 * ny + 0.63 * nz) / (hypot(nx, ny, nz) || 1),
    );
    let paint =
      "hsl(" +
      hue +
      " " +
      (l < 30 ? 36 : 52) +
      "% " +
      clamp(l + glow * 24 - 11, 10, 91) +
      "%)";
    path(p, paint, true, 1, ctx);
    path([...p, p[0]], "rgba(21,42,59,.28)", false, 0.52, ctx);
  }
  ctx.restore();
}
function unitDraw(u, i) {
  let [X, Y] = hits[i],
    color = colors[i],
    h = u.h * D,
    sz = min(
      units.length > 6
        ? i === sel || i === obs
          ? 52
          : 30
        : units.length > 2
          ? 96
          : 152,
      W * 0.2,
      H * 0.32,
    );
  drawPlane(ctx, meshFor(u.t), project, X, Y, sz, u.team, h, u.pitch, u.bank);
  let off = sz * 0.53;
  if (i === sel) {
    for (let a of [-1, 1])
      for (let b of [-1, 1])
        path(
          [
            [X + a * (off - 10), Y + b * off],
            [X + a * off, Y + b * off],
            [X + a * off, Y + b * (off - 10)],
          ],
          color,
          false,
          1.5,
        );
  }
  if (X < -off || X > W + off || Y < -off || Y > H + off) return;
  if (units.length > 6 && i !== sel && i !== obs) {
    textAt(letter(i), X + 10, Y - 8, color);
    return;
  }
  const width = clamp(name(i).length * 8 + 23, 119, 180);
  const options = [
    [X - width / 2 + 4, Y - off - 36],
    [X - width / 2 + 4, Y + off + 7],
    [X - off - width - 5, Y - 15],
    [X + off + 9, Y - 15],
    [X - off - width - 5, Y - off - 36],
    [X + off + 9, Y + off + 7],
  ];
  let score = Infinity,
    x = 0,
    y = 0;
  for (const [u, v] of options) {
    const left = clamp(u, 8, W - width - 6),
      top = clamp(v, 29, H - 60);
    const overlap = ([l, t, w, h]) =>
      max(0, min(left + width, l + w) - max(left, l)) *
      max(0, min(top + 38, t + h) - max(top, t));
    const cost =
      placed.reduce((sum, rect) => sum + overlap(rect), 0) +
      hits.reduce(
        (sum, [a, b]) => sum + overlap([a - off, b - off, 2 * off, 2 * off]),
        0,
      ) +
      hypot(u - left, v - top);
    if (cost < score) {
      score = cost;
      x = left;
      y = top;
    }
  }
  placed.push([x - 3, y - 3, width + 6, 41]);
  ctx.fillStyle = "#09141ff2";
  ctx.fillRect(x - 4, y - 3, width, 35);
  textAt(name(i), x, y + 10, color, 12);
  textAt(
    Math.round(u.h) + "°   " + Math.round(u.y * 1000) + " m",
    x,
    y + 25,
    "#b5c9d4",
  );
}
function draw(list) {
  let rect = canvas.getBoundingClientRect(),
    d = min(2, devicePixelRatio);
  W = rect.width;
  H = rect.height;
  if (
    canvas.width !== Math.round(W * d) ||
    canvas.height !== Math.round(H * d)
  ) {
    canvas.width = Math.round(W * d);
    canvas.height = Math.round(H * d);
  }
  ctx.setTransform(d, 0, 0, d, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (!drag || drag.i < 0) {
    const bounds = routing ? units : list;
    const xs = bounds.map((u) => u.x),
      zs = bounds.map((u) => u.z);
    cx = (min(...xs) + max(...xs)) / 2;
    cz = (min(...zs) + max(...zs)) / 2;
    let pts = bounds.map((u) => project(u.x - cx, u.y, u.z - cz, 1));
    S =
      zoom *
      min(
        (W * 0.35) / max(10, ...pts.map((p) => Math.abs(p[0]))),
        (H * 0.32) / max(7, ...pts.map((p) => Math.abs(p[1]))),
      );
  }
  hits = list.map((u) => screen(u.x, u.y, u.z));
  placed.length = 0;
  let step = S > 23 ? 2 : S > 9 ? 5 : S > 3 ? 10 : 25,
    n = Math.ceil(hypot(W, H) / S / sin(tilt) / step) * step;
  let x0 = Math.round(cx / step) * step,
    z0 = Math.round(cz / step) * step;
  for (let k = -n; k <= n; k += step) {
    for (let side of [0, 1]) {
      let pts = [-n, n].map((v) =>
        screen(x0 + (side ? v : k), 0, z0 + (side ? k : v)),
      );
      path(pts, "#263e505c");
    }
  }
  $("scale").textContent =
    "网格 " + step + " km　/　" + (tilt / D).toFixed(0) + "°";

  let a = list[sel];
  for (const i of [sel, obs]) {
    const u = list[i],
      tx = radar(u),
      beam = sweep(u, time);
    if (!beam) continue;
    const color = colors[i],
      origin = screen(u.x, u.y, u.z);
    const target = list[i === sel ? obs : sel];
    const sight = sample(u, target, method(), time);
    const range = sight.reach;
    const track = shotReplay?.tracks.find(
      (s) => s.i === i && !s.optical && !s.manual,
    );
    const state = track && currentShot(track);
    if (state?.muted) continue;
    if (state?.phase === "载机锁定") {
      beam.az = sight.bearing;
      beam.elevation = sight.elevation;
    }
    const endY = u.y + range * sin(beam.elevation * D);
    const beamLength = range * cos(beam.elevation * D);
    const wedge = (az, half, opacity) => {
      const edge = arc(
        u,
        opacity === "0b" ? range : beamLength,
        u.h + az - half,
        u.h + az + half,
        opacity === "0b" ? u.y : endY,
      );
      const sector = half >= 180 ? edge : [origin, ...edge, origin];
      path(sector, color + opacity, true);
      path(sector, color + (opacity === "0b" ? "58" : "34"));
    };
    wedge(0, tx.width, "0b");
    wedge(beam.az, tx.beam[0], "29");
    const tip = screen(
      u.x + beamLength * sin((u.h + beam.az) * D),
      endY,
      u.z + beamLength * cos((u.h + beam.az) * D),
    );
    path([origin, tip], color + "c0", false, 1.3);
  }
  for (let r = 10; r < min(121, n); r += 10) {
    path(arc(a, r, 0, 360), "#54718765");
    let [x, y] = screen(a.x + r, 0, a.z);
    textAt(r + "", x + 3, y - 5, "#7b9aa8", 10);
  }
  for (let [i, u] of list.entries()) {
    let ground = screen(u.x, 0, u.z),
      to = at(units[i], time + 18);
    const original = units[i];
    if (original.route?.length) {
      const points = [original, ...original.route].map((p) =>
        screen(p.x, p.y, p.z),
      );
      path(points, colors[i] + (i === sel ? "ca" : "44"), false, 1.4);
      if (i === sel)
        points.slice(1).forEach(([x, y], k) => {
          ctx.fillStyle = colors[i];
          ctx.fillRect(x - 3, y - 3, 6, 6);
          textAt(
            k + 1 + " / " + original.route[k].sec.toFixed(0) + "s",
            x + 6,
            y - 5,
            colors[i],
          );
        });
    }
    path(arc(u, 0.42, 0, 360), colors[i] + "66", true);
    ctx.setLineDash([3, 4]);
    path([hits[i], ground], colors[i] + "90");
    ctx.setLineDash([]);
    path([hits[i], screen(to.x, to.y, to.z)], colors[i], false, 1.5);
  }
  ctx.setLineDash([7, 6]);
  path([hits[sel], hits[obs]], "#bde7fa88");
  ctx.setLineDash([]);
  let [x, y] = hits[sel],
    [x2, y2] = hits[obs],
    mx = (x + x2) / 2,
    my = (y + y2) / 2;
  ctx.fillStyle = "#0a1825";
  ctx.fillRect(mx - 39, my - 12, 78, 24);
  textAt(
    sample(a, list[obs], method()).dist.toFixed(1) + " km",
    mx - 24,
    my + 4,
    "#ecf9ff",
    12,
  );
  list
    .map((u, i) => i)
    .sort((i, j) => hits[i][2] - hits[j][2])
    .forEach((i) => unitDraw(list[i], i));
  drawShots();
  let north = project(0, 0, 1, 23),
    nx = W - 48,
    ny = 65;
  path(
    [
      [nx, ny],
      [nx + north[0], ny + north[1]],
    ],
    "#86b5c6",
    false,
    2,
  );
  textAt("N", nx + north[0] - 4, ny + north[1] - 4, "#a9c4d3");
}
function polar(v) {
  let c = $("polar").getContext("2d"),
    a = units[sel],
    r = max(
      ...Array.from({ length: 72 }, (_, i) => section(a, i * 5, method())),
    );
  c.clearRect(0, 0, 300, 300);
  const point = (angle, f) => [
    150 + sin(angle * D) * f,
    150 - cos(angle * D) * f,
  ];
  for (let n of [38, 76, 114]) {
    c.beginPath();
    c.arc(150, 150, n, 0, Math.PI * 2);
    c.strokeStyle = "#355162";
    c.lineWidth = 1.5;
    c.stroke();
  }
  for (let j = 0; j < 180; j += 45)
    path([point(j, 114), point(j, -114)], "#334853", false, 1, c);
  const curve = Array.from({ length: 73 }, (_, i) =>
    point(i * 5, (114 * section(a, i * 5, method())) / r),
  );
  path(curve, colors[sel] + "30", true, 1, c);
  path(curve, colors[sel], false, 3, c);
  path([[150, 150], point(v.aspect, 120)], colors[obs], false, 3, c);
  c.fillStyle = colors[obs];
  c.beginPath();
  c.arc(
    ...point(v.aspect, (114 * section(a, v.aspect, method())) / r),
    7,
    0,
    Math.PI * 2,
  );
  c.fill();
  c.fillStyle = "#acc1cf";
  c.font = "22px system-ui";
  c.fillText("前", 139, 24);
  c.fillText("后", 139, 293);
}
let clearMessage;
function notifyResult(msg) {
  clearTimeout(clearMessage);
  $("feedback").textContent = msg;
  clearMessage = setTimeout(() => ($("feedback").textContent = ""), 4200);
}
function overlap() {
  playing = false;
  dirty = true;
  const left = units[sel],
    right = units[obs];
  if (!sweep(left, 0) || !sweep(right, 0))
    return notifyResult("两侧都需要开启雷达");
  let hit = -1;
  const check = (t) => {
    const x = at(left, t),
      y = at(right, t);
    return (
      sample(x, y, method(), t).state === "扫中" &&
      sample(y, x, method(), t).state === "扫中"
    );
  };
  let skipping = check(time);
  for (let ms = Math.floor(time * 1000) + 2; ms <= horizon * 1000; ms += 2) {
    if (!check(ms / 1000)) {
      skipping = false;
      continue;
    }
    if (skipping) continue;
    hit = ms;
    while (ms <= horizon * 1000 - 2 && check((ms + 2) / 1000)) ms += 2;
    time = (hit + 2 * Math.floor((ms - hit) / 4)) / 1000;
    return notifyResult("双方波束同时相交 · " + time.toFixed(3) + " s");
  }
  notifyResult("剩余时段未采到重叠 · 2 ms 步长");
}
$("overlap").onclick = overlap;
function card(i, j, m, report) {
  const col = colors[i],
    tx = radar(units[i]),
    b = m.beam;
  const position = b ? 50 + (44 * b.az) / tx.width : 50;
  const msg =
    m.state === "等待" && m.age != null ? m.age.toFixed(1) + "s 前" : m.state;
  return (
    '<article data-i="' +
    i +
    '" data-j="' +
    j +
    '" style="color:' +
    col +
    '"><div class="row"><strong>' +
    letter(i) +
    " → " +
    letter(j) +
    "　" +
    catalog[units[i].t].name +
    "</strong><output>" +
    msg +
    "</output></div><small>" +
    (tx
      ? tx.label +
        " · " +
        (b
          ? b.az.toFixed(1) +
            "° / " +
            b.elevation.toFixed(1) +
            "° · " +
            (b.row + 1) +
            "/" +
            tx.bars +
            " 行"
          : "停止")
      : "仅作目标") +
    '</small><div class="track">' +
    (b ? '<i style="left:' + position + '%"></i>' : "") +
    '</div><div class="sense"><span>' +
    report.status +
    " · " +
    report.summary +
    "</span><span>" +
    report.effects +
    "</span></div></article>"
  );
}
$("compare").onpointerdown = (e) => {
  const el = e.target.closest("article");
  if (el) {
    sel = +el.dataset.i;
    obs = +el.dataset.j;
    sync();
  }
};
function refresh() {
  let list = units.map((u) => at(u)),
    v = observe(units[obs], units[sel], method(), time),
    forward = observe(units[sel], units[obs], method(), time);
  syncObservation();
  syncRounds();
  if (shotReplay && shotContext !== scenarioKey()) {
    clearReplay();
    $("shotHint").textContent = "场景已更改，请重新执行交战。";
  }
  const own = trace(sel, obs, forward),
    other = trace(obs, sel, v);
  $("compare").innerHTML =
    card(sel, obs, forward, own) + card(obs, sel, v, other);
  drawEvents(own, other);
  const tx = radar(units[sel]);
  $("limits").textContent = tx
    ? "多径 " +
      (!tx.groundMultipath
        ? "关闭"
        : tx.multipath
          ? tx.multipath[2] + " m"
          : "继承候选 " + radarGlobals.radarAntipodEffect[2] + " m") +
      " · 地杂波 " +
      (tx.clutter ? "开启" : "关闭") +
      " · " +
      (tx.memory
        ? "TWS 保留 " + tx.memory + " s"
        : "回显估计 " +
          (
            tx.period * radarGlobals.radarDetectedTargetActivityTimeMult
          ).toFixed(2) +
          " s") +
      (tx.track
        ? (tx.acquire ? " · 捕获扫描 " + tx.acquire + " s" : "") +
          (tx.coast ? " · 跟踪外推 " + tx.coast + " s" : "")
        : " · 未接入锁定")
    : "未配置";
  $("observed").textContent = observedState(activeLog().rows, tx, time);
  $("signals").textContent = signalReport(tx, forward, own.current, own.last);
  $("gain").textContent = gainReadout(tx, forward);
  $("diagnostics").textContent = tx
    ? [
        "闭合 " + forward.closing.toFixed(1) + " m/s",
        tx.doppler
          ? (tx.absolute ? "绝对值窗 " : "速度窗 ") +
            tx.doppler.join(" … ") +
            " m/s"
          : "",
        "判定速度 " + forward.window.speed.toFixed(1) + " m/s",
        own.current?.scatter != null
          ? "散射表插值 " + own.current.scatter.toFixed(1) + " dB"
          : "",
        own.current?.echo ? "多径曲线值 " + own.current.echo.toFixed(2) : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  for (const id of ["terrain", "clutter", "jam", "start", "duration"])
    $(id).nextElementSibling.textContent =
      $(id).value +
      { terrain: " m", clutter: "%", jam: "%", start: " s", duration: " s" }[
        id
      ];
  $("clock").textContent =
    (v.state === "扫中" && forward.state === "扫中"
      ? "双方同时扫中"
      : "双向扫描") +
    " · " +
    time.toFixed(2) +
    " s";
  $("sweepInfo").textContent = forward.beam
    ? "第 " +
      (forward.beam.row + 1) +
      " 行 · 仰角 " +
      forward.beam.elevation.toFixed(1) +
      "°"
    : "停止扫描";
  draw(list);
  polar(v);
  $("from").textContent = letter(obs) + " 观察 " + letter(sel) + " 的估值";
  $("read").textContent = displayArea(v.sigma);
  $("angle").textContent = "入射方位 " + Math.round(v.aspect) + "°";
  $("stamp").textContent = time.toFixed(2) + " s";
  $("time").value = time;
  $("play").textContent = playing ? "Ⅱ 暂停" : "▶ 播放";
  let rows =
    '<div class="pair"><span>观察方向</span><span>斜距 km</span><span>偏角 °</span><span>估计 m²</span><span>范围 km</span><span>扫描</span></div>';
  for (let i of [
    obs,
    ...list.map((_, k) => k).filter((j) => j !== sel && j !== obs),
  ]) {
    for (let [p, q] of [
      [i, sel],
      [sel, i],
    ]) {
      let m =
        i === obs
          ? p === obs
            ? v
            : forward
          : observe(units[p], units[q], method(), time);
      rows +=
        '<div class="pair"><span style="color:' +
        colors[p] +
        '">' +
        letter(p) +
        " → " +
        letter(q) +
        "</span><span>" +
        m.dist.toFixed(1) +
        "</span><span>" +
        Math.round(m.bearing) +
        "</span><span>" +
        displayArea(m.sigma) +
        "</span><span>" +
        m.reach.toFixed(1) +
        '</span><span style="color:' +
        (m.state === "扫中" ? "#69dcc9" : "#eda87d") +
        '">' +
        (m.state === "等待" && m.age != null
          ? m.age.toFixed(2) + "s 前"
          : m.state) +
        "</span></div>";
    }
  }
  $("table").innerHTML = rows;
  if ($("matrix").open) scanGrid(list);
}
$("matrix").ontoggle = () => {
  dirty = true;
};
let lastGrid;
function scanGrid(list) {
  const grid = $("grid"),
    n = list.length,
    cells = [];
  grid.style.gridTemplateColumns = "repeat(" + (n + 1) + ", 24px)";
  for (let i = -1; i < n; i++)
    for (let j = -1; j < n; j++) {
      if (i < 0 || j < 0) {
        const k = max(i, j);
        cells.push(
          k < 0
            ? "<span></span>"
            : '<span style="text-align:center;color:' +
                colors[k] +
                '">' +
                letter(k) +
                "</span>",
        );
      } else if (list[i].team === list[j].team) cells.push("<span></span>");
      else {
        const m = sample(list[i], list[j], method(), time);
        const color =
          m.state === "扫中"
            ? "#6afada"
            : m.state === "等待"
              ? "#487393"
              : "#1c2e39";
        cells.push(
          '<button data-from="' +
            i +
            '" data-to="' +
            j +
            '" title="' +
            letter(i) +
            " → " +
            letter(j) +
            " " +
            m.state +
            '" style="height:24px;padding:0;background:' +
            color +
            ";border-color:" +
            (i === sel && j === obs ? "white" : "transparent") +
            '"></button>',
        );
      }
    }
  const markup = cells.join("");
  if (lastGrid !== markup) {
    grid.innerHTML = markup;
    lastGrid = markup;
  }
}
$("grid").onclick = (e) => {
  if (!e.target.hasAttribute("data-from")) return;
  sel = +e.target.dataset.from;
  obs = +e.target.dataset.to;
  playing = false;
  routing = false;
  sync();
};
let last = 0;
function frame(now) {
  if (playing) {
    time = min(
      horizon,
      time + min(0.1, (now - last) / 1000) * Number($("speed").value),
    );
    dirty = true;
    if (time === horizon) playing = false;
  }
  last = now;
  if (dirty && canvas.clientWidth) {
    refresh();
    dirty = false;
  }
  requestAnimationFrame(frame);
}
new ResizeObserver(() => (dirty = true)).observe(canvas);
for (const id of ["terrain", "surface", "clutter", "jam", "start", "duration"])
  $(id).oninput = () => {
    dirty = true;
  };
$("trials").oninput = $("positives").oninput = measured;
$("events").onclick = (e) => {
  const r = e.target.getBoundingClientRect();
  time = clamp(
    (horizon * (e.clientX - r.left - 39)) / (r.width - 44),
    0,
    horizon,
  );
  playing = false;
  dirty = true;
};
$("environment").onclick = () => {
  $("settings").open = true;
  $("settings").scrollIntoView({ block: "nearest" });
};
let previousKey;
function syncObservation() {
  const key = scenarioKey();
  if (previousKey === key) return;
  previousKey = key;
  const log = activeLog();
  $("logRows").value = log.text;
  $("logState").textContent = "";
  $("direction").textContent =
    "实测记录 · " + letter(sel) + " → " + letter(obs);
  populateCounts(log.rows);
}
$("applyLog").onclick = () => applyLog($("logRows").value);
reset();
$("compareMarks").onclick = compareMarks;
$("runShot").onclick = executeShots;
$("clearShot").onclick = () => {
  playing = false;
  clearReplay();
  $("shotHint").textContent = "已清除推演";
};
$("nextShot").onclick = () => {
  const events = shotReplay?.events;
  if (events?.length)
    jumpShot((events.find((e) => e.t > time + 0.00001) ?? events[0]).t);
};
for (const id of shotInputs) $(id).oninput = clearReplay;
const combatReady = loadCombat();
requestAnimationFrame(frame);
const librarySize = catalog.length;
function listJets() {
  const q = normalize($("query").value);
  let count = 0;
  const fragment = document.createDocumentFragment();
  for (const [index, d] of jets.entries()) {
    if (q && !normalize(d.name + " " + d.code).includes(q)) continue;
    const row = document.createElement("button");
    row.className = "entry";
    row.dataset.index = index;
    const title = document.createElement("span");
    title.textContent = d.name;
    if (catalog.slice(0, librarySize).some((v) => v.code === d.code))
      title.className = "available";
    const id = document.createElement("small");
    const mounted = catalog.find((v) => v.code === d.code)?.radar;
    id.textContent =
      d.code +
      (mounted ? " · " + mounted : "") +
      (d.extended ? " · 最大翼展" : "");
    title.append(id);
    row.append(title);
    for (const a of [0, 90, 180]) {
      const cell = document.createElement("span");
      cell.textContent = displayArea(bodyArea(d, a));
      row.append(cell);
    }
    count++;
    fragment.append(row);
  }
  $("counter").textContent = "RCS 图鉴 · " + count + " / " + jets.length;
  $("results").replaceChildren(fragment);
  $("results").scrollTop = 0;
}
$("library").onclick = () => {
  playing = false;
  dirty = true;
  $("legend").textContent =
    "点击替换 " +
    letter(sel) +
    " 平台。青色为沙盘已有平台。无雷达配置的机型可按挂载表选择红外弹。";
  $("query").value = "";
  listJets();
  $("records").showModal();
  $("query").focus();
};
$("query").oninput = listJets;
$("closeRecords").onclick = () => $("records").close();
$("results").onclick = (e) => {
  const row = e.target.closest("button");
  if (!row) return;
  const d = jets[+row.dataset.index];
  let t = catalog.findIndex((v) => v.code === d.code);
  if (t < 0) {
    t = catalog.length;
    catalog.push({ ...d, shape: "generic", scans: [], ground: false });
  }
  $("method").value = "client";
  $("model").onchange({ target: { value: t } });
  $("records").close();
};
