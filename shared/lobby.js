// One lobby layout for every game, so each lobby looks and works the same way.
//
//   Top bar (each game's header): Invite button and ? (full rules). The party code,
//   QR code and share buttons only show after tapping Invite, never inline.
//   Players see:  a very short summary of the game and its settings, their own picks
//                 (if the game has any), an "I'm ready" button, then the players list.
//   The host sees: the game settings, their own picks, the players list (with seat and
//                 bot controls and who is ready), then the Start button.
//
// Plain functions that return HTML strings, with no browser imports, so the games and
// the tests can both use them. Ready marks live on the host's seats (seat.ready).

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- host side: ready marks ----------
/** A player marks themselves ready (on = true) or not. Lobby only, own seat, people only. Returns true when something changed. */
export function setReady(hs, cid, on) {
  if (!hs || hs.phase !== 'lobby') return false;
  const seat = hs.seats.find((s) => s.id === cid);
  if (!seat || seat.bot) return false;
  const want = !!on;
  if (!!seat.ready === want) return false;
  if (want) seat.ready = true; else delete seat.ready;
  return true;
}
/** Everyone starts the next lobby not ready. Call when a game starts. */
export function clearReady(hs) {
  for (const s of hs?.seats || []) delete s.ready;
}
/**
 * Ready count among the people who aren't the host (the host starts the game, and bots are always ready).
 * Players who are away (online === false) don't count, so one dropped phone can't hold up the room.
 */
export function readyCount(seats, hostId) {
  const people = (seats || []).filter((s) => !s.bot && s.id !== hostId && s.online !== false);
  return { ready: people.filter((s) => s.ready).length, of: people.length };
}

/** Host side: can the game start? Everyone here (online(id) says who is) has tapped I'm ready. */
export function allReady(hs, online = () => true) {
  const rc = readyCount((hs?.seats || []).map((s) => ({ ...s, online: s.bot || online(s.id) })), hs?.hostId);
  return rc.ready >= rc.of;
}

// ---------- pieces ----------
/** The Invite button that sits at the top of every game. */
export const inviteButton = () => `<button class="btn small invitebtn" data-act="share" aria-label="Invite players">+ Invite</button>`;

/** What the Invite button opens: the party code, its QR code (qr is ready-made SVG) and share buttons. */
/** In an offline party (the app, no internet) friends find the party on their own phone instead of by link. */
function offlineParty() {
  try { return sessionStorage.getItem('pg_net') === 'nearby' && !!window.Capacitor?.isNativePlatform?.(); } catch { return false; }
}

export function inviteBody({ code, qr = '', closeAct = 'closeModal' }) {
  if (offlineParty()) return `<h3 class="lb-h">Invite players</h3>
    <div class="muted lb-lbl">Party code</div>
    <div class="code-big">${esc(code)}</div>
    <p class="muted lb-note">📡 This party is offline. Friends stay close to this phone, open Party Games, tap <b>Offline</b> and pick party ${esc(code)}. The admin lets them in from the party room.</p>
    <button class="btn ghost" data-act="${closeAct}">Close</button>`;
  return `<h3 class="lb-h">Invite players</h3>
    <div class="muted lb-lbl">Party code</div>
    <div class="code-big">${esc(code)}</div>
    ${qr ? `<div class="qr">${qr}</div>` : ''}
    <div class="row lb-share"><button class="btn primary" data-act="shareNative">Share invite</button><button class="btn" data-act="copy">Copy link</button></div>
    <p class="muted lb-note">Friends scan the code or open the link. You can switch apps to share, and everyone reconnects when you come back.</p>
    <button class="btn ghost" data-act="${closeAct}">Close</button>`;
}

const stepper = (act, val, min, max, label, sub) => `<div class="row stepper-row lb-step"><span class="grow"><b>${label}</b><br><span class="muted lb-note">${sub}</span></span>
  <span class="stepper"><button class="btn small" data-act="${act}" data-d="-1" ${val <= min ? 'disabled' : ''} aria-label="Fewer">−</button><b>${val}</b><button class="btn small" data-act="${act}" data-d="1" ${val >= max ? 'disabled' : ''} aria-label="More">+</button></span></div>`;

/**
 * The players list.
 * o: { v, isHost, solo, total, avatar(seat, index) -> html, openSeats = true }
 */
export function seatsHtml(o) {
  const { v, isHost, solo } = o;
  const n = v.seats.length;
  const total = Math.max(n, o.total || n);
  const open = o.openSeats === false ? 0 : total - n;
  const rows = v.seats.map((s, i) => {
    const me = s.id === v.you;
    const isHostSeat = s.id === v.hostId;
    const tags = [
      isHostSeat && !solo ? '<span class="tag host">HOST</span>' : '',
      s.bot ? '<span class="tag">BOT</span>' : '',
      !s.bot && s.online === false ? '<span class="tag off">AWAY</span>' : '',
      !solo && !s.bot && !isHostSeat ? (s.ready ? '<span class="tag lb-ok">✓ READY</span>' : '<span class="tag lb-wait">NOT READY</span>') : '',
    ].join('');
    const ctrl = isHost && !me ? `<button class="btn small ghost lb-x" data-act="removeSeat" data-id="${esc(s.id)}" aria-label="${s.bot ? 'Open this seat for a player' : 'Remove ' + esc(s.name)}">${s.bot ? 'Open seat' : '✕'}</button>` : '';
    return `<div class="seat lb-seat ${s.bot ? 'botseat' : ''} ${s.ready ? 'isready' : ''} ${me ? 'mine' : ''}">${o.avatar ? o.avatar(s, i) : ''}
      <span class="nm">${esc(s.name)}${me ? ' <span class="muted">(you)</span>' : ''}</span><span class="lb-tags">${tags}</span>${ctrl}</div>`;
  }).join('');
  const empty = Array.from({ length: open }, () => `<div class="seat openseat lb-seat"><span class="emptyk">?</span>
      <span class="nm muted">Waiting for a player…</span>${isHost ? '<button class="btn small" data-act="addBot">+ Bot</button>' : ''}</div>`).join('');
  return `<div class="col lb-list">${rows}${empty}</div>`;
}

/**
 * The whole lobby screen.
 * o: {
 *   v, isHost, solo,
 *   summary:  very short game description (html), shown to players,
 *   facts:    [[label, value], ...] the current settings in a few words, shown to players,
 *   mine:     html for this player's own picks (like a knight color), shown to everyone,
 *   settings: html with the host's setting controls,
 *   players:  { total, min, max, avatar, label = 'Players', steppers = true, openSeats = true },
 *   start:    { ok, label, note } the host's Start button,
 * }
 */
export function lobbyHtml(o) {
  const { v, isHost, solo } = o;
  const p = o.players || {};
  const n = v.seats.length;
  const total = Math.max(n, p.total || n);
  const humans = v.seats.filter((s) => !s.bot).length;
  const bots = n - humans;
  const open = total - n;
  const label = p.label || 'Players';
  const rc = readyCount(v.seats, v.hostId);
  const steppers = isHost && p.steppers !== false
    ? stepper('total', total, Math.max(p.min || 2, humans), p.max || 8, `Total ${label.toLowerCase()}`, `${humans} joined · ${bots} bot${bots === 1 ? '' : 's'} · ${open} open`)
      + stepper('bots', bots, 0, total - humans, 'Bots', open ? 'Open seats wait for friends to join' : "A friend who joins takes a bot's seat")
    : '';
  const readyLine = !solo && rc.of ? `<span class="lb-count ${rc.ready === rc.of ? 'all' : ''}">${rc.ready} of ${rc.of} ready</span>` : '';
  const playersPanel = `<section class="panel col lb-players" aria-label="${esc(label)}">
      <div class="row lb-head"><h3 class="grow lb-h">${esc(label)} <span class="muted">${n}/${total}</span></h3>${readyLine}</div>
      ${steppers}
      ${seatsHtml({ v, isHost, solo, total, avatar: p.avatar, openSeats: p.openSeats })}
    </section>`;
  const mine = o.mine ? `<section class="panel col lb-mine">${o.mine}</section>` : '';

  if (isHost) {
    const st = o.start || {};
    // The Start button only lights up once every player here has tapped I'm ready.
    const notReady = !solo && rc.of && rc.ready < rc.of;
    const ok = st.ok && !notReady;
    const label = st.ok && notReady ? `Waiting · ${rc.ready}/${rc.of} ready` : st.label || 'Start game';
    const count = st.ok && !solo && !notReady ? `${n} player${n === 1 ? '' : 's'}` : '';
    const note = notReady && st.ok ? 'Starts when everyone is ready' : [count, st.note || ''].filter(Boolean).join(' · ');
    return `<div class="screen lobby lb lb-host">
      <section class="panel col lb-settings"><h3 class="lb-h">Game settings</h3>${o.settings || ''}</section>
      ${mine}
      ${playersPanel}
      <div class="lb-startbar">
        <button class="btn primary lb-start" data-act="start" ${ok ? '' : 'disabled'}>${label}</button>
        ${note ? `<p class="muted lb-note lb-center">${note}</p>` : ''}
      </div>
    </div>`;
  }

  const me = v.seats.find((s) => s.id === v.you);
  const facts = (o.facts || []).filter((f) => f && f[1] !== '' && f[1] != null);
  const ready = me && !me.bot ? `<div class="lb-readybox">
      <button class="btn ${me.ready ? 'lb-isready' : 'primary'} lb-ready" data-act="lobbyReady" data-v="${me.ready ? 0 : 1}" aria-pressed="${!!me.ready}">${me.ready ? '✓ Ready' : "I'm ready"}</button>
      <p class="muted lb-note lb-center">${me.ready ? 'Tap again if you need a moment. The host starts the game.' : 'Tap when you are set. The game can start once everyone is ready.'}</p>
    </div>` : `<p class="muted lb-note lb-center">You're watching this game. The host starts it.</p>`;
  return `<div class="screen lobby lb">
    <section class="panel col lb-about">
      <p class="lb-sum">${o.summary || ''}</p>
      ${facts.length ? `<div class="lb-facts">${facts.map(([k, val]) => `<span class="lb-fact"><small>${esc(k)}</small><b>${esc(val)}</b></span>`).join('')}</div>` : ''}
      <p class="muted lb-note lb-flat">Full rules: tap <b>?</b> at the top.</p>
    </section>
    ${mine}
    ${ready}
    ${playersPanel}
  </div>`;
}
