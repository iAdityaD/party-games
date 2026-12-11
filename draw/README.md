# Doodlebop (draw and guess)

One player draws a secret word, everyone else races to guess it in the chat. 2 to 8 players, each on their own phone or computer.

- **Rooms:** the host taps *Create a room* and shares the link, the QR code, or the 4-letter code. The Share button opens the phone's share sheet on top of the game, so the host stays in the room.
- **Turns:** everyone draws once per round (1 to 6 rounds, 45 to 120 seconds each). The drawer picks one of three words. Letters are revealed as hints as time runs down.
- **Scoring:** faster guesses earn more points, the first correct guess gets a bonus, and the drawer earns points for each player who guesses.
- **Reconnects:** if a phone locks or switches apps, it rejoins its seat (with its score) when it comes back.
- **Host handoff:** if the host is gone for about 30 seconds, the next player in the room takes over hosting with the same room code. If the old host comes back, they rejoin as a player.
- **Word sets:** the host picks any mix of sets in the lobby: Everyday things, Animals, Food, Computer science, Hollywood movies, Hindi movies, Telugu movies (about 250 Hollywood and Telugu titles from every era, 110 Hindi, hits and famous flops), Sports & games, Places & landmarks, and Jobs & actions. "All mixed" turns them all on, and the host can add their own words (kept hidden from other players).
- **Fewer repeats:** the host's device remembers the last 600 words it dealt and offers fresh ones first in later games.
- **Practice solo:** draw random words against a 60-second timer to try the tools.

## Code

- `js/net.js` is the room layer, on the shared Firebase room core (`../shared/fire.js`). It only moves JSON messages.
- `js/game.js` holds the game rules. It runs only in the host's browser.
- `js/board.js` is the canvas. Every stroke, fill, undo, and clear is an op that is sent to everyone and replayed in order.
- `js/app.js` is the UI.

Third-party code in `vendor/`: [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 1.4.4 (MIT).
