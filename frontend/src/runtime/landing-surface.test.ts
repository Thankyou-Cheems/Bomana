import { describe, expect, it } from "vitest";
import { DEFAULT_LANDING_SETTINGS, LandingAssist, type LandingInput } from "./landing-assist";
import { landingPresentation } from "./landing-presentation";
import { drawLandingTape, landingTapePresentation, LandingCueMotion } from "./landing-tape";
import { PublicRuntime } from "./public-runtime";
import { editionPolicy } from "./edition-policy";
import { publicFlight } from "./public-runtime-fixture";
import { PictureInPictureHeadingRenderer } from "./pip-heading-renderer";
import { landingRunwayFrame } from "./landing-runway-projection";

const sample = (at: number, height = 3, speed = 160, vy = 0, x = .5, y = .49): LandingInput => ({
  context: "map|plane|1", sampledAtMs: at, fresh: true,
  navigation: { player: { x, y }, mapScaleM: [20_000, 40_000], selectionMode: "auto", target: null,
    items: [{ id: "home", kind: "airfield", friendly: true, hostile: false, selected: false, label: "友方机场",
      x: .5, y: .475, runwayStart: [.5,.5], runwayEnd: [.5,.45], bearingDeg: 0, relativeDeg: 0, distanceKm: 1 }] },
  track: { valid: true, worldX: 0, worldZ: 0, velocityX: 0, velocityZ: speed / 3.6, groundSpeedMps: speed / 3.6,
    headingDeg: 0, residualM: 0, sampleCount: 4, sampleSpanMs: 300 },
  altitudeM: 100 + height, iasKmh: speed, verticalSpeedMps: vy, gearPercent: 100, airbrakePercent: 0, flapsPercent: 0,
});
const setup = () => {
  const assist = new LandingAssist();
  assist.configure({ ...DEFAULT_LANDING_SETTINGS, enabled: true, automatic: false, runwayId: "home" }, sample(1000).navigation);
  return assist;
};
const land = (assist: LandingAssist) => {
  for (let at = 1000; at <= 2000; at += 250) assist.update(sample(at, 3, 20), () => 100);
  return assist.update(sample(2100), () => 100);
};
const base = () => new PublicRuntime({ edition: editionPolicy("Standard") }).snapshot();

describe("inferred runway surface presentation", () => {
  it("requires a very slow near-surface dwell, then follows runway acceleration until liftoff", () => {
    const assist = setup();
    expect(assist.update(sample(1000, 3, 20), () => 100).surfacePhase).toBeNull();
    expect(assist.update(sample(1500, 3, 20), () => 100).surfacePhase).toBeNull();
    expect(assist.update(sample(2000, 3, 20), () => 100).surfacePhase).toBe("taxi");
    expect(assist.update(sample(2100), () => 100)).toMatchObject({ surfacePhase: "rollout", status: "guidance", settings: { enabled: true } });
  });
  it.each([
    [3, 160, 0, .5, .49], [8, 70, 0, .5, .49], [3, 70, 0, .5, .49], [8, 20, 0, .5, .49],
    [25, 160, 0, .5, .49], [3, 160, 4, .5, .49],
    [3, 160, 0, .51, .49], [3, 160, 0, .5, .505], [3, 160, 0, .5, .44],
  ])("keeps low passes, high observations and outside positions out of the surface reference (%s, %s, %s, %s, %s)", (height, speed, vy, x, y) => {
    const assist = setup();
    for (let at = 1000; at <= 3000; at += 250) expect(assist.update(sample(at, height, speed, vy, x, y), () => 100).surfacePhase).toBeNull();
  });
  it.each([160, 200])("keeps a 25-to-3 m descending low pass airborne even after slowing to %s km/h", speed => {
    const assist = setup(); assist.update(sample(1000, 25, 200, -3), () => 100);
    for (let at = 1500; at <= 3000; at += 250) {
      const landing = assist.update(sample(at, 3, speed), () => 100), tape = landingTapePresentation({ ...base(), landing });
      expect(landing.surfacePhase).toBeNull(); expect(tape.runway).not.toBeNull(); expect(tape.scene).not.toBe("ground");
      expect(tape.distance).toBe("至末端 1.6km"); expect(tape.stageLabel).toBe("沿跑道");
      expect(landingPresentation(landing).compact).not.toContain("入口后");
    }
  });
  it("keeps entry-passage wording when height or runway proximity does not support along-runway context", () => {
    for (const value of [sample(1000, 200), { ...sample(1000), altitudeM: null }, sample(1000, 3, 160, 0, .5015)]) {
      const landing = setup().update(value, () => 100), tape = landingTapePresentation({ ...base(), landing });
      expect(tape.scene).not.toBe("ground"); expect(tape.distance).toContain("入口后");
    }
  });
  it.each([null, 3, 51, 200])("removes return-to-entrance curves after crossing, without inferring ground at height %s", height => {
    const assist = setup(), input = sample(1000, height ?? 3);
    const landing = assist.update({ ...input, altitudeM: height === null ? null : input.altitudeM }, () => 100);
    const tape = landingTapePresentation({ ...base(), landing });
    expect(landing.surfacePhase).toBeNull(); expect(tape.runway).not.toBeNull(); expect(tape.runway!.approach).toBe(false);
    if (height === 51) { expect(tape.distance).toBe("至末端 1.6km"); expect(tape.stageLabel).toBe("沿跑道"); }
    const frame = landingRunwayFrame(tape.runway!, 400, 100);
    expect(frame.projected.rails).toHaveLength(0); expect(frame.projected.ribbon).toHaveLength(0);
    const operations: string[] = [];
    const ctx = new Proxy({ strokeStyle: "", fillStyle: "", globalAlpha: 1, fillText: () => {}, measureText: () => ({ width: 20 }),
      stroke() { operations.push(`stroke:${this.strokeStyle}:${this.globalAlpha}`); }, fill() { operations.push(`fill:${this.fillStyle}`); } },
      { get: (target, prop) => Reflect.get(target, prop) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
    drawLandingTape(ctx, tape, 760, 100, tape.runway);
    expect(operations).not.toContain("stroke:#f0f8fc:1"); // No rearward entrance arrow
    if (height !== null && height < 120) expect(operations).toContain("fill:#81766b");
    const before = { ...input, navigation: { ...input.navigation!, player: { x: .5, y: .505 } } };
    expect(landingTapePresentation({ ...base(), landing: setup().update(before, () => 100) }).runway!.approach).toBe(true);
  });
  it("revokes cached approach paths on the same frame as crossing and through 51-to-0 m transitions", () => {
    const assist = setup(), beforeInput = sample(1000, 51, 160, 0, .5, .505);
    const before = landingTapePresentation({ ...base(), landing: assist.update(beforeInput, () => 100) });
    const motion = new LandingCueMotion(); motion.observe(before, 0);
    expect(landingRunwayFrame(motion.step(0)!, 400, 100).projected.rails.length).toBeGreaterThan(0);
    let now = 100;
    for (const height of [51, 40, 10, 0]) {
      const after = landingTapePresentation({ ...base(), landing: assist.update(sample(1000 + now, height), () => 100) });
      motion.observe(after, now);
      for (const offset of [0, 1, 16, 40]) {
        const value = motion.step(now + offset)!, frame = landingRunwayFrame(value, 400, 100);
        expect(value.approach).toBe(false); expect(frame.projected.rails).toHaveLength(0); expect(frame.projected.ribbon).toHaveLength(0);
        const fills: string[] = [], lines: string[] = [];
        let pending = 0;
        const ctx = new Proxy({ fillStyle: "", strokeStyle: "", fillText: () => {}, measureText: () => ({ width: 20 }),
          beginPath() { pending = 0; }, fill() { fills.push(this.fillStyle); }, lineTo() { pending++; },
          stroke() { if (pending) lines.push(this.strokeStyle); } },
          { get: (target, prop) => Reflect.get(target, prop) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
        // Deliberately pass the old airborne cue to verify the final draw gate.
        drawLandingTape(ctx, after, 760, 100, before.runway);
        expect(fills).not.toContain("#8bdddc"); expect(lines).not.toContain("#70dace");
      }
      now += 100;
    }
  });
  it.each([[760,100], [900,120], [360,260]])("bounds runway-only draw calls and reduces minor markings under LOD at %sx%s", (width, height) => {
    const landing = setup().update(sample(1000, 51), () => 100), tape = landingTapePresentation({ ...base(), landing });
    const draw = (simplified: boolean) => {
      const fills: string[] = [], clips: number[][] = [];
      let lineCalls = 0, pending = 0, routeLines = 0;
      const ctx = new Proxy({ fillStyle: "", strokeStyle: "", fillText: () => {}, measureText: () => ({ width: 20 }),
        beginPath() { pending = 0; }, fill() { fills.push(this.fillStyle); }, lineTo() { pending++; lineCalls++; },
        stroke() { if (this.strokeStyle === "#70dace") routeLines += pending; }, rect(...value: number[]) { clips.push(value); } },
        { get: (target, prop) => Reflect.get(target, prop) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
      // Hold the previous runway position during interpolation so its entrance
      // markings are still visible, while the crossed-entrance curve is gone.
      drawLandingTape(ctx, tape, width, height, { ...tape.runway!, along: 300, approach: true }, [], simplified);
      // At most 64 / 24 cached quads, each clipped quad has at most five
      // vertices (four lineTo calls), plus the original surface/grid strokes.
      expect(lineCalls).toBeLessThanOrEqual((simplified ? 24 : 64) * 4 + 16);
      expect(fills.length).toBeLessThanOrEqual(simplified ? 2 : 3);
      expect(fills).toContain("#81766b"); expect(fills).toContain("#edf6fa"); expect(routeLines).toBe(0);
      if (simplified) expect(fills).not.toContain("#302d28");
      const [, , clipWidth, clipHeight] = clips[0]!;
      // The detail layers share the existing central canvas clip. Even at DPR
      // 2 their combined raster budget is <= 12 times logical viewport area.
      expect(fills.length * clipWidth! * clipHeight!).toBeLessThanOrEqual(3 * width * height);
      return lineCalls;
    };
    const full = draw(false), simple = draw(true);
    expect(simple).toBeLessThan(full);
  });
  it("stays in a narrow center band and respects a supplied narrower display width", () => {
    const assist = setup();
    for (let at = 1000; at <= 2000; at += 250) assist.update(sample(at, 3, 20, 0, .5006), () => 100);
    const landing = assist.project(sample(2000, 3, 20, 0, .5006), () => 100);
    expect(landing.surfacePhase).toBe("taxi"); expect(landingTapePresentation({ ...base(), landing }).scene).toBe("ground");
    expect(landingTapePresentation({ ...base(), landing: { ...landing, geometry: { ...landing.geometry!, referenceWidthM: 30 } } }).scene).not.toBe("ground");
    const outside = setup();
    for (let at = 1000; at <= 2000; at += 250) expect(outside.update(sample(at, 3, 20, 0, .5015), () => 100).surfacePhase).toBeNull();
  });
  it("keeps unknown runway elevation or aircraft height out of surface reference even at low speed", () => {
    for (const missing of ["elevation", "altitude"] as const) {
      const assist = setup();
      for (let at = 1000; at <= 2000; at += 250) {
        const input = sample(at, 3, 20), landing = assist.update({ ...input, altitudeM: missing === "altitude" ? null : input.altitudeM }, () => missing === "elevation" ? null : 100);
        const tape = landingTapePresentation({ ...base(), landing });
        expect(landing.surfacePhase).toBeNull(); expect(tape.scene).not.toBe("ground"); expect(tape.horizontal).not.toBeNull();
      }
    }
  });
  it("replaces white perspective and entry-passage cues with a compact surface schematic", () => {
    const landing = land(setup()), panel = landingPresentation(landing), tape = landingTapePresentation({ ...base(), landing });
    expect(tape).toMatchObject({ scene: "ground", runway: null, horizontal: null, glide: null, lateral: null, otherRunways: [] });
    expect(tape.ground?.progress).toBeCloseTo(.2); expect(tape.distance).toBe("余跑道 1.6km"); expect(tape.stageLabel).toBe("滑跑参考");
    expect(tape.aria).toContain("不证明轮胎接触");
    expect([panel.stage, panel.distance, panel.compact, panel.touchdown, tape.mode, tape.distance, tape.glideText].join(" ")).not.toMatch(/入口后|拉平|参考下滑线/);
    expect(panel.speed).toBe("IAS 160 km/h");
    const motion = new LandingCueMotion();
    motion.observe(landingTapePresentation({ ...base(), landing: { ...landing, surfacePhase: null } }), 0);
    expect(motion.step(0)).not.toBeNull(); motion.observe(tape, 100); expect(motion.step(100)).toBeNull();
    const texts: string[] = [], fills: unknown[] = [];
    const ctx = new Proxy({ fillText: (value: string) => texts.push(value), fill: () => fills.push(true), measureText: (value: string) => ({ width: value.length * 5 }) },
      { get: (target, prop) => prop in target ? target[prop as keyof typeof target] : () => undefined }) as unknown as CanvasRenderingContext2D;
    // Even an older caller passing the airborne scene cannot repaint white.
    drawLandingTape(ctx, tape, 760, 100, landingTapePresentation({ ...base(), landing: { ...landing, surfacePhase: null } }).runway);
    expect(texts.join(" ")).toContain("滑跑参考"); expect(texts.join(" ")).not.toContain("入口后"); expect(fills).toHaveLength(0);
  });
  it.each([
    { height: 6, vy: 0, x: .5, y: .49 }, { height: 3, vy: 1.2, x: .5, y: .49 },
    { height: 3, vy: 0, x: .51, y: .49 }, { height: 3, vy: 0, x: .5, y: .44 },
  ])("withdraws surface reference immediately on renewed flight or leaving the strip: %j", ({ height, vy, x, y }) => {
    const assist = setup(); land(assist);
    const next = assist.update(sample(2700, height, 170, vy, x, y), () => 100);
    expect(next.surfacePhase).toBeNull(); expect(landingTapePresentation({ ...base(), landing: next }).scene).not.toBe("ground");
  });
  it("holds small fluctuations and resets across stale telemetry, gaps and missing inputs", () => {
    for (const interrupt of ["stale", "gap", "gear", "altitude", "vertical", "runway", "track"] as const) {
      const assist = setup(); land(assist);
      expect(assist.update(sample(2700, 4, 160, .5), () => 100).surfacePhase).toBe("rollout");
      const input = sample(interrupt === "gap" ? 5000 : 2800);
      const next = assist.update({ ...input, fresh: interrupt !== "stale", gearPercent: interrupt === "gear" ? null : 100,
        track: interrupt === "track" ? null : input.track, altitudeM: interrupt === "altitude" ? null : input.altitudeM,
        verticalSpeedMps: interrupt === "vertical" ? null : 0,
        navigation: interrupt === "runway" ? { ...input.navigation!, items: [] } : input.navigation }, () => 100);
      expect(next.surfacePhase).toBeNull();
    }
  });
  it("briefly labels low-speed taxi then preserves repair reset and gear-down departure suppression", () => {
    const assist = setup();
    for (let at = 1000; at <= 2000; at += 250) assist.update(sample(at, 3, 20), () => 100);
    expect(assist.project(sample(2000, 3, 20), () => 100).surfacePhase).toBe("taxi");
    expect(assist.update(sample(2500, 3, 20), () => 100).settings.enabled).toBe(false);
    expect(assist.project(sample(2500, 3, 20), () => 100).surfacePhase).toBeNull();
    expect(() => assist.configure({ ...assist.settings(), enabled: true }, sample(2600).navigation)).toThrow("起飞阶段");
    for (let at = 2600; at <= 5000; at += 250) expect(assist.update(sample(at, 8, 200, 5), () => 100).settings.enabled).toBe(false);
  });
  it("does not confirm ground through command projections or revive it after a touch-and-go", () => {
    const assist = setup(); assist.update(sample(1000, 3, 20), () => 100); assist.update(sample(1500, 3, 20), () => 100);
    for (let at = 1600; at <= 3000; at += 100) expect(assist.project(sample(at, 3, 20), () => 100).surfacePhase).toBeNull();
    expect(assist.update(sample(3100, 3, 20), () => 100).surfacePhase).toBeNull();
    assist.update(sample(3200, 6, 170, 5), () => 100);
    for (let at = 3300; at <= 4500; at += 250) expect(assist.update(sample(at), () => 100).surfacePhase).toBeNull();
  });
  it("clears inference on changed runway height, reversed direction, context or moving endpoints", () => {
    for (const change of ["height", "reverse", "context", "endpoints"] as const) {
      const assist = setup(); land(assist);
      if (change === "height" || change === "reverse") {
        assist.configure({ ...assist.settings(), runwayElevationM: change === "height" ? 50 : null, reverse: change === "reverse" }, sample(2700).navigation);
        expect(assist.project(sample(2700), () => 100).surfacePhase).toBeNull();
      } else {
        const input = sample(2700);
        expect(assist.update({ ...input, context: change === "context" ? "new|plane|2" : input.context,
          navigation: change === "endpoints" ? { ...input.navigation!, items: input.navigation!.items.map(r => ({ ...r, runwayEnd: [.51,.45] as const })) } : input.navigation }, () => 100).surfacePhase).toBeNull();
      }
    }
  });
  it("keeps reverse-direction runway schematic and remaining distance consistent", () => {
    const assist = setup(); assist.configure({ ...assist.settings(), reverse: true }, sample(1000).navigation);
    const reverse = (at: number, height: number, speed: number): LandingInput => {
      const input = sample(at, height, speed, 0, .5, .46);
      return { ...input, track: { ...input.track!, velocityZ: -speed / 3.6, headingDeg: 180 } };
    };
    for (let at = 1000; at <= 2000; at += 250) assist.update(reverse(at, 3, 20), () => 100);
    const tape = landingTapePresentation({ ...base(), landing: assist.update(reverse(2100, 3, 160), () => 100) });
    expect(tape.scene).toBe("ground"); expect(tape.ground?.progress).toBeCloseTo(.2);
    expect(tape.course).toContain("180"); expect(tape.distance).toBe("余跑道 1.6km");
  });
  it("passes synthetic observed 8111 frames into shared Web/PiP rendering, then withdraws on interruption", async () => {
    const runtime = new PublicRuntime({ edition: editionPolicy("Standard") });
    const frame = (at: number, height: number, speed: number, vy: number) => {
      const f = publicFlight(at), y = .499 - Math.min(at - 1000, 2100) / 1000 * (20 / 3.6) / 100_000
        - Math.max(0, at - 3100) / 1000 * (160 / 3.6) / 100_000;
      return { ...f, state: { ...f.state, "IAS, km/h": speed, "TAS, km/h": speed, "H, m": 100 + height, "Vy, m/s": vy, "gear, %": 100 },
        mapObjects: [{ type: "player", x: .5, y, dx: 0, dy: -1 }, { type: "airfield", side: "friendly", sx: .5, sy: .5, ex: .5, ey: .48 }] };
    };
    for (let at = 1000; at <= 2000; at += 100) await runtime.ingest(frame(at, 25, 200, -3));
    await runtime.command({ type: "landing.configure", landing: { ...DEFAULT_LANDING_SETTINGS, enabled: true, automatic: false } });
    await runtime.command({ type: "landing.configure", landing: { ...runtime.snapshot().landing!.settings, runwayElevationM: 100, targetIasKmh: 250 } });
    for (let at = 2100; at <= 3100; at += 100) await runtime.ingest(frame(at, 3, 20, 0));
    for (let at = 3200; at <= 3800; at += 100) await runtime.ingest(frame(at, 3, 160, 0));
    const snapshot = runtime.snapshot();
    expect(snapshot.landing?.surfacePhase).toBe("rollout"); expect(landingTapePresentation(snapshot)).toMatchObject({ scene: "ground", speedTone: "reference" });
    const texts: string[] = [], context = new Proxy({ fillText: (text: string) => texts.push(text), measureText: () => ({ width: 20 }) },
      { get: (target, prop) => Reflect.get(target, prop) ?? (() => {}) });
    const attributes=new Map<string,string>();
    const canvas = { clientWidth: 760, clientHeight: 100, width: 0, height: 0, dataset: {}, getBoundingClientRect: () => ({ width: 760, height: 100 }), getContext: () => context,
      getAttribute:(name:string)=>attributes.get(name)??null,setAttribute:(name:string,value:string)=>attributes.set(name,value) };
    const view = { navigator: { hardwareConcurrency: 4 }, devicePixelRatio: 1, performance: { now: () => 4000 },
      matchMedia: () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }), setTimeout, clearTimeout,
      requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, addEventListener: () => {}, removeEventListener: () => {} };
    const renderer = new PictureInPictureHeadingRenderer({ view: view as unknown as Window, canvas: canvas as unknown as HTMLCanvasElement });
    try {
      renderer.update(snapshot); expect(canvas.dataset).toMatchObject({ mode: "landing", landingScene: "ground" }); expect(texts.join(" ")).toContain("滑跑参考");
      const f = frame(3900, 3, 160, 0), stopped = await runtime.ingest({ ...f, state: null, indicators: null, mapObjects: null,
        availability: { ...f.availability, state: false, indicators: false, mapObjects: false } });
      expect(stopped.landing?.surfacePhase).toBeNull(); renderer.update(stopped); expect(canvas.dataset).toMatchObject({ landingScene: "unavailable" });
    } finally { renderer.close(); }
  });
});
