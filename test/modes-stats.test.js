'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Room, TIE_WINDOW_MS, LEAD_MS } = require('../server/game');
const { NO_BONUS, FakeClock, make } = require('./helpers');

const TRACKS = [
  make('a', 'Titanic', ['Leonardo DiCaprio']),
  make('b', 'Gladiador', ['Russell Crowe']),
  make('c', 'Nueve reinas', ['Ricardo Darín']),
];

function room(settings = {}, rand = () => 0.5) {
  const clock = new FakeClock();
  const r = new Room({ code: 'T', getTracks: () => TRACKS, clock, rand, settings: { rounds: 1, ...NO_BONUS, ...settings }, allowAi: true });
  const ended = [];
  r.on('matchEnd', (s) => ended.push(s));
  return { clock, r, ended };
}

const INTRO = 3000;

test('co-op: everyone plays as one group, one guess per clue, score out of the maximum', () => {
  const { clock, r, ended } = room({ playMode: 'coop', rounds: 2, bonusCast: 20 });
  const a = r.join('Ana');
  const b = r.join('Beto');
  assert.strictEqual(a.team, 't1');
  assert.strictEqual(b.team, 't1');
  assert.ok(!r.setTeam(a.id, 't2'), 'no team switching in co-op');
  r.start();
  clock.advance(INTRO + LEAD_MS + 500);
  r.buzz(a.id); clock.advance(TIE_WINDOW_MS);
  r.guess(a.id, 'casablanca');
  assert.ok(r.lockouts.has(b.id), 'the whole group used its guess for this clue');
  clock.advance(1200);
  assert.strictEqual(r.tier, 1);
  clock.advance(LEAD_MS + 100);
  r.buzz(b.id); clock.advance(TIE_WINDOW_MS);
  r.guess(b.id, r.track.title);
  r.guess(b.id, r.track.cast[0]);
  assert.strictEqual(r.view('host').teams[0].score, 100);
  r.next();
  clock.advance(INTRO);
  r.skip(); r.skip(); r.skip(); r.skip(); r.skip(); // title 2 unsolved
  r.next();
  assert.strictEqual(r.phase, 'gameover');
  const s = ended[0];
  assert.strictEqual(s.mode, 'coop');
  assert.strictEqual(s.maxPoints, 2 * 120);
  assert.strictEqual(s.groupPoints, 100);
  assert.strictEqual(s.pct, 41.7);
  assert.strictEqual(s.stars, 1);
  assert.deepStrictEqual(s.winners.sort(), [a.id, b.id].sort());
});

test('a single player in co-op mode is plain solo score attack', () => {
  const { clock, r, ended } = room({ playMode: 'coop' });
  const a = r.join('Solo');
  r.start();
  clock.advance(INTRO + LEAD_MS + 300);
  r.buzz(a.id); clock.advance(TIE_WINDOW_MS);
  r.guess(a.id, r.track.title);
  r.next();
  assert.strictEqual(ended[0].groupPoints, 100);
  assert.strictEqual(ended[0].pct, 100);
  assert.strictEqual(ended[0].stars, 3);
});

test('vs CPU: a bot joins the CPU side, buzzes on its own and answers', () => {
  // rand 0.5 → expert knows the title from clue 1, reacts in 600ms, answers correctly.
  const { clock, r, ended } = room({ playMode: 'cpu', cpuLevel: 'expert' });
  const human = r.join('Ana');
  const bots = [...r.players.values()].filter((p) => p.bot);
  assert.strictEqual(bots.length, 1);
  assert.strictEqual(bots[0].team, 'cpu');
  assert.strictEqual(human.team, 't1');
  r.start();
  clock.advance(INTRO + LEAD_MS + 600 + TIE_WINDOW_MS + 10);
  assert.strictEqual(r.guesser, bots[0].id, 'bot buzzed');
  clock.advance(3000);
  assert.strictEqual(r.phase, 'reveal');
  assert.strictEqual(r.result.winner.id, bots[0].id);
  r.next();
  const s = ended[0];
  assert.deepStrictEqual(s.winners, [bots[0].id], 'CPU wins');
  const bot = s.players.find((p) => p.bot);
  assert.ok(Math.abs(bot.fastestCorrectMs - 600) <= TIE_WINDOW_MS, `bot reaction ~600ms, got ${bot.fastestCorrectMs}`);
});

test('vs CPU: a human buzzing first keeps the floor; bots leave when the mode changes', () => {
  const { clock, r } = room({ playMode: 'cpu', cpuLevel: 'normal', cpuCount: 2 });
  const human = r.join('Ana');
  assert.strictEqual([...r.players.values()].filter((p) => p.bot).length, 2);
  r.start();
  clock.advance(INTRO + LEAD_MS + 200);
  r.buzz(human.id); clock.advance(TIE_WINDOW_MS);
  assert.strictEqual(r.guesser, human.id);
  r.endGame();
  r.updateSettings({ playMode: 'versus' });
  assert.strictEqual([...r.players.values()].filter((p) => p.bot).length, 0);
});

test('reaction time counts listening time only, not time paused while someone else answered', () => {
  const { clock, r, ended } = room({});
  const a = r.join('Ana');
  const b = r.join('Beto');
  r.start();
  clock.advance(INTRO + LEAD_MS + 500); // 500ms into the tease
  r.buzz(a.id); clock.advance(TIE_WINDOW_MS);
  clock.advance(4000); // Ana thinks for 4s
  r.guess(a.id, 'nope');
  clock.advance(LEAD_MS + 300); // clip resumes; Beto listens 300ms more
  r.buzz(b.id); clock.advance(TIE_WINDOW_MS);
  clock.advance(1500);
  r.guess(b.id, 'titanic');
  r.next();
  const s = ended[0];
  const pa = s.players.find((p) => p.id === a.id);
  const pb = s.players.find((p) => p.id === b.id);
  assert.strictEqual(pa.avgReactionMs, 500);
  assert.strictEqual(pb.fastestCorrectMs, 800);
  assert.strictEqual(pb.avgAnswerMs, 1500);
  assert.strictEqual(pa.accuracy, 0);
  assert.strictEqual(pb.accuracy, 100);
  assert.strictEqual(pb.avgSolveTier, 1);
  assert.strictEqual(pb.teaseSolves, 1);
  assert.deepStrictEqual(s.winners, [b.id]);
  assert.ok(s.awards.some((w) => w.key === 'fastest' && w.playerId === b.id));
});

test('vs-AI mode stays switched off unless the room enables it', () => {
  const r = new Room({ code: 'X', getTracks: () => TRACKS, clock: new FakeClock(), settings: { playMode: 'cpu' } });
  assert.strictEqual(r.settings.playMode, 'versus');
  r.updateSettings({ playMode: 'cpu' });
  assert.strictEqual(r.settings.playMode, 'versus');
  assert.strictEqual([...r.players.values()].filter((p) => p.bot).length, 0);
});

test('match summary is visible on reveal and game over; aborted games without titles are not recorded', () => {
  const { clock, r, ended } = room({ rounds: 2 });
  const a = r.join('Ana');
  r.start();
  r.endGame();
  assert.strictEqual(ended.length, 0);
  r.start();
  clock.advance(INTRO + LEAD_MS + 100);
  r.buzz(a.id); clock.advance(TIE_WINDOW_MS);
  r.guess(a.id, r.track.title);
  assert.strictEqual(r.view('player').summary.players[0].titles, 1);
  r.endGame();
  assert.strictEqual(ended.length, 1);
  assert.strictEqual(r.view('player').summary.shown, 1);
});

test('history aggregates players across matches into leaderboards and records', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pista-')), 'stats.json');
  process.env.PISTA_STATS = file;
  delete require.cache[require.resolve('../server/history')];
  const history = require('../server/history');
  for (const [who, reaction] of [['Ana', 900], ['ana ', 700]]) {
    const { clock, r, ended } = room({});
    const p = r.join(who);
    r.join('Beto');
    r.start();
    clock.advance(INTRO + LEAD_MS + reaction);
    r.buzz(p.id); clock.advance(TIE_WINDOW_MS);
    r.guess(p.id, r.track.title);
    r.next();
    history.record(ended[0]);
  }
  const lb = history.leaderboard({ includeTracks: true });
  assert.strictEqual(lb.matches, 2);
  const ana = lb.players.find((x) => x.key === 'ana');
  assert.strictEqual(ana.games, 2);
  assert.strictEqual(ana.wins, 2);
  assert.strictEqual(ana.points, 200);
  assert.strictEqual(ana.avgReactionMs, 800);
  assert.strictEqual(ana.fastestCorrectMs, 700);
  assert.strictEqual(lb.records.fastestBuzz.value, 700);
  assert.ok(lb.records.fastestBuzz.titleName, 'host view names the title');
  assert.strictEqual(lb.tracks.length >= 1, true);
  assert.strictEqual(history.leaderboard({}).tracks, null, 'players never see track titles');
  delete process.env.PISTA_STATS;
});
