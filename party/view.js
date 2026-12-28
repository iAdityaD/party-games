// The party lobby's parts as plain HTML strings, so the page and the tests share them.
// Top to bottom: top bar (Invite, Log off), players (with join requests), tonight's scores, games.

import { initial } from '../shared/ui.js';

export const GAMES = [
  { id: 'cards', name: 'Color Clash', em: '🃏', bg: '#ff2bd6' },
  { id: 'draw', name: 'Doodlebop', em: '✏️', bg: '#2bb673' },
  { id: 'emoji', name: 'Emoji Movie Guess', em: '🍿', bg: '#e63946' },
  { id: 'ludo', name: 'Ludo Knights', em: '⚔️', bg: '#8f1d16' },
  { id: 'odd', name: 'Odd One Out', em: '🕵', bg: '#2a2626' },
  { id: 'stat', name: 'Stat Attack', em: '⚡', bg: '#6e1420' },
  { id: 'snakes', name: 'Dice Quest', em: '🎲', bg: '#1f7a43' },
  { id: 'tycoon', name: 'Tycoon Town', em: '🏙️', bg: '#1e3a8a' },
  { id: 'pit', name: 'Shooting Pit', em: '🎯', bg: '#0b3a5c' },
];
export const gameName = (id) => GAMES.find((g) => g.id === id)?.name || 'a game';
const AV = ['#ff5a36', '#2f80ff', '#2bb673', '#7c5cff', '#ff4d9d', '#f0a500', '#00a8a8', '#8f1d16'];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- scores ----------
export function tallyWins(results) {
  const t = new Map();
  for (const r of results || []) for (const n of String(r.n || '').split(/\s*(?:,|&)\s*/)) if (n) t.set(n, (t.get(n) || 0) + 1);
  return [...t.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
export function champion(results) {
  const t = tallyWins(results);
  if (!t.length) return null;
  return { names: t.filter(([, w]) => w === t[0][1]).map(([n]) => n), wins: t[0][1] };
}

// ---------- top bar ----------
/** st: { up, hostAway } connection status. */
export function topHtml({ code, isHost, st }) {
  const warn = !st.up || st.hostAway;
  const tip = !st.up ? 'Reconnecting…' : st.hostAway ? 'Admin is away…' : 'Connected';
  return `<div class="ptop">
    <a class="pill ghost" href="../" aria-label="All games">←</a>
    <div class="ptitle"><b><span class="pfx">Party </span>${esc(code)}</b><span class="dot ${warn ? 'warn' : ''}" title="${tip}" aria-label="${tip}"></span>${warn ? `<small>${tip}</small>` : ''}</div>
    <button class="pill go" data-act="invite" aria-label="Invite friends">＋ Invite</button>
    <button class="pill" data-act="logoff" aria-label="${isHost ? 'Log off or end the party' : 'Log off'}">⏻ Log off</button>
  </div>`;
}

// ---------- players ----------
/** Status label: what this row is, in one colour-coded word. */
function statusTag(kind) {
  const L = { admin: '🤵 Admin', online: 'Online', away: 'Away', asking: 'Wants in' };
  return `<span class="st st-${kind}">${L[kind]}</span>`;
}

/**
 * o: { members: {uid: m}, requests: {uid: r}, me, hostUid, isHost, champNames, game }
 * Join requests come first (only the admin sees them), then everyone in the party.
 */
export function playersHtml(o) {
  const people = Object.entries(o.members || {}).sort((a, b) => (a[1].joined || 0) - (b[1].joined || 0));
  const pending = o.isHost ? Object.entries(o.requests || {}).filter(([uid, r]) => r && r.ok === undefined && !(o.members || {})[uid]) : [];
  const champ = new Set(o.champNames || []);
  const reqRows = pending.map(([uid, r]) => `<li class="prow asking">
      <span class="av q">?</span>
      <span class="who"><span class="nm">${esc(r.name || 'Player')}</span>${statusTag('asking')}</span>
      <span class="acts">
        <button class="ib in" data-act="yes" data-uid="${esc(uid)}" aria-label="Let ${esc(r.name || 'Player')} in"><i>✅</i><small>Let in</small></button>
        <button class="ib no" data-act="no" data-uid="${esc(uid)}" aria-label="Don't let ${esc(r.name || 'Player')} in"><i>✖</i><small>No</small></button>
      </span></li>`).join('');
  const rows = people.map(([uid, m], i) => {
    const me = uid === o.me;
    const kind = uid === o.hostUid ? 'admin' : m.online ? 'online' : 'away';
    const acts = o.isHost && !me ? `<span class="acts">
        <button class="ib admin" data-act="mkhost" data-uid="${esc(uid)}" ${m.online ? '' : 'disabled'} aria-label="Make ${esc(m.name)} the admin"><i>🤵</i><small>Admin</small></button>
        <button class="ib kick" data-act="kick" data-uid="${esc(uid)}" aria-label="Kick ${esc(m.name)} out"><i>🦵</i><small>Kick</small></button>
      </span>` : '';
    return `<li class="prow ${m.online ? '' : 'off'} ${me ? 'me' : ''}">
      <span class="av" style="background:${AV[i % AV.length]}">${esc(initial(m.name))}</span>
      <span class="who"><span class="nm">${esc(m.name)}${champ.has(m.name) ? ' 👑' : ''}${me ? ' <small>(you)</small>' : ''}</span>${statusTag(kind)}</span>
      ${acts}</li>`;
  }).join('');
  const count = people.length;
  return `<div class="phead"><h2>Players <span class="cnt">${count}</span></h2>${pending.length ? `<span class="st st-asking">${pending.length} waiting</span>` : ''}</div>
    <ul class="plist">${reqRows}${rows}</ul>`;
}

// ---------- tonight's scores ----------
export function boardHtml(results) {
  const tally = tallyWins(results);
  if (!tally.length) return `<h2>🏆 Tonight's scores</h2><p class="muted small">Win a game to get on the board.</p>`;
  return `<h2>🏆 Tonight's scores</h2>
    <ul class="board">${tally.map(([n, w], i) => `<li><span class="crown">${w === tally[0][1] ? '👑' : i + 1}</span><span class="n">${esc(n)}</span><span class="w">${w} win${w === 1 ? '' : 's'}</span></li>`).join('')}</ul>`;
}

// ---------- games ----------
/** o: { isHost, game (current game or 'lobby'), wait (a game is on that this device sits out), hostName, expired } */
export function gamesHtml(o) {
  if (o.expired) return `<h2>⏰ The party is over</h2><p class="muted">The party's 6 hours are up. ${o.isHost ? 'The room closes in a minute.' : ''}</p><a class="pill go" href="./">Start a new party</a>`;
  const on = o.game && o.game !== 'lobby' ? o.game : null;
  const rows = GAMES.map((g) => {
    let btn;
    if (o.isHost) btn = `<button class="pill go play" data-act="pick" data-g="${g.id}">▶ Play</button>`;
    else if (on === g.id) btn = `<button class="pill go play" data-act="pick" data-g="${g.id}">▶ Join</button>`;
    else btn = `<button class="pill play" disabled aria-label="Only the admin can start a game">▶ Play</button>`;
    return `<li class="grow-row ${on === g.id ? 'on' : ''}"><span class="gic" style="background:${g.bg}">${g.em}</span><b class="gnm">${esc(g.name)}</b>${on === g.id ? '<span class="st st-online">On now</span>' : ''}${btn}</li>`;
  }).join('');
  const note = o.isHost ? '' : o.wait && on
    ? `<p class="note">A game of ${esc(gameName(on))} is on. You'll be in the next one, or tap Join.</p>`
    : `<p class="note">${esc(o.hostName || 'The admin')} picks the game.</p>`;
  return `<h2>🎮 Games</h2>${note}<ul class="glist">${rows}</ul>`;
}

// ---------- pop-ups ----------
/**
 * kind: invite | logoff | mkhost | kick | no
 * o: { code, qr, isHost, name }
 */
export function modalHtml(kind, o = {}) {
  const nm = esc(o.name || 'this player');
  if (kind === 'invite' && o.offline) return `<h2>Invite friends</h2>
    <div class="code-big">${esc(o.code)}</div>
    <p class="muted small">📡 This party is offline. Friends stay close to this phone, open Party Games, tap <b>Offline</b> and pick party ${esc(o.code)}. Then you let them in here.</p>
    <button class="pill ghost" data-act="closeModal">Close</button>`;
  if (kind === 'logoff' && o.offline && o.hub) return `<div class="warnic">⚠️</div><h2>Leave the party?</h2>
      <p>This phone is holding the offline party. If you leave, the party ends for everyone and tonight's scores are cleared.</p>
      <div class="mstack"><button class="pill danger" data-act="doEnd">End party for everyone</button>
      <button class="pill ghost" data-act="closeModal">Stay</button></div>`;
  if (kind === 'invite') return `<h2>Invite friends</h2>
    <div class="code-big">${esc(o.code)}</div>
    ${o.qr ? `<div class="qr">${o.qr}</div>` : ''}
    <p class="muted small">Friends scan the code or open the link, then you let them in.</p>
    <div class="mbtns"><button class="pill go" data-act="share">Share link</button><button class="pill" data-act="copy">Copy link</button></div>
    <button class="pill ghost" data-act="closeModal">Close</button>`;
  if (kind === 'logoff') return o.isHost
    ? `<div class="warnic">⚠️</div><h2>Log off?</h2>
      <p>You're the admin. If you log off, the party keeps going and the next player becomes admin in about 15 seconds.${o.offline ? ' The party lasts as long as the phone that started it stays.' : ''}</p>
      <p class="muted small">Ending the party sends everyone out and clears tonight's scores. This can't be undone.</p>
      <div class="mstack"><button class="pill go" data-act="doLogoff">Log off</button>
      <button class="pill danger" data-act="doEnd">End party for everyone</button>
      <button class="pill ghost" data-act="closeModal">Stay</button></div>`
    : `<div class="warnic">⚠️</div><h2>Log off?</h2>
      <p>You'll leave the party for now. Open the same link to come back.</p>
      <div class="mstack"><button class="pill danger" data-act="doLogoff">Log off</button><button class="pill ghost" data-act="closeModal">Stay</button></div>`;
  if (kind === 'mkhost') return `<div class="warnic">🤵</div><h2>Make ${nm} the admin?</h2>
    <p>${nm} will pick the games and let people in. You stay in the party as a player.</p>
    <div class="mstack"><button class="pill go" data-act="doMkhost">Make admin</button><button class="pill ghost" data-act="closeModal">Cancel</button></div>`;
  if (kind === 'kick') return `<div class="warnic">🦵</div><h2>Kick ${nm} out?</h2>
    <p>${nm} leaves the party now. They can ask to join again, and you choose whether to let them in.</p>
    <div class="mstack"><button class="pill danger" data-act="doKick">Kick out</button><button class="pill ghost" data-act="closeModal">Cancel</button></div>`;
  return '';
}
