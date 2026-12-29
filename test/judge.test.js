'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { TIE_WINDOW_MS, LEAD_MS } = require('../server/game');
const helpers = require('./helpers');

const TITLE = { ...helpers.TITANIC, notes: 'Won 11 Oscars' };
const setup = (settings) => helpers.setup({ judge: true, ...settings }, [TITLE]);

test('judge mode waits before every clue until the judge presses play', () => {
  const { clock, room, a, b, media } = setup();
  room.start();
  assert.strictEqual(room.phase, 'cue');
  assert.strictEqual(room.view('player').revealed.year, 1997, 'year is shown while waiting');
  clock.advance(60_000);
  assert.strictEqual(room.phase, 'cue', 'no timer moves the game on');
  assert.ok(!room.buzz(a.id), 'no buzzing before the clue plays');
  room.setReady(a.id);
  room.setReady(b.id);
  assert.deepStrictEqual(room.view('judge').ready.sort(), [a.id, b.id].sort());
  room.play();
  assert.strictEqual(room.phase, 'playing');
  assert.strictEqual(media.filter((c) => c.action === 'play').length, 1);
  clock.advance(LEAD_MS + 6000 + 5000);
  assert.strictEqual(room.phase, 'cue', 'after the buzz window the judge cues clue 2');
  assert.strictEqual(room.tier, 1);
  assert.deepStrictEqual(room.view('judge').ready, [], 'ready resets for each clue');
});

test('only the judge view carries the answer sheet', () => {
  const { room } = setup();
  room.start();
  const j = room.view('judge').answer;
  assert.strictEqual(j.title, 'Titanic');
  assert.deepStrictEqual([j.director, j.cast, j.characters], [TITLE.director, TITLE.cast, TITLE.characters]);
  assert.strictEqual(j.notes, 'Won 11 Oscars');
  assert.strictEqual(j.text.text, 'Un barco y un iceberg.');
  assert.strictEqual(j.picture.emoji, '🚢🧊');
  assert.strictEqual(room.view('player').answer, undefined);
  assert.strictEqual(room.view('host').answer, undefined);
  assert.strictEqual(room.view('player').judgeToken, undefined);
  assert.ok(room.view('host').judgeToken);
});

test('typed answers wait for the judge, who also skips, replays and rules', () => {
  const { clock, room, a, media } = setup();
  room.start();
  room.play();
  clock.advance(LEAD_MS + 500);
  room.buzz(a.id); clock.advance(TIE_WINDOW_MS);
  room.guess(a.id, 'titanic');
  assert.strictEqual(room.phase, 'guess', 'no auto-check with a judge');
  assert.strictEqual(room.view('judge').lastGuess.text, 'titanic');
  room.judge(false);
  assert.strictEqual(room.phase, 'playing', 'wrong → clip resumes for the others');
  clock.advance(LEAD_MS + 6000);
  assert.strictEqual(room.phase, 'window');
  assert.ok(room.replay());
  assert.strictEqual(room.phase, 'playing');
  assert.strictEqual(media.filter((c) => c.action === 'play').pop().offset, 0, 'replay starts from the top');
  room.skip();
  assert.strictEqual(room.phase, 'cue');
  assert.strictEqual(room.tier, 1);
});

test('judge can give the title to a player, a team or nobody at any moment', () => {
  const s1 = setup();
  s1.room.start();
  s1.room.skip(); // cue clue 2 (80 pts)
  assert.ok(s1.room.award(s1.b.id));
  assert.strictEqual(s1.room.phase, 'reveal');
  assert.strictEqual(s1.b.score, 80);
  assert.ok(s1.room.result.winner.awarded);

  const s2 = setup({ playMode: 'versus', teams: 2 });
  s2.room.start();
  s2.room.play();
  s2.room.award('t2');
  assert.strictEqual(s2.room.view('host').teams.find((t) => t.id === 't2').score, 100);

  const s3 = setup();
  s3.room.start();
  s3.room.award(null);
  assert.strictEqual(s3.room.phase, 'reveal');
  assert.strictEqual(s3.room.result.winner, null);
});

test('judge can correct scores, which also fixes the final standings', () => {
  const { room, a, b } = setup();
  room.start();
  room.award(a.id);
  room.next();
  assert.strictEqual(room.phase, 'gameover');
  assert.deepStrictEqual(room.summary.winners, [a.id]);
  room.adjust(b.id, 150);
  assert.strictEqual(b.score, 150);
  assert.deepStrictEqual(room.summary.winners, [b.id], 'standings recomputed');
  assert.ok(!room.adjust('nobody', 10));
});

test('judge name shows to everyone; no auto-advance after the reveal', () => {
  const { clock, room } = setup({ revealMs: 3000 });
  room.setJudge('Carla', true);
  assert.deepStrictEqual(room.view('player').judge, { name: 'Carla', connected: true });
  room.start();
  room.award(null);
  clock.advance(10_000);
  assert.strictEqual(room.phase, 'reveal');
});
