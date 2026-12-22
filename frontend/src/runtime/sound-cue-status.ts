import type { SoundCues } from "./sound-cues";
import type { SoundCuePreset } from "./sound-cue-design";

/** Start enabled audio on entry; only expose a retry when playback is unavailable. */
export function bindSoundCueStatus(sound: SoundCues, parent: HTMLElement): () => void {
  const doc = parent.ownerDocument;
  const button = doc.createElement("button");
  button.type = "button"; button.id = "sound-ready"; button.className = "connection-retry";
  button.setAttribute("aria-live", "polite");
  parent.append(button);
  const auditions = doc.querySelectorAll<HTMLButtonElement>("[data-sound-preview]");
  const audition = (event: Event): void => {
    const cue = (event.currentTarget as HTMLButtonElement).dataset.soundPreview;
    const select = doc.querySelector<HTMLSelectElement>(cue === "zone" ? "#zone-sound-preset" : "#timer-sound-preset, #sound-preset");
    const preset = (select?.value ?? "classic") as SoundCuePreset;
    void sound.enable().then(() => {
      if (cue === "timer" || cue === "zone") sound.preview(cue === "timer" ? "timer" : "zone-destroyed", preset);
      else if (cue === "terrain") sound.preview("terrain", "classic");
      else sound.preview("overspeed", "classic", cue === "critical");
    }).catch(() => update());
  };
  for (const item of auditions) item.addEventListener("click", audition);
  const update = (): void => {
    button.textContent = "恢复声音";
    button.title = "声音已开启；若浏览器暂停播放，点击页面即可恢复";
    button.hidden = !sound.enabled || sound.ready;
    button.disabled = !sound.enabled || sound.ready;
    button.dataset.ready = String(sound.ready);
    for (const item of auditions) {
      const alarm = item.dataset.soundPreview === "terrain" || item.dataset.soundPreview === "warning" || item.dataset.soundPreview === "critical";
      item.disabled = !sound.enabled || sound.alarmActive || (!alarm && sound.airRealistic);
      item.title = !sound.enabled ? "开启提示音后可试听" : sound.alarmActive ? "告警结束后可试听"
        : item.disabled ? "空历模式暂停计时和战区提示" : "";
    }
  };
  const removeStatus = sound.observeStatus(update);
  const enable = (): void => { void sound.enable().catch(() => update()); };
  const gesture = (): void => { if (sound.enabled && !sound.ready) enable(); };
  const recover = (): void => {
    if (doc.visibilityState === "visible" && sound.enabled) void sound.recover().catch(() => update());
  };
  button.addEventListener("click", enable);
  doc.addEventListener("click", gesture);
  doc.addEventListener("keydown", gesture);
  doc.addEventListener("visibilitychange", recover);
  doc.defaultView?.addEventListener("pageshow", recover);
  if (sound.enabled) enable();
  return () => {
    removeStatus(); button.remove();
    for (const item of auditions) item.removeEventListener("click", audition);
    doc.removeEventListener("click", gesture); doc.removeEventListener("keydown", gesture);
    doc.removeEventListener("visibilitychange", recover); doc.defaultView?.removeEventListener("pageshow", recover);
  };
}
