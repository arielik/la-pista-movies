# 🎬 La Pista Movies

A party game about naming **movies and series**, from the 90s to now, famous in Argentina and worldwide. Sister of *La Pista Musical*: the **big screen** (TV or laptop) plays the clips and shows the scores, and every player's **phone is a buzzer**. The earlier you name it, the more points you get. Runs in Spanish or English.

Each title is played over 3, 4 or 5 rounds, from hardest to easiest:

| Round | What you get | 3 rounds | 4 | 5 |
|---|---|---|---|---|
| Soundtrack | a few seconds of the theme or best known song, nothing on screen | ✓ | ✓ | ✓ |
| Written clue | the plot in one line, without names | | ✓ | ✓ |
| Title in pictures | emoji and/or photos | | | ✓ |
| Scene, no sound | a few seconds of video | ✓ | ✓ | ✓ |
| Famous scene | the well-known moment, with sound | ✓ | ✓ | ✓ |

Whether it's a movie or a series shows from the start (and the year too, if its bonus is off). Points drop each round: 100, 80, 60, 40, 20.

| Difficulty | Soundtrack | Scene | Famous scene |
|---|---|---|---|
| Hard | 4 s | 3 s | 5 s |
| Normal | 6 s | 5 s | 8 s |
| Easy | 10 s | 8 s | 12 s |

Buzz and the clip stops for everyone; you get 10 s to answer. A wrong answer locks you out and the clip resumes for the others.

## Quick start

Needs [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install
npm start            # asks: Idioma / Language [1] Español [2] English
npm run start:es     # or skip the question
```

The server prints the addresses:

1. Open the **host** address on the computer connected to the TV and click **Start the show** (browsers only allow sound after a click).
2. Players scan the QR code (same Wi-Fi) and enter a name.
3. Pick movies, series or both, Argentina, the world or both, and press **Start**.

`PORT`, `HTTPS_PORT` (default `PORT + 443`), `PISTA_LANG` and `PISTA_KEY` (a fixed host key) can be set as environment variables. The host key keeps players out of the editor, which holds the answers.

## Titles and clips

The library is `data/titles.json`: 547 titles from 1989 to 2025 (394 movies, 189 of them Oscar winners, and 153 series), listed with a link to every clip in [docs/TITLES.md](docs/TITLES.md) (spoilers!). Clips stream from YouTube out of the box, so the host computer needs internet. If YouTube refuses one (removed, or blocked in your country), the game moves on to the next clue and the server prints which clip it was, so you can swap it in the editor.

```bash
npm run check                          # does every video still exist and allow embedding?
npm run download -- --dry-run          # list the clips and seconds to download
npm run download                       # download only those seconds (10–16 per clip)
npm run download -- titanic argentina  # or some: ids, tags, movie, series, argentina, world
npm run list                           # rewrite docs/TITLES.md after editing
```

**Downloading** needs [yt-dlp](https://github.com/yt-dlp/yt-dlp) and ffmpeg. Files go to `media/clips/` and the game uses them automatically: no ads, no buffering, no internet. If YouTube limits your connection, wait and run it again; finished clips are kept.

**Copyright.** The clips belong to their owners. Keep downloads for personal use: `media/` is git-ignored, so don't commit it. YouTube's terms restrict downloading, and they also restrict covering or cropping the embedded player, which this game does to hide titles. Check them before using the game beyond a private party.

**The editor** (link in the lobby) adds and changes titles. Each one has three clips; for each, paste a YouTube link or upload a file, play it, and press **◀ now** at the right second. Use the 🔍 zoom to crop logos and captions out. A title missing a clip still works: the closest one it has stands in.

## Game modes

| Preset | How answers work |
|---|---|
| 🧑‍⚖️ **Team vs team · with a judge** | A judge, on their phone, paces the rounds and decides every answer. |
| 👥 **Team vs team · voice, no judge** | The player says the title to their phone, which transcribes it. A misheard answer gets one retry. |
| 🙋 **Everyone for themselves · typed** | The title is typed and checked automatically; small typos, original titles and aliases count. |
| 🎯 **Solo / together · score attack** | One player or the whole room against the maximum score. |

- **Teams (2–4):** points are pooled, and a wrong answer locks out the whole team for that round.
- **Movies, series or both:** the first choice in the lobby. **Only Oscar winners** narrows it down further; it goes by the `oscar` tag.
- **Bonus questions:** the title is the main score. Whoever names it is then asked for the director (the creator, for a series), the main actors and the year: 10 points, 5 for each of up to two actors, and 10 with one year of slack. A miss or a skip costs nothing. The surname alone counts ("Darín"), and both actors can go in one answer. Cartoons ask for characters instead of actors, and a question is left out when the title has no data for it. Set any of them to 0 to turn it off.
- **Host override:** without a judge, the host screen has ✓/✗ buttons in case the matcher gets one wrong.

### Playing with a judge

Press **📱 Show judge QR** in the lobby, let only the judge scan it, then hide it. Only one device can hold the seat; it reconnects after the screen locks, and **🚪 Free the judge seat** invalidates the old code.

- **Pacing:** before every round the game waits. Players tap **I'm ready** on their phones, and the judge sees who is ready and presses **▶ Play round**. The judge can also **🔁 Replay** a clip or **⏭ Skip** to the next round.
- **Answer sheet:** the judge sees title, director, cast, characters, year, accepted aliases, both clues and your notes.
- **Rulings:** after a buzz, the player says (or types) the answer, and the judge taps ✓ or ✗ for the title and then for each bonus question (for the actors, how many they got right).
- **Give this title to:** at any moment, the judge can hand the current title to any player or team, for example someone who shouted it without buzzing, or to nobody.
- **Score corrections:** −10 / +10 for each player or team, also after the last title, so the judge settles the final winner.

### Stats

Finished matches are saved to `data/stats.json`. The game over screen shows awards and a per-player table, and **`/stats`** is the all-time leaderboard. Players are matched by name, so use the same one every time.

### Voice mode setup

The phone's microphone only works on HTTPS pages. The server therefore also listens on **HTTPS, port 3443** with a self-signed certificate, and in voice mode the QR code points there.

1. The first time, each phone shows a certificate warning. Tap **Advanced → Proceed** (Chrome) or **Show Details → visit this website** (Safari), then allow the microphone.
2. Chrome on Android transcribes speech on Google's servers, so the phones need internet access. Safari on iPhone works too. Firefox has no speech recognition, so those players can type instead.
3. Choose the **voice language** in the lobby. Recognition works best when it matches how people say the titles; the default is *Español (Argentina)*.

Optional: install [mkcert](https://github.com/FiloSottile/mkcert) on each phone to get rid of the warning. That's not needed for a party.

## Project layout

```
server/game.js     authoritative state machine (pure, clock injected, unit tested)
server/clues.js    rounds per title, seconds per difficulty, written and picture clues
server/tracks.js   title library (data/titles.json) and which file or video a round plays
server/match.js    guess normalization + fuzzy matching
server/index.js    HTTP (static, media, editor API, QR) + WebSocket game channel
public/js/screen.js  the cinema screen: YouTube and file players under a cover
public/i18n/es.json  Spanish translations (English text is the key)
scripts/           clip download, source check, title list
test/              node:test suites (npm test)
```

More detail in [docs/DESIGN.md](docs/DESIGN.md).
