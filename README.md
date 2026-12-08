# Party Games

Free browser party games for 1 to 8 players on any device. One person hosts a room and shares the link or QR code. Nobody needs an account or an install.

- **Color Clash** (`/cards/`): a fast color-matching card game with bots.
- **Draw and guess** (`/draw/`): draw the secret word while others guess.
- **Emoji Movie Guess** (`/emoji/`): name the movie from emojis. Sets for Hollywood, Bollywood, Tollywood, plus Tamil, Malayalam and Kannada. Solo or up to 8 players.
- **Odd One Out** (`/odd/`): everyone gets the same secret word except the imposter. One-word clues, star ratings, a vote and a last-chance guess. 3 to 8 players, bots optional.
- **Ludo Knights** (`/ludo/`): Ludo with sword-wielding knights, duels and bots. The board grows to 6 or 8 paths for bigger groups.

## How rooms work

The games are static files on GitHub Pages. Devices connect to each other directly over WebRTC, using [PeerJS](https://peerjs.com) for matchmaking. The host's browser runs the game, and everyone else sends moves to it.

- **Share without leaving:** the lobby has a Share button (the phone's native share sheet), Copy link, and a QR code.
- **Reconnects:** when a phone wakes up or comes back online, it rejoins its seat on its own. If a player disconnects on their turn, a bot plays for them until they're back.
- **Host handoff:** the host keeps a backup of the game on the next two players. If the host is gone for about 20 seconds, the next player takes over with the same room code, and the old host rejoins as a normal player.
- **Reloads:** if the host reloads the page, the room reopens from a copy saved on the device.

## Develop

No build step is needed. Serve the folder with any static server, for example `python3 -m http.server`, and open http://localhost:8000. Run `node tests/engine.test.mjs` to test the card rules, `node tests/emoji.test.mjs` to test the emoji puzzles and answer matching, `node tests/ludo.test.mjs` to test the Ludo rules, and `node tests/odd.test.mjs` to test Odd One Out.
