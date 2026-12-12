// Tiny synthesized sound effects (no audio files). Muted state is remembered.
const KEY = 'pg_stat_mute';
let ctx = null;
export let muted = localStorage.getItem(KEY) === '1';

export function setMuted(m) { muted = m; localStorage.setItem(KEY, m ? '1' : '0'); }

function ac() {
  if (muted) return null;
  if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; } }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}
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
  riffle(n = 16) { for (let i = 0; i < n; i++) noise(0.025, { vol: 0.07, at: i * 0.035, hp: 2400 }); },
  deal(n = 20) { for (let i = 0; i < n; i++) noise(0.03, { vol: 0.05, at: i * 0.04, hp: 3000 }); },
  turn() { tone(660, 0.08, { vol: 0.06 }); tone(990, 0.12, { vol: 0.05, at: 0.08 }); },
  pick() { tone(520, 0.08, { type: 'triangle', vol: 0.08 }); tone(780, 0.1, { type: 'triangle', vol: 0.07, at: 0.06 }); },
  flip(n = 3) { for (let i = 0; i < n; i++) noise(0.05, { vol: 0.1, at: i * 0.08, hp: 1500 }); },
  gain() { [523, 659, 784].forEach((f, i) => tone(f, 0.18, { type: 'triangle', vol: 0.09, at: i * 0.08 })); },
  lose() { tone(330, 0.2, { type: 'triangle', vol: 0.08 }); tone(262, 0.3, { type: 'triangle', vol: 0.08, at: 0.16, slide: 0.85 }); },
  tie() { tone(440, 0.15, { type: 'square', vol: 0.04 }); tone(440, 0.15, { type: 'square', vol: 0.04, at: 0.2 }); },
  legend() { [392, 523, 659, 784, 1047].forEach((f, i) => tone(f, 0.35, { type: 'sawtooth', vol: 0.04, at: i * 0.06 })); },
  tick() { tone(1200, 0.03, { type: 'square', vol: 0.025 }); },
  win() { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.3, { type: 'triangle', vol: 0.1, at: i * 0.09 })); },
  out() { tone(220, 0.4, { type: 'sine', vol: 0.06, slide: 0.6 }); },
};
