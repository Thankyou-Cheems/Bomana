import { airTerrainAlert } from "./air-realistic-model";
import type { EditionSnapshot } from "./runtime-types";
import { soundClip, timerSound, type SoundClip, type SoundCueKind, type SoundCuePreset } from "./sound-cue-design";

export type { SoundCuePreset } from "./sound-cue-design";

export interface SoundCuePreferences {
  readonly masterEnabled: boolean;
  readonly timerEnabled: boolean;
  readonly timerPreset: SoundCuePreset;
  readonly zoneDestroyedEnabled: boolean;
  readonly zoneDestroyedPreset: SoundCuePreset;
}

export const DEFAULT_SOUND_CUE_PREFERENCES: SoundCuePreferences = Object.freeze({
  masterEnabled: true,
  timerEnabled: true,
  timerPreset: "classic",
  zoneDestroyedEnabled: true,
  zoneDestroyedPreset: "classic",
});

type SoundCueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const SOUND_CUE_KEY = "bomana:sound-cues:v1";
const PRESET_CODES: Readonly<Record<SoundCuePreset, string>> = Object.freeze({ classic: "c", chime: "h", low: "l" });
const CODE_PRESETS: Readonly<Record<string, SoundCuePreset>> = Object.freeze({ c: "classic", h: "chime", l: "low" });

export class SoundCuePreferencesStore {
  readonly #storage: SoundCueStorage;

  constructor(storage: SoundCueStorage = localStorage) { this.#storage = storage; }

  load(): SoundCuePreferences {
    try {
      const raw = this.#storage.getItem(SOUND_CUE_KEY);
      return normalizeSoundCuePreferences(raw ? JSON.parse(raw) : null);
    } catch {
      return DEFAULT_SOUND_CUE_PREFERENCES;
    }
  }

  save(preferences: SoundCuePreferences): void {
    try {
      this.#storage.setItem(SOUND_CUE_KEY, JSON.stringify(normalizeSoundCuePreferences(preferences)));
    } catch {
      // Sound remains available for this page even when browser storage is unavailable.
    }
  }
}

export function encodeSoundCuePreferences(preferences: SoundCuePreferences): string {
  const value = normalizeSoundCuePreferences(preferences);
  return [
    "1",
    value.masterEnabled ? "1" : "0",
    value.timerEnabled ? "1" : "0",
    PRESET_CODES[value.timerPreset],
    value.zoneDestroyedEnabled ? "1" : "0",
    PRESET_CODES[value.zoneDestroyedPreset],
  ].join(".");
}

export function decodeSoundCuePreferences(value: string): SoundCuePreferences | null {
  const match = /^1\.([01])\.([01])\.([chl])\.([01])\.([chl])$/.exec(value);
  if (!match) return null;
  return Object.freeze({
    masterEnabled: match[1] === "1",
    timerEnabled: match[2] === "1",
    timerPreset: CODE_PRESETS[match[3]!]!,
    zoneDestroyedEnabled: match[4] === "1",
    zoneDestroyedPreset: CODE_PRESETS[match[5]!]!,
  });
}

export class SoundCues {
  #context: AudioContext | null = null;
  #preferences: SoundCuePreferences;
  #lastTimerSecond: number | null = null;
  #timerIdentity = "";
  #playedThresholds = new Set<number>();
  readonly #statusListeners = new Set<() => void>();
  #lastOverspeedAtMs = Number.NEGATIVE_INFINITY;
  #lastOverspeedCritical = false;
  #critical = false;
  #lastTerrainAtMs = Number.NEGATIVE_INFINITY;
  #lastTerrainUrgent = false;
  #knownDestroyedZones = new Set<string>();
  #airRealistic = false;
  readonly #voices = new Map<AudioBufferSourceNode, { kind: SoundCueKind; preview: boolean; gain: GainNode }>();

  constructor(preferences: Partial<SoundCuePreferences> | null = null) {
    this.#preferences = normalizeSoundCuePreferences(preferences);
  }

  get enabled(): boolean { return this.#preferences.masterEnabled; }
  get preferences(): SoundCuePreferences { return this.#preferences; }
  get ready(): boolean { return this.#context?.state === "running"; }
  close(): void {
    this.#stopVoices(() => true);
    const context = this.#context;
    this.#context = null;
    this.#statusListeners.clear();
    if (context && context.state !== "closed") {
      context.onstatechange = null;
      void context.close().catch(() => {});
    }
  }
  observeStatus(listener: () => void): () => void {
    this.#statusListeners.add(listener); listener();
    return () => { this.#statusListeners.delete(listener); };
  }
  #notifyStatus(): void { for (const listener of this.#statusListeners) listener(); }

  async enable(): Promise<void> {
    if (!this.#context || this.#context.state === "closed") {
      this.#context = new AudioContext();
      this.#context.onstatechange = () => {
        if (!this.ready) this.#stopVoices(() => true);
        this.#notifyStatus();
      };
    }
    try {
      if (!this.ready) await this.#context.resume();
    } finally { this.#notifyStatus(); }
  }
  async recover(): Promise<void> { if (this.#context) await this.enable(); }

  configure(preferences: SoundCuePreferences): SoundCuePreferences {
    this.#preferences = normalizeSoundCuePreferences(preferences);
    this.#stopVoices(kind => !this.enabled || kind === "timer" && !this.#preferences.timerEnabled
      || kind === "zone-destroyed" && !this.#preferences.zoneDestroyedEnabled);
    this.#notifyStatus();
    return this.#preferences;
  }

  toggle(): boolean {
    this.#preferences = Object.freeze({ ...this.#preferences, masterEnabled: !this.#preferences.masterEnabled });
    this.#notifyStatus();
    if (!this.enabled) this.#stopVoices(() => true);
    return this.#preferences.masterEnabled;
  }

  preview(kind: SoundCueKind, preset: SoundCuePreset, critical = false): void {
    if (!this.enabled || this.alarmActive || !this.ready || (this.#airRealistic && kind !== "overspeed" && kind !== "terrain")) return;
    this.#stopVoices((_, preview) => preview, true);
    if (kind === "timer") {
      for (const [seconds, delay] of [[30, 0], [5, .48], [1, .84]] as const) {
        const { clip, pitch } = timerSound(seconds);
        this.#playCue(clip, preset, { pitch, delay, preview: true });
      }
    } else this.#playCue(critical && kind === "overspeed" ? "critical" : kind, preset, { preview: true });
  }

  get alarmActive(): boolean {
    return this.#critical || [...this.#voices.values()].some(v => (v.kind === "overspeed" || v.kind === "terrain") && !v.preview);
  }

  get airRealistic(): boolean { return this.#airRealistic; }

  setAirRealistic(enabled: boolean): void {
    if (enabled === this.#airRealistic) return;
    this.#airRealistic = enabled;
    this.#lastTerrainAtMs = Number.NEGATIVE_INFINITY;
    this.#lastTerrainUrgent = false;
    this.#stopVoices(kind => kind === "terrain");
    if (enabled) {
      this.#stopVoices(kind => kind === "timer" || kind === "zone-destroyed");
    }
    this.#notifyStatus();
  }

  updateTerrain(snapshot: EditionSnapshot, elapsedMs = 0): boolean {
    if (!this.#airRealistic || !this.enabled || !this.ready) return false;
    const eta = airTerrainAlert(snapshot, elapsedMs)?.eta;
    if (eta == null || eta > 7) return false;
    const urgent = eta <= 4;
    if (!urgent && snapshot.flight.overspeed.level === "critical") return false;
    const gap = snapshot.sampledAtMs - this.#lastTerrainAtMs;
    const interval = urgent ? (eta <= 2 ? 800 : 1350) : 3200;
    if (gap < 0 || gap >= interval || (urgent && !this.#lastTerrainUrgent && gap >= 500)) {
      this.#lastTerrainAtMs = snapshot.sampledAtMs;
      this.#lastTerrainUrgent = urgent;
      this.#stopVoices((kind, preview) => preview || kind === "terrain" || kind === "overspeed", true);
      this.#playCue("terrain", "classic", { pitch: urgent ? 1.13 : 1, volume: urgent ? 1 : .78 });
    }
    return urgent || snapshot.sampledAtMs - this.#lastTerrainAtMs < 450;
  }

  update(snapshot: EditionSnapshot, airRealistic = this.#airRealistic): void {
    this.setAirRealistic(airRealistic);
    const remaining = snapshot.timer.remainingSec === null ? null : Math.ceil(snapshot.timer.remainingSec);
    const identity = `${snapshot.timer.cueIdentity ?? snapshot.timer.lifeIndex ?? ""}:${snapshot.timer.cycle ?? ""}`;
    if (identity !== this.#timerIdentity) {
      this.#timerIdentity = identity; this.#lastTimerSecond = null; this.#playedThresholds.clear();
    }
    const thresholds = [30, 20, 10, 5, 4, 3, 2, 1];
    const crossed = remaining === null ? [] : thresholds.filter(threshold => !this.#playedThresholds.has(threshold)
      && (remaining === threshold || this.#lastTimerSecond !== null
        && this.#lastTimerSecond > threshold && remaining < threshold));
    // Coalesce skipped thresholds into one current warning; never replay a burst
    // after background suspension, or consume the same threshold twice.
    const warn = crossed.length > 0 && remaining !== null && remaining > 0
      && (this.#lastTimerSecond === null || this.#lastTimerSecond - remaining <= 3);
    for (const threshold of crossed) this.#playedThresholds.add(threshold);
    const destroyedZoneIds = new Set(snapshot.destroyedZones.map((zone) => zone.id));
    const newlyDestroyed = [...destroyedZoneIds].some((id) => !this.#knownDestroyedZones.has(id));
    const level = snapshot.flight.overspeed.level;
    const critical = level === "critical";
    if (critical !== this.#critical) {
      this.#critical = critical;
      this.#notifyStatus();
    }
    if (this.enabled && this.ready) {
      const timer = !critical && !airRealistic && this.#preferences.timerEnabled && warn && remaining !== this.#lastTimerSecond;
      const zone = !critical && !airRealistic && this.#preferences.zoneDestroyedEnabled && newlyDestroyed;
      const interval = critical ? 1100 : level === "warning" ? 2200 : 0;
      const terrainPriority = this.updateTerrain(snapshot);
      const alarm = !terrainPriority && interval > 0 && ((critical && !this.#lastOverspeedCritical)
        || snapshot.sampledAtMs - this.#lastOverspeedAtMs >= interval);
      if (alarm || timer || zone || critical) {
        this.#stopVoices((kind, preview) => preview || (critical && kind !== "overspeed" && kind !== "terrain") || (alarm && kind === "overspeed"), true);
      }
      if (alarm) {
        this.#lastOverspeedAtMs = snapshot.sampledAtMs;
        this.#lastOverspeedCritical = critical;
        this.#playCue(critical ? "critical" : "overspeed", "classic");
      }
      if (timer && remaining !== null) {
        const { clip, pitch } = timerSound(remaining);
        this.#playCue(clip, this.#preferences.timerPreset, { pitch, volume: alarm ? .52 : 1 });
      }
      if (zone) {
        this.#playCue("zone-destroyed", this.#preferences.zoneDestroyedPreset,
          { delay: alarm ? .46 : timer ? .26 : 0, volume: timer ? .8 : 1 });
      }
    }
    this.#lastTimerSecond = remaining;
    this.#knownDestroyedZones = destroyedZoneIds;
  }

  #playCue(clip: SoundClip, preset: SoundCuePreset, options: {
    delay?: number; pitch?: number; volume?: number; preview?: boolean;
  } = {}): void {
    const context = this.#context;
    if (!context || !this.ready) return;
    const kind = clip === "count" || clip === "last" ? "timer" : clip === "critical" ? "overspeed" : clip;
    const source = context.createBufferSource(), gain = context.createGain();
    source.buffer = soundClip(context, clip, preset);
    source.playbackRate.value = options.pitch ?? 1;
    gain.gain.value = options.volume ?? 1;
    source.connect(gain).connect(context.destination);
    this.#voices.set(source, { kind, gain, preview: !!options.preview });
    const liveAlarm = (kind === "overspeed" || kind === "terrain") && !options.preview;
    source.onended = () => {
      this.#voices.delete(source); source.disconnect(); gain.disconnect();
      if (liveAlarm && !this.#critical) this.#notifyStatus();
    };
    source.start(context.currentTime + (options.delay ?? 0));
    if (liveAlarm && !this.#critical) this.#notifyStatus();
  }

  #stopVoices(matches: (kind: SoundCueKind, preview: boolean) => boolean, fade = false): void {
    for (const [source, { kind, gain, preview }] of this.#voices) {
      if (!matches(kind, preview)) continue;
      this.#voices.delete(source);
      if (fade && this.#context && this.ready) {
        const now = this.#context.currentTime;
        gain.gain.setTargetAtTime(0, now, .002);
        source.stop(now + .012);
      } else {
        source.stop(); source.disconnect(); gain.disconnect();
      }
    }
  }
}

function normalizeSoundCuePreferences(value: Partial<SoundCuePreferences> | null): SoundCuePreferences {
  return Object.freeze({
    masterEnabled: typeof value?.masterEnabled === "boolean" ? value.masterEnabled : true,
    timerEnabled: typeof value?.timerEnabled === "boolean" ? value.timerEnabled : true,
    timerPreset: isPreset(value?.timerPreset) ? value.timerPreset : "classic",
    zoneDestroyedEnabled: typeof value?.zoneDestroyedEnabled === "boolean" ? value.zoneDestroyedEnabled : true,
    zoneDestroyedPreset: isPreset(value?.zoneDestroyedPreset) ? value.zoneDestroyedPreset : "classic",
  });
}

function isPreset(value: unknown): value is SoundCuePreset {
  return value === "classic" || value === "chime" || value === "low";
}
