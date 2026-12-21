/** Draw at the current origin; callers own size, color and selection emphasis. */
export function drawBombingZoneSymbol(context: CanvasRenderingContext2D, size: number): void {
  context.beginPath(); context.arc(0, 0, size, 0, Math.PI * 2); context.stroke();
  context.beginPath(); context.arc(0, 0, size * .38, 0, Math.PI * 2); context.fill();
}

export function drawZoneMarker(context: CanvasRenderingContext2D, color: string, unit: number): void {
  context.save();
  context.fillStyle = "#091b2b";
  context.beginPath(); context.arc(0, 0, 8.5 * unit, 0, Math.PI * 2); context.fill();
  context.lineWidth = 2.1 * unit;
  context.fillStyle = context.strokeStyle = color;
  drawBombingZoneSymbol(context, 6 * unit);
  context.restore();
}

export function drawMapFocus(context: CanvasRenderingContext2D, x: number, y: number, unit: number): void {
  context.save();
  context.translate(x, y);
  context.lineCap = "round";
  context.beginPath();
  for (let i = 0; i < 4; ++i) {
    const angle = i * Math.PI / 2;
    const radius = 16.5 * unit;
    context.moveTo(radius * Math.cos(angle - .45), radius * Math.sin(angle - .45));
    context.arc(0, 0, radius, angle - .45, angle + .45);
  }
  context.strokeStyle = "#071724"; context.lineWidth = 4.8 * unit; context.stroke();
  context.strokeStyle = "#ffda56"; context.lineWidth = 2.6 * unit; context.stroke();
  context.restore();
}

export function drawPoiBracketSymbol(context: CanvasRenderingContext2D, size: number): void {
  const inner = size * .38;
  for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    context.beginPath();
    context.moveTo(sx * size, sy * inner); context.lineTo(sx * size, sy * size); context.lineTo(sx * inner, sy * size);
    context.stroke();
  }
}
