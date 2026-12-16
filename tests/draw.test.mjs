import assert from 'node:assert/strict';
import { HostGame, rightLetters } from '../draw/js/game.js';

// Near misses fill in the letters in the right place; random letters do not.
const at = (w, g) => { const h = rightLetters(w, g); return h && [...w].map((c, i) => (h.has(i) || c === ' ' ? c : '_')).join(''); };
assert.equal(at('elephant', 'elefant'), 'ele__ant');
assert.equal(at('elephant', 'elephnt'), 'eleph_nt');
assert.equal(at('hot dog', 'hot dox'), 'hot do_');
assert.equal(at('hot dog', 'hotdox'), 'hot do_');
assert.equal(at('pizza', 'aaaaa'), null);
assert.equal(at('pizza', 'zebra'), null);
assert.equal(at('cat', 'dog'), null);

// A chat message delivered twice shows up once, for everyone.
const sent = [];
const g = new HostGame({ myPid: 'h', code: 'T', sendTo: (to, m) => sent.push([to, m]) });
g.onMessage('h', { t: 'hello', name: 'Host', color: '#ff6b35' });
g.onMessage('a', { t: 'hello', name: 'Ann', color: '#3a86ff' });
sent.length = 0;
g.onMessage('a', { t: 'chat', text: 'hi', id: 'x1' });
g.onMessage('a', { t: 'chat', text: 'hi', id: 'x1' });
const chats = sent.filter(([, m]) => m.t === 'chat');
assert.equal(chats.length, 2); // one to each player
assert.ok(chats.every(([, m]) => m.m.id === 'a:x1'));
g.onMessage('a', { t: 'chat', text: 'hi', id: 'x2' });
assert.equal(sent.filter(([, m]) => m.t === 'chat').length, 4);

// During a turn a near miss shows its right letters only to the guesser.
g.s.phase = 'drawing'; g.s.drawerPid = 'h'; g.word = 'elephant'; g.deadline = Date.now() + 60000;
sent.length = 0;
g.onMessage('a', { t: 'chat', text: 'elefant', id: 'x3' });
assert.equal(g.view('a').hint, 'ele__ant');
assert.deepEqual(g.view('a').mine.sort(), [0, 1, 2, 5, 6, 7]);
g.onMessage('b', { t: 'hello', name: 'Bob', color: '#3bb273' });
assert.equal(g.view('b').hint, '________');
assert.ok(sent.some(([to, m]) => to === 'a' && m.t === 'state' && m.s.hint === 'ele__ant'));
g.stop();

// In the lobby, players mark themselves ready; the host has no mark, and starting clears them.
const r = new HostGame({ myPid: 'h', code: 'R', sendTo: () => {} });
r.onMessage('h', { t: 'hello', name: 'Host', color: '#ff6b35' });
r.onMessage('a', { t: 'hello', name: 'Ann', color: '#3a86ff' });
r.onMessage('a', { t: 'ready', on: true });
r.onMessage('h', { t: 'ready', on: true });
assert.equal(r.view('a').players.find((p) => p.pid === 'a').ready, true);
assert.equal(r.view('a').players.find((p) => p.pid === 'h').ready, false);
r.onMessage('a', { t: 'ready', on: false });
assert.equal(r.view('a').players.find((p) => p.pid === 'a').ready, false);
r.onMessage('a', { t: 'ready', on: true });
r.onMessage('h', { t: 'start' });
assert.ok(r.s.players.every((p) => !p.ready));
r.onMessage('a', { t: 'ready', on: true }); // not in the lobby any more
assert.ok(r.s.players.every((p) => !p.ready));
r.stop();
console.log('draw tests passed');
