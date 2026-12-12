# Stat Attack card list

Every card comes from a list. There are two places for it:

1. **`stat/cards.json`** in this repo. This is the base list that ships with the game.
2. **The Firebase Realtime Database, under `cards/stat`.** The game reads this when it opens and adds it
   to the base list. Players can read it, but nobody can write to it from the game. You edit it in the
   Firebase console, which is allowed for the project owner whatever the rules say.

If the database can't be reached, the game plays with the base list.

## Add a card in the database

1. Firebase console → **Realtime Database** → **Data**.
2. The first time only, make the path: hover over the top line (the database's name), press **+**, type
   `cards` as the key and press **+** beside it to add a child `stat`, then a child `myth` under `stat`
   (use `heroes` or `stars` for those decks). Give the last one any value for now, press **Add**, and
   it is replaced when you add the first card.
3. Hover over `myth` and press **+**. Type a short key for the card, such as `shani`, then press **+**
   beside it and add these children one by one (each is a key and a value):

| Key | Value |
| --- | --- |
| `name` | `Shani` |
| `icon` | `🪐` |
| `tier` | `Tamra` |
| `stats` | `70, 75, 88, 95, 60` |
| `source` | `Puranas` |
| `line` | `Son of Surya, lord of the planet Saturn` |

4. Press **Add**. The card shows up the next time someone opens the game.

The same entry as JSON, for reference:

```json
"shani": { "name": "Shani", "icon": "🪐", "tier": "Tamra", "stats": "70, 75, 88, 95, 60", "source": "Puranas", "line": "Son of Surya, lord of the planet Saturn" }
```

## Fields

| Field | What it is |
| --- | --- |
| `name` | The card's name. It must not already be in that deck. |
| `icon` | One emoji. |
| `tier` | One of the deck's tiers. Heroes: `S class`, `A class`, `B class`, `C class`, `D class`. Mythology: `Vajra`, `Swarna`, `Rajat`, `Tamra`, `Loha`. Film Stars: `Legendary`, `Rare`, `Gold`, `Silver`, `Bronze`. |
| `stats` | Five numbers in the deck's stat order, as text with commas (or a list). Heroes: Strength, Speed, Intelligence, Durability, Power (0 to 100). Mythology: Strength, Weapon skill, Wisdom, Divine boons, Feats (0 to 100). Film Stars: years active, feature films, biggest film's worldwide box office in crore, acting awards, languages. |
| `source` | Heroes: the publisher. Mythology: the text, such as `Ramayana`. |
| `line` | Mythology: a short line on what the texts tell. Film Stars: the biggest film. |
| `industry`, `check` | Film Stars only: the film industry, and `checked`, `headline` or `draft`. |

## Change or hide a bundled card

Use the same key as in `cards.json` (the key is the name in lower case with dashes, such as `iron-man`).
An entry with that key replaces the bundled card. An entry with `"off": true` hides it.

## Keep the game fair

Give every card one stat that is clearly lower than its others, so even a top-tier card can lose.
For a god or avatar, pick the side their stories dwell on least. The tests in `tests/stat.test.mjs`
check this for the base list; cards added in the database aren't checked, so keep to the same idea.
A broken entry (no name, an unknown tier, or not five numbers) is skipped, and the rest still load.
