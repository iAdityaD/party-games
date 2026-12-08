// Winner celebration shared by all Party Games.
//   import { celebrate, winnerNameHtml } from '../shared/celebrate.js';
//   celebrate('Sunny', { sub: 'wins the round!' });   // full-screen moment, ~4s
//   winnerNameHtml('Sunny')                            // crowned, shimmering name for result screens

const CSS = `
.pgc-wrap { position: fixed; inset: 0; z-index: 9000; pointer-events: none; display: grid; place-items: center; overflow: hidden; background: radial-gradient(circle at 50% 50%, #000b, #0006 70%); animation: pgc-in-bg .3s ease; }
@keyframes pgc-in-bg { from { opacity: 0; } }
.pgc-wrap.fade { animation: pgc-out .5s ease forwards; }
@keyframes pgc-out { to { opacity: 0; } }
.pgc-glow { position: absolute; width: 140vmax; height: 140vmax; background: conic-gradient(from 0deg, #ffd75a33, transparent 8%, #ff7a4533 16%, transparent 24%, #7c5cff33 32%, transparent 40%, #2bb67333 48%, transparent 56%, #ffd75a33 64%, transparent 72%, #ff4d6d33 80%, transparent 88%, #2f80ff33 96%);
  animation: pgc-spin 6s linear infinite, pgc-in .5s ease; border-radius: 50%; will-change: transform; }
@keyframes pgc-spin { to { transform: rotate(360deg); } }
@keyframes pgc-in { from { opacity: 0; transform: scale(.3); } }
.pgc-card { position: relative; text-align: center; padding: 0 20px; }
.pgc-crown { font-size: clamp(64px, 18vw, 120px); line-height: 1; display: inline-block; will-change: transform; animation: pgc-drop .9s cubic-bezier(.2,1.6,.4,1) both, pgc-bob 1.6s ease-in-out .9s infinite; }
@keyframes pgc-drop { from { transform: translateY(-60vh) rotate(-30deg); } }
@keyframes pgc-bob { 50% { transform: translateY(-10px) rotate(4deg); } }
.pgc-name { font: 900 clamp(40px, 13vw, 96px)/1 ui-rounded, "SF Pro Rounded", system-ui, sans-serif; letter-spacing: -.01em; margin-top: 6px;
  background: linear-gradient(90deg, #ffd75a, #fff6c9, #ff9a3c, #ffd75a, #fff6c9); background-size: 200% 100%; -webkit-background-clip: text; background-clip: text; color: transparent;
  text-shadow: none; animation: pgc-pop .7s cubic-bezier(.2,1.5,.4,1) .35s both, pgc-breathe 1.8s ease-in-out 1.1s infinite; word-break: break-word; will-change: transform; }
.pgc-halo { position: absolute; left: 50%; top: 58%; width: 120%; height: 60%; transform: translate(-50%, -50%); border-radius: 50%; background: radial-gradient(closest-side, #ffc21a66, transparent); z-index: -1; animation: pgc-halo 1.8s ease-in-out infinite; will-change: transform, opacity; }
@keyframes pgc-breathe { 50% { transform: scale(1.04); } }
@keyframes pgc-halo { 50% { transform: translate(-50%, -50%) scale(1.12); opacity: .7; } }
@keyframes pgc-pop { from { transform: scale(.2); opacity: 0; } }
.pgc-sub { margin-top: 10px; font: 800 clamp(18px, 5vw, 28px) ui-rounded, system-ui, sans-serif; color: #fff; text-shadow: 0 3px 12px #000c; animation: pgc-pop .6s ease .6s both; }
.pgc-bit { position: absolute; top: -4vh; width: 10px; height: 16px; border-radius: 3px; animation: pgc-fall linear forwards; will-change: transform; }
@keyframes pgc-fall { to { transform: translate(var(--dx), 112vh) rotate(var(--rot)); } }
.pgc-spark { position: absolute; width: 8px; height: 8px; border-radius: 50%; background: #fff; background: radial-gradient(circle, #fff 0 35%, #ffd75a 45%, transparent 70%); width: 18px; height: 18px; animation: pgc-spark .9s ease-out forwards; will-change: transform, opacity; }
@keyframes pgc-spark { to { transform: translate(var(--sx), var(--sy)) scale(.2); opacity: 0; } }
.pg-winner { display: inline-flex; flex-direction: column; align-items: center; line-height: 1.05; }
.pg-crown { font-size: .8em; animation: pgc-bob 1.6s ease-in-out infinite; filter: drop-shadow(0 3px 6px #0008); }
.pg-winner-name { font-weight: 900; background: linear-gradient(90deg, #ffd75a, #fff6c9, #ff9a3c, #ffd75a); background-size: 200% 100%; -webkit-background-clip: text; background-clip: text; color: transparent;
  text-shadow: none; }
@media (prefers-reduced-motion: reduce) { .pgc-glow, .pgc-crown, .pgc-name, .pgc-halo, .pg-crown { animation: none !important; } .pgc-bit, .pgc-spark { display: none; } }
`;

function ensureCss() {
  if (document.getElementById('pgc-css')) return;
  const st = document.createElement('style');
  st.id = 'pgc-css';
  st.textContent = CSS;
  document.head.appendChild(st);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COLORS = ['#ff5a36', '#2f80ff', '#2bb673', '#ffc21a', '#7c5cff', '#ff4d9d', '#ffffff'];

/** A crowned, shimmering name to use inside result screens. Returns HTML. */
export function winnerNameHtml(name) {
  ensureCss();
  return `<span class="pg-winner"><span class="pg-crown">👑</span><span class="pg-winner-name">${esc(name)}</span></span>`;
}

let active = null;
/** Full-screen winner moment. Safe to call repeatedly; only one shows at a time. */
export function celebrate(name, { sub = 'wins!', duration = 4200 } = {}) {
  // Lets a party host record the win for the night leaderboard.
  try { window.dispatchEvent(new CustomEvent('pg:win', { detail: { name } })); } catch {}
  ensureCss();
  if (active) active.remove();
  const w = document.createElement('div');
  w.className = 'pgc-wrap';
  w.setAttribute('role', 'status');
  w.innerHTML = `<div class="pgc-glow"></div><div class="pgc-card"><div class="pgc-halo"></div><div class="pgc-crown">👑</div><div class="pgc-name">${esc(name)}</div><div class="pgc-sub">${esc(sub)}</div></div>`;
  for (let i = 0; i < 60; i++) {
    const b = document.createElement('i');
    b.className = 'pgc-bit';
    b.style.left = Math.random() * 100 + 'vw';
    b.style.background = COLORS[i % COLORS.length];
    b.style.setProperty('--dx', (Math.random() * 30 - 15) + 'vw');
    b.style.setProperty('--rot', (Math.random() * 1080 - 540) + 'deg');
    b.style.animationDuration = 2.2 + Math.random() * 2 + 's';
    b.style.animationDelay = Math.random() * 0.8 + 's';
    if (i % 3 === 0) { b.style.width = '8px'; b.style.height = '8px'; b.style.borderRadius = '50%'; }
    w.appendChild(b);
  }
  const card = w.querySelector('.pgc-card');
  for (let i = 0; i < 16; i++) {
    const s = document.createElement('i');
    s.className = 'pgc-spark';
    const a = (i / 16) * Math.PI * 2;
    s.style.left = '50%';
    s.style.top = '55%';
    s.style.setProperty('--sx', Math.cos(a) * (120 + Math.random() * 80) + 'px');
    s.style.setProperty('--sy', Math.sin(a) * (90 + Math.random() * 70) + 'px');
    s.style.animationDelay = 0.45 + Math.random() * 0.2 + 's';
    card.appendChild(s);
  }
  document.body.appendChild(w);
  active = w;
  try { navigator.vibrate?.([80, 60, 120]); } catch {}
  setTimeout(() => w.classList.add('fade'), duration);
  setTimeout(() => { w.remove(); if (active === w) active = null; }, duration + 520);
  return w;
}
