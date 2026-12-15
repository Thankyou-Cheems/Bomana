import type { RunwayEndpoints } from "./contracts";
import type { EditionSnapshot, NavigationItem } from "./runtime-types";
import type { GroundTrackEstimate } from "./ground-track";
import type { AircraftLandingProfile } from "./aircraft-parameters";
import { landingFlapReference, type LandingFlapReference } from "./landing-configuration";

export interface LandingSettings {
  readonly enabled: boolean;
  readonly automatic?: boolean;
  readonly runwayId: string | null;
  readonly reverse: boolean;
  readonly glideAngleDeg: number;
  readonly targetIasKmh: number | null;
  readonly runwayElevationM: number | null;
}
export const DEFAULT_LANDING_SETTINGS: LandingSettings = Object.freeze({
  enabled: false, automatic: true, runwayId: null, reverse: false, glideAngleDeg: 3,
  targetIasKmh: null, runwayElevationM: null,
});

/** Cockpit pitch indicators can reverse sign. Resolve against TAS/Vy/AoA
 * when available; without that evidence use the flight-path pitch only. */
export function landingAttitude(tasKmh: number | null, vy: number | null, aoa: number | null, cockpitPitch: number | null, roll: number | null): NonNullable<LandingSnapshot["attitude"]> {
  const tasMps = tasKmh !== null && tasKmh >= 36 ? tasKmh / 3.6 : null;
  const bank = roll !== null && Math.abs(roll) <= 180 ? roll : null;
  const path = tasMps !== null && vy !== null && Math.abs(vy) <= tasMps ? Math.asin(vy / tasMps) * 180 / Math.PI : null;
  const expected = path !== null ? path + (aoa ?? 0) * Math.cos((bank ?? 0) * Math.PI / 180) : null;
  const pitchDeg = cockpitPitch !== null && Math.abs(cockpitPitch) <= 90 && expected !== null && aoa !== null
    ? Math.abs(cockpitPitch - expected) <= Math.abs(-cockpitPitch - expected) ? cockpitPitch : -cockpitPitch : expected;
  return { tasMps, pitchDeg, rollDeg: bank };
}
export interface LandingGeometry {
  /** Optional display reference from a static definition, not collision width. */
  readonly referenceWidthM?: number;
  readonly courseDeg: number;
  readonly lengthM: number;
  /** Positive before the selected threshold, negative after it. */
  readonly thresholdDistanceM: number;
  /** Positive on the right of the inbound runway course. */
  readonly crossTrackM: number;
  readonly trackErrorDeg: number | null;
  readonly groundSpeedMps?: number;
  readonly airportDistanceM: number;
  readonly airportBearingDeg: number | null;
  readonly airportTrackErrorDeg: number | null;
  readonly stage: "return" | "intercept" | "final" | "runway" | "past-runway";
  readonly heightM: number | null;
  readonly glideDeviationM: number | null;
  readonly referenceDescentMps: number | null;
  /** Product ground-track interception reference; never a commanded aircraft heading. */
  readonly guidanceCourseDeg?: number | null;
  readonly guidanceErrorDeg?: number | null;
  readonly thresholdTimeS?: number | null;
  readonly predictedThresholdCrossM?: number | null;
}
export interface LandingSnapshot {
  /** Undefined: ordinary landing reference. Null: terrain route unavailable. */
  readonly terrainCorridor?: import("./landing-terrain-types").LandingTerrainCorridor | null;
  /** False cancels an old terrain display handoff without hiding ordinary final. */
  readonly terrainHandoffAllowed?: boolean;
  /** Conservative display inference; never a native wheel-contact flag. */
  readonly surfacePhase?: "rollout" | "taxi" | null;
  readonly runwayKey?: string;
  readonly attitude?: { readonly pitchDeg: number | null; readonly rollDeg: number | null; readonly tasMps: number | null };
  readonly nearbyRunways?: readonly { readonly key: string; readonly id: string; readonly label: string; readonly friendly: boolean; readonly geometry: LandingGeometry }[];
  readonly settings: LandingSettings;
  readonly runways: readonly { readonly id: string; readonly label: string; readonly distanceKm: number; readonly courseDeg?: number; readonly lengthM?: number; readonly grid?: string }[];
  readonly runwayLabel: string;
  readonly status: "disabled" | "unavailable" | "guidance";
  readonly reason: string;
  readonly elevationM: number | null;
  readonly elevationSource: "manual" | "terrain" | "runway" | null;
  readonly iasKmh: number | null;
  readonly verticalSpeedMps: number | null;
  readonly gearPercent: number | null;
  readonly airbrakePercent: number | null;
  readonly flapsPercent: number | null;
  readonly geometry: LandingGeometry | null;
  readonly aircraft?: AircraftLandingProfile | null;
  readonly gearRisk?: "unknown" | "reference" | "near-limit" | "over-limit" | "extension-too-fast";
  readonly flapReference?: LandingFlapReference;
}
export interface LandingInput {
  readonly attitude?: LandingSnapshot["attitude"];
  readonly context: string;
  readonly sampledAtMs?: number;
  readonly fresh: boolean;
  readonly navigation: EditionSnapshot["navigation"];
  readonly track: GroundTrackEstimate | null;
  readonly altitudeM: number | null;
  readonly iasKmh: number | null;
  readonly verticalSpeedMps: number | null;
  readonly gearPercent: number | null;
  readonly airbrakePercent: number | null;
  readonly flapsPercent: number | null;
  readonly aircraft?: AircraftLandingProfile | null;
}

export function validateLandingSettings(value: LandingSettings): void {
  if (typeof value.enabled !== "boolean" || typeof value.reverse !== "boolean"
    || value.automatic !== undefined && typeof value.automatic !== "boolean"
    || !(value.runwayId === null || typeof value.runwayId === "string")
    || !Number.isFinite(value.glideAngleDeg) || value.glideAngleDeg < 1 || value.glideAngleDeg > 8
    || !(value.targetIasKmh === null || Number.isFinite(value.targetIasKmh) && value.targetIasKmh >= 60 && value.targetIasKmh <= 600)
    || !(value.runwayElevationM === null || Number.isFinite(value.runwayElevationM) && value.runwayElevationM >= -1000 && value.runwayElevationM <= 10000)) {
    throw new Error("降落参数无效：参考角 1–8°，IAS 60–600 km/h，高程 −1000–10000 m");
  }
}

export function landingRunways(navigation: EditionSnapshot["navigation"], all = false): readonly NavigationItem[] {
  const scale = navigation?.mapScaleM;
  if (!scale || !scale.every(v => Number.isFinite(v) && v > 0)) return [];
  return navigation.items.filter(item => {
    if (item.kind !== "airfield" || !all && (!item.friendly || item.hostile) || !item.runwayStart || !item.runwayEnd) return false;
    if (![...item.runwayStart, ...item.runwayEnd].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) return false;
    const length = Math.hypot((item.runwayEnd[0] - item.runwayStart[0]) * scale[0], (item.runwayEnd[1] - item.runwayStart[1]) * scale[1]);
    return length >= 150;
  }).sort((a, b) => a.distanceKm - b.distanceKm || a.id.localeCompare(b.id));
}

export function landingGeometry(input: {
  readonly player: { readonly x: number; readonly y: number };
  readonly scale: readonly [number, number];
  readonly start: readonly [number, number];
  readonly end: readonly [number, number];
  readonly altitudeM: number | null;
  readonly elevationM: number | null;
  readonly glideAngleDeg: number;
  readonly velocity: readonly [number, number] | null; // map x / map y, m/s
}): LandingGeometry {
  const dx = (input.end[0] - input.start[0]) * input.scale[0];
  const dy = (input.end[1] - input.start[1]) * input.scale[1];
  const lengthM = Math.hypot(dx, dy), ux = dx / lengthM, uy = dy / lengthM;
  const px = (input.player.x - input.start[0]) * input.scale[0];
  const py = (input.player.y - input.start[1]) * input.scale[1];
  const along = px * ux + py * uy, crossTrackM = -px * uy + py * ux;
  const courseDeg = (Math.atan2(ux, -uy) * 180 / Math.PI + 360) % 360;
  const velocity = input.velocity;
  const groundSpeedMps = velocity ? Math.hypot(...velocity) : 0;
  const trackErrorDeg = velocity && Number.isFinite(groundSpeedMps) && groundSpeedMps >= 10
    ? ((Math.atan2(velocity[0], -velocity[1]) * 180 / Math.PI - courseDeg + 540) % 360) - 180 : null;
  const toAirportX = dx * .5 - px, toAirportY = dy * .5 - py;
  const airportDistanceM = Math.hypot(toAirportX, toAirportY);
  const airportBearingDeg = airportDistanceM >= 1 ? (Math.atan2(toAirportX, -toAirportY) * 180 / Math.PI + 360) % 360 : null;
  const airportTrackErrorDeg = trackErrorDeg !== null && airportBearingDeg !== null
    ? ((courseDeg + trackErrorDeg - airportBearingDeg + 540) % 360) - 180 : null;
  const nearApproach = along >= -15_000 && along <= lengthM + 1000
    && Math.abs(crossTrackM) <= Math.max(750, -along * .5);
  const aligned = nearApproach && along < -30 && Math.abs(crossTrackM) <= Math.max(80, -along * .1)
    && trackErrorDeg !== null && Math.abs(trackErrorDeg) <= 30;
  const stage = !nearApproach ? "return" : along >= lengthM ? "past-runway" : along >= 0 ? "runway" : aligned ? "final" : "intercept";
  const heightM = input.altitudeM !== null && input.elevationM !== null ? input.altitudeM - input.elevationM : null;
  const slope = Math.tan(input.glideAngleDeg * Math.PI / 180);
  // 15 m threshold crossing height is an editable-angle planning reference,
  // not an observed touchdown point or a game's native ILS signal.
  const glideDeviationM = aligned && heightM !== null ? heightM - (15 - along * slope) : null;
  const referenceDescentMps = aligned && heightM !== null && velocity
    ? -(velocity[0] * ux + velocity[1] * uy) * slope : null;
  let guidanceCourseDeg: number | null = null, guidanceErrorDeg: number | null = null;
  let thresholdTimeS: number | null = null, predictedThresholdCrossM: number | null = null;
  if (velocity && trackErrorDeg !== null) {
    // A bounded 12-second lookahead avoids steering solely from position: an
    // aircraft on the centerline can already be drifting out of the approach.
    const lookaheadM = Math.max(300, Math.min(3000, Math.hypot(...velocity) * 12));
    const interceptDeg = Math.max(-35, Math.min(35, Math.atan2(crossTrackM, lookaheadM) * 180 / Math.PI));
    guidanceCourseDeg = stage === "return" ? airportBearingDeg : (courseDeg - interceptDeg + 360) % 360;
    if (guidanceCourseDeg !== null) guidanceErrorDeg = ((courseDeg + trackErrorDeg - guidanceCourseDeg + 540) % 360) - 180;
    const closingMps = velocity[0] * ux + velocity[1] * uy;
    if (along < 0 && closingMps >= 10 && -along / closingMps <= 120) {
      thresholdTimeS = -along / closingMps;
      predictedThresholdCrossM = crossTrackM + (-velocity[0] * uy + velocity[1] * ux) * thresholdTimeS;
    }
  }
  return { courseDeg, lengthM, thresholdDistanceM: -along, crossTrackM, trackErrorDeg,
    ...(trackErrorDeg !== null ? { groundSpeedMps } : {}),
    airportDistanceM, airportBearingDeg, airportTrackErrorDeg, stage,
    heightM, glideDeviationM, referenceDescentMps, guidanceCourseDeg, guidanceErrorDeg,
    thresholdTimeS, predictedThresholdCrossM };
}

/** Continuously compare airport-bound returns, with dwell and final-approach hysteresis. */
export class LandingAssist {
  #settings = DEFAULT_LANDING_SETTINGS;
  #context = "";
  #runwayKey = "";
  #gearRisk: NonNullable<LandingSnapshot["gearRisk"]> = "unknown";
  #flapRisk = "unknown";
  #candidateKey = "";
  #candidateSince = 0;
  #exitSince = 0;
  #missingSince = 0;
  #lastAutoAt = 0;
  #cooldownUntil = 0;
  #groundSince: number | null = null;
  #departure = false;
  #departureOrigin: { x: number; y: number; altitude: number | null } | null = null;
  #groundObservation: { at: number; x: number; y: number; speed: number; nearGround: boolean } | null = null;
  #surfacePhase: LandingSnapshot["surfacePhase"] = null;
  #surfaceSince: number | null = null;
  #surfaceAt = 0;
  #surfaceHeightM: number | null = null;
  settings(): LandingSettings { return this.#settings; }
  configure(settings: LandingSettings, navigation: EditionSnapshot["navigation"]): void {
    validateLandingSettings(settings);
    if (settings.enabled && this.#departure) throw new Error("起飞阶段暂不显示进近，离场后可重新开启");
    const runways = landingRunways(navigation);
    const runway = settings.runwayId ? runways.find(item => item.id === settings.runwayId) : runways[0];
    if (settings.enabled && !runway) throw new Error("暂无带有效端点的友方跑道");
    const key = runway ? JSON.stringify([runway.runwayStart, runway.runwayEnd]) : "";
    const changed = !runway || !sameRunway(this.#runwayKey, runway, navigation?.mapScaleM);
    let reverse = settings.reverse;
    if (changed && runway && navigation?.player && navigation.mapScaleM) {
      const distance = (p: readonly [number, number]) => Math.hypot((p[0] - navigation.player!.x) * navigation.mapScaleM![0], (p[1] - navigation.player!.y) * navigation.mapScaleM![1]);
      reverse = distance(runway.runwayEnd!) < distance(runway.runwayStart!);
    }
    const directionChanged = changed || reverse !== this.#settings.reverse;
    if (directionChanged || !settings.enabled || settings.runwayElevationM !== this.#settings.runwayElevationM) this.#resetSurface();
    this.#settings = { ...settings, automatic: settings.automatic ?? false, runwayId: runway?.id ?? null, reverse,
      runwayElevationM: directionChanged ? null : settings.runwayElevationM };
    this.#runwayKey = changed ? key : this.#runwayKey;
    this.#candidateKey = ""; this.#exitSince = this.#missingSince = 0;
  }

  /**
   * Render a command response from the current landing observer without
   * advancing context, runway acquisition, dwell timers, or risk hysteresis.
   * A command can change #settings through configure(), so the view still
   * reflects that change immediately.
   */
  project(input: LandingInput, terrainElevation: (point: readonly [number, number], runway?: RunwayEndpoints) => number | null = () => null, source: (point: readonly [number, number], runway?: RunwayEndpoints) => "terrain" | "runway" = () => "terrain"): LandingSnapshot {
    return this.#buildView(input, terrainElevation, this.#settings, this.#runwayKey, this.#gearRisk, this.#flapRisk, source);
  }

  update(input: LandingInput, terrainElevation: (point: readonly [number, number], runway?: RunwayEndpoints) => number | null = () => null, source: (point: readonly [number, number], runway?: RunwayEndpoints) => "terrain" | "runway" = () => "terrain"): LandingSnapshot {
    if (this.#context && input.context !== this.#context) {
      this.#settings = { ...DEFAULT_LANDING_SETTINGS, automatic: this.#settings.automatic }; this.#runwayKey = "";
      this.#gearRisk = "unknown";
      this.#flapRisk = "unknown";
      this.#candidateKey = ""; this.#exitSince = this.#missingSince = this.#lastAutoAt = this.#cooldownUntil = 0;
      this.#groundSince = null; this.#departure = false; this.#groundObservation = null; this.#departureOrigin = null;
      this.#resetSurface();
    }
    this.#context = input.context;
    if (this.#settings.enabled && input.fresh) {
      const runway = this.#lockedRunway(landingRunways(input.navigation), input.navigation?.mapScaleM);
      if (runway && runway.id !== this.#settings.runwayId) this.#settings = { ...this.#settings, runwayId: runway.id };
      else if (!runway && this.#settings.runwayElevationM !== null) this.#settings = { ...this.#settings, runwayElevationM: null };
    }
    this.#updateSurface(input, terrainElevation);
    this.#updateGround(input, terrainElevation);
    if (!this.#departure) this.#updateAutomatic(input);
    const snapshot = this.#buildView(input, terrainElevation, this.#settings, this.#runwayKey, this.#gearRisk, this.#flapRisk, source);
    this.#gearRisk = snapshot.gearRisk ?? "unknown";
    this.#flapRisk = snapshot.flapReference?.risk ?? "unknown";
    return snapshot;
  }

  #buildView(
    input: LandingInput,
    terrainElevation: (point: readonly [number, number], runway?: RunwayEndpoints) => number | null,
    settings: LandingSettings,
    runwayKey: string,
    previousGearRisk: NonNullable<LandingSnapshot["gearRisk"]>,
    previousFlapRisk: string,
    source: (point: readonly [number, number], runway?: RunwayEndpoints) => "terrain" | "runway",
  ): LandingSnapshot {
    const limit = input.aircraft?.gearIasKmh;
    let gearRisk: NonNullable<LandingSnapshot["gearRisk"]> = "unknown";
    if (input.fresh && input.iasKmh !== null && input.gearPercent !== null && limit) {
      const ratio = input.iasKmh / limit;
      if (input.gearPercent <= 0) gearRisk = ratio >= 1 && input.aircraft?.gearControl !== false ? "extension-too-fast" : "reference";
      else if (ratio >= 1 || previousGearRisk === "over-limit" && ratio >= .98) gearRisk = "over-limit";
      else if (ratio >= .9 || previousGearRisk === "near-limit" && ratio >= .88) gearRisk = "near-limit";
      else gearRisk = "reference";
    }
    const runways = landingRunways(input.navigation);
    const flapReference = landingFlapReference(input.aircraft, input.fresh ? input.flapsPercent : null,
      input.fresh ? input.iasKmh : null, previousFlapRisk);
    const observed = runways.find(item => item.id === settings.runwayId);
    const locked = this.#lockedRunway(runways, input.navigation?.mapScaleM);
    const runway = locked ?? observed;
    const unavailable = !settings.enabled ? "disabled" : !input.fresh || !input.navigation?.player ? "telemetry"
      : !runway ? "runway-missing" : !locked ? "runway-changed" : "";
    const start = runway && (settings.reverse ? runway.runwayEnd! : runway.runwayStart!);
    const end = runway && (settings.reverse ? runway.runwayStart! : runway.runwayEnd!);
    const terrainM = !unavailable && start && settings.runwayElevationM === null ? terrainElevation(start, [start,end!]) : null;
    const elevationM = settings.runwayElevationM ?? terrainM;
    const geometry = !unavailable && start && end && input.navigation?.player && input.navigation.mapScaleM ? landingGeometry({
      player: input.navigation.player, scale: input.navigation.mapScaleM, start, end,
      altitudeM: input.altitudeM, elevationM, glideAngleDeg: settings.glideAngleDeg,
      velocity: input.track?.valid ? [input.track.velocityX, -input.track.velocityZ] : null,
    }) : null;
    const nearbyRunways = settings.enabled && input.fresh && input.navigation?.player && input.navigation.mapScaleM
      ? landingRunways(input.navigation, true).map(item => {
        const selected = item.id === settings.runwayId && !unavailable;
        const key = JSON.stringify([item.runwayStart, item.runwayEnd]);
        return { key, id: item.id, label: item.label, friendly: item.friendly && !item.hostile,
          geometry: selected && geometry ? geometry : landingGeometry({
            player: input.navigation!.player!, scale: input.navigation!.mapScaleM!, start: item.runwayStart!, end: item.runwayEnd!,
            altitudeM: input.altitudeM, elevationM: terrainElevation(item.runwayStart!, [item.runwayStart!,item.runwayEnd!]), glideAngleDeg: settings.glideAngleDeg, velocity: null,
          }) };
      }) : [];
    return { settings, runwayKey, attitude: input.fresh ? input.attitude : undefined, nearbyRunways, runways: runways.map(item => {
      const dx = (item.runwayEnd![0] - item.runwayStart![0]) * input.navigation!.mapScaleM![0];
      const dy = (item.runwayEnd![1] - item.runwayStart![1]) * input.navigation!.mapScaleM![1];
      return { id: item.id, label: item.label, distanceKm: item.distanceKm, grid: item.grid,
        courseDeg: (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360, lengthM: Math.hypot(dx, dy) };
    }),
      runwayLabel: runway?.label ?? "", status: !settings.enabled ? "disabled" : geometry ? "guidance" : "unavailable",
      reason: unavailable, surfacePhase: geometry?.heightM != null ? this.#surfacePhase : null, elevationM: geometry ? elevationM : null,
      elevationSource: geometry && elevationM !== null ? settings.runwayElevationM !== null ? "manual" : source(start!, [start!,end!]) : null,
      iasKmh: input.fresh ? input.iasKmh : null, verticalSpeedMps: input.fresh ? input.verticalSpeedMps : null,
      gearPercent: input.fresh ? input.gearPercent : null, airbrakePercent: input.fresh ? input.airbrakePercent : null,
      flapsPercent: input.fresh ? input.flapsPercent : null, geometry, aircraft: input.aircraft ?? null, gearRisk, flapReference };
  }

  #resetSurface(): void {
    this.#surfacePhase = null; this.#surfaceSince = null; this.#surfaceAt = 0; this.#surfaceHeightM = null;
  }

  // A descending/decelerating low pass is indistinguishable from touchdown in
  // official telemetry. Only a sustained, very slow near-surface observation
  // enters this reference. Higher-speed landing retains its airborne cues.
  #updateSurface(input: LandingInput, elevation: (p: readonly [number, number], runway?: RunwayEndpoints) => number | null): void {
    const at = input.sampledAtMs, n = input.navigation;
    const runway = this.#lockedRunway(landingRunways(n), n?.mapScaleM);
    if (!this.#settings.enabled || !input.fresh || at == null || !Number.isFinite(at)
      || !n?.player || !n.mapScaleM || !runway) { this.#resetSurface(); return; }
    if (at <= this.#surfaceAt) return;
    if (at - this.#surfaceAt > 1500) this.#resetSurface();
    this.#surfaceAt = at;
    const start = this.#settings.reverse ? runway.runwayEnd! : runway.runwayStart!;
    const end = this.#settings.reverse ? runway.runwayStart! : runway.runwayEnd!;
    const g = landingGeometry({ player: n.player, scale: n.mapScaleM, start, end,
      altitudeM: input.altitudeM, elevationM: this.#settings.runwayElevationM ?? elevation(start, [start,end]), glideAngleDeg: 3,
      velocity: input.track?.valid ? [input.track.velocityX, -input.track.velocityZ] : null });
    const height = g.heightM, speed = input.iasKmh, vy = input.verticalSpeedMps;
    if (height === null || speed === null || vy === null || input.gearPercent === null
      || ![height, speed, vy, input.gearPercent].every(Number.isFinite) || speed < 0 || input.gearPercent < 95) {
      this.#resetSurface(); return;
    }
    // Shared public geometry has no collision width. Stay in a narrow center
    // band; the Enhanced presentation also respects its supplied width reference.
    const entryWidthM = 20, exitWidthM = 25;
    const inside = g.thresholdDistanceM <= 0 && g.thresholdDistanceM >= -g.lengthM;
    if (this.#surfacePhase) {
      // A modest observation band prevents flicker. Renewed climb, missing
      // evidence or leaving the strip revokes it on this observation.
      if (!inside || Math.abs(g.crossTrackM) > exitWidthM || height < -5 || height > 7
        || this.#surfaceHeightM !== null && height - this.#surfaceHeightM > 2 || vy > 1 || vy < -1.5
        || speed > 80 && !input.track?.valid) {
        this.#surfacePhase = null; this.#surfaceSince = null; this.#surfaceHeightM = null; return;
      }
      this.#surfacePhase = this.#surfacePhase === "taxi" ? speed > 90 ? "rollout" : "taxi" : speed <= 70 ? "taxi" : "rollout";
      return;
    }
    const candidate = inside && Math.abs(g.crossTrackM) <= entryWidthM && speed <= 40 && Math.abs(height) <= 5
      && Math.abs(vy) <= 1 && (!input.track?.valid || input.track.groundSpeedMps <= 12);
    if (!candidate) { this.#surfaceSince = null; return; }
    this.#surfaceSince ??= at;
    if (at - this.#surfaceSince >= 1000) { this.#surfacePhase = "taxi"; this.#surfaceHeightM = height; }
  }

  // This is a presentation phase, not proof of wheel contact. It is observed
  // before the track gate: a repair/respawn jump invalidates the ground track.
  #updateGround(input: LandingInput, elevation: (p: readonly [number, number], runway?: RunwayEndpoints) => number | null): void {
    const at = input.sampledAtMs, n = input.navigation;
    if (!input.fresh || at == null || !n?.player || !n.mapScaleM) {
      this.#groundSince = null; this.#groundObservation = null; return;
    }
    const previous = this.#groundObservation;
    if (previous && at <= previous.at) return;
    if (previous && at - previous.at > 1500) this.#groundSince = null;
    const speed = input.iasKmh;
    const quiet = input.verticalSpeedMps !== null && Math.abs(input.verticalSpeedMps) <= 2;
    const possibleGround = quiet && speed !== null && speed <= 80 && input.gearPercent !== null && input.gearPercent >= 95;
    let onStrip = false, low = false, unknownHeight = false;
    for (const r of possibleGround ? landingRunways(n) : []) {
      const reference = sameRunway(this.#runwayKey, r, n.mapScaleM) ? this.#settings.runwayElevationM : null;
      const g = landingGeometry({ player: n.player, scale: n.mapScaleM, start: r.runwayStart!, end: r.runwayEnd!,
        altitudeM: input.altitudeM, elevationM: reference ?? elevation(r.runwayStart!, [r.runwayStart!,r.runwayEnd!]), glideAngleDeg: 3, velocity: null });
      const strip = g.thresholdDistanceM <= 100 && g.thresholdDistanceM >= -g.lengthM - 100 && Math.abs(g.crossTrackM) <= 120;
      onStrip ||= strip;
      low ||= strip && g.heightM !== null && Math.abs(g.heightM) <= 12;
      unknownHeight ||= strip && g.heightM === null;
    }
    const nearGround = onStrip && quiet && speed !== null && speed <= 80 && input.gearPercent !== null && input.gearPercent >= 95
      && (low || unknownHeight && speed <= 40);
    // Repair pads can sit above the terrain mesh. A stopped, gear-down plane
    // jumping between runway positions is evidence even without that elevation.
    const resetEligible = nearGround || onStrip && quiet && speed !== null && speed <= 40 && input.gearPercent !== null && input.gearPercent >= 95;
    const jump = previous && previous.nearGround && resetEligible && at - previous.at <= 1500
      && Math.hypot((n.player.x - previous.x) * n.mapScaleM[0], (n.player.y - previous.y) * n.mapScaleM[1])
        > Math.max(150, (previous.speed + (speed ?? 0)) / 3.6 * (at - previous.at) / 1000 * 2 + 50);
    this.#groundObservation = { at, x: n.player.x, y: n.player.y, speed: speed ?? 0, nearGround: resetEligible };
    if (nearGround) this.#groundSince ??= at;
    else this.#groundSince = null;
    if (jump || this.#groundSince !== null && at - this.#groundSince >= 1500) {
      this.#departure = true;
      this.#departureOrigin = { ...n.player, altitude: input.altitudeM };
      if (this.#settings.enabled) this.#leaveAutomatic(at);
      this.#candidateKey = "";
    } else if (this.#departure && this.#departureOrigin && (
      Math.hypot((n.player.x - this.#departureOrigin.x) * n.mapScaleM[0], (n.player.y - this.#departureOrigin.y) * n.mapScaleM[1]) > 3000
      || input.altitudeM !== null && this.#departureOrigin.altitude !== null && input.altitudeM - this.#departureOrigin.altitude > 150)) {
      this.#departure = false;
      this.#departureOrigin = null;
      this.#candidateKey = "";
    }
  }

  #updateAutomatic(input: LandingInput): void {
    const at = input.sampledAtMs, n = input.navigation, track = input.track;
    if (!this.#settings.automatic || !input.fresh || at == null || !Number.isFinite(at)
      || !n?.player || !n.mapScaleM || !track?.valid) {
      this.#candidateKey = ""; this.#exitSince = this.#missingSince = 0; return;
    }
    if (at <= this.#lastAutoAt) return;
    if (at - this.#lastAutoAt > 1500) { this.#candidateKey = ""; this.#exitSince = this.#missingSince = 0; }
    this.#lastAutoAt = at;
    const runways = landingRunways(n);
    const geometry = (r: NavigationItem, reverse: boolean) => landingGeometry({ player: n.player!, scale: n.mapScaleM!,
      start: reverse ? r.runwayEnd! : r.runwayStart!, end: reverse ? r.runwayStart! : r.runwayEnd!,
      altitudeM: null, elevationM: null, glideAngleDeg: this.#settings.glideAngleDeg,
      velocity: [track.velocityX, -track.velocityZ] });
    let current: LandingGeometry | null = null;
    if (this.#settings.enabled) {
      // Official list ordinals are not airport identities. Rebind only the
      // same unique, ordered endpoints; never follow an ordinal to a new field.
      const runway = this.#lockedRunway(runways, n.mapScaleM);
      if (!runway) {
        this.#candidateKey = "";
        this.#exitSince = 0;
        if (!this.#missingSince) this.#missingSince = at;
        if (at - this.#missingSince >= 8000) this.#leaveAutomatic(at);
        return;
      }
      this.#missingSince = 0;
      const g = current = geometry(runway, this.#settings.reverse);
      // A runway-relative course is irrelevant while returning from its side.
      const leaving = g.airportDistanceM > g.lengthM * .5 + 1000 && Math.abs(g.airportTrackErrorDeg ?? 0) > 75
        || (g.airportDistanceM < g.lengthM * .5 + 2000 && input.verticalSpeedMps !== null && input.verticalSpeedMps > 3
          && input.gearPercent !== null && input.gearPercent < 5);
      if (!leaving) this.#exitSince = 0;
      else if (!this.#exitSince) this.#exitSince = at;
      if (this.#exitSince && at - this.#exitSince >= 8000) {
        this.#leaveAutomatic(at);
        return;
      }
    }
    if (!this.#settings.enabled && at < this.#cooldownUntil) return;
    let best: { runway: NavigationItem; reverse: boolean; score: number } | null = null;
    for (const runway of runways) {
      const g = geometry(runway, false);
      const departing = g.airportDistanceM < g.lengthM * .5 + 2000 && input.verticalSpeedMps !== null && input.verticalSpeedMps > 3
        && input.gearPercent !== null && input.gearPercent < 5;
      const inbound = Math.hypot(track.velocityX, track.velocityZ) >= 20 && !departing
        && g.airportDistanceM >= g.lengthM * .5 + 600
        && g.airportTrackErrorDeg !== null && Math.abs(g.airportTrackErrorDeg) <= 25;
      if (!inbound) continue;
      // Airport choice follows the actual return track; runway direction is a separate nearest-end choice.
      const reverse = Math.hypot(g.thresholdDistanceM + g.lengthM, g.crossTrackM) < Math.hypot(g.thresholdDistanceM, g.crossTrackM);
      const score = g.airportDistanceM * (1 + Math.abs(g.airportTrackErrorDeg!) / 25);
      if (!best || score < best.score) best = { runway, reverse, score };
    }
    if (current && best) {
      const error = Math.abs(current.airportTrackErrorDeg ?? 180);
      const score = current.airportDistanceM * (1 + error / 25);
      // Preserve a committed short final/rollout; a genuine turn away releases
      // this protection. Else require a 25% better candidate for three seconds.
      const committed = (current.stage === "final" && current.thresholdDistanceM < 3000 || current.stage === "runway")
        && Math.abs(current.trackErrorDeg ?? 180) <= 30;
      if (sameRunway(this.#runwayKey, best.runway, n.mapScaleM)
        || committed || error <= 25 && best.score >= score * .75) best = null;
    }
    // Small position changes can swap the nearer end without changing the airport-bound return.
    const key = best ? sameRunway(this.#candidateKey, best.runway, n.mapScaleM) ? this.#candidateKey
      : JSON.stringify([best.runway.runwayStart, best.runway.runwayEnd]) : "";
    if (!key || key !== this.#candidateKey) { this.#candidateKey = key; this.#candidateSince = at; return; }
    if (best && at - this.#candidateSince >= 3000) {
      this.#resetSurface();
      this.#settings = { ...this.#settings, enabled: true, runwayId: best.runway.id, reverse: best.reverse, runwayElevationM: null };
      this.#runwayKey = JSON.stringify([best.runway.runwayStart, best.runway.runwayEnd]);
      this.#candidateKey = ""; this.#exitSince = 0;
    }
  }

  #leaveAutomatic(at: number): void {
    this.#resetSurface();
    this.#settings = { ...this.#settings, enabled: false, runwayId: null, runwayElevationM: null };
    this.#runwayKey = ""; this.#candidateKey = "";
    this.#exitSince = this.#missingSince = 0; this.#cooldownUntil = at + 15_000;
  }

  #lockedRunway(runways: readonly NavigationItem[], scale: readonly [number, number] | null | undefined): NavigationItem | undefined {
    const matches = runways.filter(r => sameRunway(this.#runwayKey, r, scale));
    if (matches.length !== 1) return undefined;
    const [runwayStart, runwayEnd] = JSON.parse(this.#runwayKey);
    return { ...matches[0]!, runwayStart, runwayEnd };
  }
}

/** Fixed anchor tolerance; never accumulate drift into tracking a moving deck. */
function sameRunway(key: string, runway: NavigationItem, scale: readonly [number, number] | null | undefined): boolean {
  if (!key || !scale) return false;
  const ends: [number, number][] = JSON.parse(key);
  return [runway.runwayStart!, runway.runwayEnd!].every((p, i) =>
    Math.hypot((p[0] - ends[i]![0]) * scale[0], (p[1] - ends[i]![1]) * scale[1]) <= 2);
}
