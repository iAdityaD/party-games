// Tiny synthesized sound effects (no audio files). Muted state is remembered.
const KEY = 'pg_tycoon_mute';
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
  roll() { for (let i = 0; i < 7; i++) noise(0.04, { vol: 0.12, at: i * 0.08 + Math.random() * 0.03, hp: 2500 }); },
  land() { tone(180, 0.12, { type: 'triangle', vol: 0.2 }); tone(150, 0.1, { type: 'triangle', vol: 0.15, at: 0.06 }); },
  step(i = 0) { tone(440 + (i % 12) * 40, 0.06, { type: 'triangle', vol: 0.08 }); },
  coin(up = true) { tone(up ? 1320 : 660, 0.08, { type: 'square', vol: 0.04 }); tone(up ? 1760 : 495, 0.14, { type: 'square', vol: 0.04, at: 0.07 }); },
  cash() { [988, 1319, 1568].forEach((f, i) => tone(f, 0.12, { type: 'square', vol: 0.035, at: i * 0.06 })); },
  pay() { tone(392, 0.12, { type: 'triangle', vol: 0.1 }); tone(311, 0.2, { type: 'triangle', vol: 0.1, at: 0.1 }); },
  buy() { noise(0.08, { vol: 0.08, hp: 3000 }); [523, 659, 784].forEach((f, i) => tone(f, 0.18, { type: 'triangle', vol: 0.08, at: 0.05 + i * 0.07 })); },
  stamp() { noise(0.12, { vol: 0.25, hp: 300 }); tone(110, 0.2, { type: 'sine', vol: 0.25, slide: 0.6 }); },
  card() { noise(0.12, { vol: 0.08, hp: 3000 }); [660, 880, 1320].forEach((f, i) => tone(f, 0.2, { type: 'sine', vol: 0.07, at: 0.1 + i * 0.08 })); },
  jail() { [0, 0.12, 0.24].forEach((at) => tone(160, 0.1, { type: 'square', vol: 0.07, at })); noise(0.3, { vol: 0.12, hp: 600, at: 0.3 }); },
  siren() { tone(700, 0.35, { type: 'triangle', vol: 0.06, slide: 1.4 }); tone(980, 0.35, { type: 'triangle', vol: 0.06, slide: 0.7, at: 0.35 }); },
  free() { [523, 784, 1047].forEach((f, i) => tone(f, 0.16, { type: 'triangle', vol: 0.08, at: i * 0.08 })); },
  build() { tone(600, 0.06, { type: 'square', vol: 0.05 }); tone(900, 0.1, { type: 'triangle', vol: 0.07, at: 0.05 }); },
  unbuild() { tone(500, 0.12, { type: 'triangle', vol: 0.06, slide: 0.6 }); },
  gavel() { noise(0.06, { vol: 0.2, hp: 1200 }); tone(220, 0.12, { type: 'sine', vol: 0.15 }); },
  bid() { tone(880, 0.07, { type: 'triangle', vol: 0.06 }); },
  bust() { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.25, { type: 'sawtooth', vol: 0.05, at: i * 0.16 })); },
  trade() { tone(500, 0.2, { type: 'triangle', vol: 0.07, slide: 1.8 }); tone(900, 0.2, { type: 'triangle', vol: 0.07, slide: 0.55, at: 0.2 }); },
  note() { tone(990, 0.1, { type: 'sine', vol: 0.05 }); },
  win() { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.3, { type: 'triangle', vol: 0.11, at: i * 0.09 })); },
  turn() { tone(880, 0.09, { vol: 0.06 }); tone(1320, 0.12, { vol: 0.05, at: 0.08 }); },
};
