import type { EditionSnapshot } from "./runtime-types";
import { overspeedDynamicProjection } from "./overspeed-scale";
import { speedWarningLevel } from "./speed-warning";

export interface SpeedStripPresentation {
  readonly levelClass: "safe" | "caution" | "warning" | "critical";
  readonly stateText: string;
  readonly valueText: string;
  readonly machText: string;
  readonly percent: number;
  readonly detail: string;
  readonly limitsKnown: boolean;
  readonly fillPercent: number;
  readonly markerPercents: readonly [number, number, number];
  readonly visualScale: number;
}

export interface SpeedStripElements {
  readonly root: HTMLElement;
  readonly state: HTMLElement;
  readonly value: HTMLElement;
  readonly mach: HTMLElement;
  readonly track: HTMLElement;
  readonly fill: HTMLElement;
  readonly markers: readonly [HTMLElement, HTMLElement, HTMLElement];
}

export function speedObservationCurrent(snapshot: EditionSnapshot, nowMs = snapshot.sampledAtMs): boolean {
  // Older hosts have only the aggregate flag; new hosts carry source freshness.
  if (snapshot.speedSampledAtMs === undefined) return snapshot.connected !== false;
  return snapshot.speedSampledAtMs !== null && nowMs >= snapshot.speedSampledAtMs && nowMs - snapshot.speedSampledAtMs <= 1500;
}

export function speedStripPresentation(snapshot: EditionSnapshot, nowMs = snapshot.sampledAtMs): SpeedStripPresentation {
  const overspeed = snapshot.flight.overspeed;
  const current = speedObservationCurrent(snapshot, nowMs);
  const matched = current && overspeed.matched;
  const machRatio = snapshot.flight.mach !== null && overspeed.machLimit > 0
    ? snapshot.flight.mach / overspeed.machLimit
    : 0;
  const speedRatio = Math.max(overspeed.ratio, machRatio);
  const projection = overspeedDynamicProjection(speedRatio);
  const level = matched ? speedWarningLevel(speedRatio) : "none";
  const levelClass = level === "none" ? "safe" : level;
  const stateText = matched
    ? { none: overspeed.iasLimitSource === "flaps" ? "襟翼参考" : overspeed.estimated ? "保守限速" : "限速参考", caution: "预警", warning: "减速", critical: "超限" }[level]
    : "";
  const valueText = matched && overspeed.iasLimitKmh > 0
    ? `IAS ${Math.round(snapshot.flight.iasKmh)}/${Math.round(overspeed.iasLimitKmh)}`
    : `IAS ${current ? Math.round(snapshot.flight.iasKmh) : "—"}`;
  const mach = snapshot.flight.mach !== null && overspeed.machLimit > 0
    ? `M${snapshot.flight.mach.toFixed(2)}/${overspeed.machLimit.toFixed(2)}` : "";
  const percent = speedRatio < 1 ? Math.min(99.9, Math.round(speedRatio * 1000) / 10) : Math.round(speedRatio * 1000) / 10;
  const machText = matched ? `${percent}%${mach ? ` · ${mach}` : ""}` : "";
  const detail = matched
    ? `IAS：当前指示空速 / ${overspeed.iasLimitSource === "flaps" ? "当前襟翼构型的原生参考限速" : "原生 VNE"}（km/h）；Mach 对照原生 MNE。取两项较高比例：90% 预警、95% 减速、100% 超限。前两档是提前提醒，100% 采用保守的原生限速基准，不追加随机损坏宽限。它不是所有载荷和战损下的最低断裂速度。请在 100% 参考线前减速；末端短红尾仅表示已超限，不代表安全余量。条形到顶后仍显示实际比例。${overspeed.estimated ? "后掠角未知，当前采用曲线中的最低限速。" : ""}`
    : "IAS 为指示空速（km/h）。当前未匹配机型限速，因此不显示限速刻度。";
  return Object.freeze({
    levelClass,
    stateText,
    valueText,
    machText,
    percent,
    detail,
    limitsKnown: matched,
    fillPercent: matched ? Math.min(100, projection.fillRatio * 100) : 0,
    markerPercents: Object.freeze(projection.markerRatios.map((ratio) => Number((ratio * 100).toFixed(3)))) as unknown as readonly [number, number, number],
    visualScale: projection.visualScale,
  });
}

export class SpeedStripRenderer {
  readonly #elements: SpeedStripElements;
  #previous?: SpeedStripPresentation;

  constructor(elements: SpeedStripElements) { this.#elements = elements; }

  update(snapshot: EditionSnapshot): void {
    const prev = this.#previous;
    const next = this.#previous = speedStripPresentation(snapshot);
    const { root, track, fill, state, value, mach, markers } = this.#elements;
    if (prev?.levelClass !== next.levelClass) {
      root.classList.remove("level-safe", "level-caution", "level-warning", "level-critical", "level-unknown");
      root.classList.add("speed-strip", `level-${next.levelClass}`);
    }
    if (prev?.stateText !== next.stateText) state.textContent = next.stateText;
    if (prev?.valueText !== next.valueText) value.textContent = next.valueText;
    if (prev?.machText !== next.machText) mach.textContent = next.machText;
    if (state.hidden !== !next.stateText) state.hidden = !next.stateText;
    if (mach.hidden !== !next.machText) mach.hidden = !next.machText;
    if (prev?.detail !== next.detail) root.title = next.detail;
    if (prev?.limitsKnown !== next.limitsKnown) track.hidden = !next.limitsKnown;
    if (prev?.fillPercent !== next.fillPercent) fill.style.width = `${next.fillPercent}%`;
    if (prev?.visualScale !== next.visualScale) track.style.setProperty("--speed-scale", next.visualScale.toFixed(3));
    for (let i = 0; i < markers.length; i++) {
      if (prev?.markerPercents[i] === next.markerPercents[i]) continue;
      const offset = `${next.markerPercents[i]}%`;
      track.style.setProperty(markerProperties[i]!, offset);
      markers[i]!.style.left = offset;
    }
  }
}

const markerProperties = ["--speed-caution", "--speed-warning", "--speed-limit"];
