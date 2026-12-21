export interface MapHeadingRay {
  readonly start: readonly [number, number];
  readonly end: readonly [number, number];
}

export function drawMapCourses(
  context: CanvasRenderingContext2D, start: readonly [number, number],
  heading: readonly [number, number] | null, target: readonly [number, number] | null, unit: number,
): void {
  context.save();
  context.translate(...start);
  context.lineCap = "round";
  for (const end of [heading, target]) {
    if (!end) continue;
    const dx = end[0] - start[0], dy = end[1] - start[1];
    const length = Math.hypot(dx, dy) / unit;
    const isHeading = end === heading;
    const limit = length - (isHeading ? 0 : 19);
    if (limit < 10) continue;
    context.save();
    context.rotate(Math.atan2(dy, dx));
    context.scale(unit, unit);
    context.setLineDash(isHeading ? [] : [8, 5]);
    context.beginPath(); context.moveTo(8, 0); context.lineTo(limit, 0);
    context.lineWidth = 3; context.strokeStyle = "rgba(3,15,25,.54)"; context.stroke();
    context.lineWidth = isHeading ? 1.4 : 2;
    context.strokeStyle = isHeading ? "rgba(136,231,255,.96)" : "#ffdb68"; context.stroke();
    if (isHeading && limit > 24) {
      const tip = Math.min(42, limit - 2);
      context.lineWidth = 2; context.strokeStyle = "#a4f4ff";
      context.beginPath(); context.moveTo(tip-5,-4); context.lineTo(tip,0); context.lineTo(tip-5,4); context.stroke();
    }
    context.restore();
  }
  context.restore();
}

export function headingRayToMapEdge(x: number, y: number, headingDeg: number): MapHeadingRay | null {
  if (![x, y, headingDeg].every(Number.isFinite) || x < 0 || x > 1 || y < 0 || y > 1) return null;
  const radians = headingDeg * Math.PI / 180;
  const dx = Math.sin(radians);
  const dy = -Math.cos(radians);
  const candidates = [
    dx > 1e-12 ? (1 - x) / dx : dx < -1e-12 ? -x / dx : Number.POSITIVE_INFINITY,
    dy > 1e-12 ? (1 - y) / dy : dy < -1e-12 ? -y / dy : Number.POSITIVE_INFINITY,
  ].filter((value) => value >= 0 && Number.isFinite(value));
  const distance = Math.min(...candidates);
  if (!Number.isFinite(distance)) return null;
  return Object.freeze({
    start: Object.freeze([x, y] as const),
    end: Object.freeze([
      clampBoundary(x + dx * distance),
      clampBoundary(y + dy * distance),
    ] as const),
  });
}

function clampBoundary(value: number): number {
  if (Math.abs(value) < 1e-12) return 0;
  if (Math.abs(value - 1) < 1e-12) return 1;
  return Math.min(1, Math.max(0, value));
}
