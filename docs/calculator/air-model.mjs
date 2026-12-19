import { t } from "./i18n.mjs";
// Radar sandbox flight and short-horizon encounter models. Radar observations are an
// explicit input, never inferred from a 90-degree aspect or from chaff counts.
const G = 9.81, RAD = Math.PI / 180;
const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const scale = (a, s) => a.map(v => v * s);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const length = a => Math.hypot(...a);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => length(a) > 1e-10 ? scale(a, 1 / length(a)) : [0, 0, 0];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function curveValue(points, x) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    if (x <= points[i][0]) {
      const [x0, y0] = points[i - 1], [x1, y1] = points[i];
      return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    }
  }
  return points.at(-1)[1];
}

// Exact constant-velocity lead, used only to initialize a stated scenario.
export function interceptVelocity(relativePosition, targetVelocity, missileSpeed) {
  const a = dot(targetVelocity, targetVelocity) - missileSpeed ** 2;
  const b = 2 * dot(relativePosition, targetVelocity), c = dot(relativePosition, relativePosition);
  const discriminant = b * b - 4 * a * c;
  const roots = Math.abs(a) < 1e-9 ? [-c / b] : discriminant >= 0
    ? [(-b + Math.sqrt(discriminant)) / (2 * a), (-b - Math.sqrt(discriminant)) / (2 * a)] : [];
  const timeS = Math.min(...roots.filter(t => Number.isFinite(t) && t > 0));
  return Number.isFinite(timeS)
    ? { velocity: scale(add(relativePosition, scale(targetVelocity, timeS)), 1 / timeS), timeS }
    : null;
}

export function encounterGeometry(relativePosition, targetVelocity, missileVelocity) {
  const rangeM = length(relativePosition), los = unit(relativePosition);
  const relativeVelocity = sub(targetVelocity, missileVelocity);
  const closingMps = -dot(relativeVelocity, los);
  const omega = scale(cross(relativePosition, relativeVelocity), 1 / Math.max(rangeM ** 2, 1e-8));
  return { rangeM, los, omega, closingMps, losRateDegS: length(omega) / RAD,
    targetRadialMps: dot(targetVelocity, los),
    timeToGoS: closingMps > 0 ? rangeM / closingMps : null };
}

export function guidanceModulation(weapon, elapsedS, remainingS) {
  const f = Math.fround;
  function lookup(points, x) {
    x = f(x);
    if (x <= f(points[0][0])) return f(points[0][1]);
    if (x >= f(points.at(-1)[0])) return f(points.at(-1)[1]);
    for (let i = 1; i < points.length; i++) {
      const [a, b] = points[i - 1], [c, d] = points[i];
      if (x <= f(c)) {
        const weight = f(f(x - f(a)) * f(1 / (c - a)));
        return f(f(b) + f(f(f(d) - f(b)) * weight));
      }
    }
  }
  const value = f(lookup(weapon.timeGain, elapsedS) * lookup(weapon.interceptGain, remainingS));
  return {value, enabled: value >= f(.001)};
}
export function guidanceCommand(weapon, geometry, missileVelocity, elapsedS) {
  const modulation = guidanceModulation(weapon, elapsedS, geometry.timeToGoS ?? 1e6);
  const gain = modulation.enabled ? weapon.navigationConstant * modulation.value : 0;
  // Kinematic omega-to-acceleration channel; complete loft/PID/airframe absent.
  // Native uses V x (v_rel x r / r²); our opposite omega convention is equivalent.
  // Curve inputs (age and range/closing) are model assumptions, not closed native clocks.
  const request = scale(cross(geometry.omega, missileVelocity), gain);
  const requestedG = length(request) / G;
  const limited = requestedG > weapon.commandLimitG;
  return { acceleration: limited ? scale(request, weapon.commandLimitG / requestedG) : request,
    requestedG, limited, gain };
}

export function loftLookup(
  height,
  horizontalSq,
  target,
  spin,
  cap,
  curve,
  rangeSq,
) {
  const f = Math.fround;
  if (
    f(height * Math.abs(height)) < f(f(target) * f(horizontalSq)) ||
    f(f(spin) * f(spin)) > f(cap)
  )
    return null;
  let [x, a, y, b] = curve.map(f);
  if (x > y) [x, a, y, b] = [y, b, x, a];
  const s = f(rangeSq);
  if (s <= x) return a;
  if (s >= y) return b;
  return f(a + f(f(f(s - x) * f(b - a)) / f(y - x)));
}

export function motorAt(round, age) {
  let t = age - round.flight.delay,
    mass = round.mass;
  if (t < 0) return { phase: "待点火", mass, force: 0, until: -t };
  for (const [i, [duration, force, end]] of round.flight.stages.entries()) {
    if (t < duration - 1e-9)
      return {
        phase: "第" + (i + 1) + "段燃烧",
        mass: mass + ((end - mass) * t) / duration,
        force,
        until: duration - t,
      };
    mass = end;
    t -= duration;
  }
  return { phase: "燃尽", mass, force: 0, until: Infinity };
}

export function axialFactor(mach) {
  const f = Math.fround;
  const m = f(mach);
  if (m < f(0.61)) return 0.308;
  if (m < 1) return 0.308 + 0.505 * (m - f(0.61)) ** 2.31;
  if (m < f(1.4))
    return 0.551 + 0.4485 * (m - 1) ** 0.505 * Math.exp(-5.68 * (m - 1));
  if (m >= 4) return f(0.302);
  return f(m / f(f(f(f(f(0.356) * m) + f(2.237)) * m) - f(1.4)));
}

export function flightAir(altitude) {
  const h = Math.min(18300, altitude);
  const rho =
    (1.225 *
      ((((2.28719e-19 * h - 5.83556e-14) * h + 3.53118e-9) * h - 9.59387e-5) *
        h +
        1) *
      18300) /
    Math.max(18300, altitude);
  const temp =
    (((3.9730601515e-18 * h - 5.711039687e-14) * h + 2.1806899342e-10) * h -
      2.2771200747e-5) *
      h +
    1;
  return { rho, sound: 20.1 * Math.sqrt(288.16 * temp) };
}

export function advanceFlight(
  round,
  p,
  v,
  age,
  dt,
  command,
  relative,
  geometry,
  allowLoft,
  nose,
) {
  const cfg = round.flight,
    loft = cfg.loft;
  let accel = command.acceleration,
    climbing = false;
  if (allowLoft && loft && command.gain > 0) {
    const [x, h, z] = relative;
    const slope = Math.tan(loft.target * RAD);
    const [a, b, c, d] = loft.curve;
    const target = loftLookup(
      h,
      x * x + z * z,
      slope * Math.abs(slope),
      geometry.losRateDegS * RAD,
      (loft.omega * RAD) ** 2,
      [a * a, b * RAD, c * c, d * RAD],
      x * x + h * h + z * z,
    );
    if (target !== null) {
      const pitch = Math.atan2(v[1], Math.hypot(v[0], v[2]));
      const vertical = ((target - pitch) / RAD) * loft.scale;
      climbing = vertical > accel[1];
      accel = [accel[0], Math.max(accel[1], vertical), accel[2]];
    }
  }
  const limit =
    G *
    Math.min(round.load || Infinity, round.profile?.commandLimitG ?? Infinity);
  if (length(accel) > limit) accel = scale(accel, limit / length(accel));
  let travel = 0;
  for (let left = dt; left > 1e-8; ) {
    const h = Math.min(left, motorAt(round, age).until, 0.025);
    const motor = motorAt(round, age + h / 2);
    const { rho, sound } = flightAir(p[1]);
    const drag =
      0.5 *
      rho *
      cfg.cx *
      axialFactor(length(v) / sound) *
      Math.PI *
      (round.diameter / 2) ** 2 *
      dot(v, v);
    const axis = length(v) > 1e-6 ? unit(v) : nose;
    const lateral = sub(accel, scale(axis, dot(accel, axis)));
    const thrust = scale(axis, (motor.force - drag) / motor.mass);
    const next = add(v, scale(add(add(thrust, lateral), [0, -G, 0]), h));
    const step = scale(add(v, next), h / 2);
    travel += length(step);
    p = add(p, step);
    v = next;
    left -= h;
    age += h;
  }
  return { p, v, climbing, travel };
}

export function passWindow(from, to, age, dt, travel, step, fuse) {
  const delta = sub(to, from),
    q = dot(delta, delta);
  const nearest = clamp(-dot(from, delta) / (q || 1), 0, 1);
  const miss = length(add(from, scale(delta, nearest)));
  let contact = null;
  if (fuse) {
    const [timeout, radius, arm] = fuse;
    const start = Math.max(
      0,
      (timeout - age) / dt,
      (arm - travel) / Math.max(step, 1e-10),
    );
    if (start <= 1 && miss <= radius) {
      const b = dot(from, delta);
      const entry =
        q > 0
          ? (-b -
              Math.sqrt(
                Math.max(0, b * b - q * (dot(from, from) - radius * radius)),
              )) /
            q
          : 0;
      const u = Math.max(start, entry);
      if (u <= 1 && length(add(from, scale(delta, u))) <= radius + 1e-6)
        contact = u;
    }
  }
  return { nearest, miss, contact };
}

function rotateToward(velocity, desired, maxAngle, fallbackAxis = [0, 0, 1]) {
  const speed = length(velocity), from = unit(velocity), to = unit(desired);
  if (length(to) < .5) return velocity;
  const angle = Math.acos(clamp(dot(from, to), -1, 1));
  if (angle < 1e-9) return velocity;
  let axis = unit(cross(from, to));
  if (length(axis) < .5) axis = unit(sub(fallbackAxis, scale(from, dot(fallbackAxis, from))));
  const turn = Math.min(angle, maxAngle), tangent = cross(axis, from);
  return scale(add(scale(from, Math.cos(turn)), scale(tangent, Math.sin(turn))), speed);
}

function targetStep(velocity, relative, initialVelocity, mode, acceleration, dt) {
  let desired;
  if (mode === "beam") {
    const n = unit(relative);
    desired = sub(velocity, scale(n, dot(velocity, n)));
    if (length(desired) < 1e-6) desired = cross([0, 0, 1], n);
  } else if (mode === "cold") desired = [relative[0], relative[1], 0];
  else if (mode === "descend") {
    const horizontal = unit([initialVelocity[0], initialVelocity[1], 0]);
    desired = [horizontal[0] * Math.cos(30 * RAD), horizontal[1] * Math.cos(30 * RAD), -Math.sin(30 * RAD)];
  } else return velocity;
  return rotateToward(velocity, desired, acceleration / length(velocity) * dt);
}

export function validateEncounter(input, weapon) {
  const bounds = { rangeM: [200, 30000], targetSpeedMps: [100, 650], missileSpeedMps: [200, 2000],
    targetAltitudeM: [0, 18000], missileAltitudeM: [0, 20000], aspectDeg: [0, 180],
    flightPathDeg: [-45, 45], targetG: [1, 12], delayS: [0, 15],
    observationGapS: [0, 10], missileAgeS: [0, 120] };
  if (Object.entries(bounds).some(([key, [lo, hi]]) => !Number.isFinite(input[key]) || input[key] < lo || input[key] > hi)) {
    return t("air-model.completeAllValuesWithinTheIndicatedRanges", "请在标示范围内填写完整数值。");
  }
  if (Math.abs(input.targetAltitudeM - input.missileAltitudeM) >= input.rangeM) return t("air-model.slantRangeMustExceedTheAltitudeDifference", "斜距必须大于双方高度差。");
  if (weapon && input.missileAgeS >= weapon.lifetimeS) return t("air-model.elapsedFlightTimeMustBeBelowTheMissileS", "已飞行时间须小于本弹配置寿命 {{v0}} s。", {v0: weapon.lifetimeS});
  return null;
}

export function simulateEncounter(weapon, input, mode, { stepS = 1 / 120, horizonS = 30 } = {}) {
  const invalid = validateEncounter(input, weapon);
  if (invalid) throw new RangeError(invalid);
  if (!["straight", "beam", "cold", "descend"].includes(mode)) throw new RangeError("unknown maneuver");
  if (!(stepS > 0 && stepS <= .1) || !(horizonS > 0 && horizonS <= 60)) throw new RangeError("invalid integration interval");
  const remainingLifeS = weapon.lifetimeS - input.missileAgeS;
  const durationLimitS = Math.min(horizonS, remainingLifeS);
  const dh = input.targetAltitudeM - input.missileAltitudeM;
  let target = [Math.sqrt(input.rangeM ** 2 - dh ** 2), 0, input.targetAltitudeM];
  let missile = [0, 0, input.missileAltitudeM];
  const gamma = input.flightPathDeg * RAD, aspect = input.aspectDeg * RAD;
  const initialVelocity = scale([Math.cos(gamma) * Math.cos(aspect), Math.cos(gamma) * Math.sin(aspect), Math.sin(gamma)], input.targetSpeedMps);
  let targetVelocity = initialVelocity;
  const lead = interceptVelocity(sub(target, missile), targetVelocity, input.missileSpeedMps);
  let missileVelocity = lead?.velocity ?? scale(unit(sub(target, missile)), input.missileSpeedMps);
  const initial = encounterGeometry(sub(target, missile), targetVelocity, missileVelocity);
  let rememberedPosition = target, rememberedVelocity = targetVelocity, rememberedTime = 0;
  let nearestM = input.rangeM, nearestTimeS = 0, peakRequestedG = 0, saturatedS = 0;
  let recovery = null, reason = remainingLifeS <= horizonS ? "lifetime" : "horizon", nextSampleS = 0, timeS = 0;
  const samples = [];
  const gapEnd = input.delayS + input.observationGapS;
  const save = (t, geometry, request, observation) => samples.push({ t,
    target: [...target], missile: [...missile], rangeM: geometry.rangeM,
    radialMps: geometry.targetRadialMps, losRateDegS: geometry.losRateDegS,
    commandG: Math.min(request.requestedG, weapon.commandLimitG),
    requestedG: request.requestedG, observation });

  for (; timeS < durationLimitS - 1e-8;) {
    const dt = Math.min(stepS, durationLimitS - timeS);
    const relative = sub(target, missile);
    const geometry = encounterGeometry(relative, targetVelocity, missileVelocity);
    const inGap = input.observationGapS > 0 && timeS >= input.delayS && timeS < gapEnd;
    let observedTarget = target, observedVelocity = targetVelocity;
    if (inGap) {
      observedTarget = add(rememberedPosition, scale(rememberedVelocity, timeS - rememberedTime));
      observedVelocity = rememberedVelocity;
    } else {
      if (input.observationGapS > 0 && timeS >= gapEnd && !recovery) {
        const prediction = add(rememberedPosition, scale(rememberedVelocity, timeS - rememberedTime));
        const predicted = encounterGeometry(sub(prediction, missile), rememberedVelocity, missileVelocity);
        recovery = { timeS, positionErrorM: length(sub(target, prediction)),
          rangeResidualM: geometry.rangeM - predicted.rangeM,
          speedResidualMps: predicted.closingMps - geometry.closingMps,
          angleResidualDeg: Math.acos(clamp(dot(predicted.los, geometry.los), -1, 1)) / RAD,
          // SARH needs the illuminating aircraft as a second endpoint.
          comparable: weapon.kind === "ARH" };
      }
      rememberedPosition = [...target]; rememberedVelocity = [...targetVelocity]; rememberedTime = timeS;
    }
    const observed = encounterGeometry(sub(observedTarget, missile), observedVelocity, missileVelocity);
    const command = guidanceCommand(weapon, observed, missileVelocity, input.missileAgeS + timeS);
    peakRequestedG = Math.max(peakRequestedG, command.requestedG);
    if (command.limited) saturatedS += dt;
    if (timeS + 1e-8 >= nextSampleS) { save(timeS, geometry, command, !inGap); nextSampleS += .05; }
    const newTargetVelocity = timeS >= input.delayS
      ? targetStep(targetVelocity, relative, initialVelocity, mode, input.targetG * G, dt) : targetVelocity;
    const acceleration = command.acceleration;
    const turn = length(acceleration) / input.missileSpeedMps * dt;
    const newMissileVelocity = turn > 1e-12
      ? add(scale(missileVelocity, Math.cos(turn)), scale(unit(acceleration), input.missileSpeedMps * Math.sin(turn)))
      : missileVelocity;
    const nextTarget = add(target, scale(add(targetVelocity, newTargetVelocity), dt / 2));
    const nextMissile = add(missile, scale(add(missileVelocity, newMissileVelocity), dt / 2));
    const nextRelative = sub(nextTarget, nextMissile), segment = sub(nextRelative, relative);
    const fraction = clamp(-dot(relative, segment) / Math.max(dot(segment, segment), 1e-12), 0, 1);
    const closest = length(add(relative, scale(segment, fraction)));
    if (closest < nearestM) { nearestM = closest; nearestTimeS = timeS + fraction * dt; }
    target = nextTarget; missile = nextMissile;
    targetVelocity = newTargetVelocity; missileVelocity = newMissileVelocity;
    timeS += dt;
    if (target[2] < 0 || missile[2] < 0) { reason = "ground"; break; }
    if (nearestM < 1) { reason = "intersection"; break; }
    if (timeS > nearestTimeS + 1.5 && geometry.closingMps < 0) { reason = "passed"; break; }
  }
  const finalGeometry = encounterGeometry(sub(target, missile), targetVelocity, missileVelocity);
  save(timeS, finalGeometry, { requestedG: 0 }, !(timeS >= input.delayS && timeS < gapEnd));
  return { mode, initial, initialLeadTimeS: lead?.timeS ?? null, samples,
    nearestM, nearestTimeS, peakRequestedG, saturatedS, recovery, reason,
    durationS: samples.at(-1).t, minimumTurnRadiusM: input.missileSpeedMps ** 2 / (weapon.commandLimitG * G) };
}

// Bounded interpolation of launch-condition tables. Target velocity here is an
// actual radial Mach input, not aspect multiplied by an assumed target speed.
export function launchReference(weapon, altitudeM, fighterMach, targetRadialMach) {
  const tables = weapon.envelope?.tables;
  if (!tables?.length || ![altitudeM, fighterMach, targetRadialMach].every(Number.isFinite)) return null;
  const sorted = [...tables].sort((a, b) => a.altitude_m - b.altitude_m);
  if (altitudeM < sorted[0].altitude_m || altitudeM > sorted.at(-1).altitude_m) return null;
  const upper = sorted.findIndex(table => table.altitude_m >= altitudeM);
  const lower = sorted[upper].altitude_m === altitudeM ? upper : upper - 1;
  const at = (table, field) => {
    const xs = table.fighter_mach, cells = table[field];
    if (!cells || fighterMach < Math.min(...xs) || fighterMach > Math.max(...xs)) return null;
    const fraction = (fighterMach - xs[0]) / (xs[1] - xs[0]);
    const row = index => {
      const first = table.target_mach[index], second = first * table.target_mach2_mult;
      if (targetRadialMach < Math.min(first, second) - 1e-9 || targetRadialMach > Math.max(first, second) + 1e-9) return null;
      const t = (targetRadialMach - first) / (second - first);
      return cells[index * 2] + t * (cells[index * 2 + 1] - cells[index * 2]);
    };
    const a = row(0), b = row(1);
    if (fraction === 0) return a;
    if (fraction === 1) return b;
    return a === null || b === null ? null : a + fraction * (b - a);
  };
  const result = {};
  for (const [name, field] of [["minRangeM", "range_min_m"], ["maxRangeM", "range_max_m"], ["tableTimeS", "time_max_s"]]) {
    const a = at(sorted[lower], field), b = at(sorted[upper], field);
    if (a === null || b === null) return null;
    const f = lower === upper ? 0 : (altitudeM - sorted[lower].altitude_m) / (sorted[upper].altitude_m - sorted[lower].altitude_m);
    result[name] = a + f * (b - a);
  }
  return result;
}
