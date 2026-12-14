import * as E from './engine.js';
import { Room, getClientId, normalizeCode } from '../shared/net.js';
import { shareLink, copyText, qrSvg, keepAwake } from '../shared/share.js';
import { celebrate, winnerNameHtml } from '../shared/celebrate.js';

const GAME = 'cards';
const SAVE_KEY = 'pg_cards_host';
const NAME_KEY = 'pg_name';
const BOT_NAMES = ['Pixel', 'Nova', 'Biscuit', 'Turbo', 'Mango', 'Echo', 'Waffle', 'Comet', 'Juno', 'Ziggy'];
const AV_COLORS = ['#ff5a36', '#2f80ff', '#2bb673', '#e0a400', '#7c5cff', '#ff4d9d', '#00b3c7', '#9a6b3f'];
const GLYPH = { skip: '⊘', rev: '⇄', d2: '+2', wild: '✦', d4: '+4' };
const FELT = { ember: '#ff5a36', tide: '#2f80ff', moss: '#2bb673', sun: '#ffc21a' };
const RULES_HTML = `<ul>
        <li>Everyone starts with 7 cards. On your turn, play a card that matches the top card's <b>color</b> or <b>symbol</b>.</li>
        <li>Can't play? Tap the deck to draw one. If it fits you may play it, otherwise your turn passes.</li>
        <li><b>⊘ Skip</b>: the next player misses a turn. <b>⇄ Reverse</b>: changes direction. <b>+2</b>: the next player draws 2.</li>
        <li><b>✦ Wild</b>: play on anything and choose the color. <b>+4 Wild</b>: choose the color, and the next player draws 4.</li>
        <li><b>Stacking</b> (on by default): answer a +2 with another +2, or a +4 with another +4, to pass the growing total to the next player.</li>
        <li>You have <b>30 seconds</b> per turn. If time runs out, you draw a card (or take the stacked cards) and your turn passes.</li>
        <li>Down to your <b>last card</b>? Press <b>CLASH!</b> within 5 seconds (or press it early, at 2 cards). Miss it and you draw 2.</li>
        <li>First to play their last card wins.</li>
      </ul>`;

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
  anim: null,
  soloTotal: 4,
  underCard: null,
  lastPlayRect: null,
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
  return { code, epoch: 0, phase: 'lobby', seats: [{ id: S.myId, name: S.name }], settings: { stacking: true, total: 4 }, game: null, hostId: S.myId };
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
    if (hs.game) { const p = hs.game.players.find((p) => p.id === cid); if (p) p.name = name; }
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

// Bots (with a 1.5-2s pause so humans can follow), the 30s turn timer,
// players who are away, and the 5s CLASH! window.
setInterval(() => {
  if ((S.mode !== 'host' && S.mode !== 'solo') || !S.hs?.game || S.hs.phase !== 'play') return;
  const g = S.hs.game;
  const now = Date.now();
  // Last-card window.
  if (g.catchable) {
    const t = g.players.find((p) => p.id === g.catchable);
    if (now >= g.catchAt) { E.clashPenalty(g); changed(); return; }
    if (t?.bot && S.botClashFor !== g.catchAt && now > g.catchAt - E.CLASH_MS + 1200) {
      S.botClashFor = g.catchAt;
      if (Math.random() < 0.75) { E.apply(g, t.id, { type: 'clash' }); changed(); return; }
    }
  }
  const cur = E.current(g);
  // Bots, and players who are away (a bot plays for them so nobody waits).
  const away = !cur.bot && !isOnline(cur.id);
  if (cur.bot || away) {
    if (!S.botDelay || S.botDelayFor !== S.lastChange) { S.botDelayFor = S.lastChange; S.botDelay = 1500 + Math.random() * 600; }
    if (now >= S.lastChange + S.botDelay) {
      const r = E.apply(g, cur.id, E.botMove(g, cur.id));
      if (r.ok) {
        if (away) { g.log.push({ n: ++g.seq, text: `(${cur.name} is away, so a bot moved for them.)` }); g.flash = { n: g.seq, text: `${cur.name} is away`, kind: 'timeout' }; }
        if (g.phase === 'over') S.hs.phase = 'over';
        changed();
      } else if (away && now - (g.turnStartedAt || now) >= E.TURN_MS) {
        E.timeoutTurn(g);
        if (g.phase === 'over') S.hs.phase = 'over';
        changed();
      }
    }
    return;
  }
  if (now - (g.turnStartedAt || now) >= E.TURN_MS) {
    if (!isOnline(cur.id)) {
      const r = E.apply(g, cur.id, E.botMove(g, cur.id));
      if (r.ok) { g.log.push({ n: ++g.seq, text: `(${cur.name} is away, so a bot moved for them.)` }); g.flash = { n: g.seq, text: `${cur.name} is away`, kind: 'timeout' }; }
    } else {
      E.timeoutTurn(g);
    }
    if (g.phase === 'over') S.hs.phase = 'over';
    changed();
  }
}, 200);

// Countdown display (turn timer + CLASH! window), updated without re-rendering.
setInterval(() => {
  const now = Date.now();
  const tLeft = Math.max(0, (S.turnDeadline || 0) - now);
  const frac = tLeft / E.TURN_MS;
  document.querySelectorAll('[data-timer]').forEach((el) => {
    const tv = frac.toFixed(2);
    if (el.style.getPropertyValue('--t') !== tv) el.style.setProperty('--t', tv);
    el.classList.toggle('low', tLeft < 8000);
    const lab = el.querySelector('.tlabel');
    if (lab) lab.textContent = Math.ceil(tLeft / 1000) + 's';
  });
  const cb = document.querySelector('.clashbtn.danger small');
  if (cb) cb.textContent = `${Math.max(0, Math.ceil(((S.clashDeadline || 0) - now) / 1000))}s left!`;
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
  onPromote: (state, o) => {
    S.mode = 'host';
    S.hs = state;
    S.hs.hostId = S.myId;
    const now = Date.now();
    for (const s of S.hs.seats) if (!s.bot && s.id !== S.myId) S.offlineSince[s.id] = now;
    if (!o?.resumed) toast('The host left, so you are the host now.', 3500);
    changed();
  },
  onDemote: () => {
    S.mode = 'client';
    S.hs = null;
    localStorage.removeItem(SAVE_KEY);
    toast('Another player took over hosting while you were away. You are back in as a player.', 4000);
  },
  onFresh: (code) => { S.mode = 'host'; S.hs = freshHostState(code); },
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
    toast("Couldn't open a room. Check your internet and try again.", 4000);
  } finally { S.busy = false; render(); }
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

function loadSave() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    if (s && Date.now() - s.at < 3 * 3600e3) return s;
  } catch {}
  return null;
}

function leaveRoom(goMenu = true) {
  if (goMenu && S.room?.exitToParty()) return; // online games live in a party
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
  const role = '';
  el.innerHTML = `<span class="pill ${st.level || ''}"><span class="dot"></span>${esc(role + (st.text || ''))}</span>`;
}

function header(extra = '') {
  return `<header class="bar">
    ${S.mode ? `<button class="btn small ghost" data-act="leave" aria-label="Leave">✕</button>` : `<a class="btn small ghost" href="../" aria-label="All games">←</a>`}
    <span class="title">Color Clash</span>
    <span class="grow"></span>
    <span id="status"></span>
    ${extra}
    <button class="btn small helpbtn" data-act="rules" aria-label="How to play">?</button>
  </header>`;
}

function render() {
  const v = S.view;
  let screen = 'menu';
  if (S.mode && v) screen = v.phase === 'lobby' ? 'lobby' : 'game';
  else if (S.mode) screen = 'connecting';
  if (screen === 'menu') $app.innerHTML = header() + menuHtml();
  else if (screen === 'connecting') $app.innerHTML = header() + `<div class="screen" style="justify-content:center;text-align:center"><p class="muted">Connecting to room…</p></div>`;
  else if (screen === 'lobby') $app.innerHTML = header(shareBtn()) + lobbyHtml(v);
  else $app.innerHTML = header(S.mode === 'solo' ? '' : shareBtn()) + gameHtml(v);
  S.screen = screen;
  layoutHand();
  renderStatus();
  renderModal();
  animateGame(screen === 'game' ? v : null);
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
        <p class="muted" style="margin:0">Start a party, let your friends in, then pick this game. 2 to 8 players, and bots can fill empty seats.</p>
        <button class="btn primary" data-act="create" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Opening…' : 'Start a party'}</button>
        <div class="row"><input class="field" id="joinCode" placeholder="PARTY CODE" maxlength="8" autocapitalize="characters" style="text-transform:uppercase;letter-spacing:.15em;font-weight:800"><button class="btn" data-act="join" ${S.busy ? 'disabled' : ''}>Join</button></div>
      </div>
      <div class="panel col" data-mode="solo">
        <h3 style="margin:0">Play solo</h3>
        <p class="muted" style="margin:0">Practice against bots on this device.</p>
        <div class="optblock"><div class="optlab"><b>Players</b><span class="muted">You + ${S.soloTotal - 1} bot${S.soloTotal > 2 ? 's' : ''}</span></div>
          <div class="chips">${[2, 3, 4, 5, 6, 7, 8].map((k) => `<button class="chipbtn ${k === S.soloTotal ? 'on' : ''}" data-act="soloTotal" data-v="${k}">${k}</button>`).join('')}</div></div>
        <button class="btn violet" data-act="solo">Play vs bots</button>
      </div>
    </div>
    <details class="panel rules"><summary>How to play</summary>${RULES_HTML}</details>
  </div>`;
}

function lobbyHtml(v) {
  const isHost = S.mode === 'host';
  const url = S.room ? S.room.shareUrl() : '';
  const n = v.seats.length;
  const total = Math.max(n, v.settings.total || n);
  const humans = v.seats.filter((s) => !s.bot).length;
  const bots = n - humans;
  const open = total - n;
  const seats = v.seats.map((s, i) => `<div class="seat ${s.bot ? 'botseat' : ''}" ${isHost && s.bot ? `data-act="removeSeat" data-id="${esc(s.id)}"` : ''}><span class="av" style="background:${avColor(i)}">${s.bot ? '🤖' : esc(s.name[0] || '?').toUpperCase()}</span>
      <span class="nm">${esc(s.name)}${s.id === v.you ? ' <span class="muted">(you)</span>' : ''}</span>
      ${s.id === v.hostId ? '<span class="tag host">HOST</span>' : ''}${s.bot ? '<span class="tag">BOT</span>' : ''}${!s.online ? '<span class="tag off">OFFLINE</span>' : ''}
      ${isHost && s.id !== v.you ? `<button class="btn small ghost" data-act="removeSeat" data-id="${esc(s.id)}" aria-label="${s.bot ? 'Open this seat for a player' : 'Remove player'}">${s.bot ? 'Open seat' : '✕'}</button>` : ''}</div>`).join('')
    + Array.from({ length: open }, () => `<div class="seat openseat" ${isHost ? 'data-act="addBot"' : ''}><span class="emptyk">?</span>
      <span class="nm muted">Waiting for a player…</span>
      ${isHost ? '<button class="btn small" data-act="addBot">+ Bot</button>' : ''}</div>`).join('');
  const stepper = (act, val, min, max, label, sub) => `<div class="row stepper-row"><span class="grow"><b>${label}</b><br><span class="muted" style="font-size:14px">${sub}</span></span>
      <span class="stepper"><button class="btn small" data-act="${act}" data-d="-1" ${val <= min ? 'disabled' : ''} aria-label="Fewer">−</button><b>${val}</b><button class="btn small" data-act="${act}" data-d="1" ${val >= max ? 'disabled' : ''} aria-label="More">+</button></span></div>`;
  return `<div class="screen lobby">
    <div class="panel col">
      ${isHost ? stepper('total', total, Math.max(2, humans), E.MAX_PLAYERS, 'Total players', `${humans} joined · ${bots} bot${bots === 1 ? '' : 's'} · ${open} open`)
        + stepper('bots', bots, 0, total - humans, 'Bots', open ? 'Open seats wait for friends to join' : 'A friend who joins takes a bot\'s seat') : `<h3 style="margin:0">Players (${n}/${total})</h3>`}
      <div class="col" style="gap:8px">${seats}</div>
      ${isHost ? `<label class="switch"><span><b>Stacking</b><br><span class="muted" style="font-size:14px">+2 on +2, +4 on +4 passes it on</span></span><input type="checkbox" data-act="stacking" ${v.settings.stacking ? 'checked' : ''}></label>
        <button class="btn primary" data-act="start" ${n < 2 ? 'disabled' : ''}>${n < 2 ? 'Waiting for players… (or add a bot)' : `Start game with ${n} players`}</button>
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

function hashRot(id, span = 22) {
  let h = 0;
  for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return ((Math.abs(h) % 1000) / 1000 - 0.5) * span;
}

const CYCLE_SVG = (() => {
  const P = (t) => [100 + 94 * Math.cos(t), 62.5 + 56 * Math.sin(t)];
  let d = '', heads = '';
  for (let k = 0; k < 3; k++) {
    const a0 = (k * 120 + 20) * Math.PI / 180, a1 = a0 + 85 * Math.PI / 180;
    for (let i = 0; i <= 24; i++) { const [x, y] = P(a0 + (a1 - a0) * i / 24); d += (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1) + ' '; }
    const [ex, ey] = P(a1), [bx, by] = P(a1 - 0.08);
    const ang = Math.atan2(ey - by, ex - bx), L = 9;
    const w1 = [ex - L * Math.cos(ang - 0.5), ey - L * Math.sin(ang - 0.5)], w2 = [ex - L * Math.cos(ang + 0.5), ey - L * Math.sin(ang + 0.5)];
    heads += `M${w1[0].toFixed(1)} ${w1[1].toFixed(1)} L${ex.toFixed(1)} ${ey.toFixed(1)} L${w2[0].toFixed(1)} ${w2[1].toFixed(1)} `;
  }
  return `<svg viewBox="0 0 200 125" preserveAspectRatio="none"><path class="arcs" d="${d}"/><path class="heads" d="${heads}"/></svg>`;
})();

function seatFan(count) {
  const m = Math.min(count, 12);
  const spread = Math.min(9, 70 / Math.max(m, 1));
  let h = '';
  for (let i = 0; i < m; i++) {
    const rel = i - (m - 1) / 2;
    h += `<span class="mb" style="transform:translateX(-50%) rotate(${(-rel * spread).toFixed(1)}deg)"></span>`;
  }
  return `<div class="minifan">${h}</div>`;
}

function gameHtml(v) {
  const g = v.game;
  if (!g) return '<div class="screen"></div>';
  const meIdx = g.players.findIndex((p) => p.id === v.you);
  const seatsOnline = Object.fromEntries(v.seats.map((s) => [s.id, s.online]));
  const n = g.players.length;
  const opps = [];
  for (let k = 1; k <= n; k++) { const p = g.players[((meIdx < 0 ? -1 : meIdx) + k + n) % n]; if (p.id !== v.you) opps.push(p); }
  const turnP = g.players.find((p) => p.id === g.turn);
  const myTurn = g.turn === v.you && g.phase === 'play';
  const k = opps.length;
  const seats = opps.map((p, i) => {
    const t = Math.PI + (Math.PI * (i + 1)) / (k + 1);
    const x = 50 + 41 * Math.cos(t);
    const y = 50 + 40 * Math.sin(t);
    const ci = g.players.indexOf(p);
    return `<div class="seat2 ${p.id === g.turn ? 'turn' : ''} ${seatsOnline[p.id] === false ? 'away' : ''}" data-pid="${esc(p.id)}" style="left:${x.toFixed(1)}%;top:${y.toFixed(1)}%;--glow:${avColor(ci)}">
      ${seatFan(p.count)}
      <div class="av2" ${p.id === g.turn && !p.bot ? 'data-timer' : ''} style="background:${avColor(ci)}">${esc((p.name[0] || '?').toUpperCase())}<span class="cnt2">${p.count}</span></div>
      <div class="nm2">${esc(p.name)}</div>
      <div class="tags2">${p.bot ? '<span class="tag">BOT</span>' : ''}${seatsOnline[p.id] === false ? '<span class="tag off">AWAY</span>' : ''}${p.clash && p.count <= 2 ? '<span class="badge-clash">CLASH!</span>' : ''}</div>
    </div>`;
  }).join('');

  const turnKey = g.gid + ':' + g.turn + ':' + (g.log.at(-1)?.n ?? 0);
  if (S.turnKey !== turnKey) { S.turnKey = turnKey; S.turnDeadline = Date.now() + (g.turnLeft ?? E.TURN_MS); }
  S.clashDeadline = g.vulnerable ? Date.now() + (g.clashLeft || 0) : 0;
  const dirFlip = S.lastDirGid === g.gid && S.lastDir !== undefined && S.lastDir !== g.dir;
  if (S.lastDirGid !== g.gid || S.lastDir !== g.dir) { S.lastDir = g.dir; S.lastDirGid = g.gid; S.dirFlipUntil = dirFlip ? Date.now() + 700 : S.dirFlipUntil; }
  const canDraw = myTurn && !g.drew;
  const felt = FELT[g.color] || '#7c5cff';
  let banner = '';
  if (g.phase === 'play') {
    if (myTurn) banner = g.pending ? `Stack a card, or take +${g.pending}` : g.drew ? 'Play the card you drew, or pass' : 'Your turn';
    else banner = `${esc(turnP?.name)}'s turn${g.pending ? ` · +${g.pending} pending` : ''}`;
  }
  const me = meIdx >= 0 ? g.players[meIdx] : null;
  const hand = g.hand || [];
  const playable = new Set(g.playable);
  if (S.anim?.gid !== g.gid) S.underCard = null;
  else if (S.anim.topCard && S.anim.topCard.id !== g.top.id) S.underCard = S.anim.topCard;
  const under = S.underCard && S.underCard.id !== g.top.id ? S.underCard : null;

  const btns = [];
  if (myTurn && g.pending) btns.push(`<button class="btn primary" data-act="draw">Take +${g.pending}</button>`);
  if (myTurn && g.drew) btns.push(`<button class="btn" data-act="pass">Pass</button>`);

  const canClash = me && g.phase === 'play' && hand.length > 0 && hand.length <= 2 && !me.clash;
  const clashState = g.vulnerable ? 'danger' : me?.clash && hand.length <= 2 ? 'done' : canClash ? 'ready' : 'off';
  const handHtml = hand.map((c) => cardHtml(c, myTurn ? (playable.has(c.id) ? 'ok' : 'dim') : '')).join('');

  return `<div class="screen game2">
    <div class="arena" id="arena">
      <div class="felt2" style="--felt:${felt}"><div class="cycle ${g.dir < 0 ? 'ccw' : 'cw'} ${dirFlip ? 'flip' : ''}" aria-label="Play direction: ${g.dir < 0 ? 'counter-clockwise' : 'clockwise'}">${CYCLE_SVG}</div></div>
      ${seats}
      <div class="center2">
        <button class="drawbtn pile ${canDraw ? 'can' : ''}" id="deck" data-act="${canDraw ? 'draw' : ''}" ${canDraw ? '' : 'disabled'} aria-label="Draw a card">${backHtml()}${backHtml()}${backHtml()}</button>
        <div class="discard2" id="discard">
          ${under ? cardHtml(under, 'under').replace('class="card', `style="transform:rotate(${hashRot(under.id)}deg)" class="card`) : ''}
          ${cardHtml(g.top, 'topcard').replace('class="card', `style="transform:rotate(${hashRot(g.top.id)}deg)" class="card`)}
        </div>
        ${g.pending ? `<div class="pending">+${g.pending}</div>` : ''}
      <div class="colorchip2">Color <b style="color:${felt}">${E.COLOR_NAMES[g.color]}</b> · Deck ${g.deckCount}</div>
      </div>
    </div>
    <div class="banner ${myTurn ? 'mine' : ''}" style="--felt:${felt}">${banner}${myTurn ? ' <span class="tlabel-wrap" data-timer><span class="tlabel"></span></span>' : ''}</div>
    ${myTurn ? '<div class="timerbar" data-timer><i></i></div>' : ''}
    <div class="actions">${btns.join('')}</div>
    ${me ? `<div class="handzone ${myTurn ? 'myturn' : ''}">
        <div class="fanhand" id="fanhand">${handHtml}</div>
        <button class="clashbtn ${clashState}" data-act="${clashState === 'ready' || clashState === 'danger' ? 'clash' : ''}" aria-label="Call CLASH, last card">
          <span>${clashState === 'done' ? 'CLASHED' : 'CLASH!'}</span><small>${clashState === 'danger' ? 'call it now!' : 'last card'}</small></button>
      </div>` : `<p class="muted" style="text-align:center">You're watching this round. You'll get a seat in the next one.</p>`}
  </div>`;
}

// ---------- hand arc ----------
function layoutHand() {
  const fh = document.getElementById('fanhand');
  if (!fh) return;
  const cards = [...fh.children];
  const n = cards.length;
  if (!n) return;
  const W = cards[0].offsetWidth;
  const A = fh.clientWidth;
  const step = n > 1 ? Math.min(W * 0.56, (A - W * 1.25) / (n - 1)) : 0;
  const ang = Math.min(4.5, 40 / Math.max(n, 1));
  const R = 900;
  cards.forEach((c, i) => {
    const rel = i - (n - 1) / 2;
    const x = rel * step;
    const y = (x * x) / (2 * R) + Math.abs(rel) * 0.6;
    const r = rel * ang * Math.min(1, step / (W * 0.4));
    c.style.left = `calc(50% - ${W / 2}px)`;
    c.style.zIndex = String(i + 1);
    c.style.setProperty('--x', x.toFixed(1) + 'px');
    c.style.setProperty('--y', y.toFixed(1) + 'px');
    c.style.setProperty('--r', r.toFixed(2) + 'deg');
  });
}
window.addEventListener('resize', layoutHand);

// ---------- flights ----------
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
function flyEl(html, from, to, { dur = 460, delay = 0, r0 = 0, r1 = 0, onDone, flipTo } = {}) {
  if (reduceMotion || !from || !to) { onDone?.(); return; }
  const el = document.createElement('div');
  el.className = 'flyer';
  el.innerHTML = html;
  const tw = to.width, th = to.height;
  Object.assign(el.style, { left: to.left + 'px', top: to.top + 'px', width: tw + 'px', height: th + 'px' });
  document.body.appendChild(el);
  const card = el.firstElementChild;
  card.style.setProperty('--cw', tw + 'px');
  card.style.setProperty('--ch', th + 'px');
  const dx = from.left + from.width / 2 - (to.left + tw / 2);
  const dy = from.top + from.height / 2 - (to.top + th / 2);
  const s = Math.max(0.25, from.width / tw);
  const lift = Math.min(-40, -Math.hypot(dx, dy) * 0.18);
  const anim = el.animate([
    { transform: `translate(${dx}px, ${dy}px) scale(${s}) rotate(${r0}deg)`, opacity: 0.9 },
    { transform: `translate(${dx * 0.45}px, ${dy * 0.45 + lift}px) scale(${(s + 1.15) / 2}) rotate(${(r0 + r1) / 2 + 8}deg)`, opacity: 1, offset: 0.5 },
    { transform: `translate(0, 0) scale(1) rotate(${r1}deg)`, opacity: 1 },
  ], { duration: dur, delay, easing: 'cubic-bezier(.25,.7,.3,1)', fill: 'backwards' });
  if (flipTo) setTimeout(() => { el.innerHTML = flipTo; const c2 = el.firstElementChild; c2.style.setProperty('--cw', tw + 'px'); c2.style.setProperty('--ch', th + 'px'); }, delay + dur * 0.5);
  anim.onfinish = () => { el.remove(); onDone?.(); };
}
const rectOf = (el) => (el ? el.getBoundingClientRect() : null);
function seatRect(pid) {
  const el = document.querySelector(`.seat2[data-pid="${CSS.escape(pid)}"] .av2`);
  return rectOf(el);
}

function burst(text, color, small) {
  if (reduceMotion) return;
  const el = document.createElement('div');
  el.className = 'burst' + (small ? ' small' : '');
  el.textContent = text;
  if (color) el.style.setProperty('--bc', color);
  (document.getElementById('arena') || document.body).appendChild(el);
  setTimeout(() => el.remove(), 1300);
}

/** Compare the new view with the last one and animate what changed. */
function animateGame(v) {
  const g = v?.game;
  if (!g || S.screen !== 'game') { S.anim = null; return; }
  const prev = S.anim && S.anim.gid === g.gid ? S.anim : { gid: g.gid, counts: {}, top: null, hand: new Set(), clash: {}, deal: true };
  const deck = rectOf(document.querySelector('#deck .card:last-child'));
  const discardCard = document.querySelector('#discard .topcard');
  const discRect = rectOf(discardCard);

  // A new card on the pile flies in from whoever played it.
  if (prev.top && prev.top !== g.top.id && discardCard) {
    const by = g.lastPlay?.by;
    let from = by === v.you ? S.lastPlayRect : by ? seatRect(by) : null;
    if (!from) from = rectOf(document.getElementById('fanhand')) || deck;
    discardCard.style.visibility = 'hidden';
    const rot = hashRot(g.top.id);
    flyEl(cardHtml(g.top), from, discRect, { r0: by === v.you ? 0 : 180, r1: rot, dur: 430, onDone: () => { discardCard.style.visibility = ''; discardCard.classList.add('landed'); } });
    if (g.top.v === 'skip') burst('SKIP!', FELT[g.color]);
    else if (g.top.v === 'rev') burst('REVERSE!', FELT[g.color]);
    else if (g.top.v === 'd2') burst('+2', FELT[g.color]);
    else if (g.top.v === 'd4') burst('+4', '#fff');
    else if (g.top.v === 'wild') burst(E.COLOR_NAMES[g.color] + '!', FELT[g.color]);
  }
  S.lastPlayRect = null;

  // Cards drawn (or dealt) fly from the deck to the player.
  let stagger = 0;
  for (const p of g.players) {
    if (p.id === v.you) continue;
    const before = prev.deal ? 0 : prev.counts[p.id] ?? p.count;
    const gained = Math.min(p.count - before, 7);
    const gap = prev.deal ? 35 : 80;
    const to = seatRect(p.id);
    for (let i = 0; i < gained; i++) flyEl(backHtml(), deck, to, { delay: (stagger++) * gap, dur: 360, r1: hashRot(p.id + i, 40) });
  }
  const fh = document.getElementById('fanhand');
  if (fh) {
    const els = [...fh.children];
    els.forEach((el) => {
      const id = el.dataset.id;
      if (!prev.deal && prev.hand.has(id)) return;
      if (prev.deal || prev.hand.size || !prev.top) {
        el.style.visibility = 'hidden';
        const c = (g.hand || []).find((x) => x.id === id);
        flyEl(backHtml(), deck, rectOf(el), { delay: (stagger++) * (prev.deal ? 35 : 90), dur: 420, flipTo: cardHtml(c), r1: parseFloat(el.style.getPropertyValue('--r')) || 0, onDone: () => { el.style.visibility = ''; } });
      }
    });
  }

  if (g.flash && prev.flashN !== undefined && g.flash.n !== prev.flashN) burst(g.flash.text, g.flash.kind === 'penalty' ? '#ff4d6d' : '#ffc21a', true);
  // Someone called CLASH!
  for (const p of g.players) {
    if (p.clash && !prev.clash[p.id] && !prev.deal) burst(p.id === v.you ? 'CLASH!' : `${p.name}: CLASH!`, '#ff4d6d');
  }
  if (g.turn === v.you && prev.turn !== v.you && g.phase === 'play') { try { navigator.vibrate?.(60); } catch {} }

  S.anim = {
    gid: g.gid,
    counts: Object.fromEntries(g.players.map((p) => [p.id, p.count])),
    top: g.top.id,
    hand: new Set((g.hand || []).map((c) => c.id)),
    clash: Object.fromEntries(g.players.map((p) => [p.id, p.clash])),
    turn: g.turn,
    flashN: g.flash?.n ?? null,
    deal: false,
  };
  S.anim.topCard = g.top;
}

function renderModal() {
  document.querySelector('.modal-bg')?.remove();
  document.querySelector('.confetti')?.remove();
  const v = S.view;
  let html = '';
  if (S.modal === 'rules') {
    html = `<div class="modal panel col rules"><h3 style="margin:0">How to play Color Clash</h3>${RULES_HTML}
      <p class="muted" style="margin:0;font-size:14px">The round button by your hand is the <b>CLASH!</b> button. It lights up when you're down to 2 cards.</p>
      <button class="btn primary" data-act="closeModal">Got it</button></div>`;
  } else if (S.pendingWild) {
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
    if (S._celebrated !== v.game.gid) {
      S._celebrated = v.game.gid;
      S._celebrateUntil = Date.now() + 3600;
      setTimeout(() => celebrate(mine ? 'You!' : (w?.name || ''), { sub: mine ? 'You win the round!' : 'wins the round!', duration: 3000 }), 450);
      setTimeout(renderModal, 3700);
    }
    if (Date.now() < S._celebrateUntil) return;
    const isHost = S.mode === 'host' || S.mode === 'solo';
    const standings = v.game.players.slice().sort((a, b) => a.count - b.count)
      .map((p) => `<div class="row"><span class="grow">${esc(p.name)}${p.id === v.you ? ' (you)' : ''}</span><b>${p.count} left</b></div>`).join('');
    html = `<div class="modal panel col winner"><h2 style="font-size:40px">${winnerNameHtml(w?.name || '')}</h2><p style="text-align:center;margin:0;font-weight:800">${mine ? 'You win the round!' : 'wins the round!'}</p>
      <div class="col" style="gap:6px">${standings}</div>
      ${isHost ? `<button class="btn primary" data-act="again">Play again</button>${S.mode === 'host' ? '<button class="btn" data-act="toLobby">Back to lobby</button>' : ''}` : '<p class="muted" style="text-align:center;margin:0">Waiting for the host to start the next round…</p>'}
      <button class="btn ghost" data-act="leave">Leave</button></div>`;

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
  const cardEl = e.target.closest('#fanhand .card.ok');
  if (cardEl) {
    const id = cardEl.dataset.id;
    const card = S.view?.game?.hand?.find((c) => c.id === id);
    if (!card) return;
    S.lastPlayRect = cardEl.getBoundingClientRect();
    if (card.c === 'wild') { S.pendingWild = id; renderModal(); return; }
    act({ type: 'play', cardId: id });
    return;
  }
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const a = t.dataset.act;
  switch (a) {
    case 'solo': startSolo(S.soloTotal - 1); break;
    case 'soloTotal': S.soloTotal = Number(t.dataset.v); render(); break;
    case 'total': act({ type: 'total', d: Number(t.dataset.d) }); break;
    case 'bots': act({ type: 'bots', d: Number(t.dataset.d) }); break;
    case 'create': createRoom(); break;
    case 'join': joinRoom(document.getElementById('joinCode').value); break;
    case 'joinInvite': joinRoom(t.dataset.code); break;
    case 'leave': if (S.mode !== 'solo' && S.view?.phase === 'play' && !confirmLeave()) return; leaveRoom(); break;
    case 'share': S.modal = 'invite'; renderModal(); break;
    case 'shareNative': { const r = await shareLink(S.room.shareUrl(), 'Play Color Clash with me'); if (r === 'copied') toast('Link copied'); break; }
    case 'copy': toast((await copyText(S.room.shareUrl())) ? 'Link copied' : 'Could not copy'); break;
    case 'closeModal': S.modal = null; renderModal(); break;
    case 'rules': S.modal = 'rules'; renderModal(); break;
    case 'addBot': act({ type: 'addBot' }); break;
    case 'removeSeat': act({ type: 'removeSeat', id: t.dataset.id }); break;
    case 'start': act({ type: 'start' }); break;
    case 'again': act({ type: 'again' }); break;
    case 'toLobby': act({ type: 'lobby' }); break;
    case 'draw': act({ type: 'draw' }); break;
    case 'pass': act({ type: 'pass' }); break;
    case 'clash': act({ type: 'clash' }); break;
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
  if (S.mode === 'host' && !S.room?.navigating && S.hs?.phase === 'play') { e.preventDefault(); e.returnValue = ''; }
});

// ---------- boot ----------
render();
const inviteCode = normalizeCode(new URLSearchParams(location.search).get('room'));
if (inviteCode && S.name) joinRoom(inviteCode);
window.__cc = S; // handy for debugging
