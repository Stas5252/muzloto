# MuzLoto

[Play in your browser](https://stas5252.github.io/muzloto/) · [Инструкция на русском](README.ru.md) · [Report a problem](https://github.com/Stas5252/muzloto/issues/new)

MuzLoto brings two party games to a shared screen. In **music bingo**, players listen for the songs on their cards. In **Вне очереди**, a live quiz, they use their phones as buzzers or answer together. The person who starts the quiz can play too.

The game interface and built-in question packs are in Russian. The instructions below include the button labels you’ll see on screen.

## Try a round on one phone

1. Open the [quiz](https://stas5252.github.io/muzloto/quiz/) and tap **Без ведущего** (play without a host).
2. Pick **Разминка · 12 вопросов** (12-question warm-up). Under **Правила** (rules), select **Все отвечают одновременно** (everyone answers together).
3. Tap **Создать комнату** (create room), then **Я тоже играю** (join as a player). Enter your name and tap **Войти** (join).
4. Tap **Начать игру** (start). Answer on your phone. The game reveals the solution and updates the scores.

For a group, share the room link or let friends scan the QR code before you start. The quiz supports up to 12 players. Keep the room creator’s tab open throughout the game.

## Choose a game

| Mode | How it works |
| --- | --- |
| [Music bingo](https://stas5252.github.io/muzloto/muzloto.html) | Each song has a number. The host draws tracks at random, players mark matches, and the game checks bingo claims against the draw history. |
| Automatic quiz · Кто быстрее | A player picks a topic. After the signal, the fastest player gets the first attempt. A wrong answer costs points and passes play to the next person. Choose typed answers or multiple choice in the lobby. |
| Automatic quiz · Все отвечают одновременно | Everyone answers before the timer expires. The game scores answers and awards a bonus for a run of correct answers. |
| Hosted quiz · С ведущим | A human host runs the board, judges answers and manages the final wagers. Use **Редактор вопросов** to edit questions, add pictures or export a pack as JSON. |

### Host music bingo

Open the [host controls](https://stas5252.github.io/muzloto/tv.html). Select at least 9 tracks for a 3×3 card or 16 for a 4×4 card. Tap **Создать комнату**, let players scan the QR code, then tap **Начать игру**. Players can also open the [player page](https://stas5252.github.io/muzloto/play.html).

To use recordings you have permission to play, choose **Подключить папку с музыкой** and check how many tracks matched. Local files play on the device that selected them.

### Add a TV or projector

Open the [shared screen](https://stas5252.github.io/muzloto/screen.html) in the TV browser. On the host device, tap **Подключить ТВ** and enter the code displayed on the TV. If the screen is silent, enable audio on the TV itself. The TV pairing code connects a display. Players join through the room invitation.

## Run locally

You’ll need Git, Node.js and npm. Run these commands on a computer connected to the same trusted network as the players.

```sh
git clone https://github.com/Stas5252/muzloto.git
cd muzloto
npm ci
npm start
```

Open [the menu](http://localhost:3000/) or [the quiz](http://localhost:3000/quiz/) on that computer. For phones, use the computer’s Wi-Fi address printed by the server in place of `localhost`. If a QR code points to the wrong network, reopen the host page using the Wi-Fi address before sharing it.

The server listens on all interfaces and uses port 3000 by default. Set `PORT` to change it. To allow leaderboard resets, set `MUZLOTO_STATS_RESET_PASSWORD` in the server environment. Online previews and cloud audio still need internet access.

## Development

The Node server serves [public/](public/) at the site root and [quiz/](quiz/) at `/quiz/`. The quiz uses [Socket.IO locally and network relays on GitHub Pages](quiz/relay.mjs). Start with [game rules](quiz/game.mjs), [automatic hosting](quiz/auto.mjs) or [the quiz interface](quiz/app.mjs).

Run the checks separately from the project root after installing dependencies.

| Command | Coverage |
| --- | --- |
| `npm run test:rules` | Winning patterns on 3×3 and 4×4 cards |
| `npm run test:quiz` | Hosted and automatic quiz rules |
| `npm run test:server` | Room lifecycle and player connections |

When reporting a problem, include the game mode, device, browser, steps to reproduce and what you expected to happen. Omit private room links, passwords and player details.

## License

The [MIT License](LICENSE) covers Stanislav Butov’s original application code and documentation. Music, recordings, artwork, photographs, fonts, question and song collections, and third-party software are outside this grant, including content embedded in source files or copied into distribution folders. Their respective owners retain their rights. See the [quiz photo credits](https://stas5252.github.io/muzloto/quiz/credits.html) for individual attributions and terms.
