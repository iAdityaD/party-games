// Tiny synthesized sound effects (no audio files). Muted state is remembered.
const KEY = 'pg_pit_mute';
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
  place() { tone(740, 0.05, { type: 'triangle', vol: 0.05 }); },
  aim() { tone(1200 + Math.random() * 200, 0.02, { type: 'square', vol: 0.015 }); },
  lockIn() { tone(520, 0.08, { type: 'square', vol: 0.06 }); tone(780, 0.1, { type: 'square', vol: 0.05, at: 0.07 }); },
  tick() { tone(1000, 0.04, { type: 'square', vol: 0.04 }); },
  lock() { noise(0.08, { vol: 0.2, hp: 2500 }); tone(180, 0.18, { type: 'square', vol: 0.08 }); },
  crack() { noise(0.4, { vol: 0.25, hp: 300 }); tone(90, 0.5, { type: 'sawtooth', vol: 0.06, slide: 0.5 }); },
  fall() { tone(900, 0.8, { type: 'sine', vol: 0.07, slide: 0.15 }); },
  zap() { tone(1800, 0.35, { type: 'sawtooth', vol: 0.05, slide: 0.3 }); noise(0.15, { vol: 0.12, hp: 3000 }); },
  hit() { noise(0.25, { vol: 0.3, hp: 400 }); tone(140, 0.3, { type: 'square', vol: 0.08, slide: 0.5 }); },
  win() { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.3, { type: 'triangle', vol: 0.1, at: i * 0.09 })); },
  lose() { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.3, { type: 'triangle', vol: 0.08, at: i * 0.16 })); },
};
