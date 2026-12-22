import { airframeMesh } from "./airframe.js";
import profiles from "../generated/airframe-profiles.json";
import type { EditionSnapshot } from "./runtime-types";

export const chaseDepressionDeg = 26;

type Profile = [number, number, string, number];
const table = profiles as unknown as Record<string, Profile>;

export function ownshipProfile(code: string) {
  const name = code.toLowerCase().split(/[·|]/, 1)[0]!.trim();
  const exact = name.replace(/[\s_-]/g, "");
  const id = Object.hasOwn(table, exact) ? exact : name.replace(/\bphantom\s+ii\b/g, "").replace(/[\s_-]/g, "");
  const row = Object.hasOwn(table, id) ? table[id] : null;
  const [length, span, type, engines] = row ?? [1, .76, "unknown", 1];
  const shape = type !== "jet" ? type
    : /^f117/.test(id) ? "nighthawk" : /^f35/.test(id) ? "lightning"
    : /^j35/.test(id) ? "falcon" : /^f15/.test(id) ? "eagle"
    : /^(ef2000|rafale|jas39|j10|saab(jas39|a?js?37|ja37))/.test(id) ? "canard"
    : /^(mirage|mig21|j7|saab(j35|f35))/.test(id) ? "delta" : engines > 1 ? "twin" : "single";
  return { length: type === "heli" ? 0 : length, span, shape, engines };
}

type Point = [number, number, number];
type Face = { points: Point[]; depth: number; light: number; shade: number };
const radians = Math.PI / 180;
const angleDelta = (a: number, b: number) => ((a - b) % 360 + 540) % 360 - 180;

function makeModel(code: string, fallback = false) {
  const resolved = ownshipProfile(code);
  const profile = fallback && resolved.shape === "unknown" ? { ...resolved, shape: "single" } : resolved;
  const faces = profile.shape === "unknown" ? [] : airframeMesh(profile);
  const points = new Map<Point, Point>();
  const panels: Face[] = faces.map(([light, vertices]) => ({
    light, shade: light, depth: 0, points: vertices.map(p => {
      if (!points.has(p)) points.set(p, [0, 0, 0]);
      return points.get(p)!;
    }),
  }));
  return { panels, points, shape: resolved.shape, span: profile.length ? profile.span / profile.length : .82 };
}

const paint = Array.from({ length: 101 }, (_, light) =>
  `hsl(${193 - light * .1} ${24 + light * .22}% ${9 + light * .86}%)`);

const mapPaint = Array.from({ length: 101 }, (_, light) => `hsl(${202 - light * .34} 70% ${Math.max(14, light * 1.1 - 6)}%)`);

function drawModel(ctx: CanvasRenderingContext2D, model: ReturnType<typeof makeModel>,
  width: number, height: number, roll: number, pitch: number, map = false): void {
  const bank = roll * radians, elevation = (map ? 69 + Math.min(15, Math.max(-15, pitch * .65)) : pitch + chaseDepressionDeg) * radians;
  const cb = Math.cos(bank), sb = Math.sin(bank), cp = Math.cos(elevation), sp = Math.sin(elevation);
  const size = map ? width / Math.max(1, model.span / 1.18) : Math.min(width * .68 / model.span, height * .81 / Math.max(.73, Math.abs(sp), model.span * Math.abs(sb)));
  for (const [[x, y, z], p] of model.points) {
    const up = y * cb - x * sb;
    const depth = up * sp - z * cp;
    const scale = map ? size : size * 3.8 / (3.8 - depth);
    p[0] = (x * cb + y * sb) * scale;
    p[1] = -(up * cp + z * sp) * scale;
    p[2] = depth;
  }
  for (const face of model.panels) {
    let depth = 0, lateral = 0;
    for (const p of face.points) { depth += p[2]; lateral += p[0]; }
    face.depth = depth / face.points.length;
    if (map) face.shade = face.light + 12 * face.depth - 52 * lateral / (size * face.points.length);
  }
  model.panels.sort((a, b) => a.depth - b.depth);
  ctx.lineJoin = "round";
  for (let pass = 1; pass >= 0; pass--) {
    ctx.lineWidth = pass ? (map ? 3 : 2) : .62;
    for (const { points, shade } of model.panels) {
      ctx.beginPath();
      for (const [x, y] of points) ctx.lineTo(x, y);
      ctx.closePath();
      ctx.strokeStyle = pass ? "#041923" : (map ? mapPaint : paint)[Math.max(0, Math.min(100, Math.round(shade)))]!;
      if (!pass) { ctx.fillStyle = ctx.strokeStyle; ctx.fill(); }
      ctx.stroke();
    }
  }
  if (!model.panels.length) {
    ctx.save(); ctx.rotate(bank);
    const w = Math.min(width * .29, height * .38);
    ctx.strokeStyle = "#c4e1ee"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-w, 0); ctx.lineTo(-w * .28, 0);
    ctx.lineTo(0, 4); ctx.lineTo(w * .28, 0); ctx.lineTo(w, 0); ctx.stroke();
    ctx.restore();
  }
}

/** Map coordinates are supplied by the host. The nose always stays on its heading ray. */
export class MapOwnship {
  #code = "";
  #model = makeModel("", true);

  get shape() { return this.#model.shape; }

  draw(ctx: CanvasRenderingContext2D, code: string, roll: number, pitch = 0, size = 26): void {
    if (this.#code !== code) {
      this.#model = makeModel(code, true);
      this.#code = code;
    }
    drawModel(ctx, this.#model, size, size, roll, pitch, true);
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(0, -size * .42); ctx.lineTo(0, -size * .18); ctx.stroke();
    ctx.fillStyle = "#fff";
    const nose = -size / 2;
    ctx.beginPath(); ctx.moveTo(0, nose - 4); ctx.lineTo(-3, nose); ctx.lineTo(3, nose); ctx.fill();
  }
}

export class OwnshipDisplay {
  readonly #canvas: HTMLCanvasElement;
  #model = makeModel("");
  #code = "";
  #roll = 0;
  #pitch = 0;
  #bank = 0;
  #elevation = 0;
  #last = -1;
  #show = false;
  #measured = false;
  #dirty = true;

  constructor(canvas: HTMLCanvasElement) { this.#canvas = canvas; }

  observe(snapshot: EditionSnapshot, now: number) {
    const code = snapshot.flight.aircraft;
    const attitude = snapshot.landing?.attitude;
    const show = snapshot.connected && !snapshot.landing?.settings.enabled;
    const measured = attitude?.rollDeg != null;
    const reset = !this.#show || !show || this.#code !== code || measured !== this.#measured;
    if (this.#code !== code) {
      this.#model = makeModel(code);
      this.#code = code;
    }
    this.#show = show;
    this.#measured = measured;
    if (!this.moving) this.#last = now;
    this.#bank = attitude?.rollDeg ?? 0;
    this.#elevation = attitude?.pitchDeg ?? 0;
    if (reset) {
      this.#roll = this.#bank;
      this.#pitch = this.#elevation;
      this.#dirty = true;
      this.#last = -1;
    }
  }

  get moving() {
    return this.#show && (Math.abs(angleDelta(this.#bank, this.#roll)) > .04 || Math.abs(this.#elevation - this.#pitch) > .04);
  }

  draw(now: number, snap: boolean, resize = false) {
    if (!this.#show || !(resize || this.#dirty || this.moving)) return;
    const canvas = this.#canvas;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const dpr = Math.min(2, canvas.ownerDocument.defaultView!.devicePixelRatio || 1);
    const W = Math.round(width * dpr), H = Math.round(height * dpr);
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dt = now - this.#last;
    const weight = snap || this.#last < 0 || dt > 400 ? 1 : 1 - Math.exp(-Math.max(0, dt) / 72);
    this.#roll = angleDelta(this.#roll + angleDelta(this.#bank, this.#roll) * weight, 0);
    this.#pitch += (this.#elevation - this.#pitch) * weight;
    this.#last = now;
    this.#dirty = false;
    ctx.setTransform(W / width, 0, 0, H / height, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.translate(width / 2, height / 2);
    if (this.#measured) {
      const r = Math.min(width * .43, height * .49);
      ctx.lineWidth = 1;
      ctx.strokeStyle = "#8ebac8";
      ctx.beginPath();
      for (let i = 0; i < 24; i++) {
        const a = i * Math.PI / 12, x = Math.sin(a), y = -Math.cos(a);
        const end = r * (i % 3 ? .94 : .84);
        ctx.moveTo(r * x, r * y); ctx.lineTo(end * x, end * y);
      }
      ctx.stroke();
      ctx.strokeStyle = "#6eebde"; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, r, -Math.PI / 2 + Math.min(0, this.#roll) * radians, -Math.PI / 2 + Math.max(0, this.#roll) * radians);
      ctx.stroke();
    }
    drawModel(ctx, this.#model, width, height, this.#roll, this.#pitch);
  }
}
