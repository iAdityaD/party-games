import * as E from './engine.js';
import { S as SQ, makeGeom, boardSvg, knightSvg, KNIGHT_SCALE, shade, THEMES } from './board.js';
import { sfx, muted, setMuted } from './sfx.js';
import { Room, getClientId, normalizeCode } from '../shared/net.js';
import { shareLink, copyText, qrSvg, keepAwake } from '../shared/share.js';
import { celebrate, winnerNameHtml } from '../shared/celebrate.js';

const GAME = 'ludo';
const SAVE_KEY = 'pg_ludo_host';
const NAME_KEY = 'pg_name';
const PASS_KEY = 'pg_pass_names';
const PASS_COLORS_KEY = 'pg_ludo_pass_colors';
const COLOR_KEY = 'pg_ludo_color';
const THEME_KEY = 'pg_ludo_theme';
const BOT_NAMES = ['Percy', 'Gwen', 'Lance', 'Mira', 'Bors', 'Elaine', 'Rowan', 'Isolde', 'Kay', 'Tristan'];
const RULES_HTML = `<ul>
  <li>Each player has a squad of knights waiting in their castle. Get all of them to the keep in the middle to win.</li>
  <li>Your castle is always at the <b>bottom left</b> of your own screen. Pick your knight color before the game starts: in a room, tap a color under <b>Your color</b>.</li>
  <li>Tap the die to roll. Roll a <b>6</b> to bring a knight out of the castle onto your colored start square.</li>
  <li>Knights march clockwise around the board, then turn up their own colored path to the keep. You need the exact number to reach the keep.</li>
  <li>Land on an enemy knight to <b>defeat it</b>: it goes back to its castle. Squares with a <b>shield</b> are safe, so nobody can be defeated there.</li>
  <li>Two or more knights of one color on the same square form a <b>guard</b>. An enemy that lands on a guard is defeated by them and goes back to its castle instead.</li>
  <li>You roll again after a <b>6</b>, after defeating a knight, and when a knight reaches the keep. Three 6s in a row and your turn ends.</li>
  <li>Tap <b>🤖 Auto</b> under the die to let a bot play your turns. Tap it again to take back control from where the game is.</li>
  <li>You have <b>20 seconds</b> to roll and 20 to move. If time runs out, the game rolls or moves for you. When only one move is possible, it's made for you.</li>
  <li><b>Portals</b> (on by default for 5 or more players): each color has one rune circle on its path, on the last square of your own arm, right beside the keep (4 squares after your start). Land on it <b>exactly</b> and your knight jumps straight across the keep to the marked corner square on the opposite arm. Only knights of that color can use it. An enemy standing on the exit is defeated, unless it's a shield square.</li>
  <li>The board grows with the number of players: 4 paths for up to 4 players, 6 for 5–6, and 8 for 7–8.</li>
</ul>`;

const $app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const S = {
  myId: getClientId(),
  name: localStorage.getItem(NAME_KEY) || '',
  mode: null, // solo | host | client
  room: null,
  hs: null,
  view: null,
  status: { level: 'ok', text: '' },
  modal: null,
  busy: false,
  joinError: '',
  offlineSince: {},
  lastChange: 0,
  // board / animation
  board: null, // { gid, G, els, st }
  disp: null, // displayed positions [pi][j]
  lastEvN: 0,
  qLen: 0,
  q: Promise.resolve(),
  skip: false,
  soloTotal: 4,
  soloPieces: 0,
  soloAnim: true,
  soloPortals: null,
  pass: false, // pass and play: several people share this device
  passNames: loadPassNames(),
  passBots: 0,
  passYou: null,
  passColors: loadPassColors(),
  myColor: loadMyColor(),
  theme: THEMES.includes(localStorage.getItem(THEME_KEY)) ? localStorage.getItem(THEME_KEY) : 'castle',
};
document.documentElement.dataset.lktheme = S.theme;

// ---------- utilities ----------
function toast(text, ms = 2200) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), ms);
}
function setUrlRoom(code) {
  const u = new URL(location.href);
  if (code) u.searchParams.set('room', code); else u.searchParams.delete('room');
  history.replaceState(null, '', u);
}
const colorOf = (ci) => E.COLORS[ci % E.COLORS.length];
const miniKnight = (ci, size = 30) => `<svg class="mk" viewBox="0 -2 40 42" width="${size}" height="${size}" aria-hidden="true">${knightSvg(colorOf(ci), S.theme)}</svg>`;
const space = () => S.theme === 'space';
/** Words for the event pop-ups, in the board theme. */
const say = (castle, spaceWord) => (space() ? spaceWord : castle);

// ---------- board theme (each device picks its own) ----------
const THEME_LABEL = { castle: '🏰 Castle', space: '🚀 Space' };
function themeChips() {
  return `<div class="optblock"><div class="optlab"><b>Board theme</b><span class="muted">Only changes how the game looks on this device</span></div><div class="chips">${THEMES.map((t) => `<button class="chipbtn wide ${t === S.theme ? 'on' : ''}" data-act="theme" data-v="${t}">${THEME_LABEL[t]}</button>`).join('')}</div></div>`;
}
function setTheme(t) {
  if (!THEMES.includes(t) || t === S.theme) return;
  S.theme = t;
  localStorage.setItem(THEME_KEY, t);
  document.documentElement.dataset.lktheme = t;
  // Redraw the board once running animations finish, so pieces don't jump mid-move.
  if (S.board) { S.skip = true; S.q.then(() => { S.board = null; render(); }); } else render();
}
/** Twinkling stars, a slow-turning sky and shooting stars, all moved on the GPU (transform/opacity). */
function skyHtml() {
  let x = 12345;
  const r = () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; };
  let stars = '';
  for (let i = 0; i < 70; i++) {
    const sz = r() < 0.15 ? 3 : r() < 0.5 ? 2 : 1.4;
    stars += `<i style="left:${(r() * 100).toFixed(1)}%;top:${(r() * 100).toFixed(1)}%;width:${sz}px;height:${sz}px;--d:${(2 + r() * 4).toFixed(1)}s;--dl:${(-r() * 6).toFixed(1)}s"></i>`;
  }
  return `<div class="nebula"></div><div class="stars">${stars}</div><i class="shoot" style="--dl:-2s;top:18%"></i><i class="shoot" style="--dl:-7.5s;top:58%"></i>`;
}

// ---------- host-side state ----------
function freshHostState(code) {
  return { code, phase: 'lobby', seats: [{ id: S.myId, name: S.name, color: S.myColor }], settings: { pieces: 0, total: 4, anim: true }, game: null, hostId: S.myId };
}
/** The color this player picked last time, or -1 if they never picked one. */
function loadMyColor() {
  const v = localStorage.getItem(COLOR_KEY);
  return v == null ? -1 : E.validColor(Number(v));
}
function loadPassColors() {
  try { const a = JSON.parse(localStorage.getItem(PASS_COLORS_KEY)); if (Array.isArray(a)) return a.slice(0, 8).map((x) => E.validColor(x)); } catch {}
  return [];
}
/** Give every seat a distinct color, keeping the ones people picked. */
function fixSeatColors(hs) {
  if (!hs?.seats) return;
  const cs = E.pickColors(hs.seats);
  hs.seats.forEach((s, i) => { s.color = cs[i]; });
}
function loadPassNames() {
  try { const a = JSON.parse(localStorage.getItem(PASS_KEY)); if (Array.isArray(a) && a.length >= 2) return a.slice(0, 8).map((x) => String(x || '').slice(0, 16)); } catch {}
  return ['', ''];
}
/** In pass and play the screen belongs to whoever's turn it is (bots keep the last person's view). */
function viewerId() {
  if (!S.pass || !S.hs?.game) return S.myId;
  const g = S.hs.game, cur = g.players[g.turn];
  if (cur && !cur.bot) S.passYou = cur.id;
  return S.passYou || S.hs.seats[0]?.id;
}
/** "You" labels only make sense when one person owns the screen. */
const isMe = (id, v) => !v.pass && id === v.you;
function isOnline(id) {
  if (id === S.myId || S.mode === 'solo') return true;
  return !!S.room?.members.get(id)?.connected;
}
function makeView(cid) {
  const hs = S.hs;
  const g = hs.game;
  return {
    code: hs.code,
    phase: hs.phase,
    hostId: S.myId,
    you: cid,
    pass: !!S.pass,
    settings: hs.settings,
    seats: hs.seats.map((s) => ({ id: s.id, name: s.name, bot: !!s.bot, color: s.color, online: s.bot ? true : isOnline(s.id) })),
    game: g ? { ...g, turnLeft: E.TURN_MS - (Date.now() - g.turnStartedAt) } : null,
  };
}
function persist() {
  if (S.mode !== 'host') return;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ code: S.hs.code, epoch: S.room?.epoch || 0, hs: S.hs, at: Date.now() })); } catch {}
}
function changed() {
  S.lastChange = Date.now();
  if (S.hs?.phase === 'lobby') fixSeatColors(S.hs);
  persist();
  S.room?.broadcast();
  S.view = makeView(viewerId());
  render();
}
function botName() {
  const used = new Set(S.hs.seats.map((s) => s.name));
  return BOT_NAMES.find((n) => !used.has(n)) || 'Knight ' + (S.hs.seats.length + 1);
}

function hostAction(cid, a) {
  const hs = S.hs;
  if (!hs || !a || typeof a !== 'object') return;
  const isHost = cid === S.myId;
  switch (a.type) {
    case 'addBot':
      if (!isHost || hs.phase !== 'lobby' || hs.seats.length >= totalOf(hs)) return;
      addBot(hs);
      return changed();
    case 'total':
      if (!isHost || hs.phase !== 'lobby') return;
      hs.settings.total = Math.max(2, Math.min(E.MAX_PLAYERS, totalOf(hs) + (Number(a.d) || 0)));
      fitSeats(hs);
      return changed();
    case 'bots': {
      if (!isHost || hs.phase !== 'lobby') return;
      const humans = hs.seats.filter((x) => !x.bot).length;
      const want = Math.max(0, Math.min(totalOf(hs) - humans, hs.seats.filter((x) => x.bot).length + (Number(a.d) || 0)));
      while (hs.seats.filter((x) => x.bot).length < want) addBot(hs);
      while (hs.seats.filter((x) => x.bot).length > want) { const i = hs.seats.map((x) => x.bot).lastIndexOf(true); hs.seats.splice(i, 1); }
      return changed();
    }
    case 'color': {
      // Each person picks their own color in the lobby. A color a bot holds is
      // swapped with the bot; one another person holds stays theirs.
      if (hs.phase !== 'lobby') return;
      const seat = hs.seats.find((s) => s.id === cid && !s.bot);
      const c = E.validColor(Number(a.c));
      if (!seat || c < 0 || seat.color === c) return;
      fixSeatColors(hs);
      const other = hs.seats.find((s) => s !== seat && s.color === c);
      if (other && !other.bot) { if (cid === S.myId || S.pass) toast(`${other.name} has ${E.COLOR_NAMES[c]}`); return; }
      if (other) other.color = seat.color;
      seat.color = c;
      return changed();
    }
    case 'removeSeat':
      if (!isHost || hs.phase !== 'lobby' || a.id === S.myId) return;
      hs.seats = hs.seats.filter((s) => s.id !== a.id);
      return changed();
    case 'setting':
      if (!isHost || (hs.phase !== 'lobby' && a.key !== 'anim')) return;
      if (a.key === 'anim') { hs.settings.anim = !!a.value; if (hs.game) hs.game.fast = !hs.settings.anim; return changed(); }
      if (a.key === 'portals') hs.settings.portals = a.value == null ? null : !!a.value;
      if (a.key === 'pieces') hs.settings.pieces = Math.max(0, Math.min(4, Number(a.value) || 0));
      return changed();
    case 'start':
    case 'again':
      if (!isHost || hs.seats.length < 2) return;
      fixSeatColors(hs);
      hs.game = E.newGame(hs.seats, { pieces: hs.settings.pieces || 0, fast: hs.settings.anim === false, portals: hs.settings.portals ?? null });
      hs.phase = 'play';
      return changed();
    case 'autoplay': {
      // any player can hand their own turns to a bot and take them back
      const p = hs.game?.players.find((x) => x.id === cid);
      if (!p || p.bot || hs.phase !== 'play') return;
      p.auto = !!a.on;
      // taking back control mid-turn starts a fresh turn clock
      if (!p.auto && E.current(hs.game) === p && hs.game.phase !== 'wait') hs.game.turnStartedAt = Date.now();
      return changed();
    }
    case 'lobby':
      if (!isHost) return;
      hs.phase = 'lobby';
      hs.game = null;
      return changed();
    default: {
      if (!hs.game || hs.phase !== 'play') return;
      const r = E.apply(hs.game, cid, a);
      if (!r.ok) { if (cid === S.myId || S.pass) toast(r.error); return; }
      if (hs.game.phase === 'over') hs.phase = 'over';
      changed();
    }
  }
}

function totalOf(hs) {
  if (!hs.settings.total) hs.settings.total = Math.max(2, hs.seats.length);
  return hs.settings.total;
}
function addBot(hs) { hs.seats.push({ id: 'bot' + Math.random().toString(36).slice(2, 8), name: botName(), bot: true }); }
/** Keep humans + bots within the chosen total (bots give way first). */
function fitSeats(hs) {
  const humans = hs.seats.filter((x) => !x.bot).length;
  if (humans > totalOf(hs)) hs.settings.total = Math.min(E.MAX_PLAYERS, humans);
  while (hs.seats.length > hs.settings.total) { const i = hs.seats.map((x) => x.bot).lastIndexOf(true); if (i < 0) break; hs.seats.splice(i, 1); }
}

function onJoin(cid, name) {
  const hs = S.hs;
  delete S.offlineSince[cid];
  const seat = hs.seats.find((s) => s.id === cid);
  if (seat) {
    seat.name = name;
    const p = hs.game?.players.find((p) => p.id === cid);
    if (p) p.name = name;
  } else if (hs.phase === 'lobby') {
    if (hs.seats.length >= totalOf(hs)) {
      const bi = hs.seats.map((x) => x.bot).lastIndexOf(true);
      if (bi >= 0) hs.seats.splice(bi, 1);
      else if (hs.settings.total < E.MAX_PLAYERS) hs.settings.total++;
      else return;
    }
    hs.seats.push({ id: cid, name });
    toast(`${name} joined`);
  }
  changed();
}
function onLeave(cid) {
  S.offlineSince[cid] = Date.now();
  const seat = S.hs?.seats.find((s) => s.id === cid);
  if (seat) toast(`${seat.name} disconnected`);
  S.view = makeView(viewerId());
  render();
}
function canJoin(cid) {
  const hs = S.hs;
  if (!hs) return false;
  if (hs.seats.some((s) => s.id === cid)) return true;
  if (hs.phase !== 'lobby') return true; // can watch
  return hs.seats.length < E.MAX_PLAYERS || hs.seats.some((s) => s.bot);
}

const REMOTE_AUTO_MS = 6000; // fallback if a player's own phone doesn't play its only move
const REMOTE_GRACE_MS = 2500;

// Host loop: bots (with a pause so people can follow), away players,
// auto-moves when only one move is possible, and the turn timer.
setInterval(() => {
  if ((S.mode !== 'host' && S.mode !== 'solo') || !S.hs?.game || S.hs.phase !== 'play') return;
  const g = S.hs.game;
  const now = Date.now();
  if (g.phase === 'wait') { if (E.tick(g, now)) changed(); return; }
  const last = g.events.at(-1);
  const animEnd = Math.max(last ? last.at + last.ms : 0, S.lastChange);
  const cur = E.current(g);
  const auto = cur.bot || cur.auto || !isOnline(cur.id);
  const doIt = (a) => { if (!a) return; const r = E.apply(g, cur.id, a); if (r.ok) { if (g.phase === 'over') S.hs.phase = 'over'; changed(); } };
  if (auto) {
    if (S.botFor !== S.lastChange) { S.botFor = S.lastChange; S.botPause = g.phase === 'roll' ? 1000 + Math.random() * 500 : 450 + Math.random() * 250; }
    if (now >= animEnd + S.botPause) doIt(E.botMove(g));
    return;
  }
  // Only one possible move: play it. On the host's own turn that happens here;
  // a player on another phone plays it themselves once their screen has shown
  // the roll (see autoOnly), and the host only steps in if that never comes.
  const remote = cur.id !== S.myId && S.mode === 'host';
  if (g.phase === 'move' && now >= animEnd + (remote ? REMOTE_AUTO_MS : 500)) {
    const moves = E.distinctMoves(E.legalMoves(g, g.turn, g.dice));
    if (moves.length === 1) return doIt({ type: 'move', j: moves[0].j });
  }
  // Players on other phones see the turn a little later, so they get a little longer.
  if (now - g.turnStartedAt >= E.TURN_MS + (remote ? REMOTE_GRACE_MS : 0)) doIt(E.botMove(g));
}, 150);

// Timer display, updated without re-rendering.
setInterval(() => {
  const left = Math.max(0, (S.turnDeadline || 0) - Date.now());
  const frac = Math.min(1, left / E.TURN_MS);
  const q = Math.round(frac * 60) / 60; // ring steps: 60 per turn, not 10 a second
  document.querySelectorAll('[data-timer]').forEach((el) => {
    if (!el.classList.contains('timerbar') && el._t !== q) { el._t = q; el.style.setProperty('--t', q.toFixed(3)); }
    const low = left < 6000; if (el._low !== low) { el._low = low; el.classList.toggle('low', low); }
    const lab = el.querySelector('.tlabel');
    if (lab) lab.textContent = Math.ceil(left / 1000) + 's';
  });
}, 100);

/** The turn bar shrinks with one compositor animation (smooth, no repaint), not 10 updates a second. */
function runTimerBar() {
  const bar = document.querySelector('.timerbar i');
  if (!bar) return;
  bar._anim?.cancel();
  const left = Math.max(0, S.turnDeadline - Date.now());
  const frac = Math.min(1, left / E.TURN_MS);
  const hold = Math.max(0, left - E.TURN_MS); // animation time before the countdown starts
  bar._anim = bar.animate([{ transform: `scaleX(${frac})` }, { transform: `scaleX(${frac})`, offset: left ? hold / left : 0 }, { transform: 'scaleX(0)' }], { duration: Math.max(1, left), easing: 'linear', fill: 'forwards' });
}

// ---------- starting / joining ----------
function requireName() {
  const el = document.getElementById('name');
  const n = (el ? el.value : S.name).trim().slice(0, 16);
  if (!n) { toast('Enter your name first'); el?.focus(); return null; }
  S.name = n;
  localStorage.setItem(NAME_KEY, n);
  return n;
}

function portalChips(val, n, act) {
  const auto = E.portalsDefault(n);
  const b = (v, label, on) => `<button class="chipbtn wide ${on ? 'on' : ''}" data-act="${act}" data-v="${v}">${label}</button>`;
  return `<div class="optblock"><div class="optlab"><b>Portals</b><span class="muted">Land exactly on your rune circle to jump ahead</span></div><div class="chips">${b('a', `Auto · ${auto ? 'On' : 'Off'}`, val == null)}${b('1', '🌀 On', val === true)}${b('0', 'Off', val === false)}</div></div>`;
}
function startSolo(bots, pieces, anim = true, portals = null) {
  if (!requireName()) return;
  leaveRoom(false);
  S.mode = 'solo';
  S.pass = false;
  S.hs = freshHostState('SOLO');
  S.hs.settings.pieces = pieces;
  S.hs.settings.anim = anim;
  S.hs.settings.portals = portals;
  S.hs.seats[0].color = S.myColor;
  for (let i = 0; i < bots; i++) S.hs.seats.push({ id: 'bot' + i, name: botName(), bot: true });
  hostAction(S.myId, { type: 'start' });
  keepAwake(true);
}

function startPass() {
  const names = S.passNames.map((n, i) => (n || '').trim().slice(0, 16) || `Player ${i + 1}`);
  leaveRoom(false);
  S.mode = 'solo';
  S.pass = true;
  S.hs = freshHostState('SOLO');
  S.hs.seats = names.map((name, i) => ({ id: 'pp' + i, name, color: S.passColors[i] ?? -1 }));
  S.passYou = 'pp0';
  S.hs.settings.pieces = S.soloPieces;
  S.hs.settings.anim = S.soloAnim;
  S.hs.settings.portals = S.soloPortals;
  for (let i = 0; i < Math.min(S.passBots, E.MAX_PLAYERS - names.length); i++) S.hs.seats.push({ id: 'bot' + i, name: botName(), bot: true });
  hostAction(S.myId, { type: 'start' });
  keepAwake(true);
}
/** The colors pass and play players will get, in seat order. */
function passColorsNow() {
  return E.pickColors(S.passNames.map((_, i) => ({ color: S.passColors[i] ?? -1 })));
}
function cyclePassColor(i) {
  const now = passColorsNow();
  const taken = new Set(now.filter((_, k) => k !== i));
  let c = now[i];
  do c = (c + 1) % E.COLORS.length; while (taken.has(c));
  S.passColors = now;
  S.passColors[i] = c;
  localStorage.setItem(PASS_COLORS_KEY, JSON.stringify(S.passColors));
}
function setPassCount(n) {
  n = Math.max(2, Math.min(E.MAX_PLAYERS, n));
  while (S.passNames.length < n) S.passNames.push('');
  S.passNames.length = n;
  S.passBots = Math.min(S.passBots, E.MAX_PLAYERS - n);
  localStorage.setItem(PASS_KEY, JSON.stringify(S.passNames));
}
function passPanel() {
  const n = S.passNames.length, total = n + S.passBots;
  return `<div class="panel col" data-mode="pass">
        <h3 style="margin:0">Pass and play</h3>
        <p class="muted" style="margin:0">Everyone shares this phone or tablet. Pass it to whoever's turn it is. Tap a knight to change that player's color.</p>
        <div class="optblock"><div class="optlab"><b>Players</b><span class="muted">People on this device</span></div>
          <div class="chips">${[2, 3, 4, 5, 6, 7, 8].map((k) => `<button class="chipbtn ${k === n ? 'on' : ''}" data-act="passCount" data-v="${k}">${k}</button>`).join('')}</div></div>
        <div class="passnames">${S.passNames.map((nm, i) => `<label class="pname"><button type="button" class="kbtn" data-act="passColor" data-v="${i}" aria-label="Change ${esc(nm || `Player ${i + 1}`)}'s color, now ${E.COLOR_NAMES[passColorsNow()[i]]}">${miniKnight(passColorsNow()[i], 28)}</button><input class="field" data-pass-name="${i}" maxlength="16" placeholder="Player ${i + 1}" value="${esc(nm)}" autocomplete="off" aria-label="Player ${i + 1} name"></label>`).join('')}</div>
        ${n < E.MAX_PLAYERS ? `<div class="optblock"><div class="optlab"><b>Bots</b><span class="muted">Optional extra knights</span></div>
          <div class="chips">${Array.from({ length: E.MAX_PLAYERS - n + 1 }, (_, k) => `<button class="chipbtn ${k === S.passBots ? 'on' : ''}" data-act="passBots" data-v="${k}">${k}</button>`).join('')}</div></div>` : ''}
        <div class="optblock"><div class="optlab"><b>Knights each</b></div>${piecesChips(S.soloPieces, total, 'soloPieces')}</div>
        <div class="optblock"><div class="optlab"><b>Animations</b><span class="muted">Off makes every move almost instant</span></div><div class="chips"><button class="chipbtn wide ${S.soloAnim ? 'on' : ''}" data-act="soloAnim" data-v="1">✨ On</button><button class="chipbtn wide ${!S.soloAnim ? 'on' : ''}" data-act="soloAnim" data-v="0">⚡ Off</button></div></div>
        ${portalChips(S.soloPortals, total, 'soloPortals')}
        <button class="btn primary" data-act="pass">Start pass and play</button>
      </div>`;
}

const roomHandlers = {
  onAction: (cid, a) => hostAction(cid, a),
  getView: (cid) => makeView(cid),
  exportState: () => S.hs,
  onJoin, onLeave, canJoin,
  onState: (view) => { S.view = view; askMyColor(view); render(); },
  onStatus: (st) => { S.status = st; renderStatus(); },
  onReject: (reason) => { toast(reason, 4000); leaveRoom(); },
  onPromote: (state, o) => {
    S.mode = 'host';
    S.hs = state;
    S.hs.hostId = S.myId;
    const now = Date.now();
    for (const s of S.hs.seats) if (!s.bot && s.id !== S.myId) S.offlineSince[s.id] = now;
    if (!o?.resumed) toast('You are the host now.', 3500);
    changed();
  },
  onDemote: () => {
    S.mode = 'client';
    S.hs = null;
    localStorage.removeItem(SAVE_KEY);
    toast('Another player is hosting now. You are still in the game as a player.', 4000);
  },
  onFresh: (code) => { S.mode = 'host'; S.hs = freshHostState(code); },
  onRole: () => renderStatus(),
};

/** Joining a room: ask once for the color this player picked last time, if nobody else has it. */
function askMyColor(v) {
  if (!v || v.phase !== 'lobby' || S.colorAsked === v.code) return;
  const mine = v.seats.find((s) => s.id === v.you && !s.bot);
  if (!mine) return;
  S.colorAsked = v.code;
  if (S.myColor < 0 || mine.color === S.myColor) return;
  if (v.seats.some((s) => s !== mine && !s.bot && s.color === S.myColor)) return;
  S.room?.send({ type: 'color', c: S.myColor });
}
async function createRoom() {
  if (!requireName() || S.busy) return;
  S.busy = true; render();
  try {
    leaveRoom(false);
    const room = await Room.create({ game: GAME, name: S.name, handlers: roomHandlers });
    S.room = room;
    S.mode = 'host';
    S.hs = freshHostState(room.code);
    setUrlRoom(room.code);
    keepAwake(true);
    changed();
  } catch (e) {
    toast("Couldn't open a room. Check your internet and try again.", 4000);
  } finally { S.busy = false; render(); }
}

function loadSave() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    if (s && Date.now() - s.at < 3 * 3600e3) return s;
  } catch {}
  return null;
}

async function joinRoom(code) {
  code = normalizeCode(code);
  if (!code) { toast('Enter a room code'); return; }
  if (!requireName() || S.busy) return;
  S.busy = true; S.joinError = ''; render();
  try {
    leaveRoom(false);
    const room = await Room.join({ game: GAME, code, name: S.name, handlers: roomHandlers });
    S.room = room;
    S.mode = room.role === 'host' ? 'host' : 'client';
    setUrlRoom(code);
    keepAwake(true);
    if (S.mode === 'host') changed(); else render();
  } catch (e) {
    S.joinError = e.message || String(e);
    toast(S.joinError, 4000);
  } finally { S.busy = false; render(); }
}

function leaveRoom(goMenu = true) {
  if (goMenu && S.room?.exitToParty()) return; // online games live in a party
  if (S.room) { try { S.room.close(); } catch {} }
  if (goMenu && S.mode === 'host') localStorage.removeItem(SAVE_KEY);
  S.room = null;
  if (goMenu) {
    S.mode = null; S.pass = false; S.hs = null; S.view = null; S.modal = null; S.board = null;
    setUrlRoom(null);
    keepAwake(false);
    render();
  }
}

// In pass and play, game moves come from whoever's turn it is; room settings from the device.
const PASS_HOST_ACTS = new Set(['start', 'again', 'lobby', 'setting', 'addBot', 'total', 'bots', 'removeSeat']);
function act(a) {
  if (S.mode === 'solo' || S.mode === 'host') hostAction(S.pass && !PASS_HOST_ACTS.has(a.type) ? S.view?.you : S.myId, a);
  else S.room?.send(a);
}

// ---------- rendering ----------
function renderStatus() {
  const el = document.getElementById('status');
  if (!el) return;
  if (S.mode === 'solo' || !S.room) { el.innerHTML = ''; return; }
  const st = S.status || {};
  el.innerHTML = `<span class="pill ${st.level || ''}"><span class="dot"></span>${esc((S.mode === 'host' ? 'Host · ' : '') + (st.text || ''))}</span>`;
}

function header(extra = '') {
  return `<header class="bar">
    ${S.mode ? `<button class="btn small ghost" data-act="leave" aria-label="Leave">✕</button>` : `<a class="btn small ghost" href="../" aria-label="All games">←</a>`}
    <span class="title">Ludo Knights</span>
    <span class="grow"></span>
    <span id="status"></span>
    ${extra}
    ${(S.mode === 'host' || S.mode === 'solo') && S.view?.phase !== 'lobby' && S.view?.game ? `<button class="btn small ghost" data-act="animToggle" id="animbtn" aria-label="Animations on or off" title="Animations ${S.view.game.fast ? 'off' : 'on'}">${S.view.game.fast ? '⚡' : '✨'}</button>` : ''}
    ${S.view?.game && S.view.phase !== 'lobby' ? `<button class="btn small ghost" data-act="theme" data-v="${space() ? 'castle' : 'space'}" id="themebtn" aria-label="Switch to the ${space() ? 'castle' : 'space'} board" title="${space() ? 'Castle' : 'Space'} board">${space() ? '🏰' : '🚀'}</button>` : ''}
    <button class="btn small ghost" data-act="mute" aria-label="Sound on or off" id="mutebtn">${muted ? '🔇' : '🔊'}</button>
    <button class="btn small helpbtn" data-act="rules" aria-label="How to play">?</button>
  </header>`;
}
const shareBtn = () => `<button class="btn small" data-act="share" aria-label="Invite players">Invite</button>`;

function render() {
  const v = S.view;
  let screen = 'menu';
  if (S.mode && v) screen = v.phase === 'lobby' ? 'lobby' : 'game';
  else if (S.mode) screen = 'connecting';
  if (screen === 'game') {
    renderGame(v);
  } else {
    S.board = null;
    if (screen === 'menu') $app.innerHTML = header() + menuHtml();
    else if (screen === 'connecting') $app.innerHTML = header() + `<div class="screen" style="justify-content:center;text-align:center"><p class="muted">Connecting to room…</p></div>`;
    else $app.innerHTML = header(shareBtn()) + lobbyHtml(v);
  }
  S.screen = screen;
  renderStatus();
  renderModal();
}

function menuHtml() {
  const code = normalizeCode(new URLSearchParams(location.search).get('room'));
  const hero = [0, 1, 2, 3].map((c, i) => `<span class="hk" style="--i:${i}">${miniKnight(c, 64)}</span>`).join('');
  return `<div class="screen">
    <div class="hero"><div class="hknights">${hero}</div><h1>Ludo <b>Knights</b></h1><p class="muted" style="margin:6px 0 0">Roll, march, and duel your way to the keep. 1 to 8 players.</p></div>
    <div class="panel col" data-mode="online solo">
      <label class="muted" for="name" style="font-weight:700">Your name</label>
      <input class="field" id="name" maxlength="16" placeholder="e.g. Sunny" value="${esc(S.name)}" autocomplete="nickname">
    </div>
    <div class="panel col">${themeChips()}</div>
    ${code ? `<div class="panel col"><h3 style="margin:0">You're invited to party <span style="letter-spacing:.12em">${esc(code)}</span></h3>
      <button class="btn primary" data-act="joinInvite" data-code="${esc(code)}" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Joining…' : 'Join game'}</button>
      ${S.joinError ? `<p class="muted" style="margin:0">${esc(S.joinError)}</p>` : ''}</div>` : ''}
    <div class="menu-grid">
      <div class="panel col" data-mode="online">
        <h3 style="margin:0">Play with friends</h3>
        <p class="muted" style="margin:0">Start a party, let your friends in, then pick this game. Up to 8 players, and bots can fill empty seats.</p>
        <button class="btn primary" data-act="create" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Opening…' : 'Start a party'}</button>
        <div class="row"><input class="field" id="joinCode" placeholder="PARTY CODE" maxlength="8" autocapitalize="characters" style="text-transform:uppercase;letter-spacing:.15em;font-weight:800"><button class="btn" data-act="join" ${S.busy ? 'disabled' : ''}>Join</button></div>
      </div>
      <div class="panel col" data-mode="solo">
        <h3 style="margin:0">Play solo</h3>
        <p class="muted" style="margin:0">Take on bot knights on this device.</p>
        <div class="optblock"><div class="optlab"><b>Players</b><span class="muted">You + ${S.soloTotal - 1} bot${S.soloTotal > 2 ? 's' : ''}</span></div>
          <div class="chips">${[2, 3, 4, 5, 6, 7, 8].map((k) => `<button class="chipbtn ${k === S.soloTotal ? 'on' : ''}" data-act="soloTotal" data-v="${k}">${k}</button>`).join('')}</div></div>
        <div class="optblock"><div class="optlab"><b>Knights each</b></div>${piecesChips(S.soloPieces, S.soloTotal, 'soloPieces')}</div>
        <div class="optblock"><div class="optlab"><b>Animations</b><span class="muted">Off makes every move almost instant</span></div><div class="chips"><button class="chipbtn wide ${S.soloAnim ? 'on' : ''}" data-act="soloAnim" data-v="1">✨ On</button><button class="chipbtn wide ${!S.soloAnim ? 'on' : ''}" data-act="soloAnim" data-v="0">⚡ Off</button></div></div>
        ${portalChips(S.soloPortals, S.soloTotal, 'soloPortals')}
        <div class="optblock"><div class="optlab"><b>Your color</b><span class="muted">Your castle is always at the bottom left</span></div>${colorChips(Math.max(0, S.myColor), 'soloColor')}</div>
        <button class="btn violet" data-act="solo">Play vs bots</button>
      </div>
      ${passPanel()}
    </div>
    <details class="panel rules"><summary>How to play</summary>${RULES_HTML}</details>
  </div>`;
}
/** One button per knight color. taken: color -> name of the person holding it. */
function colorChips(val, act, taken = {}) {
  return `<div class="chips colorchips" role="group" aria-label="Knight color">${E.COLORS.map((_, c) => {
    const who = taken[c];
    const label = E.COLOR_NAMES[c] + (c === val ? ' (yours)' : who ? ` (${who})` : '');
    return `<button class="chipbtn ckn ${c === val ? 'on' : ''} ${who ? 'taken' : ''}" data-act="${act}" data-v="${c}" aria-label="${esc(label)}" aria-pressed="${c === val}" title="${esc(label)}" ${who ? 'disabled' : ''}>${miniKnight(c, 30)}</button>`;
  }).join('')}</div>`;
}
function piecesChips(val, players, act) {
  const opts = [[0, `Auto · ${E.defaultPieces(players)}`], [1, '1'], [2, '2'], [3, '3'], [4, '4']];
  return `<div class="chips">${opts.map(([v, l]) => `<button class="chipbtn ${v === 0 ? 'wide' : ''} ${v === val ? 'on' : ''}" data-act="${act}" data-v="${v}">${l}</button>`).join('')}</div>`;
}

function lobbyHtml(v) {
  const isHost = S.mode === 'host';
  const url = S.room ? S.room.shareUrl() : '';
  const n = v.seats.length;
  const total = Math.max(n, v.settings.total || n);
  const humans = v.seats.filter((s) => !s.bot).length;
  const bots = n - humans;
  const open = total - n;
  const seats = v.seats.map((s, i) => `<div class="seat ${s.bot ? 'botseat' : ''}" ${isHost && s.bot ? `data-act="removeSeat" data-id="${esc(s.id)}"` : ''}>${miniKnight(E.validColor(s.color) >= 0 ? s.color : i, 34)}
      <span class="nm">${esc(s.name)}${s.id === v.you ? ' <span class="muted">(you)</span>' : ''}</span>
      ${s.id === v.hostId ? '<span class="tag host">HOST</span>' : ''}${s.bot ? '<span class="tag">🤖 BOT</span>' : ''}${!s.online ? '<span class="tag off">OFFLINE</span>' : ''}
      ${isHost && s.id !== v.you ? `<button class="btn small ghost" data-act="removeSeat" data-id="${esc(s.id)}" aria-label="${s.bot ? 'Open this seat for a player' : 'Remove player'}">${s.bot ? 'Open seat' : '✕'}</button>` : ''}</div>`).join('')
    + Array.from({ length: open }, (_, k) => `<div class="seat openseat" ${isHost ? 'data-act="addBot"' : ''}><span class="emptyk">?</span>
      <span class="nm muted">Waiting for a player…</span>
      ${isHost ? '<button class="btn small" data-act="addBot">+ Bot</button>' : ''}</div>`).join('');
  const stepper = (act, val, min, max, label, sub) => `<div class="row stepper-row"><span class="grow"><b>${label}</b><br><span class="muted" style="font-size:14px">${sub}</span></span>
      <span class="stepper"><button class="btn small" data-act="${act}" data-d="-1" ${val <= min ? 'disabled' : ''} aria-label="Fewer">−</button><b>${val}</b><button class="btn small" data-act="${act}" data-d="1" ${val >= max ? 'disabled' : ''} aria-label="More">+</button></span></div>`;
  const pcs = v.settings.pieces || E.defaultPieces(Math.max(2, n));
  const mine = v.seats.find((s) => s.id === v.you && !s.bot);
  const taken = {};
  for (const s of v.seats) if (s !== mine && !s.bot && E.validColor(s.color) >= 0) taken[s.color] = s.name;
  const picker = mine ? `<div class="optblock"><div class="optlab"><b>Your color</b><span class="muted">Pick any free color. Your castle is always at the bottom left of your screen.</span></div>${colorChips(mine.color, 'pickColor', taken)}</div>` : '';
  return `<div class="screen lobby">
    <div class="panel col">
      ${picker}
      ${themeChips()}
      ${isHost ? stepper('total', total, Math.max(2, humans), E.MAX_PLAYERS, 'Total players', `${humans} joined · ${bots} bot${bots === 1 ? '' : 's'} · ${open} open`)
        + stepper('bots', bots, 0, total - humans, 'Bots', open ? `Open seats wait for friends to join` : 'A friend who joins takes a bot\'s seat') : `<h3 style="margin:0">Players (${n}/${total})</h3>`}
      <div class="col" style="gap:8px">${seats}</div>
      ${isHost ? `<div class="optblock"><div class="optlab"><b>Knights each</b><span class="muted">Auto picks 4 for up to 4 players, 3 for 5–6, 2 for 7–8</span></div>${piecesChips(v.settings.pieces || 0, Math.max(2, n), 'pieces')}</div><div class="optblock"><div class="optlab"><b>Animations</b><span class="muted">Off makes every move almost instant</span></div><div class="chips"><button class="chipbtn wide ${(v.settings.anim !== false) ? 'on' : ''}" data-act="animSet" data-v="1">✨ On</button><button class="chipbtn wide ${!(v.settings.anim !== false) ? 'on' : ''}" data-act="animSet" data-v="0">⚡ Off</button></div></div>${portalChips(v.settings.portals ?? null, Math.max(2, n), 'portalSet')}` : ''}
      <p class="muted" style="margin:0;font-size:14px">Board: ${E.armsFor(Math.max(2, n))} paths · ${pcs} knight${pcs > 1 ? 's' : ''} each</p>
      ${isHost ? `<button class="btn primary" data-act="start" ${n < 2 ? 'disabled' : ''}>${n < 2 ? 'Waiting for players… (or add a bot)' : `Start game with ${n} players`}</button>
        ${open && n >= 2 ? `<p class="muted" style="margin:0;font-size:13px;text-align:center">${open} open seat${open > 1 ? 's' : ''} will be left out if you start now.</p>` : ''}`
      : `<p class="muted" style="text-align:center;margin:6px 0">Waiting for the host to start…</p>`}
    </div>
    <div class="panel col" style="text-align:center">
      <div class="muted" style="font-weight:700">Room code</div>
      <div class="code-big">${esc(v.code)}</div>
      <div class="qr">${url ? qrSvg(url) : ''}</div>
      <div class="row" style="justify-content:center;flex-wrap:wrap"><button class="btn primary" data-act="shareNative">Share invite</button><button class="btn" data-act="copy">Copy link</button></div>
      <p class="muted" style="margin:0;font-size:14px">Friends can scan the code or open the link. You can switch apps to share. The room stays open, and everyone reconnects when you come back.</p>
    </div>
  </div>`;
}

// ---------- game screen ----------
const DIE_ROT = { 1: [0, 0], 2: [0, -90], 3: [-90, 0], 4: [90, 0], 5: [0, 90], 6: [0, 180] };
const PIPS = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
const dieFace = (n, cls) => `<div class="face ${cls}">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => `<i class="${PIPS[n].includes(k) ? 'on' : ''}"></i>`).join('')}</div>`;
const DIE_HTML = `<div class="die3d" id="die">${dieFace(1, 'f1')}${dieFace(2, 'f2')}${dieFace(6, 'f6')}${dieFace(5, 'f5')}${dieFace(3, 'f3')}${dieFace(4, 'f4')}</div>`;

function renderGame(v) {
  const g = v.game;
  if (!g) return;
  const myIdx = g.players.findIndex((p) => p.id === v.you);
  if (!S.board || S.board.gid !== g.gid || !document.getElementById('boardwrap')) {
    // Turn the board so your own castle is at the bottom left. In pass and play
    // the board stays put, turned for the first player on the list.
    const viewIdx = S.pass ? g.players.findIndex((p) => !p.bot) : myIdx;
    const G = makeGeom(g, viewIdx >= 0 ? g.players[viewIdx].arm : null);
    $app.innerHTML = header(S.mode === 'solo' ? '' : shareBtn()) + `<div class="screen game">
      <div class="players" id="hudPlayers"></div>
      <div class="boardwrap ${space() ? 'space' : ''}" id="boardwrap"><div class="lay sky" id="lkSky">${space() ? skyHtml() : ''}</div>${boardSvg(g, G, myIdx, S.theme)}<div class="lay" id="lkUnder"></div><div class="lay" id="lkPieces"></div><div class="lay" id="lkFx"></div></div>
      <div class="tray" id="tray">
        <span class="trayk" id="trayk"></span>
        <button class="diebtn" id="diebtn" data-act="roll" aria-label="Roll the die"><i class="diehalo"></i><div class="diehop"><div class="diescene">${DIE_HTML}</div></div><span class="tap">TAP</span></button>
        <div class="traytxt">${S.pass ? '<div class="passwho" id="passwho" aria-live="polite"></div>' : ''}<div class="timerbar" data-timer><i></i></div>${myIdx >= 0 ? '<button class="autobtn" id="autobtn" data-act="autoplay" aria-pressed="false">🤖 Auto <b>Off</b></button>' : ''}</div>
      </div>
    </div>`;
    buildPieces(g, G, myIdx);
    watchResize(); _ro?.disconnect(); _ro?.observe(document.getElementById('boardwrap'));
    S.lastEvN = g.events.at(-1)?.n ?? 0;
    S.q = Promise.resolve(); S.qLen = 0;
    S.dieRot = [0, 0];
    if (g.dice) setDie(g.dice);
  } else {
    // queue animations for new events
    const fresh = g.events.filter((e) => e.n > S.lastEvN);
    if (fresh.length) {
      const gap = fresh[0].n !== S.lastEvN + 1;
      S.lastEvN = fresh.at(-1).n;
      if (gap || document.hidden || S.qLen > 4 || g.fast) { S.skip = true; enqueue(async () => {}); }
      else for (const ev of fresh) enqueue(() => animateEvent(ev));
    }
  }
  if (!S.qLen) settle();
  updateHud(v);
}

function updateHud(v) {
  const g = v.game;
  const F = E.finishPos(g.K);
  const seatsOnline = Object.fromEntries(v.seats.map((s) => [s.id, s.online]));
  const cur = g.players[g.turn];
  const me = g.players.find((p) => p.id === v.you);
  const myTurn = cur.id === v.you && g.phase !== 'over' && !cur.auto;
  const tk = g.gid + ':' + g.turn + ':' + g.phase + ':' + g.seq;
  if (S.turnKey !== tk) {
    S.turnKey = tk;
    S.turnDeadline = Date.now() + Math.min(E.TURN_MS + 3000, g.turnLeft ?? E.TURN_MS);
    runTimerBar();
    if (myTurn && g.phase === 'roll' && S.prevTurn !== cur.id) { sfx.turn(); try { navigator.vibrate?.(50); } catch {} }
    S.prevTurn = cur.id;
  }
  const hp = document.getElementById('hudPlayers');
  hp.style.setProperty('--cols', g.players.length <= 2 ? 2 : g.players.length <= 4 ? 4 : 4);
  const chips = g.players.map((p, i) => {
    const home = p.pieces.filter((x) => x === F).length;
    const isT = i === g.turn && g.phase !== 'over';
    return `<div class="pchip ${isT ? 'turn' : ''} ${seatsOnline[p.id] === false ? 'away' : ''}" style="--pc:${colorOf(p.color)}">
      <span class="pk" ${isT ? 'data-timer' : ''}>${miniKnight(p.color, 26)}</span>
      <span class="pt"><span class="pn">${esc(isMe(p.id, v) ? 'You' : p.name)}</span>
      <span class="ph">${Array.from({ length: g.pc }, (_, k) => `<i class="${k < home ? 'on' : ''}"></i>`).join('')}</span></span>
      ${p.bot ? '<span class="tag">BOT</span>' : p.auto ? '<span class="tag auto">AUTO</span>' : seatsOnline[p.id] === false ? '<span class="tag off">AWAY</span>' : ''}
    </div>`;
  }).join('');
  if (hp._h !== chips) { hp._h = chips; hp.innerHTML = chips; }
  // tray
  const tray = document.getElementById('tray');
  if (tray._pc !== cur.color) { tray._pc = cur.color; tray.style.setProperty('--pc', colorOf(cur.color)); }
  const busy = S.qLen > 0;
  const canRoll = myTurn && g.phase === 'roll' && !busy;
  const db = document.getElementById('diebtn');
  db.classList.toggle('can', canRoll);
  // Still tappable while the last moves finish animating: the roll goes once they're done.
  db.disabled = !(myTurn && g.phase === 'roll') || db.classList.contains('wait');
  if (!(myTurn && g.phase === 'roll')) dieWaiting(false);
  const tk2 = document.getElementById('trayk');
  if (tk2 && tk2.dataset.c !== String(cur.color)) { tk2.dataset.c = cur.color; tk2.innerHTML = miniKnight(cur.color, 40); }
  tray.classList.toggle('mine', myTurn);
  const pw = document.getElementById('passwho');
  if (pw) { const t = g.phase === 'over' ? '' : cur.bot ? `${cur.name} is playing…` : `${cur.name}'s turn`; if (pw.textContent !== t) pw.textContent = t; }
  const ab = document.getElementById('animbtn');
  if (ab) { ab.textContent = g.fast ? '⚡' : '✨'; ab.title = 'Animations ' + (g.fast ? 'off' : 'on'); }
  tray.classList.toggle('botturn', !!cur.bot || !!cur.auto || g.phase === 'over');
  const autoBtn = document.getElementById('autobtn');
  if (autoBtn) {
    const on = !!me?.auto;
    if (autoBtn._on !== on) { autoBtn._on = on; autoBtn.classList.toggle('on', on); autoBtn.setAttribute('aria-pressed', on); autoBtn.innerHTML = `🤖 Auto <b>${on ? 'On' : 'Off'}</b>`; }
    autoBtn.hidden = g.phase === 'over';
  }
  updateHighlights();
  afterSettle(v);
}

// ---------- pieces ----------
function buildPieces(g, G, myIdx) {
  const layer = document.getElementById('lkPieces');
  let h = '';
  g.players.forEach((p, pi) => {
    for (let j = 0; j < g.pc; j++) {
      h += `<div class="pc" data-pi="${pi}" data-j="${j}"><i class="ring"></i><div class="pin"><svg viewBox="0 0 40 40" aria-hidden="true">${knightSvg(colorOf(p.color), S.theme)}</svg></div></div>`;
    }
  });
  layer.innerHTML = h;
  const all = [...layer.children];
  const els = g.players.map((p, pi) => Array.from({ length: g.pc }, (_, j) => {
    const el = all.find((e) => +e.dataset.pi === pi && +e.dataset.j === j);
    el._pin = el.querySelector('.pin'); el._arm = el.querySelector('.kn-arm');
    return el;
  }));
  const st = g.players.map((p, pi) => Array.from({ length: g.pc }, (_, j) => ({ x: 0, y: 0, lift: 0, sc: 1, sy: 1, rot: 0, flip: (pi % 2 ? -1 : 1), arm: 12, op: 1, bright: 1 })));
  S.board = { gid: g.gid, G, els, st, g, myIdx, E: G.ext };
  S.disp = g.players.map((p) => p.pieces.slice());
  measureBoard();
  layoutAll(false);
}

/** Pixels per board unit. Pieces and effects live in HTML layers over the static board SVG,
 *  so they move on the GPU (transform/opacity only) without repainting the board. */
function measureBoard() {
  const b = S.board, w = document.getElementById('boardwrap');
  if (!b || !w) return;
  b.k = w.clientWidth / (2 * b.E);
  const size = 40 * KNIGHT_SCALE * b.k;
  b.size = size;
  document.getElementById('lkPieces').style.setProperty('--pcs', size.toFixed(2) + 'px');
  // your castle ring
  const under = document.getElementById('lkUnder');
  under.querySelector('.you-ring')?.remove();
  if (b.myIdx >= 0) {
    const c = b.G.baseCenter(b.g.players[b.myIdx].arm);
    const r = (b.G.rb * 1.04 + SQ * 0.45) * b.k;
    const el = document.createElement('i');
    el.className = 'you-ring';
    Object.assign(el.style, { left: px(c.x) - r + 'px', top: py(c.y) - r + 'px', width: 2 * r + 'px', height: 2 * r + 'px' });
    under.prepend(el);
  }
  // portals: spinning rune rings (HTML, GPU-animated)
  under.querySelectorAll('.portal-ring').forEach((e) => e.remove());
  if (b.g.portals) b.g.players.forEach((p, pi) => {
    const c = b.G.pieceXY(pi, E.PORTAL_IN, 0);
    const r = SQ * 0.5 * b.k;
    const el = document.createElement('i');
    el.className = 'portal-ring';
    Object.assign(el.style, { left: px(c.x) - r + 'px', top: py(c.y) - r + 'px', width: 2 * r + 'px', height: 2 * r + 'px', borderColor: colorOf(p.color) });
    under.prepend(el);
  });
  // space board: moons orbiting each player's planet and a turning disk around the black hole
  under.querySelectorAll('.orbit, .accrete').forEach((e) => e.remove());
  if (space()) {
    b.g.players.forEach((p, pi) => {
      const c = b.G.baseCenter(p.arm);
      const r = b.G.rb * 1.22 * b.k;
      const el = document.createElement('i');
      el.className = 'orbit';
      Object.assign(el.style, { left: px(c.x) - r + 'px', top: py(c.y) - r + 'px', width: 2 * r + 'px', height: 2 * r + 'px' });
      el.style.setProperty('--d', 9 + (pi % 3) * 3 + 's');
      el.innerHTML = `<b style="background:${colorOf(p.color)}"></b>`;
      under.prepend(el);
    });
    const r = b.G.r0 * (b.G.K === 4 ? 0.36 : 0.38) * b.k;
    const d = document.createElement('i');
    d.className = 'accrete';
    Object.assign(d.style, { left: px(0) - r + 'px', top: py(0) - r + 'px', width: 2 * r + 'px', height: 2 * r + 'px' });
    under.prepend(d);
  }
  b.st.forEach((arr, pi) => arr.forEach((_, j) => draw(pi, j)));
  updateHighlights();
}
const px = (x) => (x + S.board.E) * S.board.k;
const py = (y) => (y + S.board.E) * S.board.k;
let _ro = null;
function watchResize() {
  if (_ro || !window.ResizeObserver) return;
  _ro = new ResizeObserver(() => { if (S.board && document.getElementById('boardwrap')) measureBoard(); });
}

function draw(pi, j) {
  const b = S.board;
  const s = b.st[pi][j], el = b.els[pi][j];
  if (!el || !b.k) return;
  const k = b.k, size = b.size;
  el.style.transform = `translate3d(${(px(s.x) - size / 2).toFixed(1)}px, ${(py(s.y) - size * 0.95).toFixed(1)}px, 0)`;
  el._pin.style.transform = `translateY(${(-s.lift * k).toFixed(1)}px) rotate(${s.rot.toFixed(1)}deg) scale(${(s.flip * s.sc).toFixed(3)}, ${(s.sc * s.sy).toFixed(3)})`;
  if (el._a !== s.arm) { el._a = s.arm; el._arm.setAttribute('transform', `rotate(${s.arm.toFixed(1)} 30.5 26)`); }
  if (el._o !== s.op) { el._o = s.op; el.style.opacity = s.op; }
  const f = s.bright !== 1 ? `brightness(${s.bright.toFixed(2)})` : '';
  if (el._f !== f) { el._f = f; el._pin.style.filter = f; }
}

/** Board point where a piece's feet stand. */
function spot(pi, pos, j) {
  const p = S.board.G.pieceXY(pi, pos, j);
  return { x: p.x, y: p.y + SQ * 0.36 };
}

function targets() {
  const b = S.board, G = b.G, g = b.g;
  const groups = {};
  S.disp.forEach((arr, pi) => arr.forEach((pos, j) => { const k = G.squareKey(pi, pos, j); (groups[k] ||= []).push([pi, j]); }));
  const F = E.finishPos(g.K);
  const out = {};
  for (const list of Object.values(groups)) {
    const n = list.length;
    list.forEach(([pi, j], k) => {
      const pos = S.disp[pi][j];
      const p = spot(pi, pos, j);
      const fin = pos === F;
      const sc = fin ? 0.72 : n > 1 ? Math.max(0.62, 0.92 - n * 0.06) : 1;
      const dx = n > 1 ? (k - (n - 1) / 2) * SQ * Math.min(0.42, 1.2 / n) : 0;
      const dy = n > 1 ? (k % 2 ? -SQ * 0.1 : 0) : 0;
      out[pi + ':' + j] = { x: p.x + dx, y: p.y + dy, sc };
    });
  }
  return out;
}

function layoutAll(animate = true, skip = []) {
  const b = S.board;
  if (!b) return Promise.resolve();
  const T = targets();
  const moves = [];
  b.st.forEach((arr, pi) => arr.forEach((s, j) => {
    if (skip.includes(pi + ':' + j)) return;
    const t = T[pi + ':' + j];
    if (!animate || reduceMotion) { Object.assign(s, { x: t.x, y: t.y, sc: t.sc, lift: 0, rot: 0, sy: 1, op: 1, bright: 1 }); draw(pi, j); return; }
    if (Math.abs(s.x - t.x) + Math.abs(s.y - t.y) + Math.abs(s.sc - t.sc) < 0.05) return;
    moves.push({ s, pi, j, x0: s.x, y0: s.y, c0: s.sc, t });
  }));
  // depth order: lower pieces drawn on top
  b.st.forEach((arr, pi) => arr.forEach((_, j) => { b.els[pi][j].style.zIndex = Math.round((T[pi + ':' + j].y + b.E) * 4); }));
  if (!moves.length) return Promise.resolve();
  return tween(220, (e) => { for (const m of moves) { m.s.x = m.x0 + (m.t.x - m.x0) * e; m.s.y = m.y0 + (m.t.y - m.y0) * e; m.s.sc = m.c0 + (m.t.sc - m.c0) * e; draw(m.pi, m.j); } });
}

/** After animations: make sure the board shows exactly the latest state. */
function settle() {
  const g = S.view?.game;
  if (!g || !S.board || S.board.gid !== g.gid) return;
  S.board.g = g;
  S.disp = g.players.map((p) => p.pieces.slice());
  S.board.st.forEach((arr) => arr.forEach((s) => { s.rot = 0; s.sy = 1; s.lift = 0; s.op = 1; s.bright = 1; s.arm = 12; }));
  layoutAll(true);
  if (g.dice && S.shownDice !== g.seq) setDie(g.dice);
  updateHighlights();
}

function updateHighlights() {
  const b = S.board, v = S.view;
  if (!b || !v?.game) return;
  const g = v.game;
  const mine = g.players[g.turn]?.id === v.you && !g.players[g.turn].auto && g.phase === 'move' && !S.qLen && S.sentMove !== g.gid + ':' + g.seq;
  const can = new Set(mine ? g.movable : []);
  b.els.forEach((arr, pi) => arr.forEach((el, j) => el.classList.toggle('can', pi === g.turn && can.has(j))));
  const under = document.getElementById('lkUnder');
  if (!under || !b.k) return;
  under.querySelectorAll('.mark').forEach((m) => m.remove());
  if (!mine) return;
  const seen = new Set();
  let h = '';
  for (const m of E.legalMoves(g, g.turn, g.dice)) {
    if (seen.has(m.to)) continue;
    seen.add(m.to);
    const p = b.G.pieceXY(g.turn, m.to, m.j);
    const r = SQ * 0.32 * b.k;
    h += `<i class="mark" data-j="${m.j}" style="left:${(px(p.x) - r).toFixed(1)}px;top:${(py(p.y) - r).toFixed(1)}px;width:${(2 * r).toFixed(1)}px;height:${(2 * r).toFixed(1)}px;border-color:${colorOf(g.players[g.turn].color)}"></i>`;
  }
  under.insertAdjacentHTML('beforeend', h);
}

// ---------- animation helpers ----------
const easeIO = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const easeOut = (t) => 1 - (1 - t) ** 3;
const easeBack = (t) => { const c = 1.7; return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2; };
function tween(ms, fn, ease = easeIO) {
  return new Promise((res) => {
    if (reduceMotion || S.skip || ms <= 0) { fn(1); res(); return; }
    const t0 = performance.now();
    let done = false;
    const fin = () => { if (done) return; done = true; fn(1); res(); };
    const step = (now) => {
      if (done) return;
      if (S.skip) return fin();
      const t = Math.max(0, Math.min(1, (now - t0) / ms));
      fn(ease(t));
      if (t < 1) requestAnimationFrame(step); else fin();
    };
    requestAnimationFrame(step);
    setTimeout(fin, ms + 600); // never hang if frames stop (hidden tab)
  });
}
const wait = (ms) => (reduceMotion || S.skip ? Promise.resolve() : sleep(ms));

function enqueue(fn) {
  S.qLen++;
  updateHighlights();
  S.q = S.q.then(fn).catch((e) => console.warn('[ludo anim]', e)).then(() => {
    S.qLen--;
    if (!S.qLen) { S.skip = false; settle(); if (S.view?.game) updateHud(S.view); }
  });
}

/**
 * On a player's own phone (not the host): once the screen has caught up, roll
 * if they already tapped the die, or play the only possible move.
 */
function afterSettle(v) {
  if (S.mode !== 'client' || S.qLen || !v?.game) return;
  const g = v.game;
  if (g.players[g.turn]?.id !== v.you || g.players[g.turn].auto || g.phase === 'over') { S.wantRoll = false; return; }
  if (g.phase === 'roll' && S.wantRoll) { S.wantRoll = false; act({ type: 'roll' }); dieWaiting(true); return; }
  if (g.phase !== 'move') return;
  const key = g.gid + ':' + g.seq;
  if (S.autoKey === key) return;
  const moves = E.distinctMoves(E.legalMoves(g, g.turn, g.dice));
  if (moves.length !== 1) return;
  S.autoKey = key;
  setTimeout(() => {
    const w = S.view?.game;
    if (S.mode === 'client' && w && w.gid + ':' + w.seq === key && !S.qLen) act({ type: 'move', j: moves[0].j });
  }, 650);
}

/** The die wiggles from the tap until the roll comes back, so a tap always shows. */
function dieWaiting(on) {
  const db = document.getElementById('diebtn');
  if (!db) return;
  db.classList.toggle('wait', on);
  clearTimeout(S.dieWaitT);
  if (on) S.dieWaitT = setTimeout(() => db.classList.remove('wait'), 4000);
}

function fxLayer() { return document.getElementById('lkFx'); }
const fxOn = () => !reduceMotion && !S.skip && S.board?.k;
/** An effect element centered at board point (x, y), size w x h board units. Animated with WAAPI (transform/opacity only). */
function fx(cls, x, y, w, h, style = {}, parent = fxLayer()) {
  const k = S.board.k;
  const el = document.createElement('i');
  el.className = 'fx ' + cls;
  Object.assign(el.style, { left: (px(x) - (w * k) / 2).toFixed(1) + 'px', top: (py(y) - (h * k) / 2).toFixed(1) + 'px', width: (w * k).toFixed(1) + 'px', height: (h * k).toFixed(1) + 'px' }, style);
  parent?.appendChild(el);
  return el;
}
function play(el, frames, ms, easing = 'ease-out', remove = true) {
  const a = el.animate(frames, { duration: ms, easing, fill: 'forwards' });
  if (remove) a.onfinish = () => el.remove();
  return a;
}
function floatText(x, y, text, color, size = SQ * 0.95) {
  if (!fxOn()) return;
  const el = fx('ftext', x, y, SQ * 8, size * 1.3, { color, fontSize: (size * S.board.k).toFixed(1) + 'px', lineHeight: (size * 1.3 * S.board.k).toFixed(1) + 'px' });
  el.textContent = text;
  const up = -SQ * 1.6 * S.board.k;
  play(el, [{ transform: 'translateY(0) scale(.6)', opacity: 1 }, { transform: `translateY(${up * 0.25}px) scale(1.1)`, opacity: 1, offset: 0.25 }, { transform: `translateY(${up * 0.7}px) scale(1.1)`, opacity: 1, offset: 0.7 }, { transform: `translateY(${up}px) scale(1.1)`, opacity: 0 }], 1100);
}
function sparks(x, y, colors = ['#fff', '#ffd75a', '#ffb000'], n = 14, dist = SQ * 1.4) {
  if (!fxOn()) return;
  const k = S.board.k;
  n = Math.min(n, 10);
  for (let i = 0; i < n; i++) {
    const a = (360 * i) / n + Math.random() * 20;
    const r = dist * (0.6 + Math.random() * 0.6) * k;
    const el = fx('spark', x, y, SQ * 0.9, SQ * 0.16, { background: colors[i % colors.length] });
    play(el, [{ transform: `rotate(${a}deg) translateX(0) scaleX(.4)`, opacity: 1 }, { transform: `rotate(${a}deg) translateX(${r}px) scaleX(1)`, opacity: 0 }], 460);
  }
  const fl = fx('flash', x, y, SQ * 2.2, SQ * 2.2);
  play(fl, [{ transform: 'scale(.15)', opacity: 0.95 }, { transform: 'scale(1)', opacity: 0 }], 420);
}
function ringPulse(x, y, color, r1 = SQ * 1.3, ms = 600) {
  if (!fxOn()) return;
  const el = fx('ringfx', x, y, r1 * 2, r1, { borderColor: color });
  play(el, [{ transform: 'scale(.05)', opacity: 1 }, { transform: 'scale(1)', opacity: 0 }], ms);
}
function shake() {
  const w = document.getElementById('boardwrap');
  if (!w || reduceMotion) return;
  w.classList.remove('shake'); void w.offsetWidth; w.classList.add('shake');
}

async function hop(pi, j, to, { lift = SQ * 0.55, ms = E.STEP_MS - 20, face = true } = {}) {
  const s = S.board.st[pi][j];
  const x0 = s.x, y0 = s.y;
  if (face && Math.abs(to.x - x0) > 0.5) s.flip = to.x > x0 ? 1 : -1;
  const c0 = s.sc, c1 = to.sc ?? 1;
  bringToFront(pi, j);
  if (space() && fxOn()) {
    // a puff of rocket exhaust where the knight lifts off
    const p = fx('puff', x0, y0 - SQ * 0.05, SQ * 0.9, SQ * 0.9);
    play(p, [{ transform: 'scale(.3)', opacity: 0.9 }, { transform: 'scale(1.25) translateY(10%)', opacity: 0 }], 420);
  }
  await tween(ms, (e) => {
    s.x = x0 + (to.x - x0) * e;
    s.y = y0 + (to.y - y0) * e;
    s.lift = Math.sin(Math.PI * e) * lift;
    s.sy = e < 0.15 ? 1 - e * 0.8 : e > 0.85 ? 1 - (1 - e) * 0.8 : 1.05;
    s.sc = c0 + (c1 - c0) * e;
    draw(pi, j);
  }, (t) => t);
  s.sy = 1; s.lift = 0; draw(pi, j);
}
function bringToFront(pi, j) { const el = S.board.els[pi][j]; if (el) el.style.zIndex = 99999; }

// ---------- dice ----------
function setDie(n) {
  const die = document.getElementById('die');
  if (!die) return;
  const [rx, ry] = DIE_ROT[n];
  S.dieRot = [rx, ry];
  die.style.transition = 'none';
  die.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
  S.shownDice = S.view?.game?.seq;
}
async function rollDie(n, color) {
  dieWaiting(false);
  const die = document.getElementById('die');
  if (!die) return;
  const tray = document.getElementById('tray');
  if (tray && tray._pc !== undefined && colorOf(tray._pc) !== color) tray.style.setProperty('--pc', color);
  sfx.roll();
  if (reduceMotion || S.skip) { setDie(n); return; }
  const [rx, ry] = DIE_ROT[n];
  const sx = 720 + 360 * Math.floor(Math.random() * 2), sy = 720 + 360 * Math.floor(Math.random() * 2);
  const from = `rotateX(${S.dieRot[0]}deg) rotateY(${S.dieRot[1]}deg)`;
  const to = `rotateX(${rx + sx}deg) rotateY(${ry + sy}deg)`;
  const btn = document.getElementById('diebtn');
  const hop = btn?.querySelector('.diehop');
  // Set the resting face first, so nothing snaps back for a frame when the spin ends.
  die.style.transition = 'none';
  die.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
  S.dieRot = [rx, ry];
  // Both animations only touch transform, so the compositor (GPU) runs them.
  const anim = die.animate([{ transform: from }, { transform: to }], { duration: 800, easing: 'cubic-bezier(.2,.75,.3,1)' });
  hop?.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-26px) rotate(-8deg)', offset: 0.3 }, { transform: 'translateY(0) rotate(4deg)', offset: 0.75 }, { transform: 'translateY(-5px)', offset: 0.88 }, { transform: 'translateY(0)' }], { duration: 800, easing: 'ease-out' });
  await new Promise((r) => { anim.onfinish = r; setTimeout(r, 1000); });
  sfx.land();
  const halo = btn?.querySelector('.diehalo');
  if (n === 6 && halo) halo.animate([{ transform: 'scale(.6)', opacity: 0 }, { transform: 'scale(1.15)', opacity: 1, offset: 0.4 }, { transform: 'scale(1.3)', opacity: 0 }], { duration: 700, easing: 'ease-out' });
}

// ---------- event animations ----------
async function animateEvent(ev) {
  const b = S.board;
  if (!b) return;
  const g = b.g;
  const p = g.players[ev.who];
  const color = colorOf(p.color);
  if (ev.kind === 'roll') {
    await rollDie(ev.d, color);
    S.shownDice = ev.n;
    const bp = b.G.baseCenter(p.arm);
    if (ev.three6) { floatText(bp.x, bp.y, 'Three 6s!', '#ff9a9a', SQ * 0.8); sfx.sad(); await wait(450); }
    else if (ev.noMove) { floatText(bp.x, bp.y, 'No move', '#ffffffcc', SQ * 0.75); await wait(350); }
    return;
  }
  if (ev.kind !== 'move') return;
  const { who: pi, j } = ev;
  const s = b.st[pi][j];
  if (ev.out) await animRevive(pi, j, color);
  else {
    const last = ev.portal ?? ev.to;
    const fight = ev.caps.length || ev.slain;
    const stepsEnd = fight && ev.portal == null ? last - 1 : last;
    for (let pos = ev.from + 1; pos <= stepsEnd; pos++) {
      const t = spot(pi, pos, j);
      const fin = pos === E.finishPos(g.K);
      sfx.step(pos - ev.from);
      await hop(pi, j, { ...t, sc: fin ? 1.1 : 1 }, fin ? { lift: SQ * 1.4, ms: 380 } : {});
      S.disp[pi][j] = pos;
    }
    if (ev.portal != null) await animTeleport(pi, j, fight ? ev.to - 1 : ev.to, color);
    if (ev.slain) { await animGuard(ev, color); s.arm = 12; await layoutAll(true); return; }
    if (ev.caps.length) await animDuel(ev, color);
  }
  S.disp[pi][j] = ev.to;
  if (ev.home) await animHome(pi, j, color);
  s.arm = 12;
  await layoutAll(true);
}

async function animTeleport(pi, j, pos, color) {
  const s = S.board.st[pi][j];
  const t = spot(pi, pos, j);
  sfx.portal();
  const f0 = s.flip;
  // swirl at the portal, knight spins down into it
  if (fxOn()) {
    const sw = fx('swirl', s.x, s.y, SQ * 2.2, SQ * 2.2, { '--c': color });
    play(sw, [{ transform: 'rotate(0) scale(.3)', opacity: 0 }, { transform: 'rotate(240deg) scale(1)', opacity: 1, offset: 0.45 }, { transform: 'rotate(560deg) scale(.2)', opacity: 0 }], 700, 'ease-in-out');
  }
  await tween(420, (e) => { s.sc = 1 - e * 0.9; s.lift = e * SQ * 0.3; s.flip = f0 * Math.cos(Math.PI * 5 * e); s.op = 1 - e * e; draw(pi, j); }, (x) => x * x);
  s.x = t.x; s.y = t.y; s.lift = 0; S.disp[pi][j] = pos;
  bringToFront(pi, j);
  draw(pi, j);
  await wait(120);
  // reappear with a flash at the exit
  if (fxOn()) {
    const fl = fx('flash', t.x, t.y, SQ * 2.8, SQ * 2.8);
    play(fl, [{ transform: 'scale(.2)', opacity: 1 }, { transform: 'scale(1)', opacity: 0 }], 450);
    ringPulse(t.x, t.y, color, SQ * 1.3, 550);
    sparks(t.x, t.y - SQ * 0.3, ['#fff', color, '#c9b8ff'], 10, SQ * 1.1);
  }
  await tween(380, (e) => { s.sc = e < 0.7 ? 0.1 + (e / 0.7) * 1.05 : 1.15 - ((e - 0.7) / 0.3) * 0.15; s.flip = f0 * Math.cos(Math.PI * 4 * (1 - e)); s.op = Math.min(1, e * 2); draw(pi, j); }, easeOut);
  s.sc = 1; s.flip = f0; s.op = 1; draw(pi, j);
}

async function animRevive(pi, j, color) {
  const b = S.board;
  const s = b.st[pi][j];
  const t = spot(pi, 0, j);
  // beam of light at the castle slot
  if (fxOn()) {
    const beam = fx('beam', s.x, s.y - SQ * 1.6, SQ * 1.4, SQ * 3.2);
    play(beam, [{ transform: 'scaleX(.3)', opacity: 0 }, { transform: 'scaleX(.6)', opacity: 1, offset: 0.3 }, { transform: 'scaleX(1)', opacity: 0 }], 900, 'linear');
    ringPulse(s.x, s.y, '#fff3b0', SQ * 1.2, 700);
  }
  sfx.revive();
  floatText(s.x, s.y - SQ * 1.4, say('ARISE!', 'LIFT OFF!'), space() ? '#9ff3ff' : '#fff3b0', SQ * 0.8);
  // sink, then rise up bigger with a sparkle
  await tween(180, (e) => { s.sy = 1 - e * 0.45; s.sc = 1 - e * 0.2; draw(pi, j); });
  sparks(s.x, s.y - SQ * 0.6, ['#fff3b0', '#fff', color], 12, SQ * 1.1);
  await tween(380, (e) => { s.sy = 0.55 + e * 0.45; s.sc = 0.8 + e * 0.45; s.lift = Math.sin(Math.PI * e) * SQ * 0.9; s.arm = 12 - 40 * Math.sin(Math.PI * e); draw(pi, j); }, easeOut);
  await hop(pi, j, { ...t, sc: 1 }, { lift: SQ * 1.5, ms: 420 });
  ringPulse(t.x, t.y, color, SQ * 1.1, 500);
  s.arm = 12; draw(pi, j);
}

async function animDuel(ev, color) {
  const b = S.board, g = b.g;
  const pi = ev.who, j = ev.j;
  const a = b.st[pi][j];
  const target = spot(pi, ev.to, j);
  const side = a.x <= target.x ? -1 : 1; // attacker stands on this side
  const gapX = SQ * 0.62;
  const victims = ev.caps.map((c) => ({ ...c, s: b.st[c.pi][c.j] }));
  // attacker leaps in, victims step aside to face it
  const vx = target.x - side * gapX;
  victims.forEach((v, k) => { v.x0 = v.s.x; v.y0 = v.s.y; v.tx = vx - side * k * SQ * 0.25; v.ty = target.y - k * SQ * 0.12; });
  bringToFront(pi, j);
  const Z = 1.65; // duelists grow for the fight
  let spot2 = null;
  if (fxOn()) {
    spot2 = fx('spot', target.x, target.y - SQ * 0.4, SQ * 5.2, SQ * 5.2, {}, document.getElementById('lkUnder'));
    play(spot2, [{ opacity: 0 }, { opacity: 1 }], 300 * 1, 'ease-out', false);
  }
  const ax0 = a.x, ay0 = a.y;
  const ax1 = target.x + side * gapX, ay1 = target.y;
  a.flip = -side;
  await tween(300, (e) => {
    a.x = ax0 + (ax1 - ax0) * e; a.y = ay0 + (ay1 - ay0) * e; a.lift = Math.sin(Math.PI * e) * SQ * 0.9; a.sc = 1 + (Z - 1) * e;
    for (const v of victims) { v.s.x = v.x0 + (v.tx - v.x0) * e; v.s.y = v.y0 + (v.ty - v.y0) * e; v.s.flip = side; v.s.sc = 1 + (Z - 1) * e; draw(v.pi, v.j); }
    draw(pi, j);
  });
  const mid = { x: (ax1 + vx) / 2, y: target.y - SQ * 1.5 };
  // two sword clashes
  for (let k = 0; k < 2; k++) {
    await tween(170, (e) => { a.arm = 12 - 55 * e; for (const v of victims) { v.s.arm = 12 - 55 * e; draw(v.pi, v.j); } draw(pi, j); });
    await tween(110, (e) => { a.arm = -43 + 103 * e; a.x = ax1 - side * SQ * 0.12 * e; for (const v of victims) { v.s.arm = -43 + 103 * e; draw(v.pi, v.j); } draw(pi, j); }, (t) => t * t);
    sfx.clang();
    sparks(mid.x, mid.y, ['#fff', '#ffd75a', '#9fd8ff'], 16, SQ * 1.5);
    shake();
    await tween(140, (e) => { a.x = ax1 - side * SQ * 0.12 * (1 - e); for (const v of victims) { v.s.x = v.tx - side * SQ * 0.15 * Math.sin(Math.PI * e); draw(v.pi, v.j); } draw(pi, j); });
  }
  // final strike
  await tween(150, (e) => { a.arm = 12 - 70 * e; draw(pi, j); });
  await tween(120, (e) => { a.arm = -58 + 150 * e; a.x = ax1 - side * SQ * 0.25 * e; draw(pi, j); }, (t) => t * t);
  sfx.slain();
  sparks(vx, target.y - SQ * 0.7, ['#fff', '#ff6b6b', '#ffd75a'], 20, SQ * 1.7);
  shake();
  floatText(target.x, target.y - SQ * 1.8, say('DEFEATED!', 'ZAPPED!'), color, SQ * 0.9);
  // victims flash, topple and fade, a spirit rises
  await tween(520, (e) => {
    for (const v of victims) {
      v.s.bright = e < 0.3 ? 1 + 2 * Math.sin((e / 0.3) * Math.PI) : 1 - (e - 0.3) * 0.6;
      v.s.rot = 90 * -side * Math.min(1, e * 1.4) * -1;
      v.s.x = v.tx - side * SQ * 0.35 * e;
      v.s.op = e < 0.6 ? 1 : 1 - (e - 0.6) / 0.4;
      draw(v.pi, v.j);
    }
  }, easeOut);
  for (const v of victims) spirit(v.s.x, v.s.y - SQ * 0.5, colorOf(g.players[v.pi].color));
  // victims reappear in their castles
  for (const v of victims) {
    S.disp[v.pi][v.j] = -1;
    const home = spot(v.pi, -1, v.j);
    Object.assign(v.s, { x: home.x, y: home.y, rot: 0, sc: 0.01, op: 1, bright: 2, arm: 12, flip: v.s.flip });
    draw(v.pi, v.j);
  }
  await wait(380);
  sfx.respawn();
  for (const v of victims) ringPulse(v.s.x, v.s.y, colorOf(g.players[v.pi].color), SQ * 1.2, 600);
  const back = tween(420, (e) => { for (const v of victims) { v.s.sc = e; v.s.bright = 2 - e; draw(v.pi, v.j); } }, easeBack);
  // attacker steps onto the square, raising the sword
  await tween(260, (e) => { a.x = ax1 - side * SQ * 0.25 + (target.x - ax1 + side * SQ * 0.25) * e; a.y = ay1 + (target.y - ay1) * e; a.lift = Math.sin(Math.PI * e) * SQ * 0.5; a.arm = 92 - 110 * e; a.sc = Z - (Z - 1) * e; draw(pi, j); });
  if (spot2) play(spot2, [{ opacity: 1 }, { opacity: 0 }], 200);
  await back;
  a.arm = 12; a.lift = 0; draw(pi, j);
}

/** A knight lands on a guarded square: the guards stand left and right of it and strike together. */
async function animGuard(ev, color) {
  const b = S.board, g = b.g;
  const pi = ev.who, j = ev.j;
  const a = b.st[pi][j];
  const gpi = ev.slain.by;
  const gColor = colorOf(g.players[gpi].color);
  const target = spot(pi, ev.to, j);
  const gapX = SQ * 1.05;
  const guards = ev.slain.defs.map((gj, k) => ({ pi: gpi, j: gj, s: b.st[gpi][gj], side: k % 2 ? 1 : -1, row: Math.floor(k / 2) }));
  guards.forEach((d) => { d.x0 = d.s.x; d.y0 = d.s.y; d.tx = target.x + d.side * gapX * (1 + d.row * 0.45); d.ty = target.y - d.row * SQ * 0.14; });
  const Z = 1.6;
  let glow = null;
  if (fxOn()) {
    glow = fx('spot', target.x, target.y - SQ * 0.4, SQ * 5.2, SQ * 5.2, {}, document.getElementById('lkUnder'));
    play(glow, [{ opacity: 0 }, { opacity: 1 }], 300, 'ease-out', false);
  }
  // the attacker leaps into the middle while the guards spread out to either side and face it
  bringToFront(pi, j);
  const ax0 = a.x, ay0 = a.y;
  await tween(320, (e) => {
    a.x = ax0 + (target.x - ax0) * e; a.y = ay0 + (target.y - ay0) * e; a.lift = Math.sin(Math.PI * e) * SQ * 0.9; a.sc = 1 + (Z - 1) * e;
    for (const d of guards) { d.s.x = d.x0 + (d.tx - d.x0) * e; d.s.y = d.y0 + (d.ty - d.y0) * e; d.s.flip = -d.side; d.s.sc = d.s.sc + (Z - d.s.sc) * e; draw(d.pi, d.j); }
    draw(pi, j);
  });
  floatText(target.x, target.y - SQ * 2.1, say('GUARDED!', 'FORCE FIELD!'), gColor, SQ * 0.75);
  // the attacker swings left and right, the guards block
  for (let k = 0; k < 2; k++) {
    const dir = k ? 1 : -1;
    a.flip = dir;
    await tween(160, (e) => { a.arm = 12 - 55 * e; for (const d of guards) { d.s.arm = 12 - 40 * e; draw(d.pi, d.j); } draw(pi, j); });
    await tween(110, (e) => { a.arm = -43 + 103 * e; for (const d of guards) { d.s.arm = -28 + 60 * e; draw(d.pi, d.j); } draw(pi, j); }, (t) => t * t);
    sfx.clang();
    sparks(target.x + dir * gapX * 0.5, target.y - SQ * 1.4, ['#fff', '#ffd75a', '#9fd8ff'], 12, SQ * 1.2);
    await wait(80);
  }
  a.arm = 12; draw(pi, j);
  // both guards wind up, then strike at once from left and right
  await tween(190, (e) => { for (const d of guards) { d.s.arm = 12 - 75 * e; d.s.x = d.tx + d.side * SQ * 0.12 * e; draw(d.pi, d.j); } a.sy = 1 - 0.08 * e; draw(pi, j); });
  await tween(120, (e) => { for (const d of guards) { d.s.arm = -63 + 160 * e; d.s.x = d.tx + d.side * SQ * 0.12 - d.side * SQ * 0.42 * e; draw(d.pi, d.j); } }, (t) => t * t);
  sfx.clang();
  sfx.slain();
  sparks(target.x - gapX * 0.45, target.y - SQ * 0.9, ['#fff', '#ff6b6b', gColor], 12, SQ * 1.4);
  sparks(target.x + gapX * 0.45, target.y - SQ * 0.9, ['#fff', '#ff6b6b', gColor], 12, SQ * 1.4);
  shake();
  floatText(target.x, target.y - SQ * 1.8, say('DEFEATED!', 'ZAPPED!'), gColor, SQ * 0.9);
  // the attacker flashes, spins down and fades, a spirit rises
  await tween(520, (e) => {
    a.bright = e < 0.3 ? 1 + 2 * Math.sin((e / 0.3) * Math.PI) : 1 - (e - 0.3) * 0.6;
    a.sy = 0.92 - 0.5 * e; a.rot = 20 * Math.sin(Math.PI * 4 * e) * (1 - e);
    a.op = e < 0.6 ? 1 : 1 - (e - 0.6) / 0.4;
    draw(pi, j);
  }, easeOut);
  spirit(a.x, a.y - SQ * 0.5, color);
  // the attacker reappears in its castle, the guards raise their swords and step back together
  S.disp[pi][j] = -1;
  const home = spot(pi, -1, j);
  Object.assign(a, { x: home.x, y: home.y, rot: 0, sy: 1, lift: 0, sc: 0.01, op: 1, bright: 2, arm: 12 });
  draw(pi, j);
  await wait(300);
  sfx.respawn();
  ringPulse(a.x, a.y, color, SQ * 1.2, 600);
  const back = tween(420, (e) => { a.sc = e; a.bright = 2 - e; draw(pi, j); }, easeBack);
  await tween(300, (e) => { for (const d of guards) { d.s.arm = 97 - 120 * Math.sin(Math.PI * e) - 85 * e; d.s.lift = Math.sin(Math.PI * e) * SQ * 0.5; d.s.sc = Z - (Z - 1) * e; draw(d.pi, d.j); } });
  if (glow) play(glow, [{ opacity: 1 }, { opacity: 0 }], 200);
  await back;
  for (const d of guards) { d.s.arm = 12; d.s.lift = 0; draw(d.pi, d.j); }
}

function spirit(x, y, color) {
  if (!fxOn()) return;
  const el = fx('spirit', x, y, SQ * 0.9, SQ * 1.0);
  el.innerHTML = `<svg viewBox="-3 -3 6 7"><path d="M-2.6 0 a2.6 2.6 0 0 1 5.2 0 v3.4 l-1.3 -1 l-1.3 1 l-1.3 -1 l-1.3 1 z" fill="#fff" stroke="${color}" stroke-width=".6"/><circle cx="-.9" cy=".2" r=".45" fill="#222"/><circle cx=".9" cy=".2" r=".45" fill="#222"/></svg>`;
  const up = -SQ * 2.4 * S.board.k, sw = 1.5 * S.board.k;
  play(el, [{ transform: 'translate(0,0) scale(1)', opacity: 0.9 }, { transform: `translate(${sw}px,${up * 0.33}px) scale(1.13)`, opacity: 0.7 }, { transform: `translate(${-sw}px,${up * 0.66}px) scale(1.27)`, opacity: 0.4 }, { transform: `translate(0,${up}px) scale(1.4)`, opacity: 0 }], 1100, 'linear');
}

async function animHome(pi, j, color) {
  const b = S.board;
  const s = b.st[pi][j];
  sfx.home();
  // golden rays
  if (fxOn()) {
    const rays = fx('rays', s.x, s.y - SQ * 0.5, SQ * 6, SQ * 6);
    play(rays, [{ transform: 'rotate(0) scale(.2)', opacity: 1 }, { transform: 'rotate(50deg) scale(.8)', opacity: 1, offset: 0.6 }, { transform: 'rotate(90deg) scale(1)', opacity: 0 }], 1200);
    const glow = fx('glow', s.x, s.y - SQ * 0.5, SQ * 4.4, SQ * 4.4);
    play(glow, [{ transform: 'scale(.27)', opacity: 1 }, { transform: 'scale(1)', opacity: 0 }], 1200);
    sparks(s.x, s.y - SQ * 0.6, ['#ffd75a', '#fff', color], 18, SQ * 2);
  }
  floatText(s.x, s.y - SQ * 1.6, say('HOME!', 'DOCKED!'), '#ffd75a', SQ * 1.1);
  // victory jumps with sword raised
  for (let k = 0; k < 2; k++) {
    await tween(300, (e) => { s.lift = Math.sin(Math.PI * e) * SQ * 0.8; s.arm = 12 - 40 * Math.sin(Math.PI * e); s.flip = k ? -1 : 1; draw(pi, j); });
  }
  await tween(300, (e) => { s.sc = 1.1 - e * 0.38; draw(pi, j); });
}

// ---------- modals ----------
function renderModal() {
  document.querySelector('.modal-bg')?.remove();
  const v = S.view;
  let html = '';
  if (S.modal === 'rules') {
    html = `<div class="modal panel col rules"><h3 style="margin:0">How to play Ludo Knights</h3>${RULES_HTML}
      <button class="btn primary" data-act="closeModal">Got it</button></div>`;
  } else if (S.modal === 'invite' && S.room) {
    const url = S.room.shareUrl();
    html = `<div class="modal panel col" style="text-align:center"><div class="muted" style="font-weight:700">Room code</div><div class="code-big">${esc(S.room.code)}</div>
      <div class="qr">${qrSvg(url)}</div>
      <div class="row" style="justify-content:center"><button class="btn primary" data-act="shareNative">Share</button><button class="btn" data-act="copy">Copy link</button></div>
      <button class="btn ghost" data-act="closeModal">Close</button></div>`;
  } else if (v?.game && v.phase === 'over' && v.game.winner) {
    const g = v.game;
    if (S.qLen) { setTimeout(renderModal, 300); return; }
    const w = g.players.find((p) => p.id === g.winner);
    const mine = isMe(g.winner, v);
    if (S._celebrated !== g.gid) {
      S._celebrated = g.gid;
      S._celebrateUntil = Date.now() + 3600;
      setTimeout(() => celebrate(mine ? 'You!' : (w?.name || ''), { sub: mine ? 'You conquered the keep!' : 'conquered the keep!', duration: 3000 }), 300);
      setTimeout(renderModal, 3700);
    }
    if (Date.now() < S._celebrateUntil) return;
    const isHost = S.mode === 'host' || S.mode === 'solo';
    const rows = E.standings(g).map((p, i) => `<div class="row standing">${miniKnight(p.color, 28)}<span class="grow">${i + 1}. ${esc(p.name)}${isMe(p.id, v) ? ' (you)' : ''}</span><b>${p.home}/${g.pc} home</b></div>`).join('');
    html = `<div class="modal panel col winner"><h2 style="font-size:40px;margin:0;text-align:center">${winnerNameHtml(w?.name || '')}</h2><p style="text-align:center;margin:0;font-weight:800">${mine ? 'You conquered the keep!' : 'conquered the keep!'}</p>
      <div class="col" style="gap:6px">${rows}</div>
      ${isHost ? `<button class="btn primary" data-act="again">Play again</button>${S.mode === 'host' ? '<button class="btn" data-act="toLobby">Back to lobby</button>' : ''}` : '<p class="muted" style="text-align:center;margin:0">Waiting for the host to start the next game…</p>'}
      <button class="btn ghost" data-act="leave">Leave</button></div>`;
  }
  if (!html) return;
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = html;
  document.body.appendChild(bg);
}

// ---------- events ----------
/**
 * Which of my movable knights a tap means. Pieces are small and often stand on
 * top of each other, so a tap counts for the nearest movable knight, or the
 * nearest highlighted landing square, within about one square of the finger.
 */
function pickPiece(x, y) {
  const b = S.board;
  if (!b?.k) return null;
  const reach = SQ * b.k * 1.15;
  let best = null, bestD = Infinity;
  const look = (el, j) => {
    const r = el.getBoundingClientRect();
    const d = Math.hypot(r.left + r.width / 2 - x, r.top + r.height / 2 - y);
    if (d < bestD && d <= Math.max(reach, r.width * 0.75)) { bestD = d; best = j; }
  };
  document.querySelectorAll('#lkPieces .pc.can').forEach((el) => look(el, Number(el.dataset.j)));
  document.querySelectorAll('#lkUnder .mark[data-j]').forEach((el) => look(el, Number(el.dataset.j)));
  return best;
}
function movePiece(j) {
  // Clear the highlights at once so the tap visibly took, and a second tap can't send twice.
  S.board?.els.forEach((arr) => arr.forEach((el) => el.classList.remove('can')));
  document.querySelectorAll('#lkUnder .mark').forEach((m) => m.remove());
  S.sentMove = S.view?.game ? S.view.game.gid + ':' + S.view.game.seq : null;
  try { navigator.vibrate?.(15); } catch {}
  act({ type: 'move', j });
}

document.addEventListener('click', async (e) => {
  if (e.target.closest('#boardwrap')) {
    const j = pickPiece(e.clientX, e.clientY);
    if (j != null) { movePiece(j); return; }
  }
  const t = e.target.closest('[data-act]');
  if (!t) return;
  switch (t.dataset.act) {
    case 'solo': startSolo(S.soloTotal - 1, S.soloPieces, S.soloAnim, S.soloPortals); break;
    case 'pass': startPass(); break;
    case 'passCount': setPassCount(Number(t.dataset.v)); render(); break;
    case 'passBots': S.passBots = Number(t.dataset.v); render(); break;
    case 'soloPortals': S.soloPortals = t.dataset.v === 'a' ? null : t.dataset.v === '1'; render(); break;
    case 'portalSet': act({ type: 'setting', key: 'portals', value: t.dataset.v === 'a' ? null : t.dataset.v === '1' }); break;
    case 'soloTotal': S.soloTotal = Number(t.dataset.v); render(); break;
    case 'soloPieces': S.soloPieces = Number(t.dataset.v); render(); break;
    case 'animToggle': { const on = !!S.view?.game?.fast; act({ type: 'setting', key: 'anim', value: on }); toast(on ? 'Animations on' : 'Animations off: fast moves'); break; }
    case 'animSet': act({ type: 'setting', key: 'anim', value: t.dataset.v === '1' }); break;
    case 'soloAnim': S.soloAnim = t.dataset.v === '1'; render(); break;
    case 'soloColor': S.myColor = E.validColor(Number(t.dataset.v)) >= 0 ? Number(t.dataset.v) : 0; localStorage.setItem(COLOR_KEY, S.myColor); render(); break;
    case 'pickColor': S.myColor = Number(t.dataset.v); localStorage.setItem(COLOR_KEY, S.myColor); act({ type: 'color', c: S.myColor }); break;
    case 'passColor': cyclePassColor(Number(t.dataset.v)); render(); break;
    case 'pieces': act({ type: 'setting', key: 'pieces', value: Number(t.dataset.v) }); break;
    case 'create': createRoom(); break;
    case 'join': joinRoom(document.getElementById('joinCode').value); break;
    case 'joinInvite': joinRoom(t.dataset.code); break;
    case 'leave': if ((S.mode !== 'solo' || S.pass) && S.view?.phase === 'play' && !window.confirm('Leave this game?')) return; leaveRoom(); break;
    case 'share': S.modal = 'invite'; renderModal(); break;
    case 'shareNative': { const r = await shareLink(S.room.shareUrl(), 'Play Ludo Knights with me'); if (r === 'copied') toast('Link copied'); break; }
    case 'copy': toast((await copyText(S.room.shareUrl())) ? 'Link copied' : 'Could not copy'); break;
    case 'closeModal': S.modal = null; renderModal(); break;
    case 'rules': S.modal = 'rules'; renderModal(); break;
    case 'theme': setTheme(t.dataset.v); break;
    case 'mute': setMuted(!muted); t.textContent = muted ? '🔇' : '🔊'; break;
    case 'addBot': act({ type: 'addBot' }); break;
    case 'autoplay': {
      const me = S.view?.game?.players.find((p) => p.id === S.view.you);
      if (!me) break;
      const on = !me.auto;
      me.auto = on; // show it at once; the host's copy follows
      S.wantRoll = false;
      act({ type: 'autoplay', on });
      if (S.view) updateHud(S.view);
      toast(on ? 'Auto play on: a bot plays your turns' : 'Auto play off: your turn, your moves', 2000);
      break;
    }
    case 'total': act({ type: 'total', d: Number(t.dataset.d) }); break;
    case 'bots': act({ type: 'bots', d: Number(t.dataset.d) }); break;
    case 'removeSeat': act({ type: 'removeSeat', id: t.dataset.id }); break;
    case 'start': act({ type: 'start' }); break;
    case 'again': act({ type: 'again' }); break;
    case 'toLobby': act({ type: 'lobby' }); break;
    case 'roll':
      if (t.disabled) break;
      t.classList.remove('can');
      if (S.qLen && S.mode === 'client') { S.wantRoll = true; dieWaiting(true); break; }
      if (S.mode === 'client') dieWaiting(true);
      act({ type: 'roll' });
      break;
  }
});
document.addEventListener('change', (e) => {
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'joinCode') joinRoom(e.target.value);
  if ((e.key === ' ' || e.key === 'Enter') && S.screen === 'game' && !e.target.closest('input,select,button')) {
    const db = document.getElementById('diebtn');
    if (db && !db.disabled) { e.preventDefault(); db.click(); }
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'name') { S.name = e.target.value.trim().slice(0, 16); localStorage.setItem(NAME_KEY, S.name); }
  const pi = e.target.dataset?.passName;
  if (pi != null) { S.passNames[Number(pi)] = e.target.value.slice(0, 16); localStorage.setItem(PASS_KEY, JSON.stringify(S.passNames)); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && S.qLen) S.skip = true; });
window.addEventListener('beforeunload', (e) => { if (S.mode === 'host' && !S.room?.navigating && S.hs?.phase === 'play') { e.preventDefault(); e.returnValue = ''; } });

// ---------- boot ----------
render();
const inviteCode = normalizeCode(new URLSearchParams(location.search).get('room'));
if (inviteCode && S.name) joinRoom(inviteCode);
window.__lk = S;
S.dbg = { changed, hostAction };
