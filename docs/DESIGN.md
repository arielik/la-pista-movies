# Design notes · La Pista Movies

The engine comes from La Pista Musical. This covers how it works and what changed for video.

## Architecture

```
 phones (player, judge) ──ws──┐                      ┌── media/ (files, media/clips/)
 TV/laptop (host) ────────ws──┴── Node server ───────┤
        │                         Room state machine └── data/titles.json
        └── YouTube IFrame
```

- **One authoritative server.** Clients send intents (`buzz`, `guess`, `play`, …). The server sends full state snapshots, plus `media` commands to the host only.
- **`Room` is pure.** It takes a clock and an RNG and emits events, so tests need no sockets or real timers.

## State machine

`lobby → intro (kind) → [round: playing → window] × 3–5 → reveal → next title … → gameover`

- `playing`: a clip runs. `window`: 5 s to buzz after it, or 12 s for the written and picture clues.
- A buzz moves to `buzzing` (a 40 ms tie window), then `guess` (10 s), then `bonus` (12 s each) for the director, actors and year questions that are on and that the title has data for. The year stays hidden until the reveal while its question is on.
- A guess is checked against the whole library: if it is closer to another title, it is wrong ("Fargo" is not a typo of "Argo").
- A buzz freezes the round: the clip stops and resumes where it was after a wrong guess.
- With a judge, every round starts with a `cue` phase that waits for the judge's ▶.

## Keeping the answer secret

- Players' state carries no title before the reveal; only the judge's view has the answer sheet.
- Files are served from one-time addresses. Picture clues use `mediaToken`, which phones know. Clips use a separate `clipToken`, which only the host gets, so a phone can't open the scene early.
- The host browser does receive YouTube video ids. Someone with developer tools open on the TV could look them up.
- YouTube shows a video's title when it is paused or starting. `screen.js` therefore keeps a cover over the players and opens it only while a clip is really playing. The iframe is three times as tall as the screen, so its title bar and logo fall outside.
- `zoom` on a clip crops logos and titles burnt into the video.

## Clips

Each title has up to three: `music`, `scene`, `famous`. If one is missing, `clipNameFor` picks a stand-in. A clip is `{ type: 'youtube', videoId, at }` or `{ type: 'file', path, at }`.

`npm run download` names its files `<title>-<clip>-<videoId>-<at>`, and `clipFor` prefers such a file over streaming. Changing the video or second in the editor changes the name, so an outdated download is never used.

The host has two players, one for the soundtrack and one for video, so the video buffers during the first round. When a clip can't play, the host reports `clipFailed` and the room moves to the next clue.

## Fairness

**Clock sync.** Each client runs NTP-style pings and keeps the lowest-RTT sample of the last 12. That estimates `serverTime − performance.now()` to within a few ms on a LAN.

**Buzzer race.** Each buzz carries the *tap time* (`PointerEvent.timeStamp` converted to server time). Packets that arrive within 40 ms of the first buzz are compared by tap time, so a phone on worse Wi-Fi isn't penalized. A client can't use this to cheat: claimed times are clamped to `[arrival − 150 ms, arrival]`.

## Judge

One per room. The seat has a token, so the judge's phone can reconnect and any other device is refused. Freeing the seat rotates the link. There is no "judge at the main computer" mode: everyone needs that screen to see the scenes. A judge without a phone can open the link on a second computer.

## AI modes (coming soon)

The lobby teases playing against the AI. The bots in `server/bots.js` work in the engine (`allowAi: true`) but are switched off in the app.

## Known limitations

- YouTube can show ads or refuse a video by country. Downloaded clips avoid both.
- `npm run check` can't see country blocks.
- Rooms live in memory: restarting the server ends the game.
