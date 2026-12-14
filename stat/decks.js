// Stat Attack decks. The meta for each deck (stat names, scales, tiers, looks) lives here; the cards come
// from a list, so adding a card means adding one entry and no code:
//   1. stat/cards.json in this repo, bundled with the game (the base list), and
//   2. the Firebase Realtime Database under cards/stat/<dbKey>/<key>, read when the game opens.
//      An entry there adds a card, or replaces the bundled card with the same key; "off": true hides one.
// Each entry: name, icon, tier (the tier's name, like "Vajra" or "S class"), stats (five numbers in the
// deck's stat order: six for Heroes and Mythology, five for Film Stars), plus source and line (Heroes: source is the publisher; Mythology: the text and a
// short line; Film Stars: line is the biggest film, with industry and check), and giantKiller: true for
// the deck's Giant Killer.
// Every stat has its own scale, like a real trump card. Rank is 1 for the strongest card in the deck and
// the lowest Rank wins; the deck's `low` list marks every stat where the lowest number wins.
// Heroes (six stats, like Ben 10 cards): Rank, Power (100 to 9,999), Damage in tonnes per hit, Speed in km/h,
// Brains (1 to 10), Weight in kg (lightest wins), plus a Special move.
// Mythology (six stats): Rank, Shakti (100 to 9,999), Victories (famous battles won), Astras (named divine
// weapons), Wisdom (1 to 10), Age in years
// by the stories' own reckoning (gods are as old as the ages they rule; chiranjeevis are still alive).
// Film Stars stats are facts: years active (from the first film role at 16 or older to 2026, or to the last
// film for stars who have passed away), feature films, the biggest Indian film's worldwide box office in crore
// rupees, National Film Award plus Filmfare acting wins, and languages. Film Stars check is how far the facts
// were checked: 'checked' (box office against a closing figure), 'headline' (box office from a report while
// the film was running) or 'draft' (not confirmed yet).
// Every bundled card has a strong stat and a weak one (tests/stat.test.mjs checks it).
// Inside the game a card is { n name, i icon, r tier (0 top), s stats, f fact line, c industry, k check, gk giant killer, sp special move, key }.

export const DECK_ORDER = ['heroes', 'myth', 'stars'];

export const DECKS = {
  heroes: {
    name: "Heroes & Villains",
    short: "Heroes",
    theme: "comic",
    icon: "💥",
    blurb: "The most famous heroes and villains of Marvel, DC and Indian screens",
    note: "Six stats, each on its own scale, like the Ben 10 cards. Rank 1 is the strongest card and the lowest Rank wins. Power runs from 100 to 9,999, Damage is tonnes per hit, Speed is in km/h, Brains is out of 10, and the lightest Weight wins. Every card has a Special move. Classes follow Rank. Ant-Man is the Giant Killer: he beats any S class card. Names only, no official art.",
    dbKey: "heroes2",
    stats: ["Rank", "Power", "Damage", "Speed", "Brains", "Weight"],
    low: [true, false, false, false, false, true],
    tiers: ["S class", "A class", "B class", "C class", "D class"],
    tierTag: ["S", "A", "B", "C", "D"],
    looks: ["prism", "gold", "silver", "bronze", "plain"],
    cards: [],
  },
  myth: {
    name: "Mythology",
    short: "Mythology",
    theme: "temple",
    icon: "🏹",
    blurb: "The best-known gods, avatars, heroes, sages and asuras of the epics and Puranas",
    note: "Six stats, each on its own scale. Rank 1 is the strongest card and the lowest Rank wins. Shakti runs from 100 to 9,999, Victories counts the famous battles and duels they won, Astras counts the named divine weapons the stories give them, Wisdom is out of 10, and Age is in years by the stories' own reckoning. Every card has a weak side; for gods and avatars it is the side their stories dwell on least, never a judgement of them. Tiers are named for metals, from Vajra (diamond) down to Loha (iron), and follow Rank. Vamana is the Giant Killer: he beats any Vajra card.",
    dbKey: "myth2",
    stats: ["Rank", "Shakti", "Victories", "Astras", "Wisdom", "Age"],
    low: [true, false, false, false, false, false],
    tiers: ["Vajra", "Swarna", "Rajat", "Tamra", "Loha"],
    tierTag: ["Vajra", "Swarna", "Rajat", "Tamra", "Loha"],
    tierMeaning: ["thunderbolt diamond", "gold", "silver", "copper", "iron"],
    looks: ["prism", "gold", "silver", "copper", "iron"],
    cards: [],
  },
  stars: {
    name: "Film Stars",
    short: "Film Stars",
    theme: "marquee",
    icon: "🎬",
    blurb: "Legends and today's stars of Telugu, Tamil, Kannada, Malayalam and Hindi cinema",
    note: "Facts, not opinions: years acting, feature films, biggest film worldwide (crore rupees), National and Filmfare acting awards, and languages acted in. Tiers show how strong a card is in play. Figures marked draft are not confirmed yet.",
    dbKey: "stars",
    stats: ["Years active", "Films", "Box office", "Awards", "Languages"],
    low: [false, false, false, false, false],
    tiers: ["Legendary", "Rare", "Gold", "Silver", "Bronze"],
    tierTag: ["Legendary", "Rare", "Gold", "Silver", "Bronze"],
    looks: ["prism", "violet", "gold", "silver", "bronze"],
    cards: [],
  },
};

/** True when the lowest number wins on this stat. */
export const isLow = (deck, s) => !!DECKS[deck]?.low?.[s];

/** A number the Indian way: 30 lakh, 4.6 cr, or 9,999 with commas. */
function indian(v) {
  const short = (x) => String(+x.toFixed(x < 100 ? 1 : 0));
  if (v >= 1e7) return short(v / 1e7) + ' cr';
  if (v >= 1e5) return short(v / 1e5) + ' lakh';
  return Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}
/** A stat as it reads on a card, with its unit. */
export function fmtStat(deck, s, v) {
  if (deck === 'stars') return s === 2 ? '₹' + Number(v).toLocaleString('en-IN') + ' cr' : s === 0 ? v + ' yrs' : String(v);
  if (s === 0) return '#' + v;
  if (s === 4) return v + '/10';
  if (deck === 'heroes') return s === 2 ? indian(v) + ' t' : s === 3 ? indian(v) + ' km/h' : s === 5 ? indian(v) + ' kg' : indian(v);
  if (s === 2) return v + (v === 1 ? ' win' : ' wins');
  return s === 5 ? indian(v) + (v === 1 ? ' yr' : ' yrs') : indian(v);
}

/** The tier's name for a card, like "S class", "Vajra" or "Legendary". */
export const tierName = (deck, r) => DECKS[deck]?.tiers[r] ?? '';

/** A card by deck and index, or null. */
export const cardOf = (deck, i) => DECKS[deck]?.cards[i] || null;

// ---------- the card list ----------
let rev = 0;
let bundled = null;
/** Goes up every time the cards change, so caches built from them know to rebuild. */
export const cardsRev = () => rev;

/** Turns one list entry into a game card, or returns null (with the reason) if the entry is not usable. */
export function fromEntry(deck, key, e) {
  const d = DECKS[deck];
  if (!d || !e || typeof e !== 'object') return [null, 'not an object'];
  if (e.off) return [null, 'off'];
  const name = typeof e.name === 'string' ? e.name.trim() : '';
  if (!name || name.length > 40) return [null, 'needs a name'];
  // stats can be a list, an object with keys 0 to 4 (how the database stores a list), or text like "70, 99, 82, 98, 97".
  const stats = Array.isArray(e.stats) ? e.stats
    : typeof e.stats === 'string' ? e.stats.split(/[\s,]+/).filter(Boolean).map(Number)
    : e.stats && typeof e.stats === 'object' ? d.stats.map((_, i) => e.stats[i]) : null;
  const want = d.stats.length;
  if (!stats || stats.length !== want || !stats.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)) return [null, `needs ${want === 6 ? 'six' : 'five'} stats`];
  const t = String(e.tier ?? '').trim().toLowerCase();
  let r = d.tiers.findIndex((x) => x.toLowerCase() === t);
  if (r < 0) r = d.tierTag.findIndex((x) => x.toLowerCase() === t);
  if (r < 0) return [null, `tier must be one of ${d.tiers.join(', ')}`];
  const icon = typeof e.icon === 'string' && e.icon ? e.icon.slice(0, 8) : d.icon;
  const str = (v, n = 160) => (typeof v === 'string' ? v.slice(0, n) : '');
  const c = { key, n: name, i: icon, r, s: stats.slice() };
  if (e.giantKiller === true || e.giantKiller === 'true') c.gk = true;
  if (typeof e.special === 'string' && e.special.trim()) c.sp = e.special.trim().slice(0, 40);
  if (deck === 'heroes') c.f = str(e.source) || 'Comics';
  else if (deck === 'myth') c.f = `${str(e.source) || 'Tradition'}: ${str(e.line)}`;
  else { c.f = str(e.line) || 'to confirm'; c.c = str(e.industry, 30) || 'Indian'; c.k = ['checked', 'headline', 'draft'].includes(e.check) ? e.check : 'draft'; }
  return [c, ''];
}

/**
 * Builds every deck from the bundled list plus any extra entries (from the database, under each deck's dbKey).
 * Extra entries with a new key are added in key order after the bundled ones, so every player who read
 * the same list gets the same cards in the same order. Returns the entries that were skipped.
 */
export function applyCards(base, extra = null) {
  if (base) bundled = base;
  const skipped = [];
  for (const deck of DECK_ORDER) {
    const list = { ...(bundled?.[deck] || {}) };
    const dk = DECKS[deck].dbKey || deck;
    const more = extra?.[dk] && typeof extra[dk] === 'object' ? extra[dk] : {};
    for (const key of Object.keys(more).sort()) list[key] = more[key];
    const cards = [];
    const names = new Set();
    for (const [key, e] of Object.entries(list)) {
      const [c, why] = fromEntry(deck, key, e);
      if (!c) { if (why !== 'off') skipped.push(`${deck}/${key}: ${why}`); continue; }
      if (names.has(c.n.toLowerCase())) { skipped.push(`${deck}/${key}: ${c.n} is already in the deck`); continue; }
      names.add(c.n.toLowerCase());
      cards.push(c);
    }
    DECKS[deck].cards = cards;
  }
  rev += 1;
  return skipped;
}

/** A short fingerprint of a deck's cards, so a player can tell their list matches the host's. */
export function deckSig(deck) {
  let h = 2166136261;
  const s = DECKS[deck].cards.map((c) => `${c.key}|${c.r}|${c.s.join(',')}${c.gk ? '|gk' : ''}${c.sp ? '|' + c.sp : ''}`).join(';');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36) + '.' + DECKS[deck].cards.length;
}

// Load the bundled list before anything else uses the decks.
{
  const url = new URL('./cards.json', import.meta.url);
  let json;
  if (typeof window === 'undefined' && typeof process !== 'undefined' && process.versions?.node) {
    const fs = await import('node:fs');
    json = JSON.parse(fs.readFileSync(url, 'utf8'));
  } else {
    json = await (await fetch(url)).json();
  }
  applyCards(json);
}
