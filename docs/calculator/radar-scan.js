const historyCache = new Map();
function surfaceSettings() {
  return { floor: +$("terrain").value, surface: $("surface").checked };
}
function response(tx, target, m, env, t) {
  const { agl, echo, offset } = m.path ?? reflection(tx, target, env);
  const clutter = tx.clutter && m.elevation < 0 ? env.clutter : 0;
  const pulse =
    env.interference && t >= env.start && t < env.start + env.duration
      ? env.interference
      : 0;
  const eligible = m.state === "扫中";
  const scatter =
    tx.clutter && m.elevation < 0 && tx.scatter?.length
      ? scatterAt(tx.scatter, -m.elevation)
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
function eventsFor(a, b, method, env, seed) {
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
  for (let n = Math.floor(start / stride); n * stride - start <= horizon; n++) {
    const begin = n * stride - start;
    let t = begin + stride / 2;
    const row = n % tx.bars;
    for (let k = 0; k < 4; k++) {
      const u = at(a, t),
        v = at(b, t);
      const f = clamp(
        (wrap(atan2(v.x - u.x, v.z - u.z) / D - u.h) / tx.width + 1) / 2,
        0,
        1,
      );
      t = begin + sweepFraction(row, f) * stride;
    }
    if (t < 0 || t > horizon) continue;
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
      tx.clutter && m.elevation < 0 ? "地杂波" : "",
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
    const v = velocityWindow(sig, m.closing, m.ground, m.elevation);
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
