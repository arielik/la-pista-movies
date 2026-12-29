'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { TIE_WINDOW_MS, LEAD_MS, MAX_TAP_COMP_MS } = require('../server/game');
const { TITANIC, make, setup, plays } = require('./helpers');

test('round starts with the year and plays a few seconds of the soundtrack', () => {
  const { clock, room, media } = setup();
  assert.ok(room.start());
  assert.strictEqual(room.phase, 'intro');
  assert.strictEqual(room.view('player').revealed.year, 1997);
  assert.strictEqual(room.view('player').revealed.kind, 'movie');
  assert.strictEqual(room.view('player').result, null, 'answer must not leak');
  clock.advance(3000);
  assert.strictEqual(room.phase, 'playing');
  assert.strictEqual(room.tier, 0);
  const p = plays(media).pop();
  assert.deepStrictEqual([p.stage, p.from, p.to, p.offset], ['music', 10, 16, 0]);
  assert.strictEqual(p.show, false, 'the soundtrack video stays covered');
  assert.strictEqual(p.startAt, clock.now() + LEAD_MS);
  clock.advance(LEAD_MS + 6000);
  assert.strictEqual(room.phase, 'window');
});

test('nobody buzzes: five clues in order, then the famous scene over the answer', () => {
  const { clock, room, media } = setup();
  room.start();
  clock.advance(3000);
  const seen = [];
  for (let i = 0; i < 2000 && room.phase !== 'reveal'; i++) {
    if (!seen.includes(room.tier)) seen.push(room.tier);
    clock.advance(100);
  }
  assert.deepStrictEqual(seen, [0, 1, 2, 3, 4]);
  assert.strictEqual(room.phase, 'reveal');
  assert.strictEqual(room.result.winner, null);
  assert.strictEqual(room.revealed.text.text, 'Un barco y un iceberg.');
  assert.strictEqual(room.revealed.titlePic.emoji, '🚢🧊');
  assert.deepStrictEqual(plays(media).map((c) => [c.stage, c.from, c.to, c.muted, c.zoom]),
    [['music', 10, 16, false, 1], ['scene', 20, 25, true, 1.35], ['famous', 40, 48, false, 1]]);
  const last = media[media.length - 1];
  assert.deepStrictEqual([last.stage, last.from, last.to, last.show], ['reveal', 40, 55, true]);
});

test('correct buzz-in awards the current tier points', () => {
  const { clock, room, a } = setup();
  room.start();
  clock.advance(3000 + LEAD_MS + 500);
  assert.ok(room.buzz(a.id));
  assert.strictEqual(room.phase, 'buzzing');
  clock.advance(TIE_WINDOW_MS);
  assert.strictEqual(room.phase, 'guess');
  assert.strictEqual(room.guesser, a.id);
  room.guess(a.id, 'titanik');
  assert.strictEqual(room.phase, 'reveal');
  assert.strictEqual(a.score, 100);
  assert.strictEqual(room.view('player').result.title, 'Titanic');
});

test('wrong guess locks the player out and resumes the clip where it paused', () => {
  const { clock, room, media, a, b } = setup();
  room.start();
  clock.advance(3000 + LEAD_MS + 1500); // 1.5s into the clip
  room.buzz(a.id);
  assert.strictEqual(media[media.length - 1].action, 'stop');
  clock.advance(TIE_WINDOW_MS);
  room.guess(a.id, 'avatar');
  assert.strictEqual(room.phase, 'playing');
  assert.ok(room.lockouts.has(a.id));
  assert.ok(!room.buzz(a.id), 'locked player cannot buzz');
  const p = plays(media).pop();
  assert.ok(Math.abs(p.offset - 1.5) < 1e-9, `resumes at 1.5s, got ${p.offset}`);
  // Beto can still buzz.
  clock.advance(LEAD_MS + 100);
  assert.ok(room.buzz(b.id));
  clock.advance(TIE_WINDOW_MS);
  assert.strictEqual(room.guesser, b.id);
  // Lockout is per tier: after the next tier starts Ana can buzz again.
  room.judge(false);
  assert.strictEqual(room.phase, 'window', 'everyone locked → short beat then next tier');
  clock.advance(1200);
  assert.strictEqual(room.tier, 1);
  assert.ok(!room.lockouts.has(a.id));
});

test('lockScope "round" keeps wrong guessers out for the whole title', () => {
  const { clock, room, a } = setup({ lockScope: 'round' });
  room.start();
  clock.advance(3000 + LEAD_MS + 100);
  room.buzz(a.id);
  clock.advance(TIE_WINDOW_MS);
  room.guess(a.id, 'nope');
  clock.advance(20000);
  assert.ok(room.tier >= 1);
  assert.ok(room.lockouts.has(a.id));
});

test('near-simultaneous buzzes are decided by tap time, not arrival', () => {
  const { clock, room, a, b } = setup();
  room.start();
  clock.advance(3000 + LEAD_MS + 500);
  const t = clock.now();
  room.buzz(a.id, t);       // arrives first, tapped at t
  clock.advance(10);
  room.buzz(b.id, t - 20);  // arrives 10ms later but was tapped 20ms earlier (slower Wi-Fi)
  clock.advance(TIE_WINDOW_MS);
  assert.strictEqual(room.guesser, b.id);
});

test('tap time compensation is clamped so clients cannot claim the past', () => {
  const { clock, room, a, b } = setup();
  room.start();
  clock.advance(3000 + LEAD_MS + 500);
  room.buzz(a.id, clock.now());
  clock.advance(5);
  room.buzz(b.id, clock.now() - 10_000); // cheater
  assert.strictEqual(room.pendingBuzz[1].at, clock.now() - MAX_TAP_COMP_MS);
  room.buzz(a.id, clock.now() + 5000); // future claims clamp to arrival time
  assert.strictEqual(room.pendingBuzz.length, 2, 'duplicate buzz ignored');
});

test('guess timeout counts as wrong; buzzing in the window resumes the remaining window time', () => {
  const { clock, room, a } = setup({ guessMs: 10000 });
  room.start();
  clock.advance(3000 + LEAD_MS + 6000 + 3000); // 3s into the 5s window
  assert.strictEqual(room.phase, 'window');
  room.buzz(a.id);
  clock.advance(TIE_WINDOW_MS + 10000);
  assert.strictEqual(room.lastWrong.reason, 'timeout');
  assert.strictEqual(room.phase, 'window');
  assert.ok(Math.abs(room.deadline - clock.now() - 2000) < 50);
});

test('host-judged mode waits for the host and points drop per tier', () => {
  const { clock, room, a } = setup({ guessMode: 'host' });
  room.start();
  clock.advance(3000);
  room.skip(); // to tier 2 (verse)
  assert.strictEqual(room.tier, 1);
  clock.advance(LEAD_MS + 100);
  room.buzz(a.id);
  clock.advance(TIE_WINDOW_MS);
  room.guess(a.id, 'whatever');
  assert.strictEqual(room.phase, 'guess', 'no auto-judging');
  assert.strictEqual(room.view('host').lastGuess.text, 'whatever');
  room.judge(true);
  assert.strictEqual(a.score, 80);
});

function buzzIn(clock, room, id) {
  assert.ok(room.buzz(id));
  clock.advance(TIE_WINDOW_MS);
  assert.strictEqual(room.guesser, id);
}

function toFirstClip(clock) {
  clock.advance(3000 + LEAD_MS + 100);
}

test('wrong guess penalty', () => {
  const { clock, room, a } = setup({ wrongPenalty: 10 });
  room.start();
  toFirstClip(clock);
  buzzIn(clock, room, a.id);
  room.guess(a.id, 'avatar');
  assert.strictEqual(a.score, -10);
});

const ALL_BONUS = { bonusDirector: 10, bonusCast: 5, bonusYear: 10 };

/** Ana names the title with the first clip and gets the bonus questions. */
function toBonus(settings = {}, titles) {
  const s = setup({ ...ALL_BONUS, ...settings }, titles);
  s.room.start();
  toFirstClip(s.clock);
  buzzIn(s.clock, s.room, s.a.id);
  if (settings.guessMode === 'host') s.room.judge(true);
  else s.room.guess(s.a.id, s.room.track.title);
  return s;
}

test('bonus questions: director, two actors and the year, all by the same player', () => {
  const { room, a, b } = toBonus();
  assert.strictEqual(room.phase, 'bonus');
  assert.deepStrictEqual([room.bonus.step, room.bonus.index, room.bonus.total], ['director', 1, 3]);
  assert.strictEqual(room.view('player').result, null, 'still hidden during the questions');
  assert.ok(!room.guess(b.id, 'james cameron'), 'only whoever named the title');
  room.guess(a.id, 'cameron');
  assert.strictEqual(room.bonus.step, 'cast');
  assert.strictEqual(a.score, 110);
  room.guess(a.id, 'dicaprio');
  assert.deepStrictEqual(room.bonus.got, ['Leonardo DiCaprio'], 'one more to go');
  room.guess(a.id, 'leonardo dicaprio y winslet');
  assert.strictEqual(room.bonus.step, 'year');
  assert.strictEqual(a.score, 120);
  room.guess(a.id, '1998');
  assert.strictEqual(room.phase, 'reveal', 'one year off is fine');
  assert.strictEqual(a.score, 130);
  assert.deepStrictEqual([room.result.winner.points, room.result.winner.bonusPoints], [100, 30]);
});

test('bonus questions: both actors in one answer', () => {
  const { room, a } = toBonus({ bonusDirector: 0, bonusYear: 0 });
  room.guess(a.id, 'Kate Winslet y Leo Di Caprio, DiCaprio');
  assert.strictEqual(room.phase, 'reveal');
  assert.strictEqual(a.score, 110);
});

test('bonus questions: a miss, a skip or running out of time costs nothing and moves on', () => {
  const { clock, room, a } = toBonus({ bonusMs: 9000 });
  room.guess(a.id, 'spielberg');
  assert.strictEqual(room.bonus.step, 'cast');
  room.guess(a.id, 'winslet');
  clock.advance(9000);
  assert.strictEqual(room.bonus.step, 'year', 'keeps the actor they did name');
  assert.ok(room.pass(a.id));
  assert.strictEqual(room.phase, 'reveal');
  assert.strictEqual(a.score, 105);
  assert.deepStrictEqual(room.rec.attempts.map((x) => [x.kind, x.correct]), [['title', true], ['director', false], ['cast', true]]);
});

test('bonus questions: the ones without data are not asked, and a series asks for its creator', () => {
  const series = { ...TITANIC, kind: 'series', cast: [], characters: ['Titanic', 'Jack Dawson'], year: null };
  const { room, a } = toBonus({}, [series]);
  assert.deepStrictEqual([room.bonus.ask, room.bonus.total], ['creator', 2]);
  room.pass(a.id);
  assert.deepStrictEqual([room.bonus.ask, room.bonus.need], ['characters', 1], 'a cartoon asks for characters, but not the one in the title');
  room.guess(a.id, 'jack dawson');
  assert.strictEqual(a.score, 105);
});

test('bonus questions: the host judges them too, counting the actors', () => {
  const { room, a } = toBonus({ guessMode: 'host' });
  room.judge(true);
  room.judge(true, 1);
  assert.strictEqual(a.score, 115);
  room.judge(false);
  assert.strictEqual(room.phase, 'reveal');
  assert.strictEqual(a.score, 115);
});

test('bonus questions: removing the player ends them', () => {
  const { room, a } = toBonus();
  room.kick(a.id);
  assert.strictEqual(room.phase, 'reveal');
});

test('the year stays hidden while it is worth points', () => {
  const on = setup(ALL_BONUS);
  on.room.start();
  assert.deepStrictEqual(on.room.view('player').revealed, { year: null, kind: 'movie' });
  const off = setup();
  off.room.start();
  assert.strictEqual(off.room.view('player').revealed.year, 1997);
});

test('movies, series or both, and only Oscar winners', () => {
  const list = [TITANIC, { ...TITANIC, id: 'o', tags: ['1990s', 'oscar'] }, { ...TITANIC, id: 's', kind: 'series' }];
  const { room } = setup({}, list);
  assert.deepStrictEqual(room.view('host').kindCounts, { movie: 2, series: 1, all: 3 });
  room.updateSettings({ kind: 'series' });
  assert.strictEqual(room.view('host').trackCount, 1);
  room.updateSettings({ kind: 'all', oscar: true });
  assert.strictEqual(room.view('host').trackCount, 1);
  assert.deepStrictEqual(room.view('host').kindCounts, { movie: 1, series: 1, all: 1 });
});

test('voice mode: any recognition alternative may match, and a misheard guess gets one retry', () => {
  const { clock, room, a } = setup({ guessMode: 'voice' });
  room.start();
  toFirstClip(clock);
  buzzIn(clock, room, a.id);
  room.guess(a.id, 'tight nick', ['the tan ick']);
  assert.strictEqual(room.phase, 'guess', 'first miss is treated as misheard');
  assert.ok(room.view('player').lastGuess.wrong);
  room.guess(a.id, 'tie tannic', ['titanic', 'titan nick']);
  assert.strictEqual(room.phase, 'reveal');
  assert.strictEqual(a.score, 100);
});

test('voice mode: two misses lock the player', () => {
  const { clock, room, a } = setup({ guessMode: 'voice' });
  room.start();
  toFirstClip(clock);
  buzzIn(clock, room, a.id);
  room.guess(a.id, 'avatar');
  room.guess(a.id, 'gladiador');
  assert.ok(room.lockouts.has(a.id));
});

function teamSetup(settings = {}) {
  const ctx = setup({ teams: 2, ...settings });
  const c = ctx.room.join('Caro');
  const d = ctx.room.join('Dani');
  return { ...ctx, c, d };
}

test('teams: players are auto-balanced and can switch team in the lobby', () => {
  const { room, a, b, c, d } = teamSetup();
  const count = (t) => [...room.players.values()].filter((p) => p.team === t).length;
  assert.strictEqual(count('t1'), 2);
  assert.strictEqual(count('t2'), 2);
  assert.ok(room.setTeam(a.id, 't2'));
  assert.strictEqual(a.team, 't2');
  assert.ok(!room.setTeam(a.id, 't9'));
  room.updateSettings({ teams: 0 });
  room.updateSettings({ teams: 3 });
  assert.ok([a, b, c, d].every((p) => ['t1', 't2', 't3'].includes(p.team)));
});

test('teams: scores are pooled and a wrong answer locks out the whole team', () => {
  const { clock, room, a } = teamSetup();
  const teamA = a.team;
  const mate = [...room.players.values()].find((p) => p.team === teamA && p.id !== a.id);
  const rival = [...room.players.values()].find((p) => p.team !== teamA);
  room.start();
  toFirstClip(clock);
  buzzIn(clock, room, a.id);
  room.guess(a.id, 'avatar');
  assert.ok(room.lockouts.has(mate.id), 'teammate is locked too');
  assert.ok(!room.buzz(mate.id));
  assert.ok(room.view('host').teams.find((t) => t.id === teamA).locked);
  clock.advance(LEAD_MS + 100);
  buzzIn(clock, room, rival.id);
  room.guess(rival.id, 'titanic');
  const view = room.view('player');
  assert.strictEqual(view.teams[0].id, rival.team);
  assert.strictEqual(view.teams[0].score, 100);
  assert.strictEqual(view.result.winner.team, rival.team);
});

test('teams: everyone locked → next clue, team lockout lifts', () => {
  const { clock, room, a } = teamSetup();
  const rival = [...room.players.values()].find((p) => p.team !== a.team);
  room.start();
  toFirstClip(clock);
  buzzIn(clock, room, a.id);
  room.guess(a.id, 'nope');
  clock.advance(LEAD_MS + 100);
  buzzIn(clock, room, rival.id);
  room.guess(rival.id, 'nope');
  clock.advance(1200);
  assert.strictEqual(room.tier, 1);
  assert.strictEqual(room.lockouts.size, 0);
});

test('filters by kind, origin, year and tags; the last title ends the game', () => {
  const titles = [
    TITANIC,
    make('nueve', 'Nueve reinas', ['Ricardo Darín'], { country: 'AR', year: 2000 }),
    make('friends', 'Friends', ['Jennifer Aniston'], { kind: 'series', year: 1994 }),
    make('simuladores', 'Los simuladores', ['Federico D’Elía'], { kind: 'series', country: 'AR', year: 2002, tags: ['comedia'] }),
  ];
  const pool = (s) => setup(s, titles).room._eligibleTracks().map((t) => t.id);
  assert.strictEqual(pool({}).length, 4);
  assert.deepStrictEqual(pool({ kind: 'series' }), ['friends', 'simuladores']);
  assert.deepStrictEqual(pool({ origin: 'argentina' }), ['nueve', 'simuladores']);
  assert.deepStrictEqual(pool({ origin: 'world', kind: 'movie' }), ['titanic']);
  assert.deepStrictEqual(pool({ yearMin: 2001 }), ['simuladores']);
  assert.deepStrictEqual(pool({ tags: ['comedia', 'x'] }), ['simuladores']);

  const { clock, room } = setup({ rounds: 5, yearMax: 1995 }, titles);
  room.start();
  assert.strictEqual(room.queue.length, 1);
  clock.advance(3000);
  for (let i = 0; i < 5; i++) room.skip();
  assert.strictEqual(room.phase, 'reveal');
  room.next();
  assert.strictEqual(room.phase, 'gameover');
});

test('reconnecting with a token keeps the same player', () => {
  const { room, a } = setup();
  room.setConnected(a.id, false);
  const again = room.join('Ana 2', a.token);
  assert.strictEqual(again.id, a.id);
  assert.ok(again.connected);
  assert.strictEqual(room.players.size, 2);
});

test('stage sets: 3 = clips only, 4 adds the written clue, 5 the title in pictures', () => {
  const keys = (n) => setup({ stages: n }).room.view('host').tiers.map((t) => t.key);
  assert.deepStrictEqual(keys(3), ['music', 'scene', 'famous']);
  assert.deepStrictEqual(keys(4), ['music', 'text', 'scene', 'famous']);
  assert.deepStrictEqual(keys(5), ['music', 'text', 'title', 'scene', 'famous']);
  const r = setup().room;
  r.updateSettings({ stages: 2 });
  assert.strictEqual(r.settings.stages, 3, 'minimum is 3');
  assert.deepStrictEqual(setup({ stages: 3 }).room.view('host').tiers.map((t) => t.points), [100, 80, 60]);
});

test('difficulty sets the seconds of every clip', () => {
  for (const [difficulty, expected] of [['hard', [4, 3, 5]], ['easy', [10, 8, 12]]]) {
    const { clock, room, media } = setup({ stages: 3, difficulty });
    room.start();
    clock.advance(120_000);
    assert.deepStrictEqual(plays(media).map((c) => c.to - c.from), expected, difficulty);
  }
});

test('written and picture clues wait longer for buzzes and stay on screen', () => {
  const { clock, room } = setup({ stages: 4 });
  room.start();
  clock.advance(3000 + LEAD_MS + 6000 + 5000); // soundtrack
  assert.strictEqual(room.tier, 1);
  assert.strictEqual(room.phase, 'window');
  assert.ok(room.deadline - clock.now() > 10000, 'time to read');
  clock.advance(12_000);
  assert.strictEqual(room.tier, 2);
  assert.ok(room.view('player').revealed.text, 'still visible during the scene');
});

test('a title without written clue or pictures still gets both stages', () => {
  const { clock, room } = setup({}, [{ ...TITANIC, clues: {} }]);
  room.start();
  clock.advance(3000);
  room.skip();
  assert.strictEqual(room.revealed.text.initials, 'L. D.  ·  K. W.');
  room.skip();
  assert.strictEqual(room.revealed.titlePic.scramble.length, 'Titanic'.length);
});

test('a missing clip is replaced by the closest one the title has', () => {
  const { clock, room, media } = setup({ stages: 3 }, [{ ...TITANIC, clips: { famous: TITANIC.clips.famous } }]);
  room.start();
  clock.advance(120_000);
  assert.deepStrictEqual(plays(media).map((c) => [c.stage, c.media.videoId, c.show, c.muted]),
    [['music', 'famous00000', false, false], ['scene', 'famous00000', true, true], ['famous', 'famous00000', true, false]]);
});

test('a clip that cannot play is skipped, and stale reports are ignored', () => {
  const { clock, room, media } = setup({ stages: 3 });
  room.start();
  clock.advance(3000);
  assert.strictEqual(room.clipFailed(1), null, 'an older command');
  const broken = room.clipFailed(plays(media).pop().id);
  assert.strictEqual(broken.title, 'Titanic');
  assert.strictEqual(broken.stage, 'music');
  assert.strictEqual(room.phase, 'window');
  assert.ok(room.view('player').clipBroken);
  clock.advance(2000);
  assert.strictEqual(room.tier, 1);
  assert.strictEqual(room.phase, 'playing');
  assert.ok(!room.view('player').clipBroken);
});

test('clip sources and their address never reach phones, only the big screen', () => {
  const { clock, room, media } = setup();
  room.start();
  clock.advance(3000);
  for (const role of ['player', 'host']) {
    const v = JSON.stringify(room.view(role));
    assert.ok(!v.includes('music000000'), role);
    assert.ok(!v.includes(room.clipToken), role);
    assert.ok(!v.includes('Titanic'), role);
  }
  assert.notStrictEqual(room.clipToken, room.mediaToken);
  assert.strictEqual(media.find((c) => c.action === 'preload').items.length, 3);
});
