import * as E from './engine.js';
import * as B from './bots.js';
import { sfx, muted, setMuted } from './sfx.js';
import { Room, getClientId, normalizeCode } from '../shared/net.js';
import { shareLink, copyText, qrSvg, keepAwake } from '../shared/share.js';
import { lobbyHtml as sharedLobby, inviteBody, inviteButton, setReady, clearReady } from '../shared/lobby.js';
import { celebrate, winnerNameHtml } from '../shared/celebrate.js';

const GAME = 'tycoon';
const NAME_KEY = 'pg_name';
const PASS_KEY = 'pg_pass_names';
const BOT_NAMES = ['Ziggy', 'Pip', 'Coco', 'Rex', 'Lulu', 'Milo', 'Nova', 'Bingo', 'Tara', 'Dash'];
const GAME_ACTS = new Set(['roll', 'payJail', 'useCard', 'buy', 'auction', 'bid', 'pass', 'build', 'sell', 'mortgage', 'unmortgage', 'trade', 'tradeReply', 'tradeCancel', 'endTurn', 'bankrupt']);
const money = (n) => '₹' + Math.round(n).toLocaleString('en-IN');

const RULES = `<div class="help">
<h4>The goal</h4>
<p>Buy property around the town, charge rent when other players land on it, and drive everyone else out of money. The last player left wins. With a time limit, the richest player wins when time runs out.</p>
<h4>On your turn you can</h4>
<ul>
  <li><b>🎲 Roll</b> the two dice and move that many squares. Pass <b>Start</b> to collect <b>₹200</b>.</li>
  <li><b>Buy</b> the property you land on if nobody owns it, or <b>🔨 Auction</b> it to let everyone bid.</li>
  <li><b>🏗️ Manage</b> your property: build houses and hotels, sell them back, or mortgage and lift mortgages.</li>
  <li><b>🤝 Trade</b> property, cash and Get Out cards with another player (up to 3 offers a turn).</li>
  <li><b>✅ End turn</b> when you are done. You have <b>30 seconds</b> to act (60 to settle a debt), then the game plays for you.</li>
  <li><b>🤖 Auto</b> lets a bot play your turns. Tap it again to take back control.</li>
</ul>
<h4>Words you will see</h4>
<dl class="gloss">
  <dt>💰 Rent</dt><dd>What you pay when you land on someone else's property. Own every street of one colour (a <b>full set</b>) and bare rent doubles. Houses and hotels raise it a lot.</dd>
  <dt>🏠 Houses and 🏨 Hotels</dt><dd>With a full set you can build up to 4 houses on each street, then swap them for a hotel. Build evenly: no street can get 2 houses ahead of another in its set. The bank only has 32 houses and 12 hotels.</dd>
  <dt>🏦 Mortgage</dt><dd>A loan from the bank. Mortgage a property (with no buildings on it) to get <b>half its price</b> in cash right away. While it is mortgaged it <b>earns no rent</b>. To <b>lift</b> the mortgage later you pay the loan back plus 10%. Use it when you are short of cash.</dd>
  <dt>🔨 Auction</dt><dd>If the player who landed on a property doesn't buy it, everyone can bid. The highest bid when the timer runs out wins.</dd>
  <dt>🚉 Stations</dt><dd>Rent is ₹25, ₹50, ₹100 or ₹200 for owning 1, 2, 3 or 4 stations.</dd>
  <dt>⚡ Utilities</dt><dd>Rent is 4 times the dice roll, or 10 times if you own both.</dd>
  <dt>🎲 Doubles</dt><dd>Both dice show the same number. You roll again. Three doubles in a row sends you to the Lockup.</dd>
  <dt>🔒 Lockup</dt><dd>The town jail. You still collect rent there. To get out, roll doubles, pay ${money(50)} or use a Get Out card. After three tries you pay ${money(50)} and move.</dd>
  <dt>🚓 Go to Lockup</dt><dd>Landing on this corner sends you straight to the Lockup without passing Start.</dd>
  <dt>🎟️ Get Out card</dt><dd>A card that frees you from the Lockup. Keep it for later or trade it.</dd>
  <dt>❓ Surprise and 💰 Town Fund</dt><dd>Card squares. The card may pay you, charge you or send you across town.</dd>
  <dt>🌴 Chill Zone</dt><dd>A free resting corner. With the <b>Chill Zone pot</b> setting on, taxes and card fees go into a pot, and whoever lands here takes it all.</dd>
  <dt>💸 Debt</dt><dd>When you owe more cash than you have, sell buildings (for half what they cost) or mortgage property to raise the rest.</dd>
  <dt>💥 Bankrupt</dt><dd>If you can't raise enough, you are out and everything you own goes to whoever you owed.</dd>
</dl>
<p class="muted" style="margin:0;font-size:14px">Tip: tap any square on the board to see its price and rent.</p>
</div>`;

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
  lastChange: 0,
  bd: null, // the board on screen: { gid, cells, pos, toks, size }
  disp: null, // what the board shows while events play
  lastEvN: 0,
  qLen: 0,
  q: Promise.resolve(),
  skip: false,
  soloTotal: 4,
  soloLimit: E.DEFAULT_LIMIT,
  soloPot: false,
  soloAnim: true,
  pass: false,
  passNames: loadPassNames(),
  passBots: 0,
  passYou: null,
  tb: null, // trade builder
  nextBotBid: 0,
};
function loadPassNames() {
  try { const a = JSON.parse(localStorage.getItem(PASS_KEY)); if (Array.isArray(a) && a.length >= 2) return a.slice(0, 8).map((x) => String(x || '').slice(0, 16)); } catch {}
  return ['', ''];
}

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
const tokenOf = (ci) => E.TOKENS[ci % E.TOKENS.length];
const disc = (ci, size = 30, cls = '') => `<span class="disc ${cls}" style="--pc:${colorOf(ci)};--ds:${size}px" aria-hidden="true">${tokenOf(ci)}</span>`;

// ---------- host-side state ----------
function freshHostState(code) {
  return { code, phase: 'lobby', seats: [{ id: S.myId, name: S.name }], settings: { total: 4, limit: E.DEFAULT_LIMIT, pot: false, anim: true }, game: null, hostId: S.myId };
}
function isOnline(id) {
  if (id === S.myId || S.mode === 'solo') return true;
  return !!S.room?.members.get(id)?.connected;
}
/** In pass and play the screen belongs to whoever has to act (bots keep the last person's view). */
function viewerId() {
  if (!S.pass || !S.hs?.game) return S.myId;
  const g = S.hs.game;
  const ai = E.actor(g);
  const who = [ai, g.turn].map((i) => g.players[i]).find((p) => p && !p.bot && !p.out);
  if (who) S.passYou = who.id;
  return S.passYou || S.hs.seats[0]?.id;
}
const isMe = (id, v) => !v.pass && id === v.you;
function makeView(cid) {
  const hs = S.hs;
  return {
    code: hs.code,
    phase: hs.phase,
    hostId: S.myId,
    you: cid,
    pass: !!S.pass,
    settings: hs.settings,
    seats: hs.seats.map((s) => ({ id: s.id, name: s.name, ready: !!s.ready, bot: !!s.bot, online: s.bot ? true : isOnline(s.id) })),
    game: hs.game ? E.publicGame(hs.game) : null,
  };
}
function changed() {
  S.lastChange = Date.now();
  S.room?.broadcast();
  S.view = makeView(viewerId());
  render();
}
function botName() {
  const used = new Set(S.hs.seats.map((s) => s.name));
  return BOT_NAMES.find((n) => !used.has(n)) || 'Bot ' + (S.hs.seats.length + 1);
}
function totalOf(hs) {
  if (!hs.settings.total) hs.settings.total = Math.max(2, hs.seats.length);
  return hs.settings.total;
}
function addBot(hs) { hs.seats.push({ id: 'bot' + Math.random().toString(36).slice(2, 8), name: botName(), bot: true }); }
function fitSeats(hs) {
  const humans = hs.seats.filter((x) => !x.bot).length;
  if (humans > totalOf(hs)) hs.settings.total = Math.min(E.MAX_PLAYERS, humans);
  while (hs.seats.length > hs.settings.total) { const i = hs.seats.map((x) => x.bot).lastIndexOf(true); if (i < 0) break; hs.seats.splice(i, 1); }
}

function hostAction(cid, a) {
  const hs = S.hs;
  if (!hs || !a || typeof a !== 'object') return;
  const isHost = cid === S.myId || (S.pass && S.mode === 'solo');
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
    case 'removeSeat':
      if (!isHost || hs.phase !== 'lobby' || a.id === S.myId) return;
      hs.seats = hs.seats.filter((s) => s.id !== a.id);
      return changed();
    case 'setting':
      if (!isHost || (hs.phase !== 'lobby' && a.key !== 'anim')) return;
      if (a.key === 'anim') { hs.settings.anim = !!a.value; if (hs.game) hs.game.settings.fast = !hs.settings.anim; return changed(); }
      if (a.key === 'limit' && E.LIMITS.includes(Number(a.value))) hs.settings.limit = Number(a.value);
      if (a.key === 'pot') hs.settings.pot = !!a.value;
      return changed();
    case 'lobbyReady':
      if (setReady(hs, cid, a.on)) return changed();
      return;
    case 'start':
    case 'again':
      if (!isHost || hs.seats.length < 2) return;
      clearReady(hs);
      hs.game = E.newGame(hs.seats, { limit: hs.settings.limit, pot: hs.settings.pot, fast: hs.settings.anim === false });
      hs.phase = 'play';
      return changed();
    case 'autoplay': {
      const p = hs.game?.players.find((x) => x.id === cid);
      if (!p || p.bot || hs.phase !== 'play') return;
      p.auto = !!a.on;
      if (!p.auto) hs.game.actAt = Math.max(hs.game.actAt, Date.now());
      return changed();
    }
    case 'lobby':
      if (!isHost) return;
      hs.phase = 'lobby';
      hs.game = null;
      return changed();
  }
  if (!GAME_ACTS.has(a.type) || !hs.game || hs.phase !== 'play') return;
  const r = E.apply(hs.game, cid, a);
  if (!r.ok) { if (cid === S.myId || S.pass) toast(r.error); return; }
  if (hs.game.phase === 'over') hs.phase = 'over';
  changed();
}

function onJoin(cid, name) {
  const hs = S.hs;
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

// ---------- host loop ----------
const REMOTE_GRACE_MS = 2500;
const botLike = (p) => p.bot || p.auto;
/** If a bot's move is refused, keep the game moving with the plainest move there is. */
function fallback(g) {
  if (g.phase === 'roll') return { type: 'roll' };
  if (g.phase === 'done') return { type: 'endTurn' };
  if (g.phase === 'buy') return { type: 'auction' };
  if (g.phase === 'debt') return { type: 'bankrupt' };
  if (g.phase === 'trade') return { type: 'tradeReply', ok: false };
  return null;
}
function runFor(pi, a) {
  const g = S.hs.game;
  const p = g.players[pi];
  let r = a ? E.apply(g, p.id, a) : { ok: false };
  if (!r.ok) { const f = fallback(g); if (f) r = E.apply(g, p.id, f); }
  if (g.phase === 'over') S.hs.phase = 'over';
  changed();
}

setInterval(() => {
  if ((S.mode !== 'host' && S.mode !== 'solo') || !S.hs?.game || S.hs.phase !== 'play') return;
  const g = S.hs.game;
  const now = Date.now();
  if (E.tick(g, now)) { if (g.phase === 'over') S.hs.phase = 'over'; return changed(); }
  const last = g.events.at(-1);
  const animEnd = Math.max(last ? last.at + last.ms : 0, g.actAt - 300, S.lastChange);
  if (now < animEnd) return;
  if (g.phase === 'auction') {
    // Bots and away players bid one at a time with a short think, so people can keep up.
    if (now < S.nextBotBid) return;
    S.nextBotBid = now + (g.settings.fast ? 300 : 650 + Math.random() * 700);
    const A = g.auction;
    const ids = g.players.map((p, i) => i).filter((i) => { const p = g.players[i]; return !p.out && !A.out.includes(i) && A.by !== i && (botLike(p) || !isOnline(p.id)); });
    for (const i of ids.sort(() => Math.random() - 0.5)) {
      const bid = B.auctionBid(g, i);
      const r = E.apply(g, g.players[i].id, bid || { type: 'pass' });
      if (r.ok) { if (g.phase === 'over') S.hs.phase = 'over'; return changed(); }
    }
    return;
  }
  const ai = E.actor(g);
  if (ai < 0) return;
  const p = g.players[ai];
  if (botLike(p) || (!isOnline(p.id) && g.phase !== 'trade')) {
    if (S.botFor !== S.lastChange) { S.botFor = S.lastChange; S.botPause = g.settings.fast ? 200 : 500 + Math.random() * 500; }
    if (now >= animEnd + S.botPause) runFor(ai, B.botMove(g, ai, { lite: !botLike(p) }));
    return;
  }
  if (g.phase === 'trade') return; // the trade clock (tick) handles a slow answer
  const remote = p.id !== S.myId && S.mode === 'host';
  const limit = (g.phase === 'debt' ? 2 * E.TURN_MS : E.TURN_MS) + (remote ? REMOTE_GRACE_MS : 0);
  if (now - g.actAt >= limit) { toast(`Time's up for ${p.name}`, 1600); runFor(ai, B.botMove(g, ai, { lite: true })); }
}, 150);

// Timer ring on the acting player's chip and the clock in the middle of the board, updated without re-rendering.
setInterval(() => {
  const left = Math.max(0, (S.deadline || 0) - Date.now());
  const frac = S.deadlineTotal ? Math.min(1, left / S.deadlineTotal) : 0;
  const q = Math.round(frac * 60) / 60;
  document.querySelectorAll('[data-timer]').forEach((el) => {
    if (el._t !== q) { el._t = q; el.style.setProperty('--t', q.toFixed(3)); }
    const low = left < 6000; if (el._low !== low) { el._low = low; el.classList.toggle('low', low); }
  });
  const ck = document.getElementById('clock');
  if (ck && S.endLocal) {
    const ms = Math.max(0, S.endLocal - Date.now());
    const t = `⏱ ${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
    if (ck._t !== t) { ck._t = t; ck.textContent = t; ck.classList.toggle('low', ms < 120000); }
  }
}, 250);

function runTimerBar() {
  const bar = document.querySelector('.timerbar i');
  if (!bar) return;
  bar._anim?.cancel();
  const left = Math.max(0, S.deadline - Date.now());
  const frac = S.deadlineTotal ? Math.min(1, left / S.deadlineTotal) : 0;
  bar._anim = bar.animate([{ transform: `scaleX(${frac})` }, { transform: 'scaleX(0)' }], { duration: Math.max(1, left), easing: 'linear', fill: 'forwards' });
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
function soloSettings() {
  Object.assign(S.hs.settings, { limit: S.soloLimit, pot: S.soloPot, anim: S.soloAnim });
}
function startSolo() {
  if (!requireName()) return;
  leaveRoom(false);
  S.mode = 'solo';
  S.pass = false;
  S.hs = freshHostState('SOLO');
  soloSettings();
  for (let i = 0; i < S.soloTotal - 1; i++) S.hs.seats.push({ id: 'bot' + i, name: botName(), bot: true });
  hostAction(S.myId, { type: 'start' });
  keepAwake(true);
}
function startPass() {
  const names = S.passNames.map((n, i) => (n || '').trim().slice(0, 16) || `Player ${i + 1}`);
  leaveRoom(false);
  S.mode = 'solo';
  S.pass = true;
  S.hs = freshHostState('SOLO');
  S.hs.seats = names.map((name, i) => ({ id: 'pp' + i, name }));
  S.passYou = 'pp0';
  soloSettings();
  for (let i = 0; i < Math.min(S.passBots, E.MAX_PLAYERS - names.length); i++) S.hs.seats.push({ id: 'bot' + i, name: botName(), bot: true });
  hostAction(S.myId, { type: 'start' });
  keepAwake(true);
}
function setPassCount(n) {
  n = Math.max(2, Math.min(E.MAX_PLAYERS, n));
  while (S.passNames.length < n) S.passNames.push('');
  S.passNames.length = n;
  S.passBots = Math.min(S.passBots, E.MAX_PLAYERS - n);
  localStorage.setItem(PASS_KEY, JSON.stringify(S.passNames));
}

const roomHandlers = {
  onAction: (cid, a) => hostAction(cid, a),
  getView: (cid) => makeView(cid),
  exportState: () => S.hs,
  onJoin, onLeave, canJoin,
  onState: (view) => { S.view = view; render(); },
  onStatus: (st) => { S.status = st; renderStatus(); },
  onReject: (reason) => { toast(reason, 4000); leaveRoom(); },
  onPromote: (state, o) => {
    S.mode = 'host';
    S.hs = state;
    S.hs.hostId = S.myId;
    if (!o?.resumed) toast('You are the host now.', 3500);
    changed();
  },
  onDemote: () => {
    S.mode = 'client';
    S.hs = null;
    toast('Another player is hosting now. You are still in the game as a player.', 4000);
  },
  onFresh: (code) => { S.mode = 'host'; S.hs = freshHostState(code); },
  onRole: () => renderStatus(),
};

async function createRoom() {
  if (!requireName() || S.busy) return;
  await Room.create({ game: GAME, name: S.name, handlers: roomHandlers });
}
async function joinRoom(code) {
  code = normalizeCode(code);
  if (!code) { toast('Enter a party code'); return; }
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
  if (goMenu && S.room?.exitToParty()) return;
  if (S.room) { try { S.room.close(); } catch {} }
  S.room = null;
  if (goMenu) {
    S.mode = null; S.pass = false; S.hs = null; S.view = null; S.modal = null; S.bd = null;
    setUrlRoom(null);
    keepAwake(false);
    render();
  }
}

/** Send an action. In pass and play, `as` says which person on this device is acting. */
function act(a, as) {
  if (S.mode === 'solo' || S.mode === 'host') hostAction(S.pass ? (as || S.view?.you) : S.myId, a);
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
  const g = S.view?.game;
  return `<header class="bar">
    ${S.mode ? `<button class="btn small ghost" data-act="leave" aria-label="Leave">✕</button>` : `<a class="btn small ghost" href="../" aria-label="All games">←</a>`}
    <span class="title">Tycoon <b>Town</b></span>
    <span class="grow"></span>
    <span id="status"></span>
    ${extra}
    ${(S.mode === 'host' || S.mode === 'solo') && S.view?.phase !== 'lobby' && g ? `<button class="btn small ghost iconbtn" data-act="animToggle" id="animbtn" aria-label="Animations on or off" title="Animations ${g.settings.fast ? 'off' : 'on'}">${g.settings.fast ? '⚡' : '✨'}</button>` : ''}
    <button class="btn small ghost iconbtn" data-act="mute" aria-label="Sound on or off" id="mutebtn">${muted ? '🔇' : '🔊'}</button>
    <button class="btn small iconbtn helpbtn" data-act="rules" aria-label="How to play">?</button>
  </header>`;
}
const shareBtn = () => inviteButton();

function render() {
  const v = S.view;
  let screen = 'menu';
  if (S.mode && v) screen = v.phase === 'lobby' ? 'lobby' : 'game';
  else if (S.mode) screen = 'connecting';
  if (screen === 'game') renderGame(v);
  else {
    S.bd = null;
    if (screen === 'menu') $app.innerHTML = header() + menuHtml();
    else if (screen === 'connecting') $app.innerHTML = header() + `<div class="screen" style="justify-content:center;text-align:center"><p class="muted">Connecting to the party…</p></div>`;
    else $app.innerHTML = header(shareBtn()) + lobbyHtml(v);
  }
  document.body.classList.toggle('ingame', screen === 'game');
  S.screen = screen;
  renderStatus();
  renderModal();
}

const onOff = (act, on, onLabel = 'On', offLabel = 'Off') => `<div class="chips"><button class="chipbtn wide ${on ? 'on' : ''}" data-act="${act}" data-v="1">${onLabel}</button><button class="chipbtn wide ${!on ? 'on' : ''}" data-act="${act}" data-v="0">${offLabel}</button></div>`;
const limitLabel = (m) => (m ? `${m} min` : 'No limit');
const limitBlock = (act, val, isHost = true) => `<div class="optblock"><div class="optlab"><b>Time limit</b><span class="muted">${val ? 'When time runs out, the richest player wins' : 'Play until one player is left'}</span></div>
  <div class="chips">${E.LIMITS.map((m) => `<button class="chipbtn wide ${m === val ? 'on' : ''}" ${isHost ? `data-act="${act}" data-v="${m}"` : 'disabled'}>${limitLabel(m)}</button>`).join('')}</div></div>`;
const potBlock = (act, on) => `<div class="optblock"><div class="optlab"><b>Chill Zone pot</b><span class="muted">${on ? 'Taxes and card fees pile up for whoever lands on Chill Zone' : 'Taxes and fees go to the bank'}</span></div>${onOff(act, on)}</div>`;
const animBlock = (act, on) => `<div class="optblock"><div class="optlab"><b>Animations</b><span class="muted">Off makes every move almost instant</span></div>${onOff(act, on, '✨ On', '⚡ Off')}</div>`;

function passPanel() {
  const n = S.passNames.length;
  return `<div class="panel col" data-mode="pass">
    <h3 style="margin:0">Pass and play</h3>
    <p class="muted" style="margin:0">Everyone shares this phone or tablet. Pass it to whoever has to act.</p>
    <div class="optblock"><div class="optlab"><b>Players</b><span class="muted">People on this device</span></div>
      <div class="chips">${[2, 3, 4, 5, 6, 7, 8].map((k) => `<button class="chipbtn ${k === n ? 'on' : ''}" data-act="passCount" data-v="${k}">${k}</button>`).join('')}</div></div>
    <div class="passnames">${S.passNames.map((nm, i) => `<label class="pname">${disc(i, 30)}<input class="field" data-pass-name="${i}" maxlength="16" placeholder="Player ${i + 1}" value="${esc(nm)}" autocomplete="off" aria-label="Player ${i + 1} name"></label>`).join('')}</div>
    ${n < E.MAX_PLAYERS ? `<div class="optblock"><div class="optlab"><b>Bots</b><span class="muted">Optional extra tycoons</span></div>
      <div class="chips">${Array.from({ length: E.MAX_PLAYERS - n + 1 }, (_, k) => `<button class="chipbtn ${k === S.passBots ? 'on' : ''}" data-act="passBots" data-v="${k}">${k}</button>`).join('')}</div></div>` : ''}
    ${limitBlock('soloLimit', S.soloLimit)}
    ${potBlock('soloPot', S.soloPot)}
    ${animBlock('soloAnim', S.soloAnim)}
    <button class="btn primary" data-act="pass">Start pass and play</button>
  </div>`;
}

function menuHtml() {
  const code = normalizeCode(new URLSearchParams(location.search).get('room'));
  const sky = ['🏙️', '🏠', '🏨', '🏦', '🏢'].map((e, i) => `<span class="hb" style="--i:${i}">${e}</span>`).join('');
  return `<div class="screen menu">
    <div class="hero"><div class="hsky">${sky}</div><h1>Tycoon <b>Town</b></h1><p class="muted" style="margin:6px 0 0">Buy streets, build houses and hotels, trade with friends and bankrupt the table. The classic property-trading board game for 2 to 8 players.</p></div>
    <div class="panel col" data-mode="online solo">
      <label class="muted" for="name" style="font-weight:700">Your name</label>
      <input class="field" id="name" maxlength="16" placeholder="e.g. Sunny" value="${esc(S.name)}" autocomplete="nickname">
    </div>
    ${code ? `<div class="panel col"><h3 style="margin:0">You're invited to party <span style="letter-spacing:.12em">${esc(code)}</span></h3>
      <button class="btn primary" data-act="joinInvite" data-code="${esc(code)}" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Joining…' : 'Join game'}</button>
      ${S.joinError ? `<p class="muted" style="margin:0">${esc(S.joinError)}</p>` : ''}</div>` : ''}
    <div class="menu-grid">
      <div class="panel col" data-mode="online">
        <h3 style="margin:0">Play with friends</h3>
        <p class="muted" style="margin:0">Start a party, let your friends in, then pick this game. Up to 8 players, and bots can fill empty seats.</p>
        <button class="btn primary" data-act="create" ${S.busy ? 'disabled' : ''}>Start a party</button>
        <div class="row"><input class="field" id="joinCode" placeholder="PARTY CODE" maxlength="8" autocapitalize="characters" style="text-transform:uppercase;letter-spacing:.15em;font-weight:800"><button class="btn" data-act="join" ${S.busy ? 'disabled' : ''}>Join</button></div>
      </div>
      <div class="panel col" data-mode="solo">
        <h3 style="margin:0">Play solo</h3>
        <p class="muted" style="margin:0">Take on bots on this device.</p>
        <div class="optblock"><div class="optlab"><b>Players</b><span class="muted">You + ${S.soloTotal - 1} bot${S.soloTotal > 2 ? 's' : ''}</span></div>
          <div class="chips">${[2, 3, 4, 5, 6, 7, 8].map((k) => `<button class="chipbtn ${k === S.soloTotal ? 'on' : ''}" data-act="soloTotal" data-v="${k}">${k}</button>`).join('')}</div></div>
        ${limitBlock('soloLimit', S.soloLimit)}
        ${potBlock('soloPot', S.soloPot)}
        ${animBlock('soloAnim', S.soloAnim)}
        <button class="btn violet" data-act="solo">Play vs bots</button>
      </div>
      ${passPanel()}
    </div>
    <details class="panel rules"><summary>How to play</summary>${RULES}</details>
  </div>`;
}

function lobbyHtml(v) {
  const isHost = S.mode === 'host';
  const n = v.seats.length;
  const total = Math.max(n, v.settings.total || n);
  const open = total - n;
  const limit = v.settings.limit ?? E.DEFAULT_LIMIT;
  return sharedLobby({
    v, isHost,
    summary: 'Buy streets, build houses and hotels, and charge rent when others land on your property. Last player left wins, or the richest when time runs out.',
    facts: [['Time limit', limitLabel(limit)], ['Chill Zone pot', v.settings.pot ? 'On' : 'Off']],
    settings: limitBlock('limitSet', limit, true) + potBlock('potSet', !!v.settings.pot) + animBlock('animSet', v.settings.anim !== false),
    players: { total, min: 2, max: E.MAX_PLAYERS, avatar: (s, i) => disc(i, 32) },
    start: {
      ok: n >= 2,
      label: n < 2 ? 'Waiting for players… (or add a bot)' : `Start game with ${n} players`,
      note: open && n >= 2 ? `${open} open seat${open > 1 ? 's' : ''} will be left out if you start now.` : '',
    },
  });
}

// ---------- board ----------
/** Grid row and column (1 to 11) of space i: Start bottom right, then clockwise. */
function cellRC(i) {
  if (i === 0) return [11, 11];
  if (i < 10) return [11, 11 - i];
  if (i === 10) return [11, 1];
  if (i < 20) return [11 - (i - 10), 1];
  if (i === 20) return [1, 1];
  if (i < 30) return [1, 1 + (i - 20)];
  if (i === 30) return [1, 11];
  return [1 + (i - 30), 11];
}
const sideOf = (i) => (i % 10 === 0 ? 'c' : i < 10 ? 'b' : i < 20 ? 'l' : i < 30 ? 't' : 'r');
const CORNER_SUB = { start: `Collect ${money(E.GO_PAY)}`, jail: 'Just visiting', park: 'Take a break', gotojail: 'Go straight in' };
function cellHtml(i) {
  const s = E.SPACES[i];
  const [r, c] = cellRC(i);
  const side = sideOf(i);
  const gc = s.group ? E.GROUPS[s.group].color : '';
  const sub = s.price ? money(s.price) : s.type === 'tax' ? money(s.amount) : side === 'c' ? CORNER_SUB[s.type] || '' : '';
  return `<button class="cell s-${side} t-${s.type}" data-act="deed" data-sp="${i}" style="grid-area:${r}/${c};${gc ? `--gc:${gc}` : ''}" aria-label="${esc(s.name)}">
    ${s.type === 'street' ? '<i class="band"><i class="hs"></i></i>' : ''}
    <span class="ic">${s.icon}</span><span class="nm">${esc(s.name)}</span>${sub ? `<span class="pr">${sub}</span>` : ''}
    ${s.price ? '<i class="own"></i>' : ''}${s.type === 'jail' ? '<i class="cellbars"></i>' : ''}
  </button>`;
}
const DIE_ROT = { 1: [0, 0], 2: [0, -90], 3: [-90, 0], 4: [90, 0], 5: [0, 90], 6: [0, 180] };
const PIPS = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
const dieFace = (n, cls) => `<div class="face ${cls}">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => `<i class="${PIPS[n].includes(k) ? 'on' : ''}"></i>`).join('')}</div>`;
const dieHtml = (id) => `<div class="die3d" id="${id}">${dieFace(1, 'f1')}${dieFace(2, 'f2')}${dieFace(6, 'f6')}${dieFace(5, 'f5')}${dieFace(3, 'f3')}${dieFace(4, 'f4')}</div>`;

function renderGame(v) {
  const g = v.game;
  if (!g) return;
  if (!S.bd || S.bd.gid !== g.gid || !document.getElementById('board')) {
    $app.innerHTML = header(S.mode === 'solo' ? '' : shareBtn()) + `<div class="screen game">
      <div class="stage">
        <div class="boardbox" id="boardbox"><div class="board" id="board">
          ${E.SPACES.map((_, i) => cellHtml(i)).join('')}
          <div class="center" id="center">
            <div class="logo">Tycoon<b>Town</b></div>
            <div class="dice" id="dice"><div class="dscene">${dieHtml('d0')}</div><div class="dscene">${dieHtml('d1')}</div></div>
            <div class="cinfo"><span id="clock" class="clock"></span><span id="potv" class="potv" hidden></span><span id="bankv" class="bankv"></span></div>
            <div class="clog" id="clog" aria-live="polite"></div>
          </div>
          <div class="toklayer" id="toks"></div>
          <div class="fxlayer" id="fx"></div>
          <div class="cardpop" id="cardpop" hidden></div>
        </div></div>
        <div class="side">
          <div class="players" id="hudPlayers"></div>
          <div class="tray" id="tray">
            <div class="trayhead"><div class="banner" id="banner" aria-live="polite"></div><span class="autoslot" id="autoslot"></span></div>
            <div class="timerbar"><i></i></div>
            <div class="acts" id="acts"></div>
            <div class="feed" id="feed" aria-label="What just happened"></div>
          </div>
        </div>
      </div>
    </div>`;
    buildBoard(g);
    S.lastEvN = g.events.at(-1)?.n ?? 0;
    S.q = Promise.resolve(); S.qLen = 0;
    S.dieRot = [[0, 0], [0, 0]];
    setDice(g.dice);
  } else {
    const fresh = g.events.filter((e) => e.n > S.lastEvN);
    if (fresh.length) {
      const gap = fresh[0].n !== S.lastEvN + 1;
      S.lastEvN = fresh.at(-1).n;
      if (gap || document.hidden || S.qLen > 3) { S.skip = true; stopAnims(); enqueue(async () => {}); }
      else for (const ev of fresh) enqueue(() => animateEvent(ev));
    }
  }
  S.bd.g = g;
  if (!S.qLen) settle();
  updateHud(v);
}

function freshDisp(g) {
  return { pos: g.players.map((p) => p.pos), jail: g.players.map((p) => p.jail), cash: g.players.map((p) => p.cash), out: g.players.map((p) => p.out), own: g.own.map((o) => (o ? { ...o } : null)), pot: g.pot };
}
function buildBoard(g) {
  const layer = document.getElementById('toks');
  layer.innerHTML = g.players.map((p, pi) => `<div class="tok" data-pi="${pi}" style="--pc:${colorOf(p.color)}"><div class="tin"><span>${tokenOf(p.color)}</span></div></div>`).join('');
  const toks = [...layer.children].map((el) => ({ el, inner: el.firstElementChild, x: 0, y: 0, sc: 1 }));
  S.bd = { gid: g.gid, g, toks, cells: [...document.querySelectorAll('#board .cell')], pos: [], size: 20 };
  S.disp = freshDisp(g);
  S.feed = []; S.animAt = 0;
  measure();
  layoutTokens(false);
  updateCells();
  watchResize();
}
let _ro = null;
function watchResize() {
  if (!window.ResizeObserver) return;
  if (!_ro) _ro = new ResizeObserver(() => { if (S.bd && document.getElementById('board')) { measure(); layoutTokens(false); } });
  _ro.disconnect();
  _ro.observe(document.getElementById('board'));
}
/** Cell centres in board pixels; tokens and effects are placed from these. */
function measure() {
  const b = S.bd, board = document.getElementById('board');
  if (!b || !board) return;
  const br = board.getBoundingClientRect();
  b.w = br.width;
  b.pos = b.cells.map((c) => { const r = c.getBoundingClientRect(); return { x: r.left - br.left + r.width / 2, y: r.top - br.top + r.height / 2, w: r.width, h: r.height }; });
  const unit = br.width / 12.2;
  b.size = Math.max(14, unit * 0.78);
  board.style.setProperty('--tk', b.size.toFixed(1) + 'px');
  board.style.setProperty('--u', unit.toFixed(2) + 'px');
  board.classList.toggle('roomy', unit >= 44);
}
/** Where a token stands on space i (k of n sharing it), shifted a little towards the middle of the board. */
function spot(i, k = 0, n = 1, jailed = false) {
  const c = S.bd.pos[i];
  if (!c) return { x: 0, y: 0, sc: 1 };
  const sc = n <= 1 ? 1 : n <= 2 ? 0.82 : n <= 4 ? 0.7 : 0.58;
  let x = c.x, y = c.y, w = c.w * 0.7, h = c.h * 0.7;
  if (i === E.JAIL) {
    // Jailed tokens sit inside the bars (top right); visitors stand on the outer edge.
    if (jailed) { x += c.w * 0.14; y -= c.h * 0.14; w = c.w * 0.5; h = c.h * 0.5; } else { x -= c.w * 0.3; y += c.h * 0.08; w = c.w * 0.2; h = c.h * 0.75; }
  }
  if (n > 1) {
    const cols = w >= h ? Math.min(n, n <= 4 ? 2 : 3) : n <= 2 ? 1 : 2;
    const rows = Math.ceil(n / cols);
    const col = k % cols, row = Math.floor(k / cols);
    x += (col - (cols - 1) / 2) * Math.min(w / cols, S.bd.size * sc);
    y += (row - (rows - 1) / 2) * Math.min(h / rows, S.bd.size * sc);
  }
  return { x, y, sc };
}
function targets() {
  const d = S.disp, groups = {};
  d.pos.forEach((sq, pi) => { if (d.out[pi]) return; const key = sq === E.JAIL ? `${sq}:${d.jail[pi] ? 1 : 0}` : String(sq); (groups[key] ||= []).push(pi); });
  const out = [];
  for (const list of Object.values(groups)) list.forEach((pi, k) => { out[pi] = spot(d.pos[pi], k, list.length, d.pos[pi] === E.JAIL && !!d.jail[pi]); });
  return out;
}
const tf = (x, y, sc = 1, lift = 0, rot = 0) => `translate3d(${(x - S.bd.size / 2).toFixed(1)}px, ${(y - S.bd.size / 2 - lift).toFixed(1)}px, 0) rotate(${rot.toFixed(1)}deg) scale(${sc.toFixed(3)})`;
function placeTok(pi, x, y, sc = 1) {
  const t = S.bd.toks[pi];
  Object.assign(t, { x, y, sc });
  t.el.style.transform = tf(x, y, sc);
}
function layoutTokens(animate = true) {
  const b = S.bd;
  if (!b) return Promise.resolve();
  const T = targets();
  const runs = [];
  b.toks.forEach((t, pi) => {
    const out = S.disp.out[pi];
    t.el.classList.toggle('gone', !!out);
    if (out || !T[pi]) return;
    const to = T[pi];
    t.el.style.zIndex = Math.round(to.y) + 10;
    if (!animate || reduceMotion || S.skip || Math.abs(t.x - to.x) + Math.abs(t.y - to.y) + Math.abs(t.sc - to.sc) < 0.5) { placeTok(pi, to.x, to.y, to.sc); return; }
    const from = tf(t.x, t.y, t.sc);
    placeTok(pi, to.x, to.y, to.sc);
    runs.push(gpu(t.el, [{ transform: from }, { transform: t.el.style.transform }], 240, 'ease-out'));
  });
  return Promise.all(runs);
}

/** Owner marks, houses and mortgages on the cells, from what the board is showing now. */
function updateCells() {
  const b = S.bd, d = S.disp;
  if (!b) return;
  const g = b.g;
  b.cells.forEach((c, i) => {
    const o = d.own[i];
    if (!o) return;
    const key = `${o.o}:${o.h}:${o.m}`;
    if (c._k === key) return;
    c._k = key;
    c.classList.toggle('owned', o.o >= 0);
    c.classList.toggle('mort', !!o.m);
    c.style.setProperty('--oc', o.o >= 0 ? colorOf(g.players[o.o].color) : 'transparent');
    const hs = c.querySelector('.hs');
    if (hs) hs.innerHTML = o.h === 5 ? '<i class="hotel"></i>' : '<i class="house"></i>'.repeat(o.h);
  });
  const potv = document.getElementById('potv');
  if (potv) { potv.hidden = !g.settings.pot; potv.textContent = `🌴 Pot ${money(d.pot)}`; }
  const bankv = document.getElementById('bankv');
  if (bankv) {
    let houses = 0, hotels = 0;
    for (const o of d.own) if (o) { if (o.h === 5) hotels++; else houses += o.h; }
    bankv.textContent = `🏠 ${E.HOUSES - houses} · 🏨 ${E.HOTELS - hotels}`;
    bankv.title = 'Houses and hotels left in the bank';
  }
}

/** After animations: show exactly the latest state. */
function settle() {
  const g = S.view?.game;
  if (!g || !S.bd || S.bd.gid !== g.gid) return;
  S.bd.g = g;
  S.disp = freshDisp(g);
  updateCells();
  layoutTokens(true);
  if (S.shownDice !== g.seq) setDice(g.dice);
  S.endLocal = g.endsAt ? Date.now() + g.timeLeft : 0;
  const ck = document.getElementById('clock');
  if (ck) ck.hidden = !g.endsAt;
}

// ---------- HUD ----------
/** The banner is a flex row, so its text sits in one span: otherwise "<b>Pip</b> moves" loses its space. */
function setBanner(html) {
  const bn = document.getElementById('banner');
  if (!bn || bn._h === html) return;
  bn._h = html;
  bn.innerHTML = html ? `<span>${html}</span>` : '';
}
function renderFeed() {
  const el = document.getElementById('feed');
  if (!el) return;
  const h = (S.feed || []).slice(-6).map((t) => `<p>${t}</p>`).join('');
  if (el._h !== h) { el._h = h; el.innerHTML = h; }
}
const nameOf = (g, pi, v) => (pi === E.BANK ? 'the bank' : pi === E.POT ? 'the pot' : isMe(g.players[pi].id, v) ? 'You' : esc(g.players[pi].name));
function myIndex(v) { return v.game.players.findIndex((p) => p.id === v.you); }

function bannerText(v) {
  const g = v.game;
  if (g.phase === 'over' && !S.qLen) { const w = g.players.find((p) => p.id === g.winner); return w ? `<b>${esc(isMe(w.id, v) ? 'You' : w.name)}</b> ${g.overReason === 'time' ? 'end richest!' : 'own the town!'}` : ''; }
  if (S.qLen && S.animText) return S.animText;
  const cur = g.players[g.turn];
  const me = myIndex(v);
  const you = (pi) => me === pi && !g.players[pi].auto;
  switch (g.phase) {
    case 'roll':
      if (you(g.turn)) return cur.jail ? `<b>${v.pass ? esc(cur.name) + ', you are' : 'You are'} in the Lockup.</b> Roll doubles, pay ${money(E.JAIL_FINE)} or use a card` : `<b>${v.pass ? esc(cur.name) + "'s turn!" : 'Your turn!'}</b> Roll the dice`;
      return `<b>${esc(cur.name)}</b> is rolling…`;
    case 'buy': {
      const s = E.SPACES[g.offer];
      if (you(g.turn)) return `<b>${esc(s.name)}</b> is for sale: ${money(s.price)}`;
      return `<b>${esc(cur.name)}</b> is thinking about ${esc(s.name)}…`;
    }
    case 'done':
      if (you(g.turn)) return `<b>${v.pass ? esc(cur.name) + ', manage' : 'Manage'}, trade or end your turn</b>`;
      return `<b>${esc(cur.name)}</b> is finishing their turn…`;
    case 'debt': {
      const d = g.debts[0];
      if (!d) return '';
      const p = g.players[d.pi];
      const short = d.amt - p.cash;
      if (you(d.pi)) return `<b>${v.pass ? esc(p.name) + ' owes' : 'You owe'} ${money(d.amt)}</b> to ${nameOf(g, d.to, v)}. Raise ${money(short)} more`;
      return `<b>${esc(p.name)}</b> is raising ${money(d.amt)}…`;
    }
    case 'auction': {
      const A = g.auction;
      return `<b>Auction:</b> ${esc(E.SPACES[A.sp].name)} · ${A.by >= 0 ? `${money(A.bid)} by <b>${nameOf(g, A.by, v)}</b>` : 'no bids yet'}`;
    }
    case 'trade': {
      const t = g.trade;
      if (you(t.to) || (v.pass && !g.players[t.to].bot)) return `<b>${esc(g.players[t.from].name)}</b> offers ${v.pass ? `<b>${esc(g.players[t.to].name)}</b>` : 'you'} a trade`;
      if (me === t.from) return `Waiting for <b>${esc(g.players[t.to].name)}</b> to answer…`;
      return `<b>${esc(g.players[t.from].name)}</b> offered <b>${esc(g.players[t.to].name)}</b> a trade`;
    }
  }
  return '';
}

function deadlineFor(g) {
  if (g.phase === 'auction') return [g.auctionLeft, E.AUCTION_MS];
  if (g.phase === 'trade') return [g.tradeLeft, E.TRADE_MS];
  if (g.phase === 'over') return [0, 1];
  const total = g.phase === 'debt' ? 2 * E.TURN_MS : E.TURN_MS;
  return [Math.min(total, (g.actLeft ?? E.TURN_MS) + (total - E.TURN_MS)), total];
}

function updateHud(v) {
  const g = v.game;
  const busy = S.qLen > 0;
  const me = myIndex(v);
  const ai = E.actor(g);
  const tk = `${g.gid}:${g.seq}:${g.phase}:${g.turn}:${g.auction?.n || 0}:${busy}`;
  if (S.turnKey !== tk) {
    S.turnKey = tk;
    const [left, total] = deadlineFor(g);
    S.deadline = Date.now() + Math.max(0, left ?? total);
    S.deadlineTotal = total;
    runTimerBar();
    const mine = me >= 0 && !busy && ((ai === me && !g.players[me].auto) || (g.phase === 'auction' && !g.auction.out.includes(me) && !g.players[me].out));
    const nudge = `${g.seq}:${g.phase}:${ai}`;
    if (mine && S.prevNudge !== nudge && g.phase !== 'auction') { S.prevNudge = nudge; sfx.turn(); try { navigator.vibrate?.(40); } catch {} }
  }
  // players
  const hp = document.getElementById('hudPlayers');
  const seatsOnline = Object.fromEntries(v.seats.map((s) => [s.id, s.online]));
  const d = S.disp || freshDisp(g);
  const showTurn = busy ? -1 : g.turn;
  const chips = g.players.map((p, i) => {
    const isT = i === showTurn && g.phase !== 'over';
    const acting = !busy && (ai === i || (g.phase === 'auction' && g.auction.by === i));
    const props = d.own.filter((o) => o && o.o === i).length;
    const badges = (d.jail[i] && !d.out[i] ? '<i title="In the Lockup">🔒</i>' : '') + (p.cards.length ? `<i title="Get Out cards">🎟️${p.cards.length > 1 ? p.cards.length : ''}</i>` : '');
    const tag = d.out[i] ? '<span class="tag off">OUT</span>' : p.bot ? '<span class="tag">BOT</span>' : p.auto ? '<span class="tag auto">AUTO</span>' : seatsOnline[p.id] === false ? '<span class="tag off">AWAY</span>' : '';
    return `<button class="pchip ${isT ? 'turn' : ''} ${d.out[i] ? 'out' : ''} ${seatsOnline[p.id] === false ? 'away' : ''}" data-act="pinfo" data-pi="${i}" data-pchip="${i}" style="--pc:${colorOf(p.color)}">
      <span class="pk" ${acting ? 'data-timer' : ''}>${disc(p.color, 30)}</span>
      <span class="pt"><span class="pn">${esc(isMe(p.id, v) ? 'You' : p.name)}</span><span class="pm"><b>${d.out[i] ? 'Bankrupt' : money(d.cash[i])}</b>${!d.out[i] ? `<small>🏘️${props}</small>` : ''}${badges ? `<span class="bdg">${badges}</span>` : ''}</span></span>
      ${tag}
    </button>`;
  }).join('');
  if (hp._h !== chips) { hp._h = chips; hp.innerHTML = chips; hp.style.setProperty('--cols', Math.min(4, g.players.length)); hp.closest('.stage')?.style.setProperty('--prow', g.players.length > 4 ? 2 : 1); }
  const tray = document.getElementById('tray');
  const shownColor = colorOf(g.players[busy && S.animWho != null ? S.animWho : ai >= 0 ? ai : g.turn].color);
  if (tray._pc !== shownColor) { tray._pc = shownColor; tray.style.setProperty('--pc', shownColor); }
  setBanner(bannerText(v));
  renderFeed();
  const ab = document.getElementById('animbtn');
  if (ab) { ab.textContent = g.settings.fast ? '⚡' : '✨'; ab.title = 'Animations ' + (g.settings.fast ? 'off' : 'on'); }
  renderActs(v);
  const lg = document.getElementById('clog');
  const lines = g.log.slice(-3).map((l) => `<p>${esc(l)}</p>`).join('');
  if (lg && lg._h !== lines && !busy) { lg._h = lines; lg.innerHTML = lines; }
  if (S.modal) renderModal();
}

// ---------- action tray ----------
const btn = (act, label, cls = '', extra = '') => `<button class="abtn ${cls}" data-act="${act}" ${extra}>${label}</button>`;
function renderActs(v) {
  const el = document.getElementById('acts');
  if (!el) return;
  const g = v.game;
  const me = myIndex(v);
  const busy = S.qLen > 0;
  let h = '';
  const p = me >= 0 ? g.players[me] : null;
  const live = p && !p.out && g.phase !== 'over';
  const myTurn = live && g.turn === me && !p.auto;
  const canManage = myTurn && ['roll', 'buy', 'done'].includes(g.phase);
  const canTrade = myTurn && (g.phase === 'roll' || g.phase === 'done') && g.tradesThisTurn < E.TRADES_PER_TURN && E.alive(g).length > 1;
  const side = `${canManage ? btn('manage', '🏗️ Manage', 'sub') : ''}${canTrade ? btn('tradeOpen', '🤝 Trade', 'sub') : ''}`;
  if (g.phase === 'over') {
    h = busy ? '' : btn('showResult', '🏆 Results', 'main gold');
  } else if (g.phase === 'auction') {
    h = auctionActs(v);
  } else if (g.phase === 'trade') {
    h = tradeActs(v);
  } else if (busy) {
    h = '<div class="waitdots"><i></i><i></i><i></i></div>';
  } else if (g.phase === 'debt' && live && g.debts[0]?.pi === me && !p.auto) {
    const dbt = g.debts[0];
    const canRaise = E.raisable(g, me) + p.cash >= dbt.amt;
    h = `${btn('manage', `🏗️ Raise ${money(dbt.amt - p.cash)}`, 'main')}${btn('bankrupt', canRaise ? '🏳️ Give up' : '🏳️ Declare bankruptcy', 'sub danger')}`;
  } else if (myTurn && g.phase === 'roll') {
    const jail = p.jail > 0;
    h = `${btn('roll', jail ? '🎲 Roll for doubles' : '🎲 Roll', jail ? 'main roll wide' : 'main roll')}${jail ? btn('payJail', `Pay ${money(E.JAIL_FINE)}`, 'sub', p.cash < E.JAIL_FINE ? 'disabled' : '') + (p.cards.length ? btn('useCard', '🎟️ Use card', 'sub') : '') : ''}${side}`;
  } else if (myTurn && g.phase === 'buy') {
    const s = E.SPACES[g.offer];
    h = `<div class="offer" style="--gc:${E.GROUPS[s.group].color}" data-act="deed" data-sp="${g.offer}"><i class="oband"></i><span class="oic">${s.icon}</span><span class="onm"><b>${esc(s.name)}</b><small>${esc(E.GROUPS[s.group].name)} · rent from ${money(s.type === 'street' ? s.rent[0] : s.type === 'station' ? 25 : 4)}${s.type === 'utility' ? '× dice' : ''}</small></span></div>
      ${btn('buy', `Buy ${money(s.price)}`, 'main buy', p.cash < s.price ? 'disabled' : '')}${btn('auctionIt', '🔨 Auction', 'sub')}${canManage ? btn('manage', '🏗️', 'sub icon', 'aria-label="Manage property"') : ''}`;
  } else if (myTurn && g.phase === 'done') {
    h = `${btn('endTurn', '✅ End turn', 'main')}${side}`;
  } else {
    h = me >= 0 && !p?.out ? `<button class="autobtn ${p?.auto ? 'on' : ''}" data-act="autoplay" aria-pressed="${!!p?.auto}">🤖 Auto <b>${p?.auto ? 'On' : 'Off'}</b></button>` : '<span class="muted watch">Watching</span>';
  }
  // The small Auto switch sits beside the message, never in the button row, so it can't wrap onto a line of its own.
  const slot = document.getElementById('autoslot');
  const mini = live && g.phase !== 'auction' && g.phase !== 'trade' && !busy && (myTurn || (g.phase === 'debt' && g.debts[0]?.pi === me))
    ? `<button class="autobtn mini ${p.auto ? 'on' : ''}" data-act="autoplay" aria-pressed="${!!p.auto}" aria-label="Auto play: let a bot play your turns" title="Auto play">🤖 Auto</button>` : '';
  if (slot && slot._h !== mini) { slot._h = mini; slot.innerHTML = mini; }
  if (el._h === h) return;
  el._h = h;
  el.innerHTML = h;
  if (!reduceMotion && h) for (const b of el.querySelectorAll('.abtn.main')) b.animate([{ transform: 'translateY(8px) scale(.94)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: 'cubic-bezier(.2,1.4,.4,1)' });
}

function auctionActs(v) {
  const g = v.game, A = g.auction;
  const s = E.SPACES[A.sp];
  const rows = [];
  const who = v.pass ? g.players.map((p, i) => i).filter((i) => !g.players[i].bot && !g.players[i].out) : [myIndex(v)].filter((i) => i >= 0 && !g.players[i].out);
  for (const i of who) {
    const p = g.players[i];
    if (p.auto) continue;
    const out = A.out.includes(i), lead = A.by === i;
    const steps = [10, 50, 100].map((d) => { const amt = A.bid + d; return `<button class="bidbtn" data-act="bid" data-amt="${amt}" data-as="${esc(p.id)}" ${out || lead || amt > p.cash ? 'disabled' : ''}>+${d}</button>`; }).join('');
    rows.push(`<div class="bidrow" style="--pc:${colorOf(p.color)}">${v.pass ? `<span class="bwho">${disc(p.color, 22)}<b>${esc(p.name)}</b></span>` : ''}
      ${out ? '<span class="muted">Passed</span>' : lead ? '<span class="lead">You lead!</span>' : steps}
      ${!out && !lead ? `<button class="bidbtn pass" data-act="passBid" data-as="${esc(p.id)}">Pass</button>` : ''}</div>`);
  }
  return `<div class="auct" style="--gc:${s.group ? E.GROUPS[s.group].color : '#666'}" data-act="deed" data-sp="${A.sp}"><span class="oic">${s.icon}</span><span class="onm"><b>${esc(s.name)}</b><small>Price ${money(s.price)}</small></span><span class="abid"><small>${A.by >= 0 ? esc(g.players[A.by].name) : 'Top bid'}</small><b>${money(A.bid)}</b></span></div>${rows.join('') || '<span class="muted watch">Bidding is open…</span>'}`;
}

function sideList(g, s, pi) {
  const items = s.props.map((i) => { const sp = E.SPACES[i]; return `<span class="tchip" style="--gc:${sp.group ? E.GROUPS[sp.group].color : '#888'}">${sp.icon} ${esc(sp.name)}${g.own[i].m ? ' <small>(mortgaged)</small>' : ''}</span>`; });
  if (s.cash) items.push(`<span class="tchip cash">${money(s.cash)}</span>`);
  if (s.cards) items.push(`<span class="tchip card">🎟️ ${s.cards} Get Out card${s.cards > 1 ? 's' : ''}</span>`);
  return items.join('') || '<span class="muted">Nothing</span>';
}
function tradeActs(v) {
  const g = v.game, t = g.trade;
  const me = myIndex(v);
  const from = g.players[t.from], to = g.players[t.to];
  const answer = (me === t.to && !to.auto) || (v.pass && !to.bot && !to.auto);
  const deal = `<div class="deal"><div><small>${esc(from.name)} gives</small>${sideList(g, t.give, t.from)}</div><div><small>${esc(to.name)} gives</small>${sideList(g, t.get, t.to)}</div></div>`;
  if (answer) return `${v.pass ? `<div class="passto">Pass to <b>${esc(to.name)}</b></div>` : ''}${deal}<div class="row tight">${btn('tradeYes', '✅ Accept', 'main', `data-as="${esc(to.id)}"`)}${btn('tradeNo', '✖ Decline', 'sub', `data-as="${esc(to.id)}"`)}</div>`;
  if (me === t.from) return `${deal}${btn('tradeCancel', 'Withdraw offer', 'sub')}`;
  return deal;
}

// ---------- animation helpers ----------
const liveAnims = new Set();
function stopAnims() { for (const a of [...liveAnims]) { try { a.finish(); } catch {} } }
/** Every animation runs on the compositor: transform and opacity only. */
function gpu(el, frames, ms, easing = 'linear') {
  if (reduceMotion || S.skip || ms <= 0) return Promise.resolve();
  const a = el.animate(frames, { duration: ms, easing });
  liveAnims.add(a);
  return Promise.race([a.finished.catch(() => {}), sleep(ms + 400)]).finally(() => liveAnims.delete(a));
}
const wait = (ms) => (reduceMotion || S.skip ? Promise.resolve() : sleep(ms));
const fast = () => !!S.bd?.g?.settings.fast;
const fxOn = () => !reduceMotion && !S.skip && S.bd;

function enqueue(fn) {
  S.qLen++;
  S.q = S.q.then(fn).catch((e) => console.warn('[tycoon anim]', e)).then(() => {
    S.qLen--;
    if (!S.qLen) { S.skip = false; S.animText = ''; S.animWho = null; settle(); if (S.view?.game) updateHud(S.view); renderModal(); }
  });
}

function fxEl(cls, x, y, html = '', layer = 'fx') {
  const el = document.createElement('div');
  el.className = 'fxi ' + cls;
  el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
  el.innerHTML = html;
  document.getElementById(layer)?.appendChild(el);
  return el;
}
function playOnce(el, frames, ms, easing = 'ease-out') {
  const a = el.animate(frames, { duration: ms, easing, fill: 'forwards' });
  liveAnims.add(a);
  const done = () => { liveAnims.delete(a); el.remove(); };
  a.onfinish = done; a.oncancel = done;
  setTimeout(done, ms + 500);
  return a;
}
const at = (x, y, extra = '') => `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%) ${extra}`;
function floatText(x, y, text, color = '#fff', big = false) {
  if (!fxOn()) return;
  const el = fxEl('ftext' + (big ? ' big' : ''), x, y, esc(text));
  el.style.color = color;
  const up = -S.bd.size * 2;
  playOnce(el, [{ transform: at(x, y, 'scale(.5)'), opacity: 0 }, { transform: at(x, y + up * 0.3, 'scale(1.1)'), opacity: 1, offset: 0.2 }, { transform: at(x, y + up * 0.8, 'scale(1)'), opacity: 1, offset: 0.75 }, { transform: at(x, y + up, 'scale(1)'), opacity: 0 }], fast() ? 900 : 1700);
}
function burst(x, y, colors, n = 10, dist = 60) {
  if (!fxOn()) return;
  for (let i = 0; i < n; i++) {
    const a = (Math.PI * 2 * i) / n + Math.random() * 0.4;
    const r = dist * (0.6 + Math.random() * 0.6) * (S.bd.size / 26);
    const el = fxEl('spark', x, y);
    el.style.background = colors[i % colors.length];
    playOnce(el, [{ transform: at(x, y, 'scale(1)'), opacity: 1 }, { transform: at(x + Math.cos(a) * r, y + Math.sin(a) * r, 'scale(.3)'), opacity: 0 }], 600);
  }
}
function ringFx(x, y, color, r = 2) {
  if (!fxOn()) return;
  const el = fxEl('ringfx', x, y);
  el.style.borderColor = color;
  el.style.width = el.style.height = (S.bd.size * r * 2).toFixed(1) + 'px';
  playOnce(el, [{ transform: at(x, y, 'scale(.1)'), opacity: 1 }, { transform: at(x, y, 'scale(1)'), opacity: 0 }], 650);
}
function pulseCell(i, cls = 'flash') {
  const c = S.bd?.cells[i];
  if (!c || reduceMotion || S.skip) return;
  c.classList.remove(cls); void c.offsetWidth; c.classList.add(cls);
  setTimeout(() => c.classList.remove(cls), 900);
}

/** Screen point of a player (their chip), the bank (board middle) or the pot, in board pixels. */
function pointOf(who) {
  const b = S.bd, board = document.getElementById('board');
  const br = board.getBoundingClientRect();
  if (who === E.BANK) return { x: b.w / 2, y: b.w / 2 };
  if (who === E.POT) { const r = document.getElementById('potv')?.getBoundingClientRect(); return r && r.width ? { x: r.left - br.left + r.width / 2, y: r.top - br.top + r.height / 2 } : { x: b.w / 2, y: b.w * 0.55 }; }
  const chip = document.querySelector(`[data-pchip="${who}"] .pk`);
  const r = chip?.getBoundingClientRect();
  if (r && r.width) return { x: r.left - br.left + r.width / 2, y: r.top - br.top + r.height / 2 };
  const t = b.toks[who];
  return { x: t.x, y: t.y };
}
async function coins(from, to, amt) {
  const d = S.disp;
  const A = pointOf(from), Z = pointOf(to);
  const apply = () => {
    if (from >= 0) d.cash[from] -= amt; else if (from === E.POT) d.pot -= amt;
    if (to >= 0) d.cash[to] += amt; else if (to === E.POT) d.pot += amt;
    updateCells();
    if (S.view) updateHud(S.view);
  };
  if (!fxOn()) { apply(); return; }
  if (from < 0 && to >= 0) sfx.cash(); else sfx.coin(to >= 0);
  if (from >= 0) floatChip(from, `−${money(amt)}`, '#ff9a9a');
  const n = Math.max(3, Math.min(8, Math.round(Math.log2(amt + 1))));
  const ms = fast() ? 320 : 600;
  const runs = [];
  for (let k = 0; k < n; k++) {
    const el = fxEl('coin', A.x, A.y, '₹', 'fx');
    const mx = (A.x + Z.x) / 2 + (Math.random() - 0.5) * S.bd.size * 2, my = Math.min(A.y, Z.y) - S.bd.size * (1.5 + Math.random());
    const frames = [];
    for (let s = 0; s <= 8; s++) { const u = s / 8, iu = 1 - u; frames.push({ transform: at(iu * iu * A.x + 2 * iu * u * mx + u * u * Z.x, iu * iu * A.y + 2 * iu * u * my + u * u * Z.y, `scale(${(0.7 + Math.sin(u * Math.PI) * 0.5).toFixed(2)}) rotate(${(u * 540).toFixed(0)}deg)`), opacity: s === 8 ? 0.2 : 1 }); }
    el.style.opacity = '0';
    runs.push(new Promise((r) => setTimeout(() => { el.style.opacity = ''; const a = playOnce(el, frames, ms, 'ease-in-out'); a.onfinish = () => { el.remove(); r(); }; setTimeout(r, ms + 300); }, k * 45)));
  }
  await Promise.all(runs);
  apply();
  if (to >= 0) floatChip(to, `+${money(amt)}`, '#9dffb0');
  await wait(fast() ? 60 : 120);
}
function floatChip(pi, text, color) {
  const chip = document.querySelector(`[data-pchip="${pi}"]`);
  if (!chip || !fxOn()) return;
  const el = document.createElement('span');
  el.className = 'chipfloat';
  el.style.color = color;
  el.textContent = text;
  chip.appendChild(el);
  playOnce(el, [{ transform: 'translate(-50%, 0) scale(.6)', opacity: 0 }, { transform: 'translate(-50%, -14px) scale(1.1)', opacity: 1, offset: 0.25 }, { transform: 'translate(-50%, -26px) scale(1)', opacity: 0 }], 1300);
}

// ---------- dice ----------
function setDice(d) {
  if (!d) return;
  d.forEach((n, k) => {
    const die = document.getElementById('d' + k);
    if (!die || !DIE_ROT[n]) return;
    const [rx, ry] = DIE_ROT[n];
    S.dieRot[k] = [rx, ry];
    die.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
  });
  S.shownDice = S.view?.game?.seq;
}
async function rollDice(d) {
  sfx.roll();
  if (reduceMotion || S.skip) { setDice(d); return; }
  const ms = fast() ? 380 : 820;
  const runs = d.map((n, k) => {
    const die = document.getElementById('d' + k);
    if (!die) return Promise.resolve();
    const [rx, ry] = DIE_ROT[n];
    const sx = 720 + 360 * Math.floor(Math.random() * 2), sy = (k ? -1 : 1) * (720 + 360 * Math.floor(Math.random() * 2));
    const from = `rotateX(${S.dieRot[k][0]}deg) rotateY(${S.dieRot[k][1]}deg)`;
    die.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
    S.dieRot[k] = [rx, ry];
    const sc = die.parentElement;
    gpu(sc, [{ transform: 'translate3d(0,0,0)' }, { transform: `translate3d(${k ? 8 : -8}px, -38%, 0) rotate(${k ? 10 : -10}deg)`, offset: 0.35 }, { transform: 'translate3d(0,0,0) rotate(0)', offset: 0.75 }, { transform: 'translate3d(0,-8%,0)', offset: 0.88 }, { transform: 'translate3d(0,0,0)' }], ms, 'ease-out');
    return gpu(die, [{ transform: from }, { transform: `rotateX(${rx + sx}deg) rotateY(${ry + sy}deg)` }], ms + k * 90, 'cubic-bezier(.2,.75,.3,1)');
  });
  await Promise.all(runs);
  sfx.land();
  if (d[0] === d[1]) { const c = document.getElementById('dice'); if (c) { const r = c.getBoundingClientRect(), br = document.getElementById('board').getBoundingClientRect(); ringFx(r.left - br.left + r.width / 2, r.top - br.top + r.height / 2, '#ffd75a', 2.4); } }
}

// ---------- event animation ----------
async function animateEvent(ev) {
  if (!S.bd) return;
  S.animWho = ev.who;
  for (const st of ev.steps || []) {
    if (!S.bd) return; // the player left the game while this was playing
    await animStep(st);
    if (S.view && S.bd) updateHud(S.view);
  }
  if (S.bd) await layoutTokens(true);
  if (S.bd) await holdText();
}

/** How long each event line stays up before the next one replaces it. */
const holdMs = () => (fast() ? E.HOLD_FAST_MS : E.HOLD_MS);
async function holdText() {
  if (S.animAt) await wait(Math.max(0, S.animAt + holdMs() - Date.now()));
}
async function showEventText(txt) {
  await holdText();
  S.animText = txt;
  S.animAt = Date.now();
  setBanner(txt);
  if (!S.feed) S.feed = [];
  S.feed.push(txt);
  if (S.feed.length > 12) S.feed.splice(0, S.feed.length - 12);
  renderFeed();
}

function stepText(st) {
  const g = S.bd.g, v = S.view;
  const n = (pi) => nameOf(g, pi, v);
  const vb = (pi, other, you) => (pi >= 0 && isMe(g.players[pi]?.id, v) ? you : other); // "You move", "Pip moves"
  switch (st.t) {
    case 'dice': return `<b>${n(st.pi)}</b> rolled ${st.d[0]} + ${st.d[1]}${st.d[0] === st.d[1] && !st.side ? ' · <b>doubles!</b>' : ''}`;
    case 'move': return `<b>${n(st.pi)}</b> ${st.n < 0 ? vb(st.pi, 'goes', 'go') + ' back to' : vb(st.pi, 'moves', 'move') + ' to'} ${esc(E.SPACES[st.to].name)}`;
    case 'tele': return `<b>${n(st.pi)}</b> ${st.to === E.JAIL ? vb(st.pi, 'is', 'are') + ' sent to the Lockup!' : vb(st.pi, 'heads', 'head') + ' to ' + esc(E.SPACES[st.to].name)}`;
    case 'buy': return `<b>${n(st.pi)}</b> bought ${esc(E.SPACES[st.sp].name)}`;
    case 'sold': return `<b>${n(st.pi)}</b> won ${esc(E.SPACES[st.sp].name)} for ${money(st.amt)}`;
    case 'auction': return `${esc(E.SPACES[st.sp].name)} goes to <b>auction</b>`;
    case 'nosale': return `Nobody bid on ${esc(E.SPACES[st.sp].name)}`;
    case 'card': return `<b>${n(st.pi)}</b> drew a ${E.DECKS[st.deck].name} card`;
    case 'build': return `<b>${n(st.pi)}</b> built on ${esc(E.SPACES[st.sp].name)}`;
    case 'sell': return `<b>${n(st.pi)}</b> sold a building on ${esc(E.SPACES[st.sp].name)}`;
    case 'mort': return `<b>${n(st.pi)}</b> ${st.m ? 'mortgaged' : 'lifted the mortgage on'} ${esc(E.SPACES[st.sp].name)}`;
    case 'bankrupt': return `<b>${n(st.pi)}</b> went bankrupt!`;
    case 'trade': return st.ok ? `<b>${n(st.from)}</b> and <b>${n(st.to)}</b> made a deal` : `<b>${n(st.to)}</b> turned down the trade`;
    case 'free': return `<b>${n(st.pi)}</b> ${vb(st.pi, 'is', 'are')} out of the Lockup`;
    case 'win': return `<b>${n(st.pi)}</b> ${g.overReason === 'time' ? vb(st.pi, 'is', 'are') + ' the richest tycoon!' : vb(st.pi, 'owns', 'own') + ' the town!'}`;
    case 'cash':
      if (!E.stepHasText(st)) return S.animText;
      if (st.why.startsWith('Rent')) return `<b>${n(st.from)}</b> ${vb(st.from, 'pays', 'pay')} ${n(st.to)} ${money(st.amt)} rent`;
      if (st.why === 'Start') return `<b>${n(st.to)}</b> passed Start: +${money(st.amt)}`;
      if (st.why === 'Chill Zone pot') return `<b>${n(st.to)}</b> ${vb(st.to, 'takes', 'take')} the Chill Zone pot: ${money(st.amt)}`;
      return `<b>${n(st.from)}</b> ${vb(st.from, 'pays', 'pay')} ${money(st.amt)} ${st.to === E.BANK ? '' : `to ${n(st.to)} `}· ${esc(st.why)}`;
    default: return S.animText;
  }
}

async function animStep(st) {
  const b = S.bd, d = S.disp;
  const t = st.pi != null && st.pi >= 0 ? b.toks[st.pi] : null;
  const txt = stepText(st);
  if (txt && txt !== S.animText) await showEventText(txt);
  const pc = st.pi >= 0 ? colorOf(b.g.players[st.pi]?.color ?? 0) : '#fff';
  switch (st.t) {
    case 'dice':
      await rollDice(st.d);
      S.shownDice = -1;
      break;
    case 'move': {
      const dir = Math.sign(st.n);
      const path = [];
      for (let k = 1; k <= Math.abs(st.n); k++) path.push((((st.from + dir * k) % 40) + 40) % 40);
      await walkTok(st.pi, path);
      d.pos[st.pi] = st.to;
      break;
    }
    case 'tele': await flyTok(st.pi, st.to); d.pos[st.pi] = st.to; break;
    case 'jail': {
      d.jail[st.pi] = 1;
      sfx.jail();
      pulseCell(E.JAIL, 'lock');
      const s = spot(E.JAIL, 0, 1, true);
      floatText(s.x, s.y - b.size, '🔒 Locked up!', '#ffd0d0');
      await layoutTokens(true);
      await wait(fast() ? 150 : 500);
      break;
    }
    case 'free':
      d.jail[st.pi] = 0;
      sfx.free();
      floatText(t.x, t.y - b.size, st.how === 'doubles' ? 'Doubles: free!' : st.how === 'card' ? '🎟️ Free!' : 'Free!', '#b7ff9a');
      await layoutTokens(true);
      await wait(fast() ? 120 : 400);
      break;
    case 'cash': await coins(st.from, st.to, st.amt); break;
    case 'buy': d.own[st.sp].o = st.pi; await deedPop(st.sp, st.pi, 'Bought!'); break;
    case 'sold': d.own[st.sp].o = st.pi; await deedPop(st.sp, st.pi, `Sold ${money(st.amt)}`); break;
    case 'auction': {
      sfx.gavel();
      pulseCell(st.sp);
      const c = b.pos[st.sp];
      floatText(c.x, c.y - b.size, '🔨 Auction!', '#ffe7a0', true);
      await wait(fast() ? 200 : 650);
      break;
    }
    case 'nosale': { const c = b.pos[st.sp]; floatText(c.x, c.y - b.size, 'No bids', '#ddd'); await wait(fast() ? 150 : 500); break; }
    case 'card': sfx.card(); await popCard(st); break;
    case 'build': case 'sell': {
      d.own[st.sp].h = st.h;
      updateCells();
      st.t === 'build' ? sfx.build() : sfx.unbuild();
      const hs = b.cells[st.sp].querySelector('.hs');
      if (hs?.lastElementChild && st.t === 'build') gpu(hs.lastElementChild, [{ transform: 'scale(0) translateY(-6px)' }, { transform: 'scale(1.5)', offset: 0.6 }, { transform: 'scale(1)' }], fast() ? 200 : 420, 'ease-out');
      else pulseCell(st.sp);
      if (st.t === 'build') { const c = b.pos[st.sp]; burst(c.x, c.y, ['#7dff9a', '#fff', pc], 6, 30); }
      await wait(fast() ? 100 : 320);
      break;
    }
    case 'mort': d.own[st.sp].m = st.m; updateCells(); pulseCell(st.sp); sfx.note(); await wait(fast() ? 100 : 320); break;
    case 'trade': {
      if (st.ok) {
        for (const i of st.give.props) d.own[i].o = st.to;
        for (const i of st.get.props) d.own[i].o = st.from;
        updateCells();
        sfx.trade();
        for (const i of [...st.give.props, ...st.get.props]) pulseCell(i);
        floatText(b.w / 2, b.w / 2, '🤝 Deal!', '#ffe066', true);
      } else floatText(b.w / 2, b.w / 2, 'No deal', '#ffb0b0', true);
      await wait(fast() ? 400 : 1100);
      break;
    }
    case 'bankrupt': {
      sfx.bust();
      d.out[st.pi] = true;
      d.cash[st.pi] = 0;
      const g = b.g;
      floatText(t.x, t.y - b.size, '💥 Bankrupt!', '#ff8a8a', true);
      burst(t.x, t.y, ['#ff5a5a', '#888', '#fff'], 12, 70);
      await gpu(t.el, [{ transform: t.el.style.transform, opacity: 1 }, { transform: tf(t.x, t.y, 1.4, b.size, 20), opacity: 1, offset: 0.3 }, { transform: tf(t.x, t.y, 0.1, 0, 200), opacity: 0 }], fast() ? 400 : 1100, 'ease-in');
      d.own = g.own.map((o) => (o ? { ...o } : null));
      updateCells();
      layoutTokens(false);
      break;
    }
    case 'note': {
      const p = t ? { x: t.x, y: t.y } : { x: b.w / 2, y: b.w / 2 };
      floatText(p.x, p.y - b.size, st.text, '#fff6c9');
      sfx.note();
      await wait(fast() ? 200 : 600);
      break;
    }
    case 'win': {
      sfx.win();
      burst(t.x, t.y, ['#ffd75a', '#fff', pc], 16, 90);
      ringFx(t.x, t.y, '#ffd75a', 3);
      for (let k = 0; k < 2; k++) await gpu(t.inner, [{ transform: 'none' }, { transform: 'translateY(-60%) scale(1.3)' }, { transform: 'none' }], 320, 'ease-out');
      break;
    }
  }
}

/** Hop a token along a path of spaces: one compositor animation for the whole walk. */
async function walkTok(pi, path) {
  const b = S.bd, t = b.toks[pi];
  if (!path.length) return;
  const per = fast() ? Math.max(40, 300 / path.length) : E.STEP_MS;
  const ms = per * path.length;
  const frames = [{ offset: 0, transform: tf(t.x, t.y, t.sc) }];
  let x = t.x, y = t.y, sc = t.sc;
  path.forEach((sq, k) => {
    const to = spot(sq);
    const o0 = k / path.length, o1 = (k + 1) / path.length;
    frames.push({ offset: o0 + (o1 - o0) * 0.5, transform: tf((x + to.x) / 2, (y + to.y) / 2, 1.08, b.size * 0.55) });
    frames.push({ offset: o1, transform: tf(to.x, to.y, 1) });
    x = to.x; y = to.y; sc = 1;
  });
  t.el.style.zIndex = 9999;
  placeTok(pi, x, y, sc);
  if (!reduceMotion && !S.skip) path.forEach((_, k) => setTimeout(() => sfx.step(k), per * (k + 0.8)));
  await gpu(t.el, frames, ms);
  if (path.at(-1) !== E.JAIL && path.length && fxOn()) ringFx(x, y, colorOf(b.g.players[pi].color), 0.9);
}
async function flyTok(pi, to) {
  const b = S.bd, t = b.toks[pi];
  const Z = spot(to, 0, 1, to === E.JAIL);
  to === E.JAIL ? sfx.siren() : sfx.note();
  const frames = [];
  for (let s = 0; s <= 10; s++) {
    const u = s / 10;
    frames.push({ transform: tf(t.x + (Z.x - t.x) * u, t.y + (Z.y - t.y) * u, 1 + Math.sin(u * Math.PI) * 0.5, Math.sin(u * Math.PI) * b.size * 3, u * 360) });
  }
  t.el.style.zIndex = 9999;
  placeTok(pi, Z.x, Z.y, 1);
  await gpu(t.el, frames, fast() ? 320 : 950, 'ease-in-out');
}

/** The property card flips up over the board with a stamp, then the owner's mark lands on the cell. */
async function deedPop(sp, pi, word) {
  const b = S.bd;
  const s = E.SPACES[sp];
  const p = b.g.players[pi];
  sfx.buy();
  const pop = document.getElementById('cardpop');
  if (!fxOn() || !pop) { updateCells(); return; }
  pop.className = 'cardpop deedpop';
  pop.innerHTML = `<div class="deed small" style="--gc:${E.GROUPS[s.group].color}"><div class="dh"><small>${esc(E.GROUPS[s.group].name)}</small><b>${s.icon} ${esc(s.name)}</b></div>
    <div class="dbody"><div class="dwho">${disc(p.color, 24)} <b>${esc(p.name)}</b></div></div><div class="stamp" style="--pc:${colorOf(p.color)}">${esc(word)}</div></div>`;
  pop.hidden = false;
  const el = pop.firstElementChild, stamp = el.querySelector('.stamp');
  const ms = fast() ? 350 : 1050;
  gpu(el, [{ transform: 'perspective(600px) rotateY(90deg) scale(.5)', opacity: 0 }, { transform: 'perspective(600px) rotateY(0) scale(1.05)', opacity: 1, offset: 0.3 }, { transform: 'perspective(600px) scale(1)', opacity: 1, offset: 0.8 }, { transform: 'perspective(600px) scale(.3)', opacity: 0 }], ms, 'ease-out');
  setTimeout(() => sfx.stamp(), ms * 0.4);
  await gpu(stamp, [{ transform: 'rotate(-14deg) scale(3)', opacity: 0 }, { transform: 'rotate(-14deg) scale(3)', opacity: 0, offset: 0.35 }, { transform: 'rotate(-14deg) scale(1)', opacity: 1, offset: 0.48 }, { transform: 'rotate(-14deg) scale(1)', opacity: 1 }], ms, 'ease-out');
  pop.hidden = true;
  updateCells();
  const own = b.cells[sp].querySelector('.own');
  if (own) gpu(own, [{ transform: 'scale(0)' }, { transform: 'scale(1.6)', offset: 0.6 }, { transform: 'scale(1)' }], 380, 'ease-out');
  const c = b.pos[sp];
  burst(c.x, c.y, [colorOf(p.color), '#fff', E.GROUPS[s.group].color], 8, 40);
}

async function popCard(st) {
  const pop = document.getElementById('cardpop');
  const p = S.bd.g.players[st.pi];
  const ms = (fast() ? 1800 : E.CARD_MS) - 100;
  if (!pop || !fxOn()) { await wait(ms); return; }
  const deck = E.DECKS[st.deck];
  pop.className = 'cardpop cp-' + st.deck;
  pop.innerHTML = `<div class="cpcard"><div class="cphead">${st.deck === 'surprise' ? '❓' : '💰'} ${esc(deck.name)}</div>
    <div class="cptext">${esc(st.text)}</div>
    <div class="cpwho">${disc(p.color, 20)}<span>${S.view && isMe(p.id, S.view) ? 'Your card' : esc(p.name) + "'s card"}</span></div>
    <div class="cpbar"><i></i></div></div>`;
  pop.hidden = false;
  const el = pop.firstElementChild;
  const inMs = 340, outMs = 320, hold = Math.max(600, ms - inMs - outMs);
  gpu(el, [{ transform: 'perspective(700px) rotateX(80deg) scale(.4)', opacity: 0 }, { transform: 'perspective(700px) rotateX(0) scale(1.05)', opacity: 1 }], inMs, 'ease-out');
  gpu(el.querySelector('.cpbar i'), [{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], inMs + hold);
  await wait(inMs + hold);
  await gpu(el, [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(.4)', opacity: 0 }], outMs, 'ease-in');
  pop.hidden = true;
}

// ---------- modals ----------
const RENT_ROWS = ['Rent', '1 house', '2 houses', '3 houses', '4 houses', 'Hotel'];
function deedHtml(g, i, v) {
  const s = E.SPACES[i];
  const o = g.own[i];
  if (!s.price) {
    const what = {
      start: `Collect ${money(E.GO_PAY)} every time you pass or land here.`,
      jail: `Just visiting, unless you were sent here. In the Lockup you can still collect rent, build and trade. Get out with doubles, ${money(E.JAIL_FINE)} or a Get Out card.`,
      park: g.settings.pot ? `Free parking for your token. Land here to take the pot: ${money(g.pot)} right now.` : 'A free rest stop. Nothing happens here.',
      gotojail: 'Go straight to the Lockup. Do not pass Start, do not collect.',
      tax: `Pay ${money(s.amount)}${g.settings.pot ? ' into the Chill Zone pot' : ' to the bank'}.`,
      surprise: 'Draw a Surprise card. It might pay you, charge you or send you somewhere.',
      fund: 'Draw a Town Fund card. Mostly good news, sometimes a bill.',
    }[s.type] || '';
    return `<div class="deed corner"><div class="dh plain"><b>${s.icon} ${esc(s.name)}</b></div><p>${what}</p></div>`;
  }
  const owner = o.o >= 0 ? g.players[o.o] : null;
  let rows = '';
  if (s.type === 'street') {
    const set = E.ownsSet(g, o.o, s.group);
    rows = RENT_ROWS.map((r, k) => `<tr class="${o.o >= 0 && ((k === 0 && o.h === 0) || k === o.h) ? 'cur' : ''}"><td>${r}${k === 0 ? ' <small>(×2 with the set)</small>' : ''}</td><td>${money(k === 0 && set && !o.h ? s.rent[0] * 2 : s.rent[k])}</td></tr>`).join('')
      + `<tr class="dsep"><td>House or hotel</td><td>${money(E.GROUPS[s.group].house)} each</td></tr>`;
  } else if (s.type === 'station') {
    const n = o.o >= 0 ? E.countIn(g, o.o, 'station') : 0;
    rows = [1, 2, 3, 4].map((k) => `<tr class="${k === n ? 'cur' : ''}"><td>Own ${k} station${k > 1 ? 's' : ''}</td><td>${money(25 * 2 ** (k - 1))}</td></tr>`).join('');
  } else {
    const n = o.o >= 0 ? E.countIn(g, o.o, 'utility') : 0;
    rows = `<tr class="${n === 1 ? 'cur' : ''}"><td>Own 1 utility</td><td>4 × dice</td></tr><tr class="${n === 2 ? 'cur' : ''}"><td>Own both</td><td>10 × dice</td></tr>`;
  }
  rows += `<tr class="dsep"><td>Mortgage value</td><td>${money(E.mortgageValue(i))}</td></tr>`;
  const status = !owner ? `<span class="muted">For sale: ${money(s.price)}</span>` : `${disc(owner.color, 22)} <b>${esc(isMe(owner.id, v) ? 'You' : owner.name)}</b>${o.m ? ' · <span class="mtag">Mortgaged</span>' : ''}${o.h ? ` · ${o.h === 5 ? '🏨 Hotel' : '🏠'.repeat(o.h)}` : ''}`;
  return `<div class="deed" style="--gc:${E.GROUPS[s.group].color}"><div class="dh"><small>${esc(E.GROUPS[s.group].name)}</small><b>${s.icon} ${esc(s.name)}</b><span>${money(s.price)}</span></div>
    <table class="rent">${rows}</table><div class="dwho">${status}</div></div>`;
}

function manageHtml(v) {
  const g = v.game, me = myIndex(v);
  if (me < 0) return '';
  const p = g.players[me];
  const props = E.propsOf(g, me);
  const can = (g.phase === 'debt' ? g.debts[0]?.pi === me : g.turn === me && ['roll', 'buy', 'done'].includes(g.phase)) && !S.qLen;
  const debt = g.phase === 'debt' && g.debts[0]?.pi === me ? g.debts[0] : null;
  const groups = {};
  for (const i of props) (groups[E.SPACES[i].group] ||= []).push(i);
  const rows = Object.entries(groups).map(([grp, list]) => {
    const G = E.GROUPS[grp];
    const full = E.GROUP_SPACES[grp].length;
    return `<div class="mgroup" style="--gc:${G.color}"><div class="mgh"><i></i><b>${esc(G.name)}</b><small>${list.length}/${full}${E.ownsSet(g, me, grp) && G.house ? ' · full set' : ''}</small></div>
      ${list.map((i) => {
        const s = E.SPACES[i], o = g.own[i];
        const bb = s.type === 'street' && E.ownsSet(g, me, grp);
        const acts = [
          bb && o.h < 5 ? `<button class="mb build" data-act="mBuild" data-sp="${i}" ${can && E.canBuild(g, me, i) ? '' : 'disabled'} title="${esc(E.canBuild(g, me, i) ? '' : E.buildBlocker(g, me, i))}">+${o.h === 4 ? '🏨' : '🏠'} ${money(E.houseCost(i))}</button>` : '',
          o.h ? `<button class="mb sell" data-act="mSell" data-sp="${i}" ${can && E.canSell(g, me, i) ? '' : 'disabled'}>−${o.h === 5 ? '🏨' : '🏠'} +${money(E.houseCost(i) / 2)}</button>` : '',
          !o.m && !o.h ? `<button class="mb mort" data-act="mMort" data-sp="${i}" ${can && E.canMortgage(g, me, i) ? '' : 'disabled'}>Mortgage +${money(E.mortgageValue(i))}</button>` : '',
          o.m ? `<button class="mb unm" data-act="mUnmort" data-sp="${i}" ${can && !debt && E.canUnmortgage(g, me, i) ? '' : 'disabled'}>Lift −${money(E.unmortgageCost(i))}</button>` : '',
        ].join('');
        return `<div class="mrow ${o.m ? 'mort' : ''}"><button class="mname" data-act="deed" data-sp="${i}"><span>${s.icon}</span><span><b>${esc(s.name)}</b><small>${o.m ? 'Mortgaged' : o.h === 5 ? '🏨 Hotel' : o.h ? '🏠'.repeat(o.h) : s.type === 'street' ? `Rent ${money(E.rentFor(g, i))}` : ''}</small></span></button><span class="macts">${acts}</span></div>`;
      }).join('')}</div>`;
  }).join('');
  return `<div class="modal panel col sheet manage"><div class="row"><h3 style="margin:0" class="grow">Your property</h3><b class="mcash">${money(p.cash)}</b></div>
    ${debt ? `<div class="mdebt">You owe <b>${money(debt.amt)}</b> to ${nameOf(g, debt.to, v)}. ${p.cash >= debt.amt ? 'You have enough: it pays as soon as you close this.' : `Raise <b>${money(debt.amt - p.cash)}</b> more by selling or mortgaging.`}</div>` : ''}
    ${!can ? '<p class="muted" style="margin:0">You can build, sell and mortgage on your turn.</p>' : ''}
    <p class="mhint"><b>Mortgage</b> = borrow half a property's price from the bank. It earns no rent until you <b>lift</b> it (pay back +10%). <button class="linkbtn" data-act="rules">What do the words mean?</button></p>
    ${rows || '<p class="muted" style="margin:0">You don\'t own any property yet.</p>'}
    <p class="muted" style="margin:0;font-size:13px">Bank: 🏠 ${E.housesLeft(g)} houses · 🏨 ${E.hotelsLeft(g)} hotels left</p>
    <button class="btn primary" data-act="closeModal">Done</button></div>`;
}

function tbSide(g, pi, sideKey) {
  const tb = S.tb;
  const s = tb[sideKey];
  const p = g.players[pi];
  const props = E.propsOf(g, pi);
  const chips = props.map((i) => {
    const sp = E.SPACES[i], ok = E.tradable(g, pi, i);
    return `<button class="tchip pick ${s.props.includes(i) ? 'on' : ''}" style="--gc:${sp.group ? E.GROUPS[sp.group].color : '#888'}" data-act="tbProp" data-side="${sideKey}" data-sp="${i}" ${ok ? '' : 'disabled title="Sell the buildings in this set first"'}>${sp.icon} ${esc(sp.name)}${g.own[i].m ? ' <small>(M)</small>' : ''}</button>`;
  }).join('') || '<span class="muted">No property</span>';
  const cash = `<div class="tcash"><span>Cash</span><button class="btn small" data-act="tbCash" data-side="${sideKey}" data-d="-50">−50</button><button class="btn small" data-act="tbCash" data-side="${sideKey}" data-d="-10">−10</button><b>${money(s.cash)}</b><button class="btn small" data-act="tbCash" data-side="${sideKey}" data-d="10" ${s.cash + 10 > p.cash ? 'disabled' : ''}>+10</button><button class="btn small" data-act="tbCash" data-side="${sideKey}" data-d="50" ${s.cash + 50 > p.cash ? 'disabled' : ''}>+50</button></div>`;
  const cards = p.cards.length ? `<button class="tchip pick card ${s.cards ? 'on' : ''}" data-act="tbCard" data-side="${sideKey}">🎟️ Get Out card${p.cards.length > 1 ? ` ×${s.cards || 0}/${p.cards.length}` : ''}</button>` : '';
  return `<div class="tside"><div class="tsh">${disc(p.color, 22)} <b>${sideKey === 'give' ? 'You give' : esc(p.name) + ' gives'}</b><small>${money(p.cash)} cash</small></div><div class="tchips">${chips}${cards}</div>${cash}</div>`;
}
function tradeHtml(v) {
  const g = v.game, me = myIndex(v);
  if (me < 0) return '';
  const others = g.players.map((p, i) => i).filter((i) => i !== me && !g.players[i].out);
  if (!S.tb || !others.includes(S.tb.to)) S.tb = { to: others[0], give: { props: [], cash: 0, cards: 0 }, get: { props: [], cash: 0, cards: 0 } };
  const tb = S.tb;
  const can = g.turn === me && (g.phase === 'roll' || g.phase === 'done') && g.tradesThisTurn < E.TRADES_PER_TURN && !S.qLen;
  const empty = !tb.give.props.length && !tb.get.props.length && !tb.give.cards && !tb.get.cards;
  return `<div class="modal panel col sheet trade"><h3 style="margin:0">Make a trade</h3>
    <div class="chips">${others.map((i) => `<button class="chipbtn who ${i === tb.to ? 'on' : ''}" data-act="tbTo" data-v="${i}" style="--pc:${colorOf(g.players[i].color)}">${disc(g.players[i].color, 22)} ${esc(g.players[i].name)}</button>`).join('')}</div>
    <div class="tgrid">${tbSide(g, me, 'give')}${tbSide(g, tb.to, 'get')}</div>
    <p class="muted" style="margin:0;font-size:13px">Pick at least one property or card. Taking a mortgaged property costs 10% of its mortgage value. ${E.TRADES_PER_TURN - g.tradesThisTurn} offer${E.TRADES_PER_TURN - g.tradesThisTurn === 1 ? '' : 's'} left this turn.</p>
    <div class="row tight"><button class="btn primary grow" data-act="tbSend" ${can && !empty ? '' : 'disabled'}>Send offer</button><button class="btn" data-act="closeModal">Cancel</button></div></div>`;
}

/**
 * Game-styled yes/no pop-up, used instead of the browser's own confirm box.
 * ask({ icon, title, text, yes, no, danger, onYes, still }) where still() says whether the question still applies.
 */
function ask(opts) {
  S.ask = opts;
  S.modal = 'ask';
  renderModal();
  setTimeout(() => document.querySelector('.modal.ask [data-act="askNo"]')?.focus(), 30);
}
function askHtml() {
  const q = S.ask;
  if (!q || (q.still && !q.still())) return '';
  return `<div class="modal panel col ask ${q.danger ? 'danger' : ''}" role="alertdialog" aria-modal="true" aria-labelledby="askT" aria-describedby="askD">
    <div class="askic" aria-hidden="true">${q.icon || '❔'}</div>
    <h3 id="askT">${esc(q.title)}</h3>
    ${q.text ? `<p id="askD">${q.text}</p>` : ''}
    <div class="askbtns"><button class="btn ghost" data-act="askNo">${esc(q.no || 'Cancel')}</button><button class="btn ${q.danger ? 'askdanger' : 'primary'}" data-act="askYes">${esc(q.yes || 'OK')}</button></div></div>`;
}
function pinfoHtml(v, pi) {
  const g = v.game, p = g.players[pi];
  if (!p) return '';
  const props = E.propsOf(g, pi);
  const list = props.map((i) => { const s = E.SPACES[i], o = g.own[i]; return `<button class="tchip" data-act="deed" data-sp="${i}" style="--gc:${s.group ? E.GROUPS[s.group].color : '#888'}">${s.icon} ${esc(s.name)}${o.m ? ' <small>(M)</small>' : ''}${o.h ? ` <small>${o.h === 5 ? '🏨' : '🏠' + o.h}</small>` : ''}</button>`; }).join('');
  return `<div class="modal panel col"><div class="row">${disc(p.color, 40)}<div class="grow"><h3 style="margin:0">${esc(p.name)}</h3><span class="muted">${p.out ? 'Bankrupt' : `${money(p.cash)} cash · worth ${money(E.netWorth(g, pi))}`}</span></div></div>
    <div class="tchips">${list || '<span class="muted">No property</span>'}</div>
    ${p.cards.length ? `<p style="margin:0">🎟️ ${p.cards.length} Get Out of the Lockup card${p.cards.length > 1 ? 's' : ''}</p>` : ''}
    <button class="btn" data-act="closeModal">Close</button></div>`;
}

function renderModal() {
  const v = S.view;
  let html = '', kind = S.modal || '';
  if (S.modal === 'ask') {
    html = askHtml();
    if (!html) { S.modal = null; S.ask = null; }
  } else if (S.modal === 'rules') {
    html = `<div class="modal panel col rules"><h3 style="margin:0">How to play</h3>${RULES}<button class="btn primary" data-act="closeModal">Got it</button></div>`;
  } else if (S.modal === 'invite' && S.room) {
    const url = S.room.shareUrl();
    html = `<div class="modal panel col lb-invite" style="text-align:center">${inviteBody({ code: S.room.code, qr: qrSvg(url) })}</div>`;
  } else if (v?.game && S.modal?.startsWith('deed:')) {
    const i = Number(S.modal.slice(5));
    html = `<div class="modal deedmodal">${deedHtml(v.game, i, v)}<button class="btn" data-act="closeModal">Close</button></div>`;
  } else if (v?.game && S.modal === 'manage') {
    html = manageHtml(v);
  } else if (v?.game && S.modal === 'trade') {
    html = tradeHtml(v);
  } else if (v?.game && S.modal?.startsWith('pinfo:')) {
    html = pinfoHtml(v, Number(S.modal.slice(6)));
  } else if (v?.game && v.phase === 'over' && v.game.winner && !S.qLen) {
    kind = 'over';
    const g = v.game;
    const w = g.players.find((p) => p.id === g.winner);
    const mine = isMe(g.winner, v);
    const sub = g.overReason === 'time' ? (mine ? 'You end the game richest!' : 'ends the game richest!') : (mine ? 'You own the town!' : 'owns the town!');
    if (S._celebrated !== g.gid) {
      S._celebrated = g.gid;
      S._celebrateUntil = Date.now() + 3600;
      setTimeout(() => celebrate(mine ? 'You!' : (w?.name || ''), { sub, duration: 3000 }), 200);
      setTimeout(renderModal, 3700);
    }
    if (Date.now() >= S._celebrateUntil && S.resultShown !== 'hidden:' + g.gid) {
      const isHost = S.mode === 'host' || S.mode === 'solo';
      const rows = E.standings(g).map((p, i) => `<div class="row standing">${disc(p.color, 28)}<span class="grow">${i + 1}. ${esc(p.name)}${isMe(p.id, v) ? ' (you)' : ''}</span><b>${p.out ? 'Bankrupt' : money(p.worth)}</b></div>`).join('');
      html = `<div class="modal panel col winner"><h2 style="font-size:40px;margin:0;text-align:center">${winnerNameHtml(w?.name || '')}</h2><p style="text-align:center;margin:0;font-weight:800">${sub}</p>
        <div class="col" style="gap:6px">${rows}</div>
        <p class="muted" style="margin:0;font-size:13px;text-align:center">Worth counts cash, property and buildings.</p>
        ${isHost ? `<button class="btn primary" data-act="again">Play again</button>${S.mode === 'host' ? '<button class="btn" data-act="toLobby">Back to lobby</button>' : ''}` : '<p class="muted" style="text-align:center;margin:0">Waiting for the host to start the next game…</p>'}
        <div class="row tight"><button class="btn ghost grow" data-act="hideResult">See the board</button><button class="btn ghost grow" data-act="leave">Leave</button></div></div>`;
    }
  }
  const old = document.querySelector('.modal-bg');
  if (!html) { old?.remove(); return; }
  if (old && old.dataset.kind === kind) {
    if (old._h === html) return;
    const box = old.querySelector('.modal');
    const top = box?.scrollTop || 0;
    old.innerHTML = html;
    old._h = html;
    const nb = old.querySelector('.modal');
    if (nb) nb.scrollTop = top;
    return;
  }
  old?.remove();
  const bg = document.createElement('div');
  bg.className = 'modal-bg' + (kind === 'manage' || kind === 'trade' ? ' sheetbg' : '');
  bg.dataset.kind = kind;
  bg.innerHTML = html;
  bg._h = html;
  document.body.appendChild(bg);
  const m = bg.querySelector('.modal');
  if (m && !reduceMotion) m.animate([{ transform: bg.classList.contains('sheetbg') ? 'translateY(40px)' : 'scale(.9)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: 'cubic-bezier(.2,1.2,.4,1)' });
}

// ---------- events ----------
function asFor(t) { return t.dataset.as || undefined; }
document.addEventListener('click', async (e) => {
  if (e.target.classList?.contains('modal-bg') && S.modal) { S.modal = null; S.ask = null; renderModal(); return; }
  const t = e.target.closest('[data-act]');
  if (!t || t.disabled) return;
  const g = S.view?.game;
  switch (t.dataset.act) {
    case 'solo': startSolo(); break;
    case 'pass': startPass(); break;
    case 'passCount': setPassCount(Number(t.dataset.v)); render(); break;
    case 'passBots': S.passBots = Number(t.dataset.v); render(); break;
    case 'soloTotal': S.soloTotal = Number(t.dataset.v); render(); break;
    case 'soloLimit': S.soloLimit = Number(t.dataset.v); render(); break;
    case 'soloPot': S.soloPot = t.dataset.v === '1'; render(); break;
    case 'soloAnim': S.soloAnim = t.dataset.v === '1'; render(); break;
    case 'limitSet': act({ type: 'setting', key: 'limit', value: Number(t.dataset.v) }); break;
    case 'potSet': act({ type: 'setting', key: 'pot', value: t.dataset.v === '1' }); break;
    case 'animSet': act({ type: 'setting', key: 'anim', value: t.dataset.v === '1' }); break;
    case 'animToggle': { const on = !!g?.settings.fast; act({ type: 'setting', key: 'anim', value: on }); toast(on ? 'Animations on' : 'Animations off: fast moves'); break; }
    case 'create': createRoom(); break;
    case 'join': joinRoom(document.getElementById('joinCode').value); break;
    case 'joinInvite': joinRoom(t.dataset.code); break;
    case 'leave': {
      const go = () => { S.modal = null; S.ask = null; leaveRoom(); };
      if (S.view?.phase !== 'play') { go(); break; }
      const host = S.mode === 'host';
      ask({ icon: '🚪', title: 'Leave this game?', text: host ? 'You are hosting, so the next player takes over the table.' : S.mode === 'solo' ? 'This game ends when you leave.' : 'A bot plays for you until you come back.', yes: 'Leave', no: 'Stay', danger: true, onYes: go });
      break;
    }
    case 'askYes': { const q = S.ask; S.modal = null; S.ask = null; renderModal(); if (q && (!q.still || q.still())) q.onYes?.(); break; }
    case 'askNo': S.modal = null; S.ask = null; renderModal(); break;
    case 'share': S.modal = 'invite'; renderModal(); break;
    case 'shareNative': { const r = await shareLink(S.room.shareUrl(), 'Play Tycoon Town with me'); if (r === 'copied') toast('Link copied'); break; }
    case 'copy': toast((await copyText(S.room.shareUrl())) ? 'Link copied' : 'Could not copy'); break;
    case 'closeModal': S.modal = null; renderModal(); if (S.view?.game) updateHud(S.view); break;
    case 'rules': S.modal = 'rules'; renderModal(); break;
    case 'mute': setMuted(!muted); t.textContent = muted ? '🔇' : '🔊'; break;
    case 'addBot': act({ type: 'addBot' }); break;
    case 'total': act({ type: 'total', d: Number(t.dataset.d) }); break;
    case 'bots': act({ type: 'bots', d: Number(t.dataset.d) }); break;
    case 'removeSeat': act({ type: 'removeSeat', id: t.dataset.id }); break;
    case 'lobbyReady': act({ type: 'lobbyReady', on: t.dataset.v === '1' }); break;
    case 'start': act({ type: 'start' }); break;
    case 'again': S.modal = null; act({ type: 'again' }); break;
    case 'toLobby': act({ type: 'lobby' }); break;
    case 'showResult': S.resultShown = null; renderModal(); break;
    case 'hideResult': S.resultShown = 'hidden:' + g?.gid; renderModal(); break;
    case 'autoplay': {
      const me = g?.players.find((p) => p.id === S.view.you);
      if (!me) break;
      const on = !me.auto;
      me.auto = on;
      act({ type: 'autoplay', on });
      if (S.view) updateHud(S.view);
      toast(on ? 'Auto play on: a bot plays your turns' : 'Auto play off: you play', 2000);
      break;
    }
    // game actions
    case 'roll': t.disabled = true; act({ type: 'roll' }); break;
    case 'payJail': act({ type: 'payJail' }); break;
    case 'useCard': act({ type: 'useCard' }); break;
    case 'buy': t.disabled = true; act({ type: 'buy' }); break;
    case 'auctionIt': act({ type: 'auction' }); break;
    case 'endTurn': t.disabled = true; act({ type: 'endTurn' }); break;
    case 'bid': sfx.bid(); try { navigator.vibrate?.(12); } catch {} act({ type: 'bid', amt: Number(t.dataset.amt) }, asFor(t)); break;
    case 'passBid': act({ type: 'pass' }, asFor(t)); break;
    case 'bankrupt': {
      const dbt = g?.debts[0];
      if (!dbt) break;
      const as = asFor(t);
      const who = dbt.to >= 0 ? `<b>${esc(g.players[dbt.to].name)}</b>` : 'the bank';
      ask({ icon: '🏳️', title: 'Give up and go bankrupt?', text: `You owe ${money(dbt.amt)}. Everything you own goes to ${who}, and you are out of the game.`, yes: 'Go bankrupt', no: 'Keep playing', danger: true,
        still: () => S.view?.game?.debts?.[0]?.pi === dbt.pi && S.view.game.phase === 'debt', onYes: () => act({ type: 'bankrupt' }, as) });
      break;
    }
    case 'tradeYes': act({ type: 'tradeReply', ok: true }, asFor(t)); break;
    case 'tradeNo': act({ type: 'tradeReply', ok: false }, asFor(t)); break;
    case 'tradeCancel': act({ type: 'tradeCancel' }); break;
    case 'manage': S.modal = 'manage'; renderModal(); break;
    case 'mBuild': act({ type: 'build', sp: Number(t.dataset.sp) }); break;
    case 'mSell': act({ type: 'sell', sp: Number(t.dataset.sp) }); break;
    case 'mMort': act({ type: 'mortgage', sp: Number(t.dataset.sp) }); break;
    case 'mUnmort': act({ type: 'unmortgage', sp: Number(t.dataset.sp) }); break;
    case 'tradeOpen': S.tb = null; S.modal = 'trade'; renderModal(); break;
    case 'tbTo': S.tb = { to: Number(t.dataset.v), give: { props: [], cash: 0, cards: 0 }, get: { props: [], cash: 0, cards: 0 } }; renderModal(); break;
    case 'tbProp': { const s = S.tb[t.dataset.side], i = Number(t.dataset.sp); s.props = s.props.includes(i) ? s.props.filter((x) => x !== i) : [...s.props, i]; renderModal(); break; }
    case 'tbCash': { const s = S.tb[t.dataset.side]; const me = myIndex(S.view); const pi = t.dataset.side === 'give' ? me : S.tb.to; s.cash = Math.max(0, Math.min(g.players[pi].cash, s.cash + Number(t.dataset.d))); renderModal(); break; }
    case 'tbCard': { const s = S.tb[t.dataset.side]; const me = myIndex(S.view); const pi = t.dataset.side === 'give' ? me : S.tb.to; s.cards = (s.cards + 1) % (g.players[pi].cards.length + 1); renderModal(); break; }
    case 'tbSend': { const tb = S.tb; S.modal = null; renderModal(); act({ type: 'trade', to: tb.to, give: tb.give, get: tb.get }); break; }
    case 'deed': S.modal = 'deed:' + t.dataset.sp; renderModal(); break;
    case 'pinfo': S.modal = 'pinfo:' + t.dataset.pi; renderModal(); break;
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'joinCode') joinRoom(e.target.value);
  if (e.key === 'Escape' && S.modal) { S.modal = null; S.ask = null; renderModal(); return; }
  if ((e.key === ' ' || e.key === 'Enter') && S.screen === 'game' && !S.modal && !e.target.closest('input,select,button')) {
    const b = document.querySelector('#acts .abtn.main:not(:disabled)');
    if (b) { e.preventDefault(); b.click(); }
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'name') { S.name = e.target.value.trim().slice(0, 16); localStorage.setItem(NAME_KEY, S.name); }
  const pi = e.target.dataset?.passName;
  if (pi != null) { S.passNames[Number(pi)] = e.target.value.slice(0, 16); localStorage.setItem(PASS_KEY, JSON.stringify(S.passNames)); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && S.qLen) { S.skip = true; stopAnims(); } });
window.addEventListener('beforeunload', (e) => { if (S.mode === 'host' && !S.room?.navigating && S.hs?.phase === 'play') { e.preventDefault(); e.returnValue = ''; } });

// ---------- boot ----------
render();
const inviteCode = normalizeCode(new URLSearchParams(location.search).get('room'));
if (inviteCode && S.name) joinRoom(inviteCode);
window.__ty = S;
S.dbg = { changed, hostAction };
