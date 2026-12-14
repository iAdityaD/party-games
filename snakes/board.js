// Board drawing for the dice race: one static SVG (1000 x 1000 units) per board.
// Tokens, the card in the middle and effects live in HTML layers above it (see app.js).

import { cellXY, snakePath, trackOf, spaceXY } from './engine.js';

const PALETTE = ['#ffe08a', '#ffb4a2', '#a7e3c4', '#a9d6ff'];
const SNAKE_COLORS = ['#2e9e4f', '#7b3fc4', '#d1495b', '#1f7bb8'];
const f = (n) => n.toFixed(1);
const line = (pts) => 'M' + pts.map((p) => f(p[0]) + ' ' + f(p[1])).join(' L');
const rnd = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const label = (x, y, t, fill = '#fff', size = 22) => `<text x="${f(x)}" y="${f(y)}" text-anchor="middle" dominant-baseline="middle" class="blabel" font-size="${size}" fill="${fill}" stroke="rgba(0,0,0,.7)" stroke-width="5" paint-order="stroke">${t}</text>`;
const marker = (id, c) => `<marker id="${id}" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${c}"/></marker>`;

/** A curved arrow between two points, bending to one side. Returns the path and the curve's control point. */
export function arc(a, b, bend) {
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1];
  const cx = mx - dy * bend, cy = my + dx * bend;
  return { d: `M${f(a[0])} ${f(a[1])} Q${f(cx)} ${f(cy)} ${f(b[0])} ${f(b[1])}`, c: [cx, cy], mid: [(mx + cx) / 2, (my + cy) / 2] };
}
/** The bend used for each kind of jump arrow (shared with the jump animations). */
export const BEND = { shortcut: 0.3, hazard: -0.3, boost: 0.35, meteor: 0.35, wormhole: 0.25 };
function shorten(a, b, r) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
  return [[a[0] + (dx / l) * r, a[1] + (dy / l) * r], [b[0] - (dx / l) * r, b[1] - (dy / l) * r]];
}

// ---------- Classic: numbered grid with ladders and snakes ----------
function ladderSvg(board, a, b) {
  const A = cellXY(board, a), B = cellXY(board, b);
  const dx = B.x - A.x, dy = B.y - A.y, l = Math.hypot(dx, dy), nx = (-dy / l) * 16, ny = (dx / l) * 16;
  let s = '<g class="ladder">';
  for (const sg of [1, -1]) s += `<line x1="${f(A.x + sg * nx)}" y1="${f(A.y + sg * ny)}" x2="${f(B.x + sg * nx)}" y2="${f(B.y + sg * ny)}" stroke="#000" stroke-opacity=".22" stroke-width="10" stroke-linecap="round" transform="translate(3 4)"/>`;
  for (let t = 24; t < l - 10; t += 34) {
    const x = A.x + (dx * t) / l, y = A.y + (dy * t) / l;
    s += `<line x1="${f(x + nx)}" y1="${f(y + ny)}" x2="${f(x - nx)}" y2="${f(y - ny)}" stroke="#a8692c" stroke-width="6" stroke-linecap="round"/>`;
  }
  for (const sg of [1, -1]) s += `<line x1="${f(A.x + sg * nx)}" y1="${f(A.y + sg * ny)}" x2="${f(B.x + sg * nx)}" y2="${f(B.y + sg * ny)}" stroke="#7a4a1f" stroke-width="8" stroke-linecap="round"/>`;
  return s + '</g>';
}
function snakeSvg(board, h, t, i) {
  const pts = snakePath(board, h, t);
  const H = cellXY(board, h);
  const col = SNAKE_COLORS[i % SNAKE_COLORS.length];
  const d = line(pts);
  const [x1, y1] = pts[0], [x2, y2] = pts[3];
  const ang = Math.atan2(y1 - y2, x1 - x2);
  const tx = H.x + Math.cos(ang) * 30, ty = H.y + Math.sin(ang) * 30;
  return `<g class="snake">
    <path d="${d}" fill="none" stroke="#000" stroke-opacity=".25" stroke-width="24" stroke-linecap="round" transform="translate(3 4)"/>
    <path d="${d}" fill="none" stroke="${col}" stroke-width="20" stroke-linecap="round"/>
    <path d="${d}" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="4" stroke-dasharray="6 12"/>
    <path d="M${f(H.x)} ${f(H.y)} L${f(tx)} ${f(ty)}" stroke="#e0263f" stroke-width="4" stroke-linecap="round"/>
    <circle cx="${f(H.x)}" cy="${f(H.y)}" r="21" fill="${col}" stroke="#0003" stroke-width="2"/>
    <circle cx="${f(H.x - 7)}" cy="${f(H.y - 5)}" r="5" fill="#fff"/><circle cx="${f(H.x + 7)}" cy="${f(H.y - 5)}" r="5" fill="#fff"/>
    <circle cx="${f(H.x - 7)}" cy="${f(H.y - 5)}" r="2.4" fill="#000"/><circle cx="${f(H.x + 7)}" cy="${f(H.y - 5)}" r="2.4" fill="#000"/>
  </g>`;
}
function classicSvg(board) {
  let s = `<rect width="1000" height="1000" rx="18" fill="#fff"/>`;
  for (let n = 1; n <= board.size; n++) {
    const c = cellXY(board, n);
    const fill = n === board.size ? '#ffd23f' : PALETTE[(c.row + c.col) % PALETTE.length];
    s += `<rect x="${f(c.x - c.w / 2)}" y="${f(c.y - c.h / 2)}" width="${f(c.w)}" height="${f(c.h)}" fill="${fill}" stroke="#fff" stroke-width="3"/>`;
    s += `<text class="num" x="${f(c.x - c.w / 2 + 9)}" y="${f(c.y - c.h / 2 + 26)}" font-size="22" fill="#3a2a20">${n}</text>`;
  }
  for (const j of board.jumps) if (j.kind === 'ladder') s += ladderSvg(board, j.from, j.to);
  board.jumps.filter((j) => j.kind === 'snake').forEach((j, i) => { s += snakeSvg(board, j.from, j.to, i); });
  const W = cellXY(board, board.size);
  s += label(W.x, W.y + 26, '🏆', '#fff', 30);
  return s;
}

// ---------- Wildwood Trail: a dirt trail spiraling in through the forest ----------
function wildwoodSvg(board) {
  const { line: d, pts: P } = trackOf(board);
  const r = rnd(11);
  let s = `<defs>${marker('mj', '#7fd46b')}${marker('mh', '#ff5a4a')}<radialGradient id="jg" cx="50%" cy="50%" r="70%"><stop offset="0" stop-color="#3d8a47"/><stop offset="1" stop-color="#173d22"/></radialGradient></defs><rect width="1000" height="1000" rx="18" fill="url(#jg)"/>`;
  for (let i = 0; i < 140; i++) s += `<circle cx="${f(r() * 1000)}" cy="${f(r() * 1000)}" r="${f(18 + r() * 40)}" fill="${['#1d4f2a', '#245e31', '#2d7038', '#1a4524'][i % 4]}" opacity=".9"/>`;
  for (let i = 0; i < 40; i++) s += `<circle cx="${f(r() * 1000)}" cy="${f(r() * 1000)}" r="5" fill="${['#e94f6b', '#f2c94c', '#f28c38'][i % 3]}"/>`;
  s += `<path d="${line(d)}" fill="none" stroke="#7a5832" stroke-width="46" stroke-linecap="round" stroke-linejoin="round"/><path d="${line(d)}" fill="none" stroke="#9a7444" stroke-width="38" stroke-linecap="round" stroke-linejoin="round"/>`;
  // the Message Stone in the middle (its text is an HTML layer)
  s += `<rect x="318" y="384" width="364" height="232" rx="26" fill="#6f6a5f" stroke="#3e3a33" stroke-width="7"/><rect x="332" y="398" width="336" height="204" rx="18" fill="#cfc6ad"/>`;
  s += jumpArrows(board, P);
  s += spacesSvg(board, P, 'circle');
  s += ends(board, P, '#fff4d6', '#6b5232', '#ffd84a', '#8a6a00');
  return s;
}

// ---------- Starfall Run: a route winding past planets ----------
function starfallSvg(board) {
  const { line: d, pts: P } = trackOf(board);
  const r = rnd(7);
  let s = `<defs>${marker('mb', '#5ff2ff')}${marker('mm', '#ff5a4a')}<radialGradient id="sg" cx="40%" cy="35%" r="80%"><stop offset="0" stop-color="#1d2466"/><stop offset="1" stop-color="#05071c"/></radialGradient>`
    + ['#ff9b6b:#a8381c', '#8ef0c4:#1c7a62', '#f7e08a:#b48a1e'].map((c, i) => { const [a, b] = c.split(':'); return `<radialGradient id="p${i + 1}" cx="35%" cy="35%"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient>`; }).join('')
    + `</defs><rect width="1000" height="1000" rx="18" fill="url(#sg)"/>`;
  for (let i = 0; i < 220; i++) s += `<circle cx="${f(r() * 1000)}" cy="${f(r() * 1000)}" r="${f(0.6 + r() * 1.8)}" fill="#fff" opacity="${f(0.3 + r() * 0.7)}"/>`;
  s += `<circle cx="170" cy="520" r="44" fill="url(#p1)"/><circle cx="530" cy="860" r="40" fill="url(#p2)"/><ellipse cx="560" cy="180" rx="70" ry="16" fill="none" stroke="#f7e08a" stroke-width="5" opacity=".8"/><circle cx="560" cy="180" r="34" fill="url(#p3)"/>`;
  s += `<path d="${line(d)}" fill="none" stroke="#3a4bb8" stroke-width="44" stroke-linecap="round" stroke-linejoin="round" opacity=".55"/><path d="${line(d)}" fill="none" stroke="#9fb3ff" stroke-width="2.5" stroke-dasharray="2 9" stroke-linecap="round"/>`;
  // the mission card stack in the middle (the top card is an HTML layer)
  [[-9, -26, -8], [6, 22, -4]].forEach(([rot, dx, dy]) => { s += `<g transform="translate(${510 + dx} ${520 + dy}) rotate(${rot})"><rect x="-135" y="-95" width="270" height="190" rx="14" fill="#fff8e1" stroke="#ffd166" stroke-width="6"/></g>`; });
  s += jumpArrows(board, P);
  s += spacesSvg(board, P, 'rect');
  s += ends(board, P, '#fff', '#5262c9', '#7cffb2', '#0e7a43');
  return s;
}

function jumpArrows(board, P) {
  let s = '';
  const seen = new Set();
  for (const j of board.jumps) {
    if (j.kind === 'wormhole') {
      const key = [j.from, j.to].sort().join('-');
      if (seen.has(key)) continue;
      seen.add(key);
      const [a, b] = shorten(P[j.from - 1], P[j.to - 1], 22), c = arc(a, b, BEND.wormhole);
      s += `<path d="${c.d}" fill="none" stroke="#c77dff" stroke-width="5" stroke-dasharray="3 9" stroke-linecap="round"/>`;
      continue;
    }
    const up = j.to > j.from;
    const col = j.kind === 'boost' ? '#5ff2ff' : up ? '#7fd46b' : '#ff5a4a';
    const mk = j.kind === 'boost' ? 'mb' : j.kind === 'meteor' ? 'mm' : up ? 'mj' : 'mh';
    const [a, b] = shorten(P[j.from - 1], P[j.to - 1], 20), c = arc(a, b, BEND[j.kind] ?? 0.3);
    s += `<path d="${c.d}" fill="none" stroke="${col}" stroke-width="${up ? 7 : 6}" ${up ? '' : 'stroke-dasharray="11 7"'} stroke-linecap="round" marker-end="url(#${mk})" opacity=".92"/>`;
  }
  return s;
}

function spacesSvg(board, P, shape) {
  const space = board.id === 'starfall';
  const ups = new Set(board.jumps.filter((j) => j.to > j.from && j.kind !== 'wormhole').map((j) => j.from));
  const downs = new Set(board.jumps.filter((j) => j.to < j.from && j.kind !== 'wormhole').map((j) => j.from));
  const worms = new Set(board.jumps.filter((j) => j.kind === 'wormhole').map((j) => j.from));
  let s = '';
  P.forEach((p, i) => {
    const n = i + 1;
    if (n === 1 || n === board.size) return;
    let fill = space ? '#cfd8ff' : '#e9dcb8', st = space ? '#5262c9' : '#6b5232', tx = '', tc = space ? '#1c1c3a' : '#3a2e1c';
    if (board.cardSpaces.includes(n)) { fill = space ? '#ffd166' : '#f2a93b'; st = space ? '#a87b00' : '#8a5200'; tx = space ? '★' : '?'; tc = space ? '#1c1c3a' : '#3a1e00'; }
    if (board.traps.includes(n)) { fill = space ? '#0b0b14' : '#5b4a8a'; st = space ? '#c77dff' : '#2e2350'; tx = space ? '◉' : '#'; tc = '#fff'; }
    if (ups.has(n)) { fill = space ? '#5ff2ff' : '#4fb05a'; st = space ? '#0b7a88' : '#1f5d27'; tx = '▲'; tc = '#fff'; }
    if (downs.has(n)) { fill = space ? '#ff6b5a' : '#d6453a'; st = space ? '#8a1d12' : '#7a1d17'; tx = '▼'; tc = '#fff'; }
    if (worms.has(n)) { fill = '#9d4edd'; st = '#f0dcff'; tx = '◎'; tc = '#fff'; }
    s += shape === 'rect'
      ? `<rect x="${f(p[0] - 15)}" y="${f(p[1] - 15)}" width="30" height="30" rx="8" fill="${fill}" stroke="${st}" stroke-width="3"/>`
      : `<circle cx="${f(p[0])}" cy="${f(p[1])}" r="16" fill="${fill}" stroke="${st}" stroke-width="3"/>`;
    s += tx
      ? `<text x="${f(p[0])}" y="${f(p[1] + 1)}" text-anchor="middle" dominant-baseline="central" font-size="${tx === '?' ? 18 : 14}" font-weight="900" fill="${tc}" class="stx">${tx}</text>`
      : `<text x="${f(p[0])}" y="${f(p[1] + 1)}" text-anchor="middle" dominant-baseline="central" font-size="11" font-weight="800" fill="${tc}" opacity=".55" class="stx">${n}</text>`;
  });
  return s;
}

function ends(board, P, sFill, sStroke, gFill, gStroke) {
  const S = P[0], G = P[board.size - 1];
  return `<circle cx="${f(S[0])}" cy="${f(S[1])}" r="26" fill="${sFill}" stroke="${sStroke}" stroke-width="4"/>` + label(S[0], S[1] - 2, '🏁', '#fff', 22)
    + `<circle cx="${f(G[0])}" cy="${f(G[1])}" r="28" fill="${gFill}" stroke="${gStroke}" stroke-width="4"/>` + label(G[0], G[1] - 1, '🏆', '#fff', 24);
}

export function boardSvg(board) {
  const body = board.id === 'wildwood' ? wildwoodSvg(board) : board.id === 'starfall' ? starfallSvg(board) : classicSvg(board);
  const ups = board.jumps.filter((j) => j.to > j.from && j.kind !== 'wormhole').length;
  const downs = board.jumps.filter((j) => j.to < j.from).length;
  return `<svg class="board" viewBox="0 0 1000 1000" role="img" aria-label="${board.name} board, ${board.size} spaces, ${ups} shortcuts up and ${downs} hazards down">${body}</svg>`;
}

/** Where the card text sits on a board with cards (board units), or null. */
export function cardBox(board) {
  if (board.id === 'wildwood') return { x: 332, y: 398, w: 336, h: 204, cls: 'stone' };
  if (board.id === 'starfall') return { x: 375, y: 430, w: 270, h: 190, cls: 'mission' };
  return null;
}

export { spaceXY };

/** A classic game pawn in a player's color. */
export function pawnSvg(color) {
  return `<ellipse cx="20" cy="44" rx="13" ry="3.6" fill="#000" opacity=".32"/>
    <path d="M9 43 Q8 36 13 34 L15 26 Q10 23 12 18 Q14 14 20 14 Q26 14 28 18 Q30 23 25 26 L27 34 Q32 36 31 43 Z" fill="${color}" stroke="#0007" stroke-width="1.6"/>
    <circle cx="20" cy="9.5" r="7.5" fill="${color}" stroke="#0007" stroke-width="1.6"/>
    <ellipse cx="17" cy="7" rx="2.6" ry="2" fill="#fff" opacity=".6"/>
    <path d="M14 30 Q20 32 26 30" stroke="#fff" stroke-opacity=".45" stroke-width="1.6" fill="none"/>`;
}
