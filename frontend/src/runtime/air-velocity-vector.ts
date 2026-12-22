import type { EditionSnapshot } from "./runtime-types";
import { GroundTrackEstimator } from "./ground-track";
import { speedObservationCurrent } from "./speed-strip-renderer";

export interface AirVelocityVector {
  readonly headingDeg: number;
  readonly relativeDeg: number;
  readonly groundSpeedMps: number;
  readonly trail: readonly { eastM: number; southM: number; ageMs: number }[];
}

/** Horizontal ownship motion from fresh 8111 positions, independent of nose direction. */
export class AirVelocityVectorEstimator {
  readonly #track = new GroundTrackEstimator();
  #key = "";
  #last: { at: number; east: number; north: number } | null = null;
  #history: { at: number; x: number; y: number }[] = [];

  reset(): void { this.#track.reset(); this.#key = ""; this.#clearMotion(); }

  #clearMotion(): void {
    this.#last = null;
    this.#history = [];
  }

  observe(snapshot: EditionSnapshot, nowMs: number): AirVelocityVector | null {
    const player = snapshot.navigation?.player, scale = snapshot.navigation?.mapScaleM;
    const at = snapshot.mapObjectsSampledAtMs;
    nowMs = Math.max(nowMs, snapshot.receivedAtMs ?? nowMs);
    if (!snapshot.connected || snapshot.mapObjectsFresh !== true || snapshot.phase !== "alive"
      || !speedObservationCurrent(snapshot, nowMs)
      || snapshot.flight.onGround || !Number.isFinite(snapshot.flight.headingDeg)
      || !player || !scale || at == null || !Number.isFinite(at) || nowMs < at || nowMs - at > 500) {
      this.reset(); return null;
    }
    const key = `${snapshot.flight.aircraft}\0${snapshot.timer.lifeIndex ?? ""}\0${snapshot.mapGrid?.minimum}\0${snapshot.mapGrid?.maximum}`;
    if (key !== this.#key || (this.#last && (at < this.#last.at || at - this.#last.at > 500))) this.reset();
    this.#key = key;
    const track = this.#track.update({ atMs: at, x: player.x, y: player.y, scale });
    if (!track.valid) { this.#clearMotion(); return null; }
    const x = player.x * scale[0], y = player.y * scale[1];
    const last = this.#last;
    if (!last || at !== last.at) {
      const blend = last ? 1 - Math.exp(-(at - last.at) / 95) : 1;
      this.#last = { at,
        east: track.velocityX + (1 - blend) * ((last?.east ?? 0) - track.velocityX),
        north: track.velocityZ + (1 - blend) * ((last?.north ?? 0) - track.velocityZ) };
      while (this.#history.length && at - this.#history[0]!.at > 6000) this.#history.shift();
      const prev = this.#history.at(-1);
      if (!prev || (at - prev.at >= 100 && (x !== prev.x || y !== prev.y))) this.#history.push({ at, x, y });
    }
    const { east, north } = this.#last!;
    const headingDeg = (Math.atan2(east, north) * 180 / Math.PI + 360) % 360;
    return { headingDeg, groundSpeedMps: Math.hypot(east, north),
      relativeDeg: ((headingDeg - snapshot.flight.headingDeg + 180) % 360 + 360) % 360 - 180,
      trail: this.#history.map(point => ({ eastM: point.x - x, southM: point.y - y, ageMs: at - point.at })) };
  }
}

export function airVelocityGuide(speedMps: number, pixelsPerMetre: number, angle: number, halfW: number, halfH: number, previous?: number | null) {
  const extent = Math.min(halfW / Math.max(.001, Math.abs(Math.sin(angle))),
    halfH / Math.max(.001, Math.abs(Math.cos(angle)))) - 10;
  const pixelsPerSecond = speedMps * pixelsPerMetre;
  const seconds = [10, 5, 2].find(t => {
    const length = t * pixelsPerSecond;
    const expanding = previous != null && t > previous && previous * pixelsPerSecond >= 23;
    return length >= (previous === t ? 23 : 26) && length <= extent * (expanding ? .88 : 1);
  });
  return seconds ? { seconds, length: seconds * pixelsPerSecond }
    : { seconds: null, length: Math.max(18, Math.min(42, extent)) };
}
