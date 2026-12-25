import type { GuidedEnvelope } from "./contracts";
import type { AirfieldModuleArea, BombingWindow, MatchedMissionArea, OfficialMapGrid, OfficialChatMessage, MarkedZoneMarker, TargetAreaProjection } from "./extension-types";
import type { EditionPolicy } from "./edition-policy";
import type { FuelSnapshot } from "./fuel-management";
import type { SortieResetReason } from "./sortie-recovery";
import type { LandingSettings, LandingSnapshot } from "./landing-assist";
import type { TerrainPreviewRequest, TerrainPreviewMesh, TerrainAwarenessSnapshot } from "./extension-types";

export type RuntimePhase = "idle" | "hangar" | "arming" | "alive" | "loss-pending" | "wait-next";
export type StrikeTargetMode = "auto" | "zone" | "airfield-module" | "poi" | "hostile";
export type StrikeAirfieldModule = "airfield" | "storage" | "parking" | "dwelling";
export type NavigationSelectionMode = "auto" | "locked" | "paused";

export interface RuntimeSettings {
  readonly cycleMinutes: number;
  readonly checklistItems: readonly string[];
  readonly selectedNavigationId: string | null;
  readonly selectedWeaponId: string;
  readonly targetAltitudeM: number;
  readonly strikeTargetMode: StrikeTargetMode;
  readonly strikeAirfieldModule: StrikeAirfieldModule;
}

export interface RuntimeSettingsStore {
  load(): Partial<RuntimeSettings> | null;
  save(settings: RuntimeSettings): void;
}

export interface TimerPresentationState {
  readonly active: boolean;
  readonly elapsed_sec: number;
  readonly cycle_seconds: number;
  readonly life_index: number;
}

export interface TimerCheckpoint {
  readonly lifeStartedAtMs: number;
  readonly savedAtMs: number;
  readonly cycleSeconds: number;
  readonly lifeIndex: number;
  readonly phase: "alive" | "loss-pending";
  readonly mapSignature?: string;
  readonly aircraft?: string;
}

export interface TimerCheckpointStore {
  load(): unknown;
  save(checkpoint: TimerCheckpoint): void;
  clear(): void;
}

export interface RealtimeSolverPort {
  terrainCorridor?(request: import("./landing-terrain-types").LandingCorridorRequest): Promise<import("./landing-terrain-types").LandingTerrainCorridor | null>;
  terrainPreview?(request: TerrainPreviewRequest): Promise<TerrainPreviewMesh | null>;
  readonly terrainReady?: boolean;
  readonly terrainGeneration?: number;
  solveWeaponEnvelope(weaponId: string, state: {
    altitudeM: number;
    horizontalSpeedMps: number;
    verticalSpeedMps: number;
    targetAltitudeM: number;
    targetAltitudeSource?: "terrain" | "manual";
    atmosphereDatumM: number;
    seaLevelDensityKgM3: number;
    fighterMach?: number;
    aspectCosine?: number;
    initialAoaDeg?: number;
    terrainRay?: {
      readonly from: readonly [number, number];
      readonly to: readonly [number, number];
    };
  }): Promise<GuidedEnvelope>;
  terrainAltitudeAt?(x: number, y: number, runway?: import("./contracts").RunwayEndpoints): Promise<{
    readonly airportAltitudeM?: number | null;
    readonly altitudeM: number | null;
    readonly altitudeDatumM: number | null;
    readonly bombingArea?: MatchedMissionArea | null;
  }>;
}

/** Display-only friendly aircraft; never a navigation or weapon target. */
export interface FriendlyAircraft {
  readonly x: number;
  readonly y: number;
  readonly officialIcon?: string;
  readonly dx?: number;
  readonly dy?: number;
}

export interface GroundTargetObservation {
  readonly x: number;
  readonly y: number;
  readonly friendly: boolean;
  readonly hostile: boolean;
  readonly officialIcon?: string;
}

export interface NavigationItem {
  readonly id: string;
  readonly kind: "zone" | "airfield" | "poi" | "traceback" | "hostile";
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly distanceKm: number;
  readonly bearingDeg: number;
  readonly relativeDeg: number;
  readonly friendly: boolean;
  readonly hostile: boolean;
  readonly aircraft?: boolean;
  readonly officialIcon?: string;
  readonly selected: boolean;
  readonly dx?: number;
  readonly dy?: number;
  readonly runwayStart?: readonly [number, number];
  readonly runwayEnd?: readonly [number, number];
  readonly grid?: string;
}

export interface DestroyedZoneMarker {
  readonly id: string;
  readonly label: "战区已被摧毁" | "己方战区已被摧毁";
  readonly friendly?: boolean;
  readonly x: number;
  readonly y: number;
  readonly expiresAtMs: number;
}

export interface GuidedCcrpEstimate {
  readonly status: "approaching" | "in-window" | "passed" | "off-axis" | "maneuver";
  readonly minRangeM: number;
  readonly maxRangeM: number;
  readonly timeToWindowS: number;
  readonly referenceTimeToReleaseS: number;
  readonly remainingS: number | null;
  readonly totalS: number;
}

export interface EditionSnapshot {
  readonly edition: EditionPolicy;
  readonly revision: number;
  readonly sampledAtMs: number;
  readonly receivedAtMs?: number;
  readonly mapObjectsSampledAtMs?: number;
  /** True only when the latest acquisition succeeded, never a Holdover replay. */
  readonly mapObjectsFresh?: boolean;
  readonly mapDataMissing?: boolean;
  readonly friendlyZoneNotice?: string;
  /** Valid non-held state/indicator speed observation, independent of the map. */
  readonly altitudeSampledAtMs?: number | null;
  readonly speedSampledAtMs?: number | null;
  readonly connected: boolean;
  readonly weaponRelease?: {
    readonly machLimits: readonly (number | null)[] | null;
    readonly mach: number | null;
    readonly tasKmh: number | null;
  } | null;
  readonly phase: RuntimePhase;
  readonly sortieContinuity: {
    readonly state: "live" | "partial-data" | "no-data-grace" | "reset-cancelled" | "reset-undo";
    readonly graceExpiresAtMs: number | null;
    readonly resetUndo: {
      readonly reason: SortieResetReason;
      readonly expiresAtMs: number;
    } | null;
  };
  readonly timer: {
    /** Presentation revision distinguishes reset/restore from the same second. */
    readonly cueIdentity?: string;
    readonly remainingSec: number | null;
    readonly progress: number;
    readonly cycle: number | null;
    readonly lifeIndex: number | null;
    readonly cycleMinutes: number;
  };
  readonly flight: {
    readonly aircraft: string;
    readonly altitudeM: number;
    readonly iasKmh: number;
    readonly tasKmh: number;
    readonly tasObserved?: boolean;
    readonly verticalSpeedMps: number;
    readonly headingDeg: number;
    readonly mach: number | null;
    readonly gearPercent: number;
    readonly onGround: boolean;
    readonly overspeed: {
      readonly level: "none" | "caution" | "warning" | "critical";
      readonly ratio: number;
      readonly iasLimitKmh: number;
      readonly iasLimitSource?: "airframe" | "flaps" | null;
      readonly machLimit: number;
      readonly matched: boolean;
      readonly estimated?: boolean;
    };
  };
  readonly navigation: {
    readonly player: { readonly x: number; readonly y: number } | null;
    readonly mapScaleM: readonly [number, number] | null;
    readonly items: readonly NavigationItem[];
    readonly friendlyAircraft?: readonly FriendlyAircraft[];
    readonly friendlyZones?: readonly NavigationItem[];
    /** Official aircraft observations for Air Realistic, independent of selectable navigation. */
    readonly aircraftObservations?: readonly NavigationItem[];
    /** Current official ground units; presentation only, never automatic strike targets. */
    readonly groundTargets?: readonly GroundTargetObservation[];
    readonly poiLimitExceeded?: boolean;
    readonly target: NavigationItem | null;
    readonly selectionMode: NavigationSelectionMode;
  } | null;
  readonly destroyedZones: readonly DestroyedZoneMarker[];
  readonly mapGrid: OfficialMapGrid | null;
  readonly markedZones: readonly MarkedZoneMarker[];
  readonly gameChat: readonly OfficialChatMessage[];
  /** Display-only target silhouette, available independently of a strike solve. */
  readonly targetArea?: TargetAreaProjection | null;
  readonly terrainAwareness?: TerrainAwarenessSnapshot | null;
  readonly fuel: FuelSnapshot | null;
  readonly landing?: LandingSnapshot | null;
  readonly checklist: {
    readonly items: readonly string[];
    readonly checked: readonly boolean[];
  } | null;
  readonly strikeSelection: {
    readonly targetMode: StrikeTargetMode;
    readonly effectiveTargetMode?: Exclude<StrikeTargetMode, "auto">;
    readonly airfieldModule: StrikeAirfieldModule;
    readonly target: {
      readonly id: string;
      readonly kind: "zone" | "poi" | "airfield_module" | "hostile";
      readonly label: string;
      readonly x: number;
      readonly y: number;
      readonly distanceKm: number;
      readonly bearingDeg: number;
      readonly relativeDeg: number;
      readonly dx?: number;
      readonly dy?: number;
      readonly area?: AirfieldModuleArea;
    } | null;
  } | null;
  readonly strike: {
    readonly weaponId: string;
    readonly targetAltitudeM: number;
    readonly envelope: GuidedEnvelope | null;
    readonly status: "ready" | "unavailable" | "disabled";
    readonly reason: string;
    readonly targetDistanceM: number;
    readonly timeToWindowS: number;
    /** Signed target-center projection time; display only, never release authorization. */
    readonly referenceTimeToReleaseS?: number | null;
    /** Observed horizontal ground speed used by the release calculation. */
    readonly groundSpeedMps?: number;
    readonly targetRelativeDeg?: number;
    readonly bombingWindow?: BombingWindow | null;
    readonly guidedEstimate?: GuidedCcrpEstimate | null;
    readonly releaseStatus: "ready" | "approaching" | "too-far" | "passed" | "off-axis" | "reference-only" | "unavailable";
  } | null;
  readonly alerts: readonly string[];
}

export type EditionCommand =
  | { readonly type: "landing.configure"; readonly landing: LandingSettings }
  | { readonly type: "timer.reset" }
  | { readonly type: "timer.set-cycle"; readonly minutes: number }
  | { readonly type: "navigation.select"; readonly targetId: string | null }
  | { readonly type: "navigation.clear-selection" }
  | { readonly type: "navigation.resume-auto" }
  | { readonly type: "navigation.set-poi"; readonly x: number; readonly y: number }
  | { readonly type: "navigation.clear-poi" }
  | { readonly type: "checklist.set"; readonly items: readonly string[] }
  | { readonly type: "checklist.toggle"; readonly index: number }
  | { readonly type: "strike.select-weapon"; readonly weaponId: string }
  | { readonly type: "strike.set-target-mode"; readonly mode: StrikeTargetMode }
  | { readonly type: "strike.select-airfield"; readonly airfieldId: string }
  | { readonly type: "strike.set-airfield-module"; readonly module: StrikeAirfieldModule }
  | { readonly type: "strike.set-target-altitude"; readonly altitudeM: number }
  | {
      readonly type: "strike.set-target-point";
      readonly x: number;
      readonly y: number;
      readonly label: string;
      readonly area?: AirfieldModuleArea;
    }
  | { readonly type: "strike.clear-target-point" }
  | { readonly type: "sortie.undo-reset" };

export interface ParsedTelemetry {
  aircraft: string;
  indicatorsValid: boolean;
  stateValid: boolean;
  iasKmh: number;
  tasKmh: number;
  tasObserved: boolean;
  verticalSpeedMps: number;
  altitudeM: number;
  fuelKg: number;
  fuel0Kg: number;
  mach: number | null;
  gearPercent: number;
  aoaDeg: number | null;
  headingDeg: number | null;
  entityLike: boolean;
  onGround: boolean;
}

export interface ParsedMap {
  poiLimitExceeded?: boolean;
  groundTargets?: GroundTargetObservation[];
  friendlyAircraft?: FriendlyAircraft[];
  friendlyZones?: ParsedMap["objects"];
  player: { x: number; y: number; dx: number; dy: number } | null;
  objects: Array<{
    id: string;
    kind: "zone" | "airfield" | "poi" | "traceback" | "hostile";
    label: string;
    x: number;
    y: number;
    friendly: boolean;
    hostile: boolean;
    aircraft?: boolean;
    officialIcon?: string;
    dx?: number;
    dy?: number;
    runwayStart?: readonly [number, number];
    runwayEnd?: readonly [number, number];
  }>;
  objectCount: number;
}

export interface PlayerFlightEvidence {
  readonly sampledAtMs: number;
  readonly iasKmh: number;
  readonly verticalSpeedMps: number;
  readonly gearPercent: number;
  readonly onGround: boolean;
}
