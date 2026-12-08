// Tiny synthesized sound effects (no audio files). Muted state is remembered.
const KEY = 'pg_odd_mute';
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
  type() { tone(1400 + Math.random() * 300, 0.03, { type: 'square', vol: 0.025 }); },
  send() { noise(0.05, { vol: 0.12, hp: 1800 }); tone(520, 0.1, { type: 'triangle', vol: 0.08, at: 0.03 }); },
  star(n = 3) { tone(500 + n * 90, 0.12, { type: 'triangle', vol: 0.08 }); },
  turn() { tone(660, 0.08, { vol: 0.06 }); tone(990, 0.12, { vol: 0.05, at: 0.08 }); },
  silence() { tone(220, 0.4, { type: 'sine', vol: 0.06, slide: 0.6 }); },
  chart() { [392, 494, 587].forEach((f, i) => tone(f, 0.16, { type: 'triangle', vol: 0.06, at: i * 0.12 })); },
  drumroll(sec = 3.4) {
    const n = Math.floor(sec / 0.055);
    for (let i = 0; i < n; i++) noise(0.05, { vol: 0.05 + 0.12 * (i / n), at: i * 0.055, hp: 300 });
  },
  caught() { noise(0.3, { vol: 0.3, hp: 200 }); [196, 247, 294, 392].forEach((f, i) => tone(f, 0.5, { type: 'sawtooth', vol: 0.05, at: i * 0.06 })); },
  innocent() { tone(392, 0.25, { type: 'triangle', vol: 0.09 }); tone(370, 0.25, { type: 'triangle', vol: 0.09, at: 0.25 }); tone(349, 0.25, { type: 'triangle', vol: 0.09, at: 0.5 }); tone(330, 0.6, { type: 'triangle', vol: 0.09, at: 0.75, slide: 0.8 }); },
  win() { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.3, { type: 'triangle', vol: 0.1, at: i * 0.09 })); },
  evil() { [147, 156, 147, 110].forEach((f, i) => tone(f, 0.4, { type: 'sawtooth', vol: 0.06, at: i * 0.22 })); },
};
