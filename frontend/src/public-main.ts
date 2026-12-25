import { bindMapNotices, mountWebShell } from "./runtime/web-shell";
import "../../docs/assets/bomana-header.js";
import { editionPolicy } from "./runtime/edition-policy";
import { PublicRuntime, BrowserRuntimeSettingsStore, BrowserTimerCheckpointStore } from "./runtime/public-runtime";
import type { EditionSnapshot, EditionCommand } from "./runtime/runtime-types";
import { BrowserSortieRecoveryStore } from "./runtime/sortie-recovery";
import { loadAircraftParameters, loadStrikeResources } from "./runtime/runtime-resources";
import { TelemetrySource, type Official8111Frame } from "./runtime/telemetry-source";
import { AutoConnectionLoop, connectionRetryLabel, type AutoConnectionState } from "./runtime/auto-connection-loop";
import { mountFlightRecorder } from "./runtime/flight-recorder";
import { flightRecordingContext, type RecordingContext } from "./runtime/flight-recording";
import { LatestSampleProcessor } from "./runtime/latest-sample-processor";
import { bindPageSession, isPageReload } from "./runtime/page-session";
import { initializeWebShellLayout } from "./runtime/web-shell-layout";
import { IncompatibleBridgeError } from "./runtime/bridge-discovery";
import { fuelPresentation } from "./runtime/fuel-presentation";
import { LandingPanel } from "./runtime/landing-panel";
import { StrikeEncyclopedia, type AirportModule } from "./runtime/strike-encyclopedia";
import { bindStrikeBattleRating } from "./runtime/strike-br-selection";
import { PipRiskConsentStore } from "./runtime/pip-risk-consent";
import { readPipMapVisible } from "./runtime/pip-map-preference";
import { WindowClock } from "./runtime/window-clock";
import type { PublicFlightInstruments } from "./runtime/public-flight-instruments";
import { FlightStatusPresenter, type FlightStatusPresentation } from "./runtime/flight-status-badges";
import { SoundCues, SoundCuePreferencesStore, type SoundCuePreset } from "./runtime/sound-cues";
import { bindSoundCueStatus } from "./runtime/sound-cue-status";
import { SharedTimerSession } from "./runtime/shared-timer";
import { applyTheme, readTheme, saveTheme, type WebTheme } from "./runtime/theme-preference";
import type { DesktopMobilePairingOffer } from "./runtime/mobile-pairing";
import type { PublicNavigationMap } from "./runtime/public-pip-mini-map";
import type { PublicPictureInPicture } from "./runtime/public-pip";

const edition = editionPolicy(__BOMANA_EDITION__);
mountWebShell(element("hud-top"), element("hud-left"));
const presentMap = bindMapNotices(() => render(runtime.snapshot()));
if (edition.channel === "Enhanced") throw new Error("private edition requires its own entry point");
const aircraftParameters = await loadAircraftParameters();
const encyclopedia = new StrikeEncyclopedia(await loadStrikeResources(aircraftParameters));
const pipConsent = new PipRiskConsentStore();
const pageClock = new WindowClock(() => window);
const settings = new BrowserRuntimeSettingsStore(edition.channel);
const runtime = new PublicRuntime({ edition, aircraftParameters, settingsStore: settings,
  resumeTimerOnReload: isPageReload(),
  timerCheckpointStore: new BrowserTimerCheckpointStore(edition.channel),
  sortieRecoveryStore: edition.channel === "Lite" ? null : new BrowserSortieRecoveryStore(edition.channel) });
const telemetry = new TelemetrySource("", fetch, Date.now, { includeGameChat: false });
const flightRecorder = mountFlightRecorder(element("recording-settings"), edition.channel);
const landingPanel = new LandingPanel(element("landing-slot"), landing => execute({ type: "landing.configure", landing }));
const soundStore = new SoundCuePreferencesStore();
const sound = new SoundCues(soundStore.load());
bindSoundCueStatus(sound, element("connect").parentElement!);
const timerSyncStatus = document.createElement("small");
timerSyncStatus.id = "timer-sync-status"; timerSyncStatus.setAttribute("role", "status");
element("connect").parentElement!.append(timerSyncStatus);
const timerSession = new SharedTimerSession({ runtime, mobile: document.body.dataset.mobilePaired === "true",
  onStatus: message => { timerSyncStatus.textContent = message; } });
let connectionState: AutoConnectionState | null = null;
window.setInterval(() => {
  void timerSession.refresh();
  renderTimer(timerSession.project(runtime.snapshot()));
  if (connectionState?.phase === "waiting") text("connection-detail", connectionRetryLabel(connectionState));
}, 100);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void timerSession.refresh(true);
});
let map: PublicNavigationMap | null = null;
let pip: PublicPictureInPicture | null = null;
let instruments: PublicFlightInstruments | null = null;
let pairing: DesktopMobilePairingOffer | null = null;
let pairingBusy = false;
let latestFrame: Official8111Frame | null = null;
const flightPresenter = new FlightStatusPresenter();
let latestFlightStatus: FlightStatusPresentation | null = null;
document.body.dataset.edition = edition.channel;
text("edition-name", edition.displayName);
text("edition-access", edition.channel.toUpperCase());
for (const node of document.querySelectorAll<HTMLElement>(".standard-only")) node.hidden = edition.channel === "Lite";
if (document.body.dataset.mobilePaired === "true") { element("open-mobile-pairing").hidden = true; element("toggle-pip").hidden = true; }
if (!window.isSecureContext || !("documentPictureInPicture" in window)) {
  element<HTMLButtonElement>("toggle-pip").disabled = true;
  element("toggle-pip").title = "置顶导航窗需要桌面 Edge / Chrome 的 HTTPS 页面";
}
if (__BOMANA_EDITION__ !== "Lite") {
  const { PublicNavigationMap } = await import("./runtime/public-pip-mini-map");
  const { PublicPictureInPicture } = await import("./runtime/public-pip");
  const { PublicFlightInstruments: Instruments } = await import("./runtime/public-flight-instruments");
  const { observeFlightDisplayMode } = await import("./runtime/flight-display-mode");
  map = new PublicNavigationMap(element<HTMLCanvasElement>("navigation-map"), selectTarget);
  pip = new PublicPictureInPicture(selectTarget, cycleTarget, (visible) => { element<HTMLInputElement>("pip-map-visible").checked = visible; }, map);
  instruments = new Instruments(element("flight-instruments"), { onCycleTarget: cycleTarget,
    airHost: element("navigation-map").parentElement!, paintBasemap: (context, rect) => map!.paintBasemap(context, rect) });
  observeFlightDisplayMode(mode => sound.setAirRealistic(mode === "air-realistic"));
}
initializeWebShellLayout(element("hud-top"), element("hud-left"));
let recorderContext: RecordingContext = {};
const processor = new LatestSampleProcessor(async (frame: Official8111Frame) => {
  latestFrame = frame;
  const snapshot = await runtime.ingest(frame);
  recorderContext = flightRecordingContext(snapshot);
  render(snapshot);
}, showError);
const connection = new AutoConnectionLoop<Official8111Frame>({
  attempt: (signal) => telemetry.readFrame(signal),
  isConnected: (frame) => frame.bridgeReachable || runtime.snapshot().phase === "alive" || runtime.snapshot().phase === "loss-pending",
  onSample: (frame) => { flightRecorder.record(frame, recorderContext); processor.push(frame); }, onInterrupt: () => telemetry.cancelPending(),
  wait: (milliseconds, signal) => pip ? pip.wait(milliseconds, signal) : pageClock.wait(milliseconds, signal),
  onState: (state) => {
    connectionState = state;
    const connecting = state.phase === "connecting";
    const incompatible = state.error instanceof IncompatibleBridgeError;
    element<HTMLButtonElement>("connect").disabled = connecting;
    if (!connecting) element("update-bridge").hidden = !incompatible;
    if (state.phase === "connected") {
      text("connect", "重新检测");
      return;
    }
    text("connect", connecting ? "连接中" : "立即重试");
    element("connection-badge").className = connecting ? "connection connecting" : "connection offline";
    text("status", connecting ? "正在连接 Bridge" : incompatible ? "Bridge 需要更新" : "Bridge 未连接");
    text("connection-detail", connecting ? "检测本机服务" : connectionRetryLabel(state));
  },
});
bindPageSession({ document, window, save: () => runtime.saveTimerCheckpoint(), suspend: () => connection.stop(),
  reconcileTimer: history => runtime.reconcileTimerAfterResume(history), reconnect: () => connection.retryNow() });
on("connect", () => connection.retryNow());
on("reset-timer", () => execute({ type: "timer.reset" }));
on("undo-sortie-reset", () => execute({ type: "sortie.undo-reset" }));
on("cycle-navigation-target", cycleTarget);
on("clear-navigation-target", () => execute({ type: "navigation.resume-auto" }));
element<HTMLSelectElement>("navigation-select").addEventListener("change", (event) => selectTarget((event.target as HTMLSelectElement).value));
on("toggle-pip", () => {
  if (pipConsent.accepted()) {
    const snapshot = runtime.snapshot();
    const flightStatus = currentFlightStatus(snapshot);
    void pip?.toggle(snapshot, flightStatus).catch(showError);
  }
  else element<HTMLDialogElement>("pip-risk-dialog").showModal();
});
on("accept-pip-risk", () => {
  pipConsent.accept(element<HTMLInputElement>("remember-pip-risk").checked);
  element<HTMLDialogElement>("pip-risk-dialog").close();
  const snapshot = runtime.snapshot();
  const flightStatus = currentFlightStatus(snapshot);
  void pip?.toggle(snapshot, flightStatus).catch(showError);
});
on("cancel-pip-risk", () => element<HTMLDialogElement>("pip-risk-dialog").close());
function openSettings(): void {
  element<HTMLInputElement>("cycle-minutes").value = String(timerSession.project(runtime.snapshot()).timer.cycleMinutes);
  element<HTMLSelectElement>("theme-select").value = readTheme();
  element<HTMLInputElement>("sound-enabled").checked = sound.enabled;
  element<HTMLSelectElement>("sound-preset").value = sound.preferences.timerPreset;
  element<HTMLTextAreaElement>("checklist-items").value = runtime.snapshot().checklist?.items.join("\n") ?? "";
  text("settings-feedback", "");
  element<HTMLDialogElement>("settings-dialog").showModal();
  element("settings-scroll").scrollTop = 0;
}
on("open-settings", openSettings);
on("open-timer-settings", () => {
  openSettings();
  const cycle = element<HTMLInputElement>("cycle-minutes");
  cycle.focus();
  cycle.select();
});
on("close-settings", () => element<HTMLDialogElement>("settings-dialog").close());
element<HTMLFormElement>("settings-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const save = element<HTMLButtonElement>("save-settings");
  if (save.disabled) return;
  save.disabled = true;
  text("settings-feedback", "正在保存…");
  void saveSettings()
    .catch(error => text("settings-feedback", error instanceof Error ? error.message : "保存失败，请重试"))
    .finally(() => { save.disabled = false; });
});
element<HTMLInputElement>("pip-map-visible").checked = readPipMapVisible("Standard");
element("pip-map-visible").addEventListener("change", () => pip?.setMapVisible(element<HTMLInputElement>("pip-map-visible").checked));
on("open-mobile-pairing", () => { void openPairing(false); });
on("regenerate-mobile-pairing", () => { void openPairing(true); });
on("generate-mobile-pairing", () => { void generateQR().catch(showError); });
on("close-mobile-pairing", () => element<HTMLDialogElement>("mobile-pairing-dialog").close());
document.addEventListener("keydown", (event) => {
  if (event.ctrlKey && event.key.toLowerCase() === "z" && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) && runtime.snapshot().sortieContinuity.resetUndo) {
    event.preventDefault(); execute({ type: "sortie.undo-reset" });
  }
});
render(runtime.snapshot());
connection.start();
for (const value of encyclopedia.roomMaxBattleRatings()) element<HTMLSelectElement>("room-br").add(new Option(value.toFixed(1), String(value)));
element<HTMLSelectElement>("room-br").value = String(encyclopedia.roomMaxBattleRatings().at(-1));
element<HTMLSelectElement>("damage-aircraft").replaceChildren(new Option("全部机型", ""), ...encyclopedia.aircraft().map((aircraft) => new Option(aircraft.displayName, aircraft.id)));
bindStrikeBattleRating(encyclopedia, element<HTMLSelectElement>("damage-aircraft"), element<HTMLSelectElement>("room-br"), element("damage-br-note"));
const damageWeapons = (): void => { element<HTMLSelectElement>("damage-weapon").replaceChildren(...encyclopedia.weapons(element<HTMLSelectElement>("damage-aircraft").value || undefined).map((weapon) => new Option(weapon.displayNameZh || weapon.displayName, weapon.weaponId))); };
damageWeapons();
element("damage-aircraft").addEventListener("change", damageWeapons);
on("calculate-damage", () => {
  try {
    const targetKind = element<HTMLSelectElement>("damage-target").value === "airport_module" ? "airport_module" : "bombing_point";
    const result = encyclopedia.calculate({ roomMaxBr: Number(element<HTMLSelectElement>("room-br").value), targetKind,
      airportModule: targetKind === "airport_module" ? element<HTMLSelectElement>("airport-module").value as AirportModule : undefined,
      weaponId: element<HTMLSelectElement>("damage-weapon").value });
    text("damage-result", result.practicalCount === null ? result.message : `建议 ${result.practicalCount} 枚 · 满血 ${result.fullDestroyCount} 枚 · 单发 ${Math.round(result.damagePerHitMissionHp!)} HP`);
  } catch (error) { text("damage-result", error instanceof Error ? error.message : "无法计算"); }
});
void fetch("https://bomana.ruikang.wang/app/app-release.json", { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" }).then(async (response) => {
  if (!response.ok) return;
  const release: unknown = await response.json();
  if (release && typeof release === "object" && "app_web_version" in release && typeof release.app_web_version === "string") text("app-web-version", `Web ${release.app_web_version}`);
}).catch(() => {});

function render(snapshot: EditionSnapshot): void {
  snapshot = timerSession.project(snapshot);
  landingPanel.update(snapshot.landing);
  const gameActive = snapshot.connected && latestFrame?.state?.valid !== false && latestFrame?.indicators?.valid !== false;
  if (connectionState?.phase === "connected") {
    const reachable = latestFrame?.bridgeReachable;
    const badge = element("connection-badge");
    const kind = !reachable ? "connection offline" : gameActive && !snapshot.mapDataMissing ? "connection online" : "connection waiting-game";
    if (badge.className !== kind) badge.className = kind;
    text("status", !reachable ? "Bridge 未连接" : snapshot.mapDataMissing ? "8111 地图数据缺失" : !gameActive ? "Bridge 已连接 · 等待游戏出击" : "Bridge 已连接 · 飞行中");
    const dataLabel = aircraftParameters.version ? `机型数据 ${aircraftParameters.version}` : "飞行数据同步中";
    text("connection-detail", !reachable ? "请从启动器运行 Bridge" : snapshot.mapDataMissing ? "请在游戏电脑查看 localhost:8111" : gameActive ? dataLabel : "进入对局后自动同步");
  }
  renderTimer(snapshot);
  snapshot = presentMap(snapshot);
  const undo = snapshot.sortieContinuity.resetUndo;
  element("undo-sortie-reset").hidden = !undo || undo.expiresAtMs <= Date.now();
  element("sortie-reset-undo").hidden = element("undo-sortie-reset").hidden;
  if (edition.channel === "Lite") return;
  const aircraftName = snapshot.flight.aircraft ? aircraftParameters.displayName(snapshot.flight.aircraft) : "";
  text("aircraft", aircraftName || "等待飞机");
  for (const [id, value] of [["ias-value", snapshot.flight.iasKmh], ["tas-value", snapshot.flight.tasKmh], ["altitude", snapshot.flight.altitudeM], ["heading-value", snapshot.flight.headingDeg]] as const) text(id, Math.round(value).toString());
  if (snapshot.flight.tasObserved === false) text("tas-value", "—");
  const target = snapshot.navigation?.target;
  text("navigation-target", target?.label ?? "暂无目标");
  text("navigation-bearing", target ? `${Math.round(target.bearingDeg).toString().padStart(3, "0")}°` : "---");
  text("navigation-distance", target ? `${target.distanceKm.toFixed(1)} km` : "---");
  const select = element<HTMLSelectElement>("navigation-select");
  const options = snapshot.navigation?.items ?? [];
  if ([...select.options].map((option) => option.value).join("|") !== options.map((item) => item.id).join("|")) {
    select.replaceChildren(...options.map((item) => new Option(item.label, item.id)));
  }
  select.value = target?.id ?? "";
  const fuel = snapshot.fuel;
  element("fuel-panel").hidden = !fuel;
  if (fuel) {
    const display = fuelPresentation(fuel);
    for (const [id, value] of [["fuel-current-total", display.currentTotal], ["fuel-source", display.sourceLabel === display.currentTotal ? "" : display.sourceLabel], ["return-fuel", display.returnRequirement], ["fuel-balance", display.balance], ["fuel-rate", display.consumption], ["fuel-detail", display.detail], ["fuel-advice", display.advice]]) text(id!, value!);
    element("fuel-level-fill").style.width = `${display.currentPercent}%`;
    element("fuel-return-marker").style.left = `${display.returnMarkerPercent}%`;
    element("fuel-return-marker").hidden = !display.returnAvailable;
  }
  const checklist = snapshot.checklist;
  const list = element("checklist");
  if (list.dataset.items !== JSON.stringify(checklist?.items)) {
    list.dataset.items = JSON.stringify(checklist?.items);
    list.replaceChildren(...(checklist?.items ?? []).map((item, index) => {
      const label = document.createElement("label"), input = document.createElement("input"), copy = document.createElement("span");
      input.type = "checkbox"; input.addEventListener("change", () => execute({ type: "checklist.toggle", index })); copy.textContent = item; label.append(input, copy); return label;
    }));
  }
  list.querySelectorAll<HTMLInputElement>("input").forEach((input, index) => { input.checked = checklist?.checked[index] ?? false; });
  text("alerts", snapshot.alerts.join(" · ") || "当前无告警");
  const flightStatus = flightPresenter.update(snapshot, aircraftName);
  latestFlightStatus = flightStatus;
  instruments?.update(snapshot, flightStatus); map?.update(snapshot, latestFrame?.mapInfo ?? null); pip?.update(snapshot, flightStatus);
  element("map-empty").hidden = gameActive && !!snapshot.navigation?.player;
}
function renderTimer(snapshot: EditionSnapshot): void {
  const seconds = snapshot.timer.remainingSec === null ? null : Math.max(0, Math.ceil(snapshot.timer.remainingSec));
  text("timer", seconds === null ? "--:--" : `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`);
  text("timer-cycle", snapshot.timer.cycle === null ? "等待出击" : `第 ${snapshot.timer.cycle} 周期 · ${snapshot.timer.cycleMinutes} 分钟`);
  element("timer-progress").style.width = `${snapshot.timer.progress * 100}%`;
  sound.update(snapshot);
}
function currentFlightStatus(snapshot: EditionSnapshot): FlightStatusPresentation {
  if (latestFlightStatus) return latestFlightStatus;
  const status = flightPresenter.update(snapshot);
  latestFlightStatus = status;
  return status;
}
function execute(command: EditionCommand): void {
  void (command.type === "timer.reset" || command.type === "timer.set-cycle"
    ? timerSession.command(command) : runtime.command(command)).then(render).catch(showError);
}
function selectTarget(id: string): void { if (id) execute({ type: "navigation.select", targetId: id }); }
function cycleTarget(): void {
  const navigation = runtime.snapshot().navigation;
  const items = navigation?.items ?? [];
  if (!items.length) return;
  const index = items.findIndex((item) => item.id === navigation?.target?.id);
  selectTarget(items[(index + 1) % items.length]!.id);
}
async function saveSettings(): Promise<void> {
  await timerSession.command({ type: "timer.set-cycle", minutes: Number(element<HTMLInputElement>("cycle-minutes").value) });
  if (edition.capabilities.checklist) await runtime.command({ type: "checklist.set", items: element<HTMLTextAreaElement>("checklist-items").value.split("\n") });
  const theme = element<HTMLSelectElement>("theme-select").value as WebTheme; applyTheme(theme); saveTheme(theme);
  const preferences = sound.configure({ ...sound.preferences, masterEnabled: element<HTMLInputElement>("sound-enabled").checked, timerPreset: element<HTMLSelectElement>("sound-preset").value as SoundCuePreset });
  soundStore.save(preferences); await sound.enable().catch(showError); render(runtime.snapshot()); element<HTMLDialogElement>("settings-dialog").close();
}
async function openPairing(forceNew: boolean): Promise<void> {
  if (pairingBusy) return;
  pairingBusy = true;
  const dialog = element<HTMLDialogElement>("mobile-pairing-dialog"); if (!dialog.open) dialog.showModal();
  element("mobile-pairing-qr").hidden = true; text("mobile-pairing-code", ""); text("mobile-pairing-status", "正在检查 Bridge…");
  try {
    const { beginDesktopMobilePairing } = await import("./runtime/mobile-pairing");
    pairing = await beginDesktopMobilePairing({ edition: "Standard", forceNew, soundPreferences: sound.preferences });
    element<HTMLSelectElement>("mobile-pairing-networks").replaceChildren(...pairing.networks.map((network) => new Option(`${network.interface} · ${network.address}`, network.endpoint)));
    text("mobile-pairing-code", `备用配对码：${pairing.pairingCode}`);
    text("mobile-pairing-status", "无需登录。选择手机所在 Wi-Fi，用系统相机扫描二维码。");
    await generateQR();
  } catch (error) { pairing = null; text("mobile-pairing-status", error instanceof Error ? error.message : "配对失败"); }
  finally { pairingBusy = false; }
}
async function generateQR(): Promise<void> {
  if (!pairing) return;
  const endpoint = element<HTMLSelectElement>("mobile-pairing-networks").value;
  if (!endpoint) throw new Error("Bridge 没有可用于手机配对的局域网地址。");
  const qr = await import("qrcode"); const image = element<HTMLImageElement>("mobile-pairing-qr");
  image.src = await qr.toDataURL(pairing.pairingURL(endpoint), { width: 280, margin: 1, errorCorrectionLevel: "M" }); image.hidden = false;
}
function element<T extends HTMLElement = HTMLElement>(id: string): T { const node = document.getElementById(id); if (!node) throw new Error(`missing element: ${id}`); return node as T; }
function text(id: string, value: string): void {
  const node = element(id);
  if (node.textContent !== value) node.textContent = value;
}
function on(id: string, run: () => void): void { element(id).addEventListener("click", run); }
function showError(error: unknown): void { text("command-status", error instanceof Error ? error.message : "操作失败"); }

window.addEventListener("pagehide", event => { if (!event.persisted) instruments?.close(); });
