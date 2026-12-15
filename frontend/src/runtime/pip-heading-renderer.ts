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
import { SampledAngleMotion, sampledAtPerformanceTime, roundedHeadingDeg } from "./sampled-angle-motion";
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
  readonly markerY: number;
  readonly distanceY: number;
  readonly guidanceTop: number;
  readonly guidanceTrackY: number;
}

export function pictureInPictureHeadingLayout(width: number, height: number): PictureInPictureHeadingLayout {
  const visualScale = clamp(Math.min(width / 720, height / 150), 0.72, 2);
  const areaScale = Math.sqrt(width / 720 * height / 150);
  return Object.freeze({
    visualScale,
    markerScale: clamp(Math.min(1.25 * areaScale, height / 100), .8, 3),
    countdownFontPx: clamp(Math.min(18 * areaScale, height * .18), 14, 32),
    degreeFontPx: Math.max(8, 8 * visualScale),
    tickTop: height * 0.05,
    degreeTextY: height * 0.27,
    markerY: height * 0.45,
    distanceY: height * 0.68,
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
  #snapshot: EditionSnapshot | null = null;
  #landing: LandingTapeView | null = null;
  readonly #landingMotion = new LandingCueMotion();
  readonly #landingBudget: LandingRenderBudget;
  readonly #motionPreference: MediaQueryList | undefined;
  #landingTimer = 0;
  #lastLandingDraw = -Infinity;
  #displayHeading = Number.NaN;
  #plainTape: { heading: number; width: number; height: number } | null = null;
  get #stillTape(): boolean { return !!this.#plainTape && this.#headingMotion.stationary; }
  readonly #headingMotion = new SampledAngleMotion();
  #displayGuidance = 0;
  readonly #targetCenterMotion = new TargetCenterMotion();
  #displayTargetCenter = 0;
  readonly #markerDisplay = new Map<string, SampledAngleMotion>();
  #lastFrameMs = 0;
  #lastObservationMs = 0;
  #lastSampledAtMs = Number.NaN;
  #frame = 0;
  #targetId = "";
  #extraTargets: readonly HeadingTapeTargetInput[] = [];

  constructor(options: { readonly view: Window; readonly canvas: HTMLCanvasElement; readonly guidance?: typeof headingGuidance;
    readonly drawAirfieldModule?: HeadingAirfieldModulePainter; readonly drawLandingBackground?: LandingFramePainter }) {
    this.#guidance = options.guidance ?? headingGuidance;
    this.#drawAirfieldModule = options.drawAirfieldModule;
    this.#drawLandingBackground = options.drawLandingBackground;
    this.#view = options.view;
    this.#canvas = options.canvas;
    this.#landingBudget = new LandingRenderBudget(this.#view.navigator);
    this.#motionPreference = this.#view.matchMedia?.("(prefers-reduced-motion: reduce)");
    this.#landingBudget.reducedMotion = this.#motionPreference?.matches ?? false;
    this.#motionPreference?.addEventListener("change", this.#handleMotionPreference);
    this.#view.addEventListener("resize", this.#handleResize);
  }

  update(snapshot: EditionSnapshot, extraTargets: readonly HeadingTapeTargetInput[] = []): void {
    this.#snapshot = snapshot;
    this.#extraTargets = extraTargets;
    const guidance = this.#guidance(snapshot);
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
      this.#renderLanding(!previous?.active || previous.cueKey !== landing.cueKey || previous.scene !== landing.scene);
      return;
    }
    this.#view.clearTimeout(this.#landingTimer);
    this.#landingTimer = 0;
    if (guidance.target?.id !== this.#targetId || guidance.windowMode) this.#displayGuidance = guidance.ratio;
    this.#targetId = guidance.target?.id ?? "";
    this.#targetCenterMotion.observe(this.#targetId, guidance.centerRelativeDeg ?? guidance.relativeDeg);
    this.#displayTargetCenter = this.#targetCenterMotion.step(this.#view.performance.now());
    const observedAtMs = snapshot.sampledAtMs === this.#lastSampledAtMs ? this.#lastObservationMs : sampledAtPerformanceTime(
      snapshot.sampledAtMs,
      Date.now(),
      this.#view.performance.now(),
    );
    this.#lastSampledAtMs = snapshot.sampledAtMs;
    this.#headingMotion.observe(snapshot.flight.headingDeg, observedAtMs);
    this.#observeMarkerSamples(snapshot, observedAtMs);
    this.#lastObservationMs = observedAtMs;
    if (!Number.isFinite(this.#displayHeading) || this.#headingMotion.stationary) {
      this.#displayHeading = normalizeHeading(this.#headingMotion.step(observedAtMs));
    }
    // Apply readiness/target invalidation immediately, even between display frames.
    this.#render();
    if (!this.#frame && !this.#stillTape) {
      this.#lastFrameMs = this.#view.performance.now();
      this.#frame = this.#view.requestAnimationFrame(this.#animate);
    }
  }

  close(): void {
    if (this.#frame) this.#view.cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#view.clearTimeout(this.#landingTimer);
    this.#landingTimer = 0;
    this.#motionPreference?.removeEventListener("change", this.#handleMotionPreference);
    this.#view.removeEventListener("resize", this.#handleResize);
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
    const guidance = this.#guidance(snapshot);
    const target = guidance.target;
    const displayedTargetRelative = target
      ? this.#markerDisplay.get(target.id)?.step(nowMs) ?? target.relativeDeg
      : 0;
    const targetGuidance = guidance.windowMode ? guidance.ratio : target
      ? projectHeadingGuidanceRatio(snapshot.strike?.status === "ready"
        ? snapshot.strike.targetRelativeDeg ?? displayedTargetRelative : displayedTargetRelative, guidance.toleranceDeg) : 0;
    this.#displayGuidance = guidance.windowMode ? targetGuidance
      : this.#displayGuidance + (targetGuidance - this.#displayGuidance) * (1 - Math.exp(-elapsed / 70));
    this.#render();
    if (!this.#stillTape && (nowMs - this.#lastObservationMs < 360 || Math.abs(targetGuidance - this.#displayGuidance) > 0.002
      || Math.abs(this.#displayTargetCenter - (guidance.centerRelativeDeg ?? guidance.relativeDeg)) > .001)) {
      this.#frame = this.#view.requestAnimationFrame(this.#animate);
    } else {
      this.#frame = 0;
    }
  };

  readonly #handleResize = (): void => {
    this.#plainTape = null;
    if (this.#landing?.active) this.#renderLanding(true); else this.#render();
  };

  readonly #handleMotionPreference = (): void => {
    this.#landingBudget.reducedMotion = this.#motionPreference?.matches ?? false;
    if (this.#landing?.active) {
      this.#landingMotion.observe(this.#landing, this.#view.performance.now(), true);
      this.#renderLanding(true);
    }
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

  #observeMarkerSamples(snapshot: EditionSnapshot, observedAtMs: number): void {
    const target = this.#guidance(snapshot).target;
    const inputs = [...(snapshot.navigation?.items ?? [])].map((item) => ({ id: item.id, relativeDeg: item.relativeDeg }));
    inputs.push(...this.#extraTargets);
    if (target && !inputs.some((item) => item.id === target.id)) inputs.push({ id: target.id, relativeDeg: target.relativeDeg });
    const active = new Set(inputs.map((item) => item.id));
    for (const id of this.#markerDisplay.keys()) if (!active.has(id)) this.#markerDisplay.delete(id);
    for (const input of inputs) {
      let motion = this.#markerDisplay.get(input.id);
      if (!motion) {
        motion = new SampledAngleMotion();
        this.#markerDisplay.set(input.id, motion);
      }
      motion.observe(input.relativeDeg, observedAtMs);
    }
  }

  #render(): void {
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
    const guidance = this.#guidance(snapshot);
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
    this.#canvas.parentElement?.style.setProperty("--heading-countdown-size", `${layout.countdownFontPx}px`);
    const target = guidance.target;
    const airfieldModule = headingTargetAirfieldModule(snapshot, target);
    const pixelsPerDegree = 8 * layout.visualScale * headingTapeScale(target?.distanceKm ?? 20);
    const centerX = width / 2;
    drawTicks(context, this.#displayHeading, centerX, width, pixelsPerDegree, layout);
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
    const renderAtMs = this.#view.performance.now();
    const occupiedLabels: [number, number][] = [];
    for (const marker of markers) {
      const rawX = centerX + (this.#markerDisplay.get(marker.id)?.step(renderAtMs) ?? marker.relativeDeg) * pixelsPerDegree;
      const hasModuleIcon = this.#drawAirfieldModule && marker.kind === "airfield"
        && headingTargetSymbol(marker.kind, marker.airfieldModule) !== "aircraft";
      const edge = (hasModuleIcon ? 15 : 12) * layout.markerScale;
      const inView = rawX >= edge && rawX <= width - edge;
      if (!inView && !marker.isTarget && marker.kind !== "airfield") continue;
      drawMarker(context, marker, clamp(rawX, edge, width - edge), layout, !inView, width, occupiedLabels, this.#drawAirfieldModule);
    }
    drawGuidance(context, guidance, this.#displayGuidance, width, layout, this.#displayTargetCenter, airfieldModule, this.#drawAirfieldModule);
    if (plain) this.#plainTape = { heading: this.#displayHeading, width, height };
  }
}

function drawTicks(
  context: CanvasRenderingContext2D,
  heading: number,
  centerX: number,
  width: number,
  pixelsPerDegree: number,
  layout: PictureInPictureHeadingLayout,
): void {
  const visibleDegrees = width / pixelsPerDegree;
  const start = Math.floor(heading - visibleDegrees / 2) - 2;
  const end = Math.ceil(heading + visibleDegrees / 2) + 2;
  context.strokeStyle = "rgba(214,233,246,.58)";
  context.fillStyle = "rgba(214,233,246,.78)";
  context.textAlign = "center";
  context.textBaseline = "alphabetic";
  context.font = `${layout.degreeFontPx}px "Microsoft YaHei"`;
  for (let degree = Math.ceil(start / 5) * 5; degree <= end; degree += 5) {
    const displayed = ((degree % 360) + 360) % 360;
    const x = centerX + (degree - heading) * pixelsPerDegree;
    const major = displayed % 10 === 0;
    const tickHeight = (major ? 15 : 9) * layout.visualScale;
    context.lineWidth = major ? Math.max(1, 1.5 * layout.visualScale) : 1;
    context.beginPath();
    context.moveTo(x, layout.tickTop);
    context.lineTo(x, layout.tickTop + tickHeight);
    context.stroke();
    if (major && Math.abs(x - centerX) > 30 * layout.visualScale) {
      context.fillText(displayed.toString().padStart(3, "0"), x, layout.degreeTextY);
    }
  }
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
): void {
  const scale = layout.markerScale;
  const y = layout.markerY;
  const size = (marker.isTarget ? 7 : 5) * scale;
  const color = marker.kind === "airfield"
    ? marker.friendly ? "#70a7ff" : marker.hostile ? "#ff5a64" : "#d1a267"
    : marker.kind === "zone" || marker.kind === "poi" ? "#ff5a64" : "#e8bf58";
  context.save();
  context.globalAlpha = marker.isTarget ? 1 : .72;
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineWidth = marker.isTarget ? 2 * scale : Math.max(1, scale);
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
      context.strokeStyle = "#ffd34e"; context.lineWidth = 2.4 * scale;
      context.arc(x, y, size + 3 * scale, 0, Math.PI * 2); context.stroke();
      context.beginPath(); context.strokeStyle = color; context.fillStyle = color;
    }
    context.save(); context.translate(x, y); drawBombingZoneSymbol(context, size); context.restore();
  } else if (headingTargetSymbol(marker.kind) === "aircraft") {
    drawAircraftSymbol(context, x, y, size);
  } else {
    context.moveTo(x, y - size); context.lineTo(x + size, y); context.lineTo(x, y + size); context.lineTo(x - size, y); context.closePath(); context.fill();
  }
  context.font = `700 ${Math.max(8, 7 * scale)}px "Microsoft YaHei"`;
  context.textAlign = "center";
  const label = `${marker.markerLabel} ${marker.distanceKm.toFixed(1)}`;
  const labelWidth = Math.min(context.measureText(label).width, width - 8);
  const halfLabel = labelWidth / 2 + 3;
  const labelX = clamp(x, halfLabel, width - halfLabel);
  const left = labelX - halfLabel, right = labelX + halfLabel;
  // Markers arrive in target-first order. Keep all symbols, but reserve label
  // space for the selected target before nearby or edge-clamped alternatives.
  if (!occupiedLabels.some(([low, high]) => left < high && right > low)) {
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

function drawCenterLine(context: CanvasRenderingContext2D, centerX: number, layout: PictureInPictureHeadingLayout): void {
  context.save();
  context.setLineDash([3 * layout.visualScale, 2 * layout.visualScale]);
  context.strokeStyle = "#6de0a3";
  context.lineWidth = 2 * layout.visualScale;
  context.beginPath(); context.moveTo(centerX, 0); context.lineTo(centerX, layout.guidanceTop); context.stroke();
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
  const halfHeight = 4 * layout.visualScale;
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
    const bandHalfHeight = halfHeight * (layer.area ? 1.5 : 1);
    context.strokeStyle = layer.area ? "#8ec4e1" : guidance.impactColor ?? "#6de0a3";
    context.lineWidth = (layer.area ? 1 : 2) * layout.visualScale;
    context.fillStyle = layer.area || guidance.impactColor === "#8ec4e1" ? "rgba(142,196,225,.16)" : "rgba(109,224,163,.22)";
    context.fillRect(left, layout.guidanceTrackY - bandHalfHeight, right - left, bandHalfHeight * 2);
    context.beginPath();
    context.moveTo(left, layout.guidanceTrackY - bandHalfHeight);
    context.lineTo(left, layout.guidanceTrackY + bandHalfHeight);
    context.lineTo(right, layout.guidanceTrackY + bandHalfHeight);
    context.lineTo(right, layout.guidanceTrackY - bandHalfHeight);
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
