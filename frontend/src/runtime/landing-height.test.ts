import { describe, expect, it, vi } from "vitest";
import { editionPolicy } from "./edition-policy";
import { PublicRuntime } from "./public-runtime";
import { DEFAULT_LANDING_SETTINGS, landingGeometry, type LandingSnapshot } from "./landing-assist";
import { landingPresentation } from "./landing-presentation";
import { drawLandingTape, landingTapePresentation, LandingCueMotion } from "./landing-tape";
import { landingRunwayFrame } from "./landing-runway-projection";

const landing = (elevationM: number | null, altitudeM: number | null, source: LandingSnapshot["elevationSource"] = "terrain"): LandingSnapshot => ({
  settings: { ...DEFAULT_LANDING_SETTINGS, enabled: true }, runways: [], runwayLabel: "友方机场", status: "guidance", reason: "",
  elevationM, elevationSource: source, iasKmh: 500, verticalSpeedMps: 0, gearPercent: 0, flapsPercent: 0, airbrakePercent: 0,
  geometry: landingGeometry({ player: { x: .5, y: .85 }, scale: [100000,50000], start: [.5,.4], end: [.5,.3],
    altitudeM, elevationM, glideAngleDeg: 3, velocity: [0,-140] }),
});
const snapshot = (value: LandingSnapshot) => ({ ...new PublicRuntime({ edition: editionPolicy("Standard") }).snapshot(), landing: value });

describe("terrain corridor vertical wording", () => {
  it("suppresses ordinary glide captions and clearance claims during a final display handoff", () => {
    const base=landing(0,100),value={...base,geometry:{...base.geometry!,stage:"final" as const,
      thresholdDistanceM:1000,crossTrackM:0,glideDeviationM:30}};
    const ordinary=landingTapePresentation(snapshot(value));
    expect(ordinary.scene).toBe("glide");
    const motionScene={...ordinary.runway!,terrainBlend:.5};
    const handingOff=landingTapePresentation(snapshot(value),motionScene);
    expect(handingOff.scene).toBe("align");
    expect(handingOff.stageLabel).toBe("对正");
    expect(handingOff.glide).toBeNull();
    expect(handingOff.aria).toContain("最后进近");
    expect(handingOff.aria).not.toMatch(/预留75米|高 30m|参考线附近/);
    const text: string[]=[];
    const ctx=new Proxy({measureText:(s:string)=>({width:s.length*6}),fillText:(s:string)=>text.push(s)},
      {get:(t,k)=>t[k as keyof typeof t]??(()=>{})}) as unknown as CanvasRenderingContext2D;
    drawLandingTape(ctx,ordinary,900,120,motionScene);
    expect(text.join(" ")).not.toContain("3°");
    expect(landingTapePresentation(snapshot(value),ordinary.runway).scene).toBe("glide");
  });
  it.each([null, 0, 125])("keeps a non-raised corridor neutral with ordinary glide deviation %s", (glideDeviationM) => {
    const base = landing(0, 500);
    const corridor = { along: 4000, across: 0, raised: false,
      floorsM: [90,90] as const, halfWidthM:90,
      points: [[0,0,500],[1000,0,500]] as const };
    const value: LandingSnapshot = { ...base,
      geometry: { ...base.geometry!, stage: "final", thresholdDistanceM: 4000, glideDeviationM }, terrainCorridor: corridor };
    const view = landingTapePresentation(snapshot(value));
    expect(view.glide).toBeNull();
    expect(view.glideText).toBe("地形返航参考");
    expect(view.aria).not.toMatch(/参考线附近|高 125m|先对准/);
    expect(landingTapePresentation(snapshot({ ...value, terrainCorridor: null })).glideText).toBe("地形航道暂无数据");
    expect(landingTapePresentation(snapshot({ ...value, terrainCorridor: { ...corridor, raised: true } })).glideText).toBe("注意地形");
    if (glideDeviationM !== null) {
      expect(landingTapePresentation(snapshot({ ...value, terrainCorridor: undefined })).glide).not.toBeNull();
    }
  });
});

describe("return height context", () => {
  it("keeps the aircraft camera's absolute altitude when the same runway datum changes", () => {
    const motion = new LandingCueMotion();
    motion.observe(landingTapePresentation(snapshot(landing(0, 2000, "manual"))), 0);
    const changed = landingTapePresentation(snapshot(landing(100, 2000, "manual")));
    motion.observe(changed, 100);
    expect(motion.step(100)!.height + 100).toBe(2000);
  });
  it("draws the return route and runway without an unrelated four-sided ground frame", () => {
    const view = landingTapePresentation(snapshot(landing(115, 2708)));
    const strokes: { moves: number; lines: number; closed: boolean }[] = [];
    let path = { moves: 0, lines: 0, closed: false };
    const context = new Proxy({
      measureText: (text: string) => ({ width: text.length * 6 }),
      beginPath: () => { path = { moves: 0, lines: 0, closed: false }; },
      moveTo: () => { path.moves++; },
      lineTo: () => { path.lines++; },
      closePath: () => { path.closed = true; },
      stroke: () => { strokes.push({ ...path }); },
    }, { get: (target, key) => target[key as keyof typeof target] ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
    drawLandingTape(context, view, 900, 86, view.runway);
    expect(strokes.some(path => path.lines > 4)).toBe(true);
    expect(strokes.some(path => path.closed)).toBe(true);
    expect(strokes.filter(path => path.moves === 4 && path.lines === 4 && !path.closed)).toEqual([]);
  });
  it("draws the terrain elevation and relative height as visible text, without a distant glide command", () => {
    const view = landingTapePresentation(snapshot(landing(500,3000)));
    expect(view.glide).toBeNull();
    expect(landingPresentation(landing(500,3000)).vertical).toContain("高于入口参考 2500 m");
    const fillText = vi.fn(), fillRect = vi.fn();
    const context = new Proxy({ fillText, fillRect, measureText: (text: string) => ({ width: text.length * 6 }) }, {
      get: (target, key) => target[key as keyof typeof target] ?? (() => {}),
    }) as unknown as CanvasRenderingContext2D;
    drawLandingTape(context, view, 440, 190, view.runway);
    const drawn = fillText.mock.calls.map(([text]) => text).join("\n");
    expect(drawn).toContain("入口地形500m");
    expect(drawn).toContain("高差+2500m");
    expect(fillRect).not.toHaveBeenCalled();
    expect(fillText.mock.calls.map(([text]) => text)).not.toContain(view.heightReference);
  });

  it.each([
    ["unknown offset", null, 2500, 15000, 25, 800, 897.997, 85.582],
    ["known distant entrance", 0, 2500, 30000, 0, 0, 897.997, 85.582],
    ["rearward direction", 0, 2500, 6000, 180, 1200, 897.997, 85.582],
    ["known broad entrance with neither corner clear", 0, 0, 1500, 0, 0, 358, 65.582],
  ] as const)("keeps the %s airport cue above the height caption", (_name, elevationM, altitudeM, distanceM, headingDeg, crossM, width, height) => {
    const value = { ...landing(elevationM, altitudeM), geometry: landingGeometry({
      player: { x: .5 + crossM / 100000, y: .5 + distanceM / 100000 }, scale: [100000,100000],
      start: [.5,.5], end: [.5,.468], altitudeM, elevationM, glideAngleDeg: 3, velocity: [0,-100],
    }) };
    const base = snapshot(value), view = landingTapePresentation({ ...base, flight: { ...base.flight, headingDeg } });
    const operations: string[] = [];
    const context = new Proxy({
      strokeStyle: "", fillStyle: "",
      fillText: () => operations.push("text"), fillRect: () => operations.push("background"),
      measureText: (text: string) => ({ width: text.length * 6 }),
      stroke() { operations.push(`stroke:${this.strokeStyle}`); },
    }, { get: (target, key) => target[key as keyof typeof target] ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
    drawLandingTape(context, view, width, height, view.runway);
    expect(operations.lastIndexOf("stroke:#f0f8fc")).toBeGreaterThan(operations.lastIndexOf("text"));
    expect(operations).not.toContain("background");
  });

  it("uses one readable line on a wide return window and two on a phone", () => {
    const view = landingTapePresentation(snapshot(landing(500,3000)));
    const draw = (width: number, height: number) => {
      const fillText = vi.fn();
      const context = new Proxy({ fillText, measureText: (text: string) => ({ width: text.length * 6 }) }, {
        get: (target, key) => target[key as keyof typeof target] ?? (() => {}),
      }) as unknown as CanvasRenderingContext2D;
      drawLandingTape(context, view, width, height, view.runway);
      return fillText.mock.calls.filter(([text]) => /友方机场|高差/.test(text));
    };
    const wide = draw(900,120), phone = draw(360,260);
    expect(wide).toHaveLength(1);
    expect(wide[0]![0]).toContain("入口地形500m");
    expect(phone).toHaveLength(2);
    expect(phone[0]![0]).toMatch(/^返航 友方机场/);
    expect(phone[0]![0]).not.toContain("返航 3°");
  });

  it.each([null, 0])("moves the text to the clear corner when the airport anchor overlaps it (%s m elevation)", elevationM => {
    const value = { ...landing(elevationM, elevationM === null ? 2500 : -20), geometry: landingGeometry({
      player: { x: .508, y: .65 }, scale: [100000,100000], start: [.5,.5], end: [.5,.468],
      altitudeM: elevationM === null ? 2500 : -20, elevationM, glideAngleDeg: 3, velocity: [0,-100],
    }) };
    const base = snapshot(value), view = landingTapePresentation({ ...base, flight: { ...base.flight, headingDeg: 25 } });
    const fillRect = vi.fn(), fillText = vi.fn();
    const context = new Proxy({ fillRect, fillText, measureText: (text: string) => ({ width: text.length * 6 }) }, {
      get: (target, key) => target[key as keyof typeof target] ?? (() => {}),
    }) as unknown as CanvasRenderingContext2D;
    const width = 897.997, height = 85.582, left = 145, centralWidth = width - left * 2;
    const frame = landingRunwayFrame(view.runway!, centralWidth, height);
    const anchor = frame.projected.threshold!;
    const point = [left + frame.x + anchor[0] * frame.focal, frame.y + anchor[1] * frame.focal];
    drawLandingTape(context, view, width, height, view.runway);
    const caption = fillText.mock.calls.find(([text]) => text.includes("入口高程未知") || text.includes("入口地形0m"))!;
    const [, x, y, maxWidth] = caption;
    expect(x).toBeGreaterThan(left + 10);
    expect(x + maxWidth).toBeLessThanOrEqual(width - left);
    expect(point[0]! + 8 < x - 6 || point[0]! - 8 > x + maxWidth + 6 || point[1]! + 8 < y - 6 || point[1]! - 8 > y + 6).toBe(true);
    expect(fillRect).not.toHaveBeenCalled();
  });

  it("keeps unknown height and horizontal-only safety text visible in the compact caption", () => {
    const unknown = landingTapePresentation(snapshot(landing(null,3000,null)));
    expect(unknown.heightCaption).toBe("入口高程未知 · 仅水平引导");
    const missingHeight = landingTapePresentation(snapshot(landing(500,null)));
    expect(missingHeight.heightCaption).toBe("入口地形500m · 高度未知");
    expect(landingTapePresentation(snapshot(landing(500,300,"manual"))).heightCaption).toBe("入口手动500m · 高差−200m");
    const fillText = vi.fn();
    const context = new Proxy({ fillText, measureText: (text: string) => ({ width: text.length * 6 }) }, {
      get: (target, key) => target[key as keyof typeof target] ?? (() => {}),
    }) as unknown as CanvasRenderingContext2D;
    for (const view of [unknown, missingHeight, unknown]) {
      fillText.mockClear();
      drawLandingTape(context, view, 360, 260, view.runway);
      const drawn = fillText.mock.calls.map(([text]) => text).join("\n");
      expect(drawn).toContain(view.heightCaption);
      expect(drawn).not.toMatch(/高于机场|低于机场/);
    }
  });

  it("distinguishes below-airport, missing airport datum, missing aircraft height and withdrawn telemetry", () => {
    expect(landingPresentation(landing(500,300,"manual")).elevation).toContain("手动高程 500 m");
    expect(landingPresentation(landing(500,300,"manual")).vertical).toContain("低于入口参考 200 m");
    expect(landingPresentation(landing(null,3000,null)).vertical).toContain("入口高程未知");
    expect(landingPresentation(landing(500,null)).vertical).toContain("本机高度未知");
    const stale = { ...landing(500,3000), status: "unavailable" as const, reason: "telemetry", elevationM: null, geometry: null };
    expect(landingTapePresentation(snapshot(stale)).airportHeightText).toBe("");
    expect(landingPresentation(stale).vertical).not.toContain("2500");
  });
});
