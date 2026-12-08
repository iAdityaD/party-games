# Party Games

Free browser party games for 1 to 8 players on any device. One person hosts a room and shares the link or QR code. Nobody needs an account or an install.

- **Color Clash** (`/cards/`): a fast color-matching card game with bots.
- **Draw and guess** (`/draw/`): draw the secret word while others guess.
- **Emoji Movie Guess** (`/emoji/`): name the movie from emojis. Sets for Hollywood, Bollywood, Tollywood, plus Tamil, Malayalam and Kannada. Solo or up to 8 players.
- **Odd One Out** (`/odd/`): everyone gets the same secret word except the imposter. One-word clues, star ratings, a vote and a last-chance guess. 3 to 8 players, bots optional.
- **Ludo Knights** (`/ludo/`): Ludo with sword-wielding knights, duels and bots. The board grows to 6 or 8 paths for bigger groups.

## How parties work

Online play happens in a **party room** (`/party/`):

1. The host taps *Start a party* and types the group passcode. They get a 6-character party code, a Share button, a link and a QR code.
2. Friends open the link and tap *Ask to join*. The host taps ✅ or ❌ for each one. Nobody gets in without the host's tap, and the host can remove anyone.
3. The host picks a game and everyone's screen switches to it. When the host goes back to the party, everyone comes back. Tonight's scores count wins across all the games and crown a champion of the night.

Solo play (with bots) works on each game's page without a party.

Under the hood:

- **Any network:** parties live in a Firebase Realtime Database (`shared/fire.js`), so players can be on home Wi-Fi, office Wi-Fi or mobile data. Each device signs in anonymously.
- **Host runs the game:** the host's browser runs the rules. Everyone else sends moves through the database, and the host writes back each player's own view, so nobody can see another player's hand.
- **Locked down:** `database.rules.json` only lets approved members read or write their party, keeps the passcode check unreadable, limits sizes, rate-limits join requests and stops anyone but the host from changing the game.
- **Reconnects and host handoff:** a phone that drops comes back to its seat on its own. If the host is gone for about 20 seconds, the next player takes over with a backup of the game, and the old host rejoins as a player.
- **Party lifetime:** a party closes once nobody has been in it for 5 minutes, or 6 hours after it started (with a 10-minute warning, then everyone gets the final scores). Closed parties can't be opened again and are deleted by the next party that starts. The host can also end a party at any time.

## Firebase setup

1. Authentication → Sign-in method: enable **Anonymous**.
2. Realtime Database → Rules: paste `database.rules.json` and publish.
3. Open `/party/key.html` on the site, type the group passcode, and copy the code it shows. In Realtime Database → Data, add `config` → `partyKey` with that code as the value. Only this scrambled code is stored.

The web config is in `shared/firebase-config.js`. The SDK is bundled in `shared/vendor/firebase.js` (Firebase JS SDK 13.4.0: app, auth, database). For local tests, set `window.PG_FIREBASE_EMULATOR = { host: '127.0.0.1', db: 9000, auth: 9099 }` before the page loads and run `firebase emulators:start --only database,auth`.

## Develop

No build step is needed. Serve the folder with any static server, for example `python3 -m http.server`, and open http://localhost:8000. Run `node tests/engine.test.mjs` to test the card rules, `node tests/emoji.test.mjs` to test the emoji puzzles and answer matching, `node tests/ludo.test.mjs` to test the Ludo rules, and `node tests/odd.test.mjs` to test Odd One Out.
