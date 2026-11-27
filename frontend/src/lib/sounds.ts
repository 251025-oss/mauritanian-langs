// Petits sons d'interface, générés par le navigateur (Web Audio) : aucun fichier à télécharger.
// La prononciation des mots viendra plus tard d'enregistrements de locuteurs natifs.

const KEY = "linguini:sound";
let ctx: AudioContext | null = null;

export function soundOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function setSoundOn(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    /* rien */
  }
}

function tone(freqs: number[], dur: number, type: OscillatorType = "sine", gap = 0.1, volume = 0.18) {
  if (!soundOn()) return;
  try {
    const A = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!A) return;
    ctx = ctx ?? new A();
    if (ctx.state === "suspended") void ctx.resume();
    freqs.forEach((f, i) => {
      const c = ctx!;
      const t = c.currentTime + i * gap;
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = type;
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(volume, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g);
      g.connect(c.destination);
      o.start(t);
      o.stop(t + dur + 0.05);
    });
  } catch {
    /* le son n'est jamais bloquant */
  }
}

export const sounds = {
  tap: () => tone([660], 0.07, "triangle", 0, 0.12),
  match: () => tone([880], 0.12),
  good: () => tone([784, 1047], 0.22),
  bad: () => tone([196, 147], 0.25, "sawtooth", 0.1, 0.1),
  finish: () => tone([523, 659, 784, 1047, 1319], 0.3, "triangle", 0.11),
  fail: () => tone([392, 330, 262], 0.35, "triangle", 0.16),
};
