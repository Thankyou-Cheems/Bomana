const historyCache = new Map();
function response(tx, target, m, env, t) {
  const agl = max(0, target.y * 1000 - env.floor);
  const path = tx.multipath;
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
  const visible = m.state === "扫中";
  const margin = clamp(1 - m.dist / max(0.001, m.reach), 0, 1);
  const probability = visible
    ? clamp(0.5 + 0.5 * margin, 0, 1) *
      (1 - 0.55 * echo) *
      (1 - clutter) *
      (1 - pulse)
    : 0;
  return { echo, clutter, pulse, probability, agl };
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
    confirmed = false,
    locked = false,
    hits = 0,
    attempts = 0;
  const memory = tx.memory ?? tx.period * 1.5;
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
      t = begin + (row % 2 ? 1 - f : f) * stride;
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
    const hit = trial(n, seed) < conditions.probability;
    if (t - lastHit > memory) {
      confirmed = false;
      locked = false;
    }
    if (hit) {
      confirmed = t - lastHit <= memory;
      locked = tx.track && env.lock && confirmed;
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
      locked,
      confirmed,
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
    lock: $("lock").checked,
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
      ? "失跟"
      : "搜索"
    : !last.hit
      ? "外推"
      : last.locked
        ? "模拟锁定"
        : last.confirmed
          ? "跟踪"
          : "初获";
  const c = response(tx, units[j], m, env, time);
  const effects =
    [
      c.echo ? "多径 " + Math.round(c.echo * 100) + "%" : "",
      c.clutter ? "地杂波" : "",
      c.pulse ? "干扰" : "",
    ]
      .filter(Boolean)
      .join(" · ") || "无附加损失";
  const summary = last
    ? last.hits +
      "/" +
      last.attempts +
      " · " +
      Math.round((100 * last.hits) / last.attempts) +
      "%"
    : "未采样";
  return { status, summary, effects, history, last };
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
