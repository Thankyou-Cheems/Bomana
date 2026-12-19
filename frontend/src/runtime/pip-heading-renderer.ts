import type { EditionSnapshot } from "./runtime-types";
import {
  headingGuidance,
  headingTargetCenterRatio,
  headingTapeScale,
  headingTapeTargetMarkers,
  headingTargetSymbol,
  headingTargetAirfieldModule,
  projectHeadingGuidanceRatio,
  type HeadingTapeTargetInput,
  type HeadingTapeTargetMarker,
} from "./heading-tape";
import { OwnshipDisplay } from "./ownship";
import { TapeAngle, roundedHeadingDeg } from "./sampled-angle-motion";
import { drawLandingTape, landingTapePresentation, LandingCueMotion, type LandingTapeView } from "./landing-tape";
import { TargetCenterMotion } from "./target-center-motion";
import type { LandingRunwayScene } from "./landing-runway-projection";
import { canonicalAngularRanges } from "./angular-ranges";
import { drawBombingZoneSymbol, drawPoiBracketSymbol } from "./navigation-symbols";

/** Enhanced supplies its pictogram painter without pulling private modules into Standard. */
export type HeadingAirfieldModulePainter = (context: CanvasRenderingContext2D, x: number, y: number,
  module: NonNullable<HeadingTapeTargetInput["airfieldModule"]>, selected: boolean, unit: number) => void;

export type LandingFramePainter = (snapshot: EditionSnapshot, scene: LandingRunwayScene | null,
  width: number, height: number, simplified: boolean) => void;

/** Move the blue silhouette and its physical anchor together; impact bands stay live. */
export function displayedTargetGuidance(guidance: ReturnType<typeof headingGuidance>, centerDeg: number): ReturnType<typeof headingGuidance> {
  if (!guidance.areaRangeDeg) return guidance;
  const anchor = guidance.centerRelativeDeg ?? guidance.relativeDeg;
  const offset = ((centerDeg - anchor + 180) % 360 + 360) % 360 - 180;
  const range = guidance.areaRangeDeg;
  const areaRangeDeg = [range[0] + offset, range[1] + offset] as const;
  return { ...guidance, centerRelativeDeg: anchor + offset, areaRangeDeg,
    areaRangesDeg: canonicalAngularRanges(areaRangeDeg) };
}

export interface PictureInPictureHeadingLayout {
  readonly visualScale: number;
  readonly markerScale: number;
  readonly countdownFontPx: number;
  readonly degreeFontPx: number;
  readonly tickTop: number;
  readonly degreeTextY: number;
  readonly height: number;
  readonly markerY: number;
  readonly distanceY: number;
  readonly guidanceTop: number;
  readonly guidanceTrackY: number;
}

export function pictureInPictureHeadingLayout(width: number, height: number): PictureInPictureHeadingLayout {
  const visualScale = clamp(Math.min(width / 500, height / 150), 0.72, 2);
  const areaScale = Math.sqrt(width / 720 * height / 150);
  return Object.freeze({
    visualScale, height,
    markerScale: clamp(Math.min(1.19 * areaScale, height / 115), .62, 2.8),
    countdownFontPx: clamp(Math.min(19 * areaScale, height * .134), 14, 32),
    degreeFontPx: clamp(11 * areaScale, 9, 16),
    tickTop: height * .165,
    degreeTextY: height * .29,
    markerY: height * .39,
    distanceY: height * .6,
    guidanceTop: height * 0.84,
    guidanceTrackY: height * 0.92,
  });
}

/** Landing-only budget; a sustained slow draw latches the lightweight view.
 * Keep the geometry intact: sacrifice fill, resolution and cadence first. */
export class LandingRenderBudget {
  reducedMotion = false;
  #slow = 0;
  #limited: boolean;
  constructor(device: { hardwareConcurrency?: number; deviceMemory?: number }) {
    this.#limited = (device.hardwareConcurrency ?? 8) <= 4 || (device.deviceMemory ?? 8) <= 4;
  }
  get simplified(): boolean { return this.reducedMotion || this.#limited; }
  get intervalMs(): number { return this.simplified ? 1000 / 30 : 0; }
  pixelRatio(ratio: number): number { return Math.min(ratio || 1, this.simplified ? 1.25 : 2); }
  recordDraw(durationMs: number): void {
    // Ignore isolated resize/GC spikes, and never oscillate quality per frame.
    this.#slow = durationMs > 8 ? this.#slow + 1 : 0;
    if (this.#slow >= 8) this.#limited = true;
  }
}

export class PictureInPictureHeadingRenderer {
  readonly #guidance: typeof headingGuidance;
  readonly #drawAirfieldModule: HeadingAirfieldModulePainter | undefined;
  readonly #drawLandingBackground: LandingFramePainter | undefined;
  readonly #view: Window;
  readonly #canvas: HTMLCanvasElement;
  readonly #readout?: HTMLElement;
  readonly #ownship?: OwnshipDisplay;
  readonly #onGuidance?: (snapshot: EditionSnapshot, guidance: ReturnType<typeof headingGuidance>) => void;
  #snapshot: EditionSnapshot | null = null;
  #landing: LandingTapeView | null = null;
  readonly #landingMotion = new LandingCueMotion();
  readonly #landingBudget: LandingRenderBudget;
  readonly #motionPreference: MediaQueryList | undefined;
  #landingTimer = 0;
  #lastLandingDraw = -Infinity;
  #displayHeading = Number.NaN;
  #plainTape: { heading: number; width: number; height: number } | null = null;
  #moving(): boolean {
    if (this.#ownship?.moving || !this.#headingMotion.stationary) return true;
    for (const marker of this.#markerDisplay.values()) if (!marker.stationary) return true;
    const guidance = this.#currentGuidance;
    return Math.abs(this.#displayTargetCenter - (guidance.centerRelativeDeg ?? guidance.relativeDeg)) > .001
      || !guidance.windowMode && Math.abs(this.#displayGuidance - this.#targetRatio()) > .002;
  }

  #targetRatio(): number {
    const { target, windowMode, ratio, toleranceDeg } = this.#currentGuidance;
    if (windowMode || !target) return windowMode ? ratio : 0;
    const strike = this.#snapshot?.strike;
    const displayed = this.#markerDisplay.get(target.id)?.value ?? target.relativeDeg;
    return projectHeadingGuidanceRatio(strike?.status === "ready" ? strike.targetRelativeDeg ?? displayed : displayed, toleranceDeg);
  }
  readonly #headingMotion = new TapeAngle();
  #displayGuidance = 0;
  readonly #targetCenterMotion = new TargetCenterMotion();
  #displayTargetCenter = 0;
  readonly #markerDisplay = new Map<string, TapeAngle>();
  #lastFrameMs = 0;
  #currentGuidance!: ReturnType<typeof headingGuidance>;
  #frame = 0;
  #targetId = "";
  #countdownSize = 0;
  #extraTargets: readonly HeadingTapeTargetInput[] = [];

  constructor(options: { readonly view: Window; readonly canvas: HTMLCanvasElement; readonly guidance?: typeof headingGuidance;
    readonly readout?: HTMLElement; readonly attitude?: HTMLCanvasElement;
    readonly onGuidance?: (snapshot: EditionSnapshot, guidance: ReturnType<typeof headingGuidance>) => void;
    readonly drawAirfieldModule?: HeadingAirfieldModulePainter; readonly drawLandingBackground?: LandingFramePainter }) {
    this.#guidance = options.guidance ?? headingGuidance;
    this.#drawAirfieldModule = options.drawAirfieldModule;
    this.#drawLandingBackground = options.drawLandingBackground;
    this.#view = options.view;
    this.#canvas = options.canvas;
    this.#readout = options.readout;
    if (options.attitude) this.#ownship = new OwnshipDisplay(options.attitude);
    this.#onGuidance = options.onGuidance;
    this.#landingBudget = new LandingRenderBudget(this.#view.navigator);
    this.#motionPreference = this.#view.matchMedia?.("(prefers-reduced-motion: reduce)");
    this.#landingBudget.reducedMotion = this.#motionPreference?.matches ?? false;
    this.#motionPreference?.addEventListener("change", this.#handleMotionPreference);
    this.#view.addEventListener("resize", this.resize);
  }

  update(snapshot: EditionSnapshot, extraTargets: readonly HeadingTapeTargetInput[] = []): void {
    const reset = this.#snapshot?.connected !== snapshot.connected || this.#snapshot.flight.aircraft !== snapshot.flight.aircraft;
    this.#snapshot = snapshot;
    this.#ownship?.observe(snapshot, this.#view.performance.now());
    this.#extraTargets = extraTargets;
    const guidance = this.#currentGuidance = this.#guidance(snapshot);
    const previous = this.#landing;
    const landing = this.#landing = landingTapePresentation(snapshot);
    this.#landingMotion.observe(landing, this.#view.performance.now(), this.#landingBudget.reducedMotion);
    const scene=this.#landingMotion.step(this.#view.performance.now());
    const displayed=scene?.terrainBlend!==undefined?landingTapePresentation(snapshot,scene):landing;
    const mode = landing.active ? "landing" : "navigation";
    const sceneName = landing.active ? displayed.scene : "";
    const label = landing.active ? displayed.aria : `航向 ${roundedHeadingDeg(snapshot.flight.headingDeg)}°；${guidance.text}`;
    if (this.#canvas.dataset.mode !== mode) this.#canvas.dataset.mode = mode;
    if (this.#canvas.dataset.landingScene !== sceneName) this.#canvas.dataset.landingScene = sceneName;
    if (this.#canvas.ariaLabel !== label) this.#canvas.setAttribute("aria-label", label);
    if (landing.active) {
      this.#plainTape = null;
      this.#renderLanding(!previous?.active || previous.cueKey !== landing.cueKey || previous.scene !== landing.scene);
      return;
    }
    this.#view.clearTimeout(this.#landingTimer);
    this.#landingTimer = 0;
    this.#onGuidance?.(snapshot, guidance);
    const now = this.#view.performance.now();
    const instant = reset || !!previous?.active || this.#landingBudget.reducedMotion;
    const id = guidance.target?.id ?? "";
    if (instant || id !== this.#targetId || guidance.windowMode) this.#displayGuidance = guidance.ratio;
    this.#targetId = id;
    const center = guidance.centerRelativeDeg ?? guidance.relativeDeg;
    this.#targetCenterMotion.observe(id, center, instant);
    this.#displayTargetCenter = this.#targetCenterMotion.step(now);
    this.#headingMotion.observe(snapshot.flight.headingDeg, snapshot.sampledAtMs, now, instant);
    this.#observeMarkerSamples(snapshot, now, instant);
    if (!Number.isFinite(this.#displayHeading) || this.#headingMotion.stationary)
      this.#displayHeading = normalizeHeading(this.#headingMotion.step(now));
    this.#render();
    if (this.#landingBudget.reducedMotion) {
      if (this.#frame) this.#view.cancelAnimationFrame(this.#frame);
      this.#frame = 0;
      return;
    }
    if (!this.#frame && this.#moving()) {
      this.#lastFrameMs = now;
      this.#frame = this.#view.requestAnimationFrame(this.#animate);
    }
  }

  close(): void {
    if (this.#frame) this.#view.cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#view.clearTimeout(this.#landingTimer);
    this.#landingTimer = 0;
    this.#motionPreference?.removeEventListener("change", this.#handleMotionPreference);
    this.#view.removeEventListener("resize", this.resize);
  }

  readonly #animate = (nowMs: number): void => {
    const snapshot = this.#snapshot;
    if (!snapshot) { this.#frame = 0; return; }
    if (this.#landing?.active) {
      this.#frame = 0;
      this.#renderLanding();
      return;
    }
    const elapsed = Math.min(50, Math.max(0, nowMs - this.#lastFrameMs));
    this.#lastFrameMs = nowMs;
    this.#displayHeading = normalizeHeading(this.#headingMotion.step(nowMs));
    this.#displayTargetCenter = this.#targetCenterMotion.step(nowMs);
    const guidance = this.#currentGuidance;
    for (const marker of this.#markerDisplay.values()) marker.step(nowMs);
    const targetGuidance = this.#targetRatio();
    this.#displayGuidance = guidance.windowMode ? targetGuidance
      : this.#displayGuidance + (targetGuidance - this.#displayGuidance) * (1 - Math.exp(-elapsed / 70));
    this.#render();
    if (this.#moving()) {
      this.#frame = this.#view.requestAnimationFrame(this.#animate);
    } else {
      this.#frame = 0;
    }
  };

  readonly resize = (): void => {
    this.#plainTape = null;
    if (this.#landing?.active) this.#renderLanding(true); else this.#render(true);
  };

  readonly #handleMotionPreference = (): void => {
    this.#landingBudget.reducedMotion = this.#motionPreference?.matches ?? false;
    if (this.#landing?.active) {
      this.#landingMotion.observe(this.#landing, this.#view.performance.now(), true);
      this.#renderLanding(true);
    } else if (this.#snapshot) this.update(this.#snapshot, this.#extraTargets);
  };

  #renderLanding(force = false): void {
    // A live display callback already owns the next draw. Do not restart it
    // when a new observation arrives between refreshes.
    if (this.#frame && !force) return;
    if (this.#frame) this.#view.cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#view.clearTimeout(this.#landingTimer);
    this.#landingTimer = 0;
    if (this.#canvas.clientWidth <= 0 || this.#canvas.clientHeight <= 0) return;
    const now = this.#view.performance.now();
    const remaining = this.#landingBudget.intervalMs - (now - this.#lastLandingDraw);
    if (force || remaining <= 0) {
      this.#render();
      this.#lastLandingDraw = now;
      if (this.#landingBudget.reducedMotion || !this.#landingMotion.isMoving(now)) return;
    }
    if (!this.#landingBudget.simplified) {
      this.#frame = this.#view.requestAnimationFrame(this.#animate);
      return;
    }
    // Wake only when a frame is due. Rapid telemetry coalesces into the latest
    // snapshot; lifecycle changes above bypass this limit immediately.
    const delay = Math.max(0, this.#landingBudget.intervalMs - (this.#view.performance.now() - this.#lastLandingDraw));
    this.#landingTimer = this.#view.setTimeout(() => {
      this.#landingTimer = 0;
      this.#frame = this.#view.requestAnimationFrame(this.#animate);
    }, delay);
  }

  #observeMarkerSamples(snapshot: EditionSnapshot, now: number, instant: boolean): void {
    const target = this.#currentGuidance.target;
    const inputs = [...(snapshot.navigation?.items ?? [])].map((item) => ({ id: item.id, relativeDeg: item.relativeDeg }));
    inputs.push(...this.#extraTargets);
    if (target && !inputs.some((item) => item.id === target.id)) inputs.push({ id: target.id, relativeDeg: target.relativeDeg });
    const active = new Set(inputs.map((item) => item.id));
    for (const id of this.#markerDisplay.keys()) if (!active.has(id)) this.#markerDisplay.delete(id);
    for (const input of inputs) {
      let motion = this.#markerDisplay.get(input.id);
      if (!motion) {
        motion = new TapeAngle();
        this.#markerDisplay.set(input.id, motion);
      }
      motion.observe(input.relativeDeg, snapshot.sampledAtMs, now, instant);
    }
  }

  #render(resize = false): void {
    const snapshot = this.#snapshot;
    if (!snapshot) return;
    const bounds = this.#canvas.getBoundingClientRect();
    const width = this.#canvas.clientWidth;
    const height = this.#canvas.clientHeight;
    if (width <= 0 || height <= 0 || bounds.width <= 0 || bounds.height <= 0) return;
    // Draw in the panel's shared coordinates, at the host's actual resolution.
    const pixelRatio = this.#landing?.active ? this.#landingBudget.pixelRatio(this.#view.devicePixelRatio) : this.#view.devicePixelRatio || 1;
    const bitmapWidth = Math.round(bounds.width * pixelRatio);
    const bitmapHeight = Math.round(bounds.height * pixelRatio);
    const guidance = this.#currentGuidance;
    if (!this.#landing?.active) {
      this.#ownship?.draw(this.#view.performance.now(), this.#landingBudget.reducedMotion, resize);
      if (this.#readout) {
        const heading = snapshot.connected || snapshot.mapObjectsFresh
          ? roundedHeadingDeg(this.#displayHeading).toString().padStart(3, "0") : "---";
        if (this.#readout.textContent !== heading) this.#readout.textContent = heading;
      }
    }
    const plain = !this.#landing?.active && !guidance.target && !guidance.windowMode && !guidance.areaRangeDeg
      && !snapshot.navigation?.items.length && !this.#extraTargets.length;
    const previous = this.#plainTape;
    if (plain && previous && Math.abs(previous.heading - this.#displayHeading) < .00001 && previous.width === width && previous.height === height
      && this.#canvas.width === bitmapWidth && this.#canvas.height === bitmapHeight) return;
    this.#plainTape = null;
    if (this.#canvas.width !== bitmapWidth || this.#canvas.height !== bitmapHeight) {
      this.#canvas.width = bitmapWidth;
      this.#canvas.height = bitmapHeight;
    }
    const context = this.#canvas.getContext("2d");
    if (!context) return;
    context.setTransform(bitmapWidth / width, 0, 0, bitmapHeight / height, 0, 0);
    context.clearRect(0, 0, width, height);
    if (this.#landing?.active) {
      // The surrounding instrument has a shared logical width, but landing
      // labels must retain readable pixel sizes in narrow PiP/phone hosts.
      context.setTransform(bitmapWidth / bounds.width, 0, 0, bitmapHeight / bounds.height, 0, 0);
      const now = this.#view.performance.now();
      this.#canvas.dataset.landingQuality = this.#landingBudget.simplified ? "simple" : "full";
      const scene = this.#landingMotion.step(now);
      const displayed=scene?.terrainBlend!==undefined?landingTapePresentation(snapshot,scene):this.#landing;
      if (this.#canvas.dataset.landingScene!==displayed.scene) this.#canvas.dataset.landingScene=displayed.scene;
      if (this.#canvas.getAttribute("aria-label")!==displayed.aria) this.#canvas.setAttribute("aria-label",displayed.aria);
      drawLandingTape(context, displayed, bounds.width, bounds.height, scene, this.#landingMotion.background(now), this.#landingBudget.simplified);
      this.#drawLandingBackground?.(snapshot, scene, bounds.width, bounds.height, this.#landingBudget.simplified);
      this.#landingBudget.recordDraw(this.#view.performance.now() - now);
      return;
    }
    const layout = pictureInPictureHeadingLayout(width, height);
    if (this.#countdownSize !== layout.countdownFontPx) {
      this.#countdownSize = layout.countdownFontPx;
      this.#canvas.parentElement?.style.setProperty("--heading-countdown-size", `${this.#countdownSize}px`);
    }
    const target = guidance.target;
    const airfieldModule = headingTargetAirfieldModule(snapshot, target);
    const zoom = headingTapeScale(target?.distanceKm ?? 20);
    const centerX = width / 2;
    drawTicks(context, this.#displayHeading, centerX, width, zoom, layout);
    drawCenterLine(context, centerX, layout);
    const markerTargets: HeadingTapeTargetInput[] = (snapshot.navigation?.items ?? []).map((item) => ({
      id: item.id,
      kind: item.kind,
      label: item.label,
      relativeDeg: item.relativeDeg,
      distanceKm: item.distanceKm,
      isTarget: item.id === target?.id,
      friendly: item.friendly,
      hostile: item.hostile,
      ...(item.id === target?.id && airfieldModule ? { airfieldModule } : {}),
    }));
    markerTargets.push(...this.#extraTargets);
    if (target && !markerTargets.some((item) => item.id === target.id)) {
      markerTargets.push({
        id: target.id,
        kind: target.kind === "airfield_module" ? "airfield" : target.kind,
        label: target.label,
        relativeDeg: target.relativeDeg,
        distanceKm: target.distanceKm,
        isTarget: true,
        friendly: target.kind === "airfield_module" ? false : undefined,
        hostile: target.kind === "airfield_module" ? true : undefined,
        airfieldModule,
      });
    }
    const markers = headingTapeTargetMarkers(markerTargets);
    const occupiedLabels: [number, number][] = [];
    const positions = markers.map(marker => {
      const relative = this.#markerDisplay.get(marker.id)?.value ?? marker.relativeDeg;
      const rawX = centerX + cardOffset(relative, zoom, width);
      const hasModuleIcon = this.#drawAirfieldModule && marker.kind === "airfield"
        && headingTargetSymbol(marker.kind, marker.airfieldModule) !== "aircraft";
      const edge = (hasModuleIcon ? 15 : 12) * layout.markerScale;
      const inView = rawX >= edge && rawX <= width - edge;
      return { marker, x: clamp(rawX, edge, width - edge), inView };
    }).filter(p => p.inView || p.marker.isTarget || p.marker.kind === "airfield");
    const primary = positions.find(({ marker }) => marker.isTarget);
    for (const { marker, x, inView } of positions) {
      drawMarker(context, marker, x, layout, !inView, width, occupiedLabels, this.#drawAirfieldModule,
        !!primary && !marker.isTarget && Math.abs(primary.x - x) < 18 * layout.markerScale);
    }
    drawGuidance(context, guidance, this.#displayGuidance, width, layout, this.#displayTargetCenter, airfieldModule, this.#drawAirfieldModule);
    if (plain) this.#plainTape = { heading: this.#displayHeading, width, height };
  }
}

// The card spans a 60-degree arc. Project ticks and marker bearings through
// the same cylinder, including the two edges as the distance zoom changes.
export function cardOffset(delta: number, zoom: number, width: number): number {
  return width * Math.sin(clamp(delta * zoom, -60, 60) * Math.PI / 180);
}

function drawTicks(
  context: CanvasRenderingContext2D,
  heading: number,
  centerX: number,
  width: number,
  zoom: number,
  layout: PictureInPictureHeadingLayout,
): void {
  const { degreeFontPx: font, tickTop, degreeTextY, height } = layout;
  const span = 30 / zoom;
  const pitch = cardOffset(1, zoom, width);
  const interval = pitch > font * 2.1 ? 2 : pitch > font * 1.09 ? 5 : 10;
  const cardinal = ["N", "E", "S", "W"];
  context.save();
  context.textAlign = "center";
  context.textBaseline = "alphabetic";
  context.font = `700 ${font}px "Cascadia Mono", Consolas, monospace`;
  const rim = Math.min(4, height * .02);
  const top = (x: number) => tickTop + rim * ((x - centerX) / centerX) ** 2;
  context.strokeStyle = "rgba(135,191,209,.34)";
  context.lineWidth = 1;
  context.beginPath();
  for (let i = 0; i <= 20; ++i) context.lineTo(width * i / 20, top(width * i / 20));
  context.stroke();
  for (let degree = Math.ceil(heading - span); degree <= heading + span; degree++) {
    const displayed = roundedHeadingDeg(degree);
    const x = centerX + cardOffset(degree - heading, zoom, width);
    const major = displayed % interval === 0;
    const quarter = displayed % 90 === 0;
    const y = top(x);
    const inset = Math.abs(x - centerX);
    if (inset < 29 * layout.visualScale) continue;
    const tick = Math.min(height * .06, 11) * (major ? 1 : displayed % 5 ? .34 : .72);
    context.globalAlpha = clamp(Math.min(x, width - x) / 18, .24, 1);
    context.strokeStyle = quarter ? "#64efdc" : major ? "#b6cfda" : "#608799";
    context.lineWidth = major || quarter ? 1.6 : 1;
    context.beginPath(); context.moveTo(x, y); context.lineTo(x, y + tick); context.stroke();
    if (major && x > 1.1 * font && x < width - 1.1 * font && inset > 27 * layout.visualScale + font) {
      const name = quarter ? cardinal[displayed / 90]! : displayed.toString().padStart(3, "0");
      context.fillStyle = quarter ? "#66f3df" : "#c4d6df";
      context.fillText(name, x, degreeTextY + y - tickTop);
    }
  }
  context.restore();
}

function drawMarker(
  context: CanvasRenderingContext2D,
  marker: HeadingTapeTargetMarker,
  x: number,
  layout: PictureInPictureHeadingLayout,
  overflow: boolean,
  width: number,
  occupiedLabels: [number, number][],
  drawAirfieldModule: HeadingAirfieldModulePainter | undefined,
  crowded: boolean,
): void {
  const scale = layout.markerScale;
  const y = layout.markerY;
  const size = (marker.isTarget ? 6.1 : 4.8) * scale;
  const color = marker.kind === "airfield"
    ? marker.friendly ? "#70a7ff" : marker.hostile ? "#ff5a64" : "#d1a267"
    : marker.kind === "zone" || marker.kind === "poi" ? "#ff5a64" : "#e8bf58";
  context.save();
  context.globalAlpha = marker.isTarget ? 1 : crowded ? .32 : .88;
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineWidth = marker.isTarget ? 1.7 * scale : Math.max(1.2, scale);
  context.beginPath();
  if (drawAirfieldModule && marker.kind === "airfield" && headingTargetSymbol(marker.kind, marker.airfieldModule) !== "aircraft") {
    // Fit the shared selection glow inside the tape's existing label clearance.
    drawAirfieldModule(context, x, y, marker.airfieldModule!, marker.isTarget, .55 * scale);
    if (overflow) {
      const direction = Math.sign(marker.relativeDeg) || 1;
      context.beginPath();
      context.moveTo(x + direction * 13 * scale, y);
      context.lineTo(x + direction * 8 * scale, y - 3 * scale);
      context.lineTo(x + direction * 8 * scale, y + 3 * scale);
      context.closePath(); context.fill();
    }
  } else if (overflow) {
    const direction = Math.sign(marker.relativeDeg) || 1;
    context.moveTo(x + direction * 5 * scale, y);
    context.lineTo(x - direction * 4 * scale, y - 6 * scale);
    context.lineTo(x - direction * 4 * scale, y + 6 * scale);
    context.closePath();
    context.fill();
  } else if (marker.kind === "poi") {
    context.save(); context.translate(x, y);
    if (marker.overlapsZone) drawBombingZoneSymbol(context, size * .72);
    drawPoiBracketSymbol(context, size * (marker.overlapsZone ? 1.35 : 1));
    context.restore();
  } else if (marker.kind === "zone") {
    if (marker.isTarget) {
      context.strokeStyle = "#ffda75"; context.lineWidth = 1.65 * scale;
      context.arc(x, y, size + 3 * scale, 0, Math.PI * 2); context.stroke();
      context.beginPath(); context.strokeStyle = color; context.fillStyle = color;
    }
    context.save(); context.translate(x, y); drawBombingZoneSymbol(context, size); context.restore();
  } else if (headingTargetSymbol(marker.kind) === "aircraft") {
    drawAircraftSymbol(context, x, y, size);
  } else if (marker.kind === "traceback") {
    context.arc(x, y, size, -.4, 1.6 * Math.PI);
    context.stroke(); context.beginPath(); context.moveTo(x + size, y - size);
    context.lineTo(x + size, y + 1); context.lineTo(x + 1, y - 1); context.fill();
  } else {
    context.moveTo(x, y - size); context.lineTo(x + size, y); context.lineTo(x, y + size); context.lineTo(x - size, y); context.closePath(); context.fill();
  }
  context.font = `700 ${clamp(10.5 * scale, 10, 19)}px "Cascadia Mono", Consolas, "Microsoft YaHei", sans-serif`;
  context.textBaseline = "alphabetic";
  context.fillStyle = marker.isTarget ? "#ffe29a" : marker.friendly ? "#93cafe" : "#ffc0bb";
  context.textAlign = "center";
  const label = `${marker.markerLabel} ${marker.distanceKm.toFixed(1)}`;
  const labelWidth = Math.min(context.measureText(label).width, width - 8);
  const halfLabel = labelWidth / 2 + 3;
  const labelX = clamp(x, halfLabel, width - halfLabel);
  const left = labelX - halfLabel, right = labelX + halfLabel;
  // Markers arrive in target-first order. Keep all symbols, but reserve label
  // space for the selected target before nearby or edge-clamped alternatives.
  if (!occupiedLabels.some(([low, high]) => left < high && right > low)) {
    if (marker.isTarget) {
      context.shadowColor = "#02090e";
      context.shadowBlur = 3;
    }
    context.fillText(label, labelX, layout.distanceY, labelWidth);
    occupiedLabels.push([left, right]);
  }
  context.restore();
}

function drawAircraftSymbol(context: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  context.beginPath();
  context.moveTo(x, y - size * 1.25);
  context.lineTo(x + size * .28, y - size * .12);
  context.lineTo(x + size, y + size * .35);
  context.lineTo(x + size * .2, y + size * .28);
  context.lineTo(x, y + size);
  context.lineTo(x - size * .2, y + size * .28);
  context.lineTo(x - size, y + size * .35);
  context.lineTo(x - size * .28, y - size * .12);
  context.closePath();
  context.fill();
}

function drawCenterLine(context: CanvasRenderingContext2D, x: number, layout: PictureInPictureHeadingLayout): void {
  const y = layout.tickTop, u = layout.visualScale;
  context.save();
  context.strokeStyle = "#78ecd9";
  context.lineWidth = 1.6 * u;
  context.beginPath();
  context.moveTo(x - 5 * u, y + 2); context.lineTo(x, y + 6 * u); context.lineTo(x + 5 * u, y + 2);
  context.stroke();
  context.strokeStyle = "rgba(151,231,225,.46)";
  context.lineWidth = 1;
  context.setLineDash([3 * u, 4 * u]);
  context.beginPath(); context.moveTo(x, y + 8 * u); context.lineTo(x, layout.height * .49); context.stroke();
  context.restore();
}

// Anchor the dash pattern to the tape. A changing left endpoint must not
// scroll every dash on the rail during a solver handoff.
function drawImpactInterval(context: CanvasRenderingContext2D, left: number, right: number,
  center: number, y: number, h: number, unit: number, color: string): void {
  const span = right - left;
  const weight = Math.min(span / 2, 2 * unit);
  const cap = Math.min(span / 2, 8 * unit);
  context.fillStyle = color;
  context.fillRect(left, y - h, weight, 2 * h);
  context.fillRect(right - weight, y - h, weight, 2 * h);
  for (const x of [left, right - cap]) {
    context.fillRect(x, y - h, cap, weight);
    context.fillRect(x, y + h - weight, cap, weight);
  }
  if (span <= 2 * cap) return;
  context.save();
  context.strokeStyle = color;
  context.lineWidth = unit;
  context.lineCap = "butt";
  context.setLineDash([2 * unit, 4 * unit]);
  context.lineDashOffset = (left + cap - center) % (6 * unit);
  context.globalAlpha *= .68;
  context.beginPath();
  context.moveTo(left + cap, y + h - unit / 2);
  context.lineTo(right - cap, y + h - unit / 2);
  context.stroke();
  context.restore();
}

function drawGuidance(
  context: CanvasRenderingContext2D,
  guidance: ReturnType<typeof headingGuidance>,
  guidanceRatio: number,
  width: number,
  layout: PictureInPictureHeadingLayout,
  displayCenterDeg: number,
  airfieldModule: HeadingTapeTargetInput["airfieldModule"],
  drawAirfieldModule: HeadingAirfieldModulePainter | undefined,
): void {
  guidance = displayedTargetGuidance(guidance, displayCenterDeg);
  const target = guidance.target;
  const centerX = width / 2;
  const trackLeft = width * .075;
  const trackRight = width * .925;
  const halfTrack = (trackRight - trackLeft) / 2;
  const halfHeight = Math.max(4, 4 * layout.visualScale);
  context.strokeStyle = "rgba(142,196,225,.38)";
  context.lineWidth = 1;
  context.beginPath(); context.moveTo(trackLeft, layout.guidanceTrackY); context.lineTo(trackRight, layout.guidanceTrackY); context.stroke();
  // Geometry carries live correction; the complete description stays in the
  // canvas accessible label instead of reserving another visible text row.
  for (const fraction of [.3, .6, 1]) {
    const ratio = fraction ** .62;
    for (const sign of [-1, 1]) {
      const x = centerX + sign * ratio * halfTrack;
      context.beginPath();
      context.moveTo(x, layout.guidanceTrackY - halfHeight * .65);
      context.lineTo(x, layout.guidanceTrackY + halfHeight * .65);
      context.stroke();
    }
  }
  const tolerance = guidance.toleranceDeg;
  // Paint the geometric silhouette even while a separate impact window exists.
  // Neither physical interval is inflated to make a distant target easier to see.
  const layers = [
    ...(guidance.areaRangeDeg ? [{ ranges: (guidance.areaRangesDeg ?? [guidance.areaRangeDeg])
      .map(range => range.map(value => projectHeadingGuidanceRatio(value, tolerance))), area: true }] : []),
    ...(guidance.windowMode === "impact" ? [{ ranges: guidance.bandRanges, area: false }] : []),
  ];
  for (const layer of layers) for (const [low, high] of layer.ranges) {
    const left = centerX + low! * halfTrack, right = centerX + high! * halfTrack;
    if (right - left <= 1e-8) continue;
    const y = layout.guidanceTrackY;
    if (!layer.area) {
      drawImpactInterval(context, left, right, centerX, y, halfHeight, layout.visualScale, guidance.impactColor ?? "#6de0a3");
      continue;
    }
    const h = halfHeight * 1.5;
    context.strokeStyle = "#8ec4e1";
    context.lineWidth = layout.visualScale;
    context.fillStyle = "rgba(142,196,225,.16)";
    context.fillRect(left, y - h, right - left, h * 2);
    context.beginPath();
    context.moveTo(left, y - h);
    context.lineTo(left, y + h);
    context.lineTo(right, y + h);
    context.lineTo(right, y - h);
    context.stroke();
  }
  if (target && guidance.windowMode) {
    const x = centerX + headingTargetCenterRatio(guidance, displayCenterDeg) * halfTrack;
    const tipY = layout.guidanceTrackY - halfHeight * 1.5 - 2 * layout.visualScale;
    const size = Math.max(6, 6 * layout.visualScale);
    context.save();
    context.fillStyle = "#f2f8fc";
    context.strokeStyle = "#071923";
    context.lineWidth = Math.max(1, layout.visualScale);
    if (airfieldModule && drawAirfieldModule) {
      drawAirfieldModule(context, x, tipY - size, airfieldModule, true, .5 * Math.max(1, layout.visualScale));
    } else {
      context.beginPath();
      context.moveTo(x, tipY);
      context.lineTo(x - size, tipY - size);
      context.lineTo(x + size, tipY - size);
      context.closePath(); context.fill(); context.stroke();
    }
    context.restore();
  }
  context.strokeStyle = "rgba(142,196,225,.7)";
  context.beginPath();
  context.moveTo(centerX, layout.guidanceTrackY - halfHeight - 2 * layout.visualScale);
  context.lineTo(centerX, layout.guidanceTrackY + halfHeight + 2 * layout.visualScale);
  context.stroke();
  if (target) {
    const x = centerX + guidanceRatio * halfTrack;
    context.fillStyle = guidance.color;
    context.strokeStyle = "#071923";
    context.lineWidth = Math.max(1, layout.visualScale);
    if (target.kind === "poi" || target.kind === "zone") {
      context.save(); context.translate(x, layout.guidanceTrackY);
      context.strokeStyle = context.fillStyle = "#ff5a64";
      context.lineWidth = Math.max(1.5, 1.5 * layout.visualScale);
      if (target.kind === "poi") drawPoiBracketSymbol(context, 5 * layout.visualScale);
      else drawBombingZoneSymbol(context, 5 * layout.visualScale);
      context.restore();
    } else {
      context.beginPath(); context.moveTo(x, layout.guidanceTrackY - 5 * layout.visualScale); context.lineTo(x + 5 * layout.visualScale, layout.guidanceTrackY); context.lineTo(x, layout.guidanceTrackY + 5 * layout.visualScale); context.lineTo(x - 5 * layout.visualScale, layout.guidanceTrackY); context.closePath(); context.fill(); context.stroke();
    }
    if (Math.abs(guidance.relativeDeg) > tolerance) {
      const direction = Math.sign(guidance.relativeDeg) || 1;
      const edgeX = direction < 0 ? trackLeft : trackRight;
      context.beginPath();
      context.moveTo(edgeX, layout.guidanceTrackY);
      context.lineTo(edgeX - direction * 7 * layout.visualScale, layout.guidanceTrackY - 5 * layout.visualScale);
      context.lineTo(edgeX - direction * 7 * layout.visualScale, layout.guidanceTrackY + 5 * layout.visualScale);
      context.closePath();
      context.fill();
    }
  }
}

function normalizeHeading(value: number): number { return (value % 360 + 360) % 360; }
function clamp(value: number, minimum: number, maximum: number): number { return Math.min(maximum, Math.max(minimum, value)); }
