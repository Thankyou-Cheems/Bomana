/** Keep the shared Web frame below the header as its content changes size. */
export function initializeWebShellLayout(header: HTMLElement, flightPanel: HTMLElement): void {
  const stage = header.closest<HTMLElement>("#stage");
  const map = stage?.querySelector<HTMLElement>(".map-stage");
  const events = new AbortController();
  if (stage && map && document.body.dataset.edition !== "Lite") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "map-focus-button";
    button.setAttribute("aria-label", "地图专注模式");
    button.setAttribute("aria-pressed", "false");
    button.textContent = "专注";
    map.append(button);
    let savedScroll = 0;
    const toggle = () => {
      const active = !stage.hasAttribute("data-map-focus");
      if (active) savedScroll = stage.scrollTop;
      stage.toggleAttribute("data-map-focus", active);
      button.setAttribute("aria-pressed", String(active));
      button.textContent = active ? "退出专注" : "专注";
      stage.scrollTop = active ? 0 : savedScroll;
      button.focus({ preventScroll: true });
    };
    button.addEventListener("click", toggle, { signal: events.signal });
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape" || event.defaultPrevented || !stage.hasAttribute("data-map-focus")) return;
      if (document.querySelector("dialog[open]") || document.body.dataset.systemsOpen === "true") return;
      event.preventDefault();
      toggle();
    }, { signal: events.signal });
  }
  const update = () => {
    const bottom = Math.ceil(header.getBoundingClientRect().bottom + 6);
    document.documentElement.style.setProperty("--portrait-flight-top", `${bottom}px`);
    document.documentElement.style.setProperty("--portrait-map-top", `${flightPanel.getBoundingClientRect().bottom}px`);
    document.documentElement.style.setProperty("--hud-top-bottom", `${bottom}px`);
  };
  update();
  window.addEventListener("resize", update);
  const observer = new ResizeObserver(update);
  observer.observe(header);
  observer.observe(flightPanel);
  window.addEventListener("pagehide", event => {
    if (event.persisted) return;
    events.abort();
    observer.disconnect();
    window.removeEventListener("resize", update);
  });
}
