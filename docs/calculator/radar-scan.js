const historyCache = new Map();
function response(tx, target, m, env, t) {
  const agl = max(0, target.y * 1000 - env.floor);
  const path = tx.multipath ?? radarGlobals.radarAntipodEffect;
  const echo =
    env.surface && path && !catalog[target.t].ground
      ? clamp(
          path[1] +
            (path[3] - path[1]) *
              clamp((agl - path[0]) / (path[2] - path[0]), 0, 1),
          0,
          1,
        )
      : 0;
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
  return { echo, clutter, pulse, eligible, scatter, agl };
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
    attempts = 0;
  const memory =
    tx.memory ?? tx.period * radarGlobals.radarDetectedTargetActivityTimeMult;
  for (let n = Math.floor(start / stride); n * stride - start <= 100; n++) {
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
    if (t < 0 || t > 100) continue;
    const u = at(a, t),
      v = at(b, t),
      m = sample(u, v, method, t);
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
    attempts++;
    events.push({
      t,
      hit,
      hits,
      attempts,
      lastHit,
      reason: m.state,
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
  const sig = JSON.stringify([units[i], units[j], env, method()]);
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
    scale = (w - left - 5) / 100;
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
      e.type === "L" ? "#ffcd6b" : e.type === "M" ? "#f68574" : "#c9fff5";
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
  const p = k / n,
    z = 1.96,
    h = 1 + (z * z) / n,
    mid = (p + (z * z) / (2 * n)) / h,
    err = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / h;
  const pct = (x) => (100 * clamp(x, 0, 1)).toFixed(1) + "%";
  $("measured").textContent =
    "实测 " +
    pct(p) +
    " · 95% Wilson 区间 " +
    pct(mid - err) +
    " – " +
    pct(mid + err);
}

const fieldLogs = new Map();
const blankLog = { rows: [], text: "" };
function scenarioKey() {
  return JSON.stringify([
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
function applyLog(text) {
  const rows = [];
  for (const line of text.trim().split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = line.trim().match(/^(\d+(?:\.\d+)?)\s*[,，\s]\s*([HML])$/i);
    if (!match || +match[1] > 100 || +match[1] <= (rows.at(-1)?.t ?? -1)) {
      $("logState").textContent =
        "第 " + (rows.length + 1) + " 行格式或时间有误，原记录未变。";
      return;
    }
    rows.push({ t: +match[1], type: match[2].toUpperCase() });
  }
  if (rows.length) fieldLogs.set(scenarioKey(), { rows, text });
  else fieldLogs.delete(scenarioKey());
  $("trials").value = rows.length || "";
  $("positives").value = rows.length
    ? rows.filter((r) => r.type !== "M").length
    : "";
  measured();
  $("logState").textContent = rows.length
    ? "已载入 " + rows.length + " 次观测"
    : "已清空";
  dirty = true;
}
function observedState(rows, tx, t) {
  const i = rows.findLastIndex((e) => e.t <= t);
  if (i < 0 || !tx) return "暂无观测";
  const e = rows[i];
  const last = rows.slice(0, i + 1).findLast((r) => r.type !== "M");
  const held = last?.type === "L" ? tx.coast : tx.memory;
  let status = e.type === "L" ? "锁定" : e.type === "H" ? "检出" : "漏检";
  if (last && held != null && t - last.t > held) status += " · 已过配置时限";
  else if (e.type === "M" && last && held != null) status += " · 外推窗口";
  const first = rows.find((r) => r.type === "L" && r.t <= t);
  return (
    "最近观测 " +
    e.t +
    " s · " +
    status +
    (first ? " · 首次锁定 " + first.t + " s" : "")
  );
}
