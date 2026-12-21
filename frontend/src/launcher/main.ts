import "../../../docs/assets/bomana-header.js";
import "./styles.css";
import { BridgeClient, BrowserAccessClient, type BridgeProbe, type BrowserAccess, type Channel } from "./launcher-client";
import { openBridgeAssetStore, type OfflineCacheStatus } from "../runtime/persistent-asset-store";
import {
  bridgeVersionState,
  fetchBridgeRelease,
  type BridgeRelease,
} from "./bridge-release";
import { fetchAppWebRelease, type AppWebRelease } from "./app-web-release";
import {
  acceptsAuthorizationCompletion,
  authorizationVerificationURL,
  beginAuthorizationAttempt,
  openAuthorizationPopup,
  type AuthorizationPopup,
} from "./launcher-auth-popup";

interface LauncherViewState {
  readonly bridge: BridgeProbe;
  readonly access: BrowserAccess;
  readonly cache: OfflineCacheStatus;
  readonly bridgeRelease: BridgeRelease | null;
  readonly appWebRelease: AppWebRelease | null;
}

const bridge = new BridgeClient(import.meta.env.VITE_BRIDGE_URL || "");
const cheemsPayBase = new URL(import.meta.env.VITE_CHEEMSPAY_BASE_URL || "https://pay.ruikang.wang");
const accessClient = new BrowserAccessClient(cheemsPayBase);
const bridgeReleaseURL = new URL("../downloads/bridge-release.json", new URL("./", location.href));
const appWebReleaseURL = new URL("../app/app-release.json", new URL("./", location.href));
const offlineStore = await openBridgeAssetStore();
let refreshing = false;
let bridgeProbeBusy = false;
let bridgeDownloadStarted = false;
let currentState: LauncherViewState | null = null;
let authorizationPopup: AuthorizationPopup | null = null;
let pendingAuthorizationCode = "";
let fallbackAccess: BrowserAccess | null = null;
let bridgeStatusRequest = 0;
let latestBridgeStatus = {
  bridge: { state: "disconnected", message: "等待 Bridge 连接" } as BridgeProbe,
  cache: unavailableCache("等待 Bridge 连接"),
  bridgeRelease: null as BridgeRelease | null,
  appWebRelease: null as AppWebRelease | null,
};
let cachePollTimer: number | undefined;
let cachePollAttempts = 0;

const hostState = required("launcher-host-state");
const flightTitle = required("flight-title");
const instruction = required("flight-instruction");
const quickLaunch = requiredLink("quick-launch");
const compare = requiredButton("compare");
const channelGrid = required("channel-grid");
const preferenceKey = "bomana:launcher:last-edition";
const accountLabel = required("account-label");
const accountDescription = required("account-description");
const accountActions = required("account-actions");
const activityMessage = required("activity-message");
const activityProgress = required("activity-progress");
const modeBadge = required("mode-badge");
const bridgePermissionGuide = required("bridge-permission-guide");
const toast = required("toast");
const authorizationCode = required("authorization-code");
const authorizationCodeValue = required("authorization-code-value");
const connectBridge = requiredButton("connect-bridge");
const downloadBridge = requiredLink("download-bridge");
const openBridge = requiredLink("open-bridge");
const cacheMapSummary = required("cache-map-summary");
const cacheMapList = required("cache-map-list");
const cachePanel = required("cache-panel");
const accountPanel = required("account-panel");
const bridgeTechnical = required("bridge-technical");
const bridgeVersionPanel = required("bridge-version-panel");
const bridgeVersionValue = required("bridge-version-value");
const bridgeVersionMessage = required("bridge-version-message");
const updateBridge = requiredLink("update-bridge");
const cacheTechnical = required("cache-technical");
const authorizationFallbackDialog = requiredDialog("authorization-fallback-dialog");
const authorizationFallbackCode = required("authorization-fallback-code");
const authorizationCurrentTab = requiredButton("authorization-current-tab");
const authorizationRetryPopup = requiredButton("authorization-retry-popup");
const authorizationFallbackClose = requiredButton("authorization-fallback-close");

compare.addEventListener("click", () => {
  const expanded = channelGrid.classList.toggle("expanded");
  compare.setAttribute("aria-expanded", String(expanded));
  compare.textContent = expanded ? "收起对比" : "功能对比";
});
window.addEventListener("pageshow", event => { if (event.persisted) void refresh(); });
required("refresh-catalog").addEventListener("click", () => void refresh());
connectBridge.addEventListener("click", () => void refreshBridge(true));
downloadBridge.addEventListener("click", markBridgeDownloadStarted);
updateBridge.addEventListener("click", markBridgeDownloadStarted);
authorizationCurrentTab.addEventListener("click", () => fallbackAccess && continueAuthorizationInCurrentPage(fallbackAccess));
authorizationRetryPopup.addEventListener("click", () => {
  const access = fallbackAccess;
  closeAuthorizationFallback();
  if (access) openPendingAuthorization(access);
});
authorizationFallbackClose.addEventListener("click", closeAuthorizationFallback);
authorizationFallbackDialog.addEventListener("close", () => { fallbackAccess = null; });
window.addEventListener("message", (event) => {
  if (!authorizationPopup || !pendingAuthorizationCode) return;
  if (acceptsAuthorizationCompletion(event, authorizationPopup, cheemsPayBase.origin, pendingAuthorizationCode)) {
    void pollAccess();
  }
});

const returnedFromAuthorization = consumeAuthorizationReturnMarker();
const requestedEnhancedSubscription = consumeEnhancedIntent();
void refresh().then(() => {
  if (returnedFromAuthorization && accessClient.hasPending()) void pollAccess();
  if (requestedEnhancedSubscription) {
    accountPanel.classList.add("intent-highlight");
    accountPanel.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => accountPanel.classList.remove("intent-highlight"), 3_000);
  }
});
window.setInterval(() => {
  if (!refreshing && accessClient.hasPending()) void pollAccess();
}, 5_000);

async function refresh(): Promise<void> {
  if (refreshing) return;
  refreshing = true;
  document.body.dataset.busy = "true";
  setActivity("正在连接…", .18);
  const [, access] = await Promise.all([
    refreshBridgeStatus(true),
    accessClient.snapshot(),
  ]);
  render({ ...latestBridgeStatus, access });
  refreshing = false;
  delete document.body.dataset.busy;
}

function render(state: LauncherViewState): void {
  const previous = currentState;
  currentState = state;
  const connected = state.bridge.state === "connected";
  cachePanel.classList.toggle("hidden", !state.access.enhanced || !connected);
  renderBridge(state.bridge, state.bridgeRelease, state.appWebRelease);
  if (state.access !== previous?.access) renderAccess(state.access);
  if (state.access !== previous?.access || previous?.bridge.state !== state.bridge.state) renderChannels(state);
  modeBadge.textContent = cacheModeLabel(state.cache.state);
  const mapCount = state.cache.mapCount ?? 0;
  const selectedMaps = state.cache.selectedMapCount ?? 0;
  const selectedCachedMaps = state.cache.selectedCachedMapCount ?? 0;
  const cachedBytes = state.cache.cachedBytes ?? state.cache.objectBytes;
  const totalBytes = state.cache.totalBytes ?? cachedBytes;
  const progress = totalBytes > 0 ? cachedBytes / totalBytes : state.cache.state === "ready" ? 1 : 0;
  setActivity(mapCount > 0
    ? `已选地图 ${selectedCachedMaps} / ${selectedMaps} 就绪 · ${cacheStateLabel(state.cache.state)}`
    : state.cache.error || "正在初始化本机地图缓存…", progress);
  cacheTechnical.textContent = !connected ? "连接 Bridge 后可查看" : `${state.cache.objectCount} 个对象 · ${formatSize(cachedBytes)} / ${formatSize(totalBytes)} · Bridge 本机存储`;
  cacheMapSummary.textContent = mapCount > 0 ? `共 ${mapCount} 张` : "暂无地图缓存";
  cacheMapList.replaceChildren(...(state.cache.maps ?? []).map((map) => {
    const row = document.createElement("span");
    row.className = `cache-map-row ${map.state}`;
    row.append(labelled(map.id, `${cacheMapStateLabel(map.state)} · ${formatSize(map.cachedBytes)} / ${formatSize(map.totalBytes)}`));
    return row;
  }));
}

function renderBridge(probe: BridgeProbe, release: BridgeRelease | null, appRelease: AppWebRelease | null): void {
  const connected = probe.state === "connected";
  const denied = probe.state === "permission-denied";
  const incompatible = probe.state === "incompatible";
  const blocked = probe.state === "blocked";
  required("connection-step").dataset.connected = String(connected);
  required("versions").textContent = [
    appRelease && `Web v${appRelease.appWebVersion}`,
    release && `Bridge v${release.bridgeVersion}`,
  ].filter(Boolean).join("  /  ");
  bridgePermissionGuide.classList.toggle("hidden", !denied);
  connectBridge.disabled = false;
  connectBridge.textContent = "重新检测";
  downloadBridge.classList.toggle("hidden", connected || denied || blocked);
  downloadBridge.classList.toggle("primary", incompatible || !bridgeDownloadStarted);
  connectBridge.classList.toggle("primary", denied || blocked || (!connected && bridgeDownloadStarted && !incompatible));
  openBridge.classList.toggle("hidden", !connected);
  hostState.className = connected ? "host-pill online" : "host-pill";
  renderBridgeVersion(probe, release, appRelease);
  if (connected) {
    const { capabilities } = probe;
    hostState.textContent = `Bridge v${capabilities.bridge_version} 已连接`;
    flightTitle.textContent = "飞行准备就绪";
    instruction.textContent = !updateBridge.classList.contains("hidden")
      ? `Bridge v${release?.bridgeVersion} 已发布，退出旧版后即可更新。`
      : "可直接启动常用版本，或在下方切换版本。";
    const provenance = capabilities.build_provenance === "github-actions-sigstore" ? "GitHub Sigstore 构建" : "本地未证明构建";
    bridgeTechnical.textContent = `${probe.endpoint} · 协议 v${capabilities.bridge_protocol} · ${provenance}`;
    openBridge.href = `${probe.endpoint}/`;
    bridgeDownloadStarted = false;
    return;
  }
  openBridge.removeAttribute("href");
  bridgeTechnical.textContent = probe.message;
  hostState.textContent = denied ? "本机访问受限" : incompatible ? "版本不兼容" : blocked ? "连接受阻" : "Bridge 未连接";
  flightTitle.textContent = denied ? "允许本地网络访问" : incompatible ? "更新 Bomana Bridge"
    : blocked ? "检查 Bridge 服务" : bridgeDownloadStarted ? "启动 Bridge" : "连接游戏数据";
  instruction.textContent = denied ? "在网站权限中允许“设备上的应用”，然后重新检测。"
    : incompatible ? "从系统托盘退出旧版，再下载并运行新版。"
    : blocked ? "请确认本机服务正常，或在下方「连接与诊断」中下载诊断工具。"
    : bridgeDownloadStarted ? "运行 BomanaBridge.exe，托盘图标出现后重新检测。"
    : "在游戏电脑上运行 BomanaBridge.exe，托盘图标出现后重新检测。";
}

function renderBridgeVersion(probe: BridgeProbe, release: BridgeRelease | null, appRelease: AppWebRelease | null): void {
  updateBridge.href = bridgeDownloadURL().toString();
  updateBridge.classList.add("hidden");
  const latest = release?.bridgeVersion ?? null;
  if (probe.state !== "connected") {
    bridgeVersionPanel.className = "bridge-version-panel checking";
    bridgeVersionValue.textContent = `本机 -- · 最新 ${latest ? `v${latest}` : "--"}`;
    bridgeVersionMessage.textContent = appRelease ? `App Web v${appRelease.appWebVersion}` : "线上版本暂不可用";
    return;
  }
  const local = probe.capabilities.bridge_version;
  const state = latest ? bridgeVersionState(local, latest) : "unknown";
  bridgeVersionPanel.className = `bridge-version-panel ${state}`;
  bridgeVersionValue.textContent = `本机 v${local} · 最新 ${latest ? `v${latest}` : "--"}`;
  bridgeVersionMessage.textContent = state === "outdated"
    ? "检测到更新，请退出旧 Bridge 后安装"
    : state === "current"
      ? `Bridge 已是最新 · App Web v${appRelease?.appWebVersion ?? "--"}`
      : state === "newer"
        ? "本机构建比线上版本更新"
        : "无法比较当前构建与线上版本";
  updateBridge.classList.toggle("hidden", state !== "outdated");
}

function renderAccess(access: BrowserAccess): void {
  accountActions.replaceChildren();
  accountLabel.textContent = access.accountLabel;
  required("subscribe").classList.toggle("hidden", access.enhanced || access.state === "pending");
  authorizationCode.classList.toggle("hidden", access.state !== "pending");
  if (access.state === "pending") {
    accountDescription.textContent = "在 CheemsPay 页面确认本次浏览器授权";
    authorizationCodeValue.textContent = access.userCode || "——";
    if (access.verificationURL) {
      accountActions.append(actionButton("打开授权窗口", "primary", () => openPendingAuthorization(access)));
      accountActions.append(actionButton("在当前页继续", "secondary", () => continueAuthorizationInCurrentPage(access)));
    }
    accountActions.append(actionButton("我已确认", "secondary", () => pollAccess()));
    return;
  }
  if (access.state === "authorized") {
    accountDescription.textContent = access.enhanced
      ? `超级爆弹版 · ${access.offline ? "离线授权" : "已授权"}` + (access.localValidUntil
        ? ` · 本机授权至 ${new Date(access.localValidUntil).toLocaleDateString("zh-CN")}` : "")
      : "当前使用免费版";
    accountActions.append(linkButton("管理账户", new URL("/account", cheemsPayBase), "secondary"));
    accountActions.append(actionButton("退出授权", "text-button", () => {
      accessClient.clearAuthorization();
      return refresh();
    }));
    return;
  }
  if (access.state === "signed_out") {
    accountLabel.textContent = "CheemsPay";
    accountDescription.textContent = "免费版无需登录，订阅用户登录后可使用超级爆弹版。";
    accountActions.append(actionButton("登录 CheemsPay", "secondary", () => beginAccess()));
    return;
  }
  accountDescription.textContent = "账户服务暂不可用，仍可使用轻量版和标准版。";
  accountActions.append(actionButton("重试账户状态", "secondary", () => refresh()));
}

function renderChannels(state: LauncherViewState): void {
  const connected = state.bridge.state === "connected";
  const { access } = state;
  required("edition-title").textContent = connected ? "选择版本" : "版本一览";
  let preferred: Channel = access.enhanced ? "Enhanced" : "Standard";
  try {
    const saved = localStorage.getItem(preferenceKey);
    if (saved === "Lite" || saved === "Standard" || (saved === "Enhanced" && access.enhanced)) preferred = saved;
  } catch { /* Storage is optional. */ }
  quickLaunch.classList.toggle("hidden", !connected);
  if (connected) {
    quickLaunch.href = appWebURL(preferred).href;
    quickLaunch.textContent = `启动${displayChannel(preferred)}`;
  } else quickLaunch.removeAttribute("href");

  for (const channel of ["Lite", "Standard", "Enhanced"] as const) {
    const card = required(channel);
    card.querySelector(".channel-entry")?.remove();
    const badge = card.querySelector(".badge")!;
    const locked = channel === "Enhanced" && !access.enhanced;
    badge.textContent = channel !== "Enhanced" ? "免费" : !locked ? "已授权" : "订阅";
    if (!connected) continue;
    if (!locked) {
      const entry = linkButton(`进入${displayChannel(channel)}`, appWebURL(channel), "channel-entry");
      entry.addEventListener("click", () => {
        try { localStorage.setItem(preferenceKey, channel); } catch { /* Storage is optional. */ }
      });
      card.append(entry);
    } else if (access.state === "authorized") {
      card.append(linkButton("查看超级爆弹版订阅", cheemsPayBase, "channel-entry"));
    } else if (access.state === "pending") {
      badge.textContent = "待确认";
      card.append(actionButton("继续授权", "channel-entry", () => openPendingAuthorization(access)));
    } else {
      badge.textContent = access.state === "signed_out" ? "登录授权" : "重试授权";
      card.append(actionButton(badge.textContent, "channel-entry", access.state === "signed_out" ? beginAccess : refresh));
    }
  }
}

function bridgeDownloadURL(): URL {
  return new URL("../downloads/BomanaBridge.exe", new URL("./", location.href));
}

function markBridgeDownloadStarted(): void {
  if (bridgeDownloadStarted) return;
  bridgeDownloadStarted = true;
  window.setTimeout(() => {
    if (!currentState || currentState.bridge.state === "connected") return;
    renderBridge(currentState.bridge, currentState.bridgeRelease, currentState.appWebRelease);
    renderChannels(currentState);
  }, 0);
}

function appWebURL(channel: Channel): URL {
  const base = import.meta.env.VITE_APP_WEB_BASE_URL
    ? new URL(import.meta.env.VITE_APP_WEB_BASE_URL)
    : new URL("../app/", location.href);
  return new URL(`${channel}/`, base);
}

async function beginAccess(): Promise<void> {
  try {
    const attempt = await beginAuthorizationAttempt(
      () => accessClient.begin(),
      window.open.bind(window),
      cheemsPayBase.origin,
    );
    const { access, popup } = attempt;
    authorizationPopup = popup;
    if (access.state === "pending" && access.verificationURL && access.userCode) {
      pendingAuthorizationCode = access.userCode.trim().toUpperCase();
      if (attempt.blocked) showAuthorizationFallback(access);
    }
    await refresh();
  } catch (error) {
    authorizationPopup = null;
    pendingAuthorizationCode = "";
    showToast(messageOf(error));
  }
}

async function pollAccess(): Promise<void> {
  if (refreshing) return;
  try {
    const access = await accessClient.poll();
    if (access.state === "authorized") {
      if (authorizationPopup && !authorizationPopup.closed) authorizationPopup.close();
      authorizationPopup = null;
      pendingAuthorizationCode = "";
      closeAuthorizationFallback();
    }
    await refresh();
  } catch (error) { showToast(messageOf(error)); }
}

function openPendingAuthorization(access: BrowserAccess): void {
  if (!access.verificationURL || !access.userCode) return;
  const popup = openAuthorizationPopup(window.open.bind(window));
  if (!popup) {
    showAuthorizationFallback(access);
    return;
  }
  authorizationPopup = popup;
  pendingAuthorizationCode = access.userCode.trim().toUpperCase();
  popup.location.replace(authorizationVerificationURL(access.verificationURL, cheemsPayBase.origin, "popup").href);
}

function showAuthorizationFallback(access: BrowserAccess): void {
  fallbackAccess = access;
  authorizationFallbackCode.textContent = access.userCode || "——";
  showToast("弹窗被拦截，可在本页授权");
  if (!authorizationFallbackDialog.open) authorizationFallbackDialog.showModal();
}

function closeAuthorizationFallback(): void {
  fallbackAccess = null;
  if (authorizationFallbackDialog.open) authorizationFallbackDialog.close();
}

function continueAuthorizationInCurrentPage(access: BrowserAccess): void {
  if (!access.verificationURL || !access.userCode) return;
  const destination = authorizationVerificationURL(access.verificationURL, cheemsPayBase.origin, "redirect");
  location.assign(destination.href);
}

function consumeAuthorizationReturnMarker(): boolean {
  const url = new URL(location.href);
  if (url.searchParams.get("authorization") !== "complete") return false;
  url.searchParams.delete("authorization");
  history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  return true;
}

function consumeEnhancedIntent(): boolean {
  const url = new URL(location.href);
  if (url.searchParams.get("intent") !== "Enhanced") return false;
  url.searchParams.delete("intent");
  history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  return true;
}

function displayChannel(channel: Channel): string {
  if (channel === "Lite") return "轻量版";
  if (channel === "Standard") return "标准版";
  return "超级爆弹版";
}

function setActivity(message: string, progress: number): void {
  activityMessage.textContent = message;
  activityProgress.style.width = `${Math.max(0, Math.min(1, progress)) * 100}%`;
}

function linkButton(label: string, url: URL, style: string): HTMLAnchorElement {
  const link = document.createElement("a");
  link.className = `button ${style}`;
  link.href = url.href;
  link.textContent = label;
  return link;
}

function actionButton(label: string, style: string, action: () => void | Promise<void>): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `button ${style}`;
  button.textContent = label;
  button.addEventListener("click", () => void action());
  return button;
}

function labelled(title: string, subtitle: string): HTMLElement {
  const stack = document.createElement("span");
  const strong = document.createElement("strong");
  strong.textContent = title;
  const small = document.createElement("small");
  small.textContent = subtitle;
  stack.append(strong, small);
  return stack;
}

function showToast(message: string): void {
  toast.textContent = message;
  toast.classList.add("visible");
  window.setTimeout(() => toast.classList.remove("visible"), 3600);
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.ceil(bytes / 1024)} KB`;
}

function cacheStateLabel(state: OfflineCacheStatus["state"]): string {
  if (state === "ready") return "全部就绪";
  if (state === "syncing") return "自动同步中";
  if (state === "checking") return "正在校验";
  return "部分资源待恢复";
}

function cacheModeLabel(state: OfflineCacheStatus["state"]): string {
  if (state === "ready") return "已就绪";
  if (state === "syncing") return "同步中";
  if (state === "checking") return "检查中";
  return "需重试";
}

function cacheMapStateLabel(state: string): string {
  if (state === "not-selected") return "未选择";
  if (state === "cached") return "已缓存";
  if (state === "downloading") return "下载中";
  if (state === "error") return "失败待重试";
  return "等待下载";
}

function required(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`missing launcher element: ${id}`);
  return element;
}

function messageOf(error: unknown): string { return error instanceof Error ? error.message : "CheemsPay 授权失败"; }

async function refreshBridge(showResult: boolean): Promise<BridgeProbe> {
  if (bridgeProbeBusy) return currentState?.bridge ?? { state: "disconnected", message: "Bridge 正在检测" };
  bridgeProbeBusy = true;
  if (showResult) {
    connectBridge.disabled = true;
    connectBridge.textContent = "检测中…";
  }
  try {
    await refreshBridgeStatus(showResult);
    const probe = latestBridgeStatus.bridge;
    if (currentState) {
      render({ ...currentState, ...latestBridgeStatus });
    }
    if (showResult && probe.state !== "connected") showToast(probe.message);
    return probe;
  } finally {
    bridgeProbeBusy = false;
    connectBridge.disabled = false;
  }
}

function unavailableCache(error: string): OfflineCacheStatus {
  return { objectCount: 0, objectBytes: 0, persistent: true, quotaBytes: null, usageBytes: null,
    storageKind: "bridge", state: "degraded", mapCount: 0, cachedMapCount: 0,
    totalBytes: 0, cachedBytes: 0, maps: [], error };
}

async function refreshBridgeStatus(resetPolling: boolean): Promise<void> {
  const request = ++bridgeStatusRequest;
  window.clearTimeout(cachePollTimer);
  if (resetPolling) cachePollAttempts = 0;
  const [probe, bridgeRelease, appWebRelease] = await Promise.all([
    bridge.probe(),
    fetchBridgeRelease(bridgeReleaseURL).catch(() => latestBridgeStatus.bridgeRelease),
    fetchAppWebRelease(appWebReleaseURL).catch(() => latestBridgeStatus.appWebRelease),
  ]);
  const cache = probe.state === "connected"
    ? await offlineStore.status().catch(error => unavailableCache(`地图缓存读取失败：${error instanceof Error ? error.message : "请重新检测"}`))
    : unavailableCache(probe.message);
  // A connection check may finish while an older full refresh is still reading.
  // Only the newest bridge/cache pair can replace the displayed connection fact.
  if (request !== bridgeStatusRequest) return;
  latestBridgeStatus = { bridge: probe, cache, bridgeRelease, appWebRelease };
  if (probe.state === "connected" && (cache.state === "checking" || cache.state === "syncing") && cachePollAttempts < 15) {
    cachePollAttempts++;
    cachePollTimer = window.setTimeout(() => void refreshBridge(false), 2000);
  }
}

function requiredButton(id: string): HTMLButtonElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLButtonElement)) throw new Error(`missing launcher button: ${id}`);
  return element;
}

function requiredLink(id: string): HTMLAnchorElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLAnchorElement)) throw new Error(`missing launcher link: ${id}`);
  return element;
}

function requiredDialog(id: string): HTMLDialogElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLDialogElement)) throw new Error(`missing Launcher dialog: ${id}`);
  return element;
}
