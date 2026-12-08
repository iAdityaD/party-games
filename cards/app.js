import * as E from './engine.js';
import { Room, getClientId, normalizeCode } from '../shared/net.js';
import { shareLink, copyText, qrSvg, keepAwake } from '../shared/share.js';

const GAME = 'cards';
const SAVE_KEY = 'pg_cards_host';
const NAME_KEY = 'pg_name';
const BOT_NAMES = ['Pixel', 'Nova', 'Biscuit', 'Turbo', 'Mango', 'Echo', 'Waffle', 'Comet', 'Juno', 'Ziggy'];
const AV_COLORS = ['#ff5a36', '#2f80ff', '#2bb673', '#e0a400', '#7c5cff', '#ff4d9d', '#00b3c7', '#9a6b3f'];
const GLYPH = { skip: '⊘', rev: '⇄', d2: '+2', wild: '✦', d4: '+4' };
const FELT = { ember: '#ff5a36', tide: '#2f80ff', moss: '#2bb673', sun: '#ffc21a' };
const AWAY_AUTOPLAY_MS = 15000;

const $app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const S = {
  myId: getClientId(),
  name: localStorage.getItem(NAME_KEY) || '',
  mode: null,        // 'solo' | 'host' | 'client'
  room: null,
  hs: null,          // host-side state (solo + host)
  view: null,        // what we render
  status: { level: 'ok', text: '' },
  screen: 'menu',
  lastChange: 0,
  catchTried: -1,
  offlineSince: {},
  prevTurn: null,
  prevHandIds: new Set(),
  prevTopId: null,
  modal: null,
  pendingWild: null,
  joinError: '',
  busy: false,
};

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
function cardHtml(c, cls = '') {
  const g = GLYPH[c.v] || c.v;
  return `<div class="card c-${c.c} ${cls}" data-id="${esc(c.id)}" aria-label="${esc(E.cardLabel(c))}"><span class="corner tl">${g}</span><span class="gem"><span>${g}</span></span><span class="corner br">${g}</span></div>`;
}
const backHtml = (cls = '') => `<div class="card back ${cls}"><span class="gem"><span>CC</span></span></div>`;
const avColor = (i) => AV_COLORS[i % AV_COLORS.length];

// ---------- host-side state ----------
function freshHostState(code) {
  return { code, epoch: 0, phase: 'lobby', seats: [{ id: S.myId, name: S.name }], settings: { stacking: true }, game: null, hostId: S.myId };
}
function isOnline(id) {
  if (id === S.myId) return true;
  if (S.mode === 'solo') return true;
  return !!S.room?.members.get(id)?.connected;
}
function makeView(cid) {
  const hs = S.hs;
  return {
    code: hs.code,
    phase: hs.phase,
    hostId: S.myId,
    you: cid,
    settings: hs.settings,
    seats: hs.seats.map((s) => ({ id: s.id, name: s.name, bot: !!s.bot, online: s.bot ? true : isOnline(s.id) })),
    game: hs.game ? E.viewFor(hs.game, cid) : null,
  };
}
function persist() {
  if (S.mode !== 'host') return;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ code: S.hs.code, epoch: S.room?.epoch || 0, hs: S.hs, at: Date.now() })); } catch {}
}
function changed() {
  S.lastChange = Date.now();
  persist();
  S.room?.broadcast();
  S.view = makeView(S.myId);
  render();
}
function botName() {
  const used = new Set(S.hs.seats.map((s) => s.name));
  return BOT_NAMES.find((n) => !used.has(n)) || 'Bot ' + (S.hs.seats.length + 1);
}

function hostAction(cid, a) {
  const hs = S.hs;
  if (!hs || !a || typeof a !== 'object') return;
  const isHost = cid === S.myId;
  switch (a.type) {
    case 'addBot':
      if (!isHost || hs.phase !== 'lobby' || hs.seats.length >= E.MAX_PLAYERS) return;
      hs.seats.push({ id: 'bot' + Math.random().toString(36).slice(2, 8), name: botName(), bot: true });
      return changed();
    case 'removeSeat':
      if (!isHost || hs.phase !== 'lobby' || a.id === S.myId) return;
      hs.seats = hs.seats.filter((s) => s.id !== a.id);
      return changed();
    case 'setting':
      if (!isHost || hs.phase !== 'lobby') return;
      if (a.key === 'stacking') hs.settings.stacking = !!a.value;
      return changed();
    case 'start':
    case 'again': {
      if (!isHost || hs.seats.length < 2) return;
      hs.game = E.newGame(hs.seats, hs.settings);
      hs.phase = 'play';
      S.catchTried = -1;
      return changed();
    }
    case 'lobby':
      if (!isHost) return;
      hs.phase = 'lobby';
      hs.game = null;
      return changed();
    case 'rename': {
      const seat = hs.seats.find((s) => s.id === cid);
      if (seat) { seat.name = String(a.name || '').slice(0, 16) || seat.name; changed(); }
      return;
    }
    default: {
      if (!hs.game || hs.phase !== 'play') return;
      const r = E.apply(hs.game, cid, a);
      if (!r.ok) { if (isHost) toast(r.error); return; }
      if (hs.game.phase === 'over') hs.phase = 'over';
      changed();
    }
  }
}

function onJoin(cid, name) {
  const hs = S.hs;
  delete S.offlineSince[cid];
  const seat = hs.seats.find((s) => s.id === cid);
  if (seat) {
    seat.name = name;
    if (hs.game) { const p = hs.game.players.find((p) => p.id === cid); if (p) p.name = name; }
  } else if (hs.phase === 'lobby') {
    if (hs.seats.length >= E.MAX_PLAYERS) {
      const bi = hs.seats.findIndex((s) => s.bot);
      if (bi >= 0) hs.seats.splice(bi, 1); else return;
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
  S.view = makeView(S.myId);
  render();
}
function canJoin(cid) {
  const hs = S.hs;
  if (!hs) return false;
  if (hs.seats.some((s) => s.id === cid)) return true;
  if (hs.phase !== 'lobby') return true; // can watch
  return hs.seats.length < E.MAX_PLAYERS || hs.seats.some((s) => s.bot);
}

// Bots, auto-play for players who are away, and bots catching missed CLASH! calls.
setInterval(() => {
  if ((S.mode !== 'host' && S.mode !== 'solo') || !S.hs?.game || S.hs.phase !== 'play') return;
  const g = S.hs.game;
  const now = Date.now();
  const cur = E.current(g);
  let due = Infinity;
  if (cur.bot) due = S.lastChange + 850 + Math.random() * 500;
  else if (!isOnline(cur.id)) due = Math.max(g.turnStartedAt || 0, S.offlineSince[cur.id] || 0) + AWAY_AUTOPLAY_MS;
  if (now >= due) {
    const r = E.apply(g, cur.id, E.botMove(g, cur.id));
    if (r.ok) { if (!cur.bot) g.log.push({ n: ++g.seq, text: `(${cur.name} is away, so a bot moved for them.)` }); if (g.phase === 'over') S.hs.phase = 'over'; changed(); }
    return;
  }
  if (g.catchable && S.catchTried !== g.seq) {
    const target = g.players.find((p) => p.id === g.catchable);
    const bot = g.players.find((p) => p.bot && p.id !== g.catchable);
    if (target && bot && now - S.lastChange > 1600) {
      S.catchTried = g.seq;
      if (Math.random() < 0.55) { E.apply(g, bot.id, { type: 'catch' }); changed(); }
    }
  }
}, 250);

// ---------- starting / joining ----------
function requireName() {
  const el = document.getElementById('name');
  const n = (el ? el.value : S.name).trim().slice(0, 16);
  if (!n) { toast('Enter your name first'); el?.focus(); return null; }
  S.name = n;
  localStorage.setItem(NAME_KEY, n);
  return n;
}

function startSolo(bots) {
  if (!requireName()) return;
  leaveRoom(false);
  S.mode = 'solo';
  S.hs = freshHostState('SOLO');
  for (let i = 0; i < bots; i++) S.hs.seats.push({ id: 'bot' + i, name: botName(), bot: true });
  hostAction(S.myId, { type: 'start' });
  keepAwake(true);
}

const roomHandlers = {
  onAction: (cid, a) => hostAction(cid, a),
  getView: (cid) => makeView(cid),
  exportState: () => S.hs,
  onJoin, onLeave, canJoin,
  onState: (view) => { S.view = view; render(); },
  onStatus: (st) => { S.status = st; renderStatus(); },
  onReject: (reason) => { toast(reason, 4000); leaveRoom(); },
  onPromote: (state) => {
    S.mode = 'host';
    S.hs = state;
    S.hs.hostId = S.myId;
    const now = Date.now();
    for (const s of S.hs.seats) if (!s.bot && s.id !== S.myId) S.offlineSince[s.id] = now;
    toast('The host left, so you are the host now.', 3500);
    changed();
  },
  onDemote: () => {
    S.mode = 'client';
    S.hs = null;
    localStorage.removeItem(SAVE_KEY);
    toast('Another player took over hosting while you were away. You are back in as a player.', 4000);
  },
  onRole: () => renderStatus(),
};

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
    toast('Could not create a room: ' + (e.message || e.type || e), 4000);
  } finally { S.busy = false; render(); }
}

async function joinRoom(code) {
  code = normalizeCode(code);
  if (!code) { toast('Enter a room code'); return; }
  if (!requireName() || S.busy) return;
  S.busy = true; S.joinError = ''; render();
  try {
    leaveRoom(false);
    const saved = loadSave();
    let room;
    if (saved && saved.code === code) {
      room = await Room.resume({ game: GAME, code, name: S.name, epoch: saved.epoch, handlers: roomHandlers });
      if (room.role === 'host') { S.hs = saved.hs; S.hs.hostId = S.myId; const now = Date.now(); for (const s of S.hs.seats) if (!s.bot && s.id !== S.myId) S.offlineSince[s.id] = now; }
      else localStorage.removeItem(SAVE_KEY);
    } else {
      room = await Room.join({ game: GAME, code, name: S.name, handlers: roomHandlers });
    }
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

function loadSave() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    if (s && Date.now() - s.at < 3 * 3600e3) return s;
  } catch {}
  return null;
}

function leaveRoom(goMenu = true) {
  if (S.room) { try { S.room.close(); } catch {} }
  if (goMenu && S.mode === 'host') localStorage.removeItem(SAVE_KEY);
  S.room = null;
  if (goMenu) {
    S.mode = null; S.hs = null; S.view = null; S.modal = null;
    setUrlRoom(null);
    keepAwake(false);
    render();
  }
}

function act(a) {
  if (S.mode === 'solo') hostAction(S.myId, a);
  else S.room?.send(a);
}

// ---------- rendering ----------
function renderStatus() {
  const el = document.getElementById('status');
  if (!el) return;
  if (S.mode === 'solo' || !S.room) { el.innerHTML = ''; return; }
  const st = S.status || {};
  const role = S.mode === 'host' ? 'Host · ' : '';
  el.innerHTML = `<span class="pill ${st.level || ''}"><span class="dot"></span>${esc(role + (st.text || ''))}</span>`;
}

function header(extra = '') {
  return `<header class="bar">
    ${S.mode ? `<button class="btn small ghost" data-act="leave" aria-label="Leave">✕</button>` : `<a class="btn small ghost" href="../" aria-label="All games">←</a>`}
    <span class="title">Color Clash</span>
    <span class="grow"></span>
    <span id="status"></span>
    ${extra}
  </header>`;
}

function render() {
  const v = S.view;
  let screen = 'menu';
  if (S.mode && v) screen = v.phase === 'lobby' ? 'lobby' : 'game';
  else if (S.mode) screen = 'connecting';
  const keepScroll = document.querySelector('.hand')?.scrollLeft || 0;
  if (screen === 'menu') $app.innerHTML = header() + menuHtml();
  else if (screen === 'connecting') $app.innerHTML = header() + `<div class="screen" style="justify-content:center;text-align:center"><p class="muted">Connecting to room…</p></div>`;
  else if (screen === 'lobby') $app.innerHTML = header(shareBtn()) + lobbyHtml(v);
  else $app.innerHTML = header(S.mode === 'solo' ? '' : shareBtn()) + gameHtml(v);
  S.screen = screen;
  const hand = document.querySelector('.hand');
  if (hand) hand.scrollLeft = keepScroll;
  renderStatus();
  renderModal();
}
const shareBtn = () => `<button class="btn small" data-act="share" aria-label="Invite players">Invite</button>`;

function menuHtml() {
  const params = new URLSearchParams(location.search);
  const code = normalizeCode(params.get('room'));
  const fan = [
    { c: 'ember', v: '7' }, { c: 'tide', v: 'rev' }, { c: 'wild', v: 'wild' }, { c: 'moss', v: 'd2' }, { c: 'sun', v: 'skip' },
  ].map((c, i) => cardHtml({ ...c, id: 'f' + i }).replace('class="card', `style="transform:translateX(-50%) rotate(${(i - 2) * 14}deg)" class="card`)).join('');
  return `<div class="screen">
    <div class="hero"><div class="fan">${fan}</div><h1>Color <b>Clash</b></h1><p class="muted" style="margin:6px 0 0">Match colors. Clash cards. Be first to empty your hand.</p></div>
    <div class="panel col">
      <label class="muted" for="name" style="font-weight:700">Your name</label>
      <input class="field" id="name" maxlength="16" placeholder="e.g. Sunny" value="${esc(S.name)}" autocomplete="nickname">
    </div>
    ${code ? `<div class="panel col"><h3 style="margin:0">You're invited to room <span style="letter-spacing:.12em">${esc(code)}</span></h3>
      <button class="btn primary" data-act="joinInvite" data-code="${esc(code)}" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Joining…' : 'Join game'}</button>
      ${S.joinError ? `<p class="muted" style="margin:0">${esc(S.joinError)}</p>` : ''}</div>` : ''}
    <div class="menu-grid">
      <div class="panel col">
        <h3 style="margin:0">Play with friends</h3>
        <p class="muted" style="margin:0">Create a room and share the link or QR code. 2 to 8 players, and bots can fill empty seats.</p>
        <button class="btn primary" data-act="create" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Opening room…' : 'Create room'}</button>
        <div class="row"><input class="field" id="joinCode" placeholder="ROOM CODE" maxlength="8" autocapitalize="characters" style="text-transform:uppercase;letter-spacing:.15em;font-weight:800"><button class="btn" data-act="join" ${S.busy ? 'disabled' : ''}>Join</button></div>
      </div>
      <div class="panel col">
        <h3 style="margin:0">Play solo</h3>
        <p class="muted" style="margin:0">Practice against bots on this device.</p>
        <div class="row"><label for="bots" class="muted">Bots</label><select class="field" id="bots" style="width:auto">${[1, 2, 3, 4, 5, 6, 7].map((n) => `<option ${n === 3 ? 'selected' : ''}>${n}</option>`).join('')}</select>
        <button class="btn violet grow" data-act="solo">Play vs bots</button></div>
      </div>
    </div>
    <details class="panel rules"><summary>How to play</summary>
      <ul>
        <li>Everyone starts with 7 cards. On your turn, play a card that matches the top card's <b>color</b> or <b>symbol</b>.</li>
        <li>Can't play? Tap the deck to draw one. If it fits you may play it, otherwise your turn passes.</li>
        <li><b>⊘ Skip</b>: the next player misses a turn. <b>⇄ Reverse</b>: changes direction. <b>+2</b>: the next player draws 2.</li>
        <li><b>✦ Wild</b>: play on anything and choose the color. <b>+4 Wild</b>: choose the color, and the next player draws 4.</li>
        <li><b>Stacking</b> (optional): answer a +2 with a +2 or +4, or a +4 with a +4, to pass the total along.</li>
        <li>Down to 2 cards? Tap <b>CLASH!</b> before you play your second-last card. If you forget, anyone can tap <b>Catch</b> and you draw 2.</li>
        <li>First to play their last card wins.</li>
      </ul>
    </details>
  </div>`;
}

function lobbyHtml(v) {
  const isHost = S.mode === 'host';
  const url = S.room ? S.room.shareUrl() : '';
  const seats = v.seats.map((s, i) => `<div class="seat"><span class="av" style="background:${avColor(i)}">${esc(s.name[0] || '?').toUpperCase()}</span>
      <span class="nm">${esc(s.name)}${s.id === v.you ? ' <span class="muted">(you)</span>' : ''}</span>
      ${s.id === v.hostId ? '<span class="tag host">HOST</span>' : ''}${s.bot ? '<span class="tag">BOT</span>' : ''}${!s.online ? '<span class="tag off">OFFLINE</span>' : ''}
      ${isHost && s.id !== v.you ? `<button class="btn small ghost" data-act="removeSeat" data-id="${esc(s.id)}" aria-label="Remove">✕</button>` : ''}</div>`).join('');
  return `<div class="screen lobby">
    <div class="panel col" style="text-align:center">
      <div class="muted" style="font-weight:700">Room code</div>
      <div class="code-big">${esc(v.code)}</div>
      <div class="qr">${url ? qrSvg(url) : ''}</div>
      <div class="row" style="justify-content:center;flex-wrap:wrap"><button class="btn primary" data-act="shareNative">Share invite</button><button class="btn" data-act="copy">Copy link</button></div>
      <p class="muted" style="margin:0;font-size:14px">Friends can scan the code or open the link. You can switch apps to share. The room stays open, and everyone reconnects when you come back.</p>
    </div>
    <div class="panel col">
      <div class="row"><h3 style="margin:0" class="grow">Players (${v.seats.length}/${E.MAX_PLAYERS})</h3>
        ${isHost && v.seats.length < E.MAX_PLAYERS ? '<button class="btn small" data-act="addBot">+ Add bot</button>' : ''}</div>
      <div class="col" style="gap:8px">${seats}</div>
      ${isHost ? `<label class="switch"><span><b>Stacking</b><br><span class="muted" style="font-size:14px">Answer +2 with +2/+4 to pass it on</span></span><input type="checkbox" data-act="stacking" ${v.settings.stacking ? 'checked' : ''}></label>
        <button class="btn primary" data-act="start" ${v.seats.length < 2 ? 'disabled' : ''}>${v.seats.length < 2 ? 'Waiting for players… (or add a bot)' : 'Start game'}</button>`
      : `<p class="muted" style="text-align:center;margin:6px 0">Waiting for the host to start…</p>`}
    </div>
  </div>`;
}

function gameHtml(v) {
  const g = v.game;
  if (!g) return '<div class="screen"></div>';
  const meIdx = g.players.findIndex((p) => p.id === v.you);
  const seatsOnline = Object.fromEntries(v.seats.map((s) => [s.id, s.online]));
  // Opponents in turn order starting after me.
  const n = g.players.length;
  const order = [];
  for (let k = 1; k <= n; k++) order.push(g.players[((meIdx < 0 ? -1 : meIdx) + k + n) % n]);
  const turnP = g.players.find((p) => p.id === g.turn);
  const myTurn = g.turn === v.you && g.phase === 'play';
  const opps = order.filter((p) => p.id !== v.you).map((p) => {
    const i = g.players.indexOf(p);
    return `<div class="opp ${p.id === g.turn ? 'turn' : ''}" style="--glow:${avColor(i)}">
      <div class="nm"><span style="color:${avColor(i)}">●</span> ${esc(p.name)}</div>
      <div class="cnt"><span class="mini-back"></span><b style="color:var(--ink)">${p.count}</b>${p.bot ? '<span class="tag">BOT</span>' : ''}${seatsOnline[p.id] === false ? '<span class="tag off">AWAY</span>' : ''}${p.clash && p.count <= 2 ? '<span class="badge-clash">CLASH</span>' : ''}</div>
    </div>`;
  }).join('');

  const fresh = g.top.id !== S.prevTopId;
  S.prevTopId = g.top.id;
  const canDraw = myTurn && !g.drew;
  const felt = FELT[g.color] || '#7c5cff';
  let banner = '';
  if (g.phase === 'play') {
    if (myTurn) banner = g.pending ? `Your turn: stack a card or take +${g.pending}` : g.drew ? 'Play the card you drew, or pass' : 'Your turn';
    else banner = `${esc(turnP?.name)}'s turn${g.pending ? ` (+${g.pending} pending)` : ''}`;
  }

  const me = meIdx >= 0 ? g.players[meIdx] : null;
  const hand = g.hand || [];
  const playable = new Set(g.playable);
  const newIds = hand.filter((c) => S.prevHandIds.size && !S.prevHandIds.has(c.id)).map((c) => c.id);
  S.prevHandIds = new Set(hand.map((c) => c.id));
  if (myTurn && S.prevTurn !== v.you) { try { navigator.vibrate?.(60); } catch {} }
  S.prevTurn = g.turn;

  const btns = [];
  if (myTurn && g.pending) btns.push(`<button class="btn primary" data-act="draw">Take +${g.pending}</button>`);
  if (myTurn && g.drew) btns.push(`<button class="btn" data-act="pass">Pass</button>`);
  if (me && hand.length <= 2 && hand.length > 0 && !me.clash && g.phase === 'play') btns.push(`<button class="btn clash" data-act="clash">CLASH!</button>`);
  if (g.catchable) { const t = g.players.find((p) => p.id === g.catchable); btns.push(`<button class="btn catch" data-act="catch">Catch ${esc(t?.name)}! (+2)</button>`); }
  if (g.vulnerable) btns.push(`<button class="btn clash" data-act="clash">Call CLASH! now</button>`);

  const handHtml = hand.map((c) => {
    const ok = myTurn && playable.has(c.id);
    return cardHtml(c, `${ok ? 'ok' : myTurn ? 'dim' : ''} ${newIds.includes(c.id) ? 'new' : ''}`);
  }).join('');

  return `<div class="screen" style="gap:10px">
    <div class="opps">${opps}</div>
    <div class="table">
      <div class="felt" style="--felt:${felt}">
        <div class="dir ${g.dir < 0 ? 'ccw' : ''}"></div>
        <button class="drawbtn pile ${canDraw ? 'can' : ''}" data-act="${canDraw ? 'draw' : ''}" ${canDraw ? '' : 'disabled'} aria-label="Draw a card">${backHtml()}${backHtml()}${backHtml()}</button>
        <div class="discard">${cardHtml(g.top, fresh ? 'fresh' : '')}</div>
        ${g.pending ? `<div class="pending">+${g.pending}</div>` : ''}
        <div class="colorchip">${g.dir < 0 ? '↺' : '↻'} Color: <b style="color:${felt}">${E.COLOR_NAMES[g.color]}</b> · Deck ${g.deckCount}</div>
      </div>
    </div>
    <div class="banner ${myTurn ? 'mine' : ''}" style="--felt:${felt}">${banner}</div>
    <div class="actions">${btns.join('')}</div>
    ${me ? `<div class="hand-wrap"><div class="hand ${myTurn ? '' : 'notturn'} ${hand.length > 7 ? 'tight' : ''}">${handHtml}</div></div>` : `<p class="muted" style="text-align:center">You're watching this round. You'll get a seat in the next one.</p>`}
    <div class="loglist">${g.log.slice(-2).map((l) => `<div>${esc(l.text)}</div>`).join('')}</div>
  </div>`;
}

function renderModal() {
  document.querySelector('.modal-bg')?.remove();
  document.querySelector('.confetti')?.remove();
  const v = S.view;
  let html = '';
  if (S.pendingWild) {
    html = `<div class="modal panel col"><h3 style="margin:0;text-align:center">Choose a color</h3><div class="picker">
      ${E.COLORS.map((c) => `<button class="c-${c}" data-act="pickColor" data-color="${c}">${E.COLOR_NAMES[c]}</button>`).join('')}</div>
      <button class="btn ghost" data-act="cancelWild">Cancel</button></div>`;
  } else if (S.modal === 'invite' && S.room) {
    const url = S.room.shareUrl();
    html = `<div class="modal panel col" style="text-align:center"><div class="muted" style="font-weight:700">Room code</div><div class="code-big">${esc(S.room.code)}</div>
      <div class="qr">${qrSvg(url)}</div>
      <div class="row" style="justify-content:center"><button class="btn primary" data-act="shareNative">Share</button><button class="btn" data-act="copy">Copy link</button></div>
      <button class="btn ghost" data-act="closeModal">Close</button></div>`;
  } else if (v?.game && v.phase === 'over') {
    const w = v.game.players.find((p) => p.id === v.game.winner);
    const mine = v.game.winner === v.you;
    const isHost = S.mode === 'host' || S.mode === 'solo';
    const standings = v.game.players.slice().sort((a, b) => a.count - b.count)
      .map((p) => `<div class="row"><span class="grow">${esc(p.name)}${p.id === v.you ? ' (you)' : ''}</span><b>${p.count} left</b></div>`).join('');
    html = `<div class="modal panel col winner"><div style="text-align:center;font-size:44px">${mine ? '🏆' : '✦'}</div>
      <h2>${mine ? 'You win!' : `${esc(w?.name)} wins!`}</h2>
      <div class="col" style="gap:6px">${standings}</div>
      ${isHost ? `<button class="btn primary" data-act="again">Play again</button>${S.mode === 'host' ? '<button class="btn" data-act="toLobby">Back to lobby</button>' : ''}` : '<p class="muted" style="text-align:center;margin:0">Waiting for the host to start the next round…</p>'}
      <button class="btn ghost" data-act="leave">Leave</button></div>`;
    if (mine) confetti(v.game.lastPlay?.n);
  }
  if (!html) return;
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = html;
  document.body.appendChild(bg);
}

function confetti(key) {
  if (S._confettiFor === key) return;
  S._confettiFor = key;
  const c = document.createElement('div');
  c.className = 'confetti';
  const cols = Object.values(FELT);
  for (let i = 0; i < 70; i++) {
    const p = document.createElement('i');
    p.style.left = Math.random() * 100 + 'vw';
    p.style.background = cols[i % 4];
    p.style.animationDuration = 1.8 + Math.random() * 2 + 's';
    p.style.animationDelay = Math.random() * .6 + 's';
    c.appendChild(p);
  }
  document.body.appendChild(c);
  setTimeout(() => c.remove(), 5000);
}

// ---------- events ----------
document.addEventListener('click', async (e) => {
  const cardEl = e.target.closest('.hand .card.ok');
  if (cardEl) {
    const id = cardEl.dataset.id;
    const card = S.view?.game?.hand?.find((c) => c.id === id);
    if (!card) return;
    if (card.c === 'wild') { S.pendingWild = id; renderModal(); return; }
    act({ type: 'play', cardId: id });
    return;
  }
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const a = t.dataset.act;
  switch (a) {
    case 'solo': startSolo(Number(document.getElementById('bots').value) || 3); break;
    case 'create': createRoom(); break;
    case 'join': joinRoom(document.getElementById('joinCode').value); break;
    case 'joinInvite': joinRoom(t.dataset.code); break;
    case 'leave': if (S.mode !== 'solo' && S.view?.phase === 'play' && !confirmLeave()) return; leaveRoom(); break;
    case 'share': S.modal = 'invite'; renderModal(); break;
    case 'shareNative': { const r = await shareLink(S.room.shareUrl(), 'Play Color Clash with me'); if (r === 'copied') toast('Link copied'); break; }
    case 'copy': toast((await copyText(S.room.shareUrl())) ? 'Link copied' : 'Could not copy'); break;
    case 'closeModal': S.modal = null; renderModal(); break;
    case 'addBot': act({ type: 'addBot' }); break;
    case 'removeSeat': act({ type: 'removeSeat', id: t.dataset.id }); break;
    case 'start': act({ type: 'start' }); break;
    case 'again': act({ type: 'again' }); break;
    case 'toLobby': act({ type: 'lobby' }); break;
    case 'draw': act({ type: 'draw' }); break;
    case 'pass': act({ type: 'pass' }); break;
    case 'clash': act({ type: 'clash' }); break;
    case 'catch': act({ type: 'catch' }); break;
    case 'pickColor': { const id = S.pendingWild; S.pendingWild = null; renderModal(); act({ type: 'play', cardId: id, color: t.dataset.color }); break; }
    case 'cancelWild': S.pendingWild = null; renderModal(); break;
  }
});
document.addEventListener('change', (e) => {
  if (e.target.matches('[data-act="stacking"]')) act({ type: 'setting', key: 'stacking', value: e.target.checked });
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'joinCode') joinRoom(e.target.value);
  if (e.target.id === 'name') { S.name = e.target.value.trim(); localStorage.setItem(NAME_KEY, S.name); }
});
document.addEventListener('input', (e) => { if (e.target.id === 'name') { S.name = e.target.value.trim().slice(0, 16); localStorage.setItem(NAME_KEY, S.name); } });
function confirmLeave() { return window.confirm('Leave this game?'); }

// Host: warn before closing the tab mid-game.
window.addEventListener('beforeunload', (e) => {
  if (S.mode === 'host' && S.hs?.phase === 'play') { e.preventDefault(); e.returnValue = ''; }
});

// ---------- boot ----------
render();
const inviteCode = normalizeCode(new URLSearchParams(location.search).get('room'));
if (inviteCode && S.name) joinRoom(inviteCode);
window.__cc = S; // handy for debugging
