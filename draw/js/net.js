// Room networking for Doodlebop, on the shared Firebase room core
// (../../shared/fire.js). The host's browser is still the authority; every
// message goes through the database so players can be on any network.
//
// Events:  status(s)          'host' | 'connected' | 'reconnecting' | 'lost'
//          connected()        client: a (new) host is ready, send hello now
//          message(from, msg) host: from = player id; client: from = 'host'
//          leave(pid)         host: a player went offline
//          promoted(seq)      client became the host after a handoff
//          demoted(seq)       a host that was away finds someone else hosting
// Methods: host(code, seq), join(code, pid), send(msg), sendTo(pid, msg),
//          broadcast(msg, exceptPid), isOnline(pid), destroy()

import { Link, partyUrl, gameUrl, normalizePartyCode } from '../../shared/fire.js';
import { winnerNames } from '../../shared/net.js';

const GAME = 'draw';

export const normalizeCode = normalizePartyCode;
export { makePartyCode as makeCode } from '../../shared/fire.js';
const never = () => new Promise(() => {});

// The player id shared by every game and the party.
const myPid = () => localStorage.getItem('pg_cid') || 'p' + Math.random().toString(36).slice(2, 12);

export class Room {
  constructor() {
    this._h = {};
    this.role = null;
    this.code = null;
    this.seq = 0;
    this.link = null;
    this.destroyed = false;
    this.successorRank = () => -1; // kept for the app; the database decides the line now
    this._online = new Map(); // pid -> uid, players currently online
    this.navigating = false;
    this._held = []; // messages that arrive before the host's game is back
    this._onWin = (e) => {
      const n = e.detail?.name;
      if (this.role !== 'host' || !n || Date.now() - (this._wonAt || 0) < 8000) return;
      this._wonAt = Date.now();
      this.link?.reportWin(winnerNames(n, this.name));
    };
    window.addEventListener('pg:win', this._onWin);
  }

  on(e, f) { (this._h[e] ||= []).push(f); return this; }
  emit(e, ...a) { (this._h[e] || []).forEach((f) => { try { f(...a); } catch (err) { console.error(err); } }); }

  _make(code, pid, name) {
    this.code = normalizePartyCode(code);
    this.pid = pid;
    this.link = new Link({
      chan: GAME, code: this.code, cid: pid, name,
      h: {
        role: (role, old) => this._onRole(role, old),
        members: (m) => this._onMembers(m),
        inbox: (uid, msg) => {
          const m = this.link.members[uid];
          if (!m?.cid || this.role !== 'host') return;
          if (this._held) this._held.push([m.cid, msg]); else this.emit('message', m.cid, msg);
        },
        mail: (msg) => { if (this.role === 'client') this.emit('message', 'host', msg); },
        status: (st) => this._onStatus(st),
        meta: (m) => { if (this._ready && !this.navigating && m.game !== GAME) this.go(gameUrl(m.game, this.code)); },
        gone: () => this.go(partyUrl(this.code)),
        // Back on the page after a while: say hello so the host marks us here again.
        resync: () => { if (this.role === 'client' && !this.destroyed) this.emit('connected'); },
      },
    });
  }

  /** Online rooms are parties now: start one on the party page. */
  async host() {
    location.assign(partyUrl());
    return never();
  }

  async join(code, pid, name) {
    this._make(code, pid || myPid(), name || '');
    let ok = false;
    try { ok = await this.link.enter(); } catch (e) { this.link.close(); throw Object.assign(e, { type: 'network' }); }
    if (!ok) { this.link.close(); this.role = null; location.assign(partyUrl(this.code)); return never(); }
    const game = this.link.meta?.game;
    if (game !== GAME) { this.go(gameUrl(game || 'lobby', this.code)); return never(); }
    this._ready = true;
    // The host opened (or refreshed) the page: carry on from the backup, if this round has one.
    const backup = this.role === 'host' ? await this.link.readState() : null;
    if (this.destroyed) return;
    const held = this._held;
    this._held = null;
    if (this.role !== 'host') return;
    this.emit('promoted', this.seq, { arrived: true, backup });
    for (const [from, msg] of held) this.emit('message', from, msg);
  }

  /** Go to another page of the party. */
  go(url) {
    this.navigating = true;
    this.destroy();
    location.assign(url);
  }

  /** Leave this game for the party lobby. The host takes everyone back. */
  exitToParty() {
    if (this.navigating) return true;
    if (this.role === 'host') {
      this.navigating = true;
      this.link.setGame('lobby').finally(() => this.go(partyUrl(this.code)));
    } else this.go(partyUrl(this.code));
    return true;
  }

  _onRole(role, old) {
    if (this.destroyed) return;
    this.role = role;
    this.seq = this.link.epoch;
    if (role === 'host') {
      this._online.clear();
      this._onMembers(this.link.members);
      this.emit('status', 'host');
      if (old === 'client') {
        this.emit('promoted', this.seq);
        // Everyone already online says hello again via 'connected' on their side.
      }
    } else {
      if (old === 'host') this.emit('demoted', this.seq);
      this.emit('status', 'connected');
      // Say hello to the (new) host.
      setTimeout(() => this.emit('connected'), 0);
    }
  }

  _onMembers(all) {
    if (this.role !== 'host') return;
    const me = this.link.uid;
    const now = new Map();
    for (const [uid, m] of Object.entries(all || {})) if (uid !== me && m?.online && m.cid) now.set(m.cid, uid);
    for (const pid of this._online.keys()) if (!now.has(pid)) this.emit('leave', pid);
    const back = [...now.keys()].filter((pid) => !this._online.has(pid));
    this._online = now;
    for (const pid of back) this.emit('back', pid);
  }

  _onStatus({ up, hostAway }) {
    if (this.destroyed) return;
    const ok = up && !hostAway;
    if (this.role === 'host') this.emit('status', up ? 'host' : 'reconnecting');
    else {
      this.emit('status', ok ? 'connected' : 'reconnecting');
      // Back after a drop: say hello again so the host marks us online.
      if (ok && this._wasOk === false) this.emit('connected');
    }
    this._wasOk = ok;
  }

  _uidOf(pid) {
    for (const [uid, m] of Object.entries(this.link?.members || {})) if (m?.cid === pid) return uid;
    return null;
  }

  send(msg) { if (this.role === 'client') this.link.send(msg); }
  sendTo(pid, msg) { const u = this._uidOf(pid); if (u && this.role === 'host') this.link.mail(u, msg); }
  broadcast(msg, exceptPid) { for (const pid of this._online.keys()) if (pid !== exceptPid) this.sendTo(pid, msg); }
  /** Host: store the game, so a refresh doesn't lose it. */
  saveState(state) { if (this.role === 'host') this.link.writeViews({}, state); }
  onlinePids() { return [...this._online.keys()]; }
  isOnline(pid) { return this._online.has(pid); }

  destroy() {
    this.destroyed = true;
    window.removeEventListener('pg:win', this._onWin);
    this.role = null;
    try { this.link && this.link.close(); } catch { }
  }
}
