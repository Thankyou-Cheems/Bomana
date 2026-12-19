const AirBattle = (() => {
  const library = [
    ["高空迎头", 137, 135, 141, 211.384],
    ["俯冲交汇", 139, 131, 181, 254.469],
    ["贴地对头", 122, 127, 245, 279.87],
    ["中空尾追", 141, 126, 265, 303.741],
    ["低空横穿", 139, 122, 263, 308.9],
    ["近距盘旋", 118, 130, 349, 401.65],
  ].map(([title, a, b, start, end]) => ({ title, a, b, start, end }));
  const terrain = { floor: 0, surface: true, clutter: 0, interference: 0 };
  const gap = (a, b) => hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  function movement(a, b) {
    const range = gap(a, b);
    const delta = difference(speedM(a), speedM(b));
    const closing = range
      ? (delta[0] * (b.x - a.x) +
          delta[1] * (b.y - a.y) +
          delta[2] * (b.z - a.z)) /
        range
      : 0;
    return { range, closing, height: (a.y - b.y) * 1000 };
  }
  function decodeSegment([ms, x, y, z, body]) {
    const raw = Uint8Array.from(atob(body), (ch) => ch.charCodeAt(0));
    const data = new DataView(raw.buffer);
    const start = ms / 1000;
    const rows = [];
    for (let i = 0; i < raw.length; i += 16) {
      ms += data.getUint16(i, true);
      x += data.getInt16(i + 2, true);
      y += data.getInt16(i + 4, true);
      z += data.getInt16(i + 6, true);
      const q = data.getUint32(i + 8, true),
        v = data.getUint32(i + 12, true);
      const h = 90 + (((q >>> 19) & 1023) * (q >>> 31 ? -180 : 180)) / 1023;
      const pitch = (((q >>> 10) & 511) * (q & 0x40000000 ? -90 : 90)) / 511;
      const bank = ((q & 1023) * (q & 0x20000000 ? 180 : -180)) / 1023;
      const speed = (((v >>> 18) & 2047) * 500) / 2047;
      const dx = ((v >>> 9) & 511) / 511,
        dy = (v & 511) / 511;
      const dz = Math.sqrt(max(0, 1 - dx * dx - dy * dy));
      const motion = [
        (v >>> 31 ? -dx : dx) * speed,
        (v & 0x40000000 ? -dy : dy) * speed,
        (v & 0x20000000 ? -dz : dz) * speed,
        (h + 360) % 360,
        pitch,
        bank,
      ];
      rows.push({
        sec: ms / 1000 - start,
        x: x / 10000,
        y: y / 10000,
        z: z / 10000,
        motion,
      });
    }
    return { start, end: ms / 1000, rows };
  }
  function loadActions(data) {
    const { stores, triggers, gun, cm, rounds } = data;
    const supply = { cm, gun: rounds, aim_7p: 0, aim_9l: 0, ptb_fuse: 0 };
    for (const [, tag, n] of stores) supply[tag] += n;
    const events = triggers.map(([ms, tag, slot]) => ({
      t: ms / 1000,
      slot,
      tag,
      count: 1,
    }));
    for (const [from, to, count] of gun)
      events.push({ from: from / 1000, t: to / 1000, count, tag: "gun" });
    events.sort((a, b) => a.t - b.t);
    const bursts = [];
    for (const e of events) {
      const prev = bursts.at(-1);
      if (e.tag === "cm" && prev?.tag === "cm" && e.t - prev.t < 0.65) {
        prev.count++;
        prev.t = e.t;
      } else bursts.push({ ...e, from: e.from ?? e.t });
    }
    return { events, bursts, supply };
  }
  function unpack(data) {
    const flights = new Map(),
      events = data.events.map(([ms, source, target, weapon]) => ({
        t: ms / 1000,
        source,
        target,
        weapon,
      }));
    for (const [key, d] of Object.entries(data.flights)) {
      const id = Number(key),
        t = catalog.findIndex((p) => p.code === d.code);
      if (t < 0) throw Error("未找到机型 " + d.code);
      const team = d.team - 1,
        death = events.find((e) => e.target === id)?.t ?? Infinity;
      const segments = d.segments.map((raw) => {
        const { start, end, rows } = decodeSegment(raw);
        const { x, y, z, motion } = rows[0];
        return {
          start,
          end,
          u: {
            ...unit(t, x, z, 0, y, 0),
            team,
            id,
            motion,
            route: rows.slice(1),
          },
        };
      });
      const runway = team === 0 ? 0.091 : 0.064;
      let airborne = Infinity;
      for (const seg of segments) {
        const lift = [seg.u, ...seg.u.route].find(
          (p) => p.y >= runway + 0.01 && hypot(...p.motion.slice(0, 3)) > 50,
        );
        if (lift) {
          airborne = seg.start + (lift.sec ?? 0);
          break;
        }
      }
      flights.set(id, {
        id,
        team,
        t,
        death,
        airborne,
        kills: d.kills,
        segments,
        tag: (team ? "B" : "A") + String(id - 113).padStart(2, "0"),
      });
    }
    for (const event of events) {
      const a = flights.get(event.source),
        b = flights.get(event.target);
      event.friendly = a?.team === b.team;
      event.uncredited = !!a && !event.friendly && a.kills === 0;
    }
    const all = [...flights.values()];
    return {
      flights,
      events,
      actions: loadActions(data.actions),
      owner: data.owner,
      samples: data.samples,
      start: min(...all.map((f) => f.segments[0].start)),
      end: max(...all.map((f) => f.segments.at(-1).end)),
    };
  }
  const segmentAt = (flight, t) =>
    flight.segments.find((s) => s.start <= t && s.end >= t);
  function state(flight, t) {
    if (t > flight.death) return null;
    const seg = segmentAt(flight, t);
    return seg ? at(seg.u, t - seg.start) : null;
  }
  function windowFor(a, b, now) {
    if (!a || !b || a.team === b.team) return null;
    const left = segmentAt(a, now),
      right = segmentAt(b, now);
    if (!left || !right) return null;
    const end = min(left.end, right.end, a.death, b.death, now + 12);
    const start = max(
      left.start,
      right.start,
      a.airborne,
      b.airborne,
      end - 70,
    );
    if (end < now || start > now || end - start < 5) return null;
    return { title: "自选片段", a: a.id, b: b.id, start, end, anchor: now };
  }
  function cut(flight, clip, settings, team) {
    const source = segmentAt(flight, clip.start);
    if (!source || source.end < clip.end || flight.death < clip.end)
      throw Error("航迹不连续");
    const p = state(flight, clip.start),
      q = state(flight, clip.end);
    const route = source.u.route
      .map((r) => ({ ...r, sec: r.sec + source.start - clip.start }))
      .filter((r) => r.sec > 1e-6 && r.sec < clip.end - clip.start - 1e-6);
    route.push({
      sec: clip.end - clip.start,
      x: q.x,
      y: q.y,
      z: q.z,
      motion: q.motion,
    });
    const period = catalog[settings.t].scans[settings.mode]?.period;
    const offset =
      clip.phaseFrom != null && period
        ? (clip.start - clip.phaseFrom) / period
        : 0;
    const phase = (offset + team * 0.25) % 1;
    return {
      ...unit(settings.t, p.x, p.z, p.h, p.y, p.v),
      motion: p.motion,
      route,
      team,
      phase,
      mode: settings.mode,
      weapon: settings.weapon,
    };
  }
  function alternatives(t) {
    const model = catalog[t];
    const rank = { radar_active: 0, radar_semi_active: 1, ir: 2 };
    return (combatKit?.rounds || [])
      .filter((r) => r.aircraft.includes(model.code))
      .sort(
        (a, b) =>
          rank[a.kind] - rank[b.kind] ||
          Number(a.id.includes("_default")) -
            Number(b.id.includes("_default")) ||
          (b.seeker.range ?? 0) - (a.seeker.range ?? 0),
      );
  }
  function defaults(t, weapon) {
    const d = catalog[t],
      rounds = alternatives(t);
    const mode = max(
      0,
      d.scans.findIndex((s) => s.track && s.air !== false),
    );
    const r =
      rounds.find((r) => r.id === weapon) ??
      rounds.find((r) => r.kind === "ir" || d.scans[mode]?.track);
    return { t, mode, weapon: r?.id ?? "" };
  }
  function wingState(t, u) {
    const sets = wingLimits[catalog[t].code];
    if (!sets || !combatKit?.model.flightAir) return null;
    const v = hypot(...u.motion.slice(0, 3));
    const { rho, sound } = combatKit.model.flightAir(u.y * 1000);
    const ias = v * 3.6 * Math.sqrt(rho / 1.225),
      mach = v / sound;
    const ratios = sets.map(([vne, mne]) =>
      max(ias / vne, mne ? mach / mne : 0),
    );
    return { ias, mach, ratio: min(...ratios), strict: max(...ratios), sets };
  }
  function peakSpeed(t, segments, from = -Infinity, to = Infinity) {
    let peak = null,
      partial = null;
    for (const { start, u } of segments) {
      for (const p of [u, ...u.route]) {
        const time = start + (p.sec ?? 0);
        if (time < from || time > to) continue;
        const w = wingState(t, p);
        if (!w) return null;
        if (!peak || w.ratio > peak.ratio) peak = { ...w, time };
        if (!partial || w.strict > partial.strict) partial = { ...w, time };
      }
    }
    return peak ? { ...peak, partial } : null;
  }
  function arc(u, v) {
    const a = u.motion,
      b = v.motion;
    const sa = hypot(a[0], a[1], a[2]),
      sb = hypot(b[0], b[1], b[2]);
    if (min(sa, sb) < 50) return null;
    const angle =
      Math.acos(
        clamp((a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (sa * sb), -1, 1),
      ) / D;
    return {
      angle,
      delta: (sb - sa) * 3.6,
      energy: (v.y - u.y) * 1000 + (sb * sb - sa * sa) / 19.62,
    };
  }
  function run(db, clip, settings) {
    const duration = clip.end - clip.start;
    const pair = [clip.a, clip.b].map((id, i) =>
      cut(db.flights.get(id), clip, settings[i], i),
    );
    const scene = { pair, duration, env: terrain, method: "client" };
    const plan = { earliest: 0, loft: true, cut: "none", cutAge: 0, length: 0 };
    const reports = pair.map((a, i) => {
      const b = pair[1 - i],
        round = combatKit?.rounds.find((r) => r.id === a.weapon);
      const history = eventsFor(
        a,
        b,
        scene.method,
        terrain,
        3197 + i * 97 + 1 - i,
        duration,
      );
      const first = history.find((e) => e.hit)?.t ?? null;
      const shot = round
        ? simulateSortie(i, 1 - i, round, history, plan, combatKit.model, scene)
        : null;
      const time = shot?.launch ?? first;
      const range = time == null ? null : gap(at(a, time), at(b, time));
      const last = shot?.events.at(-1)?.label;
      const count = history.filter((e) => e.hit).length;
      let reason;
      if (!radar(a)) reason = "未配雷达";
      else if (!history.length) {
        const reasons = new Map();
        for (let t = 0; t <= duration; t += 0.5) {
          const m = sample(at(a, t), at(b, t), scene.method, t, terrain);
          const reason = ["等待", "扫中"].includes(m.state)
            ? "与波束错开"
            : m.state;
          reasons.set(reason, (reasons.get(reason) || 0) + 1);
        }
        const [main, n] = [...reasons].sort((a, b) => b[1] - a[1])[0];
        reason =
          "未照射 · " +
          main +
          "占 " +
          Math.round((100 * n) / (Math.floor(duration * 2) + 1)) +
          "%";
      } else if (!count)
        reason = history.find((e) => !e.eligible)?.reason ?? "未通过";
      else reason = "通过 " + count + " / " + history.length;
      if (shot?.launch == null && shot?.optical) reason = "未捕获热源";
      if (shot?.launch == null && first != null && round && !shot?.optical)
        reason = !radar(a)?.track
          ? "模式不支持跟踪"
          : shot.events.some((e) => e.label === "载机锁定")
            ? "发射条件不足"
            : "捕获未完成";
      const exposure = radar(a)
        ? Array.from({ length: 8 }, (_, phase) => {
            if (phase === 0) return first != null;
            return eventsFor(
              { ...a, phase: (a.phase + phase / 8) % 1 },
              b,
              scene.method,
              terrain,
              3197,
              duration,
            ).some((e) => e.hit);
          }).filter(Boolean).length
        : null;
      const limit = peakSpeed(a.t, [{ start: 0, u: a }]);
      return { first, history, range, shot, reason, last, exposure, limit };
    });
    return { clip, pair, duration, reports };
  }
  function wholeMatch(db, id, alternative) {
    const pilot = db.flights.get(id),
      rows = [];
    for (const enemy of db.flights.values()) {
      if (enemy.team === pilot.team) continue;
      const own = { first: null, looks: 0 },
        other = { first: null, looks: 0 };
      let near = Infinity,
        closest = null,
        span = 0;
      for (const s of pilot.segments)
        for (const b of enemy.segments) {
          const start = max(s.start, b.start, pilot.airborne, enemy.airborne),
            end = min(pilot.death, enemy.death, s.end, b.end);
          const duration = end - start;
          if (duration <= 0) continue;
          const clip = { start, end, phaseFrom: db.start };
          const pair = [
            cut(pilot, clip, alternative, 0),
            cut(enemy, clip, defaults(enemy.t), 1),
          ];
          span += duration;
          for (const [i, report] of [own, other].entries()) {
            const hits = eventsFor(
              pair[i],
              pair[1 - i],
              "client",
              terrain,
              3197,
              duration,
            ).filter((e) => e.hit);
            if (hits.length && report.first == null)
              report.first = start + hits[0].t;
            report.looks += hits.length;
          }
          for (let age = 0; age <= duration; age += 1) {
            const distance = gap(at(pair[0], age), at(pair[1], age));
            if (distance < near) {
              near = distance;
              closest = start + age;
            }
          }
        }
      rows.push({ enemy, own, other, closest, near, span });
    }
    return rows;
  }
  function summarize(db) {
    const summaries = new Map();
    for (const f of db.flights.values()) {
      const start = f.segments[0].start;
      const stats = {
        flight: f,
        peak: start,
        fast: start,
        height: 0,
        speed: 0,
        closest: Infinity,
        busy: start,
        count: 0,
        last: max(
          start,
          (db.events.findLast((e) => e.source === f.id || e.target === f.id)
            ?.t ?? f.segments.at(-1).end) - 10,
        ),
      };
      for (const seg of f.segments) {
        for (const p of [seg.u, ...seg.u.route]) {
          const t = seg.start + (p.sec ?? 0);
          if (t > f.death) break;
          const v = hypot(...p.motion.slice(0, 3));
          if (p.y > stats.height) {
            stats.height = p.y;
            stats.peak = t;
          }
          if (v > stats.speed) {
            stats.speed = v;
            stats.fast = t;
          }
          if (t >= max(seg.start, f.airborne) + 5) {
            const turn = arc(at(seg.u, t - seg.start - 5), p);
            if (turn && (!stats.turn || turn.angle > stats.turn.angle))
              stats.turn = { ...turn, t };
          }
        }
      }
      summaries.set(f.id, stats);
    }
    for (let t = Math.ceil(db.start); t <= db.end; t++) {
      const sides = [[], []];
      for (const row of summaries.values()) {
        const u = state(row.flight, t);
        if (u) sides[row.flight.team].push({ u, row, n: 0 });
      }
      for (const a of sides[0])
        for (const b of sides[1]) {
          const dist = gap(a.u, b.u);
          for (const entry of [a, b]) {
            if (dist <= 10) entry.n++;
            if (dist < entry.row.closest) {
              entry.row.closest = dist;
              entry.row.near = t;
            }
          }
        }
      for (const { row, n } of sides.flat()) {
        if (n > 0 && row.first == null) row.first = t;
        if (n > row.count) {
          row.busy = t;
          row.count = n;
        }
      }
    }
    return [...summaries.values()].sort(
      (a, b) =>
        a.flight.team - b.flight.team || b.flight.kills - a.flight.kills,
    );
  }
  function inspect(report, elapsed) {
    const points = report.shot?.frames;
    if (!points?.length || elapsed < points[0].t || elapsed > points.at(-1).t)
      return null;
    const index = min(
      points.length - 1,
      max(0, Math.floor((elapsed - points[0].t) / flightStep)),
    );
    const p = points[index],
      q = points[index + 1];
    const position = q
      ? advance(
          p.p,
          difference(q.p, p.p),
          clamp((elapsed - p.t) / (q.t - p.t), 0, 1),
        )
      : p.p;
    return {
      x: position[0] / 1000,
      y: position[1] / 1000,
      z: position[2] / 1000,
      index,
    };
  }
  return {
    library,
    terrain,
    wingState,
    peakSpeed,
    arc,
    unpack,
    summarize,
    wholeMatch,
    state,
    windowFor,
    run,
    alternatives,
    defaults,
    inspect,
    movement,
    gap,
    segmentAt,
  };
})();
