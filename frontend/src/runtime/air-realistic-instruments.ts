import { MapOwnship } from "./ownship";
import type { EditionSnapshot } from "./runtime-types";
import type { BasemapPainter } from "./basemap-painter";
import { AirMapAutoRange, airMapAircraftAngle, airMapMarker, airMapOffset, airMapRings, airRealisticSituation, airTerrainAlert } from "./air-realistic-model";
import { flightModeSwitch } from "./flight-mode-switch";
import { speedObservationCurrent, speedStripPresentation } from "./speed-strip-renderer";
import { drawAircraftMapSymbol } from "./aircraft-map-symbol";
import { AIR_CONTACT_TRAIL_MS, AirContactMotionEstimator, airContactClosingLabel, airContactColor, priorityEncounter } from "./air-contact-motion";
import { AirEnergyTrend } from "./air-energy";
import { drawBombingZoneSymbol } from "./navigation-symbols";
import { AirVelocityVectorEstimator, airVelocityGuide } from "./air-velocity-vector";
import { observeAirVelocityVectorEnabled, setAirVelocityVectorEnabled } from "./air-velocity-preference";
import { roundedHeadingDeg } from "./sampled-angle-motion";

function compass(ctx: CanvasRenderingContext2D, radius: number, heading: number) {
  if (radius < 26) return;
  ctx.save();
  ctx.textAlign = "center";
  ctx.font = "700 11px Consolas, monospace";
  ctx.strokeStyle = "#71c6ca75";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.stroke();
  const step = radius < 75 ? 30 : 5;
  for (let deg = 0; deg < 360; deg += step) {
    const angle = (deg - heading) * Math.PI / 180;
    const x = Math.sin(angle), y = -Math.cos(angle);
    const inner = radius - (deg % 30 === 0 ? 7 : 3);
    ctx.strokeStyle = deg % 30 === 0 ? "#8ed7da" : "#71c6ca75";
    ctx.beginPath(); ctx.moveTo(x * radius, y * radius); ctx.lineTo(x * inner, y * inner); ctx.stroke();
    if (deg % 90 || radius < 58 && deg) continue;
    const label = ["N", "E", "S", "W"][deg / 90]!;
    const r = radius + 10;
    ctx.fillStyle = deg ? "#b2cdd8" : "#6ff4d4";
    ctx.fillText(label, x * r, y * r + 4);
  }
  ctx.restore();
}

/** Shared Air Realistic map for Standard, Enhanced and native windows. */
export class AirRealisticInstruments {
  readonly root: HTMLElement;
  readonly #canvas: HTMLCanvasElement;
  readonly #ownship = new MapOwnship();
  readonly #context: CanvasRenderingContext2D;
  readonly #resize: ResizeObserver;
  readonly #paintBasemap?: BasemapPainter;
  readonly #view: Window;
  readonly #timer: number;
  readonly #autoRange = new AirMapAutoRange();
  readonly #motion = new AirContactMotionEstimator();
  readonly #energy = new AirEnergyTrend();
  readonly #velocity = new AirVelocityVectorEstimator();
  readonly #stopVelocityPreference: () => void;
  #snapshot: EditionSnapshot | null = null;
  #observedAt = 0;
  #headingUp = true;
  #velocityEnabled = true;
  #guideSeconds: number | null = null;

  constructor(host: HTMLElement, paintBasemap?: BasemapPainter) {
    const doc = host.ownerDocument;
    this.#view = doc.defaultView!;
    this.#paintBasemap = paintBasemap;
    this.root = doc.createElement("section");
    this.root.className = "air-realistic-instruments";
    this.root.setAttribute("aria-label", "空历飞行仪表");
    this.root.innerHTML = `<div class="ar-map"><canvas aria-label="自机居中空中态势图" title="机体旁为水平距离 km；弧线优先突出即将水平交会的敌机，否则标出最近的敌机。钟点以机头为准。自机附近重叠的图标沿方位向外错开，细线标出原位。菱形表示朝向未知，淡色尾迹为最近 6 秒位置。青色跑道为友方机场。近处敌机偏红，远处偏淡，友机为淡蓝。编队表示持续同向且间距稳定。低速且长时间保持队形时标为疑似 AI，玩家编队也可能符合。图标只区分机种，不识别具体机型。只用 8111 水平坐标，不表示高度、锁定或射击提前量；目标消失即清除。E↑/E↓ 为本机比能量升降。"></canvas></div>
      <header class="ar-header">
        <button type="button" class="ar-orientation" title="点击切换航向朝上 / 北向朝上">航向 ↑</button>
        <button type="button" class="ar-velocity-toggle" aria-label="显示速度矢量" aria-pressed="true" title="白色为机头，金色圆环是按当前地速直飞所标秒数的预计位置，中间短线标半程。仅有箭头时只表示方向。青色尾迹是过去 6 秒的实测航迹。">速矢 开</button>
        <strong class="ar-heading" title="机头航向"></strong>
        <span class="ar-height">
          <svg class="ar-profile" viewBox="0 0 52 18" aria-hidden="true">
            <path class="ar-surface" /><path class="ar-ray" d="M0 5H52" />
          </svg>
          <span class="ar-datum">离地</span><strong class="ar-metres">--</strong><span>m</span>
        </span>
      </header>
      <div class="ar-telemetry">
        <span class="ar-velocity-readout" title="金色表示水平对地速度，偏角为地面航迹与机头的夹角。直线外推不包含转弯或加减速。"><span class="ar-track"></span><span class="ar-vector">速度矢量 —</span></span>
        <span class="ar-encounter" hidden></span>
        <span class="ar-pull" hidden></span>
        <span class="ar-status" role="status" hidden></span>
        <span class="ar-scale"></span>
        <div class="ar-config"><span class="ar-flaps" hidden></span><span class="ar-gear" hidden></span><span class="ar-brake" hidden></span></div></div>
      <section class="ar-speed" aria-label="结构限速">
        <div class="ar-speed-values"><strong class="ar-ias">IAS —</strong><span class="ar-energy" hidden></span></div>
        <div class="ar-speed-track" aria-hidden="true"><i class="ar-speed-fill"></i>
          <b class="ar-speed-node caution"></b><b class="ar-speed-node warning"></b><b class="ar-speed-node critical"></b>
        </div>
        <span class="ar-speed-state"></span>
      </section>`;
    host.append(this.root);
    this.root.querySelector(".ar-header")!.prepend(flightModeSwitch(doc, "air-realistic"));
    this.root.querySelector(".ar-orientation")!.addEventListener("click", () => {
      this.#headingUp = !this.#headingUp;
      this.#text(".ar-orientation", this.#headingUp ? "航向 ↑" : "北向 ↑", "点击切换航向朝上 / 北向朝上");
      this.#render();
    });
    this.#canvas = this.root.querySelector("canvas")!;
    this.#context = this.#canvas.getContext("2d")!;
    this.root.querySelector(".ar-velocity-toggle")!.addEventListener("click", () => setAirVelocityVectorEnabled(!this.#velocityEnabled));
    this.#stopVelocityPreference = observeAirVelocityVectorEnabled(enabled => {
      this.#velocityEnabled = enabled;
      const button = this.root.querySelector<HTMLButtonElement>(".ar-velocity-toggle")!;
      button.textContent = enabled ? "速矢 开" : "速矢 关";
      button.setAttribute("aria-pressed", String(enabled));
      this.root.querySelector<HTMLElement>(".ar-velocity-readout")!.hidden = !enabled;
      this.#render();
    });
    this.#resize = new host.ownerDocument.defaultView!.ResizeObserver(() => this.#render());
    this.#resize.observe(this.root);
    // Smooth only view scale; enemy positions always come from the current frame.
    this.#timer = this.#view.setInterval(() => this.#render(), 50);
  }

  updateTerrain(snapshot: EditionSnapshot): void {
    if (this.#snapshot?.sampledAtMs !== snapshot.sampledAtMs) return;
    this.#snapshot = { ...this.#snapshot, terrainAwareness: snapshot.terrainAwareness };
    this.#renderTerrain(this.#snapshot, Math.max(0, this.#view.performance.now() - this.#observedAt));
  }

  #renderTerrain(snapshot: EditionSnapshot, elapsed: number): void {
    const alert = airTerrainAlert(snapshot, elapsed);
    const now = this.#view.performance.now();
    if (alert && !alert.path && snapshot.terrainAwareness?.state === "partial" && now - this.#lastProfileAt < 120) return;
    this.#lastProfileAt = alert?.path ? now - elapsed : Number.NEGATIVE_INFINITY;
    const altitudeFresh = snapshot.altitudeSampledAtMs != null
      && snapshot.sampledAtMs + elapsed - snapshot.altitudeSampledAtMs <= 900;
    const altitude = alert?.agl ?? (altitudeFresh ? snapshot.flight.altitudeM : null);
    const box = this.#part(".ar-height");
    const holdDanger = this.root.dataset.terrain === "danger" && alert?.eta != null && alert.eta <= 4.4;
    const level = holdDanger ? "danger" : alert?.level ?? "unknown";
    if (this.root.dataset.terrain !== level) this.root.dataset.terrain = level;
    const datum = alert || altitude === null ? "离地" : "海拔";
    const metres = altitude == null ? "--" : String(Math.round(altitude));
    const caption = this.#part(".ar-datum"), value = this.#part(".ar-metres");
    if (caption.textContent !== datum) caption.textContent = datum;
    if (value.textContent !== metres) value.textContent = metres;
    const pull = this.#part(".ar-pull");
    const eta = alert?.eta;
    const message = eta != null ? `${level === "danger" ? "拉起" : alert?.rising ? "前方山坡" : "下沉"} ${eta.toFixed(1)}s`
      : alert?.margin != null ? `余高 ${alert.margin}m` : "";
    if (pull.textContent !== message) pull.textContent = message;
    if (pull.hidden !== !message) pull.hidden = !message;
    const profile = alert?.path?.profile;
    const svg = this.#part(".ar-profile");
    const surface = this.#part(".ar-surface");
    if (profile?.length && profile !== this.#drawnProfile) {
      const lastX = profile.at(-1)![0] * 5.2;
      const trace = profile.map(([t, gap]) => `${(t * 5.2).toFixed(1)},${Math.min(17, Math.max(0, 5 + gap * .12)).toFixed(1)}`);
      surface.setAttribute("d", `M0 18L${trace.join(" ")}L${lastX.toFixed(1)} 18Z`);
    }
    this.#drawnProfile = profile;
    if (svg.style.display !== (profile ? "" : "none")) svg.style.display = profile ? "" : "none";
    const path = alert?.path;
    const detail = alert ? (path ? `地速 ${Math.round(path.speedMps * 3.6)} km/h，航迹倾角 ${(Math.atan2(snapshot.flight.verticalSpeedMps, path.speedMps) * 180 / Math.PI).toFixed(1)}°。虚线为当前航迹，按当前升降率最多前视 10 秒，不含建筑和树木。`
      : "当前离地高度估算。航迹或地形覆盖不足，暂不预测。")
      : altitude === null ? "等待有效高度数据" : "仅有海拔，离地高度与前方地形预警暂不可用。";
    if (box.title !== detail) box.title = detail;
    if (pull.title !== detail) pull.title = detail;
  }
  #lastProfileAt = Number.NEGATIVE_INFINITY;
  #drawnProfile?: readonly (readonly [number, number])[];

  update(snapshot: EditionSnapshot): void {
    if (!this.#snapshot || snapshot.sampledAtMs !== this.#snapshot.sampledAtMs) this.#observedAt = this.#view.performance.now();
    this.#snapshot = snapshot;
    this.#render();
  }
  close(): void { this.#resize.disconnect(); this.#view.clearInterval(this.#timer); this.#stopVelocityPreference(); this.#motion.reset(); this.#energy.reset(); this.#velocity.reset(); this.root.remove(); }
  readonly #parts = new Map<string, HTMLElement>();
  #part(selector: string): HTMLElement {
    let element = this.#parts.get(selector);
    if (!element) {
      element = this.root.querySelector<HTMLElement>(selector)!;
      this.#parts.set(selector, element);
    }
    return element;
  }
  #text(selector: string, text: string, title = text, tone = ""): HTMLElement {
    const element = this.#part(selector);
    if (element.textContent !== text) element.textContent = text;
    if (element.title !== title) element.title = title;
    if (element.dataset.tone !== tone) element.dataset.tone = tone;
    return element;
  }
  #render(): void {
    if (!this.root.offsetWidth || !this.#snapshot) return;
    const snapshot = this.#snapshot, at = this.#view.performance.now();
    const elapsed = Math.max(0, at - this.#observedAt);
    const observationTime = Math.max(snapshot.sampledAtMs, snapshot.receivedAtMs ?? 0) + elapsed;
    const situation = airRealisticSituation(snapshot, 20, observationTime);
    const velocity = this.#velocity.observe(snapshot, observationTime);
    const vector = this.#velocityEnabled ? velocity : null;
    this.#renderTerrain(snapshot, elapsed);
    const deviation = vector ? Math.round(Math.abs(vector.relativeDeg)) : 0;
    const heading = roundedHeadingDeg(snapshot.flight.headingDeg);
    const trackDeg = vector && roundedHeadingDeg(vector.headingDeg);
    this.#text(".ar-heading", situation.available && elapsed <= 1500 && Number.isFinite(heading)
      ? `HDG ${String(heading).padStart(3, "0")}°` : "HDG —", "机头航向");
    const trackText = vector && trackDeg !== heading ? `航迹 ${String(trackDeg).padStart(3, "0")}°` : "";
    const velocityText = vector
      ? (deviation ? `偏${vector.relativeDeg < 0 ? "左" : "右"} ${deviation}° · ` : "")
        + `地速 ${Math.round(vector.groundSpeedMps * 3.6)} km/h`
      : "速度矢量 —";
    this.#text(".ar-track", trackText);
    this.#text(".ar-vector", velocityText);
    const motions = this.#motion.observe(snapshot, situation.contacts, situation.contactsCurrent);
    const priority = snapshot.flight.onGround ? -1 : priorityEncounter(motions);
    const encounter = motions[priority]?.encounter;
    const clock = situation.contacts[priority]?.clock;
    const cue = this.#text(".ar-encounter", encounter ? `${clock}点 接近 ${encounter.seconds < 1 ? "<1" : Math.ceil(encounter.seconds)}s` : "",
      encounter ? `以机头为 12 点。按当前相对速度估算，约 ${encounter.seconds.toFixed(1)} 秒后水平间距最小，约 ${Math.round(encounter.missM)} m。敌机高度未知。` : "",
      encounter?.urgent ? "urgent" : "closing");
    if (cue.hidden !== !encounter) cue.hidden = !encounter;
    const rangeKm = this.#autoRange.update(situation.contacts.map(contact => contact.distanceKm), situation.contactsCurrent, at);
    const live = elapsed <= 1500 && speedObservationCurrent(snapshot, snapshot.sampledAtMs + elapsed);
    const stale = String(!situation.available || situation.delayed);
    if (this.root.dataset.stale !== stale) this.root.dataset.stale = stale;
    this.#text(".ar-scale", `±${rangeKm.toFixed(1)} km`, "自动范围：短边半幅；覆盖最近三架已报告敌机，远处目标显示边缘箭头。缩小延迟 3 秒。");
    const notice = snapshot.mapDataMissing ? "8111 缺图，查看主窗口"
      : !situation.available ? "未定位" : !situation.contactsCurrent ? "延迟"
      : !encounter && this.#part(".ar-pull").hidden ? snapshot.friendlyZoneNotice ?? "" : "";
    const status = this.#text(".ar-status", notice,
      `${snapshot.flight.aircraft || "机型待识别"} · ${situation.reason || (situation.contactsCurrent ? "当前已报告敌机；无报告不代表空域安全" : "地图延迟，敌机已隐藏")} · 平面距离`, situation.contactsCurrent ? "" : "warning");
    if (status.hidden !== !notice) status.hidden = !notice;
    const speed = speedStripPresentation(snapshot, snapshot.sampledAtMs + elapsed);
    const speedRoot = this.#part(".ar-speed");
    if (speedRoot.dataset.level !== speed.levelClass) {
      speedRoot.dataset.level = speed.levelClass;
    }
    const speedTitle = [speed.valueText, speed.machText, speed.detail].filter(Boolean).join("  ");
    if (speedRoot.title !== speedTitle) speedRoot.title = speedTitle;
    this.#text(".ar-ias", live ? `IAS ${Math.round(snapshot.flight.iasKmh)}` : "IAS —", speedTitle);
    const energy = this.#energy.observe(snapshot, snapshot.sampledAtMs + elapsed);
    const energyElement = this.#text(".ar-energy", energy === "up" ? "E↑" : energy === "down" ? "E↓" : "",
      "比能量由真空速和高度合成。E↑ 升高，E↓ 下降；把速度换成高度时可能不变。只在变化明显且 TAS 有效时显示，不是爬升率，也不表示敌情。", energy ?? "");
    if (energyElement.hidden !== !energy) energyElement.hidden = !energy;
    if (energyElement.dataset.energy !== (energy ?? "none")) energyElement.dataset.energy = energy ?? "none";
    const percent = `${speed.percent}%`;
    const state = speed.levelClass === "safe" ? percent : `${speed.stateText} ${percent}`;
    this.#text(".ar-speed-state", speed.limitsKnown ? state : live ? "限速未知" : "", speedTitle);
    const track = this.#part(".ar-speed-track");
    if (track.hidden !== !speed.limitsKnown) track.hidden = !speed.limitsKnown;
    this.root.querySelectorAll<HTMLElement>(".ar-speed-node").forEach((node, index) => {
      const position = `${speed.markerPercents[index]}%`;
      if (node.style.left !== position) node.style.left = position;
    });
    this.#part(".ar-speed-fill").style.width = `${speed.fillPercent}%`;
    const landing = live ? snapshot.landing : null;
    for (const [selector, name, value, limit, risk] of [
      [".ar-flaps", "襟翼", landing?.flapsPercent, landing?.flapReference?.limitIasKmh, landing?.flapReference?.risk],
      [".ar-gear", "起落架", landing?.gearPercent, landing?.aircraft?.gearIasKmh, landing?.gearRisk],
      [".ar-brake", "减速板", landing?.airbrakePercent, null, "reference"],
    ] as const) {
      const riskText = risk === "over-limit" ? "超限" : risk === "near-limit" ? "减速" : value == null ? "未知" : `${Math.round(value)}%`;
      const element = this.#text(selector, `${name} ${riskText}`, `${name}${limit ? `参考限速 IAS ${Math.round(limit)} km/h` : "限速未匹配"}`, risk ?? "unknown");
      const hidden = value == null || value <= 0 || selector === ".ar-gear" && landing?.aircraft?.gearControl === false;
      if (element.hidden !== hidden) element.hidden = hidden;
    }

    const rect = this.#canvas.getBoundingClientRect();
    const width = rect.width, height = rect.height, dpr = this.#view.devicePixelRatio || 1;
    if (!width || !height) return;
    if (this.#canvas.width !== Math.round(width * dpr) || this.#canvas.height !== Math.round(height * dpr)) {
      this.#canvas.width = Math.round(width * dpr); this.#canvas.height = Math.round(height * dpr);
    }
    const ctx = this.#context;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, width, height);
    const cx = width / 2, cy = height / 2 + (height < 220 ? 11 : 0);
    const halfW = Math.max(1, cx - 20), halfH = Math.max(18, height / 2 - 51);
    const radius = Math.min(halfW, halfH);
    const ppm = radius / (rangeKm * 1000);
    const labelTop = Math.min(56, height * .39), labelBottom = height - 30;
    const labelFont = `700 ${width >= 400 && height >= 220 ? 12 : width >= 315 ? 11 : 10}px Consolas, "Microsoft YaHei UI", monospace`;
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, width, height); ctx.clip();
    const player = snapshot.navigation?.player, scale = snapshot.navigation?.mapScaleM;
    if (situation.available && player && scale && this.#paintBasemap) {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate((this.#headingUp ? -snapshot.flight.headingDeg : 0) * Math.PI / 180);
      ctx.globalAlpha = .44;
      this.#paintBasemap(ctx, { x: -player.x * scale[0] * ppm, y: -player.y * scale[1] * ppm, width: scale[0] * ppm, height: scale[1] * ppm });
      ctx.restore();
    }
    ctx.strokeStyle = "#7299ae30"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, cy); ctx.lineTo(width, cy); ctx.moveTo(cx, 0); ctx.lineTo(cx, height); ctx.stroke();
    const rings: { x: number; y: number; text: string }[] = [];
    if (situation.available) {
      ctx.save(); ctx.translate(cx, cy);
      compass(ctx, radius, this.#headingUp ? snapshot.flight.headingDeg : 0);
      ctx.restore();
      ctx.save();
      let lastRadius = 0;
      for (const ring of airMapRings(ppm, radius)) {
        if (ring.radiusPx - lastRadius < 29 || radius - ring.radiusPx < 10) continue;
        lastRadius = ring.radiusPx;
        ctx.strokeStyle = "rgba(144, 204, 219, .27)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(cx, cy, ring.radiusPx, 0, Math.PI * 2); ctx.stroke();
        const offset = ring.radiusPx / Math.SQRT2;
        rings.push({ x: cx + offset, y: cy + offset + 3, text: ring.label });
      }
      ctx.restore();
    }
    const labels: { x: number; y: number; width: number }[] = [];
    const angle = vector ? (vector.headingDeg - (this.#headingUp ? snapshot.flight.headingDeg : 0)) * Math.PI / 180 : 0;
    const guide = vector && airVelocityGuide(vector.groundSpeedMps, ppm, angle, halfW, halfH, this.#guideSeconds);
    this.#guideSeconds = guide?.seconds ?? null;
    const length = guide?.length ?? 0;
    const toggle = this.#part(".ar-velocity-toggle");
    const legend = !this.#velocityEnabled ? "速矢 关" : guide ? guide.seconds ? `速矢 ${guide.seconds}s` : "仅方向" : "速矢 开";
    if (toggle.textContent !== legend) toggle.textContent = legend;
    if (vector) {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(angle);
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      if (radius >= 28) {
        ctx.beginPath(); ctx.moveTo(-5, -radius + 3); ctx.lineTo(0, -radius - 3);
        ctx.lineTo(5, -radius + 3); ctx.closePath();
        ctx.strokeStyle = "#051723"; ctx.lineWidth = 3; ctx.stroke();
        ctx.fillStyle = "#ffe16a"; ctx.fill();
        labels.push({ x: cx + Math.sin(angle) * radius, y: cy - Math.cos(angle) * radius + 4, width: 14 });
      }
      ctx.beginPath();
      if (guide?.seconds) {
        ctx.moveTo(0, -14); ctx.lineTo(0, 4 - length);
        if (length > 38) { ctx.moveTo(-3, -length / 2); ctx.lineTo(3, -length / 2); }
        ctx.moveTo(4, -length); ctx.arc(0, -length, 4, 0, Math.PI * 2);
        ctx.moveTo(-9, -length); ctx.lineTo(-4, -length);
        ctx.moveTo(4, -length); ctx.lineTo(9, -length);
        ctx.moveTo(0, -length - 4); ctx.lineTo(0, -length - 8);
      } else {
        ctx.moveTo(-5, 6 - length); ctx.lineTo(0, -length); ctx.lineTo(5, 6 - length);
      }
      ctx.strokeStyle = "#031420"; ctx.lineWidth = 4.6; ctx.stroke();
      ctx.strokeStyle = "#ffe16a"; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.restore();
      ctx.save(); ctx.translate(cx, cy);
      ctx.strokeStyle = "#87f0dc"; ctx.lineWidth = 1.8; ctx.lineCap = "round";
      for (let i = 0; i < vector.trail.length; i++) {
        const p = vector.trail[i]!, q = vector.trail[i + 1];
        const from = airMapOffset(p.eastM, p.southM, snapshot.flight.headingDeg, this.#headingUp);
        const to = q ? airMapOffset(q.eastM, q.southM, snapshot.flight.headingDeg, this.#headingUp) : { x: 0, y: 0 };
        ctx.globalAlpha = .85 * (1 - p.ageMs / AIR_CONTACT_TRAIL_MS);
        ctx.beginPath(); ctx.moveTo(from.x * ppm, from.y * ppm); ctx.lineTo(to.x * ppm, to.y * ppm); ctx.stroke();
      }
      ctx.restore();
      for (let r = length; r >= 12; r -= 9) {
        labels.push({ x: cx + Math.sin(angle) * r, y: cy - Math.cos(angle) * r + 4, width: r === length ? 20 : 8 });
      }
    }
    const scenery: { x: number; y: number }[] = [];
    for (const airport of situation.airports.slice(0, 3)) {
      if (!scale || !situation.contactsCurrent) continue;
      const offset = airMapOffset(airport.eastM, airport.southM, snapshot.flight.headingDeg, this.#headingUp);
      const x = cx + offset.x * ppm, y = cy + offset.y * ppm;
      if (Math.abs(x - cx) > halfW || Math.abs(y - cy) > halfH || Math.hypot(x - cx, y - cy) < 27) continue;
      const { runwayStart: start, runwayEnd: end } = airport.item;
      ctx.save(); ctx.translate(x, y);
      ctx.strokeStyle = "#7ed5dd"; ctx.fillStyle = "#0d2636ee"; ctx.lineWidth = 1.3;
      if (start && end && (start[0] !== end[0] || start[1] !== end[1])) {
        const axis = airMapOffset((end[0] - start[0]) * scale[0], (end[1] - start[1]) * scale[1],
          snapshot.flight.headingDeg, this.#headingUp);
        ctx.rotate(Math.atan2(axis.x, -axis.y));
        const span = Math.max(8, Math.min(18, Math.hypot(axis.x, axis.y) * ppm / 2));
        ctx.fillRect(-3, -span, 6, span * 2); ctx.strokeRect(-3, -span, 6, span * 2);
        ctx.setLineDash([2, 2]); ctx.beginPath(); ctx.moveTo(0, -span); ctx.lineTo(0, span); ctx.stroke();
      } else {
        ctx.beginPath(); ctx.roundRect(-7, -7, 14, 14, 3); ctx.fill(); ctx.stroke();
        ctx.fillStyle = "#a8edf1"; ctx.font = "bold 11px Consolas"; ctx.textAlign = "center"; ctx.fillText("A", 0, 4);
      }
      ctx.restore();
      scenery.push({ x, y });
    }
    const zoneLabels: { x: number; y: number; below: boolean; width: number; text: string; color: string }[] = [];
    for (const zone of situation.zones) {
      const offset = airMapOffset(zone.eastM, zone.southM, snapshot.flight.headingDeg, this.#headingUp);
      const marker = airMapMarker(offset.x * ppm, offset.y * ppm, halfW, halfH);
      const x = cx + marker.x, y = cy + marker.y;
      ctx.save(); ctx.translate(x, y);
      scenery.push({ x, y });
      ctx.strokeStyle = ctx.fillStyle = zone.item.friendly ? "#79c8ff" : "#f3a090";
      ctx.lineWidth = 1.5;
      drawBombingZoneSymbol(ctx, 5);
      if (marker.outside) {
        ctx.rotate(marker.angle); ctx.beginPath(); ctx.moveTo(9, -4); ctx.lineTo(14, 0); ctx.lineTo(9, 4); ctx.stroke();
      }
      ctx.restore();
      const text = `${zone.item.friendly ? "己方战区" : "战区"} ${zone.distanceKm.toFixed(1)} km`;
      ctx.font = labelFont; ctx.textAlign = "center";
      const textWidth = ctx.measureText(text).width;
      const label = { x: Math.max(textWidth / 2 + 4, Math.min(width - textWidth / 2 - 4, x)),
        y, below: marker.y <= 0, width: textWidth };
      zoneLabels.push({ ...label, text, color: zone.item.friendly ? "#79c8ff" : "#f3b4a5" });
    }
    const markers = situation.contacts.map((contact, index) => {
      const offset = airMapOffset(contact.eastM, contact.southM, snapshot.flight.headingDeg, this.#headingUp);
      const motion = motions[index];
      const anchor = airMapMarker(offset.x * ppm, offset.y * ppm, halfW, halfH);
      const distancePx = Math.hypot(anchor.x, anchor.y);
      const separation = Math.min(38, halfH);
      const marker = !anchor.outside && distancePx > .01 && distancePx < separation
        ? { ...anchor, x: anchor.x * separation / distancePx, y: anchor.y * separation / distancePx } : anchor;
      return { contact, motion, anchor, trailVisible: false, angle: airMapAircraftAngle(contact.item, motion?.velocity, snapshot.flight.headingDeg, this.#headingUp),
        color: airContactColor(contact.distanceKm), marker };
    });
    // Fading horizontal history. A vanished or unmatched contact has no samples.
    ctx.save(); ctx.beginPath(); ctx.rect(cx - halfW, cy - halfH, halfW * 2, halfH * 2); ctx.clip();
    ctx.lineWidth = 1.8; ctx.lineJoin = "round"; ctx.lineCap = "round";
    let visibleTrails = 0;
    for (const entry of markers.slice(0, 6)) {
      const { motion, color, marker } = entry;
      if (marker.outside) continue;
      const trail = motion?.trail ?? [];
      if (trail.length < 2) continue;
      let start = airMapOffset(trail[0]!.eastM, trail[0]!.southM, snapshot.flight.headingDeg, this.#headingUp);
      let total = 0;
      for (let index = 1; index < trail.length; index++) {
        const from = trail[index - 1]!, to = trail[index]!;
        const step = (from.ageMs - to.ageMs) / 1000;
        const end = airMapOffset(to.eastM, to.southM, snapshot.flight.headingDeg, this.#headingUp);
        if (step <= 0 || step > 1.5 || Math.hypot(to.eastM - from.eastM, to.southM - from.southM) > 900 * step + 40) {
          start = end; continue;
        }
        const pixels = Math.hypot(end.x - start.x, end.y - start.y) * ppm;
        if (pixels < .5) continue;
        ctx.globalAlpha = .12 + .68 * (1 - to.ageMs / AIR_CONTACT_TRAIL_MS); ctx.strokeStyle = color;
        ctx.beginPath(); ctx.moveTo(cx + start.x * ppm, cy + start.y * ppm); ctx.lineTo(cx + end.x * ppm, cy + end.y * ppm); ctx.stroke();
        total += pixels; start = end;
      }
      entry.trailVisible = total >= .5;
      if (entry.trailVisible) visibleTrails++;
    }
    ctx.restore();
    let outsideCount = 0;
    let contactLabels = 0;
    const order = [...markers.keys()];
    if (priority > 0) order.unshift(...order.splice(priority, 1));
    for (const index of order) {
      const { contact, marker, anchor, motion, angle, color } = markers[index]!;
      const focus = index === Math.max(0, priority);
      const x = cx + marker.x, y = cy + marker.y;
      if (anchor !== marker) {
        ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(cx + anchor.x, cy + anchor.y); ctx.lineTo(x, y); ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = color; ctx.strokeStyle = "#081822"; ctx.lineWidth = 2;
      ctx.save(); ctx.translate(x, y);
      if (marker.outside) {
        outsideCount++;
        ctx.save(); ctx.rotate(marker.angle);
        ctx.beginPath(); ctx.moveTo(12, -5); ctx.lineTo(17, 0); ctx.lineTo(12, 5);
        ctx.lineWidth = 4; ctx.stroke(); ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
      }
      ctx.save();
      ctx.rotate(angle ?? 0);
      const size = marker.outside ? .68 : focus ? .98 : .84;
      ctx.scale(size, size);
      drawAircraftMapSymbol(ctx, angle == null ? undefined : contact.item.officialIcon);
      ctx.restore();
      if (focus && !marker.outside && !encounter) {
        ctx.strokeStyle = color; ctx.lineWidth = 1.6;
        for (const side of [-1, 1]) {
          ctx.beginPath(); ctx.arc(0, 0, 14, side * Math.PI / 2 - .58, side * Math.PI / 2 + .58); ctx.stroke();
        }
      }
      if (motion?.inFormation && !focus) {
        ctx.strokeStyle = color; ctx.globalAlpha = .55; ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
        ctx.beginPath(); ctx.arc(0, 0, 13, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
      if (!focus && (contactLabels >= 6 || (index >= 6 && !motion?.groupSize) || (motion?.inFormation && !motion.groupSize))) continue;
      const range = contact.distanceKm < 1 ? `${Math.round(contact.distanceKm * 1000)} m` : `${contact.distanceKm.toFixed(1)} km`;
      const distanceText = motion?.groupSize ? `${motion.suspectedGroup ? "疑似AI" : "编队"}×${motion.groupSize}  ${range}` : range;
      ctx.font = labelFont; ctx.textAlign = "center";
      const closing = (focus || index < (priority >= 3 ? 2 : 3)) && !marker.outside && motion && (markers[index]!.trailVisible || Math.abs(motion.closingMps ?? 0) >= 10)
        ? airContactClosingLabel(motion.closingMps) : "";
      const place = (trend: string) => {
        const w = Math.ceil(Math.max(ctx.measureText(distanceText).width, ctx.measureText(trend).width)) + 8;
        const h = trend ? 29 : 16;
        const dx = 14 + w / 2, dy = 14 + h / 2;
        const side = x > cx ? 1 : -1, vertical = y > cy ? 1 : -1;
        const candidates = [[0, dy * vertical], [dx * side, 0], [-dx * side, 0], [0, -dy * vertical],
          [dx * side, dy * vertical], [-dx * side, dy * vertical], [dx * side, -dy * vertical], [-dx * side, -dy * vertical]];
        for (const delta of candidates) {
          const lx = Math.max(w / 2 + 3, Math.min(width - w / 2 - 3, x + delta[0]!));
          const ly = Math.max(labelTop + h / 2 - 9, Math.min(labelBottom - h / 2 + 5, y + delta[1]!));
          const overlaps = (ox: number, oy: number, pad: number) => Math.abs(lx - ox) < w / 2 + pad && Math.abs(ly - oy) < h / 2 + pad;
          if (overlaps(cx, cy, 21) || markers.some(other => overlaps(cx + other.marker.x, cy + other.marker.y, 12))
            || scenery.some(other => overlaps(other.x, other.y, 8))
            || labels.some(other => Math.abs(other.x - lx) < (w + other.width) / 2 + 2 && Math.abs(other.y - 4 - ly) < h / 2 + 9)) continue;
          return { lx, ly, w, h };
        }
        return null;
      };
      const full = place(closing);
      const label = full ?? (closing ? place("") : null);
      if (!label) continue;
      const { lx, ly, w, h } = label;
      const trend = full && closing;
      const top = ly - h / 2;
      ctx.save();
      if (Math.abs(lx - x) > w / 2 && Math.abs(ly - y) > h / 2) {
        ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.globalAlpha = .7;
        ctx.beginPath(); ctx.moveTo(x + Math.sign(lx - x) * 8, y + Math.sign(ly - y) * 8);
        ctx.lineTo(lx - Math.sign(lx - x) * (w / 2 - 3), ly - Math.sign(ly - y) * (h / 2 - 3));
        ctx.stroke(); ctx.globalAlpha = 1;
      }
      ctx.fillStyle = "#041521d9"; ctx.beginPath(); ctx.roundRect(lx - w / 2, top, w, h, 4); ctx.fill();
      const baseline = top + 12;
      ctx.fillStyle = color; ctx.fillText(distanceText, lx, baseline);
      labels.push({ x: lx, y: baseline, width: w });
      if (trend) {
        ctx.font = '700 10px Consolas, "Microsoft YaHei UI", sans-serif';
        ctx.fillStyle = (motion?.closingMps ?? 0) >= 10 ? "#ffcf9e" : "#bccfdc";
        ctx.fillText(trend, lx, baseline + 12);
        labels.push({ x: lx, y: baseline + 12, width: w });
      }
      ctx.restore();
      contactLabels++;
    }
    if (encounter) {
      const { marker } = markers[priority]!;
      ctx.save();
      ctx.translate(cx + marker.x, cy + marker.y);
      ctx.strokeStyle = encounter.urgent ? "#ff675e" : "#ffcb65";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (const side of [-1, 1]) {
        ctx.moveTo(9 * side, -11); ctx.lineTo(14 * side, -11); ctx.lineTo(14 * side, 11); ctx.lineTo(9 * side, 11);
      }
      ctx.stroke();
      ctx.restore();
    }
    // Zone labels yield to aircraft distance/closure annotations; their symbols
    // remain visible even when the compact view has no room for text.
    ctx.font = labelFont; ctx.textAlign = "center";
    for (const zone of zoneLabels) {
      const y = (zone.below ? [zone.y + 19, zone.y - 12] : [zone.y - 12, zone.y + 19])
        .find(candidate => candidate >= labelTop && candidate <= labelBottom
        && !labels.some(other => Math.abs(other.x - zone.x) < (other.width + zone.width) / 2 + 5 && Math.abs(other.y - candidate) < 15)
        && !scenery.some(point => Math.abs(point.x - zone.x) < zone.width / 2 + 8 && Math.abs(point.y + 4 - candidate) < 13)
        && !markers.some(other => Math.abs(cx + other.marker.x - zone.x) < zone.width / 2 + 12 && Math.abs(cy + other.marker.y - candidate + 4) < 17)
        && !(Math.abs(cx - zone.x) < zone.width / 2 + 10 && Math.abs(cy - candidate + 4) < 17));
      if (y === undefined) continue;
      ctx.strokeStyle = "#0c1f29"; ctx.lineWidth = 3; ctx.fillStyle = zone.color;
      ctx.strokeText(zone.text, zone.x, y); ctx.fillText(zone.text, zone.x, y);
      labels.push({ x: zone.x, y, width: zone.width });
    }
    ctx.font = "10px Consolas, monospace"; ctx.textAlign = "center";
    ctx.strokeStyle = "#071923"; ctx.lineWidth = 3; ctx.fillStyle = "#b4cedbcc";
    for (const { x, y, text } of rings) {
      if (scenery.some(point => Math.hypot(x - point.x, y - point.y) < 23)
        || labels.some(label => Math.abs(label.x - x) < label.width / 2 + 17 && Math.abs(label.y - y) < 14)
        || markers.some(({ marker }) => Math.abs(cx + marker.x - x) < 26 && Math.abs(cy + marker.y - y) < 16)) continue;
      ctx.strokeText(text, x, y); ctx.fillText(text, x, y);
      labels.push({ x, y, width: 30 });
    }
    // Friendlies neither control zoom nor reserve label space. Keep only small
    // in-view symbols, yielding to every enemy symbol/label and the ownship.
    const friendlyMarkers: { x: number; y: number }[] = [];
    const friendlyLimit = markers.length >= 6 ? 6 : 12;
    const teammates = [...situation.teammates].sort((a, b) => Math.hypot(a.eastM, a.southM) - Math.hypot(b.eastM, b.southM));
    for (const contact of teammates) {
      if (friendlyMarkers.length >= friendlyLimit) break;
      const offset = airMapOffset(contact.eastM, contact.southM, snapshot.flight.headingDeg, this.#headingUp);
      const x = cx + offset.x * ppm, y = cy + offset.y * ppm;
      if (x < 12 || x > width - 12 || y < labelTop || y > labelBottom
        || Math.hypot(x - cx, y - cy) < 18
        || markers.some(other => Math.hypot(cx + other.marker.x - x, cy + other.marker.y - y) < 24)
        || labels.some(label => Math.abs(label.x - x) < label.width / 2 + 10 && Math.abs(label.y - 4 - y) < 16)
        || scenery.some(point => Math.hypot(x - point.x, y - point.y) < 16)
        || friendlyMarkers.some(other => Math.hypot(other.x - x, other.y - y) < 16)) continue;
      ctx.save(); ctx.translate(x, y);
      const friendlyAngle = airMapAircraftAngle(contact.item, null, snapshot.flight.headingDeg, this.#headingUp);
      ctx.rotate(friendlyAngle ?? 0);
      ctx.scale(.68, .68); ctx.globalAlpha = .82;
      ctx.fillStyle = "#79c8ff"; ctx.strokeStyle = "#071923"; ctx.lineWidth = 2;
      drawAircraftMapSymbol(ctx, friendlyAngle == null ? undefined : contact.item.officialIcon); ctx.restore();
      friendlyMarkers.push({ x, y });
    }
    const data = this.#canvas.dataset;
    const counts = {
      friendlies: friendlyMarkers.length, contacts: situation.contacts.length, outside: outsideCount,
      suspectedGroups: motions.filter(motion => motion.suspectedGroup && motion.groupSize > 0).length, trails: visibleTrails,
    };
    for (const [key, count] of Object.entries(counts)) {
      if (data[key] !== String(count)) data[key] = String(count);
    }
    ctx.restore();
    ctx.font = labelFont; ctx.textAlign = "center";
    if (situation.available) {
      ctx.save(); ctx.translate(cx, cy);
      ctx.rotate((this.#headingUp ? 0 : snapshot.flight.headingDeg) * Math.PI / 180);
      const attitude = landing?.attitude;
      this.#ownship.draw(ctx, snapshot.flight.aircraft || "", attitude?.rollDeg ?? 0, attitude?.pitchDeg ?? 0, height < 200 ? 30 : 35);
      if (data.airframe !== this.#ownship.shape) data.airframe = this.#ownship.shape;
      ctx.restore();
    } else { ctx.fillStyle = "#e6c38c"; ctx.fillText(situation.reason, cx, cy); }
    ctx.textAlign = "start";
  }
}
