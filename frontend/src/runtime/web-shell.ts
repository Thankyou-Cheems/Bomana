import type { EditionSnapshot } from "./runtime-types";
import logoURL from "../generated/bomana-logo.svg?url";

const glyph = (paths: string) =>
  `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

const pinWindow = glyph('<rect x="2.5" y="4" width="19" height="16" rx="2.5"/><path d="M6 8l4 4m0-4v4H6"/><rect x="13" y="12" width="6" height="5" rx="1" fill="currentColor"/>');
const phone = glyph('<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M10 5h4m-3 14h2"/>');
const sites = glyph('<rect x="3" y="3" width="7" height="7" rx="1.4"/><rect x="14" y="3" width="7" height="7" rx="1.4"/><rect x="3" y="14" width="7" height="7" rx="1.4"/><rect x="14" y="14" width="7" height="7" rx="1.4"/>');

/** Common header, timer, flight readouts and fuel panel for every Web edition. */
export function mountWebShell(header: HTMLElement, flightPanel: HTMLElement): void {
  header.innerHTML = `
<div class="brand-stack">
        <div class="brand-row">
          <a
            class="brand brand-link"
            href="https://bomana.ruikang.wang/"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="打开 Bomana 官网"
          >
            <img class="brand-logo" src="${logoURL}" alt="Bomana" />
            <div class="brand-copy">
              <small id="edition-access">PUBLIC EDITION</small>
              <strong>BOMANA<span class="brand-divider"> · </span><span id="edition-name">--</span></strong>
              <span class="brand-version" id="app-web-version"></span>
            </div>
          </a>
          <div class="brand-actions">
            <button type="button" class="brand-action brand-action-primary brand-pip standard-only" id="toggle-pip">${pinWindow}<strong>置顶导航窗</strong></button>
            <button type="button" class="brand-action brand-action-secondary standard-only" id="open-mobile-pairing">${phone}<strong>手机配对</strong></button>
          </div>
        </div>
        <div class="connection" id="connection-badge">
          <span class="connection-dot"></span>
          <div class="connection-copy"><span id="status">正在连接 Bridge</span><small id="connection-detail">自动连接 · 仅本机</small></div>
          <button type="button" class="connection-retry" id="connect">立即重试</button>
          <a id="update-bridge" class="connection-retry" href="/launcher/" target="_blank" rel="noopener" hidden>打开启动页更新 Bridge</a>
        </div>
      </div>
      <div id="flight-instruments" class="web-flight-instruments standard-only"></div>
      <div class="hud-product-nav">
        <button class="site-launcher" type="button" aria-label="站点导航" popovertarget="web-site-menu">
          ${sites}<span>站点导航</span>
        </button>
        <div id="web-site-menu" popover>
          <div class="site-menu-title">Bomana 站点
            <button type="button" aria-label="关闭站点导航" popovertarget="web-site-menu" popovertargetaction="hide">
              ${glyph('<path d="M6 6l12 12M6 18L18 6"/>')}
            </button>
          </div>
          <bomana-account-notice></bomana-account-notice>
          <bomana-site-header compact new-tab data-web-menu></bomana-site-header>
        </div>
      </div>
  `;
  flightPanel.innerHTML = `
<div class="hud-left-body">
        <div class="timer-block">
          <span class="eyebrow">RESPAWN TIMER</span>
          <strong id="timer">--:--</strong>
          <div class="mission-progress" aria-hidden="true"><i id="timer-progress"></i></div>
          <span class="meta" id="timer-cycle"></span>
          <button class="timer-customize" id="open-timer-settings" type="button">自定义倒计时</button>
        </div>
        <div class="flight-readout-group standard-only">
          <div class="readout-stack">
            <div class="readout"><span>IAS <i>指示空速</i></span><strong id="ias-value">---</strong><small>km/h</small></div>
            <div class="readout"><span>TAS <i>真空速</i></span><strong id="tas-value">---</strong><small>km/h</small></div>
            <div class="readout"><span>ALT <i>高度</i></span><strong id="altitude">---</strong><small>m</small></div>
            <div class="readout"><span>HDG <i>航向</i></span><strong id="heading-value">---</strong><small>deg</small></div>
          </div>
          <div class="fuel-panel-compact" id="fuel-panel" aria-label="燃油与返航">
            <strong class="fuel-current-total" id="fuel-current-total">等待燃油读数</strong>
            <span class="fuel-source" id="fuel-source">测量中</span>
            <div class="fuel-level-track" aria-label="当前油量与返航需求线"><b id="fuel-level-fill"></b><i id="fuel-return-marker"></i></div>
            <div class="fuel-relationship"><strong id="return-fuel">返航需求待估算</strong><span id="fuel-balance">余量待估算</span></div>
            <span class="fuel-consumption" id="fuel-rate">正在学习油耗</span>
            <details class="fuel-details"><summary>返航依据与省油建议</summary><p id="fuel-detail"></p><p id="fuel-advice"></p></details>
          </div>
        </div>
        <div class="aircraft-block standard-only"><span class="eyebrow">AIRFRAME</span><strong id="aircraft">--</strong></div>
      </div>
  `;
}

export function bindMapNotices(redraw: () => void) {
  const toggle = document.querySelector<HTMLInputElement>("#show-friendly-zones")!;
  const key = "bomana:web:show-friendly-zones";
  try { toggle.checked = localStorage.getItem(key) === "true"; } catch {}
  toggle.addEventListener("change", () => {
    try { localStorage.setItem(key, String(toggle.checked)); } catch {}
    redraw();
  });
  const notice = document.createElement("aside");
  notice.className = "map-data-notice";
  notice.setAttribute("role", "status");
  notice.hidden = true;
  notice.innerHTML = `<button type="button" aria-label="关闭本次提醒">×</button>
    <strong>有空速，地图数据持续缺失</strong>
    <p>可能遇到战雷 8111 异常。请在飞机可操控时，用游戏电脑打开 <a href="http://localhost:8111/" target="_blank" rel="noopener noreferrer">localhost:8111</a> 确认。</p>
    <p>若游戏自带地图也没有数据，请完全退出所有战雷客户端，再重新启动游戏。</p>`;
  if (document.body.dataset.mobilePaired === "true") {
    const link = notice.querySelector("a")!;
    link.replaceWith(link.href);
  }
  document.body.append(notice);
  let dismissed = false;
  notice.querySelector("button")!.onclick = () => { dismissed = true; notice.hidden = true; };
  return (snapshot: EditionSnapshot): EditionSnapshot => {
    if (!snapshot.mapDataMissing) dismissed = false;
    const hidden = dismissed || !snapshot.mapDataMissing;
    if (notice.hidden !== hidden) notice.hidden = hidden;
    if (toggle.checked || !snapshot.navigation) return snapshot;
    const hideLive = snapshot.navigation.friendlyZones?.length;
    const hideLost = snapshot.destroyedZones.some(zone => zone.friendly);
    if (!hideLive && !hideLost) return snapshot;
    return { ...snapshot,
      navigation: hideLive ? { ...snapshot.navigation, friendlyZones: [] } : snapshot.navigation,
      destroyedZones: hideLost ? snapshot.destroyedZones.filter(zone => !zone.friendly) : snapshot.destroyedZones };
  };
}
