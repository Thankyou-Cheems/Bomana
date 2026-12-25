import type { EditionPolicy } from "./edition-policy";
import type { RunwayEndpoints } from "./contracts";
import type { Official8111Frame } from "./telemetry-source";
import { normalizeOfficialMapInfo } from "./map-info";
import { GroundTrackEstimator, type GroundTrackEstimate } from "./ground-track";
import { FuelManager, fuelEngines, fuelNumber } from "./fuel-management";
import type { AircraftParameters } from "./aircraft-parameters";
import { LandingAssist, landingAttitude } from "./landing-assist";
import { landingFlapReference } from "./landing-configuration";
import { speedWarningLevel } from "./speed-warning";
import { RESET_UNDO_WINDOW_MS, SORTIE_RESUME_WINDOW_MS, sortieMapSignature, type SortieRecoveryStore, type SortieResetReason,
  type SortieResetUndoRecord, type SortieRestorePoint } from "./sortie-recovery";
import type { RuntimePhase, NavigationSelectionMode, RuntimeSettings, RuntimeSettingsStore,
  TimerCheckpoint, TimerCheckpointStore, NavigationItem, EditionSnapshot, EditionCommand,
  ParsedTelemetry, ParsedMap, PlayerFlightEvidence, StrikeTargetMode, StrikeAirfieldModule } from "./runtime-types";
export type * from "./runtime-types";

export interface PublicRuntimeOptions {
    edition: EditionPolicy;
    settingsStore?: RuntimeSettingsStore;
    timerCheckpointStore?: TimerCheckpointStore | null;
    sortieRecoveryStore?: SortieRecoveryStore | null;
    /** Only an explicit browser reload may continue a recently observed life. */
    resumeTimerOnReload?: boolean;
    now?: () => number;
    aircraftParameters?: AircraftParameters | null;
  }

const DEFAULT_CHECKLIST = [
  "按 I 启动发动机",
  "检查襟翼 / 起落架",
  "开启增稳系统",
  "关闭武器选择模式",
  "Y66 设定打击目标",
  "Y67 开启 CCRP",
  "Y65 关闭座舱盖",
] as const;

const NO_DATA_GRACE_MS = 12_000;
const LIFECYCLE_CONFIRMATION_MS = 1_000;
const PLAYER_EVIDENCE_MAX_AGE_MS = 1_500;
const GROUND_CONTINUITY_MAX_MS = 60_000;
const GROUND_ABSENCE_CONFIRMATION_MS = 3_000;
interface GroundAbsenceEvidence {
  readonly sinceMs: number;
  readonly sourceTimes: readonly number[];
}
const BOUNDARY_CONTINUITY_MAX_MS = 60_000;
interface BoundaryContinuityEvidence {
  readonly aircraft: string;
  readonly mapSignature: string;
  readonly sampledAtMs: number;
  missingSinceMs: number | null;
}
const LOW_ENERGY_APPROACH_MAX_IAS_KMH = 180;
const LOW_ENERGY_APPROACH_MAX_VERTICAL_SPEED_MPS = 8;
const LOW_ENERGY_APPROACH_MIN_GEAR_PERCENT = 50;

export class MemoryRuntimeSettingsStore implements RuntimeSettingsStore {
  value: Partial<RuntimeSettings> | null;
  constructor(value: Partial<RuntimeSettings> | null = null) { this.value = value; }
  load(): Partial<RuntimeSettings> | null { return this.value; }
  save(settings: RuntimeSettings): void { this.value = structuredClone(settings); }
}

export class BrowserRuntimeSettingsStore implements RuntimeSettingsStore {
  readonly #key: string;
  readonly #storage: Storage;
  constructor(channel: string, storage: Storage = localStorage) {
    this.#key = `bomana:browser-runtime:v1:${channel}`;
    this.#storage = storage;
  }
  load(): Partial<RuntimeSettings> | null {
    try {
      const value = this.#storage.getItem(this.#key);
      return value ? JSON.parse(value) as Partial<RuntimeSettings> : null;
    } catch {
      return null;
    }
  }
  save(settings: RuntimeSettings): void { this.#storage.setItem(this.#key, JSON.stringify(settings)); }
}

export class MemoryTimerCheckpointStore implements TimerCheckpointStore {
  value: unknown = null;
  load(): unknown { return structuredClone(this.value); }
  save(checkpoint: TimerCheckpoint): void { this.value = structuredClone(checkpoint); }
  clear(): void { this.value = null; }
}

export class BrowserTimerCheckpointStore implements TimerCheckpointStore {
  readonly #key: string;
  readonly #storage: Storage;
  constructor(channel: string, storage: Storage = localStorage) {
    this.#key = `bomana:timer-checkpoint:v1:${channel}`;
    this.#storage = storage;
  }
  load(): unknown {
    try {
      const value = this.#storage.getItem(this.#key);
      return value ? JSON.parse(value) : null;
    } catch {
      return null;
    }
  }
  save(checkpoint: TimerCheckpoint): void {
    try { this.#storage.setItem(this.#key, JSON.stringify(checkpoint)); } catch { /* Timer remains usable in memory. */ }
  }
  clear(): void {
    try { this.#storage.removeItem(this.#key); } catch { /* Private storage may be unavailable. */ }
  }
}

export class PublicRuntime {
  protected readonly _edition: EditionPolicy;
  protected readonly _settingsStore: RuntimeSettingsStore;
  protected readonly _timerCheckpointStore: TimerCheckpointStore | null;
  protected readonly _sortieRecoveryStore: SortieRecoveryStore | null;
  protected readonly _now: () => number;
  protected readonly _aircraftParameters: AircraftParameters | null;
  protected readonly _fuel: FuelManager;
  protected readonly _landing = new LandingAssist();
  protected _landingAircraft = "";
  protected _settings: RuntimeSettings;
  protected _phase: RuntimePhase = "idle";
  protected _candidateSinceMs: number | null = null;
  protected _lifeStartedAtMs: number | null = null;
  protected _lifeIndex = 0;
  protected _lifeAircraft = "";
  protected _revision = 0;
  protected _checklistChecked: boolean[];
  protected _lastFrame: Official8111Frame | null = null;
  private _missingMapSince = 0;
  private _missingMapLast = -Infinity;
  private readonly _friendlyLosses = new Map<string, number>();
  private _zoneObservationAt = -Infinity;
  private readonly _zoneHistory = new Map<string, { zone: ParsedMap["objects"][number]; missingSince?: number }>();
  protected readonly _lastDynamicObservationAtMs = {
    indicators: Number.NEGATIVE_INFINITY, state: Number.NEGATIVE_INFINITY, mapObjects: Number.NEGATIVE_INFINITY,
  };
  protected _lastPlayerPoint: { readonly x: number; readonly y: number } | null = null;
  protected _lastPlayerFlightEvidence: PlayerFlightEvidence | null = null;
  protected _groundContinuitySinceMs: number | null = null;
  protected _groundExitSinceMs: number | null = null;
  protected _groundExitObservedAtMs: number | null = null;
  protected _groundAbsenceEvidence: GroundAbsenceEvidence | null = null;
  protected _boundaryContinuity: BoundaryContinuityEvidence | null = null;
  protected _automaticNavigationTargetId: string | null = null;
  protected _navigationSelectionMode: NavigationSelectionMode = "auto";
  protected _lastTimerCheckpointAtMs = 0;
  protected _lastSortieRecoveryAtMs = 0;
  protected _noDataSinceMs: number | null = null;
  protected _lifecycleEvidenceMissingSinceMs: number | null = null;
  protected _resetSuppressedUntilEvidence = false;
  protected _resetUndo: SortieResetUndoRecord | null = null;
  protected _pendingSortieResume: SortieRestorePoint | null = null;
  protected _pendingTimerResume: TimerCheckpoint | null = null;
  protected _timerEvidenceAtMs: number | null = null;
  protected _timerEvidenceAircraft = "";
  protected _timerEvidenceMapSignature = "";
  protected _currentMapSignature = "";
  protected _lifeMapBindingPending: { readonly observedSpawnAtMs: number; readonly mapInfoAtMs: number; readonly lifeIndex: number } | null = null;
  protected _lastMapInfoObservationAtMs = Number.NEGATIVE_INFINITY;
  protected readonly _groundTrack = new GroundTrackEstimator();
  protected _groundTrackEstimate: GroundTrackEstimate | null = null;
  protected _lastSnapshot: EditionSnapshot;

  constructor(options: PublicRuntimeOptions) {
    this._edition = options.edition;
    this._settingsStore = options.settingsStore ?? new MemoryRuntimeSettingsStore();
    this._timerCheckpointStore = options.timerCheckpointStore ?? null;
    this._sortieRecoveryStore = options.sortieRecoveryStore ?? null;
    this._now = options.now ?? Date.now;
    this._aircraftParameters = options.aircraftParameters ?? null;
    this._fuel = new FuelManager(this._aircraftParameters);
    this._settings = { ...normalizeSettings(this._settingsStore.load()), selectedNavigationId: null };
    this._checklistChecked = this._settings.checklistItems.map(() => false);
    const nowMs = this._now();
    const recovery = this._sortieRecoveryStore?.load(nowMs, this._settings.cycleMinutes * 60) ?? null;
    this._resetUndo = recovery?.resetUndo ?? null;
    this._pendingSortieResume = this._resetUndo ? null : recovery?.resume ?? null;
    const storedTimer = this._timerCheckpointStore?.load();
    const restoredTimer = normalizeTimerCheckpoint(
      storedTimer,
      this._settings.cycleMinutes * 60,
      nowMs,
    );
    if (storedTimer !== null && storedTimer !== undefined && !restoredTimer) {
      this._timerCheckpointStore?.clear();
    }
    if (options.resumeTimerOnReload && restoredTimer?.mapSignature && restoredTimer.aircraft
      && nowMs - restoredTimer.savedAtMs <= NO_DATA_GRACE_MS && !this._resetUndo) {
      this._pendingTimerResume = restoredTimer;
    } else {
      this._pendingSortieResume = null;
      this._timerCheckpointStore?.clear();
      if (!this._resetUndo) this._sortieRecoveryStore?.clear();
    }
    if (this._resetUndo) {
      this._phase = "wait-next";
      this._lifeStartedAtMs = null;
    }
    this._lastSnapshot = emptySnapshot(this._edition, this._settings);
    if (this._resetUndo) {
      this._lastSnapshot = Object.freeze({
        ...this._lastSnapshot,
        sampledAtMs: nowMs,
        phase: "wait-next",
        timer: this._buildTimer(nowMs),
        sortieContinuity: this._buildSortieContinuity(nowMs),
      });
    }
  }

  snapshot(): EditionSnapshot {
    this._expireResetUndo(this._now());
    return this._lastSnapshot;
  }

  timerPresentation(): import("./runtime-types").TimerPresentationState {
    const active = this._lifeStartedAtMs !== null && (this._phase === "alive" || this._phase === "loss-pending");
    return { active, elapsed_sec: active ? Math.max(0, (this._now() - this._lifeStartedAtMs!) / 1000) : 0,
      cycle_seconds: this._settings.cycleMinutes * 60, life_index: this._lifeIndex };
  }

  timerPresentationKey(): string {
    const timer = this.timerPresentation();
    return `${timer.active}:${timer.active ? this._lifeStartedAtMs : ""}:${timer.life_index}:${timer.cycle_seconds}`;
  }

  /** An unfinished/held spawn is not evidence that another reader's life ended. */
  timerInactiveObserved(): boolean {
    this._expireResetUndo(this._now());
    if (this.timerPresentation().active || this._phase === "arming") return false;
    if (this._phase === "wait-next" || this._phase === "hangar") return true;
    const frame = this._lastFrame;
    return !!frame && frame.bridgeReachable
      && Math.abs(this._now() - (frame.receivedAtMs ?? frame.sampledAtMs)) <= PLAYER_EVIDENCE_MAX_AGE_MS
      && (["indicators", "state", "mapObjects"] as const).every(route => freshObservation(frame, route))
      && frame.indicators?.valid === false && frame.state?.valid === false
      && this._parseMap(frame.mapObjects).player === null;
  }

  timerRecoveryPending(): boolean {
    if (this._pendingTimerResume && this._now() - this._pendingTimerResume.savedAtMs > NO_DATA_GRACE_MS) {
      this._pendingTimerResume = null;
      this._pendingSortieResume = null;
      this._timerCheckpointStore?.clear();
      this._sortieRecoveryStore?.clear();
    }
    return this._pendingTimerResume !== null;
  }

  /** BFCache keeps the old runtime alive; long freezes also missed lifecycle observations. */
  reconcileTimerAfterResume(historyRestore: boolean): void {
    const nowMs = this._now();
    const gap = this._lastFrame ? nowMs - this._lastFrame.sampledAtMs : 0;
    if (gap < 0) {
      // The wall-clock epoch changed; old watermarks would reject fresh frames.
      this._lastFrame = null;
      this._lastDynamicObservationAtMs.indicators = Number.NEGATIVE_INFINITY;
      this._lastDynamicObservationAtMs.state = Number.NEGATIVE_INFINITY;
      this._lastDynamicObservationAtMs.mapObjects = Number.NEGATIVE_INFINITY;
      this._lastMapInfoObservationAtMs = Number.NEGATIVE_INFINITY;
      this._resetUndo = null;
      this._timerEvidenceAtMs = null;
      this._lastTimerCheckpointAtMs = 0;
      this._lastSortieRecoveryAtMs = 0;
    }
    this._expireResetUndo(nowMs);
    // Undo is explicit user recovery with its own shorter expiry, not an
    // automatically resumed timer. Treat BFCache like a fresh constructor.
    if (this._resetUndo) return;
    if (!historyRestore && gap >= 0 && gap <= NO_DATA_GRACE_MS) return;
    this._pendingTimerResume = null;
    this._pendingSortieResume = null;
    this._phase = "idle";
    this._lifeStartedAtMs = null;
    this._lifeIndex = 0;
    this._lifeMapBindingPending = null;
    this._lifeAircraft = "";
    this._candidateSinceMs = null;
    this._resetUndo = null;
    this._resetSuppressedUntilEvidence = false;
    this._noDataSinceMs = null;
    this._lifecycleEvidenceMissingSinceMs = null;
    this._clearPlayerContinuity();
    this._timerCheckpointStore?.clear();
    this._sortieRecoveryStore?.clear();
    this._lastSnapshot = Object.freeze({ ...this._lastSnapshot, phase: this._phase,
      sampledAtMs: nowMs, timer: this._buildTimer(nowMs), sortieContinuity: this._buildSortieContinuity(nowMs) });
  }

  /** Rebase only timer fields; never replay telemetry or start a gameplay life. */
  rebaseTimerPresentation(timer: import("./runtime-types").TimerPresentationState): void {
    const nowMs = this._now();
    if (this._settings.cycleMinutes !== timer.cycle_seconds / 60) {
      this._settings = { ...this._settings, cycleMinutes: timer.cycle_seconds / 60 };
      this._settingsStore.save(this._settings);
    }
    if (timer.active && (this._phase === "alive" || this._phase === "loss-pending")) {
      this._lifeStartedAtMs = nowMs - timer.elapsed_sec * 1000;
      this._lifeIndex = timer.life_index;
      const pending = this._lifeMapBindingPending;
      if (pending && (pending.lifeIndex !== this._lifeIndex || pending.mapInfoAtMs >= this._lifeStartedAtMs)) {
        this._lifeMapBindingPending = null;
      }
      this._persistTimerCheckpoint(nowMs, true);
    }
  }

  saveTimerCheckpoint(nowMs = this._now()): void {
    this._persistTimerCheckpoint(nowMs, true);
    this._persistSortieRecovery(nowMs, true);
  }

  async ingest(frame: Official8111Frame): Promise<EditionSnapshot> {
    // A late response must not revive Player or erase a newer exit/undo decision.
    if (this._lastFrame && frame.sampledAtMs < this._lastFrame.sampledAtMs) return this._lastSnapshot;
    for (const route of ["indicators", "state", "mapObjects"] as const) {
      if (!frame.availability[route] || frame.holdover?.[route]) continue;
      const atMs = frame[`${route}SampledAtMs`] ?? frame.sampledAtMs;
      if (atMs < this._lastDynamicObservationAtMs[route]
        || route === "mapObjects" && this._resetSuppressedUntilEvidence && atMs === this._lastDynamicObservationAtMs[route]) {
        // A newer aggregate can contain an older route response. In particular,
        // old Player must not cancel an undo's unresolved-absence suppression.
        frame = { ...frame, ...(route === "mapObjects" ? { mapObjects: null } : {}),
          availability: { ...frame.availability, [route]: false },
          holdover: { indicators: false, state: false, mapObjects: false, ...frame.holdover, [route]: true } };
      } else this._lastDynamicObservationAtMs[route] = atMs;
    }
    const mapInfoAtMs = frame.mapInfoSampledAtMs;
    // Metadata can be later than a dynamic midpoint, but never later than
    // receipt in this clock epoch. Old-epoch cache must not reinstall a watermark.
    if (mapInfoAtMs != null && (!Number.isFinite(mapInfoAtMs) || mapInfoAtMs > (frame.receivedAtMs ?? frame.sampledAtMs))) {
      frame = { ...frame, mapInfo: null, mapInfoSampledAtMs: null,
        availability: { ...frame.availability, mapInfo: false } };
    } else if (mapInfoAtMs != null && sortieMapSignature(frame.mapInfo)) {
      if (mapInfoAtMs < this._lastMapInfoObservationAtMs) {
        frame = { ...frame, mapInfo: this._lastFrame?.mapInfo ?? null,
          mapInfoSampledAtMs: this._lastMapInfoObservationAtMs };
      } else this._lastMapInfoObservationAtMs = mapInfoAtMs;
    }
    this._lastFrame = frame;
    this._expireResetUndo(frame.sampledAtMs);
    const telemetry = parseTelemetry(frame);
    const map = this._parseMap(frame.mapObjects);
    const frameHeld = Object.values(frame.holdover ?? {}).some(Boolean);
    const currentLifeEvidence = this._phase === "alive" && this._lifeStartedAtMs !== null
      && this._noDataSinceMs === null && this._lifecycleEvidenceMissingSinceMs === null
      && frame.bridgeReachable && map.player && telemetry.indicatorsValid && telemetry.stateValid
      && telemetry.aircraft === this._lifeAircraft
      && (["indicators", "state", "mapObjects"] as const).every(route => freshObservation(frame, route));
    // A short gap retains the timer's ordinary grace, but permanently ends this
    // life's one-time map-binding exception. Recovery cannot grant it again.
    if (this._lifeMapBindingPending && !currentLifeEvidence) this._lifeMapBindingPending = null;
    const mapSignature = sortieMapSignature(frame.mapInfo);
    if (mapSignature) {
      const firstLifeBinding = this._lifeMapBindingPending && currentLifeEvidence
        && frame.mapInfoSampledAtMs != null && this._lifeStartedAtMs !== null
        && frame.mapInfoSampledAtMs >= this._lifeStartedAtMs
        && frame.mapInfoSampledAtMs >= this._lifeMapBindingPending.observedSpawnAtMs;
      if (this._currentMapSignature && mapSignature !== this._currentMapSignature) {
        // Metadata cached before a separately confirmed spawn binds this life
        // once. Still clear map-derived state; only its confirmed origin survives.
        const confirmedLife = firstLifeBinding ? { startedAtMs: this._lifeStartedAtMs,
          index: this._lifeIndex, aircraft: this._lifeAircraft } : null;
        this._beginSortieReset(frame.sampledAtMs, "aircraft-loss");
        this._resetUndo = null;
        this._sortieRecoveryStore?.clear();
        this._lastSortieRecoveryAtMs = 0;
        this._candidateSinceMs = null;
        this._phase = "idle";
        this._lifeStartedAtMs = null;
        this._lifeIndex = 0;
        this._lifeAircraft = "";
        this._clearPlayerContinuity();
        this._fuel.reset();
        this._groundTrack.reset();
        this._groundTrackEstimate = null;
        this._automaticNavigationTargetId = null;
        this._navigationSelectionMode = "auto";
        this._settings = { ...this._settings, selectedNavigationId: null };
        this._resetZoneHistory();
        this._missingMapLast = -Infinity;
        this._resetExtension("map");
        if (confirmedLife) {
          this._phase = "alive";
          this._lifeStartedAtMs = confirmedLife.startedAtMs;
          this._lifeIndex = confirmedLife.index;
          this._lifeAircraft = confirmedLife.aircraft;
        }
      }
      if (firstLifeBinding) this._lifeMapBindingPending = null;
      this._currentMapSignature = mapSignature;
    }
    this._reconcilePendingTimerResume(frame, telemetry, map, mapSignature);
    if (frame.bridgeReachable && map.player && telemetry.indicatorsValid && telemetry.stateValid
      && (["indicators", "state", "mapObjects"] as const).every(route => freshObservation(frame, route))) {
      this._timerEvidenceAtMs = Math.min(frame.indicatorsSampledAtMs ?? frame.sampledAtMs,
        frame.stateSampledAtMs ?? frame.sampledAtMs, frame.mapObjectsSampledAtMs ?? frame.sampledAtMs);
      this._timerEvidenceAircraft = telemetry.aircraft;
      this._timerEvidenceMapSignature = mapSignature ?? "";
    }
    const mapScale = parseMapScale(frame.mapInfo);
    const mapObservedAtMs = frame.mapObjectsSampledAtMs ?? frame.sampledAtMs;
    if (map.player && mapScale && !frameHeld) {
      this._groundTrackEstimate = this._groundTrack.update({
        atMs: mapObservedAtMs,
        x: map.player.x,
        y: map.player.y,
        scale: mapScale,
      });
    } else if (!frameHeld) {
      this._groundTrack.reset();
      this._groundTrackEstimate = null;
    }
    this._updateLifecycle(frame, telemetry, map);
    this._persistTimerCheckpoint(frame.sampledAtMs);
    this._persistSortieRecovery(frame.sampledAtMs);
    const sortieContinuity = this._buildSortieContinuity(frame.sampledAtMs);
    const zoneObservedAtMs = frame.mapObjectsSampledAtMs ?? frame.sampledAtMs;
    this._observeZones(frame, map, sortieContinuity.state === "live");
    this._observeExtension(frame, map, sortieContinuity);
    const fuelLive = this._phase === "alive" && sortieContinuity.state === "live"
      && frame.availability.state && frame.holdover?.state !== true && frame.state?.valid !== false;
    if (this._edition.capabilities.fuel && fuelLive) {
      const state = frame.state ?? {};
      this._fuel.observe({
        atMs: frame.stateSampledAtMs ?? frame.sampledAtMs, aircraft: telemetry.aircraft,
          fuelKg: fuelNumber(state, ["Mfuel, kg"]),
          initialKg: fuelNumber(state, ["Mfuel0, kg"]),
        engines: fuelEngines(state), altitudeM: telemetry.altitudeM,
        tasKmh: telemetry.tasObserved ? telemetry.tasKmh : null, iasKmh: telemetry.iasKmh,
        verticalSpeedMps: telemetry.verticalSpeedMps, onGround: telemetry.onGround,
        groundSpeedKmh: this._groundTrackEstimate?.valid ? this._groundTrackEstimate.groundSpeedMps * 3.6 : null,
      });
    }
    const headingDeg = telemetry.headingDeg ?? mapHeading(map.player);
    let navigation = this._buildNavigation(frame, map, headingDeg);
    if (sortieContinuity.state !== "live" && sortieContinuity.state !== "reset-undo" && !navigation?.player) {
      navigation = this._buildContinuityNavigation(navigation);
    }
    const fuel = this._buildFuel(navigation, frame.sampledAtMs, fuelLive);
    const stateNumber = (keys: readonly string[]) => optionalNumericField(frame.state ?? {}, keys);
    const landing = this._buildLandingSnapshot(frame, telemetry, navigation, sortieContinuity, frameHeld, frame.sampledAtMs);
    const extension = this._snapshotExtension(telemetry, navigation, headingDeg, sortieContinuity);
    this._revision += 1;
    const timer = this._buildTimer(frame.sampledAtMs);
    const speedStateFresh = frame.availability.state && frame.availability.indicators
      && !frame.holdover?.state && !frame.holdover?.indicators
      && frame.state?.valid !== false && frame.indicators?.valid === true
      && [frame.stateSampledAtMs, frame.indicatorsSampledAtMs]
        .every(at => at == null || frame.sampledAtMs - at <= 1500);
    const observedIas = stateNumber(["IAS, km/h", "IAS", "ias"]);
    const overspeed = evaluateOverspeed(
      telemetry.aircraft,
      telemetry.iasKmh,
      telemetry.mach,
      this._aircraftParameters,
      optionalNumericField(frame.indicators ?? {}, ["wing_sweep_indicator", "wing_sweep", "sweep"]),
      speedStateFresh && observedIas !== null && observedIas >= 0 ? stateNumber(["flaps, %", "flaps"]) : null,
    );
    const speedAt = frame.stateSampledAtMs ?? frame.sampledAtMs;
    const moving = (observedIas ?? telemetry.tasKmh) >= 40;
    const mapMissing = !mapScale || !freshObservation(frame, "mapObjects")
      || (!map.player && (!map.objectCount || !telemetry.stateValid || !telemetry.indicatorsValid));
    const suspect = frame.bridgeReachable && freshObservation(frame, "state") && frame.state?.valid !== false
      && moving && mapMissing && this._boundaryContinuity?.missingSinceMs == null;
    if (!suspect || speedAt - this._missingMapLast > 3000 || speedAt < this._missingMapLast) this._missingMapSince = speedAt;
    this._missingMapLast = suspect ? speedAt : -Infinity;
    const mapDataMissing = suspect && speedAt - this._missingMapSince >= 12000;
    const friendlyLosses = this._friendlyLosses.size;
    const friendlyZoneNotice = friendlyLosses === 0 ? "" : friendlyLosses === 1
      ? "己方战区已被摧毁" : `${friendlyLosses} 个己方战区已被摧毁`;
    const alerts: string[] = [];
    if (this._edition.capabilities.missionAlerts) {
      if (!frame.availability.state || !frame.availability.indicators || !frame.availability.mapObjects) {
        alerts.push("游戏数据暂不完整");
      }
      if (sortieContinuity.state === "reset-undo") alerts.push("出击状态已重置，可在 30 秒内撤销");
      if (overspeed.level === "critical") alerts.push(overspeed.iasLimitSource === "flaps" && overspeed.ratio >= 1
        ? "达到襟翼参考限速" : "达到原生参考限速");
      else if (overspeed.level === "warning") alerts.push(overspeed.iasLimitSource === "flaps" && overspeed.ratio >= .95
        ? "接近襟翼参考限速，请减速" : "接近原生参考限速，请减速");
      if (!landing?.settings.enabled && telemetry.gearPercent > 50 && telemetry.iasKmh > 80) alerts.push("起落架未收起");
      if (friendlyZoneNotice) alerts.push(friendlyZoneNotice);
      alerts.push(...this._extensionAlerts(frame.sampledAtMs));
    }
    this._lastSnapshot = Object.freeze({
      edition: this._edition,
      revision: this._revision,
      sampledAtMs: frame.sampledAtMs,
      receivedAtMs: frame.receivedAtMs,
      ...(mapDataMissing ? { mapDataMissing } : {}),
      ...(friendlyZoneNotice ? { friendlyZoneNotice } : {}),
      mapObjectsSampledAtMs: zoneObservedAtMs,
      mapObjectsFresh: frame.availability.mapObjects && frame.holdover?.mapObjects !== true,
      altitudeSampledAtMs: frame.availability.state && !frame.holdover?.state && frame.state?.valid !== false
        && stateNumber(["H, m", "H", "altitude"]) !== null ? frame.stateSampledAtMs ?? frame.sampledAtMs : null,
      speedSampledAtMs: speedStateFresh && observedIas !== null && observedIas >= 0
        ? Math.min(frame.stateSampledAtMs ?? frame.sampledAtMs, frame.indicatorsSampledAtMs ?? frame.sampledAtMs) : null,
      connected: frame.availability.indicators && frame.availability.state && frame.availability.mapObjects,
      weaponRelease: this._edition.capabilities.strikePrediction ? {
        machLimits: this._aircraftParameters?.releaseMach(telemetry.aircraft, this._settings.selectedWeaponId) ?? null,
        mach: speedStateFresh && sortieContinuity.state === "live" ? telemetry.mach : null,
        tasKmh: speedStateFresh && sortieContinuity.state === "live" && telemetry.tasObserved ? telemetry.tasKmh : null,
      } : null,
      phase: this._phase,
      sortieContinuity,
      timer,
      flight: Object.freeze({
        aircraft: telemetry.aircraft,
        altitudeM: telemetry.altitudeM,
        iasKmh: telemetry.iasKmh,
        tasKmh: telemetry.tasKmh,
        tasObserved: telemetry.tasObserved,
        verticalSpeedMps: telemetry.verticalSpeedMps,
        headingDeg,
        mach: telemetry.mach,
        gearPercent: telemetry.gearPercent,
        onGround: telemetry.onGround,
        overspeed,
      }),
      navigation,
      ...extension,
      fuel,
      landing,
      checklist: this._edition.capabilities.checklist
        ? Object.freeze({
            items: this._settings.checklistItems,
            checked: Object.freeze([...this._checklistChecked]),
          })
        : null,
      alerts: Object.freeze(alerts),
    });
    return this._lastSnapshot;
  }

  async command(command: EditionCommand): Promise<EditionSnapshot> {
    const commandNowMs = this._now();
    this._expireResetUndo(commandNowMs);
    switch (command.type) {
      case "landing.configure":
        if (!this._edition.capabilities.airfieldNavigation) throw new Error("landing assistance is disabled in this edition");
        this._landing.configure(command.landing, this._lastSnapshot.navigation);
        break;
      case "timer.reset":
        this._lifeMapBindingPending = null;
        this._pendingTimerResume = null;
        this._pendingSortieResume = null;
        this._timerCheckpointStore?.clear();
        this._sortieRecoveryStore?.clear();
        this._lifeStartedAtMs = this._now();
        this._resetUndo = null;
        this._resetSuppressedUntilEvidence = false;
        this._clearPlayerContinuity();
        if (this._phase !== "alive") {
          this._phase = "alive";
          this._lifeIndex += 1;
        }
        this._persistTimerCheckpoint(this._lifeStartedAtMs, true);
        // A manual restart clears the previous ground-continuity evidence. If
        // the latest authoritative map already has no player, preserve the
        // existing loss/undo contract without replaying the full frame into
        // fuel, track, chat, or zone-history observers.
        this._projectLossAfterTimerReset(commandNowMs);
        break;
      case "timer.set-cycle":
        if (!Number.isInteger(command.minutes) || command.minutes < 1 || command.minutes > 180) {
          throw new TypeError("timer cycle must be an integer from 1 through 180");
        }
        this._pendingTimerResume = null;
        this._pendingSortieResume = null;
        this._timerCheckpointStore?.clear();
        this._sortieRecoveryStore?.clear();
        this._settings = { ...this._settings, cycleMinutes: command.minutes };
        this._persistTimerCheckpoint(this._now(), true);
        break;
      case "navigation.select":
        if (!this._edition.capabilities.zoneNavigation && !this._edition.capabilities.airfieldNavigation) {
          throw new Error("navigation is disabled in this edition");
        }
        if (command.targetId === null) {
          this._navigationSelectionMode = "paused";
          this._settings = { ...this._settings, selectedNavigationId: null };
          break;
        }
        {
          const target = this._lastSnapshot.navigation?.items.find((item) => item.id === command.targetId);
          if (!target) throw new Error("navigation target is unavailable");
          this._navigationSelected(target);
          this._navigationSelectionMode = "locked";
          this._settings = { ...this._settings, selectedNavigationId: command.targetId };
        }
        break;
      case "navigation.clear-selection":
        if (!this._edition.capabilities.zoneNavigation && !this._edition.capabilities.airfieldNavigation) {
          throw new Error("navigation is disabled in this edition");
        }
        this._navigationSelectionMode = "auto";
        this._settings = {
          ...this._settings,
          selectedNavigationId: null,
          strikeTargetMode: "auto",
        };
        break;
      case "navigation.resume-auto":
        if (!this._edition.capabilities.zoneNavigation && !this._edition.capabilities.airfieldNavigation) {
          throw new Error("navigation is disabled in this edition");
        }
        this._navigationSelectionMode = "auto";
        this._settings = { ...this._settings, selectedNavigationId: null, strikeTargetMode: "auto" };
        break;
      case "checklist.set": {
        if (!this._edition.capabilities.checklist) throw new Error("checklist is disabled in this edition");
        const items = normalizeChecklist(command.items);
        this._settings = { ...this._settings, checklistItems: items };
        this._checklistChecked = items.map(() => false);
        break;
      }
      case "checklist.toggle":
        if (!this._edition.capabilities.checklist) throw new Error("checklist is disabled in this edition");
        if (!Number.isInteger(command.index) || command.index < 0 || command.index >= this._checklistChecked.length) {
          throw new TypeError("checklist index is invalid");
        }
        this._checklistChecked[command.index] = !this._checklistChecked[command.index];
        break;
      case "sortie.undo-reset":
        return this._undoSortieReset(commandNowMs);
      default:
        if (!this._extensionCommand(command)) throw new Error("command is disabled in this edition");
    }
    this._afterCommand(command);
    this._settingsStore.save(this._settings);
    this._persistSortieRecovery(commandNowMs, true);
    return this._projectCommandSnapshot(commandNowMs);
  }

  /**
   * Rebuild the command-facing view from the most recent observation without
   * feeding that observation through lifecycle, fuel, chat or zone-history
   * consumers a second time. A command can invalidate a completed strike, so
   * the projected view intentionally carries no strike result until a newer
   * telemetry sample and solver pass establish one.
   */
  protected _projectCommandSnapshot(nowMs: number): EditionSnapshot {
    const previous = this._lastSnapshot;
    const frame = this._lastFrame;
    if (!frame) {
      const continuity = this._buildSortieContinuity(nowMs);
      const extension = this._projectCommandExtension(null, previous.navigation, previous.flight.headingDeg, continuity);
      this._revision += 1;
      this._lastSnapshot = Object.freeze({
        ...previous,
        revision: this._revision,
        phase: this._phase,
        timer: this._buildTimer(nowMs),
        sortieContinuity: continuity,
        ...extension,
        strike: null,
        alerts: this._projectCommandAlerts(previous.alerts, previous.flight, previous.landing),
        checklist: this._edition.capabilities.checklist
          ? Object.freeze({ items: this._settings.checklistItems, checked: Object.freeze([...this._checklistChecked]) })
          : null,
      });
      return this._lastSnapshot;
    }

    const telemetry = parseTelemetry(frame);
    const map = this._parseMap(frame.mapObjects);
    const frameHeld = Object.values(frame.holdover ?? {}).some(Boolean);
    const continuity = this._buildSortieContinuity(nowMs);
    const headingDeg = telemetry.headingDeg ?? mapHeading(map.player);
    let navigation = previous.navigation;
    if (previous.connected && !frameHeld) {
      navigation = this._buildNavigation(frame, map, headingDeg);
      if (continuity.state !== "live" && continuity.state !== "reset-undo" && !navigation?.player) {
        navigation = this._buildContinuityNavigation(navigation);
      }
    }
    const fuelLive = this._phase === "alive" && continuity.state === "live"
      && frame.availability.state && frame.holdover?.state !== true && frame.state?.valid !== false;
    const landing = this._buildLandingSnapshot(frame, telemetry, navigation, continuity, frameHeld, nowMs, true);
    const extension = this._projectCommandExtension(telemetry, navigation, headingDeg, continuity);
    this._revision += 1;
    this._lastSnapshot = Object.freeze({
      ...previous,
      revision: this._revision,
      phase: this._phase,
      timer: this._buildTimer(nowMs),
      sortieContinuity: continuity,
      navigation,
      fuel: this._buildFuel(navigation, nowMs, fuelLive),
      landing,
      ...extension,
      strike: null,
      alerts: this._projectCommandAlerts(previous.alerts, previous.flight, landing),
      checklist: this._edition.capabilities.checklist
        ? Object.freeze({ items: this._settings.checklistItems, checked: Object.freeze([...this._checklistChecked]) })
        : null,
    });
    return this._lastSnapshot;
  }

  private _projectCommandAlerts(
    previous: readonly string[],
    flight: EditionSnapshot["flight"],
    landing: EditionSnapshot["landing"],
  ): readonly string[] {
    const alerts = previous.filter((alert) => alert !== "起落架未收起");
    if (this._edition.capabilities.missionAlerts && !landing?.settings.enabled && flight.gearPercent > 50 && flight.iasKmh > 80) {
      return Object.freeze([...alerts, "起落架未收起"]);
    }
    return Object.freeze([...alerts]);
  }

  protected _buildLandingSnapshot(
    frame: Official8111Frame,
    telemetry: ParsedTelemetry,
    navigation: EditionSnapshot["navigation"],
    continuity: EditionSnapshot["sortieContinuity"],
    frameHeld: boolean,
    nowMs: number,
    projectOnly = false,
  ): EditionSnapshot["landing"] {
    if (!this._edition.capabilities.airfieldNavigation) return null;
    if (!projectOnly && frame.availability.indicators && !frame.holdover?.indicators && frame.indicators?.valid === true && telemetry.aircraft) {
      this._landingAircraft = telemetry.aircraft;
    }
    const sourceTimes = [frame.stateSampledAtMs, frame.indicatorsSampledAtMs, frame.mapObjectsSampledAtMs];
    const fresh = continuity.state === "live" && !frameHeld && frame.availability.state
      && frame.availability.indicators && frame.availability.mapObjects && frame.state?.valid !== false && frame.indicators?.valid !== false
      && nowMs - frame.sampledAtMs <= 1_500
      && sourceTimes.every((at) => at == null || frame.sampledAtMs - at <= 1_500);
    const stateNumber = (keys: readonly string[]) => optionalNumericField(frame.state ?? {}, keys);
    const indicators = frame.indicators ?? {};
    const horizon = optionalNumericField(indicators, ["aviahorizon_roll", "aviahorizon_roll, deg"]);
    const roll = horizon === null ? optionalNumericField(indicators, ["roll, deg", "roll"]) : 0 - horizon;
    const input = {
      attitude: landingAttitude(stateNumber(["TAS, km/h", "TAS", "tas"]), stateNumber(["Vy, m/s", "Vy", "vy"]),
        stateNumber(["AoA, deg", "AoA", "aoa"]), optionalNumericField(indicators, ["aviahorizon_pitch", "aviahorizon_pitch, deg", "pitch, deg", "pitch"]), roll),
      sampledAtMs: frame.sampledAtMs,
      context: `${this._currentMapSignature}|${this._landingAircraft}|${this._lifeIndex}|${this._phase === "hangar" || this._phase === "wait-next" ? this._phase : "sortie"}`,
      fresh,
      navigation,
      track: this._groundTrackEstimate,
      aircraft: this._aircraftParameters?.landing(this._landingAircraft) ?? null,
      altitudeM: stateNumber(["H, m", "H", "altitude"]),
      iasKmh: stateNumber(["IAS, km/h", "IAS", "ias"]),
      verticalSpeedMps: stateNumber(["Vy, m/s", "Vy", "vy"]),
      gearPercent: stateNumber(["gear, %", "gear"]),
      airbrakePercent: stateNumber(["airbrake, %", "airbrake"]),
      flapsPercent: stateNumber(["flaps, %", "flaps"]),
    };
    const landing = projectOnly ? this._landing.project(input, (point, runway) => this._landingElevation(point, runway), (point, runway) => this._landingElevationSource(point, runway))
      : this._landing.update(input, (point, runway) => this._landingElevation(point, runway), (point, runway) => this._landingElevationSource(point, runway));
    return this._landingTerrainGuidance(landing, input, telemetry.headingDeg ?? mapHeading(this._parseMap(frame.mapObjects).player), nowMs);
  }

  protected _landingTerrainGuidance(landing: import("./landing-assist").LandingSnapshot, _input: import("./landing-assist").LandingInput, _heading: number, _at: number): import("./landing-assist").LandingSnapshot { return landing; }

  protected _projectCommandExtension(
    _telemetry: ParsedTelemetry | null,
    _navigation: EditionSnapshot["navigation"],
    _heading: number,
    _continuity: EditionSnapshot["sortieContinuity"],
  ): Pick<EditionSnapshot, "destroyedZones" | "mapGrid" | "markedZones" | "gameChat" | "strikeSelection" | "strike"> {
    return {
      destroyedZones: this._lastSnapshot.destroyedZones,
      mapGrid: this._lastSnapshot.mapGrid,
      markedZones: this._lastSnapshot.markedZones,
      gameChat: this._lastSnapshot.gameChat,
      strikeSelection: this._lastSnapshot.strikeSelection,
      strike: null,
    };
  }

  protected _projectLossAfterTimerReset(nowMs: number): void {
    const frame = this._lastFrame;
    if (!frame || !frame.bridgeReachable || !frame.availability.mapObjects || frame.holdover?.mapObjects === true) return;
    if (this._parseMap(frame.mapObjects).player !== null) return;
    this._beginSortieReset(nowMs, "aircraft-loss");
  }

  protected _updateLifecycle(frame: Official8111Frame, telemetry: ParsedTelemetry, map: ParsedMap): void {
    const now = frame.sampledAtMs;
    const activeSortie = this._phase === "alive" || this._phase === "loss-pending";
    const dynamicStale = !frame.bridgeReachable || !freshObservation(frame, "indicators")
      || !freshObservation(frame, "state") || !freshObservation(frame, "mapObjects");
    if (dynamicStale || !frame.bridgeReachable || map.player || !telemetry.indicatorsValid
      || !telemetry.stateValid || !telemetry.onGround) this._groundAbsenceEvidence = null;
    // Confirmation must observe live spawn evidence, not replay a held aircraft.
    if (!activeSortie && (dynamicStale || !frame.bridgeReachable)) {
      this._candidateSinceMs = null;
      if (this._phase === "arming") this._phase = "idle";
      return;
    }
    if (activeSortie && dynamicStale) {
      if (this._noDataSinceMs === null) this._noDataSinceMs = now;
    } else if (!dynamicStale) {
      this._noDataSinceMs = null;
    }
    const authoritativeMap = frame.bridgeReachable && freshObservation(frame, "mapObjects");
    if (activeSortie && frame.bridgeReachable) {
      const aircraft = this._lifeAircraft || this._boundaryContinuity?.aircraft;
      const aircraftChanged = freshObservation(frame, "indicators") && telemetry.indicatorsValid
        && aircraft && telemetry.aircraft !== aircraft;
      const exitSourceTimes = (["indicators", "state"] as const)
        .filter(route => freshObservation(frame, route) && frame[route]?.valid === false)
        .map(route => frame[`${route}SampledAtMs`] ?? now);
      const explicitExit = exitSourceTimes.length > 0 && (!authoritativeMap || !map.player);
      // Ground service may briefly hide the marker, but a current explicit exit
      // or another aircraft ends this sortie, even if map reads are failing.
      if (aircraftChanged || explicitExit) {
        if (!aircraftChanged && this._resetSuppressedUntilEvidence) {
          this._noDataSinceMs ??= now;
          return;
        }
        const groundedContext = this._lastPlayerFlightEvidence?.onGround || this._groundContinuitySinceMs !== null;
        if (!aircraftChanged && groundedContext) {
          // A single invalid sample can be a service transition. Require
          // consecutive current exit observations over the spawn-confirmation
          // interval; missing/held data alone cannot confirm a grounded exit.
          const observedAtMs = Math.max(...exitSourceTimes);
          if (this._groundExitObservedAtMs === null || observedAtMs <= this._groundExitObservedAtMs
            || observedAtMs - this._groundExitObservedAtMs > PLAYER_EVIDENCE_MAX_AGE_MS) this._groundExitSinceMs = observedAtMs;
          this._groundExitObservedAtMs = observedAtMs;
          this._groundExitSinceMs ??= observedAtMs;
          if (observedAtMs - this._groundExitSinceMs < LIFECYCLE_CONFIRMATION_MS) {
            this._noDataSinceMs ??= now;
            return;
          }
        }
        this._beginSortieReset(now, "aircraft-loss");
        if (aircraftChanged && authoritativeMap && map.player && telemetry.entityLike && !dynamicStale) {
          this._candidateSinceMs = now;
        }
        return;
      }
      this._groundExitSinceMs = null;
      this._groundExitObservedAtMs = null;
      if (this._boundaryContinuity && freshObservation(frame, "state") && telemetry.stateValid && telemetry.onGround) {
        this._boundaryContinuity = null;
      }
    } else {
      this._groundExitSinceMs = null;
      this._groundExitObservedAtMs = null;
    }
    if (!authoritativeMap) {
      if (activeSortie) {
        // Retain recently established ground context through the no-data grace,
        // but do not count the unobserved interval toward exit confirmation.
        if (hasRecentGroundEvidence(this._lastPlayerFlightEvidence, now)) this._groundContinuitySinceMs ??= now;
        const boundarySince = this._boundaryContinuity?.missingSinceMs;
        if (boundarySince != null && now - boundarySince >= BOUNDARY_CONTINUITY_MAX_MS
          && !this._resetSuppressedUntilEvidence) {
          this._beginSortieReset(now, "telemetry-timeout");
          return;
        }
        if (this._lifecycleEvidenceMissingSinceMs === null) this._lifecycleEvidenceMissingSinceMs = now;
        if (
          now - this._lifecycleEvidenceMissingSinceMs >= NO_DATA_GRACE_MS
          && !this._resetSuppressedUntilEvidence
        ) this._beginSortieReset(now, "telemetry-timeout");
      }
      return;
    }
    const playerPresent = map.player !== null;
    if (!playerPresent && activeSortie) this._noDataSinceMs ??= now;
    if (this._updateBoundaryContinuity(frame, telemetry, map) && activeSortie) {
      // A disappearing map marker near an observed outward crossing is not
      // sufficient death evidence. Do not restore its coordinates or live solve.
      this._noDataSinceMs ??= now;
      if (freshAirborneTelemetry(frame, telemetry)) {
        this._lifecycleEvidenceMissingSinceMs = null;
      } else {
        this._lifecycleEvidenceMissingSinceMs ??= now;
        if (now - this._lifecycleEvidenceMissingSinceMs >= NO_DATA_GRACE_MS
          && !this._resetSuppressedUntilEvidence) this._beginSortieReset(now, "telemetry-timeout");
      }
      return;
    }
    const groundedContext = this._groundContinuitySinceMs !== null
      || hasRecentGroundEvidence(this._lastPlayerFlightEvidence, now);
    if (!playerPresent && activeSortie && groundedContext
      && this._lifecycleEvidenceMissingSinceMs !== null
      && now - this._lifecycleEvidenceMissingSinceMs >= NO_DATA_GRACE_MS
      && !this._resetSuppressedUntilEvidence) {
      this._beginSortieReset(now, "telemetry-timeout");
      return;
    }
    if (!playerPresent && activeSortie && groundedContext && dynamicStale) {
      // Missing/held flight input is not a sustained exit observation, even if
      // the map route still answers. Give it the ordinary no-data grace.
      this._groundContinuitySinceMs ??= now;
      this._noDataSinceMs ??= now;
      this._lifecycleEvidenceMissingSinceMs ??= now;
      if (now - this._lifecycleEvidenceMissingSinceMs >= NO_DATA_GRACE_MS
        && !this._resetSuppressedUntilEvidence) this._beginSortieReset(now, "telemetry-timeout");
      return;
    }
    this._lifecycleEvidenceMissingSinceMs = null;
    const currentStateEvidence = freshObservation(frame, "state");
    const currentStateObservedAtMs = frame.stateSampledAtMs ?? now;
    if (map.player) {
      if (freshObservation(frame, "indicators") && telemetry.indicatorsValid) this._lifeAircraft = telemetry.aircraft;
      this._groundContinuitySinceMs = null;
      this._lastPlayerPoint = Object.freeze({ x: map.player.x, y: map.player.y });
      if (currentStateEvidence && telemetry.stateValid) {
        this._lastPlayerFlightEvidence = Object.freeze({
          sampledAtMs: currentStateObservedAtMs,
          iasKmh: telemetry.iasKmh,
          verticalSpeedMps: telemetry.verticalSpeedMps,
          gearPercent: telemetry.gearPercent,
          onGround: telemetry.onGround,
        });
      }
      this._resetSuppressedUntilEvidence = false;
    }
    const groundContinuity = !playerPresent && (
      (
        this._groundContinuitySinceMs !== null
        && now - this._groundContinuitySinceMs <= GROUND_CONTINUITY_MAX_MS
        && currentStateEvidence
        && telemetry.stateValid
        && telemetry.onGround
      )
      || (currentStateEvidence && hasGroundContinuity(
        telemetry,
        this._lastPlayerFlightEvidence,
        currentStateObservedAtMs,
      ))
    );
    if (!playerPresent) {
      if (groundContinuity && this._groundContinuitySinceMs === null) this._groundContinuitySinceMs = now;
      else if (!groundContinuity) this._groundContinuitySinceMs = null;
    }
    if (activeSortie && groundContinuity && this._confirmGroundAbsence(frame, telemetry)
      && !this._resetSuppressedUntilEvidence) {
      this._beginSortieReset(now, "ground-absence");
      return;
    }
    if (!groundContinuity) this._groundAbsenceEvidence = null;
    const spawnCandidate = playerPresent && telemetry.entityLike;
    const hangarLike = map.objectCount === 0;
    if (hangarLike && !playerPresent && this._phase !== "alive" && this._phase !== "loss-pending") {
      if (this._candidateSinceMs === null) this._candidateSinceMs = now;
      else if (now - this._candidateSinceMs >= 1_200) {
        this._phase = "hangar";
        this._lifeStartedAtMs = null;
        this._lifeIndex = 0;
        this._fuel.reset();
        this._resetZoneHistory();
        this._resetExtension("hangar");
        this._lastPlayerPoint = null;
        this._clearPlayerContinuity();
        this._automaticNavigationTargetId = null;
        this._navigationSelectionMode = "auto";
        this._settings = { ...this._settings, selectedNavigationId: null };
        this._timerCheckpointStore?.clear();
        this._lastTimerCheckpointAtMs = 0;
      }
      return;
    }
    if (this._phase === "idle" || this._phase === "hangar") {
      if (spawnCandidate) { this._phase = "arming"; this._candidateSinceMs = now; }
      return;
    }
    if (this._phase === "arming") {
      if (!spawnCandidate) { this._phase = "idle"; this._candidateSinceMs = null; return; }
      if (this._candidateSinceMs === null) this._candidateSinceMs = now;
      else if (now - this._candidateSinceMs >= LIFECYCLE_CONFIRMATION_MS) this._startLife(now, this._candidateSinceMs);
      return;
    }
    if (this._phase === "alive" || this._phase === "loss-pending") {
      if (playerPresent) {
        this._phase = "alive";
        this._candidateSinceMs = null;
      } else if (groundContinuity) {
        this._phase = "alive";
        this._candidateSinceMs = null;
      } else if (!this._resetSuppressedUntilEvidence) {
        this._beginSortieReset(now, "aircraft-loss");
      }
      return;
    }
    if (this._phase === "wait-next" && spawnCandidate) {
      if (this._candidateSinceMs === null) this._candidateSinceMs = now;
      else if (now - this._candidateSinceMs >= LIFECYCLE_CONFIRMATION_MS) this._startLife(now, this._candidateSinceMs);
    } else if (this._phase === "wait-next") {
      this._candidateSinceMs = null;
    }
  }

  protected _confirmGroundAbsence(frame: Official8111Frame, telemetry: ParsedTelemetry): boolean {
    if (!frame.bridgeReachable || !telemetry.indicatorsValid || !telemetry.stateValid || !telemetry.onGround
      || telemetry.aircraft !== this._lifeAircraft
      || !freshObservation(frame, "indicators") || !freshObservation(frame, "state")
      || !freshObservation(frame, "mapObjects")) {
      this._groundAbsenceEvidence = null;
      return false;
    }
    const sourceTimes = [frame.indicatorsSampledAtMs, frame.stateSampledAtMs, frame.mapObjectsSampledAtMs]
      .map(at => at ?? frame.sampledAtMs);
    const previous = this._groundAbsenceEvidence;
    // Receipt time alone cannot turn held/duplicate route data or a suspended
    // polling loop into consecutive observations. Values may be identical on
    // a stationary aircraft; successful advancing source times are the evidence.
    const continuous = previous && sourceTimes.every((at, index) =>
      at > previous.sourceTimes[index]! && at - previous.sourceTimes[index]! <= PLAYER_EVIDENCE_MAX_AGE_MS);
    const sinceMs = continuous ? previous.sinceMs : Math.max(...sourceTimes);
    this._groundAbsenceEvidence = { sinceMs, sourceTimes };
    return Math.min(...sourceTimes) - sinceMs >= GROUND_ABSENCE_CONFIRMATION_MS;
  }

  protected _updateBoundaryContinuity(frame: Official8111Frame, telemetry: ParsedTelemetry, map: ParsedMap): boolean {
    const now = frame.sampledAtMs;
    const currentFlight = freshAirborneTelemetry(frame, telemetry);
    const evidence = this._boundaryContinuity;
    const indicatorsCurrent = freshObservation(frame, "indicators");
    const aircraftChanged = indicatorsCurrent && telemetry.aircraft && evidence
      && telemetry.aircraft !== evidence.aircraft;
    if (evidence?.missingSinceMs != null && (aircraftChanged
      || now - evidence.missingSinceMs >= BOUNDARY_CONTINUITY_MAX_MS)) {
      this._beginSortieReset(now, aircraftChanged || !map.player ? "aircraft-loss" : "telemetry-timeout");
    }
    if (map.player) {
      const atMs = frame.mapObjectsSampledAtMs ?? now;
      const signature = sortieMapSignature(frame.mapInfo);
      this._boundaryContinuity = currentFlight && signature && now - atMs <= PLAYER_EVIDENCE_MAX_AGE_MS
        && approachingMapBoundary(map.player, parseMapScale(frame.mapInfo), telemetry)
        ? { aircraft: telemetry.aircraft, mapSignature: signature, sampledAtMs: atMs, missingSinceMs: null }
        : null;
      return false;
    }
    if (!evidence || aircraftChanged) return false;
    const stateCurrent = freshObservation(frame, "state");
    if (evidence.mapSignature !== this._currentMapSignature
      || indicatorsCurrent && frame.indicators?.valid === false
      || stateCurrent && (frame.state?.valid === false || telemetry.stateValid && telemetry.onGround)
      || evidence.missingSinceMs === null && (!currentFlight || now - evidence.sampledAtMs > PLAYER_EVIDENCE_MAX_AGE_MS)
      || evidence.missingSinceMs !== null && now - evidence.missingSinceMs >= BOUNDARY_CONTINUITY_MAX_MS) {
      this._boundaryContinuity = null;
      return false;
    }
    evidence.missingSinceMs ??= now;
    return true;
  }

  protected _beginSortieReset(nowMs: number, reason: SortieResetReason): void {
    this._lifeMapBindingPending = null;
    if (this._resetUndo && nowMs <= this._resetUndo.expiresAtMs) return;
    const restore = this._captureSortieRestorePoint(nowMs);
    if (!restore) return;
    this._resetUndo = Object.freeze({
      reason,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + RESET_UNDO_WINDOW_MS,
      restore,
    });
    this._phase = "wait-next";
    this._lifeStartedAtMs = null;
    this._resetExtension("loss");
    this._candidateSinceMs = null;
    this._noDataSinceMs = null;
    this._lifecycleEvidenceMissingSinceMs = null;
    this._resetSuppressedUntilEvidence = false;
    this._clearPlayerContinuity();
    this._timerCheckpointStore?.clear();
    this._lastTimerCheckpointAtMs = 0;
    this._persistSortieRecovery(nowMs, true);
  }

  protected _undoSortieReset(nowMs: number): EditionSnapshot {
    const reset = this._resetUndo;
    if (!reset || nowMs > reset.expiresAtMs) {
      this._expireResetUndo(nowMs);
      throw new Error("重置撤销窗口已结束");
    }
    this._applySortieRestorePoint(reset.restore);
    this._resetUndo = null;
    this._resetSuppressedUntilEvidence = true;
    this._noDataSinceMs = nowMs;
    this._lifecycleEvidenceMissingSinceMs = nowMs;
    this._settingsStore.save(this._settings);
    this._persistTimerCheckpoint(nowMs, true);
    this._persistSortieRecovery(nowMs, true);
    this._revision += 1;
    this._lastSnapshot = Object.freeze({
      ...this._lastSnapshot,
      revision: this._revision,
      sampledAtMs: nowMs,
      phase: this._phase,
      timer: this._buildTimer(nowMs),
      sortieContinuity: this._buildSortieContinuity(nowMs),
      checklist: this._edition.capabilities.checklist
        ? Object.freeze({
            items: this._settings.checklistItems,
            checked: Object.freeze([...this._checklistChecked]),
          })
        : null,
    });
    return this._lastSnapshot;
  }

  protected _expireResetUndo(nowMs: number): void {
    if (!this._resetUndo || nowMs <= this._resetUndo.expiresAtMs) return;
    this._resetUndo = null;
    this._persistSortieRecovery(nowMs, true);
    if (this._lastSnapshot.sortieContinuity.resetUndo) {
      this._lastSnapshot = Object.freeze({
        ...this._lastSnapshot,
        sortieContinuity: this._buildSortieContinuity(nowMs),
      });
    }
  }

  protected _captureSortieRestorePoint(nowMs: number): SortieRestorePoint | null {
    if (
      (this._phase !== "alive" && this._phase !== "loss-pending")
      || this._lifeStartedAtMs === null
    ) return null;
    return Object.freeze({
      savedAtMs: nowMs,
      mapSignature: this._currentMapSignature || "unmatched-current-sortie",
      phase: this._phase,
      lifeStartedAtMs: this._lifeStartedAtMs,
      lifeIndex: this._lifeIndex,
      cycleSeconds: this._settings.cycleMinutes * 60,
      selectedNavigationId: this._settings.selectedNavigationId,
      navigationSelectionMode: this._navigationSelectionMode,
      ...this._captureExtension(),
      checklistChecked: Object.freeze([...this._checklistChecked]),
      resetSuppressedUntilEvidence: this._resetSuppressedUntilEvidence,
    });
  }

  protected _applySortieRestorePoint(restore: SortieRestorePoint): void {
    this._lifeMapBindingPending = null;
    this._currentMapSignature = restore.mapSignature;
    this._phase = restore.phase;
    this._lifeStartedAtMs = restore.lifeStartedAtMs;
    this._lifeIndex = restore.lifeIndex;
    this._settings = { ...this._settings, selectedNavigationId: restore.selectedNavigationId };
    this._navigationSelectionMode = restore.navigationSelectionMode;
    this._restoreExtension(restore);
    this._checklistChecked = this._settings.checklistItems.map((_, index) => restore.checklistChecked[index] === true);
    this._resetSuppressedUntilEvidence = restore.resetSuppressedUntilEvidence;
    this._candidateSinceMs = null;
  }

  protected _reconcilePendingTimerResume(frame: Official8111Frame, telemetry: ParsedTelemetry, map: ParsedMap, mapSignature: string | null): void {
    const timer = this._pendingTimerResume;
    if (!timer) return;
    const fresh = frame.bridgeReachable && (["indicators", "state", "mapObjects"] as const).every(route => freshObservation(frame, route));
    const expired = frame.sampledAtMs < timer.savedAtMs || frame.sampledAtMs - timer.savedAtMs > NO_DATA_GRACE_MS;
    if (!expired && (!fresh || !mapSignature)) return;
    this._pendingTimerResume = null;
    const restore = this._pendingSortieResume;
    this._pendingSortieResume = null;
    if (expired || !map.player || !telemetry.indicatorsValid || !telemetry.stateValid
      || timer.mapSignature !== mapSignature || timer.aircraft !== telemetry.aircraft) {
      this._sortieRecoveryStore?.clear();
      this._timerCheckpointStore?.clear();
      return;
    }
    if (restore?.mapSignature === mapSignature && restore.lifeStartedAtMs === timer.lifeStartedAtMs
      && restore.lifeIndex === timer.lifeIndex) this._applySortieRestorePoint(restore);
    this._phase = "alive";
    this._lifeStartedAtMs = timer.lifeStartedAtMs;
    this._lifeIndex = timer.lifeIndex;
    this._lifeAircraft = telemetry.aircraft;
  }

  protected _persistSortieRecovery(nowMs: number, force = false): void {
    const store = this._sortieRecoveryStore;
    if (!store) return;
    if (!force && nowMs - this._lastSortieRecoveryAtMs < 1_000) return;
    const resume = this._timerEvidenceAtMs !== null && this._lifeStartedAtMs !== null
      && this._lifeStartedAtMs <= this._timerEvidenceAtMs && nowMs - this._timerEvidenceAtMs <= SORTIE_RESUME_WINDOW_MS
      ? this._captureSortieRestorePoint(this._timerEvidenceAtMs) : null;
    const resetUndo = this._resetUndo && nowMs <= this._resetUndo.expiresAtMs ? this._resetUndo : null;
    if (!resume && !resetUndo) {
      store.clear();
      this._lastSortieRecoveryAtMs = 0;
      return;
    }
    store.save(Object.freeze({ schemaVersion: 1, resume, resetUndo }));
    this._lastSortieRecoveryAtMs = nowMs;
  }

  protected _buildSortieContinuity(nowMs: number): EditionSnapshot["sortieContinuity"] {
    if (this._resetUndo && nowMs <= this._resetUndo.expiresAtMs) {
      return Object.freeze({
        state: "reset-undo",
        graceExpiresAtMs: null,
        resetUndo: Object.freeze({ reason: this._resetUndo.reason, expiresAtMs: this._resetUndo.expiresAtMs }),
      });
    }
    if (this._noDataSinceMs !== null && (this._phase === "alive" || this._phase === "loss-pending")) {
      if (this._resetSuppressedUntilEvidence) {
        return Object.freeze({
          state: "reset-cancelled",
          graceExpiresAtMs: null,
          resetUndo: null,
        });
      }
      if (this._lifecycleEvidenceMissingSinceMs === null) {
        return Object.freeze({ state: "partial-data", graceExpiresAtMs: null, resetUndo: null });
      }
      return Object.freeze({
        state: "no-data-grace",
        graceExpiresAtMs: Math.min(
          this._lifecycleEvidenceMissingSinceMs + NO_DATA_GRACE_MS,
          this._boundaryContinuity?.missingSinceMs == null ? Number.POSITIVE_INFINITY
            : this._boundaryContinuity.missingSinceMs + BOUNDARY_CONTINUITY_MAX_MS,
        ),
        resetUndo: null,
      });
    }
    return Object.freeze({ state: "live", graceExpiresAtMs: null, resetUndo: null });
  }

  protected _startLife(now: number, observedSpawnAtMs: number): void {
    this._resetExtension("life");
    this._phase = "alive";
    // Debouncing confirms the spawn; it must not postpone the cycle's origin.
    this._lifeStartedAtMs = observedSpawnAtMs;
    // Missing provenance stays conservative. Only a known pre-spawn cache can
    // explain a later first binding without independent new-session evidence.
    this._lifeAircraft = this._lastFrame ? parseTelemetry(this._lastFrame).aircraft : "";
    this._lifeIndex += 1;
    const mapInfoAtMs = this._lastFrame?.mapInfoSampledAtMs;
    this._lifeMapBindingPending = this._currentMapSignature && mapInfoAtMs != null && mapInfoAtMs < observedSpawnAtMs
      ? { observedSpawnAtMs, mapInfoAtMs, lifeIndex: this._lifeIndex } : null;
    this._candidateSinceMs = null;
    this._resetUndo = null;
    this._resetSuppressedUntilEvidence = false;
    // Lifecycle recorded this qualifying Player frame before confirming spawn.
    // Clear prior-life candidates, but keep the new life's current evidence so
    // its first subsequent ground/boundary marker gap gets the same protection.
    const currentPlayerEvidence = this._lastPlayerFlightEvidence;
    const currentBoundaryEvidence = this._boundaryContinuity;
    this._clearPlayerContinuity();
    this._lastPlayerFlightEvidence = currentPlayerEvidence;
    this._boundaryContinuity = currentBoundaryEvidence;
    this._fuel.reset();
    this._checklistChecked.fill(false);
    this._navigationSelectionMode = "auto";
    this._settings = { ...this._settings, selectedNavigationId: null };
    this._persistTimerCheckpoint(now, true);
  }

  protected _clearPlayerContinuity(): void {
    this._boundaryContinuity = null;
    this._groundExitSinceMs = null;
    this._groundExitObservedAtMs = null;
    this._groundAbsenceEvidence = null;
    this._lastPlayerFlightEvidence = null;
    this._groundContinuitySinceMs = null;
  }

  protected _persistTimerCheckpoint(nowMs: number, force = false): void {
    const store = this._timerCheckpointStore;
    if (!store || this._lifeStartedAtMs === null || (this._phase !== "alive" && this._phase !== "loss-pending")) return;
    if (this._timerEvidenceAtMs === null || this._lifeStartedAtMs > this._timerEvidenceAtMs
      || nowMs - this._timerEvidenceAtMs > SORTIE_RESUME_WINDOW_MS) { store.clear(); return; }
    if (!force && nowMs - this._lastTimerCheckpointAtMs < 1_000) return;
    store.save(Object.freeze({
      lifeStartedAtMs: this._lifeStartedAtMs,
      savedAtMs: this._timerEvidenceAtMs,
      cycleSeconds: this._settings.cycleMinutes * 60,
      lifeIndex: this._lifeIndex,
      phase: this._phase,
      mapSignature: this._timerEvidenceMapSignature,
      aircraft: this._timerEvidenceAircraft,
    }));
    this._lastTimerCheckpointAtMs = nowMs;
  }

  protected _buildTimer(nowMs: number): EditionSnapshot["timer"] {
    if ((this._phase !== "alive" && this._phase !== "loss-pending") || this._lifeStartedAtMs === null) {
      return Object.freeze({ remainingSec: null, progress: 0, cycle: null, lifeIndex: null, cycleMinutes: this._settings.cycleMinutes });
    }
    const cycleSeconds = this._settings.cycleMinutes * 60;
    const elapsedSeconds = Math.max(0, (nowMs - this._lifeStartedAtMs) / 1_000);
    return Object.freeze({
      remainingSec: cycleSeconds - elapsedSeconds % cycleSeconds,
      progress: elapsedSeconds % cycleSeconds / cycleSeconds,
      cycle: Math.floor(elapsedSeconds / cycleSeconds) + 1,
      lifeIndex: this._lifeIndex,
      cycleMinutes: this._settings.cycleMinutes,
    });
  }

  protected _buildContinuityNavigation(current: EditionSnapshot["navigation"]): EditionSnapshot["navigation"] {
    const previous = this._lastSnapshot.navigation;
    if (!previous) return current;
    const items = previous.items.filter((item) => item.kind !== "hostile");
    const target = previous.target && previous.target.kind !== "hostile"
      ? items.find((item) => item.id === previous.target!.id) ?? null
      : null;
    return Object.freeze({
      player: null,
      mapScaleM: current?.mapScaleM ?? previous.mapScaleM,
      items: Object.freeze(items),
      target,
      selectionMode: this._navigationSelectionMode,
    });
  }

  protected _buildFuel(navigation: EditionSnapshot["navigation"], nowMs: number, live: boolean): EditionSnapshot["fuel"] {
    if (!this._edition.capabilities.fuel) return null;
    const locked = navigation?.selectionMode === "locked" && navigation.target?.kind === "airfield"
      && navigation.target.friendly ? navigation.target : null;
    const friendly = locked ?? navigation?.items.filter((item) => item.kind === "airfield" && item.friendly)
      .sort((a, b) => a.distanceKm - b.distanceKm)[0] ?? null;
    return this._fuel.view(nowMs, live, friendly, this._groundTrackEstimate?.valid === true);
  }
  protected _buildNavigation(frame: Official8111Frame, map: ParsedMap, headingDeg: number): EditionSnapshot["navigation"] {
    if (!this._edition.capabilities.zoneNavigation && !this._edition.capabilities.airfieldNavigation) return null;
    const scale = parseMapScale(frame.mapInfo);
    const player = map.player;
    const groundTargets = map.groundTargets ? { groundTargets: Object.freeze(map.groundTargets) } : {};
    if (!player) return Object.freeze({ ...groundTargets, player: null, mapScaleM: scale, items: [], target: null, selectionMode: this._navigationSelectionMode });
    const items = this._navigationObjects(map).filter(item => this._navigationAllowed(item)).map(item => {
      const { distanceKm, bearingDeg } = bearingDistance(player.x, player.y, item.x, item.y, scale);
      return this._decorateNavigation(Object.freeze({ ...item, distanceKm, bearingDeg,
        relativeDeg: normalizeAngle(bearingDeg - headingDeg), selected: item.id === this._settings.selectedNavigationId }));
    }).sort((left, right) => left.distanceKm - right.distanceKm);
    const target = this._selectNavigationTarget(items, frame);
    this._automaticNavigationTargetId = target?.id ?? null;
    this._navigationTargetUpdated(target);
    return Object.freeze({ ...groundTargets, player: Object.freeze({ x: player.x, y: player.y }), mapScaleM: scale,
      ...(this._edition.capabilities.aircraftObservations ? { aircraftObservations: Object.freeze(map.objects.filter(item => item.aircraft).map(item => {
        const { distanceKm, bearingDeg } = bearingDistance(player.x, player.y, item.x, item.y, scale);
        return Object.freeze({ ...item, distanceKm, bearingDeg, relativeDeg: normalizeAngle(bearingDeg - headingDeg), selected: false });
      })) } : {}),
      ...(map.friendlyZones && freshObservation(frame, "mapObjects") ? { friendlyZones: Object.freeze(map.friendlyZones.map(item => {
        const { distanceKm, bearingDeg } = bearingDistance(player.x, player.y, item.x, item.y, scale);
        return Object.freeze({ ...item, distanceKm, bearingDeg, relativeDeg: normalizeAngle(bearingDeg - headingDeg), selected: false });
      })) } : {}),
      ...(map.friendlyAircraft ? { friendlyAircraft: Object.freeze(map.friendlyAircraft) } : {}),
      ...(map.poiLimitExceeded !== undefined ? { poiLimitExceeded: map.poiLimitExceeded } : {}),
      items: Object.freeze(items), target, selectionMode: this._navigationSelectionMode });
  }

  protected _selectNavigationTarget(items: readonly NavigationItem[], _frame: Official8111Frame): NavigationItem | null {
    if (this._navigationSelectionMode === "locked") return items.find(item => item.selected) ?? null;
    if (this._navigationSelectionMode !== "auto") return null;
    return items.find(item => item.id === this._automaticNavigationTargetId)
      ?? items.find(item => Math.abs(item.relativeDeg) <= 45) ?? null;
  }

  protected _navigationObjects(map: ParsedMap): ParsedMap["objects"] { return map.objects; }
  protected _navigationAllowed(item: ParsedMap["objects"][number]): boolean {
    return item.kind === "zone" && this._edition.capabilities.zoneNavigation
      || item.kind === "airfield" && this._edition.capabilities.airfieldNavigation;
  }
  protected _decorateNavigation(item: NavigationItem): NavigationItem { return item; }
  protected _navigationSelected(_item: NavigationItem): void {}
  protected _navigationTargetUpdated(_item: NavigationItem | null): void {}
  protected _parseMap(payload: Official8111Frame["mapObjects"]): ParsedMap {
    return this._edition.capabilities.aircraftObservations ? parseAircraftMap(payload) : parseBasicMap(payload);
  }
  protected _resetExtension(_reason: "map" | "hangar" | "life" | "loss"): void {}
  protected _landingElevation(_point: readonly [number, number], _runway?: RunwayEndpoints): number | null { return null; }
  protected _landingElevationSource(_point: readonly [number, number], _runway?: RunwayEndpoints): "terrain" | "runway" { return "terrain"; }
  private _resetZoneHistory(): void {
    this._zoneHistory.clear();
    this._zoneObservationAt = -Infinity;
    this._friendlyLosses.clear();
  }

  private _observeZones(frame: Official8111Frame, map: ParsedMap, live: boolean): void {
    if (!this._edition.capabilities.zoneNavigation) return;
    for (const [id, until] of this._friendlyLosses) {
      if (frame.sampledAtMs >= until) this._friendlyLosses.delete(id);
    }
    const at = frame.mapObjectsSampledAtMs ?? frame.sampledAtMs;
    if (!live || !map.player || !frame.bridgeReachable || !freshObservation(frame, "mapObjects")
      || map.poiLimitExceeded || (map.friendlyZones?.length ?? 0) > 100) {
      for (const entry of this._zoneHistory.values()) entry.missingSince = undefined;
      return;
    }
    if (at <= this._zoneObservationAt) return;
    if (at - this._zoneObservationAt > 3000) this._zoneHistory.clear();
    this._zoneObservationAt = at;
    const visible = new Set<string>();
    const observe = (zone: ParsedMap["objects"][number]) => {
      visible.add(zone.id);
      this._zoneHistory.set(zone.id, { zone });
    };
    for (const zone of map.friendlyZones ?? []) {
      this._friendlyLosses.delete(zone.id);
      observe(zone);
    }
    if (this._edition.capabilities.zoneCountdown) {
      for (const item of map.objects) if (item.kind === "zone") observe(item);
    }
    const lost: ParsedMap["objects"] = [];
    for (const [id, entry] of this._zoneHistory) {
      if (visible.has(id)) continue;
      entry.missingSince ??= at;
      if (at - entry.missingSince < (entry.zone.friendly ? 1500 : 750)) continue;
      this._zoneHistory.delete(id);
      if (entry.zone.friendly) this._friendlyLosses.set(id, at + 10_000);
      lost.push(entry.zone);
    }
    while (this._zoneHistory.size > 200) this._zoneHistory.delete(this._zoneHistory.keys().next().value!);
    if (!lost.length) return;
    if (this._edition.capabilities.zoneCountdown) this._onZoneLoss(lost, at);
  }

  protected _onZoneLoss(_zones: ParsedMap["objects"], _at: number): void {}
  protected _observeExtension(_frame: Official8111Frame, _map: ParsedMap, _continuity: EditionSnapshot["sortieContinuity"]): void {}
  protected _snapshotExtension(_telemetry: ParsedTelemetry, _navigation: EditionSnapshot["navigation"], _heading: number,
    _continuity: EditionSnapshot["sortieContinuity"]): Pick<EditionSnapshot, "destroyedZones" | "mapGrid" | "markedZones" | "gameChat" | "strikeSelection" | "strike"> {
    return { destroyedZones: [], mapGrid: null, markedZones: [], gameChat: [], strikeSelection: null, strike: null };
  }
  protected _extensionAlerts(_nowMs: number): string[] { return []; }
  protected _extensionCommand(_command: EditionCommand): boolean { return false; }
  protected _afterCommand(_command: EditionCommand): void {}
  protected _captureExtension(): Pick<SortieRestorePoint, "manualPoi" | "strikeTargetPoint"> { return { manualPoi: null, strikeTargetPoint: null }; }
  protected _restoreExtension(_restore: SortieRestorePoint): void {}
}

export function isStrikeTargetMode(value: unknown): value is StrikeTargetMode {
  return value === "auto" || value === "zone" || value === "airfield-module" || value === "poi" || value === "hostile";
}

export function isStrikeAirfieldModule(value: unknown): value is StrikeAirfieldModule {
  return value === "airfield" || value === "storage" || value === "parking" || value === "dwelling";
}

function normalizeTimerCheckpoint(
  value: unknown,
  expectedCycleSeconds: number,
  nowMs: number,
): TimerCheckpoint | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const checkpoint = value as Partial<TimerCheckpoint>;
  if (
    !Number.isFinite(checkpoint.lifeStartedAtMs)
    || !Number.isFinite(checkpoint.savedAtMs)
    || checkpoint.cycleSeconds !== expectedCycleSeconds
    || !Number.isInteger(checkpoint.lifeIndex)
    || checkpoint.lifeIndex! < 1
    || (checkpoint.phase !== "alive" && checkpoint.phase !== "loss-pending")
  ) return null;
  const lifeStartedAtMs = checkpoint.lifeStartedAtMs!;
  const savedAtMs = checkpoint.savedAtMs!;
  if (
    lifeStartedAtMs > savedAtMs
    || savedAtMs > nowMs
    || nowMs - savedAtMs > SORTIE_RESUME_WINDOW_MS
  ) return null;
  return Object.freeze({
    lifeStartedAtMs,
    savedAtMs,
    cycleSeconds: expectedCycleSeconds,
    lifeIndex: checkpoint.lifeIndex!,
    phase: checkpoint.phase,
    ...(typeof checkpoint.mapSignature === "string" && checkpoint.mapSignature.length <= 512 ? { mapSignature: checkpoint.mapSignature } : {}),
    ...(typeof checkpoint.aircraft === "string" && checkpoint.aircraft.length <= 160 ? { aircraft: checkpoint.aircraft } : {}),
  });
}

function normalizeSettings(value: Partial<RuntimeSettings> | null): RuntimeSettings {
  const cycleMinutes = Number.isInteger(value?.cycleMinutes) && value!.cycleMinutes! >= 1 && value!.cycleMinutes! <= 180
    ? value!.cycleMinutes!
    : 15;
  return Object.freeze({
    cycleMinutes,
    checklistItems: normalizeChecklist(value?.checklistItems ?? DEFAULT_CHECKLIST),
    selectedNavigationId: typeof value?.selectedNavigationId === "string" ? value.selectedNavigationId : null,
    selectedWeaponId: typeof value?.selectedWeaponId === "string" ? value.selectedWeaponId : "",
    targetAltitudeM: typeof value?.targetAltitudeM === "number" && Number.isFinite(value.targetAltitudeM)
      ? value.targetAltitudeM
      : 0,
    strikeTargetMode: isStrikeTargetMode(value?.strikeTargetMode) ? value.strikeTargetMode : "auto",
    strikeAirfieldModule: isStrikeAirfieldModule(value?.strikeAirfieldModule)
      ? value.strikeAirfieldModule
      : "airfield",
  });
}

function normalizeChecklist(raw: readonly string[]): readonly string[] {
  const items = raw.map((item) => String(item).trim()).filter(Boolean).slice(0, 8);
  return Object.freeze(items.length ? items : [...DEFAULT_CHECKLIST]);
}

function emptySnapshot(edition: EditionPolicy, settings: RuntimeSettings): EditionSnapshot {
  return Object.freeze({
    edition,
    revision: 0,
    sampledAtMs: 0,
    mapObjectsSampledAtMs: 0,
    mapObjectsFresh: false,
    speedSampledAtMs: null,
    connected: false,
    phase: "idle",
    sortieContinuity: Object.freeze({ state: "live", graceExpiresAtMs: null, resetUndo: null }),
    timer: Object.freeze({ remainingSec: null, progress: 0, cycle: null, lifeIndex: null, cycleMinutes: settings.cycleMinutes }),
    flight: Object.freeze({
      aircraft: "", altitudeM: 0, iasKmh: 0, tasKmh: 0, verticalSpeedMps: 0,
      headingDeg: 0, mach: null, gearPercent: 0, onGround: true,
      overspeed: Object.freeze({ level: "none", ratio: 0, iasLimitKmh: 0, machLimit: 0, matched: false }),
    }),
    navigation: null,
    destroyedZones: Object.freeze([]),
    mapGrid: null,
    markedZones: Object.freeze([]),
    gameChat: Object.freeze([]),
    fuel: null,
    checklist: null,
    strikeSelection: edition.capabilities.strikePrediction
      ? Object.freeze({
          targetMode: settings.strikeTargetMode,
          airfieldModule: settings.strikeAirfieldModule,
          target: null,
        })
      : null,
    strike: null,
    alerts: [],
  });
}

function hasGroundContinuity(
  current: ParsedTelemetry,
  previous: PlayerFlightEvidence | null,
  nowMs: number,
): boolean {
  return current.stateValid && current.onGround && hasRecentGroundEvidence(previous, nowMs);
}

function hasRecentGroundEvidence(previous: PlayerFlightEvidence | null, nowMs: number): boolean {
  if (!previous || Math.abs(nowMs - previous.sampledAtMs) > PLAYER_EVIDENCE_MAX_AGE_MS) return false;
  if (previous.onGround) return true;
  return previous.gearPercent >= LOW_ENERGY_APPROACH_MIN_GEAR_PERCENT
    && previous.iasKmh <= LOW_ENERGY_APPROACH_MAX_IAS_KMH
    && Math.abs(previous.verticalSpeedMps) <= LOW_ENERGY_APPROACH_MAX_VERTICAL_SPEED_MPS;
}

function parseTelemetry(frame: Official8111Frame): ParsedTelemetry {
  const indicators = frame.indicators ?? {};
  const state = frame.state ?? {};
  const aircraft = textField(indicators, ["type", "unit", "aircraft", "aircraft_type", "vehicle", "model", "name"]);
  const iasKmh = numericField(state, ["IAS, km/h", "IAS", "ias"], 0);
  const verticalSpeedMps = numericField(state, ["Vy, m/s", "Vy", "vy", "vertical_speed"], 0);
  const fuelKg = numericField(state, ["Mfuel, kg", "Mfuel", "fuel"], 0);
  const altitudeM = numericField(state, ["H, m", "H", "altitude"], 0);
  const stateValid = state.valid !== false && ["IAS, km/h", "Vy, m/s", "Mfuel, kg", "H, m"].every((key) => finiteValue(state[key]) !== null);
  const indicatorsValid = indicators.valid === true && Boolean(aircraft);
  const heading = optionalNumericField(indicators, ["compass1", "compass", "compass1, deg", "compass, deg"]);
  const gearPercent = numericField(state, ["gear, %", "gear"], 0);
  return {
    aircraft,
    indicatorsValid,
    stateValid,
    iasKmh,
    tasKmh: numericField(state, ["TAS, km/h", "TAS", "tas"], 0),
    tasObserved: numericField(state, ["TAS, km/h", "TAS", "tas"], 0) >= 36,
    verticalSpeedMps,
    altitudeM,
    fuelKg,
    fuel0Kg: numericField(state, ["Mfuel0, kg", "Mfuel0", "fuel0"], 0),
    mach: optionalNumericField(state, ["M", "Mach", "mach", "mach_number"]),
    gearPercent,
    aoaDeg: optionalNumericField(state, ["AoA, deg", "AoA", "aoa"]),
    headingDeg: heading === null ? null : normalizeHeading(heading),
    entityLike: indicatorsValid && stateValid && (fuelKg > 0.1 || Math.abs(iasKmh) > 0.1 || Math.abs(verticalSpeedMps) > 0.1),
    onGround: iasKmh < 40 && Math.abs(verticalSpeedMps) < 2,
  };
}

function freshObservation(frame: Official8111Frame, route: "state" | "indicators" | "mapObjects"): boolean {
  const atMs = frame[`${route}SampledAtMs`];
  return frame.availability[route] && !frame.holdover?.[route]
    && (atMs == null || Math.abs(frame.sampledAtMs - atMs) <= PLAYER_EVIDENCE_MAX_AGE_MS);
}

/** Only current flight data may extend boundary continuity; missing fields are not death. */
function freshAirborneTelemetry(frame: Official8111Frame, telemetry: ParsedTelemetry): boolean {
  return freshObservation(frame, "state") && freshObservation(frame, "indicators")
    && telemetry.entityLike && !telemetry.onGround;
}

function approachingMapBoundary(player: NonNullable<ParsedMap["player"]>, scale: readonly [number, number] | null,
  telemetry: ParsedTelemetry): boolean {
  if (!scale) return false;
  if (player.x <= 0 || player.x >= 1 || player.y <= 0 || player.y >= 1) return true;
  // Use the distance the aircraft can cover within the existing 1.5 s evidence
  // window, not an arbitrary percentage of differently sized maps. dx/dy is a
  // heading vector, not a measured velocity or a server boundary signal.
  const reachM = Math.max(telemetry.tasKmh, telemetry.iasKmh) / 3.6 * PLAYER_EVIDENCE_MAX_AGE_MS / 1_000;
  const directionLength = Math.hypot(player.dx, player.dy);
  if (directionLength === 0) return false;
  const reachX = reachM * Math.abs(player.dx) / directionLength;
  const reachY = reachM * Math.abs(player.dy) / directionLength;
  return player.dx < 0 && player.x * scale[0] <= reachX
    || player.dx > 0 && (1 - player.x) * scale[0] <= reachX
    || player.dy < 0 && player.y * scale[1] <= reachY
    || player.dy > 0 && (1 - player.y) * scale[1] <= reachY;
}

export function parseBasicMap(payload: Official8111Frame["mapObjects"]): ParsedMap {
  const objects = extractObjects(payload);
  const playerRaw = selectPlayerObject(objects);
  const player = playerRaw ? position(playerRaw) : null;
  const parsed: ParsedMap["objects"] = [];
  const friendlyZones: ParsedMap["objects"] = [];
  let zoneIndex = 1;
  let airfieldIndex = 1;
  for (const object of objects) {
    if (object === playerRaw) continue;
    const officialIcon = textField(object, ["icon"]);
    if (isAirfield(object)) {
      const resolved = runwayCenter(object) ?? position(object);
      if (!resolved || resolved.x < 0 || resolved.x > 1 || resolved.y < 0 || resolved.y > 1) continue;
      const number = airfieldIndex++;
      parsed.push({ id: `airfield_${number}`, kind: "airfield", label: `机场 ${number}`, x: resolved.x, y: resolved.y, friendly: isFriendly(object), hostile: isHostile(object), ...(officialIcon ? { officialIcon } : {}) });
      const endpoints = runwayEndpoints(object);
      if (endpoints) {
        const item = parsed.at(-1)!;
        item.runwayStart = endpoints.start;
        item.runwayEnd = endpoints.end;
      }
      continue;
    }
    const point = position(object);
    if (!point || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) continue;
    const defending = [object.type, officialIcon].some(value => lowerText(value).replace(/[ _]/g, "") === "defendingpoint");
    if (defending || isZone(object) && isFriendly(object)) {
      friendlyZones.push({ id: `defense_${point.x.toFixed(4)}_${point.y.toFixed(4)}`, kind: "zone",
        label: "己方战区", x: point.x, y: point.y, friendly: true, hostile: false });
    } else if (isZone(object)) {
      parsed.push({ id: `zone_${point.x.toFixed(4)}_${point.y.toFixed(4)}`, kind: "zone", label: `战区 ${zoneIndex++}`, x: point.x, y: point.y, friendly: false, hostile: true, ...(officialIcon ? { officialIcon } : {}) });
    }
  }
  return {
    player: player ? { ...player, dx: numericField(playerRaw!, ["dx", "DX", "vel_x", "vx"], 0), dy: numericField(playerRaw!, ["dy", "DY", "vel_y", "vy"], 0) } : null,
    objects: parsed,
    ...(friendlyZones.length ? { friendlyZones } : {}),
    objectCount: objects.length,
  };
}

/** Aircraft observations do not enable POIs, tactical coordinates or navigation selection. */
export function parseAircraftMap(payload: Official8111Frame["mapObjects"]): ParsedMap {
  const basic = parseBasicMap(payload), objects = extractObjects(payload);
  const playerRaw = selectPlayerObject(objects);
  const friendlyAircraft: NonNullable<ParsedMap["friendlyAircraft"]> = [];
  let hostileIndex = 1;
  for (const object of objects) {
    if (object === playerRaw || !isAircraft(object) || isMapFeature(object)) continue;
    const point = position(object);
    if (!point || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) continue;
    const officialIcon = textField(object, ["icon"]);
    const dx = optionalNumericField(object, ["dx", "DX", "vel_x", "vx"]);
    const dy = optionalNumericField(object, ["dy", "DY", "vel_y", "vy"]);
    const observation = { ...point, ...(officialIcon ? { officialIcon } : {}),
      ...(dx === null ? {} : { dx }), ...(dy === null ? {} : { dy }) };
    if (isFriendly(object) && !isHostile(object)) friendlyAircraft.push(observation);
    else if (isHostile(object)) {
      const fallbackId = hostileIndex++;
      basic.objects.push({ ...observation,
        id: `hostile_${textField(object, ["id", "uid", "unit_id", "object_id"]) || fallbackId}`,
        kind: "hostile", label: textField(object, ["name", "label", "icon"]) || "敌方单位",
        friendly: false, hostile: true, aircraft: true });
    }
  }
  return { ...basic, friendlyAircraft };
}

export function extractObjects(payload: Official8111Frame["mapObjects"]): Record<string, unknown>[] {
  if (Array.isArray(payload)) return payload.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)));
  if (!payload || typeof payload !== "object") return [];
  const record = payload as Readonly<Record<string, unknown>>;
  for (const key of ["objects", "map_objects", "items", "data"]) {
    const value = record[key];
    if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)));
  }
  return [];
}

export function selectPlayerObject(objects: Record<string, unknown>[]): Record<string, unknown> | null {
  const ranked = objects.map((object, index) => ({ object, index, rank: playerRank(object) })).filter((item) => item.rank > 0);
  for (const rank of [3, 2]) {
    const found = ranked.find((item) => item.rank === rank);
    if (found) return found.object;
  }
  const fallback = ranked.filter((item) => item.rank === 1);
  return fallback.length === 1 ? fallback[0]!.object : null;
}

function playerRank(object: Record<string, unknown>): number {
  if (["is_player", "player", "is_self", "self"].some((key) => object[key] === true)) return 3;
  const type = lowerText(object.type);
  if (type === "player" || type === "player_aircraft") return 3;
  const icon = lowerText(object.icon);
  const name = lowerText(object.name ?? object.label);
  const playerLike = isAircraft(object) && (icon === "player" || name === "player" || icon.includes("player"));
  return playerLike ? (isYellowOrGold(object) ? 2 : 1) : 0;
}

export function isAircraft(object: Record<string, unknown>): boolean {
  const type = lowerText(object.type);
  // The object type takes precedence over its map symbol. Neither identifies AI ownership.
  if (type) return ["aircraft", "plane", "player", "player_aircraft"].includes(type);
  const icon = lowerText(object.icon);
  return ["fighter", "assault", "bomber", "helicopter"].includes(icon);
}

export function isAirfield(object: Record<string, unknown>): boolean {
  return ["airfield", "airport", "runway"].includes(lowerText(object.type))
    || ["airfield", "airport", "runway"].includes(lowerText(object.icon));
}

export function isZone(object: Record<string, unknown>): boolean {
  const type = lowerText(object.type);
  const icon = lowerText(object.icon);
  return ["bombing_point", "bombingpoint", "bombing point", "bomb_target", "bomb_target_point"].includes(type)
    || icon.includes("bombing") || icon.includes("bomb_target");
}

export function isMapFeature(object: Record<string, unknown>): boolean {
  const type = lowerText(object.type);
  const icon = lowerText(object.icon);
  return isAirfield(object) || isZone(object) || type === "point_of_interest"
    || ["capture_zone", "defending_point", "spawn_point", "waypoint"].some((token) => type.includes(token) || icon.includes(token));
}

export function isFriendly(object: Record<string, unknown>): boolean {
  const side = lowerText(object.side ?? object.team ?? object.army);
  if (["friendly", "ally", "allied", "blue", "team_a", "1"].includes(side)) return true;
  if (["enemy", "hostile", "red", "team_b", "2"].includes(side)) return false;
  const color = lowerText(object.color);
  if (color.includes("blue") || color === "#0000ff" || color === "0x0000ff") return true;
  const channels = officialColorChannels(object);
  return channels !== null && channels[2] - channels[0] >= 48 && channels[2] - channels[1] >= 48;
}

export function isHostile(object: Record<string, unknown>): boolean {
  const side = lowerText(object.side ?? object.team ?? object.army);
  if (["enemy", "hostile", "red", "team_b", "2"].includes(side)) return true;
  if (["friendly", "ally", "allied", "blue", "team_a", "1"].includes(side)) return false;
  if (lowerText(object.color).includes("red")) return true;
  const channels = officialColorChannels(object);
  return channels !== null && channels[0] - channels[1] >= 48 && channels[0] - channels[2] >= 48;
}

function officialColorChannels(object: Record<string, unknown>): readonly [number, number, number] | null {
  const vector = object["color[]"];
  if (
    Array.isArray(vector)
    && vector.length >= 3
    && vector.slice(0, 3).every((value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 255)
  ) return [vector[0] as number, vector[1] as number, vector[2] as number];
  const color = lowerText(object.color).replace(/^0x/, "#");
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  return match
    ? [Number.parseInt(match[1]!, 16), Number.parseInt(match[2]!, 16), Number.parseInt(match[3]!, 16)]
    : null;
}

function isYellowOrGold(object: Record<string, unknown>): boolean {
  const color = lowerText(object.color);
  return color.includes("yellow") || color.includes("gold") || color.includes("amber");
}

export function position(object: Record<string, unknown>): { x: number; y: number } | null {
  const x = optionalNumericField(object, ["x", "X", "pos_x", "position_x"]);
  const y = optionalNumericField(object, ["y", "Y", "pos_y", "position_y"]);
  return x === null || y === null ? null : { x, y };
}

function runwayCenter(object: Record<string, unknown>): { x: number; y: number } | null {
  const sx = optionalNumericField(object, ["sx", "start_x", "runway_start_x"]);
  const sy = optionalNumericField(object, ["sy", "start_y", "runway_start_y"]);
  const ex = optionalNumericField(object, ["ex", "end_x", "runway_end_x"]);
  const ey = optionalNumericField(object, ["ey", "end_y", "runway_end_y"]);
  return sx === null || sy === null || ex === null || ey === null ? null : { x: (sx + ex) / 2, y: (sy + ey) / 2 };
}

function runwayEndpoints(object: Record<string, unknown>): {
  start: readonly [number, number];
  end: readonly [number, number];
} | null {
  const sx = optionalNumericField(object, ["sx", "start_x", "runway_start_x"]);
  const sy = optionalNumericField(object, ["sy", "start_y", "runway_start_y"]);
  const ex = optionalNumericField(object, ["ex", "end_x", "runway_end_x"]);
  const ey = optionalNumericField(object, ["ey", "end_y", "runway_end_y"]);
  return sx === null || sy === null || ex === null || ey === null
    ? null
    : { start: Object.freeze([sx, sy]), end: Object.freeze([ex, ey]) };
}

function parseMapScale(mapInfo: Readonly<Record<string, unknown>> | null): readonly [number, number] | null {
  const normalized = normalizeOfficialMapInfo(mapInfo);
  if (!normalized) return null;
  const x = normalized.maximum[0] - normalized.minimum[0];
  const y = normalized.maximum[1] - normalized.minimum[1];
  return x > 1e-6 && y > 1e-6 ? Object.freeze([x, y]) : null;
}

export function bearingDistance(px: number, py: number, tx: number, ty: number, scale: readonly [number, number] | null): { distanceKm: number; bearingDeg: number } {
  const dx = tx - px;
  const dy = ty - py;
  const dxM = scale ? dx * scale[0] : dx * 100_000;
  const dyM = scale ? dy * scale[1] : dy * 100_000;
  return { distanceKm: Math.hypot(dxM, dyM) / 1_000, bearingDeg: normalizeHeading(Math.atan2(dxM, -dyM) * 180 / Math.PI) };
}

function mapHeading(player: ParsedMap["player"]): number {
  if (!player || Math.hypot(player.dx, player.dy) <= 1e-9) return 0;
  return normalizeHeading(Math.atan2(player.dx, -player.dy) * 180 / Math.PI);
}

function evaluateOverspeed(aircraft: string, iasKmh: number, mach: number | null, catalog: AircraftParameters | null, sweep: number | null, flapsPercent: number | null): EditionSnapshot["flight"]["overspeed"] {
  const limit = catalog?.speed(aircraft, sweep);
  let iasLimit = finiteValue(limit?.ias) ?? 0;
  let iasLimitSource: "airframe" | "flaps" | null = iasLimit > 0 ? "airframe" : null;
  const flapLimit = landingFlapReference(catalog?.landing(aircraft), flapsPercent, iasKmh, "unknown").limitIasKmh;
  if (flapLimit !== null && (iasLimit <= 0 || flapLimit < iasLimit)) {
    iasLimit = flapLimit;
    iasLimitSource = "flaps";
  }
  const machLimit = finiteValue(limit?.mach) ?? 0;
  const ratio = iasLimit > 0 ? Math.max(0, iasKmh / iasLimit) : 0;
  const machRatio = mach !== null && machLimit > 0 ? mach / machLimit : 0;
  // Source limit crossing, not a prediction of the native stochastic break.
  // See war-thunder-native-speed-damage-2026-09-19.md.
  const level = speedWarningLevel(Math.max(ratio, machRatio));
  return Object.freeze({ level, ratio, iasLimitKmh: iasLimit, iasLimitSource, machLimit,
    matched: Boolean(limit) || flapLimit !== null, estimated: limit?.estimated ?? false });
}

function numericField(record: Readonly<Record<string, unknown>>, keys: readonly string[], fallback: number): number {
  return optionalNumericField(record, keys) ?? fallback;
}

export function optionalNumericField(record: Readonly<Record<string, unknown>>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = finiteValue(record[key]);
    if (value !== null) return value;
  }
  return null;
}

function finiteValue(raw: unknown): number | null {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) raw = (raw as Record<string, unknown>).value;
  else if (Array.isArray(raw)) raw = raw[0];
  const value = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : Number.NaN;
  return Number.isFinite(value) ? value : null;
}

export function textField(record: Readonly<Record<string, unknown>>, keys: readonly string[]): string {
  for (const key of keys) {
    const value = lowerableText(record[key]);
    if (value) return value;
  }
  return "";
}

export function lowerText(value: unknown): string { return lowerableText(value).toLowerCase(); }

function lowerableText(raw: unknown): string {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) raw = (raw as Record<string, unknown>).value;
  else if (Array.isArray(raw)) raw = raw[0];
  return String(raw ?? "").trim();
}

function normalizeHeading(value: number): number { return (value % 360 + 360) % 360; }
export function normalizeAngle(value: number): number { return ((value + 180) % 360 + 360) % 360 - 180; }
