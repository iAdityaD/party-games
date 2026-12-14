// Tiny synthesized sound effects (no audio files). Muted state is remembered.
const KEY = 'pg_snakes_mute';
let ctx = null;
export let muted = localStorage.getItem(KEY) === '1';

export function setMuted(m) { muted = m; localStorage.setItem(KEY, m ? '1' : '0'); }

function ac() {
  if (muted) return null;
  if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; } }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}
// Unlock audio on the first touch (iOS needs a gesture).
addEventListener('pointerdown', () => { if (!muted) ac(); }, { once: true });

function tone(freq, dur, { type = 'sine', vol = 0.15, at = 0, slide = 0 } = {}) {
  const c = ac(); if (!c) return;
  const t = c.currentTime + at;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t); o.stop(t + dur + 0.02);
}
function noise(dur, { vol = 0.2, at = 0, hp = 1000 } = {}) {
  const c = ac(); if (!c) return;
  const t = c.currentTime + at;
  const buf = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
  const src = c.createBufferSource(); src.buffer = buf;
  const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp;
  const g = c.createGain(); g.gain.value = vol;
  src.connect(f).connect(g).connect(c.destination);
  src.start(t);
}

export const sfx = {
  roll() { for (let i = 0; i < 6; i++) noise(0.04, { vol: 0.12, at: i * 0.09 + Math.random() * 0.03, hp: 2500 }); },
  land() { tone(180, 0.12, { type: 'triangle', vol: 0.2 }); },
  step(i = 0, back = false) { tone(back ? 520 - i * 30 : 440 + i * 45, 0.07, { type: 'triangle', vol: 0.09 }); },
  climb() { [392, 494, 587, 698, 784, 988].forEach((f, i) => tone(f, 0.14, { type: 'triangle', vol: 0.08, at: i * 0.12 })); },
  hiss(boom = false) { if (boom) { noise(0.5, { vol: 0.25, hp: 200 }); tone(90, 0.5, { type: 'sine', vol: 0.2, slide: 0.5 }); } else { noise(0.7, { vol: 0.12, hp: 4500 }); tone(520, 0.9, { type: 'sawtooth', vol: 0.04, slide: 0.3, at: 0.15 }); } },
  thud() { tone(120, 0.18, { type: 'sine', vol: 0.2, slide: 0.6 }); },
  bump() { tone(260, 0.12, { type: 'square', vol: 0.05 }); tone(200, 0.16, { type: 'square', vol: 0.05, at: 0.12 }); },
  trap(space = false) { if (space) tone(400, 0.8, { type: 'sine', vol: 0.1, slide: 0.15 }); else { noise(0.25, { vol: 0.1, hp: 1500 }); tone(220, 0.3, { type: 'triangle', vol: 0.08, slide: 0.7, at: 0.1 }); } },
  card() { noise(0.12, { vol: 0.08, hp: 3000 }); [660, 880, 1320].forEach((f, i) => tone(f, 0.2, { type: 'sine', vol: 0.07, at: 0.1 + i * 0.08 })); },
  shield() { tone(880, 0.3, { type: 'triangle', vol: 0.08 }); tone(1320, 0.4, { type: 'sine', vol: 0.06, at: 0.05 }); },
  note() { tone(990, 0.1, { type: 'sine', vol: 0.05 }); },
  whoosh(down = false) { noise(0.35, { vol: 0.08, hp: down ? 800 : 2000 }); tone(down ? 500 : 300, 0.35, { type: 'sine', vol: 0.05, slide: down ? 0.5 : 2 }); },
  swap() { tone(500, 0.2, { type: 'triangle', vol: 0.07, slide: 1.8 }); tone(900, 0.2, { type: 'triangle', vol: 0.07, slide: 0.55, at: 0.2 }); },
  warp() { tone(200, 0.5, { type: 'sine', vol: 0.1, slide: 4 }); tone(1400, 0.4, { type: 'triangle', vol: 0.06, at: 0.5, slide: 0.3 }); },
  win() { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.3, { type: 'triangle', vol: 0.11, at: i * 0.09 })); },
  turn() { tone(880, 0.09, { vol: 0.06 }); tone(1320, 0.12, { vol: 0.05, at: 0.08 }); },
};
