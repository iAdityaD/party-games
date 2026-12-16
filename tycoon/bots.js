// Tycoon Town bots: they value colour sets, keep a cash cushion, bid up to what a
// property is worth to them, build evenly on their best sets, and trade to finish sets.
// They also play for anyone who is away or has Auto on.

import * as E from './engine.js';

const ORDER = ['orange', 'red', 'sky', 'pink', 'yellow', 'green', 'blue', 'brown']; // best sets to build first
const STREET_GROUPS = ORDER;

/** Cash a bot likes to keep for rent: more as the board fills with houses. */
export function reserve(g, pi) {
  let built = 0;
  for (const i of E.PROPS) { const o = g.own[i]; if (o.o >= 0 && o.o !== pi) built += o.h; }
  return Math.min(450, (g.turns < 12 ? 60 : 140) + built * 18);
}

/** How much a set of holdings is worth to player pi. own(i) gives the owner of space i. */
export function holdingsValue(g, pi, own = (i) => g.own[i].o) {
  let v = 0;
  for (const grp of STREET_GROUPS) {
    const list = E.GROUP_SPACES[grp];
    const mine = list.filter((i) => own(i) === pi);
    if (!mine.length) continue;
    const sum = mine.reduce((n, i) => n + E.SPACES[i].price, 0);
    if (mine.length === list.length) { v += sum * 2.4 + E.GROUPS[grp].house * 3; continue; }
    // More of a set is worth more, most of all when the rest is still for sale.
    const open = list.some((i) => own(i) < 0);
    v += sum * (1 + (mine.length - 1) * (open ? 0.45 : 0.3));
    // Holding a piece someone else needs blocks their set.
    const owners = new Set(list.map(own));
    for (const o of owners) if (o >= 0 && o !== pi && list.filter((i) => own(i) === o).length === list.length - mine.length) v += sum * 0.3;
  }
  const st = E.STATIONS.filter((i) => own(i) === pi).length;
  v += st * 200 * (1 + 0.3 * Math.max(0, st - 1));
  const ut = E.UTILITIES.filter((i) => own(i) === pi).length;
  v += ut * 150 * (ut === 2 ? 1.35 : 1);
  return v;
}

/** What property i is worth to pi right now (used for buying and bidding). */
export function propWorth(g, pi, i) {
  const price = E.SPACES[i].price;
  const before = holdingsValue(g, pi);
  const after = holdingsValue(g, pi, (j) => (j === i ? pi : g.own[j].o));
  // Stopping an opponent from finishing a set is worth something too.
  let block = 0;
  const grp = E.SPACES[i].group;
  if (E.GROUP_SPACES[grp].length > 1) {
    for (const [qi, q] of g.players.entries()) {
      if (qi === pi || q.out) continue;
      const others = E.GROUP_SPACES[grp].filter((j) => j !== i);
      if (others.every((j) => g.own[j].o === qi)) block = Math.max(block, price * 0.6);
    }
  }
  return Math.max(price * 0.6, after - before) + block;
}

/** Score a trade from pi's side: what pi gains minus a share of what the other side gains. */
export function tradeScore(g, pi, other, mine, theirs) {
  // mine: what pi gives {props, cash, cards}; theirs: what pi gets.
  const own = (i) => (mine.props.includes(i) ? other : theirs.props.includes(i) ? pi : g.own[i].o);
  const myGain = holdingsValue(g, pi, own) - holdingsValue(g, pi) + (theirs.cash - mine.cash) + 40 * (theirs.cards - mine.cards);
  const theirGain = holdingsValue(g, other, own) - holdingsValue(g, other);
  const fee = theirs.props.reduce((n, i) => n + (g.own[i].m ? Math.ceil(E.mortgageValue(i) * 0.1) : 0), 0);
  return myGain - fee - 0.3 * Math.max(0, theirGain);
}

function wantsTrade(g, pi, t) {
  const cashAfter = g.players[pi].cash - t.get.cash + t.give.cash;
  if (cashAfter < 40) return false;
  return tradeScore(g, pi, t.from, t.get, t.give) > 25;
}

const NONE = { props: [], cash: 0, cards: 0 };

/** A trade offer a bot might make on its turn: finish a colour set, or swap pieces so both sides get closer to one. */
export function proposeTrade(g, pi) {
  if (g.tradesThisTurn >= 1) return null;
  const me = g.players[pi];
  g.botTried ||= {};
  g.botAsked ||= {};
  const spare = me.cash - reserve(g, pi) - 50;
  const tried = (key) => g.botTried[key] != null && g.turns - g.botTried[key] < 12;
  const canAsk = (to) => g.players[to].bot || g.botAsked[to] == null || g.turns - g.botAsked[to] >= 6;
  const ok = (to, give, get) => {
    if (tradeScore(g, pi, to, give, get) <= 0) return false;
    // Other bots only get offers they would take; people get the first one that is fair to the bot.
    return !g.players[to].bot || wantsTrade(g, to, { from: pi, to, give, get });
  };
  const send = (to, give, get) => { if (!g.players[to].bot) g.botAsked[to] = g.turns; return { type: 'trade', to, give, get }; };
  const free = (owner, i) => owner >= 0 && !g.players[owner].out && E.tradable(g, owner, i);

  // Pieces other players hold in sets the bot has started, most promising first.
  const wants = [];
  for (const grp of STREET_GROUPS) {
    const list = E.GROUP_SPACES[grp];
    const mine = list.filter((i) => g.own[i].o === pi);
    if (!mine.length || mine.length === list.length || mine.some((i) => !E.tradable(g, pi, i))) continue;
    for (const i of list) if (g.own[i].o !== pi && free(g.own[i].o, i)) wants.push({ i, grp, left: list.length - mine.length });
  }
  wants.sort((a, b) => a.left - b.left || E.SPACES[b.i].price - E.SPACES[a.i].price);
  for (const w of wants) {
    const to = g.own[w.i].o;
    const key = `${pi}>${w.i}`;
    if (tried(key) || !canAsk(to)) continue;
    g.botTried[key] = g.turns;
    const get = { props: [w.i], cash: 0, cards: 0 };
    // Swap for a piece of a set the other player has started, with cash to even it out.
    for (const j of E.PROPS) {
      if (g.own[j].o !== pi || !E.tradable(g, pi, j) || E.SPACES[j].group === w.grp) continue;
      const grp2 = E.SPACES[j].group;
      if (!E.GROUP_SPACES[grp2].some((x) => g.own[x].o === to)) continue;
      for (const cash of [0, 50, 100, 150]) {
        if (cash > spare) break;
        const give = { props: [j], cash, cards: 0 };
        if (ok(to, give, get)) return send(to, give, get);
      }
    }
    const price = E.SPACES[w.i].price;
    for (const mult of [1.3, 1.8, 2.5, 3.2, 4, 5]) {
      const cash = Math.round((price * mult) / 10) * 10;
      if (cash > spare) break;
      const give = { props: [], cash, cards: 0 };
      if (ok(to, give, get)) return send(to, give, get);
    }
  }
  void NONE;
  return null;
}

function bestBuild(g, pi) {
  const keep = reserve(g, pi);
  const cash = g.players[pi].cash;
  let best = null, bs = -Infinity;
  for (const i of E.PROPS) {
    if (!E.canBuild(g, pi, i) || cash - E.houseCost(i) < keep) continue;
    const s = E.SPACES[i], h = g.own[i].h;
    const score = (s.rent[h + 1] - s.rent[h]) / E.houseCost(i) - ORDER.indexOf(s.group) * 0.05 - h * 0.2;
    if (score > bs) { bs = score; best = i; }
  }
  return best;
}

function bestUnmortgage(g, pi) {
  const cash = g.players[pi].cash, keep = reserve(g, pi) + 150;
  const list = E.propsOf(g, pi).filter((i) => g.own[i].m && cash - E.unmortgageCost(i) >= keep);
  list.sort((a, b) => (E.ownsSet(g, pi, E.SPACES[b].group) - E.ownsSet(g, pi, E.SPACES[a].group)) || E.SPACES[a].price - E.SPACES[b].price);
  return list[0] ?? null;
}

/** Raise cash for the first debt: mortgage loose property, sell buildings, then mortgage the rest. */
function raiseCash(g, pi) {
  const owed = g.debts[0].amt;
  if (E.raisable(g, pi) < owed) return { type: 'bankrupt' };
  const mine = E.propsOf(g, pi);
  const loose = mine.filter((i) => E.canMortgage(g, pi, i) && !(E.SPACES[i].type === 'street' && E.ownsSet(g, pi, E.SPACES[i].group)));
  loose.sort((a, b) => E.SPACES[a].price - E.SPACES[b].price);
  if (loose.length) return { type: 'mortgage', sp: loose[0] };
  const sells = mine.filter((i) => E.canSell(g, pi, i));
  sells.sort((a, b) => ORDER.indexOf(E.SPACES[b].group) - ORDER.indexOf(E.SPACES[a].group) || E.houseCost(a) - E.houseCost(b));
  if (sells.length) return { type: 'sell', sp: sells[0] };
  const rest = mine.filter((i) => E.canMortgage(g, pi, i));
  rest.sort((a, b) => E.SPACES[a].price - E.SPACES[b].price);
  if (rest.length) return { type: 'mortgage', sp: rest[0] };
  return { type: 'bankrupt' };
}

/** A bot's auction bid for pi, or null to hold. */
export function auctionBid(g, pi) {
  const A = g.auction;
  if (!A || A.by === pi || A.out.includes(pi) || g.players[pi].out) return null;
  const cash = g.players[pi].cash;
  const limit = Math.min(propWorth(g, pi, A.sp) * (0.92 + ((pi * 37 + A.sp * 11) % 17) / 100), cash - 30);
  const step = A.bid < 100 ? 10 : A.bid < 400 ? 20 : 50;
  const next = A.bid + step;
  return next <= limit ? next : null;
}

/** The bot's action for player pi, or null if it has nothing to do. opts.lite: a person timed out, so only do what the turn needs. */
export function botMove(g, pi, opts = {}) {
  const me = g.players[pi];
  if (!me || me.out || g.phase === 'over') return null;
  if (g.phase === 'auction') return auctionBid(g, pi);
  if (g.phase === 'debt') return g.debts[0]?.pi === pi ? raiseCash(g, pi) : null;
  if (g.phase === 'trade') return g.trade?.to === pi ? { type: 'tradeReply', ok: !opts.lite && wantsTrade(g, pi, g.trade) } : null;
  if (pi !== g.turn) return null;
  if (g.phase === 'buy') {
    const i = g.offer, price = E.SPACES[i].price;
    if (me.cash < price) return { type: 'auction' };
    const worth = propWorth(g, pi, i);
    const keep = worth > price * 1.5 ? 0 : reserve(g, pi) * 0.6;
    return me.cash - price >= keep ? { type: 'buy' } : { type: 'auction' };
  }
  if (!opts.lite) {
    const b = bestBuild(g, pi);
    if (b != null) return { type: 'build', sp: b };
    const u = bestUnmortgage(g, pi);
    if (u != null) return { type: 'unmortgage', sp: u };
    if (!me.jail) { const t = proposeTrade(g, pi); if (t) return t; }
  }
  if (g.phase === 'roll') {
    if (me.jail) {
      let danger = 0;
      for (const i of E.PROPS) { const o = g.own[i]; if (o.o >= 0 && o.o !== pi) danger += o.h; }
      const stay = g.turns > 24 && danger >= 8;
      if (!stay && me.cards.length) return { type: 'useCard' };
      if (!stay && me.cash >= E.JAIL_FINE + reserve(g, pi) / 2) return { type: 'payJail' };
    }
    return { type: 'roll' };
  }
  if (g.phase === 'done') return { type: 'endTurn' };
  return null;
}
