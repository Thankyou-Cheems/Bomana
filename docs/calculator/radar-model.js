const D = Math.PI / 180,
  { sin, cos, hypot, atan2, min, max } = Math,
  clamp = (v, a, b) => min(b, max(a, v));
const radar = (u) => catalog[u.t].scans[u.mode] ?? null;
const wrap = (v) => (((v % 360) + 540) % 360) - 180;
const displayArea = (x) => x.toFixed(x < 1 ? 3 : 2);
function airframeMesh({ length, span, shape }) {
  const { sin, cos } = Math,
    D = Math.PI / 180;
  const faces = [],
    w = length ? (span / length) * 0.5 : 0.5;
  function face(l, ...v) {
    faces.push([l, v]);
  }
  function box(x, y, z, a, b, c, l) {
    const ring = (h) =>
      [
        [-a, -c],
        [a, -c],
        [a, c],
        [-a, c],
      ].map(([i, j]) => [i + x, h, z + j]);
    let lo = ring(y - b),
      hi = ring(y + b);
    face(l, ...hi);
    face(l - 22, ...lo);
    for (let i = 0; i < 4; i++) {
      let j = (i + 1) % 4;
      face(l - 12 - i * 4, lo[i], hi[i], hi[j], lo[j]);
    }
  }
  function hull(x, y, s, rows, l) {
    let prev;
    for (const [z, a, b, h = 0] of rows) {
      let r = Array.from({ length: 10 }, (_, i) => [
        x + a * s * cos(i * 36 * D),
        y + (h + b * sin(i * 36 * D)) * s,
        z,
      ]);
      if (prev)
        for (let i = 0; i < 10; i++) {
          let j = (i + 1) % 10;
          face(
            l + 20 * sin(i * 36 * D) - 9 * cos(i * 36 * D),
            prev[i],
            prev[j],
            r[j],
            r[i],
          );
        }
      else face(l - 25, ...r);
      prev = r;
    }
    face(l - 20, ...prev);
  }
  if (shape === "nighthawk") {
    for (let s of [-1, 1]) {
      const nose = [0, 0, 0.5],
        top = [0, 0.115, 0.12],
        aft = [0, 0.078, -0.28],
        wing = [s * w, 0, -0.37],
        end = [s * 0.104, 0, -0.48],
        lip = [s * 0.11, 0.04, 0.19];
      face(44, nose, top, lip);
      face(29, lip, top, aft);
      face(53, lip, aft, wing);
      face(39, wing, aft, end);
      face(35, end, aft, [0, 0, -0.4]);
      face(
        28,
        [s * 0.065, 0, -0.28],
        [s * 0.15, 0.14, -0.41],
        [s * 0.182, 0.157, -0.5],
        end,
      );
    }
  } else if (["lightning", "falcon"].includes(shape)) {
    const dual = shape === "falcon";
    hull(
      0,
      0,
      1,
      [
        [-0.42, 0.067, 0.041],
        [-0.18, 0.103, 0.067],
        [0.052, 0.105, 0.063],
        [0.17, 0.074, 0.065],
        [0.33, 0.046, 0.041],
        [0.5, 0, 0],
      ],
      48,
    );
    for (let s of [-1, 1]) {
      const pt = (x, z, y = 0) => [x * s, y, z];
      const tip = pt(w, dual ? -0.145 : -0.106),
        edge = pt(w * 0.95, dual ? -0.245 : -0.188),
        joint = pt(0.12, -0.15, 0.042);
      face(
        57,
        pt(0.05, 0.225, 0.017),
        tip,
        edge,
        pt(0.125, -0.3),
        pt(0.06, -0.31),
      );
      face(71, pt(0.065, 0.2, 0.032), tip, joint);
      face(
        48,
        pt(0.063, 0.235, 0.031),
        pt(0.13, 0.102, 0.044),
        pt(0.12, -0.16, 0.047),
        pt(0.055, -0.238, 0.056),
      );
      face(
        81,
        pt(w * 0.88, dual ? -0.106 : -0.071, 0.008),
        tip,
        edge,
        pt(w * 0.88, dual ? -0.236 : -0.201, 0.008),
      );
      face(50, tip, edge, pt(0.125, -0.3), joint);
      face(
        39,
        pt(0.04, -0.24, 0.02),
        pt(0.205, -0.405, 0.009),
        pt(0.177, -0.48),
        pt(0.04, -0.405),
      );
      face(
        63,
        pt(0.086, -0.135, 0.032),
        pt(dual ? 0.126 : 0.151, -0.327, 0.16),
        pt(dual ? 0.131 : 0.155, -0.403, 0.154),
        pt(0.08, -0.38, 0.018),
      );
      face(
        38,
        pt(0.087, -0.22, 0.03),
        pt(dual ? 0.126 : 0.151, -0.327, 0.16),
        pt(dual ? 0.131 : 0.155, -0.403, 0.154),
      );
      face(
        20,
        pt(0.051, 0.16, 0.045),
        pt(0.104, 0.115, 0.018),
        pt(0.108, 0.15, -0.026),
        pt(0.06, 0.2, -0.02),
      );
      if (dual || s === 1)
        hull(
          dual ? s * 0.053 : 0,
          0,
          dual ? 0.7 : 1,
          [
            [-0.49, 0.043, 0.042],
            [-0.433, 0.057, 0.056],
            [-0.24, 0.065, 0.062],
          ],
          28,
        );
    }
    hull(
      0,
      0.052,
      1,
      [
        [0.04, 0, 0],
        [0.147, 0.042, 0.043],
        [0.244, 0.03, 0.036],
        [0.322, 0, 0],
      ],
      22,
    );
  } else if (length) {
    const delta = shape === "delta" || shape === "canard",
      twin = shape === "twin" || shape === "eagle";
    if (shape === "canard")
      for (let i of [-1, 1])
        face(
          76,
          [0, 0, 0.315],
          [i * 0.15, 0.158, 0.02],
          [i * 0.133, 0.121, 0.019],
          [0, 0, 0.198],
        );
    hull(
      0,
      0,
      1,
      [
        [-0.46, 0.052, 0.045],
        [-0.23, 0.077, 0.063],
        [0.08, 0.068, 0.063],
        [0.3, 0.048, 0.048],
        [0.44, 0.021, 0.023],
        [0.5, 0.002, 0.002],
      ],
      57,
    );
    hull(
      0,
      0.05,
      1,
      [
        [0.04, 0.009, 0.005],
        [0.16, 0.041, 0.048],
        [0.25, 0.033, 0.04],
        [0.31, 0, 0],
      ],
      21,
    );
    for (let i of [-1, 1]) {
      let p = (x, z, y = 0) => [i * x, y, z];
      face(
        68,
        p(0.022, 0.25),
        p(w, delta ? -0.26 : -0.11),
        p(w, delta ? -0.34 : -0.21),
        p(0.028, delta ? -0.37 : -0.23),
      );
      face(43, p(0.065, -0.14), p(w, -0.19), p(0.05, -0.215));
      if (!delta)
        face(
          60,
          p(0.025, -0.22),
          p(w * 0.59, -0.4),
          p(w * 0.55, -0.47),
          p(0.02, -0.45),
        );
      box(i * w, 0, delta ? -0.28 : -0.13, 0.005, 0.006, 0.071, 82);
      if (twin || i === 1) {
        let x = twin ? 0.069 : 0;
        face(
          53,
          p(x, -0.14, 0.028),
          p(x + 0.014, -0.37, 0.18),
          p(x + 0.014, -0.435, 0.175),
          p(x, -0.45, 0.025),
        );
        hull(
          i * x,
          0,
          0.72,
          [
            [-0.5, 0.06, 0.056],
            [-0.38, 0.073, 0.07],
            [-0.11, 0.074, 0.071],
            [0.105, 0.05, 0.05],
          ],
          34,
        );
      }
    }
  } else if (shape === "heli") {
    hull(
      0,
      0,
      1,
      [
        [-0.5, 0.01, 0.017, 0.06],
        [-0.16, 0.036, 0.04],
        [0.1, 0.086, 0.084],
        [0.28, 0.068, 0.06],
        [0.38, 0, 0],
      ],
      45,
    );
    box(0, 0, 0, 0.21, 0.014, 0.05, 67);
    box(0, 0.105, 0.03, 0.015, 0.07, 0.015, 38);
    box(0, 0.15, 0.03, 0.5, 0.004, 0.013, 72);
    box(0, 0.15, 0.03, 0.013, 0.004, 0.5, 72);
    box(0, 0.087, -0.45, 0.012, 0.068, 0.04, 70);
    box(0, 0.19, 0.03, 0.05, 0.024, 0.05, 33);
  } else {
    if (shape === "ground") {
      box(0, 0, 0, 0.21, 0.09, 0.4, 58);
      for (let i of [-1, 1]) box(0.208 * i, -0.04, 0, 0.048, 0.083, 0.43, 28);
      for (let i of [-1, 1]) box(0.076 * i, 0.2, 0.26, 0.012, 0.012, 0.24, 75);
    } else {
      hull(
        0,
        0,
        1,
        [
          [-0.5, 0.065, 0.04],
          [-0.32, 0.088, 0.063],
          [0.28, 0.082, 0.06],
          [0.5, 0.001, 0.055],
        ],
        54,
      );
      box(0, 0.067, 0.22, 0.041, 0.03, 0.05, 70);
    }
    const s = shape === "ground" ? 1 : 0.38;
    box(0, 0.13 * s + 0.045, -0.04, 0.142 * s, 0.08 * s, 0.17 * s, 64);
    box(0, 0.29 * s + 0.045, -0.12, 0.016 * s, 0.12 * s, 0.016 * s, 50);
    box(0, 0.38 * s + 0.045, -0.12, 0.145 * s, 0.057 * s, 0.018 * s, 76);
  }
  return faces;
}
const meshes = [];
function meshFor(i) {
  return (meshes[i] ??= airframeMesh(catalog[i]));
}
function profile(t, N = 192, steps = 72) {
  const cv = document.createElement("canvas");
  cv.width = cv.height = N;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  return Array.from({ length: steps }, (_, i) => {
    let a = (i * 2 * Math.PI) / steps;
    ctx.clearRect(0, 0, N, N);
    for (const [, ps] of meshFor(t)) {
      ctx.beginPath();
      for (let [x, y, z] of ps)
        ctx.lineTo(
          N * (0.5 + 0.83 * (x * cos(a) - z * sin(a))),
          N * (0.5 - 0.83 * y),
        );
      ctx.fill();
    }
    const data = ctx.getImageData(0, 0, N, N).data;
    let n = 0;
    for (let j = 3; j < data.length; j += 4) n += data[j];
    return n / (N * N * 255);
  });
}
const curves = [];
function factor(t, angle) {
  let v = (curves[t] ??= profile(t)),
    i = ((((angle % 360) + 360) % 360) * v.length) / 360,
    k = Math.floor(i);
  return (v[k] * (1 - i + k) + v[(k + 1) % v.length] * (i - k)) / v[0];
}
function bodyArea(d, aspect, elevation = 0) {
  const [front, side, rear] = d.multipliers;
  const c = cos(aspect * D) * cos(elevation * D);
  return (
    0.0140697 *
    (d.length + d.span) ** 1.9 *
    (side + Math.abs(c) * ((c >= 0 ? front : rear) - side))
  );
}
function section(u, aspect, method, elevation = 0) {
  const d = catalog[u.t];
  if (method === "client" && d.length) return bodyArea(d, aspect, elevation);
  return u.rcs * (method === "proxy" ? factor(u.t, aspect) : 1);
}
function sweepFraction(row, f) {
  return !radarGlobals.radarScanPatternsBarsOneWay && row % 2 ? 1 - f : f;
}
function sweep(a, seconds) {
  const tx = radar(a);
  if (!tx || a.off) return null;
  const phase = (seconds / tx.period + a.phase) % 1,
    row = Math.floor(phase * tx.bars),
    fraction = phase * tx.bars - row;
  const x = sweepFraction(row, fraction);
  const elevation = clamp((row - (tx.bars - 1) / 2) * tx.step, ...tx.elevation);
  return { phase, row, elevation, az: (2 * x - 1) * tx.width };
}
function reflection(tx, target, env) {
  const agl = max(0, target.y * 1000 - env.floor);
  const path = tx?.multipath;
  if (
    !tx?.groundMultipath ||
    !env.surface ||
    !path ||
    catalog[target.t].ground ||
    agl > path[2]
  )
    return { agl, echo: 0, offset: 0 };
  const [lo, x, hi, y] = path;
  const echo =
    hi === lo ? x : x + (y - x) * clamp((agl - lo) / (hi - lo), 0, 1);
  return { agl, echo, offset: 2 * agl * echo };
}
function axisGain(low, high, left, right, width, leak, scale = 1) {
  const overlap = clamp(min(high, right) - max(low, left), 0, width);
  return (overlap + (width - overlap) * leak) * scale;
}
function combinedGain(range, speed, angle) {
  return angle * range * speed;
}
function velocityWindow(signal, closing, ground, elevation) {
  const raw = closing - (signal.beamRelative ? ground : 0);
  const speed = signal.absolute ? Math.abs(raw) : raw;
  const center = signal.beamRelative ? 0 : ground;
  const main =
    signal.notch > 0 &&
    elevation < signal.elevationCap &&
    Math.abs(speed - center) < signal.notch / 2;
  const zero = signal.zero > 0 && Math.abs(speed) < signal.zero / 2;
  return { speed, main, zero, center };
}
function sample(a, b, method = "client", seconds = 0, env = surfaceSettings()) {
  const tx = radar(a),
    dx = b.x - a.x,
    dz = b.z - a.z,
    d = hypot(dx, dz),
    path = reflection(tx, b, env),
    dy = b.y - a.y - path.offset / 1000,
    dist = hypot(d, dy);
  const az = atan2(dx, dz) / D,
    bearing = wrap(az - a.h),
    aspect = wrap(az + 180 - b.h),
    elevation = atan2(dy, d) / D;
  const sigma = section(b, aspect, method, elevation);
  const reach = tx ? min(tx.cap, tx.km * (sigma / tx.ref) ** 0.25) : 0;
  const beam = sweep(a, seconds);
  const closing =
    (a.v * cos(bearing * D) + b.v * cos(aspect * D)) * cos(elevation * D) +
    ((a.climb || 0) - (b.climb || 0)) * sin(elevation * D);
  const ground =
    a.v * cos(bearing * D) * cos(elevation * D) +
    (a.climb || 0) * sin(elevation * D);
  const window = tx ? velocityWindow(tx, closing, ground, elevation) : null;
  const speed = window?.speed;
  const shape = catalog[b.t].shape;
  let state = "等待";
  if (!tx) state = "未配置";
  else if (!beam) state = "静默";
  else if (d < 0.001) state = "垂直重叠";
  else if (
    (shape === "ground" && tx.land === false) ||
    (shape === "ship" && tx.sea === false) ||
    (!catalog[b.t].ground && tx.air === false) ||
    (tx.key === "ATM" && catalog[b.t].ground) ||
    (["GTM", "MTI"].includes(tx.key) && !catalog[b.t].ground)
  )
    state = "模式外";
  else if (Math.abs(bearing) > tx.width) state = "方位外";
  else if (tx.doppler && (speed < tx.doppler[0] || speed > tx.doppler[1]))
    state = "速度外";
  else if (dist < tx.minRange) state = "近界内";
  else if (dist > min(tx.maxRange, reach)) state = "超距";
  else if (
    Math.abs(elevation - clamp(elevation, ...tx.elevation)) > tx.beam[1] ||
    Math.abs(
      elevation - (tx.elevation[0] === tx.elevation[1] ? tx.elevation[0] : 0),
    ) >
      ((tx.bars - 1) * tx.step) / 2 + tx.beam[1]
  )
    state = "俯仰外";
  else if (
    Math.abs(wrap(bearing - beam.az)) <= tx.beam[0] &&
    Math.abs(elevation - beam.elevation) <= tx.beam[1]
  )
    state = "扫中";
  return {
    closing,
    ground,
    window,
    path,
    dist,
    bearing,
    aspect,
    elevation,
    sigma,
    reach,
    state,
    beam,
  };
}
function observe(a, b, method, seconds) {
  const now = sample(at(a, seconds), at(b, seconds), method, seconds);
  if (!now.beam || !["等待", "扫中"].includes(now.state)) return now;
  if (now.state === "扫中") return { ...now, age: 0 };
  const tx = radar(a),
    stride = tx.period / tx.bars;
  const pass = Math.floor((seconds + a.phase * tx.period) / stride);
  for (let n = pass; n >= pass - tx.bars; n--) {
    let when = seconds;
    for (let k = 0; k < 3; k++) {
      const x = at(a, when),
        y = at(b, when);
      const f = clamp(
        (wrap(atan2(y.x - x.x, y.z - x.z) / D - x.h) / tx.width + 1) / 2,
        0,
        1,
      );
      when =
        (n + sweepFraction(((n % tx.bars) + tx.bars) % tx.bars, f)) * stride -
        a.phase * tx.period;
    }
    if (when < 0 || when > seconds || seconds - when > tx.period) continue;
    if (sample(at(a, when), at(b, when), method, when).state === "扫中")
      return { ...now, age: seconds - when };
  }
  return now;
}
