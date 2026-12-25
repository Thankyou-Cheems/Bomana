import type { EditionSnapshot } from "./runtime-types";
import { landingPresentation } from "./landing-presentation";
import { PictureInPictureHeadingRenderer, type HeadingAirfieldModulePainter, type LandingFramePainter } from "./pip-heading-renderer";
import { headingGuidance, type HeadingGuidance, type HeadingTapeTargetInput } from "./heading-tape";
import { SpeedStripRenderer } from "./speed-strip-renderer";
import { roundedHeadingDeg } from "./sampled-angle-motion";
import { FlightStatusBadgeRenderer, type FlightStatusPresentation } from "./flight-status-badges";

export function instrumentElement<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Flight instrument is missing: ${selector}`);
  return element;
}

export function pictureInPictureStatus(snapshot: EditionSnapshot) {
  const target = snapshot.connected ? snapshot.strikeSelection?.target ?? snapshot.navigation?.target ?? null : null;
  const seconds = snapshot.timer.remainingSec === null ? null : Math.max(0, Math.ceil(snapshot.timer.remainingSec));
  return {
    connectionText: snapshot.connected ? "已连接" : "待连接",
    aircraftText: snapshot.flight.aircraft || "机型待识别",
    targetText: target?.label ?? null,
    targetOffset: target ? `机头 ${target.relativeDeg >= 0 ? "+" : ""}${target.relativeDeg.toFixed(1)}°` : "",
    timerText: seconds === null ? "--:--" : `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`,
    suppressReleasePrompt: !target,
  };
}
export type PictureInPictureStatus = ReturnType<typeof pictureInPictureStatus>;

/** The complete instrument layout. Hosts own window controls and optional maps;
 * editions may add instruments, but never replace the shared layout or renderers. */
export class FlightInstruments {
  readonly root: HTMLElement;
  readonly #heading: PictureInPictureHeadingRenderer;
  readonly #speed: SpeedStripRenderer;
  readonly #badges: FlightStatusBadgeRenderer;
  readonly #resize: ResizeObserver;
  readonly #fit: () => void;
  readonly #connection: HTMLElement;
  readonly #infoToggle: HTMLElement;
  readonly #aircraftInfo: HTMLElement;
  readonly #aircraftName: HTMLElement;
  readonly #limit: HTMLElement;
  readonly #timer: HTMLElement;
  readonly #altitude: HTMLElement;
  readonly #climb: HTMLElement;
  readonly #altSlot: HTMLElement;
  readonly #course: HTMLElement;
  readonly #reference: HTMLElement;
  readonly #turn: HTMLElement;
  readonly #error: HTMLElement;
  readonly #target: HTMLElement;
  readonly #targetName: HTMLElement;
  readonly #targetOffset: HTMLElement;

  constructor(host: HTMLElement, options: { guidance?: typeof headingGuidance; drawAirfieldModule?: HeadingAirfieldModulePainter;
    onCycleTarget?: () => void; trailingAction?: HTMLElement; drawLandingBackground?: LandingFramePainter }) {
    const document = host.ownerDocument;
    host.classList.add("flight-instruments-host");
    this.root = document.createElement("section");
    this.root.className = "flight-instruments pip-primary";
    this.root.setAttribute("aria-label", "综合飞行仪表");
    this.root.innerHTML = `
      <header class="pip-header">
        <strong class="pip-timer" id="pip-timer">--:--</strong>
        <strong class="pip-target" id="pip-target" hidden>
          <span class="pip-target-copy"><span id="pip-target-name"></span><span id="pip-target-offset"></span></span>
        </strong>
        <div class="pip-actions" aria-label="状态与快捷操作">
          <div class="instrument-badges pip-instrument-badges" aria-label="飞行状态"><span class="instrument-badge flight-phase-badge" id="pip-flight-phase-badge" hidden></span><span class="instrument-badge gear-status-badge" id="pip-gear-status-badge" hidden></span></div>
          <button type="button" class="pip-info-toggle" data-action-icon="▾" popovertarget="pip-info" title="查看机型、限速与连接状态">状态</button>
          <div id="pip-info">
            <span class="pip-aircraft-info" id="pip-aircraft-info" hidden><span id="pip-aircraft"></span></span>
            <span class="pip-status-badge" id="pip-limit-status" title="尚未匹配当前机型的速度限制；速度读数仍可显示。" hidden>限速待匹配</span>
            <span class="pip-status-badge" id="pip-connection" role="status">待连接</span>
          </div>
        </div>
      </header>
      <section class="pip-heading">
        <canvas id="pip-heading-canvas" aria-label="航向带"></canvas>
        <span class="nav-waiting">等待飞行数据</span>
        <div class="nav-steer">
          <span id="nav-bearing"></span><span id="nav-reference"></span><span class="nav-alt-slot"></span>
          <i class="nav-rule" aria-hidden="true"></i>
          <strong id="nav-turn"></strong><strong id="nav-error"></strong>
        </div>
        <div class="pip-heading-value"><span>HDG</span><strong id="pip-heading-value">---</strong></div>
        <div class="nav-wing nav-own" title="机后俯视，飞机放大显示。低空时圆环标示估算的机下地面位置。缺少姿态读数时按水平显示。ALT 为海拔，AGL 为地形估算净空。">
          <span id="nav-altitude"></span>
          <canvas id="nav-attitude" aria-hidden="true"></canvas>
          <span id="nav-climb"></span>
        </div>
      </section>
      <footer class="pip-footer">
        <section class="speed-strip level-safe pip-speed" id="pip-speed-strip" aria-label="超速提示">
          <div class="speed-strip-head"><span class="speed-state" id="pip-speed-state" hidden></span><strong class="speed-value" id="pip-speed-value">IAS —</strong></div>
          <div class="speed-track" id="pip-speed-track" aria-hidden="true" hidden><i id="pip-speed-fill"></i><b class="mark caution" id="pip-speed-caution"></b><b class="mark warning" id="pip-speed-warning"></b><b class="mark critical" id="pip-speed-limit"></b></div>
          <div class="speed-strip-detail"><span id="pip-speed-mach" hidden></span></div>
        </section>
      </footer>`;
    host.replaceChildren(this.root);
    const info = instrumentElement(this.root, "#pip-info");
    const fit = () => {
      const width = host.clientWidth, height = host.clientHeight;
      if (!width || !height) return;
      const style = host.ownerDocument.defaultView!.getComputedStyle(host);
      const designScale = Math.min(width / Number(style.getPropertyValue("--instrument-width")), height / Number(style.getPropertyValue("--instrument-height")));
      const scale = Math.max(designScale, Math.min(1, width / 400, height / 130));
      const compact = width / scale < 700;
      this.root.classList.toggle("is-compact", compact);
      info.toggleAttribute("popover", compact);
      this.root.classList.toggle("is-tall", height > width * .49);
      this.root.style.width = `${width / scale}px`;
      this.root.style.height = `${height / scale}px`;
      this.root.style.transform = `translate(-50%, -50%) scale(${scale})`;
    };
    this.#resize = new document.defaultView!.ResizeObserver(() => {
      fit();
      this.#heading.resize();
    });
    this.#resize.observe(host);
    this.#fit = fit;
    // Keep both resize paths on the window that owns the instruments.
    document.defaultView!.addEventListener("resize", fit);
    fit();
    const part = <T extends Element = HTMLElement>(selector: string) => instrumentElement<T>(this.root, selector);
    this.#connection = part("#pip-connection");
    this.#infoToggle = part(".pip-info-toggle");
    this.#aircraftInfo = part("#pip-aircraft-info");
    this.#aircraftName = part("#pip-aircraft");
    this.#limit = part("#pip-limit-status");
    this.#timer = part("#pip-timer");
    this.#altitude = part("#nav-altitude");
    this.#climb = part("#nav-climb");
    this.#altSlot = part(".nav-alt-slot");
    this.#course = part("#nav-bearing");
    this.#reference = part("#nav-reference");
    this.#turn = part("#nav-turn");
    this.#error = part("#nav-error");
    this.#target = part("#pip-target");
    this.#targetName = part("#pip-target-name");
    this.#targetOffset = part("#pip-target-offset");
    if (options.onCycleTarget) {
      const cycle = document.createElement("button");
      cycle.type = "button";
      cycle.className = "pip-cycle-target";
      cycle.textContent = "切换目标";
      cycle.title = "点击切换到下一个导航目标";
      cycle.dataset.actionIcon = "↻";
      cycle.addEventListener("click", options.onCycleTarget);
      part(".pip-actions").append(cycle);
    }
    if (options.trailingAction) part(".pip-actions").append(options.trailingAction);
    this.#heading = new PictureInPictureHeadingRenderer({ view: document.defaultView!, canvas: part<HTMLCanvasElement>("#pip-heading-canvas"),
      readout: part("#pip-heading-value"), attitude: part<HTMLCanvasElement>("#nav-attitude"),
      onGuidance: (snapshot, guidance) => this.#updateNavigation(snapshot, guidance),
      guidance: options.guidance, drawAirfieldModule: options.drawAirfieldModule, drawLandingBackground: options.drawLandingBackground });
    this.#speed = new SpeedStripRenderer({ root: part("#pip-speed-strip"), state: part("#pip-speed-state"), value: part("#pip-speed-value"), mach: part("#pip-speed-mach"), track: part("#pip-speed-track"), fill: part("#pip-speed-fill"), markers: [part("#pip-speed-caution"), part("#pip-speed-warning"), part("#pip-speed-limit")] });
    this.#badges = new FlightStatusBadgeRenderer({ flight: part("#pip-flight-phase-badge"), gear: part("#pip-gear-status-badge") });
  }

  update(snapshot: EditionSnapshot, flightStatus: FlightStatusPresentation, extraTargets: readonly HeadingTapeTargetInput[] = []): void {
    const status = pictureInPictureStatus(snapshot);
    const tone = snapshot.mapDataMissing || snapshot.friendlyZoneNotice ? "notice" : snapshot.connected ? "connected" : "waiting";
    const message = snapshot.mapDataMissing ? "8111 缺图" : snapshot.friendlyZoneNotice;
    const compact = snapshot.mapDataMissing ? "8111 缺图" : snapshot.friendlyZoneNotice ? "己方失守" : "状态";
    const detail = snapshot.mapDataMissing ? "用游戏电脑访问 localhost:8111 确认。若同样缺图，完全退出所有战雷客户端后重启游戏。"
      : snapshot.friendlyZoneNotice || (snapshot.connected ? "已接收到游戏遥测数据" : "等待游戏遥测数据，请确认 Bridge 已运行");
    if (this.#connection.dataset.tone !== tone || this.#connection.textContent !== (message || status.connectionText)) {
      this.#connection.dataset.tone = tone;
      this.#connection.textContent = message || status.connectionText;
      this.#connection.title = detail;
      this.#infoToggle.textContent = compact;
      this.#infoToggle.title = message ? detail : "查看机型、限速与连接状态";
    }
    if (this.#aircraftInfo.hidden === snapshot.connected) this.#aircraftInfo.hidden = !snapshot.connected;
    const name = flightStatus.aircraftName || status.aircraftText;
    const code = snapshot.flight.aircraft;
    const title = !code ? "等待游戏提供机型信息" : name === code ? code : `${name} · ${code}`;
    if (this.#aircraftName.textContent !== name) this.#aircraftName.textContent = name;
    if (this.#aircraftInfo.title !== title) this.#aircraftInfo.title = title;
    const hideLimit = !snapshot.connected || snapshot.flight.overspeed.matched;
    if (this.#limit.hidden !== hideLimit) this.#limit.hidden = hideLimit;
    if (this.#timer.textContent !== status.timerText) this.#timer.textContent = status.timerText;
    const landing = landingPresentation(snapshot.landing).compact;
    const label = landing || status.targetText || "";
    const offset = landing ? "" : status.targetOffset;
    if (this.#targetName.textContent !== label || this.#targetOffset.textContent !== offset) {
      if (this.#targetName.textContent !== label) this.#targetName.textContent = label;
      if (this.#targetOffset.textContent !== offset) this.#targetOffset.textContent = offset;
      this.#target.title = offset ? `${label} · ${offset}` : label;
      this.#target.hidden = !label;
    }
    this.root.classList.toggle("is-landing", snapshot.landing?.settings.enabled === true);
    this.#heading.update(snapshot, extraTargets);
    this.#speed.update(snapshot);
    this.#badges.update(flightStatus);
  }

  #updateNavigation(snapshot: EditionSnapshot, guidance: HeadingGuidance): void {
    const write = (element: HTMLElement, text: string) => {
      if (element.textContent !== text) element.textContent = text;
    };
    const { flight, connected } = snapshot;
    const { target, correction } = guidance;
    const rate = Math.round(flight.verticalSpeedMps);
    const label = target ? correction?.action ?? "" : connected ? "选择目标" : "航向修正";
    const bearing = target && Number.isFinite(target.bearingDeg) ? roundedHeadingDeg(target.bearingDeg) : null;
    write(this.#altitude, connected ? `ALT ${Math.round(flight.altitudeM)} m` : "ALT  —");
    write(this.#altSlot, this.#altitude.textContent ?? "");
    write(this.#climb, connected ? `${rate > 0 ? "↑ " : rate < 0 ? "↓ " : ""}${Math.abs(rate)} m/s` : "— m/s");
    write(this.#course, !guidance.correctionReference && bearing !== null && bearing !== roundedHeadingDeg(flight.headingDeg)
      ? `BRG ${String(bearing).padStart(3, "0")}°` : "");
    write(this.#reference, guidance.correctionReference ?? "");
    write(this.#turn, label);
    write(this.#error, target ? correction?.angle ?? "" : "");
    this.root.classList.toggle("no-flight", !connected);
    this.root.classList.toggle("no-heading", !connected && !snapshot.mapObjectsFresh);
    this.root.classList.toggle("no-course", !target);
    this.root.classList.toggle("is-aligned", !!target && !correction?.angle);
  }

  close(): void { this.#resize.disconnect(); this.root.ownerDocument.defaultView!.removeEventListener("resize", this.#fit); this.#heading.close(); }
}
