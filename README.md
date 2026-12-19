# Party Games

Free browser party games for 1 to 8 players on any device. One person hosts a room and shares the link or QR code. Nobody needs an account or an install.

- **Color Clash** (`/cards/`): a fast color-matching card game with bots.
- **Draw and guess** (`/draw/`): draw the secret word while others guess.
- **Emoji Movie Guess** (`/emoji/`): name the movie from emojis. Sets for Hollywood, Bollywood, Tollywood, plus Tamil, Malayalam and Kannada, an Anime set of shows famous in India (English titles), and several emoji clue sets per title so clues change between games. Solo or up to 8 players.
- **Odd One Out** (`/odd/`): everyone gets the same secret word except the imposter. One-word clues, star ratings, a vote and a last-chance guess. 3 to 8 players, bots optional.
- **Stat Attack** (`/stat/`): a stat battle card game with three card pools (the 70 most famous Heroes & Villains, the 70 best-known figures of Mythology, and 200+ Film Stars), each in five tiers. Played by real trump-card rules: everyone plays the top card of their pile, the winner calls the next stat, won cards go to the bottom, and a tie replays with the same caller. Heroes and Mythology cards carry six stats on their own scales, like Ben 10 cards: Rank (lowest wins), Power up to 9,999, Damage in tonnes, Speed in km/h, Brains out of 10 and Weight in kg (lightest wins), plus a Special move; Mythology has Rank, Shakti, Victories, Astras, Wisdom and Age. Once a game each player can call Ulta to flip a call so the lowest number wins, and each ranked deck has a Giant Killer (Ant-Man, Vamana) that beats any top-tier card. Every game draws a fresh 36-card pack with a fixed share from each tier and deals it evenly, so everyone holds the same number of cards; any leftovers start in the middle pile for the first player to win a round. Pick your card's best stat; the highest value takes every card on the table. Cards come from `stat/cards.json`, and cards added in the database under `cards/stat` (`heroes2`, `myth2`, `stars`) join them without a code change (see `stat/CARDS.md`). 2 to 8 players, bots with three levels.
- **Dice Quest** (`/snakes/`): a dice race on three boards. **Classic** is the numbered 1 to 100 grid with 8 ladders and 8 snakes. **Wildwood Trail** (a jungle spiral) and **Starfall Run** (a space route) have 100 spaces each with shortcuts, hazards, traps, a wormhole, and instruction spaces that draw from a shuffled deck of 40 cards, so the same space does something different each time. Some cards let you pick a player, a card or your next number. Exact roll to win is a room setting. 1 to 8 players, bots, and an Auto button. Board data is in `snakes/boards.js`, and the card effect language is described in `snakes/engine.js`.
- **Tycoon Town** (`/tycoon/`): a property trading board game for 2 to 8 players on an original 40-space city board. Buy streets, stations and utilities, or auction them when the player who lands passes. Own a whole colour set to double rent and build up to four houses and a hotel, evenly across the set, from a bank with 32 houses and 12 hotels. Rent for stations goes up with each one you own, and utilities charge 4 or 10 times the dice. Surprise and Town Fund cards, a Lockup (roll doubles, pay ₹50 or use a Get Out card, and pay on the third miss), Income and Luxury Tax, mortgages at half price (10% to lift), trades of property, cash and cards, and bankruptcy that hands everything to the creditor. Optional time limit (richest player wins) and an optional Chill Zone pot. Bots, an Auto button, and pass-and-play. Rules are in `tycoon/engine.js`, the board is in `tycoon/board.js`, and the bots are in `tycoon/bots.js`.
- **Ludo Knights** (`/ludo/`): Ludo with sword-wielding knights, duels and bots. The board grows to 6 or 8 paths for bigger groups. Everyone sees their own castle at the bottom left, and each player picks their knight color in the room. A Space board theme (planets, wormhole portals, astronaut knights) can be picked on each device.

## Apps for Android and iPhone

The same games come as apps (`app/`, see [app/README.md](app/README.md)). The home page has download buttons; the Android one gets `PartyGames.apk` from the latest GitHub Release, which the **Build the apps** workflow publishes on every push to `main`. The apps add an **Offline** mode: phones in the same room play a party over Bluetooth and Wi-Fi with no internet (`shared/nearby.js`, `shared/nearby-db.js`). Privacy policy: `/privacy.html`.

## How parties work

Online play happens in a **party room** (`/party/`):

1. The host taps *Start a party* and types the group passcode. They get a 6-character party code, a Share button, a link and a QR code.
2. Friends open the link and tap *Ask to join*. The host taps ✅ or ❌ for each one. Nobody gets in without the host's tap, and the host can remove anyone.
3. The party lobby lists, top to bottom: **+ Invite** (the code and QR code in a pop-up) and **Log off** (with a warning first), the players with a colour-coded status, tonight's scores, and the games with a Play button each. The host (called the admin in the party room) sees join requests in the players list with a **Let in** button, and 🤵 Admin and 🦵 Kick beside each player.
4. The host picks a game and everyone's screen switches to it. When the host goes back to the party, everyone comes back. Tonight's scores count wins across all the games and crown a champion of the night.

Every game's lobby has the same layout (`shared/lobby.js`), and every page shares the same small UI pieces (`shared/ui.js`): toasts, yes/no pop-ups drawn in the game's own style (no browser alert, confirm or prompt boxes), and a *Joining the party* screen shown while a game page connects, so the old start menu never flashes before the lobby. The **+ Invite** button at the top opens the party code, QR code and share buttons, and **?** opens the full rules. Players see a short summary of the game, an *I'm ready* button and the players list at the bottom. The host sees the game settings, the players list with who is ready, and the Start button, which stays off until every player who is here has tapped *I'm ready* (players who are away don't hold it up).

The home page has three modes (four in the apps, with Offline), and a Get the app box with the downloads. **Solo** lists the games you can play against bots (or alone, for Emoji Movie Guess). **Pass & play** lists the games several people can play on one shared device: Ludo Knights and Dice Quest. **Online** creates or joins a party room, where the host picks from every game. A game page opened with `?play=solo` or `?play=pass` shows only that way to play.

Under the hood:

- **Any network:** parties live in a Firebase Realtime Database (`shared/fire.js`), so players can be on home Wi-Fi, office Wi-Fi or mobile data. Each device signs in anonymously.
- **Host runs the game:** the host's browser runs the rules. Everyone else sends moves through the database, and the host writes back each player's own view, so nobody can see another player's hand.
- **Locked down:** `database.rules.json` only lets approved members read or write their party, keeps the passcode check unreadable, limits sizes, rate-limits join requests and stops anyone but the host from changing the game.
- **Reconnects and host handoff:** a phone that drops comes back to its seat on its own, and the page redials at once instead of waiting out Firebase's growing back-off. A player whose connection is down sees a note with a Refresh button. Every open page says "still here" every 8 seconds, so a locked phone or a dead connection counts as away after about 25 seconds, and a bot plays that player's turns until they're back. If the host closes the page, the next player takes over after about 15 seconds (about 35 seconds if the host's phone is locked), with a backup of the game, and the old host rejoins as a player. The party's creator gets hosting back on their own about 3 seconds after they return, with the game carrying on. The host can also hand over with *Make host* in the party room; a hand-over on purpose is not undone.
- **Fair dice:** Ludo rolls use the browser's secure random source, so each face comes up exactly 1 time in 6.
- **Fresh files after a deploy:** the Pages deploy stamps every local script and stylesheet link with the commit (`.github/stamp-assets.mjs`), so a browser never mixes a cached old module with new pages.
- **Party lifetime:** a party closes once nobody has been in it for 5 minutes, or 6 hours after it started (with a 10-minute warning, then everyone gets the final scores). Closed parties can't be opened again and are deleted by the next party that starts. The host can also end a party at any time.

## Firebase setup

1. Authentication → Sign-in method: enable **Anonymous**.
2. Rules publish themselves: the **Publish database rules** GitHub Action sends `database.rules.json` to Firebase every time it changes on `main`. It needs a one-time key:
   - Firebase console → Project settings → Service accounts → **Generate new private key**. A `.json` file downloads.
   - GitHub repo → Settings → Secrets and variables → Actions → **New repository secret**. Name it `FIREBASE_SERVICE_ACCOUNT` and paste the whole file as the value. Then delete the downloaded file.
   - To publish right away, open Actions → Publish database rules → **Run workflow**.
   Without the secret the action only shows a warning, and you can still paste the rules in Realtime Database → Rules by hand.
3. Open `/party/key.html` on the site, type the group passcode, and copy the code it shows. In Realtime Database → Data, add `config` → `partyKey` with that code as the value. Only this scrambled code is stored.

The web config is in `shared/firebase-config.js`. The SDK is bundled in `shared/vendor/firebase.js` (Firebase JS SDK 13.4.0: app, auth, database). For local tests, set `window.PG_FIREBASE_EMULATOR = { host: '127.0.0.1', db: 9000, auth: 9099 }` before the page loads and run `firebase emulators:start --only database,auth`.

## Develop

No build step is needed. Serve the folder with any static server, for example `python3 -m http.server`, and open http://localhost:8000. Run `node tests/engine.test.mjs` to test the card rules, `node tests/emoji.test.mjs` to test the emoji puzzles and answer matching, `node tests/ludo.test.mjs` to test the Ludo rules, `node tests/odd.test.mjs` to test Odd One Out, `node tests/draw.test.mjs` to test Doodle Draw chat and near-miss letters, `node tests/stat.test.mjs` to test the Stat Attack rules, deck balance and bots, `node tests/snakes.test.mjs` to test the Dice Quest rules, `node tests/tycoon.test.mjs` to test the Tycoon Town rules and bots, `node tests/lobby.test.mjs` to test the shared lobby that every game uses, and `node tests/party.test.mjs` to test the party room lobby.
