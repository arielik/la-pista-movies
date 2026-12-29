'use strict';
// Persistent match history (data/stats.json) and the all-time leaderboard.
// Players are matched across games by name (case/accents ignored), since
// phones get a fresh identity per room. Bots are keyed by their level.

const fs = require('fs');
const path = require('path');
const { normalize } = require('./match');

const FILE = process.env.PISTA_STATS || path.join(__dirname, '..', 'data', 'stats.json');
const MAX_MATCHES = 5000;

let cache = null;

function load() {
  if (cache) return cache;
  try {
    cache = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    cache = { version: 1, matches: [] };
  }
  return cache;
}

function record(summary) {
  const db = load();
  db.matches.push(summary);
  if (db.matches.length > MAX_MATCHES) db.matches.splice(0, db.matches.length - MAX_MATCHES);
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, FILE);
}

function keyOf(p) {
  return p.bot ? `bot:${p.name}` : normalize(p.name) || p.name;
}

const wavg = (pairs) => {
  const w = pairs.reduce((a, [, n]) => a + n, 0);
  return w ? pairs.reduce((a, [v, n]) => a + v * n, 0) / w : null;
};
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

/**
 * @param {{ includeTracks?: boolean, mode?: string }} opts includeTracks reveals titles (host only)
 */
function leaderboard({ includeTracks = false, mode = null } = {}) {
  const matches = load().matches.filter((m) => !mode || m.mode === mode);
  const players = new Map();
  const records = {};
  const beat = (key, better, value, entry) => {
    if (value == null) return;
    if (!records[key] || better(value, records[key].value)) records[key] = { value, ...entry };
  };
  const nameOf = (m, roundIdx) => {
    const r = m.rounds.find((x) => x.round === roundIdx);
    return includeTracks && r ? `${r.title} — ${r.cast}` : null;
  };

  for (const m of matches) {
    for (const p of m.players) {
      const k = keyOf(p);
      const a = players.get(k) || {
        key: k, name: p.name, bot: p.bot, games: 0, wins: 0, points: 0, bestPoints: null, titles: 0, attempts: 0,
        wrong: 0, timeouts: 0, buzzes: 0, teaseSolves: 0, bonusHits: 0, bonusTries: 0, bestStreak: 0,
        _reaction: [], _tier: [], _answer: [], fastestCorrectMs: null, lastPlayed: 0,
      };
      a.name = p.name; // latest spelling wins
      a.games++;
      if (m.winners.includes(p.id)) a.wins++;
      a.points += p.points;
      a.bestPoints = a.bestPoints == null ? p.points : Math.max(a.bestPoints, p.points);
      for (const f of ['titles', 'attempts', 'wrong', 'timeouts', 'buzzes', 'teaseSolves', 'bonusHits', 'bonusTries']) a[f] += p[f] ?? p[f.replace('bonus', 'cast')] ?? 0; // older matches: cast*
      a.bestStreak = Math.max(a.bestStreak, p.bestStreak || 0);
      if (p.avgReactionMs != null) a._reaction.push([p.avgReactionMs, p.buzzes]);
      if (p.avgSolveTier != null) a._tier.push([p.avgSolveTier, p.titles]);
      if (p.avgAnswerMs != null) a._answer.push([p.avgAnswerMs, p.titles]);
      if (p.fastestCorrectMs != null && (a.fastestCorrectMs == null || p.fastestCorrectMs < a.fastestCorrectMs)) a.fastestCorrectMs = p.fastestCorrectMs;
      a.lastPlayed = Math.max(a.lastPlayed, m.endedAt || 0);
      players.set(k, a);

      const who = { name: p.name, bot: p.bot, at: m.endedAt };
      beat('fastestBuzz', (x, y) => x < y, p.fastestCorrectMs, who);
      beat('highestScore', (x, y) => x > y, p.points, who);
      beat('longestStreak', (x, y) => x > y, p.bestStreak || null, who);
      beat('mostTeaseSolves', (x, y) => x > y, p.teaseSolves || null, who);
    }
  }
  // Title for the fastest buzz, when the host is asking.
  if (includeTracks && records.fastestBuzz) {
    for (const m of matches) {
      for (const p of m.players) {
        if (p.name === records.fastestBuzz.name && p.fastestCorrectMs === records.fastestBuzz.value) {
          const hit = m.rounds.find((r) => r.by === p.id && r.solved);
          records.fastestBuzz.titleName = hit ? nameOf(m, hit.round) : null;
        }
      }
    }
  }

  const rows = [...players.values()].map((a) => ({
    key: a.key, name: a.name, bot: !!a.bot, games: a.games, wins: a.wins,
    winRate: a.games ? r1((100 * a.wins) / a.games) : null,
    points: a.points, avgPoints: a.games ? Math.round(a.points / a.games) : 0, bestPoints: a.bestPoints,
    titles: a.titles, attempts: a.attempts, wrong: a.wrong, timeouts: a.timeouts,
    accuracy: a.attempts ? r1((100 * a.titles) / a.attempts) : null,
    buzzes: a.buzzes,
    avgReactionMs: Math.round(wavg(a._reaction)) || null,
    fastestCorrectMs: a.fastestCorrectMs,
    avgSolveTier: r1(wavg(a._tier)),
    avgAnswerMs: Math.round(wavg(a._answer)) || null,
    teaseSolves: a.teaseSolves,
    bonusHits: a.bonusHits, bonusTries: a.bonusTries,
    bonusRate: a.bonusTries ? r1((100 * a.bonusHits) / a.bonusTries) : null,
    bestStreak: a.bestStreak,
    lastPlayed: a.lastPlayed,
  })).sort((x, y) => y.points - x.points);

  // Score-attack bests: co-op / solo and vs-CPU, by number of titles.
  const scoreAttack = matches
    .filter((m) => m.mode !== 'versus' && m.pct != null)
    .map((m) => ({
      mode: m.mode, shown: m.shown, pct: m.pct, points: m.groupPoints, maxPoints: m.maxPoints, stars: m.stars,
      cpuLevel: m.cpuLevel, players: m.players.filter((p) => !p.bot).map((p) => p.name), at: m.endedAt,
      won: m.mode === 'cpu' ? m.winners.length > 0 && m.players.some((p) => !p.bot && m.winners.includes(p.id)) : null,
    }))
    .sort((a, b) => b.pct - a.pct || b.shown - a.shown)
    .slice(0, 50);

  const recent = matches.slice(-20).reverse().map((m) => ({
    at: m.endedAt, mode: m.mode, teams: m.teamsCount, cpuLevel: m.cpuLevel, shown: m.shown, solved: m.solved,
    winners: m.players.filter((p) => m.winners.includes(p.id)).map((p) => p.name),
    top: m.players.slice(0, 3).map((p) => ({ name: p.name, points: p.points })),
    awards: m.awards.map((a) => `${a.emoji} ${a.name}`),
  }));

  let tracks = null;
  if (includeTracks) {
    const t = new Map();
    for (const m of matches) {
      for (const r of m.rounds) {
        const x = t.get(r.trackId) || { trackId: r.trackId, title: r.title, cast: r.cast, year: r.year, plays: 0, solved: 0, _tier: [] };
        x.plays++;
        if (r.solved) { x.solved++; x._tier.push([r.tier + 1, 1]); }
        t.set(r.trackId, x);
      }
    }
    tracks = [...t.values()].map(({ _tier, ...x }) => ({ ...x, solveRate: r1((100 * x.solved) / x.plays), avgSolveTier: r1(wavg(_tier)) }))
      .sort((a, b) => a.solveRate - b.solveRate || (b.avgSolveTier || 6) - (a.avgSolveTier || 6));
  }

  return { matches: matches.length, players: rows, records, scoreAttack, recent, tracks };
}

function _reset() { cache = null; }

module.exports = { record, leaderboard, load, _reset, FILE };
