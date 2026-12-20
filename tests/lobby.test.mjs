import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setReady, clearReady, readyCount, allReady, lobbyHtml, inviteBody, inviteButton } from '../shared/lobby.js';

// Ready marks: lobby only, own seat, people only.
const hs = { phase: 'lobby', seats: [{ id: 'h', name: 'Host' }, { id: 'a', name: 'Ann' }, { id: 'b1', name: 'Bot', bot: true }] };
assert.equal(setReady(hs, 'a', true), true);
assert.equal(setReady(hs, 'a', true), false); // no change
assert.equal(setReady(hs, 'b1', true), false); // bots have no mark
assert.equal(setReady(hs, 'zz', true), false); // not seated
assert.deepEqual(readyCount(hs.seats, 'h'), { ready: 1, of: 1 });
assert.equal(setReady(hs, 'a', false), true);
assert.deepEqual(readyCount(hs.seats, 'h'), { ready: 0, of: 1 });
setReady(hs, 'a', true);
clearReady(hs);
assert.ok(hs.seats.every((s) => !s.ready));
assert.equal(setReady({ ...hs, phase: 'play' }, 'a', true), false);

// The lobby screens.
const v = { you: 'a', hostId: 'h', seats: [{ id: 'h', name: 'Host' }, { id: 'a', name: 'Ann', ready: false }, { id: 'b1', name: 'Bot', bot: true }] };
const common = { summary: 'Short game summary.', facts: [['Rounds', 3]], settings: '<div id="SETTINGS"></div>', players: { total: 4 } };
const player = lobbyHtml({ ...common, v, isHost: false });
const host = lobbyHtml({ ...common, v: { ...v, you: 'h' }, isHost: true, start: { ok: true, label: 'Start' } });
for (const html of [player, host]) {
  assert.ok(!html.includes('code-big') && !html.includes('class="qr"'), 'no inline invite in the lobby');
}
// Players: the summary, I'm ready, then the players list last. No settings or Start.
assert.ok(player.includes('Short game summary.') && player.includes('Rounds'));
assert.ok(player.includes('data-act="lobbyReady"') && player.includes("I'm ready"));
assert.ok(!player.includes('SETTINGS') && !player.includes('data-act="start"'));
assert.ok(player.indexOf('lb-players') > player.indexOf('lb-readybox'), 'players list at the bottom');
assert.ok(player.indexOf('lb-readybox') > player.indexOf('lb-about'));
// A ready player sees the button flipped.
const ready = lobbyHtml({ ...common, v: { ...v, seats: v.seats.map((s) => (s.id === 'a' ? { ...s, ready: true } : s)) }, isHost: false });
assert.ok(ready.includes('✓ Ready') && ready.includes('data-v="0"') && ready.includes('1 of 1 ready'));
// Host: settings, players, Start. No summary or ready button.
assert.ok(host.includes('SETTINGS') && host.includes('data-act="start"') && host.includes('lb-players'));
assert.ok(!host.includes('data-act="lobbyReady"') && !host.includes('Short game summary.'));
assert.ok(host.includes('0 of 1 ready'));
assert.ok(host.includes('data-act="removeSeat"'));
// The invite opens from the button.
assert.ok(inviteButton().includes('data-act="share"'));
const inv = inviteBody({ code: 'ABCD', qr: '<svg></svg>' });
assert.ok(inv.includes('ABCD') && inv.includes('<svg></svg>') && inv.includes('data-act="copy"'));

// Every game uses the shared lobby, has the Invite and ? buttons, and has no inline invite in its lobby.
for (const g of ['cards', 'emoji', 'ludo', 'odd', 'snakes', 'stat', 'tycoon', 'pit']) {
  const src = readFileSync(new URL(`../${g}/app.js`, import.meta.url), 'utf8');
  assert.ok(src.includes("from '../shared/lobby.js'"), `${g} imports the shared lobby`);
  assert.ok(src.includes('sharedLobby('), `${g} renders the shared lobby`);
  assert.ok(src.includes('inviteButton()'), `${g} has the Invite button`);
  assert.ok(src.includes('data-act="rules"'), `${g} has the ? rules button`);
  assert.ok(src.includes("case 'lobbyReady'"), `${g} handles I'm ready`);
}
const drawHtml = readFileSync(new URL('../draw/index.html', import.meta.url), 'utf8');
const lobby = drawHtml.slice(drawHtml.indexOf('<section id="lobby"'), drawHtml.indexOf('</section>', drawHtml.indexOf('<section id="lobby"')));
assert.ok(lobby.includes('data-action="invite"') && lobby.includes('data-action="rules"') && lobby.includes('id="btnReady"'));
assert.ok(!lobby.includes('id="qr"') && !lobby.includes('id="lobbyCode"'));
console.log('lobby tests passed');

// Start stays off until every player here has tapped I'm ready; away players don't hold it up.
const startBtn = (html) => html.match(/<button[^>]*data-act="start"[^>]*>/)[0];
assert.ok(startBtn(host).includes('disabled'), 'Start is off while Ann is not ready');
assert.ok(host.includes('0/1 ready'));
const readyV = { ...v, you: 'h', seats: v.seats.map((s) => (s.id === 'a' ? { ...s, ready: true } : s)) };
assert.ok(!startBtn(lobbyHtml({ ...common, v: readyV, isHost: true, start: { ok: true, label: 'Start' } })).includes('disabled'));
const awayV = { ...v, you: 'h', seats: v.seats.map((s) => (s.id === 'a' ? { ...s, online: false } : s)) };
assert.ok(!startBtn(lobbyHtml({ ...common, v: awayV, isHost: true, start: { ok: true, label: 'Start' } })).includes('disabled'));
const hs2 = { hostId: 'h', seats: [{ id: 'h' }, { id: 'a' }, { id: 'b', bot: true }] };
assert.equal(allReady(hs2), false);
assert.equal(allReady(hs2, (id) => id !== 'a'), true); // Ann is away
hs2.seats[1].ready = true;
assert.equal(allReady(hs2), true);
console.log('ready gate tests passed');
