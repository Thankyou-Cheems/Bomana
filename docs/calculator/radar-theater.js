const Theater = (() => {
  const scene = $("airspace"),
    graph = $("profileChart"),
    page = document.createElement("canvas");
  const palette = ["#64f0d4", "#ff966f"];
  const clock = (t) => {
    const n = Math.floor(t + 1e-6);
    return [Math.floor(n / 60), n % 60]
      .map((x) => String(x).padStart(2, "0"))
      .join(":");
  };
  const short = (t) =>
    catalog[t].name
      .replace(/^[◊◌◐▂★☆▄␙◄\s]+/u, "")
      .replace(/ 早期型| 鬼怪 II| Phantom II| 幽灵.*/, "");
  const speed = (u) => hypot(u.v, u.climb || 0);
  const planeCache = new Map();
  function geometry(index) {
    if (!planeCache.has(index)) {
      const d = catalog[index],
        shape = /^(fa_18|f_14|f_15|mig_29|su_27|su_3)/.test(d.code)
          ? "twin"
          : /^mirage_(2000|3)/.test(d.code)
            ? "delta"
            : d.shape;
      planeCache.set(
        index,
        shape === d.shape ? meshFor(index) : airframeMesh({ ...d, shape }),
      );
    }
    return planeCache.get(index);
  }
  function surface(canvas, w = canvas.clientWidth, h = canvas.clientHeight) {
    const scale = min(devicePixelRatio || 1, 2);
    const width = Math.round(w * scale),
      height = Math.round(h * scale);
    if (width !== canvas.width || height !== canvas.height) {
      canvas.width = width;
      canvas.height = height;
    }
    const c = canvas.getContext("2d");
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.clearRect(0, 0, w, h);
    return c;
  }
  let yaw = 0.43,
    pitch = 0.58,
    factor = 1,
    wide = false,
    hits = [],
    follow = true,
    frameId;
  let chartKey, chartLimits;
  const reset = () => {
    chartKey=null;
    yaw = 0.43;
    pitch = 0.58;
    factor = 1;
    wide = false;
    follow = true;
    frameId = null;
  };
  function grid(c, w, h, x, z, s, project) {
    const unit = 10 ** Math.floor(Math.log10(96 / s));
    const step =
      [1, 2, 5, 10].map((n) => n * unit).find((r) => r * s >= 66) ?? unit * 10;
    const span = (max(w, h) * 1.6) / s,
      left = Math.floor(x / step),
      top = Math.floor(z / step);
    const n = Math.ceil(span / step);
    c.save();
    c.lineWidth = 1;
    for (let k = -n; k <= n; k++) {
      for (const side of [0, 1]) {
        const index = (side ? top : left) + k;
        const point = (a) =>
          side ? project(a, 0, index * step) : project(index * step, 0, a);
        const mid = side ? x : z;
        path(
          [point(mid - span), point(mid + span)],
          index % 5 === 0 ? "#91c6d330" : "#91c6d315",
          false,
          1,
          c,
        );
      }
    }
    for (let i = -8; i <= 8; i++) {
      for (let j = -8; j <= 8; j++) {
        const [a, b] = project((left + i) * step, 0, (top + j) * step);
        c.fillStyle = "#c0e8ec45";
        c.fillRect(a - 0.8, b - 0.8, 1.6, 1.6);
      }
    }
    for (const r of [step * 2, step * 4]) {
      const p = (k) => project(x + sin(D * k) * r, 0, z + cos(D * k) * r);
      c.setLineDash([6, 6]);
      path(
        Array.from({ length: 121 }, (_, i) => p(i * 3)),
        "#86bfcc3d",
        false,
        1,
        c,
      );
      c.setLineDash([]);
      for (let k = 0; k < 360; k += 10) {
        const a = p(k),
          b = p(k + 0.2);
        c.fillStyle = "#b9dfe252";
        c.fillRect(a[0] - 1, b[1] - 1, 2, 2);
      }
    }
    c.restore();
    $("ruler").style.width = step * s + "px";
    $("ruler").textContent =
      step >= 1 ? step + " km" : Math.round(step * 1000) + " m";
  }
  function sector(c, screen, plane, scale, limit, sec) {
    const u = plane.u,
      tx = radar(u),
      beam = sweep(u, sec);
    if (!beam) return;
    const color = palette[plane.team];
    const height = u.pitch || 0,
      h = u.h * D;
    const radius = min(tx.maxRange, limit / scale);
    const origin = screen(u);
    function project(az, el) {
      const ca = cos(az * D),
        sa = sin(az * D),
        ce = cos(el * D),
        se = sin(el * D);
      const f = ce * ca * cos(height) - se * sin(height),
        r = ce * sa;
      return screen({
        x: u.x + radius * (f * sin(h) + r * cos(h)),
        z: u.z + radius * (f * cos(h) - r * sin(h)),
        y: u.y + radius * (ce * ca * sin(height) + se * cos(height)),
      });
    }
    const arc = Array.from({ length: 41 }, (_, k) =>
      project((k / 20 - 1) * tx.width, 0),
    );
    c.save();
    path([origin, ...arc], color + "0a", true, 1, c);
    c.setLineDash([5, 7]);
    path([origin, ...arc, origin], color + "4d", false, 1, c);
    c.setLineDash([]);
    const edge = Array.from({ length: 25 }, (_, k) => {
      const a = (k * Math.PI) / 12;
      return project(
        beam.az + tx.beam[0] * cos(a),
        beam.elevation + tx.beam[1] * sin(a),
      );
    });
    path(edge, color + "63", true, 1, c);
    path([origin, edge[0], edge[12]], color + "24", true, 1, c);
    path(
      [origin, project(beam.az, beam.elevation)],
      color + "ae",
      false,
      1.4,
      c,
    );
    c.restore();
  }
  function render({
    planes,
    focus,
    shots = [],
    events = [],
    key = focus.join("/"),
    sweepTime,
  }) {
    const w = scene.clientWidth,
      h = scene.clientHeight;
    if (!w || !h) return;
    const c = surface(scene),
      small = w < 590;
    const chosen = focus
      .map((id) => planes.find((p) => p.id === id))
      .filter(Boolean);
    const basis = wide || !chosen.length ? planes : chosen;
    hits = [];
    if (!basis.length) return;
    const middle = (k) =>
      (min(...basis.map((p) => p.u[k])) + max(...basis.map((p) => p.u[k]))) / 2;
    const x = middle("x"),
      z = middle("z"),
      y = middle("y");
    if (follow && chosen.length === 2 && !wide && pitch !== Math.PI / 2) {
      const [a, b] = chosen.map((p) => p.u);
      const dx = b.x - a.x,
        dz = b.z - a.z;
      const target = atan2(dz, dx) + 0.24;
      if (frameId !== key) yaw = target;
      else if (hypot(dx, dz) > 0.32) {
        let shift = wrap((target - yaw) / D);
        if (Math.abs(shift) > 90) shift -= Math.sign(shift) * 180;
        yaw += shift * D;
      }
      frameId = key;
    }
    const ca = cos(yaw),
      sa = sin(yaw),
      ct = cos(pitch),
      st = sin(pitch);
    const rotate = (i, j, k, sz = 1) => [
      (i * ca + k * sa) * sz,
      ((i * sa - k * ca) * st - j * ct) * sz,
      ((i * sa - k * ca) * ct + j * st) * sz,
    ];
    const offsets = basis.map(({ u }) => rotate(u.x - x, u.y - y, u.z - z));
    const extent = wide ? 0.83 : 0.52;
    const sx =
      (w * (small ? 0.84 : 1) * extent) /
      max(1.6, ...offsets.map((a) => 2 * Math.abs(a[0])));
    const sy =
      (h * (wide ? 0.64 : 0.43)) /
      max(1.15, ...offsets.map((a) => 2 * Math.abs(a[1])));
    const s = min(sx, sy) * factor;
    const project = (i, j, k) => {
      const a = rotate(i - x, j - y, k - z, s);
      return [a[0] + w * 0.5, a[1] + h * (small ? 0.54 : 0.506), a[2]];
    };
    const screen = (p) => project(p.x, p.y, p.z);
    grid(c, w, h, x, z, s, project);
    if (sweepTime != null)
      for (const p of chosen)
        sector(c, screen, p, s, hypot(w, h) * 0.51, sweepTime);
    const active = [],
      other = [];
    for (const plane of planes) {
      const { u, team, id } = plane;
      const [X, Y, Z] = screen(u);
      const selected = focus.includes(id);
      if (X < -140 || Y < -120 || X > w + 140 || Y > h + 120) continue;
      const color = palette[team];
      const marker = { ...plane, X, Y, Z, selected, color };
      (selected ? active : other).push(marker);
      hits.push({ id, X, Y });
      const foot = project(u.x, 0, u.z);
      c.setLineDash([3, 5]);
      path([[X, Y], foot], color + (selected ? "ad" : "35"), false, 1, c);
      c.setLineDash([]);
      if (selected) {
        c.strokeStyle = color + "80";
        c.beginPath();
        c.ellipse(foot[0], foot[1], 7, 7 * st, 0, 0, Math.PI * 2);
        c.stroke();
      }
      const points = [[X, Y]],
        feet = [foot];
      const period = selected ? 0.4 : 1;
      for (let n = 1; n <= (selected ? 60 : 12); n++) {
        const past = plane.past(n * period);
        if (!past) break;
        points.push(screen(past));
        feet.push(project(past.x, 0, past.z));
      }
      if (points.length > 1) {
        const [a, b] = points.at(-1);
        const gradient = c.createLinearGradient(X, Y, a, b);
        gradient.addColorStop(0, color + (selected ? "f5" : "90"));
        gradient.addColorStop(1, color + "06");
        if (selected && pitch < 1.46) {
          path([...points, ...feet.reverse()], color + "0d", true, 1, c);
        }
        path(points, gradient, false, selected ? 2.4 : 1.25, c);
      }
    }
    if (active.length === 2) {
      const [a, b] = active;
      c.setLineDash([4, 6]);
      path(
        [
          [a.X, a.Y],
          [b.X, b.Y],
        ],
        "#cbe3ed66",
        false,
        1,
        c,
      );
      c.setLineDash([]);
    }
    for (const { u, X, Y, color } of other) {
      const [dx, dy] = rotate(sin(u.h * D), 0, cos(u.h * D));
      c.save();
      c.translate(X, Y);
      c.rotate(atan2(dy, dx));
      path(
        [
          [7, 0],
          [-5, 3.8],
          [-3, 0],
          [-5, -3.8],
        ],
        color + "cc",
        true,
        1,
        c,
      );
      c.restore();
    }
    const separation =
      active.length === 2
        ? hypot(active[0].X - active[1].X, active[0].Y - active[1].Y)
        : Infinity;
    const size = min(
      w * 0.17,
      h * 0.215,
      wide ? 48 : 138,
      max(22, separation * 0.72),
    );
    const labels = [];
    for (const p of active.sort((a, b) => a.Z - b.Z)) {
      const { u, team, X, Y, color } = p;
      const bank = u.bank || 0;
      const r = size * 0.54;
      if (!wide) {
        c.lineWidth = 1;
        for (const sign of [1, -1])
          for (const dir of [1, -1]) {
            path(
              [
                [X + sign * r, Y + dir * (r - 8)],
                [X + sign * r, Y + dir * r],
                [X + sign * (r - 8), Y + dir * r],
              ],
              color + "a8",
              false,
              1.1,
              c,
            );
          }
      }
      drawPlane(
        c,
        geometry(u.t),
        rotate,
        X,
        Y,
        size,
        team,
        u.h * D,
        u.pitch,
        bank,
      );
      labels.push({ ...p, r });
    }
    for (const { pos, points, team } of shots) {
      const [a, b] = screen(pos);
      c.save();
      path([...points.map(screen), [a, b]], palette[team], false, 1.6, c);
      c.fillStyle = "#ffe6a1";
      c.shadowColor = "#ffcd68";
      c.shadowBlur = 8;
      c.beginPath();
      c.arc(a, b, 3, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }
    for (const { u, team } of events) {
      const [a, b] = screen(u);
      c.strokeStyle = palette[team];
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(a, b, 14, 0, 2 * Math.PI);
      c.stroke();
      for (const k of [1, -1])
        path(
          [
            [a - 8, b + 8 * k],
            [a + 8, b - 8 * k],
          ],
          palette[team],
          false,
          2,
          c,
        );
    }
    const occupied = [];
    for (const { u, X, Y, r, color, tag } of labels) {
      if (X < 0 || X > w || Y < 0 || Y > h) continue;
      const line = tag + "  " + short(u.t);
      c.font = "600 " + (small ? 11 : 13) + "px system-ui";
      const width = clamp(
        c.measureText(line).width + 19,
        small ? 100 : 125,
        small ? 132 : 190,
      );
      const height = wide ? 24 : small ? 37 : 43;
      const x1 = clamp(X - width / 2, 9, w - width - 10);
      const top = Y - r - height - 10,
        below = Y + r + 10,
        side = Y - height / 2;
      const spots = [
        [x1, top],
        [x1, below],
        [X - r - width - 11, side],
        [X + r + 11, side],
      ];
      if (Y > h * 0.5) [spots[0], spots[1]] = [spots[1], spots[0]];
      if (separation < width + 20 && labels.length > 1 && labels[0].X === X)
        spots[0] = [x1, top];
      const candidate = spots.find(
        ([x, y]) =>
          x > 4 &&
          x + width < w - 5 &&
          y > 65 &&
          y + height < h - 63 &&
          !occupied.some(
            ([a, b, d]) =>
              a < x + width + 4 &&
              a + d + 4 > x &&
              Math.abs(b - y) < height + 4,
          ) &&
          !labels.some(
            (p) =>
              p.X !== X &&
              p.X + p.r > x &&
              p.X - p.r < x + width &&
              p.Y + p.r > y &&
              p.Y - p.r < y + height,
          ),
      );
      const [lx, ly] = candidate || [
        x1,
        clamp(occupied.length ? below : top, 65, h - height - 60),
      ];
      occupied.push([lx, ly, width]);
      c.fillStyle = "#091722f2";
      c.fillRect(lx, ly, width, height);
      c.fillStyle = color;
      c.fillRect(lx, ly, 2, height);
      c.fillText(line, lx + 8, ly + 16, width - 12);
      if (!wide) {
        c.fillStyle = "#c4d5df";
        c.font = (small ? 10 : 11) + "px monospace";
        c.fillText(
          Math.round(u.y * 1000) +
            " m   " +
            Math.round(speed(u) * 3.6) +
            " km/h",
          lx + 8,
          ly + height - 7,
          width - 14,
        );
      }
    }
  }
  const values = {
    height: (u) => u.y * 1000,
    speed: (u) => speed(u) * 3.6,
    climb: (u) => u.climb || 0,
    pitch: (u) => u.pitch / D,
    bank: (u) => u.bank / D,
    ias: (u) => AirBattle.wingState(u.t, u)?.ias,
    mach: (u) => AirBattle.wingState(u.t, u)?.mach,
    limit: (u) => {
      const w = AirBattle.wingState(u.t, u);
      return w ? w.ratio * 100 : null;
    },
    energy: (u) => u.y * 1000 + speed(u) ** 2 / 19.62,
  };
  function chart({ key, start, end, series, now, markers }) {
    const w = graph.clientWidth,
      h = graph.clientHeight;
    if (!w || !h) return;
    const kind = $("quantity").value;
    const k = [key, w, h, kind, start, end].join("/");
    const lines =
      kind === "distance" ? [palette[0]] : series.map((p) => palette[p.team]);
    const x = (t) => clamp((t - start) / (end - start), 0, 1) * w;
    const read = (t) => {
      const poses = series.map((p) => p.at(t));
      if (kind === "turn")
        return poses.map((p, i) => {
          if (!p || t < start + 5) return null;
          const s = series[i];
          if (s.segment && s.segment(t - 5) !== s.segment(t)) return null;
          const prev = s.at(t - 5);
          return prev ? AirBattle.arc(prev, p)?.angle : null;
        });
      return kind === "distance"
        ? [poses.every(Boolean) ? AirBattle.gap(...poses) : null]
        : poses.map((p) => (p ? values[kind](p) : null));
    };
    const y = (v) =>
      5 +
      ((chartLimits.high - v) / (chartLimits.high - chartLimits.low)) *
        (h - 26);
    if (chartKey !== k) {
      chartKey = k;
      const c = surface(page, w, h);
      const count = max(Math.ceil((end - start) * 3), Math.round(w));
      const rows = Array.from({ length: count + 1 }, (_, i) =>
        read(start + ((end - start) * i) / count),
      );
      const points = rows.flat().filter((v) => v != null);
      chartLimits = {
        low: min(0, ...points),
        high: max(kind === "limit" ? 105 : 1, ...points),
      };
      if (kind === "limit") {
        c.fillStyle = "#ff934326";
        c.fillRect(0, 4, w, y(100) - 4);
        path(
          [
            [0, y(100)],
            [w, y(100)],
          ],
          "#ffa550aa",
          false,
          1,
          c,
        );
      }
      for (const v of [0, 0.5, 1]) {
        const y0 = 5 + v * (h - 26);
        path(
          [
            [0, y0],
            [w, y0],
          ],
          "#8daeb724",
          false,
          1,
          c,
        );
      }
      for (let i = 0; i <= 6; i++) {
        const offset = (w * i) / 6;
        path(
          [
            [offset, 3],
            [offset, h - 18],
          ],
          "#8daeb724",
          false,
          1,
          c,
        );
        c.font = "11px monospace";
        c.fillStyle = "#819ead";
        c.textAlign = i === 0 ? "left" : i === 6 ? "right" : "center";
        c.fillText(clock(start + ((end - start) * i) / 6), offset, h - 3);
      }
      for (let j = 0; j < lines.length; j++) {
        let last = null;
        c.beginPath();
        for (let i = 0; i < rows.length; i++) {
          const v = rows[i][j];
          if (v != null)
            c[
              last == null || (kind === "bank" && Math.abs(last - v) > 180)
                ? "moveTo"
                : "lineTo"
            ]((w * i) / count, y(v));
          last = v;
        }
        c.strokeStyle = lines[j];
        c.lineWidth = 1.65;
        c.stroke();
      }
      for (const m of markers) {
        const a = x(m.t);
        path(
          [
            [a, 3],
            [a, h - 17],
          ],
          m.color + "50",
          false,
          1,
          c,
        );
        path(
          [
            [a - 3, 1],
            [a + 3, 1],
            [a, 6],
          ],
          m.color,
          true,
          1,
          c,
        );
      }
    }
    const c = surface(graph);
    c.drawImage(page, 0, 0, w, h);
    const cursor = x(now);
    const side = cursor < w * 0.25 ? w - 3 : 3;
    c.textAlign = side === 3 ? "left" : "right";
    c.font = "11px monospace";
    c.fillStyle = "#aec5d4";
    if (w > 500 || kind !== "distance") {
      c.fillText(
        kind === "mach"
          ? chartLimits.high.toFixed(2)
          : Math.round(chartLimits.high).toLocaleString("en-US"),
        side,
        13,
      );
      if (chartLimits.low < 0)
        c.fillText(Math.round(chartLimits.low).toString(), side, h - 22);
    }
    c.fillStyle = "#ffbf5920";
    c.fillRect(0, 0, cursor, h - 18);
    path(
      [
        [cursor, 0],
        [cursor, h - 15],
      ],
      "#ffcc80",
      false,
      1.6,
      c,
    );
    const current = read(now);
    current.forEach((v, i) => {
      if (v == null) return;
      c.fillStyle = lines[i];
      c.beginPath();
      c.arc(cursor, y(v), 3.5, 0, Math.PI * 2);
      c.fill();
    });
    $("currentMetric").textContent = current
      .map((v) =>
        v == null
          ? "—"
          : v.toFixed(
              kind === "distance" || kind === "mach"
                ? 2
                : kind === "limit"
                  ? 1
                  : 0,
            ),
      )
      .join(" / ");
  }

  function connect(redraw, select) {
    let drag;
    scene.onpointerdown = (e) => {
      scene.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, yaw, pitch };
    };
    scene.onpointermove = (e) => {
      if (!drag) return;
      if (hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) follow = false;
      yaw = drag.yaw + (e.clientX - drag.x) * 0.009;
      pitch = clamp(
        drag.pitch + (e.clientY - drag.y) * 0.008,
        0.16,
        Math.PI / 2,
      );
      redraw();
    };
    scene.onpointerup = (e) => {
      const rect = scene.getBoundingClientRect();
      if (drag && hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) {
        const distance = (p) =>
          hypot(e.clientX - rect.left - p.X, e.clientY - rect.top - p.Y);
        const near = hits.slice().sort((a, b) => distance(a) - distance(b))[0];
        if (near && distance(near) < 22) select(near.id);
      }
      drag = null;
    };
    scene.onpointercancel = () => (drag = null);
    const zoomBy = (amount) => {
      factor = clamp(factor * amount, 0.32, 8);
      redraw();
    };
    scene.onwheel = (e) => {
      e.preventDefault();
      zoomBy(Math.exp(-clamp(e.deltaY, -100, 100) * 0.002));
    };
    $("wide").onclick = () => {
      overview(!wide);
      redraw();
    };
    $("center").onclick = () => {
      reset();
      redraw();
    };
    $("flat").onclick = () => {
      pitch = pitch === Math.PI / 2 ? 0.58 : Math.PI / 2;
      frameId = null;
      redraw();
    };
    $("plus").onclick = () => zoomBy(1.3);
    $("minus").onclick = () => zoomBy(1 / 1.3);
    new ResizeObserver(() => {
      chartKey = null;
      redraw();
    }).observe($("mission"));
  }
  function overview(show) {
    wide = show;
    factor = 1;
    frameId = null;
    if (show) yaw = 0.43;
  }
  function controls() {
    $("wide").textContent = wide ? "双机" : "全场";
    $("wide").classList.toggle("on", wide);
    $("flat").textContent = pitch === Math.PI / 2 ? "斜视" : "俯视";
  }
  return {
    connect,
    controls,
    reset,
    overview,
    render,
    chart,
    clock,
    speed,
    short,
    palette,
  };
})();
