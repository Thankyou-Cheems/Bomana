import { expect, it } from "vitest";
import { landingGeometry } from "./landing-assist";
import { landingApproachPath, landingRunwayScene, landingRunwayCamera, landingRunwayFrame, projectLandingRunway, RunwaySceneMotion, landingRunwayPattern } from "./landing-runway-projection";

const input = { player: { x: .53, y: .53 }, scale: [10000, 100000] as const,
  start: [.5, .5] as const, end: [.5, .48] as const, altitudeM: 400, elevationM: 100, glideAngleDeg: 3, velocity: [0, -100] as const };
const geometry = landingGeometry(input);
const scene = landingRunwayScene(geometry, 0, 3)!;

it("separates ground track and descent from the aircraft nose across north", () => {
  const attitude = { pitchDeg: 3, rollDeg: 0, tasMps: 160 };
  const right = landingGeometry({ ...input, velocity: [10, -100] });
  const descent = landingRunwayScene(right, 359, 3, attitude, -10)!;
  const climb = landingRunwayScene(right, 359, 3, attitude, 10)!;
  const down = landingApproachPath(descent);
  expect(descent.speed).toBeCloseTo(Math.hypot(10, 100));
  expect(down.controls[1][1] / down.controls[1][0]).toBeCloseTo(.1);
  expect(down.points[1]![2]).toBeLessThan(descent.height);
  expect(landingApproachPath(climb).points[1]![2]).toBeGreaterThan(climb.height);
  const a = landingRunwayFrame(descent, 550, 170).projected;
  const b = landingRunwayFrame(climb, 550, 170).projected;
  expect(a.threshold).toEqual(b.threshold);
  expect(a.velocity![0]).toBeGreaterThan(0);
  expect(a.velocity![1]).toBeGreaterThan(b.velocity![1]);
  expect(a.gates.length).toBeGreaterThan(0);
  expect(a.gates.length).toBeLessThanOrEqual(18);
  const banked = landingRunwayFrame({ ...descent, roll: Math.PI / 2 }, 550, 170).projected;
  expect(banked.velocity![0]).toBeCloseTo(a.velocity![1]);
  expect(banked.velocity![1]).toBeCloseTo(-a.velocity![0]);
});

it("withdraws missing motion, never extending approach marks beyond available guidance", () => {
  const live = landingRunwayScene(geometry, 355, 3, undefined, -5)!;
  const motion = new RunwaySceneMotion();
  motion.observe(live, 0, true);
  for (const velocity of [null, [0, -3] as const]) {
    const unavailable = landingRunwayScene(landingGeometry({ ...input, velocity }), 355, 3, undefined, -5)!;
    motion.observe(unavailable, 10, false);
    const displayed = motion.step(10)!;
    expect(displayed.drift).toBeUndefined();
    expect(landingRunwayFrame(displayed, 550, 170).projected.velocity).toBeNull();
  }
  for (const state of [{ terrainCorridor: null }, { approach: false }, { heightKnown: false }]) {
    expect(landingRunwayFrame({ ...live, ...state }, 550, 170).projected.gates).toHaveLength(0);
  }
  expect(landingRunwayFrame({ ...live, approach: false }, 550, 170).projected.velocity).toBeNull();
});

it("keeps identical camera, runway and guidance geometry in the lightweight view", () => {
  for (const along of [-3000, 0, 6000, 30000]) for (const angle of [0, 1.5, Math.PI]) for (const roll of [0, 1.5, Math.PI]) {
    const input = { ...scene, along, height: 2500, approach: true, angle, roll };
    const full = landingRunwayFrame(input, 434, 134);
    const simple = landingRunwayFrame(input, 434, 134, true);
    expect([simple.x, simple.y, simple.focal, simple.yaw, simple.pitch, simple.retreat])
      .toEqual([full.x, full.y, full.focal, full.yaw, full.pitch, full.retreat]);
    expect(simple.projected.rails).toEqual(full.projected.rails);
    expect(simple.projected.surface).toEqual(full.projected.surface);
    expect(simple.projected.markings).toEqual(full.projected.markings);
    expect(simple.projected.ribbon).toEqual([]);
    expect(simple.projected.ground).toEqual([]);
  }
});

it("keeps perspective finite through clipping, all attitudes and threshold passage", () => {
  for (const along of [-3000, 0, 1000, 30000]) for (const altitude of [-40, 300, 3000])
    for (const heading of [-180, -90, 0, 90, 180]) for (const pitch of [-90, 0, 90]) for (const bank of [-180, -90, 0, 90, 180]) {
      const frame = landingRunwayFrame({ ...scene, along, height: altitude, approach: true,
        angle: heading * Math.PI / 180, pitch: pitch * Math.PI / 180, roll: bank * Math.PI / 180 }, 900, 86);
      expect([frame.x, frame.y, frame.focal, ...frame.projected.surface.flat(), ...frame.projected.rails.flat(3)].every(Number.isFinite),
        String([along, altitude, heading, pitch, bank])).toBe(true);
    }
});

it("keeps the player view fixed when the runway moves off to either side or behind", () => {
  const front = landingRunwayFrame({ ...scene, across: 0, angle: 0, pitch: 0 }, 900, 86);
  const left = landingRunwayFrame({ ...scene, across: 0, angle: -.2, pitch: 0 }, 900, 86);
  const right = landingRunwayFrame({ ...scene, across: 0, angle: .2, pitch: 0 }, 900, 86);
  expect(left.x + left.projected.threshold![0] * left.focal).toBeLessThan(front.x);
  expect(right.x + right.projected.threshold![0] * right.focal).toBeGreaterThan(front.x);
  for (const angle of [-Math.PI, Math.PI]) {
    const rear = landingRunwayFrame({ ...scene, across: 0, angle, pitch: 0 }, 900, 86);
    expect(rear.projected.surface).toEqual([]);
    expect(rear.projected.threshold).toBeNull();
    expect(Math.abs(rear.projected.bearing)).toBeGreaterThan(Math.PI / 2);
  }
});

it("curves around instead of reversing at a cusp when facing directly away", () => {
  const path = landingApproachPath({ ...scene, across: 0, angle: Math.PI, pitch: 0, speed: 120 });
  expect(Math.max(...path.points.map(p => p[1]))).toBeGreaterThan(300);
  for (let i = 1; i < path.normals.length; i++) {
    const a = path.normals[i-1]!, b = path.normals[i]!;
    expect(a[0]*b[0]+a[1]*b[1]).toBeGreaterThan(.5);
  }
});

it.each([-90, 90])("uses a finite spatial lead at %d degrees of pitch", pitch => {
  const current = { ...scene, height: 2500, pitch: pitch * Math.PI / 180 };
  const path = landingApproachPath(current);
  expect(path.points[0]![2]).toBeCloseTo(2500);
  expect(path.points.at(-1)![2]).toBe(15);
  expect(Math.max(...path.points.map(p => Math.abs(p[2])))).toBeLessThan(5500);
});

it("makes the same runway half as wide at twice the distance without automatic zoom", () => {
  const widthAt = (along: number) => {
    const f = landingRunwayFrame({ ...scene, along, across: 0, angle: 0, pitch: 0, roll: 0 }, 900, 86);
    return (f.projected.surface[1]![0] - f.projected.surface[0]![0]) * f.focal;
  };
  expect(widthAt(3000) / widthAt(6000)).toBeCloseTo(2);
  expect(widthAt(6000) / widthAt(12000)).toBeCloseTo(2);
});

it("preserves the aircraft pitch and the runway's definition width", () => {
  const s = landingRunwayScene({ ...geometry, crossTrackM: 0, referenceWidthM: 140 }, 0, 3)!;
  expect(projectLandingRunway(s).surface[1]![0]).toBeCloseTo(70 / 3000);
  expect(landingRunwayCamera({ ...s, height: 3000, pitch: .5 })).toBeCloseTo(-.5);
  const view = landingRunwayFrame({ ...s, height: 3000, pitch: .5 }, 900, 86);
  expect(view.y + view.projected.threshold![1] * view.focal).toBeGreaterThan(86);
});

it("uses one uniform perspective scale and keeps the corridor joined to the runway", () => {
  const frame = landingRunwayFrame({ ...scene, across: 0, height: 1400, pitch: .3, roll: .5 }, 1200, 150);
  const pixel = ([x, y]: readonly number[]) => [frame.x + x! * frame.focal, frame.y + y! * frame.focal];
  const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);
  const surface = frame.projected.surface;
  const nearWidth = distance(surface[0]!, surface[1]!), farWidth = distance(surface[2]!, surface[3]!);
  expect(nearWidth).toBeGreaterThan(farWidth);
  expect(distance(pixel(surface[0]!), pixel(surface[1]!)) / distance(pixel(surface[2]!), pixel(surface[3]!))).toBeCloseTo(nearWidth / farWidth);
  expect(frame.projected.rails[0]!.at(-1)![1]).toEqual(surface[0]);
  expect(frame.projected.rails[1]!.at(-1)![1]).toEqual(surface[1]);
});

it("keeps perspective continuous as the aircraft moves through route samples", () => {
  const initial = { ...scene, across: 700, speed: 120, height: 1600, pitch: .25, roll: .4 };
  let previous = landingRunwayFrame(initial, 1200, 150);
  for (let i = 1; i <= 200; i++) {
    const next = landingRunwayFrame({ ...initial, along: initial.along - i, height: initial.height - i * .1 }, 1200, 150);
    for (let j = 0; j < 4; j++) {
      const a = previous.projected.surface[j]!, b = next.projected.surface[j]!;
      expect(Math.hypot(previous.x + a[0] * previous.focal - next.x - b[0] * next.focal,
        previous.y + a[1] * previous.focal - next.y - b[1] * next.focal)).toBeLessThan(1);
    }
    previous = next;
  }
});

it("keeps a rearward runway offscreen and rollout finite", () => {
  const rear = landingRunwayFrame({ ...scene, angle: Math.PI }, 1200, 150);
  expect(rear.projected.surface).toHaveLength(0);
  expect(rear.projected.rails).toHaveLength(2);
  expect(projectLandingRunway({ ...scene, angle: Math.PI }).surface).toHaveLength(0);
  const past = landingRunwayFrame({ ...scene, along: -200, height: 5, approach: false }, 220, 150);
  expect(past.projected.rails).toHaveLength(0);
  expect([past.focal, past.x, past.y, ...past.projected.surface.flat()].every(Number.isFinite)).toBe(true);
});

it("does not jump when the approach ribbon withdraws at the entrance boundary during an oblique pass", () => {
  const pass = { ...scene, across: 1000, angle: -Math.PI / 4, height: 5 };
  const before = landingRunwayFrame({ ...pass, along: 30.01, approach: true }, 1200, 150);
  const after = landingRunwayFrame({ ...pass, along: 29.99, approach: false }, 1200, 150);
  expect(Math.abs(before.focal - after.focal)).toBeLessThan(1);
  expect(Math.hypot(before.x - after.x, before.y - after.y)).toBeLessThan(1);
});

it("shows a runway plane with a wider near edge and narrower far edge", () => {
  const result = projectLandingRunway({ ...scene, across: 0, height: 230 });
  expect(result).toMatchObject({ surface: [
    [expect.closeTo(-45 / 3000, 6), expect.closeTo(230 / 3000, 6)],
    [expect.closeTo(45 / 3000, 6), expect.closeTo(230 / 3000, 6)],
    [expect.closeTo(45 / 5000, 6), expect.closeTo(230 / 5000, 6)],
    [expect.closeTo(-45 / 5000, 6), expect.closeTo(230 / 5000, 6)],
  ] });
});

it("projects both endpoints from metric position and height without enlarging the runway", () => {
  const result = projectLandingRunway(scene);
  expect(result.threshold![0]).toBeCloseTo(-.1);
  expect(result.threshold![1]).toBeCloseTo(.1);
  expect(result.end![0]).toBeCloseTo(-.06);
  expect(result.end![1]).toBeCloseTo(.06);
  expect(projectLandingRunway({ ...scene, height: 600 }).threshold![1]).toBeCloseTo(.2);
  expect(projectLandingRunway({ ...scene, along: 30000 }).threshold![1]).toBeCloseTo(.01);
  const mirrored = projectLandingRunway({ ...scene, across: -scene.across });
  expect(mirrored.threshold![0]).toBeCloseTo(.1);
  expect(mirrored.threshold![1]).toBeCloseTo(.1);
});

it("swaps the selected entrance without changing the endpoints' physical projection", () => {
  const reversed = landingRunwayScene(landingGeometry({ ...input, start: input.end, end: input.start }), 0, 3)!;
  const before = projectLandingRunway(scene), after = projectLandingRunway(reversed);
  expect(after.threshold![0]).toBeCloseTo(before.end![0]);
  expect(after.threshold![1]).toBeCloseTo(before.end![1]);
  expect(after.end![0]).toBeCloseTo(before.threshold![0]);
  expect(after.end![1]).toBeCloseTo(before.threshold![1]);
  expect(after.rails).toHaveLength(2); // still airborne: reconnect to the selected entrance
});

it("draws two perspective floor edges 15 m below the reference, joining the runway", () => {
  const projection = projectLandingRunway(scene);
  expect(projection.rails).toHaveLength(2);
  const left = projection.rails[0]!.at(-1)!, right = projection.rails[1]!.at(-1)!;
  expect(left[1][1]).toBeCloseTo(scene.height / scene.along);
  expect(left[1][0]).toBeLessThan(projection.threshold![0]);
  expect(right[1][0]).toBeGreaterThan(projection.threshold![0]);
  const steeper = projectLandingRunway({ ...scene, slope: Math.tan(6 * Math.PI / 180) });
  expect(steeper.rails[0]!.at(-1)![0][1]).toBeLessThan(left[0][1]);
});

it("retains visible near-wide far-narrow perspective even exactly on the glide reference", () => {
  const current = { ...scene, across: 0, angle: 0, height: 15 + scene.along * scene.slope, pitch: -Math.atan(scene.slope) };
  const result = projectLandingRunway(current);
  const left = result.rails[0]!, right = result.rails[1]!;
  const nearLeft = left[0]![0], nearRight = right[0]![0];
  const farLeft = left.at(-1)![1], farRight = right.at(-1)![1];
  expect(nearRight[0] - nearLeft[0]).toBeGreaterThan(20 * (farRight[0] - farLeft[0]));
  expect(nearLeft[1]).toBeGreaterThan(farLeft[1] + .2);
  expect(result.ribbon.length).toBeGreaterThan(1);
  const banked = projectLandingRunway({ ...current, roll: Math.PI / 4 });
  expect(banked.entrance![1][1]).toBeLessThan(banked.entrance![0][1]);
  const norm = (p: readonly number[]) => Math.hypot(...p);
  expect(norm(banked.threshold!)).toBeCloseTo(norm(result.threshold!));
  expect(landingRunwayCamera({ ...current, along: 80000, height: 10000 })).toBe(landingRunwayCamera(current));
  expect(landingApproachPath({ ...current, speed: 80 }).controls[1][0])
    .toBeLessThan(landingApproachPath({ ...current, speed: 250 }).controls[1][0]);
});

it("starts along the current heading, curves to the runway axis and joins the chosen final slope tangentially", () => {
  for (const angle of [-75, -30, 0, 30, 75]) {
    const current = { ...scene, angle: angle * Math.PI / 180 };
    const { controls: [a, b, c, gate], points } = landingApproachPath(current);
    expect(a).toEqual([0, 0]);
    expect(Math.atan2(-(b[1] - a[1]), b[0] - a[0])).toBeCloseTo(current.angle);
    expect(gate[1] - c[1]).toBe(0);
    expect(points.at(-1)).toEqual([scene.along, scene.across, 15]);
    expect(points[0]![2]).toBeCloseTo(scene.height);
    const before = points.at(-2)!, after = points.at(-1)!;
    expect((before[2] - after[2]) / Math.hypot(after[0] - before[0], after[1] - before[1])).toBeCloseTo(scene.slope);
    expect(points.flat().every(Number.isFinite)).toBe(true);
  }
  const left = landingApproachPath({ ...scene, angle: -.6 }).points[15]!;
  const right = landingApproachPath({ ...scene, angle: .6 }).points[15]!;
  expect(left[1]).toBeGreaterThan(right[1]);
  const aligned = landingApproachPath({ ...scene, angle: 0, across: 0 });
  expect(aligned.points.every(point => point[1] === 0)).toBe(true);
  const high = landingApproachPath({ ...scene, height: 2500 }).points;
  expect(high[0]![2]).toBeCloseTo(2500);
  expect(high[15]![2]).toBeGreaterThan(landingApproachPath(scene).points[15]![2]);
  expect(high.at(-2)).toEqual(landingApproachPath(scene).points.at(-2));
  const onGlide = { ...scene, angle: 0, across: 0, height: 15 + scene.along * scene.slope, pitch: -Math.atan(scene.slope) };
  for (const point of landingApproachPath(onGlide).points) {
    expect(point[2]).toBeCloseTo(15 + (scene.along - point[0]) * scene.slope);
  }
});

it("keeps subtle ground references and runway markings on the same perspective datum at steep viewing angles", () => {
  for (const camera of [0, .2, Math.PI / 3]) {
    const result = projectLandingRunway(scene, camera);
    const horizon = -Math.tan(camera);
    expect(result.surface.every(point => point[1] > horizon)).toBe(true);
    expect(result.ground.length).toBeGreaterThan(0);
    expect(result.ground.flat().every(point => point[1] > horizon)).toBe(true);
    expect(result.markings).toHaveLength(4);
    expect(result.markings.flat(2).every(Number.isFinite)).toBe(true);
    expect(result.rails.flat(3).every(Number.isFinite)).toBe(true);
  }
  expect(projectLandingRunway({ ...scene, height: -10 }).ground).toHaveLength(0);
});

it("clips before perspective division, withdraws rollout guidance and keeps rear runways out of view", () => {
  const past = projectLandingRunway({ ...scene, along: -300, approach: false });
  expect(past.threshold).toBeNull();
  expect(past.runway).not.toBeNull();
  expect(past.rails).toHaveLength(0);
  expect(past.runway!.flat().every(Number.isFinite)).toBe(true);
  expect(past.surface.length).toBeGreaterThanOrEqual(3);
  expect(past.surface.flat().every(Number.isFinite)).toBe(true);
  const behind = projectLandingRunway({ ...scene, angle: Math.PI });
  expect(behind.runway).toBeNull();
  expect(behind.surface).toHaveLength(0);
  expect(behind.rails.flat(3).every(Number.isFinite)).toBe(true);
  expect(landingRunwayScene({ ...geometry, heightM: null }, 0, 3)).toMatchObject({ heightKnown: false, slope: 0 });
  expect(landingRunwayScene({ ...geometry, lengthM: 0 }, 0, 3)).toBeNull();
});

it("smooths heading across north on the shortest arc and resets unknown geometry immediately", () => {
  const motion = new RunwaySceneMotion();
  motion.observe({ ...scene, angle: 179 * Math.PI / 180 }, 0, true);
  motion.observe({ ...scene, angle: -179 * Math.PI / 180 }, 100, false);
  expect(Math.abs(motion.step(200)!.angle)).toBeGreaterThan(170 * Math.PI / 180);
  expect(motion.step(1500)!.angle).toBeCloseTo(-179 * Math.PI / 180);
  expect(motion.isMoving(1500)).toBe(false);
  motion.observe(null, 1501, false);
  expect(motion.step(1501)).toBeNull();
});

it("caches bounded War Thunder-inspired markings without airport-specific numbers or metric dimensions", () => {
  const full = landingRunwayPattern("full"), sparse = landingRunwayPattern("sparse");
  expect(landingRunwayPattern("full")).toBe(full); expect(landingRunwayPattern("sparse")).toBe(sparse);
  expect(full.length).toBeLessThanOrEqual(64); expect(sparse.length).toBeLessThanOrEqual(24);
  for (const kind of ["threshold", "centerline", "aiming", "touchdown", "edge", "rubber"]) expect(full.some(item => item.kind === kind)).toBe(true);
  for (const item of full) {
    expect(item.rect.every(Number.isFinite)).toBe(true);
    expect(item.rect[0]).toBeGreaterThanOrEqual(0); expect(item.rect[2]).toBeLessThanOrEqual(1);
    expect(item.rect[1]).toBeGreaterThanOrEqual(-1); expect(item.rect[3]).toBeLessThanOrEqual(1);
    expect(item.rect[0]).toBeLessThan(item.rect[2]); expect(item.rect[1]).toBeLessThan(item.rect[3]);
  }
  for (const pattern of [full, sparse]) for (const item of pattern) {
    const [from, left, to, right] = item.rect;
    // Reversing the selected entrance must not move the physical paint layout.
    expect(pattern.some(other => other.kind === item.kind && other.rect.every((value, index) =>
      Math.abs(value - [1 - to, left, 1 - from, right][index]!) < 1e-9))).toBe(true);
  }
});

it("uses projected scale for LOD and never changes the physical runway or camera", () => {
  const near = { ...scene, across: 0, along: 300, height: 51, angle: 0, approach: false };
  const full = landingRunwayFrame(near, 400, 100), sparse = landingRunwayFrame(near, 400, 100, true);
  expect(full.projected.detailLod).toBe("full"); expect(sparse.projected.detailLod).toBe("sparse");
  expect(full.projected.details.length).toBeLessThanOrEqual(64); expect(sparse.projected.details.length).toBeLessThanOrEqual(24);
  expect(sparse.projected.surface).toEqual(full.projected.surface); expect(sparse.projected.runway).toEqual(full.projected.runway);
  expect([sparse.focal, sparse.pitch, sparse.roll, sparse.yaw]).toEqual([full.focal, full.pitch, full.roll, full.yaw]);
  const far = landingRunwayFrame({ ...near, along: 30000, height: 2000 }, 400, 100);
  expect(far.projected.detailLod).toBe("outline"); expect(far.projected.details).toEqual([]);
  expect(landingRunwayFrame({ ...near, heightKnown: false }, 400, 100).projected.details).toEqual([]);
});

it("clips bounded paint quads across both thresholds and extreme attitudes without inventing altitude", () => {
  for (const along of [-1900, -300, 0, 300, 5000]) for (const angle of [0, 1.5, Math.PI]) for (const roll of [0, Math.PI / 2, Math.PI]) {
    const frame = landingRunwayFrame({ ...scene, along, across: 0, height: 51, approach: false, angle, roll }, 400, 100);
    expect(frame.projected.details.length).toBeLessThanOrEqual(64);
    for (const item of frame.projected.details) {
      expect(item.points.length).toBeLessThanOrEqual(5); expect(item.points.flat().every(Number.isFinite)).toBe(true);
      const boundary = frame.projected.surface;
      for (const point of item.points) {
        const sides = boundary.map((a, i) => { const b = boundary[(i + 1) % boundary.length]!;
          return (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]); });
        expect(sides.every(value => value >= -1e-7) || sides.every(value => value <= 1e-7)).toBe(true);
      }
    }
    expect(frame.projected.rails).toEqual([]); expect(frame.projected.ribbon).toEqual([]);
  }
});
