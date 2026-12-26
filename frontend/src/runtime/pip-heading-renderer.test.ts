import { describe, expect, it, vi } from "vitest";
import { displayedTargetGuidance, pictureInPictureHeadingLayout, LandingRenderBudget, PictureInPictureHeadingRenderer } from "./pip-heading-renderer";
import { headingTargetCenterRatio, projectHeadingGuidanceRatio, type HeadingGuidance } from "./heading-tape";
import { PublicRuntime } from "./public-runtime";
import { editionPolicy } from "./edition-policy";
import { DEFAULT_LANDING_SETTINGS, landingGeometry } from "./landing-assist";

function landingRendererFixture(reducedMotion: boolean, cores = 4, frameMs = 1) {
  const clear = vi.fn(), preferenceListeners = new Set<() => void>();
  const preference = { matches: reducedMotion,
    addEventListener: (_: string, fn: () => void) => preferenceListeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => preferenceListeners.delete(fn) };
  const context = new Proxy({ clearRect: clear, measureText: () => ({ width: 20 }) }, {
    get: (target, key) => Reflect.get(target, key) ?? (() => {}),
  });
  const attributes=new Map<string,string>();
  const canvas = { clientWidth: 760, clientHeight: 190, width: 0, height: 0, dataset: {},
    getBoundingClientRect: () => ({ width: 760, height: 190 }), getContext: () => context,
    getAttribute:(name:string)=>attributes.get(name)??null,setAttribute:(name:string,value:string)=>attributes.set(name,value) };
  const view = { navigator: { hardwareConcurrency: cores }, devicePixelRatio: 3,
    performance: { now: () => Date.now() }, matchMedia: () => preference,
    setTimeout, clearTimeout, requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(() => fn(Date.now()), frameMs),
    cancelAnimationFrame: clearTimeout, addEventListener: () => {}, removeEventListener: () => {} };
  const renderer = new PictureInPictureHeadingRenderer({ view: view as unknown as Window, canvas: canvas as unknown as HTMLCanvasElement });
  const base = new PublicRuntime({ edition: editionPolicy("Standard") }).snapshot();
  const snapshot = { ...base, landing: { ...base.landing!, settings: { ...DEFAULT_LANDING_SETTINGS, enabled: true, runwayId: "home" },
    status: "guidance" as const, reason: "", runwayLabel: "机场 1", runwayKey: "home",
    geometry: landingGeometry({ player: { x: .5, y: .56 }, scale: [100000,100000], start: [.5,.5], end: [.5,.48],
      altitudeM: 2000, elevationM: 0, glideAngleDeg: 3, velocity: [0,-100] }) } };
  return { renderer, canvas, clear, snapshot, preference, preferenceListeners };
}

describe("stationary heading tape", () => {
  it("sleeps between equal samples and wakes on resize, movement or a new marker", () => {
    vi.useFakeTimers();
    const f = landingRendererFixture(false, 12);
    try {
      const base = new PublicRuntime({ edition: editionPolicy("Standard") }).snapshot();
      const sample = (headingDeg: number) => ({ ...base, connected: true, sampledAtMs: Date.now(),
        flight: { ...base.flight, headingDeg } });
      for (let i = 0; i < 20; i++) {
        f.renderer.update(sample(42.1));
        vi.advanceTimersByTime(100);
      }
      expect(f.clear).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
      f.canvas.clientWidth = 620;
      f.renderer.update(sample(42.1));
      expect(f.clear).toHaveBeenCalledTimes(2);
      f.renderer.update(sample(42.1), [{ id: "p", kind: "poi", label: "P", relativeDeg: 2, distanceKm: 3, isTarget: false }]);
      expect(f.clear).toHaveBeenCalledTimes(3);
      vi.advanceTimersByTime(250);
      expect(f.clear).toHaveBeenCalledTimes(3);
      expect(vi.getTimerCount()).toBe(0);
      f.renderer.update(sample(42.1));
      expect(f.clear).toHaveBeenCalledTimes(4);
      vi.advanceTimersByTime(100);
      f.renderer.update(sample(43.2));
      expect(f.clear).toHaveBeenCalledTimes(4);
      vi.advanceTimersByTime(90);
      expect(f.clear.mock.calls.length).toBeGreaterThan(5);
    } finally { f.renderer.close(); vi.useRealTimers(); }
  });
});

describe("landing frame scheduling", () => {
  it("follows a fast display between 10 Hz observations on a capable device, then stops", () => {
    vi.useFakeTimers();
    const f = landingRendererFixture(false, 12, 8);
    try {
      f.renderer.update(f.snapshot);
      for (let i = 1; i <= 10; i++) {
        f.renderer.update({ ...f.snapshot, flight: { ...f.snapshot.flight, headingDeg: i * 2 } });
        vi.advanceTimersByTime(100);
      }
      expect(f.clear.mock.calls.length).toBeGreaterThan(100);
      expect(f.clear.mock.calls.length).toBeLessThanOrEqual(130);
      expect(f.canvas.dataset).toMatchObject({ landingQuality: "full" });
      vi.advanceTimersByTime(2000);
      const stopped = f.clear.mock.calls.length;
      vi.advanceTimersByTime(1000);
      expect(f.clear.mock.calls.length).toBe(stopped);
    } finally { f.renderer.close(); vi.useRealTimers(); }
  });
  it("coalesces fast telemetry while applying invalidation immediately and cancelling work on close", () => {
    vi.useFakeTimers();
    const f = landingRendererFixture(false);
    try {
      f.renderer.update(f.snapshot);
      for (let i = 0; i < 100; i++) {
        vi.advanceTimersByTime(10);
        f.renderer.update({ ...f.snapshot, flight: { ...f.snapshot.flight, headingDeg: i } });
      }
      expect(f.clear.mock.calls.length).toBeGreaterThan(20);
      expect(f.clear.mock.calls.length).toBeLessThanOrEqual(32);
      expect(f.canvas.width).toBe(950);
      const before = f.clear.mock.calls.length;
      f.renderer.update({ ...f.snapshot, landing: { ...f.snapshot.landing, status: "unavailable", geometry: null } });
      expect(f.clear.mock.calls.length).toBe(before + 1);
      expect(f.canvas.dataset).toMatchObject({ landingScene: "unavailable", landingQuality: "simple" });
      f.renderer.close();
      vi.advanceTimersByTime(1000);
      expect(f.clear.mock.calls.length).toBe(before + 1);
      expect(f.preferenceListeners.size).toBe(0);
    } finally { f.renderer.close(); vi.useRealTimers(); }
  });
  it("snaps reduced motion without background animation and handles a live preference change", () => {
    vi.useFakeTimers();
    const f = landingRendererFixture(true);
    try {
      f.renderer.update(f.snapshot);
      vi.advanceTimersByTime(100);
      f.renderer.update({ ...f.snapshot, flight: { ...f.snapshot.flight, headingDeg: 80 } });
      const count = f.clear.mock.calls.length;
      vi.advanceTimersByTime(2000);
      expect(f.clear.mock.calls.length).toBe(count);
      f.preference.matches = false;
      f.preferenceListeners.forEach(fn => fn());
      f.renderer.update({ ...f.snapshot, flight: { ...f.snapshot.flight, headingDeg: 120 } });
      vi.advanceTimersByTime(100);
      expect(f.clear.mock.calls.length).toBeGreaterThan(count + 1);
      f.preference.matches = true;
      f.preferenceListeners.forEach(fn => fn());
      const stopped = f.clear.mock.calls.length;
      vi.advanceTimersByTime(2000);
      expect(f.clear.mock.calls.length).toBe(stopped);
    } finally { f.renderer.close(); vi.useRealTimers(); }
  });
});

describe("landing rendering budget", () => {
  it("reduces cadence and high-DPI work for limited devices and motion preferences", () => {
    for (const device of [{ hardwareConcurrency: 4 }, { deviceMemory: 2 }]) {
      const budget = new LandingRenderBudget(device);
      expect(budget.simplified).toBe(true);
      expect(budget.intervalMs).toBeCloseTo(1000 / 30);
      expect(budget.pixelRatio(3)).toBe(1.25);
      expect(budget.pixelRatio(1)).toBe(1);
    }
    const budget = new LandingRenderBudget({});
    expect(budget.simplified).toBe(false);
    expect(budget.pixelRatio(3)).toBe(2);
    budget.reducedMotion = true;
    expect(budget.simplified).toBe(true);
    budget.reducedMotion = false;
    expect(budget.simplified).toBe(false);
  });
  it("ignores isolated stalls but keeps a sustained slow renderer simplified", () => {
    const budget = new LandingRenderBudget({ hardwareConcurrency: 12 });
    for (let i = 0; i < 20; i++) { budget.recordDraw(30); budget.recordDraw(1); }
    expect(budget.simplified).toBe(false);
    for (let i = 0; i < 8; i++) budget.recordDraw(9);
    expect(budget.simplified).toBe(true);
    for (let i = 0; i < 30; i++) budget.recordDraw(1);
    budget.reducedMotion = true;
    budget.reducedMotion = false;
    expect(budget.simplified).toBe(true);
  });
});

describe("responsive PiP heading layout", () => {
  it("moves the silhouette and centre together without filtering ballistic intervals", () => {
    const raw = { relativeDeg: 4, centerRelativeDeg: 4, areaRangeDeg: [3.98, 4.02],
      bandRanges: [[-.3, .5]], toleranceDeg: 5 } as unknown as HeadingGuidance;
    const display = displayedTargetGuidance(raw, 3.7);
    expect(display.areaRangeDeg![1] - display.areaRangeDeg![0]).toBeCloseTo(.04, 10);
    expect(display.areaRangeDeg![0]).toBeCloseTo(3.68, 10);
    expect(headingTargetCenterRatio(display, 3.7)).toBeCloseTo(projectHeadingGuidanceRatio(3.7, 5), 10);
    expect(display.bandRanges).toBe(raw.bandRanges);
    expect(raw.areaRangeDeg).toEqual([3.98, 4.02]);
  });
  it("preserves readable compact labels and caps expanded instruments without aspect stretching", () => {
    const compact = pictureInPictureHeadingLayout(608, 103);
    const expanded = pictureInPictureHeadingLayout(1608, 376);
    expect(compact.visualScale).toBeGreaterThan(0);
    expect(expanded.visualScale).toBeLessThanOrEqual(2);
    expect(compact.degreeFontPx).toBeGreaterThanOrEqual(8);
    expect(expanded.degreeFontPx).toBeLessThanOrEqual(16);
    expect(expanded.guidanceTrackY).toBeCloseTo(376 * 0.92, 5);
  });
  it("grows symbols with width as well as height while retaining space for labels", () => {
    const narrow = pictureInPictureHeadingLayout(360, 150);
    const normal = pictureInPictureHeadingLayout(720, 150);
    const wide = pictureInPictureHeadingLayout(1200, 150);
    const large = pictureInPictureHeadingLayout(1600, 360);
    expect(narrow.markerScale).toBeLessThan(normal.markerScale);
    expect(normal.markerScale).toBeLessThan(wide.markerScale);
    expect(wide.markerScale).toBeLessThan(large.markerScale);
    for (const [width,height] of [[320,72],[720,150],[1600,360],[3000,900]]) {
      const layout = pictureInPictureHeadingLayout(width!,height!);
      expect(layout.markerScale).toBeLessThanOrEqual(3);
      expect(layout.countdownFontPx).toBeGreaterThanOrEqual(14);
      expect(layout.countdownFontPx).toBeLessThanOrEqual(32);
      expect(layout.distanceY - Math.max(8,7 * layout.markerScale)).toBeGreaterThan(layout.markerY + 10 * layout.markerScale);
    }
  });
  it("projects the physical target anchor instead of averaging nonlinear interval pixels", () => {
    const guidance = { relativeDeg: 4, centerRelativeDeg: 4, areaRangeDeg: [2, 7], toleranceDeg: 5 } as unknown as HeadingGuidance;
    const anchor = headingTargetCenterRatio(guidance, 4);
    const expected = projectHeadingGuidanceRatio(4, 5);
    const intervalMidpoint = (projectHeadingGuidanceRatio(2, 5) + projectHeadingGuidanceRatio(7, 5)) / 2;
    expect(anchor).toBeCloseTo(expected, 10);
    expect(Math.abs(anchor - intervalMidpoint)).toBeGreaterThan(.02);
  });
  it("leaves a stable lower rail for a persistent silhouette at compact sizes", () => {
    for (const [width, height] of [[320, 72], [540, 188], [720, 150], [1600, 360]] as const) {
      const layout = pictureInPictureHeadingLayout(width, height);
      expect(layout.guidanceTrackY).toBeGreaterThan(layout.guidanceTop);
      expect(layout.guidanceTrackY).toBeLessThanOrEqual(height);
      expect(layout.guidanceTrackY - layout.guidanceTop).toBeGreaterThan(height * .07);
    }
  });
});
