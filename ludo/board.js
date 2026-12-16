// Board geometry and SVG drawing for Ludo Knights.
// Coordinates are in board units; one square is S units wide.
import { COLORS, START_LOCAL, STAR_LOCAL, trackLen, finishPos, PORTAL_IN, portalOut, viewTurn } from './engine.js';

export const S = 10;
const TAU = Math.PI * 2;
const r0For = (K) => (K === 4 ? 1.5 : K === 6 ? 2.7 : 3.7) * S;
const rbFor = (K) => (K === 4 ? 2.25 : K === 6 ? 1.85 : 1.5) * S;

/**
 * Board geometry. viewArm turns the whole board so that arm's base sits at the
 * bottom left (each player sees their own castle there). The track still runs
 * clockwise, so turn order and every rule stay the same.
 */
export function makeGeom(g, viewArm = null) {
  const K = g.K;
  const phi = viewTurn(K, viewArm);
  const r0 = r0For(K);
  const rb = rbFor(K);
  const Rb = (1.68 * S + rb) / Math.sin(Math.PI / K);
  const L = trackLen(K);
  const theta = (a) => -Math.PI / 2 + (TAU * a) / K + phi;
  const cell = (a, row, lat) => {
    const t = theta(a), r = r0 + (row + 0.5) * S;
    return { x: Math.cos(t) * r - Math.sin(t) * lat * S, y: Math.sin(t) * r + Math.cos(t) * lat * S, rot: (t * 180) / Math.PI + 90 };
  };
  // Track square by absolute index.
  const track = (abs) => {
    const a = Math.floor(abs / 13), l = abs % 13;
    if (l <= 5) return cell(a, l, -1);
    if (l === 6) return cell(a, 5, 0);
    return cell(a, 12 - l, 1);
  };
  const armOwner = {};
  g.players.forEach((p, i) => { armOwner[p.arm] = i; });
  const baseCenter = (a) => { const t = theta(a) + Math.PI / K; return { x: Math.cos(t) * Rb, y: Math.sin(t) * Rb }; };
  const baseSlot = (a, j, pc) => {
    const c = baseCenter(a);
    const d = rb * 0.48;
    const offs = pc === 1 ? [[0, 0]] : pc === 2 ? [[-1, 0], [1, 0]] : pc === 3 ? [[0, -0.9], [-1, 0.6], [1, 0.6]] : [[-1, -1], [1, -1], [-1, 1], [1, 1]];
    const o = offs[j] || [0, 0];
    return { x: c.x + o[0] * d * (pc === 2 ? 1.05 : 0.95), y: c.y + o[1] * d * 0.95 };
  };
  const finishSpot = (a, j, pc) => {
    const t = theta(a), r = r0 * (K === 4 ? 0.58 : 0.62);
    const lat = (j - (pc - 1) / 2) * S * (K === 4 ? 0.32 : 0.42);
    return { x: Math.cos(t) * r - Math.sin(t) * lat, y: Math.sin(t) * r + Math.cos(t) * lat };
  };
  /** Where a player's piece stands. */
  const pieceXY = (pi, pos, j) => {
    const p = g.players[pi];
    if (pos < 0) return baseSlot(p.arm, j, g.pc);
    if (pos <= L - 2) return track((13 * p.arm + START_LOCAL + pos) % L);
    if (pos < finishPos(K)) return cell(p.arm, 4 - (pos - (L - 1)), 0);
    return finishSpot(p.arm, j, g.pc);
  };
  /** Key of the square a piece is on, for stacking. */
  const squareKey = (pi, pos, j) => {
    const p = g.players[pi];
    if (pos < 0) return `b${pi}.${j}`;
    if (pos <= L - 2) return `t${(13 * p.arm + START_LOCAL + pos) % L}`;
    if (pos < finishPos(K)) return `h${pi}.${pos}`;
    return `f${pi}.${j}`;
  };
  // extent
  let ext = 0;
  for (let a = 0; a < K; a++) {
    const c = cell(a, 5, 1); ext = Math.max(ext, Math.hypot(c.x, c.y) + S * 0.75);
    const b = baseCenter(a); ext = Math.max(ext, Math.hypot(b.x, b.y) + rb + S * 0.35);
  }
  return { K, phi, r0, rb, Rb, L, theta, cell, track, baseCenter, baseSlot, finishSpot, pieceXY, squareKey, armOwner, ext };
}

export function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, gg = (n >> 8) & 255, b = n & 255;
  if (f < 0) { r *= 1 + f; gg *= 1 + f; b *= 1 + f; } else { r += (255 - r) * f; gg += (255 - gg) * f; b += (255 - b) * f; }
  return '#' + [r, gg, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

const f1 = (v) => (Math.round(v * 10) / 10).toString();

/** Board themes a player can pick on their own device. */
export const THEMES = ['castle', 'space'];

export function boardSvg(g, G, myIdx, theme = 'castle') {
  return theme === 'space' ? spaceBoardSvg(g, G) : castleBoardSvg(g, G);
}

function castleBoardSvg(g, G) {
  const K = G.K;
  const E = G.ext;
  let h = `<svg class="board" viewBox="${f1(-E)} ${f1(-E)} ${f1(2 * E)} ${f1(2 * E)}" xmlns="http://www.w3.org/2000/svg">`;
  h += `<defs>
    <radialGradient id="lkBg" cx="50%" cy="50%" r="55%"><stop offset="0" stop-color="#3b3358"/><stop offset="1" stop-color="#1c1730"/></radialGradient>
    <radialGradient id="lkGold" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#fff6c9"/><stop offset=".5" stop-color="#ffd75a"/><stop offset="1" stop-color="#ffb000" stop-opacity="0"/></radialGradient>
    <radialGradient id="lkSpot"><stop offset="0" stop-color="#fff2c0" stop-opacity=".55"/><stop offset=".55" stop-color="#ffb000" stop-opacity=".18"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
    <linearGradient id="lkBeam" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#fff3b0" stop-opacity=".95"/><stop offset="1" stop-color="#fff3b0" stop-opacity="0"/></linearGradient>
    <pattern id="lkStone" width="12" height="12" patternUnits="userSpaceOnUse"><path d="M0 6h12M6 0v6M0 12h12M3 6v6M9 6v6" stroke="#ffffff10" stroke-width=".6" fill="none"/></pattern>
  </defs>`;
  h += `<circle r="${f1(E * 0.985)}" fill="url(#lkBg)"/><circle r="${f1(E * 0.985)}" fill="url(#lkStone)"/>`;
  h += `<circle r="${f1(E * 0.97)}" fill="none" stroke="#ffffff1a" stroke-width="1.2" stroke-dasharray="2 3"/>`;
  // bases
  for (let a = 0; a < K; a++) {
    const owner = G.armOwner[a];
    const c = G.baseCenter(a);
    const col = owner !== undefined ? COLORS[g.players[owner].color] : '#6b6488';
    const on = owner !== undefined;
    h += `<g class="base ${on ? '' : 'empty'}" data-arm="${a}">`;
    // crenellated keep
    const n = 16, R = G.rb * 1.04;
    let d = '';
    for (let i = 0; i < n; i++) {
      const t0 = (TAU * i) / n, t1 = (TAU * (i + 0.5)) / n, t2 = (TAU * (i + 1)) / n;
      const ro = R + S * 0.22, ri = R;
      d += `${i ? 'L' : 'M'}${f1(c.x + Math.cos(t0) * ro)} ${f1(c.y + Math.sin(t0) * ro)} L${f1(c.x + Math.cos(t1) * ro)} ${f1(c.y + Math.sin(t1) * ro)} L${f1(c.x + Math.cos(t1) * ri)} ${f1(c.y + Math.sin(t1) * ri)} L${f1(c.x + Math.cos(t2) * ri)} ${f1(c.y + Math.sin(t2) * ri)} `;
    }
    h += `<path d="${d}Z" fill="${shade(col, -0.35)}" stroke="#0007" stroke-width=".8"/>`;
    h += `<circle cx="${f1(c.x)}" cy="${f1(c.y)}" r="${f1(G.rb * 0.92)}" fill="${on ? shade(col, -0.05) : '#4b4566'}" stroke="#fff4" stroke-width=".8"/>`;
    h += `<circle cx="${f1(c.x)}" cy="${f1(c.y)}" r="${f1(G.rb * 0.78)}" fill="${on ? shade(col, 0.55) : '#5d577a'}" opacity=".9"/>`;
    if (on) for (let j = 0; j < g.pc; j++) {
      const s = G.baseSlot(a, j, g.pc);
      h += `<ellipse class="pad" cx="${f1(s.x)}" cy="${f1(s.y + S * 0.28)}" rx="${f1(S * 0.42)}" ry="${f1(S * 0.2)}" fill="${shade(col, -0.25)}" opacity=".55"/>`;
    }
    h += `</g>`;
  }
  // arms
  for (let a = 0; a < K; a++) {
    const owner = G.armOwner[a];
    const col = owner !== undefined ? COLORS[g.players[owner].color] : null;
    for (let row = 0; row < 6; row++) for (let lat = -1; lat <= 1; lat++) {
      const c = G.cell(a, row, lat);
      let fill = '#f4ead3', extra = '', cls = 'sq';
      let local = lat === -1 ? row : lat === 1 ? 12 - row : row === 5 ? 6 : -1;
      if (local === -1) { fill = col ? shade(col, 0.25) : '#cfc6b0'; cls += ' homecol'; }
      else if (local === START_LOCAL) { fill = col || '#cfc6b0'; extra = 'start'; }
      else if (local === STAR_LOCAL) extra = 'star';
      const w = S * 0.92;
      h += `<rect class="${cls}" x="${f1(c.x - w / 2)}" y="${f1(c.y - w / 2)}" width="${f1(w)}" height="${f1(w)}" rx="1.6" fill="${fill}" stroke="#2a2440" stroke-width=".55" transform="rotate(${f1(c.rot)} ${f1(c.x)} ${f1(c.y)})"/>`;
      if (extra === 'star' || (extra === 'start')) h += shieldMark(c.x, c.y, c.rot, extra === 'start' ? '#ffffffcc' : '#8a7f62');
      if (local === 6 && col) h += arrowIn(c.x, c.y, c.rot, shade(col, -0.2));
    }
  }
  // portals: a rune circle on each color's portal, and a matching marker on its exit
  if (g.portals) {
    const L = trackLen(K), out = portalOut(K);
    g.players.forEach((p) => {
      const col = COLORS[p.color];
      const a = G.track((13 * p.arm + START_LOCAL + PORTAL_IN) % L);
      const b = G.track((13 * p.arm + START_LOCAL + out) % L);
      h += `<g class="portal"><circle cx="${f1(a.x)}" cy="${f1(a.y)}" r="${f1(S * 0.44)}" fill="${shade(col, -0.25)}" stroke="${col}" stroke-width="1"/>`;
      h += `<circle cx="${f1(a.x)}" cy="${f1(a.y)}" r="${f1(S * 0.28)}" fill="none" stroke="#fff" stroke-width=".6" stroke-dasharray="1.2 1"/>`;
      h += `<path d="M0 -2.2 L.6 -.6 L2.2 0 L.6 .6 L0 2.2 L-.6 .6 L-2.2 0 L-.6 -.6 Z" fill="#fff" transform="translate(${f1(a.x)} ${f1(a.y)})"/></g>`;
      h += `<g class="portal-exit"><rect x="${f1(b.x - S * 0.4)}" y="${f1(b.y - S * 0.4)}" width="${f1(S * 0.8)}" height="${f1(S * 0.8)}" rx="2" fill="none" stroke="${col}" stroke-width="1.3" stroke-dasharray="2 1.2" transform="rotate(${f1(b.rot)} ${f1(b.x)} ${f1(b.y)})"/>`;
      h += `<path d="M0 -2.2 L.6 -.6 L2.2 0 L.6 .6 L0 2.2 L-.6 .6 L-2.2 0 L-.6 -.6 Z" fill="${col}" transform="translate(${f1(b.x)} ${f1(b.y)})"/></g>`;
    });
  }
  // central keep: K-gon split into colored triangles
  const Rv = G.r0 / Math.cos(Math.PI / K);
  for (let a = 0; a < K; a++) {
    const owner = G.armOwner[a];
    const col = owner !== undefined ? COLORS[g.players[owner].color] : '#5d577a';
    const t = G.theta(a);
    const v1 = [Math.cos(t - Math.PI / K) * Rv, Math.sin(t - Math.PI / K) * Rv];
    const v2 = [Math.cos(t + Math.PI / K) * Rv, Math.sin(t + Math.PI / K) * Rv];
    h += `<path class="tri" data-arm="${a}" d="M0 0 L${f1(v1[0])} ${f1(v1[1])} L${f1(v2[0])} ${f1(v2[1])} Z" fill="${col}" stroke="#2a2440" stroke-width=".7"/>`;
  }
  h += `<circle r="${f1(G.r0 * (K === 4 ? 0.28 : 0.3))}" fill="#2a2440" stroke="#ffd75a" stroke-width=".8"/>`;
  h += `<text class="keep-ico" y="${f1(G.r0 * 0.1)}" text-anchor="middle" font-size="${f1(G.r0 * (K === 4 ? 0.3 : 0.32))}">🏰</text>`;
  h += `</svg>`;
  return h;
}

function shieldMark(x, y, rot, color) {
  return `<path d="M-3 -3.4h6v2.6c0 2.3-1.6 3.6-3 4.3c-1.4-.7-3-2-3-4.3z" fill="none" stroke="${color}" stroke-width=".9" transform="translate(${f1(x)} ${f1(y)})"/>`;
}
function arrowIn(x, y, rot, color) {
  // arrow pointing toward the center, on the tip square
  return `<path d="M0 -2.6 L2.4 0.6 L0.8 0.6 L0.8 2.8 L-0.8 2.8 L-0.8 0.6 L-2.4 0.6 Z" fill="${color}" opacity=".8" transform="translate(${f1(x)} ${f1(y)}) rotate(${f1(rot + 180)})"/>`;
}

// ---------- knight piece ----------
// Drawn in a 40x40 box with feet at (20, 38); scaled down onto the board.
export const KNIGHT_SCALE = 0.36;
export function knightSvg(color, theme = 'castle') {
  if (theme === 'space') return astroSvg(color);
  const dk = shade(color, -0.45), lt = shade(color, 0.35);
  return `<g class="kn-shadow"><ellipse cx="20" cy="38" rx="10" ry="2.8" fill="#000" opacity=".35"/></g>
  <g class="kn-body">
    <rect x="14" y="30" width="4.4" height="8" rx="1.6" fill="#3a3550"/>
    <rect x="21.6" y="30" width="4.4" height="8" rx="1.6" fill="#3a3550"/>
    <path d="M10.5 33 Q10 19.5 20 18.5 Q30 19.5 29.5 33 Z" fill="${color}" stroke="${dk}" stroke-width="1.2"/>
    <path d="M14 21 L20 27 L26 21" fill="none" stroke="${lt}" stroke-width="1.3" opacity=".8"/>
    <rect x="10.8" y="28" width="18.4" height="2.6" rx="1" fill="#2b2238" opacity=".75"/>
    <rect x="18.6" y="27.7" width="3" height="3.2" rx=".6" fill="#ffd75a"/>
    <path d="M17 7 Q12.5 -1.5 24 .2 Q19.5 2.2 21.5 6.5 Z" fill="${color}" stroke="${dk}" stroke-width=".8"/>
    <circle cx="20" cy="12.5" r="7.6" fill="#e3e8f2" stroke="#4a4f63" stroke-width="1.1"/>
    <path d="M12.6 12.5 a7.4 7.4 0 0 1 14.8 0" fill="#f7f9fd" opacity=".5"/>
    <rect x="17.5" y="11" width="10.2" height="2.4" rx="1.1" fill="#232634"/>
    <path d="M20 5 v15" stroke="#4a4f63" stroke-width=".7" opacity=".5"/>
    <g class="kn-arm">
      <path d="M31.2 24 L32.4 3.5 L33.6 24 Z" fill="#eef2f8" stroke="#7d869b" stroke-width=".7"/>
      <path d="M32.4 5 v18" stroke="#fff" stroke-width=".5" opacity=".8"/>
      <rect x="28.6" y="23.2" width="7.6" height="2" rx=".9" fill="#ffd75a" stroke="#9b6b00" stroke-width=".5"/>
      <rect x="31.5" y="25" width="1.8" height="3.6" rx=".6" fill="#6b4a2b"/>
      <circle cx="32.4" cy="29.1" r="1.2" fill="#ffd75a"/>
      <circle cx="31" cy="26.2" r="2.1" fill="${lt}" stroke="${dk}" stroke-width=".7"/>
    </g>
    <g class="kn-shield">
      <path d="M5 19.5 h11 v7.2 q0 6.2 -5.5 8.4 q-5.5 -2.2 -5.5 -8.4 z" fill="${color}" stroke="#fff" stroke-width="1.3"/>
      <path d="M10.5 21.5 v11 M6.8 25.5 h7.4" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>
    </g>
  </g>`;
}

// ---------- space theme ----------
/** Small deterministic random numbers, so every screen draws the same sky. */
function seeded(seed) {
  let x = seed >>> 0 || 1;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
}

/** The space board: a dark sky with nebulae, planets for castles, glass tiles
 *  for the track and a black hole in the middle. Same squares as the castle board. */
function spaceBoardSvg(g, G) {
  const K = G.K;
  const E = G.ext;
  const rnd = seeded(7 + K);
  let h = `<svg class="board space" viewBox="${f1(-E)} ${f1(-E)} ${f1(2 * E)} ${f1(2 * E)}" xmlns="http://www.w3.org/2000/svg">`;
  h += `<defs>
    <radialGradient id="spHole"><stop offset="0" stop-color="#000"/><stop offset=".55" stop-color="#05030c"/><stop offset=".78" stop-color="#ff9d3c"/><stop offset=".9" stop-color="#ff5fb0" stop-opacity=".6"/><stop offset="1" stop-color="#7c5cff" stop-opacity="0"/></radialGradient>
    <radialGradient id="spShine" cx="35%" cy="30%" r="70%"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".35" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".45"/></radialGradient>
  </defs>`;
  // The sky itself (nebula and twinkling stars) is an HTML layer under this SVG, so it can move on the GPU.
  // A few fixed faint stars here keep the board from looking empty while that layer loads.
  for (let i = 0; i < 40; i++) {
    const a = rnd() * TAU, r = Math.sqrt(rnd()) * E * 0.95;
    h += `<circle class="st" cx="${f1(Math.cos(a) * r)}" cy="${f1(Math.sin(a) * r)}" r="${f1(0.18 + rnd() * 0.3)}" fill="#fff" opacity="${f1(0.25 + rnd() * 0.4)}"/>`;
  }
  h += `<circle r="${f1(E * 0.97)}" fill="none" stroke="#7fe7ff33" stroke-width="1" stroke-dasharray="1 4"/>`;
  // planets (castles)
  for (let a = 0; a < K; a++) {
    const owner = G.armOwner[a];
    const on = owner !== undefined;
    const col = on ? COLORS[g.players[owner].color] : '#5b6185';
    const c = G.baseCenter(a);
    const R = G.rb * 0.95;
    h += `<g class="base planet ${on ? '' : 'empty'}" data-arm="${a}">`;
    h += `<circle cx="${f1(c.x)}" cy="${f1(c.y)}" r="${f1(R * 1.22)}" fill="${col}" opacity=".16"/>`;
    // back half of the ring
    const tilt = -24;
    h += `<ellipse cx="${f1(c.x)}" cy="${f1(c.y)}" rx="${f1(R * 1.32)}" ry="${f1(R * 0.36)}" fill="none" stroke="${shade(col, 0.45)}" stroke-width="${f1(S * 0.22)}" opacity=".55" transform="rotate(${tilt} ${f1(c.x)} ${f1(c.y)})"/>`;
    h += `<circle cx="${f1(c.x)}" cy="${f1(c.y)}" r="${f1(R)}" fill="${shade(col, -0.25)}"/>`;
    // bands and craters
    h += `<path d="M${f1(c.x - R * 0.95)} ${f1(c.y - R * 0.25)} Q${f1(c.x)} ${f1(c.y - R * 0.05)} ${f1(c.x + R * 0.95)} ${f1(c.y - R * 0.3)}" stroke="${shade(col, 0.2)}" stroke-width="${f1(R * 0.16)}" fill="none" opacity=".55"/>`;
    h += `<path d="M${f1(c.x - R * 0.85)} ${f1(c.y + R * 0.4)} Q${f1(c.x)} ${f1(c.y + R * 0.55)} ${f1(c.x + R * 0.85)} ${f1(c.y + R * 0.35)}" stroke="${shade(col, -0.45)}" stroke-width="${f1(R * 0.12)}" fill="none" opacity=".5"/>`;
    h += `<circle cx="${f1(c.x + R * 0.42)}" cy="${f1(c.y + R * 0.12)}" r="${f1(R * 0.12)}" fill="${shade(col, -0.5)}" opacity=".45"/>`;
    h += `<circle cx="${f1(c.x - R * 0.38)}" cy="${f1(c.y + R * 0.05)}" r="${f1(R * 0.08)}" fill="${shade(col, -0.5)}" opacity=".4"/>`;
    h += `<circle cx="${f1(c.x)}" cy="${f1(c.y)}" r="${f1(R)}" fill="url(#spShine)"/>`;
    // front half of the ring
    h += `<path d="M${f1(c.x - R * 1.32)} ${f1(c.y)} A${f1(R * 1.32)} ${f1(R * 0.36)} 0 0 0 ${f1(c.x + R * 1.32)} ${f1(c.y)}" fill="none" stroke="${shade(col, 0.55)}" stroke-width="${f1(S * 0.24)}" opacity=".85" transform="rotate(${tilt} ${f1(c.x)} ${f1(c.y)})"/>`;
    if (on) for (let j = 0; j < g.pc; j++) {
      const sl = G.baseSlot(a, j, g.pc);
      h += `<ellipse class="pad" cx="${f1(sl.x)}" cy="${f1(sl.y + S * 0.28)}" rx="${f1(S * 0.42)}" ry="${f1(S * 0.18)}" fill="#7fe7ff" opacity=".28"/>`;
    }
    h += `</g>`;
  }
  // track: glass tiles with a neon edge
  for (let a = 0; a < K; a++) {
    const owner = G.armOwner[a];
    const col = owner !== undefined ? COLORS[g.players[owner].color] : null;
    for (let row = 0; row < 6; row++) for (let lat = -1; lat <= 1; lat++) {
      const c = G.cell(a, row, lat);
      let fill = '#17204a', stroke = '#6fdcff', sop = '.55', extra = '', cls = 'sq';
      const local = lat === -1 ? row : lat === 1 ? 12 - row : row === 5 ? 6 : -1;
      if (local === -1) { fill = col ? shade(col, -0.35) : '#2a3160'; stroke = col || '#6fdcff'; sop = '.9'; cls += ' homecol'; }
      else if (local === START_LOCAL) { fill = col ? shade(col, -0.1) : '#2a3160'; stroke = col ? shade(col, 0.5) : '#6fdcff'; sop = '1'; extra = 'start'; }
      else if (local === STAR_LOCAL) { fill = '#1f2c5e'; extra = 'star'; }
      const w = S * 0.9;
      h += `<rect class="${cls}" x="${f1(c.x - w / 2)}" y="${f1(c.y - w / 2)}" width="${f1(w)}" height="${f1(w)}" rx="2.2" fill="${fill}" fill-opacity=".92" stroke="${stroke}" stroke-opacity="${sop}" stroke-width=".6" transform="rotate(${f1(c.rot)} ${f1(c.x)} ${f1(c.y)})"/>`;
      if (extra === 'star' || extra === 'start') h += shieldMark(c.x, c.y, c.rot, extra === 'start' ? '#ffffffdd' : '#8fe9ff');
      if (local === 6 && col) h += arrowIn(c.x, c.y, c.rot, shade(col, 0.2));
    }
  }
  // portals: wormholes
  if (g.portals) {
    const L = trackLen(K), out = portalOut(K);
    g.players.forEach((p) => {
      const col = COLORS[p.color];
      const a = G.track((13 * p.arm + START_LOCAL + PORTAL_IN) % L);
      const b = G.track((13 * p.arm + START_LOCAL + out) % L);
      h += `<g class="portal wormhole"><circle cx="${f1(a.x)}" cy="${f1(a.y)}" r="${f1(S * 0.46)}" fill="#05030c" stroke="${col}" stroke-width="1.1"/>`;
      let d = '';
      for (let i = 0; i <= 24; i++) { const t = i / 24, ang = t * TAU * 1.6, r = S * 0.4 * (1 - t); d += `${i ? 'L' : 'M'}${f1(a.x + Math.cos(ang) * r)} ${f1(a.y + Math.sin(ang) * r)} `; }
      h += `<path d="${d}" fill="none" stroke="${shade(col, 0.4)}" stroke-width=".7"/></g>`;
      h += `<g class="portal-exit"><rect x="${f1(b.x - S * 0.4)}" y="${f1(b.y - S * 0.4)}" width="${f1(S * 0.8)}" height="${f1(S * 0.8)}" rx="2.2" fill="none" stroke="${col}" stroke-width="1.3" stroke-dasharray="2 1.2" transform="rotate(${f1(b.rot)} ${f1(b.x)} ${f1(b.y)})"/>`;
      h += `<path d="M0 -2.2 L.6 -.6 L2.2 0 L.6 .6 L0 2.2 L-.6 .6 L-2.2 0 L-.6 -.6 Z" fill="${col}" transform="translate(${f1(b.x)} ${f1(b.y)})"/></g>`;
    });
  }
  // the middle: colored landing zones around a black hole
  const Rv = G.r0 / Math.cos(Math.PI / K);
  for (let a = 0; a < K; a++) {
    const owner = G.armOwner[a];
    const col = owner !== undefined ? COLORS[g.players[owner].color] : '#3a4170';
    const t = G.theta(a);
    const v1 = [Math.cos(t - Math.PI / K) * Rv, Math.sin(t - Math.PI / K) * Rv];
    const v2 = [Math.cos(t + Math.PI / K) * Rv, Math.sin(t + Math.PI / K) * Rv];
    h += `<path class="tri" data-arm="${a}" d="M0 0 L${f1(v1[0])} ${f1(v1[1])} L${f1(v2[0])} ${f1(v2[1])} Z" fill="${shade(col, -0.3)}" stroke="${col}" stroke-opacity=".8" stroke-width=".6"/>`;
  }
  h += `<circle r="${f1(G.r0 * (K === 4 ? 0.34 : 0.36))}" fill="url(#spHole)"/>`;
  h += `<circle r="${f1(G.r0 * (K === 4 ? 0.16 : 0.17))}" fill="#000" stroke="#ffcf8a" stroke-width=".5"/>`;
  h += `</svg>`;
  return h;
}

/** A space knight: glass helmet, antenna light and a laser sword. Same parts and
 *  pivot points as the castle knight, so every animation works on it. */
function astroSvg(color) {
  const dk = shade(color, -0.45), lt = shade(color, 0.35);
  return `<g class="kn-shadow"><ellipse cx="20" cy="38" rx="10" ry="2.8" fill="#000" opacity=".35"/></g>
  <g class="kn-body">
    <rect x="14" y="30" width="4.4" height="8" rx="1.6" fill="#d9e2f2"/>
    <rect x="21.6" y="30" width="4.4" height="8" rx="1.6" fill="#d9e2f2"/>
    <rect x="13.6" y="35.4" width="5.2" height="2.6" rx="1" fill="${dk}"/>
    <rect x="21.2" y="35.4" width="5.2" height="2.6" rx="1" fill="${dk}"/>
    <path d="M10.5 33 Q10 19.5 20 18.5 Q30 19.5 29.5 33 Z" fill="#eef3fb" stroke="${dk}" stroke-width="1.2"/>
    <rect x="15" y="22.5" width="10" height="5.6" rx="1.4" fill="${color}" stroke="${dk}" stroke-width=".7"/>
    <circle cx="17.6" cy="25.3" r=".9" fill="#7fffb0"/><circle cx="20.4" cy="25.3" r=".9" fill="#ffd75a"/><circle cx="23.2" cy="25.3" r=".9" fill="#ff5d73"/>
    <rect x="10.8" y="29" width="18.4" height="2.2" rx="1" fill="${color}" opacity=".85"/>
    <path d="M24 5.5 L26.5 .8" stroke="#9aa6bd" stroke-width=".9"/>
    <circle class="kn-light" cx="26.8" cy=".6" r="1.5" fill="${lt}" stroke="#fff" stroke-width=".4"/>
    <circle cx="20" cy="12.5" r="8" fill="#eef3fb" stroke="${dk}" stroke-width="1.1"/>
    <path d="M13.4 12.8 a6.6 5.6 0 0 1 13.2 0 v1.2 a6.6 4.2 0 0 1 -13.2 0 Z" fill="#0f1a3c" stroke="${color}" stroke-width=".9"/>
    <path d="M15.2 10.6 q2.2 -2.4 5.6 -2.2" stroke="#fff" stroke-width="1.1" fill="none" opacity=".75" stroke-linecap="round"/>
    <circle cx="23.6" cy="14.4" r=".8" fill="#8fe9ff" opacity=".8"/>
    <g class="kn-arm">
      <rect x="31.6" y="3.5" width="1.8" height="20.5" rx=".9" fill="${lt}" opacity=".45"/>
      <rect x="31.95" y="4" width="1.1" height="19.8" rx=".55" fill="#fff"/>
      <rect x="30.9" y="3.2" width="3.2" height="21" rx="1.6" fill="none" stroke="${color}" stroke-width=".7" opacity=".9"/>
      <rect x="30.4" y="23.4" width="4.2" height="5.4" rx="1" fill="#59647c" stroke="#2c3346" stroke-width=".5"/>
      <rect x="31.3" y="24.6" width="2.4" height=".8" fill="${lt}"/>
      <circle cx="31" cy="26.2" r="2.1" fill="#eef3fb" stroke="${dk}" stroke-width=".7"/>
    </g>
    <g class="kn-shield">
      <path d="M5 19.5 h11 v7.2 q0 6.2 -5.5 8.4 q-5.5 -2.2 -5.5 -8.4 z" fill="${color}" stroke="#bff4ff" stroke-width="1.3"/>
      <path d="M10.5 21.8 l1.2 3 l3.1 .2 l-2.4 2 l.8 3.1 l-2.7 -1.7 l-2.7 1.7 l.8 -3.1 l-2.4 -2 l3.1 -.2 Z" fill="#fff"/>
    </g>
  </g>`;
}
