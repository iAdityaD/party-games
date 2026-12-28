import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GAMES, topHtml, playersHtml, boardHtml, gamesHtml, modalHtml, tallyWins } from '../party/view.js';

const members = {
  h: { name: 'Sunny', online: true, joined: 1 },
  a: { name: 'Ann', online: true, joined: 2 },
  b: { name: 'Bob', online: false, joined: 3 },
};
const requests = { c: { name: 'Cat', cid: 'c', at: 5 }, a: { name: 'Ann', ok: true }, d: { name: 'Dee', ok: false } };

// Top bar: Invite and Log off for everyone.
const top = topHtml({ code: 'ABCD', isHost: false, st: { up: true, hostAway: false } });
assert.ok(top.includes('data-act="invite"') && top.includes('data-act="logoff"'));
assert.ok(!top.includes('class="qr"') && !top.includes('code-big'), 'the QR only shows in the Invite pop-up');

// Admin's player list: the join request first with Let in, then everyone with Admin and Kick beside them.
const adminList = playersHtml({ members, requests, me: 'h', hostUid: 'h', isHost: true });
assert.equal((adminList.match(/data-act="yes"/g) || []).length, 1, 'only the open request shows');
assert.ok(adminList.includes('Let in') && adminList.indexOf('Cat') < adminList.indexOf('Sunny'));
assert.equal((adminList.match(/data-act="kick"/g) || []).length, 2, 'kick beside everyone but me');
assert.equal((adminList.match(/data-act="mkhost"/g) || []).length, 2);
assert.ok(adminList.includes('🤵') && adminList.includes('🦵'));
assert.ok(adminList.includes('st-admin') && adminList.includes('st-online') && adminList.includes('st-away') && adminList.includes('st-asking'));
assert.match(adminList, /data-act="mkhost" data-uid="b" disabled/, 'an away player cannot be made admin');

// A player's list: statuses only, no requests and no controls.
const playerList = playersHtml({ members, requests, me: 'a', hostUid: 'h', isHost: false });
assert.ok(!playerList.includes('data-act=') && !playerList.includes('Cat'));
assert.ok(playerList.includes('(you)'));

// Tonight's scores.
const results = [{ n: 'Ann' }, { n: 'Bob, Ann' }, { n: 'Sunny' }];
assert.deepEqual(tallyWins(results)[0], ['Ann', 2]);
assert.ok(boardHtml(results).includes('Ann') && boardHtml([]).includes('Win a game'));

// Games: icon, name and a Play button each.
const adminGames = gamesHtml({ isHost: true, game: 'lobby' });
assert.equal((adminGames.match(/data-act="pick"/g) || []).length, GAMES.length);
for (const g of GAMES) assert.ok(adminGames.includes(g.em) && adminGames.includes(g.name));
const playerGames = gamesHtml({ isHost: false, game: 'ludo', wait: true, hostName: 'Sunny' });
assert.equal((playerGames.match(/data-act="pick"/g) || []).length, 1, 'players can only join the game that is on');
assert.ok(playerGames.includes('▶ Join'));

// Pop-ups: the QR lives in Invite, and Log off warns first.
assert.ok(modalHtml('invite', { code: 'ABCD', qr: '<svg></svg>' }).includes('<svg></svg>'));
const hostOff = modalHtml('logoff', { isHost: true });
assert.ok(hostOff.includes('data-act="doLogoff"') && hostOff.includes('data-act="doEnd"') && hostOff.includes('closeModal'));
assert.ok(!modalHtml('logoff', { isHost: false }).includes('doEnd'));
assert.ok(modalHtml('kick', { name: 'Bob' }).includes('data-act="doKick"'));
assert.ok(modalHtml('mkhost', { name: 'Ann' }).includes('data-act="doMkhost"'));
assert.ok(modalHtml('kick', { name: '<b>' }).includes('&lt;b&gt;'));

// Layout order on the page, and no browser pop-ups.
const src = readFileSync(new URL('../party/party.js', import.meta.url), 'utf8');
assert.ok(!/\b(confirm|alert|prompt)\(/.test(src), 'no browser dialogs in the party room');
const order = ['id="top"', 'id="people"', 'id="board"', 'id="pick"'].map((k) => src.indexOf(k));
assert.ok(order.every((i, n) => i > 0 && (n === 0 || i > order[n - 1])), 'top bar, players, scores, games');
console.log('party tests passed');

// Leaderboard names: a shared win credits every winner in full, and "You" is the player's own name.
import { winnerNames, rebaseClock, stampClock } from '../shared/net.js';
assert.deepEqual(winnerNames('You!', 'Sunny'), ['Sunny']);
assert.deepEqual(winnerNames('You & Ann & Bartholomew', 'Sunny'), ['Sunny', 'Ann', 'Bartholomew']);

// A name that starts with an emoji keeps the whole emoji on its badge.
assert.ok(playersHtml({ members: { h: { name: '🦊 Ravi', online: true, joined: 1 } }, requests: {}, me: 'h', hostUid: 'h', isHost: true }).includes('>🦊</span>'));

// A new host whose clock runs differently keeps the same time left on every timer.
{
  const g = { turnStartedAt: 1000, endsAt: 0, auction: { ends: 5000 }, trade: null, events: [{ at: 900 }] };
  const saved = stampClock({ phase: 'play', game: g });
  assert.ok(Math.abs(saved.clock - Date.now()) < 1000);
  const state = JSON.parse(JSON.stringify({ ...saved, clock: Date.now() - 60000 }));
  rebaseClock(state, ['turnStartedAt', 'endsAt', 'auction.ends', 'trade.ends']);
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1000, `${a} is not about ${b}`);
  near(state.game.turnStartedAt, 61000); near(state.game.auction.ends, 65000); near(state.game.events[0].at, 60900);
  assert.equal(state.game.endsAt, 0, 'no time limit stays no time limit');
  assert.equal('clock' in state, false);
}
