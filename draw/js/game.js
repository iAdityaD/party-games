// Host-side game rules. Runs only in the host's browser; everyone else just
// renders the state the host sends them.
import { SETS, SET_IDS, DEFAULT_SETS } from './words.js';
import { reduceOps, validOp } from './board.js';

export const MAX_PLAYERS = 8;
const CHOOSE_MS = 15000;
const REVEAL_MS = 6000;
const LOBBY_PRUNE_MS = 120000;
const SAVE_EVERY_MS = 1000;
const SAVE_MAX = 900000; // the database takes up to 1,000,000 characters

const norm = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
const squash = (s) => norm(s).replace(/ /g, '');
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]; dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}
// Letters of a wrong guess that sit in the right place in the word, as indexes into the word.
// The guess is lined up with the word from the start and from the end, so one missing or
// extra letter only spoils one side. Returns null unless at least half the letters match,
// so only real near misses count (typing "aaaaaa" reveals nothing).
export function rightLetters(word, guess) {
  const pos = [...word].map((ch, i) => [norm(ch), i]).filter(([c]) => /^[a-z0-9]$/.test(c));
  const g = squash(guess);
  if (pos.length < 3 || !g) return null;
  const hit = new Set();
  pos.forEach(([c, i], k) => { if (g[k] === c) hit.add(i); });
  const off = g.length - pos.length;
  pos.forEach(([c, i], k) => { if (g[k + off] === c) hit.add(i); });
  return hit.size * 2 >= pos.length ? hit : null;
}
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
// Words this device drew in recent games, kept in localStorage (missing in node tests).
const RECENT_KEY = 'doodlebop.recentWords';
const recentWords = () => { try { return JSON.parse(globalThis.localStorage?.getItem(RECENT_KEY) || '[]'); } catch { return []; } };
const rememberWord = (w) => {
  try { globalThis.localStorage?.setItem(RECENT_KEY, JSON.stringify([...recentWords().filter((x) => x !== w), w].slice(-600))); } catch { }
};

export class HostGame {
  constructor({ myPid, code, sendTo, save }) {
    this.myPid = myPid;
    this.code = code;
    this.sendTo = sendTo; // (pid, msg) -> void, including to the host itself
    this.save = save || null; // (backup) -> void: keeps a copy the host picks up after a refresh
    this.dirty = false;
    this.savedAt = 0;
    this.s = {
      phase: 'lobby',
      settings: { rounds: 3, drawTime: 80, sets: [...DEFAULT_SETS], custom: [], customOnly: false },
      players: [],
      round: 0,
      drawerPid: null,
      drawn: [],
      turnNo: 0,
      lastTurn: null,
    };
    this.nextOrder = 0;
    this.word = null;
    this.choices = [];
    this.revealed = new Set();
    this.deadline = 0;
    this.turnStart = 0;
    this.guessed = new Map();
    this.near = new Map(); // pid -> Set of word indexes their near-miss guesses got right
    this.chatSeq = 0;
    this.chatTag = Math.random().toString(36).slice(2, 7);
    this.seenChat = new Map(); // pid -> recent chat ids, so a repeated delivery is dropped
    this.drawerGain = 0;
    this.ops = [];
    this.used = new Set();
    this.timer = setInterval(() => this._tick(), 400);
  }

  /** Everything needed to carry on after the host refreshes the page. Times are kept as time left. */
  backup() {
    const now = Date.now();
    const b = {
      s: this.s, nextOrder: this.nextOrder, word: this.word, choices: this.choices, revealed: [...this.revealed],
      left: this.deadline - now, elapsed: now - this.turnStart, guessed: [...this.guessed],
      near: [...this.near].map(([pid, set]) => [pid, [...set]]), drawerGain: this.drawerGain, ops: this.ops, used: [...this.used],
    };
    // A drawing too big to store is left out; the turn itself still carries on.
    return JSON.stringify(b).length > SAVE_MAX ? { ...b, ops: [] } : b;
  }

  /** The host is back after a refresh: carry on from its backup. online: ids of the players here now. */
  static restore(b, opts, online = []) {
    const g = new HostGame(opts);
    const now = Date.now(), here = new Set([opts.myPid, ...online]);
    g.s = b.s;
    g.s.players = b.s.players.map((p) => (here.has(p.pid) ? { ...p, online: true } : { ...p, online: false, away: p.away || now }));
    g.nextOrder = b.nextOrder;
    g.word = b.word;
    g.choices = b.choices;
    g.revealed = new Set(b.revealed);
    g.deadline = now + Math.max(b.left, 3000);
    g.turnStart = now - b.elapsed;
    g.guessed = new Map(b.guessed);
    g.near = new Map(b.near.map(([pid, idx]) => [pid, new Set(idx)]));
    g.drawerGain = b.drawerGain;
    g.ops = b.ops;
    g.used = new Set(b.used);
    g._checkTurn();
    g._broadcastOps();
    g.syncAll();
    return g;
  }

  /** Write the backup if something changed (at most once a second, or at once with force). */
  flush(force = false) {
    if (!this.save || !this.dirty || (!force && Date.now() - this.savedAt < SAVE_EVERY_MS)) return;
    this.dirty = false;
    this.savedAt = Date.now();
    this.save(this.backup());
  }

  // Rebuild a game from the last state a client saw, after the host vanished.
  static fromView(v, opts) {
    const g = new HostGame(opts);
    g.s.settings = { ...g.s.settings, ...v.settings };
    g.s.round = v.round;
    g.s.drawn = [...(v.drawn || [])];
    g.s.turnNo = v.turnNo || 0;
    g.s.players = v.players.map((p) => ({ ...p, online: p.pid === opts.myPid, away: Date.now() }));
    g.nextOrder = Math.max(0, ...g.s.players.map((p) => p.order + 1));
    if (v.phase === 'lobby' || v.phase === 'over') {
      g.s.phase = v.phase;
    } else {
      g.s.phase = 'reveal';
      g.s.lastTurn = { word: null, reason: 'handoff', gains: [] };
      g.deadline = Date.now() + 9000;
    }
    g._system('The host dropped out, so you are now hosting this room.', opts.myPid);
    return g;
  }

  stop() { clearInterval(this.timer); }

  player(pid) { return this.s.players.find((p) => p.pid === pid); }
  online() { return this.s.players.filter((p) => p.online); }
  /** Every player here (not the host) has tapped I'm ready. */
  allReady() { return this.s.players.every((p) => p.pid === this.myPid || !p.online || p.ready); }

  // ---------- messages ----------
  onMessage(pid, m) {
    if (!m || typeof m !== 'object') return;
    const isHost = pid === this.myPid;
    switch (m.t) {
      case 'hello': return this._hello(pid, m);
      case 'chat': return this._chat(pid, clean(m.text, 100), clean(m.id, 24));
      case 'pick': return this._pick(pid, m.i);
      case 'op': return this._op(pid, m.op);
      case 'settings':
        if (isHost && this.s.phase === 'lobby') {
          const r = Math.round(m.rounds), d = Math.round(m.drawTime);
          if (r >= 1 && r <= 10) this.s.settings.rounds = r;
          if (d >= 30 && d <= 240) this.s.settings.drawTime = d;
          if (Array.isArray(m.sets)) {
            const sets = m.sets.filter((x) => SET_IDS.includes(x));
            this.s.settings.sets = [...new Set(sets)];
          }
          if (Array.isArray(m.custom)) {
            const seen = new Set();
            this.s.settings.custom = m.custom.map((w) => clean(w, 40)).filter((w) => squash(w).length >= 2 && !seen.has(squash(w)) && seen.add(squash(w))).slice(0, 300);
          }
          if (typeof m.customOnly === 'boolean') this.s.settings.customOnly = m.customOnly;
          this.syncAll();
        }
        return;
      case 'ready': {
        // A player marks themselves ready in the lobby (the host starts the game, so the host has no mark).
        const p = this.player(pid);
        if (this.s.phase !== 'lobby' || !p || isHost) return;
        if (!!p.ready === !!m.on) return;
        if (m.on) p.ready = true; else delete p.ready;
        this.syncAll();
        return;
      }
      case 'start': if (isHost && this.allReady()) this._start(); return;
      case 'again': if (isHost) this._toLobby(); return;
      case 'skip': if (isHost && (this.s.phase === 'drawing' || this.s.phase === 'choosing')) this._endTurn('skipped'); return;
      case 'kick':
        if (isHost && m.pid !== this.myPid) {
          const p = this.player(m.pid);
          if (p) { this.sendTo(m.pid, { t: 'kicked' }); this._system(`${p.name} was removed by the host.`); this.s.players = this.s.players.filter((x) => x !== p); this._checkTurn(); this.syncAll(); }
        }
        return;
      default:
    }
  }

  /** A player's phone is online again. They may not say hello if they never noticed the host was gone. */
  onBack(pid) {
    const p = this.player(pid);
    if (p && !p.online) this._hello(pid, p);
  }

  onLeave(pid) {
    const p = this.player(pid);
    if (!p || !p.online) return;
    p.online = false;
    p.away = Date.now();
    this._system(`${p.name} lost connection.`);
    this._checkTurn();
    this.syncAll();
  }

  _hello(pid, m) {
    let p = this.player(pid);
    const name = clean(m.name, 16) || 'Player';
    const color = /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : '#ff6b35';
    if (!p) {
      if (this.online().length >= MAX_PLAYERS) { this.sendTo(pid, { t: 'full' }); return; }
      p = { pid, name, color, score: 0, online: true, order: this.nextOrder++ };
      this.s.players.push(p);
      if (pid !== this.myPid) this._system(`${name} joined.`);
    } else {
      const wasOnline = p.online;
      Object.assign(p, { name, color, online: true });
      if (!wasOnline && pid !== this.myPid) this._system(`${name} is back.`);
    }
    this.syncAll();
    if (this.s.phase === 'drawing' || this.s.phase === 'reveal') this.sendTo(pid, { t: 'ops', ops: this.ops });
  }

  _pick(pid, i) {
    if (this.s.phase !== 'choosing' || pid !== this.s.drawerPid) return;
    const w = this.choices[i];
    if (w) this._beginDrawing(w);
  }

  _op(pid, op) {
    if (this.s.phase !== 'drawing' || pid !== this.s.drawerPid || !validOp(op)) return;
    this.ops = reduceOps(this.ops, op);
    this.dirty = true;
    for (const p of this.online()) if (p.pid !== pid) this.sendTo(p.pid, { t: 'op', op });
  }

  _chat(pid, text, cid) {
    const p = this.player(pid);
    if (!p || !text) return;
    if (cid) {
      // The same message arriving twice is shown once.
      const seen = this.seenChat.get(pid) || [];
      if (seen.includes(cid)) return;
      seen.push(cid); if (seen.length > 40) seen.shift();
      this.seenChat.set(pid, seen);
    }
    const line = { kind: 'msg', pid, name: p.name, color: p.color, text, id: cid ? `${pid}:${cid}` : `${this.chatTag}:${++this.chatSeq}` };
    const s = this.s;
    if (s.phase === 'drawing') {
      const insider = pid === s.drawerPid || this.guessed.has(pid);
      if (insider) {
        // Only the drawer and people who already guessed can see this.
        line.kind = 'secret';
        for (const q of this.online()) if (q.pid === s.drawerPid || this.guessed.has(q.pid)) this.sendTo(q.pid, { t: 'chat', m: line });
        return;
      }
      if (squash(text) === squash(this.word)) return this._correct(p);
      this._broadcastChat(line);
      const d = lev(squash(text), squash(this.word));
      if (d === 1 && squash(this.word).length >= 4) this._system(`"${text}" is really close!`, pid, 'close');
      // A near miss fills in the letters that are right, for this guesser only.
      const hit = rightLetters(this.word, text);
      if (hit) {
        const mine = this.near.get(pid) || new Set();
        const before = mine.size;
        for (const i of hit) if (!this.revealed.has(i)) mine.add(i);
        this.near.set(pid, mine);
        if (mine.size > before) {
          if (!d || d > 1) this._system(`Some letters of "${text}" are right. They are filled in for you.`, pid, 'close');
          this.sendTo(pid, { t: 'state', s: this.view(pid) });
          this.dirty = true;
        }
      }
      return;
    }
    this._broadcastChat(line);
  }

  _correct(p) {
    const s = this.s;
    const total = s.settings.drawTime * 1000;
    const left = Math.max(0, this.deadline - Date.now());
    const order = this.guessed.size;
    const pts = Math.max(50, Math.round(100 + 300 * (left / total))) + (order === 0 ? 50 : 0);
    this.guessed.set(p.pid, pts);
    p.score += pts;
    const drawer = this.player(s.drawerPid);
    if (drawer) { const g = Math.max(20, Math.round(pts / 4)); drawer.score += g; this.drawerGain += g; }
    this._broadcastChat({ kind: 'correct', text: `${p.name} guessed the word!`, pid: p.pid });
    this._system(`You got it: ${this.word}  (+${pts})`, p.pid, 'you');
    this.sendTo(p.pid, { t: 'ops', ops: this.ops });
    this._checkTurn();
    this.syncAll();
  }

  _broadcastChat(m) {
    m.id ||= `${this.chatTag}:${++this.chatSeq}`;
    for (const p of this.online()) this.sendTo(p.pid, { t: 'chat', m });
  }
  _system(text, onlyPid, kind = 'system') {
    const m = { kind, text, id: `${this.chatTag}:${++this.chatSeq}` };
    if (onlyPid) this.sendTo(onlyPid, { t: 'chat', m }); else this._broadcastChat(m);
  }

  // ---------- flow ----------
  _start() {
    if (this.s.phase !== 'lobby' && this.s.phase !== 'over') return;
    this.s.players = this.s.players.filter((p) => p.online);
    if (this.s.players.length < 2) { this._system('You need at least 2 players to start.', this.myPid); return; }
    for (const p of this.s.players) { p.score = 0; delete p.ready; }
    this.s.round = 1;
    this.s.drawn = [];
    this.s.lastTurn = null;
    this._system('Game on! Guess the drawing by typing in the chat.');
    this._nextTurn();
  }

  _toLobby() {
    this.s.phase = 'lobby';
    this.s.round = 0;
    this.s.drawerPid = null;
    this.s.lastTurn = null;
    this.word = null;
    this.ops = [];
    for (const p of this.s.players) p.score = 0;
    this._broadcastOps();
    this.syncAll();
  }

  _nextTurn() {
    const s = this.s;
    if (this.online().length < 2) {
      this._system('Not enough players online, so the game went back to the lobby.');
      this._toLobby();
      return;
    }
    let cands = this.online().filter((p) => !s.drawn.includes(p.pid)).sort((a, b) => a.order - b.order);
    if (!cands.length) {
      s.round += 1;
      s.drawn = [];
      if (s.round > s.settings.rounds) { s.round = s.settings.rounds; return this._gameOver(); }
      this._system(`Round ${s.round} of ${s.settings.rounds}.`);
      cands = this.online().sort((a, b) => a.order - b.order);
    }
    const drawer = cands[0];
    s.drawn.push(drawer.pid);
    s.drawerPid = drawer.pid;
    s.phase = 'choosing';
    s.turnNo += 1;
    s.lastTurn = null;
    this.word = null;
    this.choices = this._pickWords(3);
    this.revealed = new Set();
    this.near = new Map();
    this.guessed = new Map();
    this.drawerGain = 0;
    this.deadline = Date.now() + CHOOSE_MS;
    this.ops = [];
    this._broadcastOps();
    this.syncAll();
  }

  wordPool() {
    const st = this.s.settings;
    const custom = st.custom || [];
    if (st.customOnly && custom.length >= 3) return [...new Set(custom)];
    let sets = (st.sets || []).filter((x) => SETS[x]);
    if (!sets.length) sets = DEFAULT_SETS;
    return [...new Set([...sets.flatMap((x) => SETS[x].words), ...custom])];
  }

  _pickWords(n) {
    const all = this.wordPool();
    let pool = all.filter((w) => !this.used.has(w));
    if (pool.length < n) { this.used.clear(); pool = all.slice(); }
    // Prefer words this device hasn't drawn in earlier games, so regulars get new ones.
    const recent = new Set(recentWords());
    const fresh = pool.filter((w) => !recent.has(w));
    if (fresh.length >= n) pool = fresh;
    const out = shuffle(pool).slice(0, n);
    return out;
  }

  _beginDrawing(word) {
    this.word = word;
    this.used.add(word);
    rememberWord(word);
    this.s.phase = 'drawing';
    this.turnStart = Date.now();
    this.deadline = Date.now() + this.s.settings.drawTime * 1000;
    const d = this.player(this.s.drawerPid);
    this._system(`${d ? d.name : 'Someone'} is drawing now.`);
    this.syncAll();
  }

  _checkTurn() {
    const s = this.s;
    if (s.phase !== 'drawing' && s.phase !== 'choosing') return;
    const drawer = this.player(s.drawerPid);
    if (!drawer || !drawer.online) { this._endTurn('drawer-left'); return; }
    if (s.phase === 'drawing') {
      const guessers = this.online().filter((p) => p.pid !== s.drawerPid);
      if (!guessers.length) { this._endTurn('empty'); return; }
      if (guessers.every((p) => this.guessed.has(p.pid))) this._endTurn('all');
    }
  }

  _endTurn(reason) {
    const s = this.s;
    const gains = [...this.guessed.entries()].map(([pid, pts]) => ({ pid, pts }));
    if (this.drawerGain) gains.unshift({ pid: s.drawerPid, pts: this.drawerGain, drawer: true });
    s.lastTurn = { word: this.word, reason, gains };
    s.phase = 'reveal';
    this.deadline = Date.now() + REVEAL_MS;
    if (this.word) this._system(`The word was "${this.word}".`);
    this.syncAll();
  }

  _gameOver() {
    this.s.phase = 'over';
    this.s.drawerPid = null;
    this.syncAll();
  }

  _tick() {
    this.flush();
    const s = this.s;
    const now = Date.now();
    if (s.phase === 'choosing' && now > this.deadline) {
      this._beginDrawing(this.choices[Math.floor(Math.random() * this.choices.length)]);
    } else if (s.phase === 'drawing') {
      const frac = (now - this.turnStart) / (this.deadline - this.turnStart);
      const letters = [...this.word].map((ch, i) => (/[a-z0-9]/i.test(ch) ? i : -1)).filter((i) => i >= 0);
      const max = Math.max(0, Math.min(3, Math.floor(letters.length / 3)));
      const want = Math.min(max, frac > 0.85 ? 3 : frac > 0.65 ? 2 : frac > 0.45 ? 1 : 0);
      if (this.revealed.size < want) {
        const hidden = letters.filter((i) => !this.revealed.has(i));
        this.revealed.add(hidden[Math.floor(Math.random() * hidden.length)]);
        this.syncAll();
      }
      if (now > this.deadline) this._endTurn('time');
    } else if (s.phase === 'reveal' && now > this.deadline) {
      this._nextTurn();
    } else if (s.phase === 'lobby') {
      const before = s.players.length;
      s.players = s.players.filter((p) => p.online || now - (p.away || 0) < LOBBY_PRUNE_MS);
      if (s.players.length !== before) this.syncAll();
    }
  }

  _broadcastOps() { for (const p of this.online()) this.sendTo(p.pid, { t: 'ops', ops: this.ops }); }

  // ---------- views ----------
  view(pid) {
    const s = this.s;
    const v = {
      code: this.code,
      hostPid: this.myPid,
      me: pid,
      phase: s.phase,
      // Custom words stay with the host so nobody sees them in advance.
      settings: pid === this.myPid ? s.settings : { ...s.settings, custom: [], customCount: (s.settings.custom || []).length },
      players: s.players.map(({ pid: id, name, color, score, online, order, ready }) => ({ pid: id, name, color, score, online, order, ready: !!ready })),
      round: s.round,
      drawerPid: s.drawerPid,
      drawn: s.drawn,
      turnNo: s.turnNo,
      lastTurn: s.lastTurn,
      remaining: Math.max(0, this.deadline - Date.now()),
      guessed: [...this.guessed.keys()],
    };
    if (s.phase === 'choosing' && pid === s.drawerPid) v.choices = this.choices;
    if (s.phase === 'drawing' && this.word) {
      const knows = pid === s.drawerPid || this.guessed.has(pid);
      // Only letters and digits are hidden; spaces and punctuation are shown as they are.
      const mine = knows ? null : this.near.get(pid);
      v.hint = [...this.word].map((ch, i) => (!/[a-z0-9]/i.test(ch) || knows || this.revealed.has(i) || mine?.has(i) ? ch : '_')).join('');
      if (mine?.size) v.mine = [...mine];
      if (knows) v.word = this.word;
    }
    return v;
  }

  syncAll() { this.dirty = true; for (const p of this.online()) this.sendTo(p.pid, { t: 'state', s: this.view(p.pid) }); }
}
