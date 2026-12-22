export type SoundCuePreset = "classic" | "chime" | "low";
export type SoundCueKind = "timer" | "zone-destroyed" | "overspeed" | "terrain";
export type SoundClip = SoundCueKind | "count" | "last" | "critical";

const rate = 32000;
const tau = 2 * Math.PI;
const cache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
const timbres = {
  classic: { root: 440, ring: 2.012, sheen: 3.03, brightness: .15, decay: 1, level: .096 },
  chime:   { root: 587.33, ring: 2.71, sheen: 4.12, brightness: .29, decay: 1.42, level: .078 },
  low:     { root: 293.66, ring: 1.998, sheen: 3.01, brightness: .28, decay: .98, level: .111 },
};

function renderClip(context: BaseAudioContext, clip: SoundClip, preset: SoundCuePreset): AudioBuffer {
  const length = { timer: .36, count: .21, last: .36, "zone-destroyed": .75, overspeed: .49, critical: .62, terrain: .40 }[clip];
  const buffer = context.createBuffer(1, Math.round(rate * length), rate);
  const pcm = buffer.getChannelData(0);
  const voice = timbres[preset];
  const alarm = clip === "terrain" || clip === "overspeed" || clip === "critical";
  const urgent = clip === "critical";

  function strike(at: number, hz: number, duration: number, volume: number) {
    const offset = Math.round(at * rate), frames = Math.round(duration * rate);
    const attack = alarm ? .009 : .006;
    const treble = Math.min(1, (550 / hz) ** 1.7);
    let seed = 173, noise = 0;
    for (let i = 0; i < frames; i++) {
      const t = i / rate, u = i / frames;
      const onset = Math.min(1, t / attack, (duration - t) / .023);
      const edge = onset * onset * (3 - 2 * onset);
      let sample: number;
      if (alarm) {
        const phase = tau * hz * t * (1.012 - .012 * u);
        const pulse = urgent ? .8 + .2 * Math.cos(tau * 52 * t) : 1;
        const reed = .62 * Math.sin(phase) + .13 * Math.sin(2 * phase) + (urgent ? .19 : .09) * Math.sin(3 * phase);
        sample = (reed + .3 * Math.sin(.497 * phase) + .11 * Math.sin(1.013 * phase)) * pulse * (1 - .31 * u);
      } else {
        const impact = Math.exp(-t * 85);
        const phase = tau * hz * (t + .0008 * (1 - impact));
        const body = Math.sin(phase + .23 * impact * Math.sin(phase * 1.52));
        const resonance = Math.sin(phase * voice.ring) + .35 * Math.sin(phase * voice.sheen) * Math.exp(-t * 32);
        const tail = Math.exp(-4.2 * u / voice.decay);
        const depth = clip === "zone-destroyed" ? .33 : .22;
        sample = tail * (.76 * body + depth * Math.sin(.5 * phase) + .09 * Math.sin(phase * 1.009)
          + treble * voice.brightness * resonance * Math.exp(-t * 11));
      }
      seed = Math.imul(1664525, seed) + 1013904223 | 0;
      noise += .23 * (seed / 2147483648 - noise);
      const click = (.22 * noise + .27 * Math.sin(tau * (235 - 2800 * t) * t)) * Math.exp(-95 * t);
      pcm[offset + i] = pcm[offset + i]! + volume * edge * (sample + click);
    }
  }

  const { root, level } = voice;
  switch (clip) {
    case "timer": strike(0, root, .35, level); break;
    case "count": strike(0, root * 4 / 3, .20, level * 1.12); break;
    case "last":
      strike(0, root * 2, .092, level);
      strike(.118, root * 2, .235, level * 1.05);
      break;
    case "zone-destroyed":
      strike(0, root * .75, .37, level * .88);
      strike(.165, root * 1.125, .58, level);
      strike(.194, root * 1.5, .41, level * .35);
      break;
    case "overspeed":
      strike(0, 740, .18, .072);
      strike(.22, 493.88, .26, .078);
      break;
    case "terrain":
      strike(0, 440, .10, .104);
      strike(.115, 660, .10, .108);
      strike(.23, 880, .16, .115);
      break;
    case "critical":
      for (const at of [0, .324]) {
        strike(at, 740, .102, .118);
        strike(at + .127, 493.88, .16, .128);
      }
      break;
  }
  return buffer;
}

export function soundClip(context: BaseAudioContext, clip: SoundClip, preset: SoundCuePreset): AudioBuffer {
  let bank = cache.get(context);
  if (!bank) { bank = new Map(); cache.set(context, bank); }
  const key = clip === "overspeed" || clip === "critical" ? clip : clip + preset;
  const hit = bank.get(key);
  if (hit) return hit;
  const buffer = renderClip(context, clip, preset);
  bank.set(key, buffer);
  return buffer;
}

export function timerSound(seconds: number): { clip: SoundClip; pitch: number } {
  if (seconds <= 1) return { clip: "last", pitch: 1 };
  if (seconds <= 5) {
    const steps = seconds === 2 ? 5 : seconds === 3 ? 4 : seconds === 4 ? 2 : 0;
    return { clip: "count", pitch: 2 ** (steps / 12) };
  }
  return { clip: "timer", pitch: 2 ** ((seconds >= 30 ? 0 : seconds >= 20 ? 2 : 4) / 12) };
}
