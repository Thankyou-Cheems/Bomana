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
const letter = (i) => "ABCDEF"[i],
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
function at(u, dt = time) {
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
function sync() {
  const u = units[sel],
    t = radar(u);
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
  $("add").disabled = units.length === 6;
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
    : "仅作目标 · 未接入雷达配置";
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
        "°"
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
    const label = t.name + (t.scans.length ? "" : " · 仅目标");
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
  u.x += old.x - now.x;
  u.z += old.z - now.z;
  sync();
}
$("mode").onchange = (e) => change({ mode: +e.target.value });
$("model").onchange = (e) => {
  let t = +e.target.value,
    u = units[sel];
  change({
    t,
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
  let n = units.length;
  obs = sel;
  sel = n;
  units.push(unit(t, (n - 3) * 8, n % 2 ? 17 : -16, 0, t === 3 ? 1 : 3, 0));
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
  if (time === 100) time = 0;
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
  let i = hits.findIndex(([a, b]) => hypot(a - x, b - y) < 42);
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
    u.x = drag.u.x + (a * cos(rot) + (b * sin(rot)) / sin(tilt)) / drag.S;
    u.z = drag.u.z + (a * sin(rot) - (b * cos(rot)) / sin(tilt)) / drag.S;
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
function unitDraw(u, i) {
  let [X, Y] = hits[i],
    color = colors[i],
    h = u.h * D,
    sz = min(units.length > 2 ? 96 : 152, W * 0.2, H * 0.32);
  let polys = meshFor(u.t)
    .map(([l, ps]) => {
      let pts = ps.map(([x, y, z]) =>
        project(x * cos(h) + z * sin(h), y, z * cos(h) - x * sin(h), sz),
      );
      return [l, pts, pts.reduce((a, p) => a + p[2], 0) / pts.length];
    })
    .sort((a, b) => a[2] - b[2]);
  ctx.save();
  ctx.translate(X, Y);
  let hue = [174, 16, 219, 44, 267, 93][i];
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
    path(p, paint, true);
    path([...p, p[0]], "rgba(21,42,59,.28)", false, 0.52);
  }
  ctx.restore();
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
  textAt(u.h + "°   " + Math.round(u.y * 1000) + " m", x, y + 25, "#b5c9d4");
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
    const bounds = list;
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
    const range = sample(u, target, method(), time).reach;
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
      to = at(u, 18);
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
  for (let ms = Math.floor(time * 1000) + 2; ms <= 100000; ms += 2) {
    if (!check(ms / 1000)) {
      skipping = false;
      continue;
    }
    if (skipping) continue;
    hit = ms;
    while (ms <= 99998 && check((ms + 2) / 1000)) ms += 2;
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
}
let last = 0;
function frame(now) {
  if (playing) {
    time = min(
      100,
      time + min(0.1, (now - last) / 1000) * Number($("speed").value),
    );
    dirty = true;
    if (time === 100) playing = false;
  }
  last = now;
  if (dirty) {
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
  time = clamp((100 * (e.clientX - r.left - 39)) / (r.width - 44), 0, 100);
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
    id.textContent = d.code + (mounted ? " · " + mounted : "");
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
    " 平台。青色为专用预览，其他机型只载入机体参数和通用示意模型，不发射雷达。";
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
