'use strict';
// Match metrics. The Room records raw events (buzzes, answer attempts, rounds);
// summarize() turns them into per-player / per-team / per-match numbers and
// awards. history.js aggregates summaries into all-time leaderboards.
//
// Definitions
//   reactionMs  time spent listening to the current clue before buzzing
//               (clip start → tap, excluding time paused while others answered)
//   answerMs    time from getting the floor to submitting the answer
//   solve tier  1–5, the clue at which the title was named (lower = better ear)

class MatchRecorder {
  constructor({ mode, startedAt }) {
    this.mode = mode;
    this.startedAt = startedAt;
    this.buzzes = [];   // { playerId, round, tier, reactionMs, won }
    this.attempts = []; // { playerId, round, tier, kind: 'title'|'director'|'cast'|'year', correct, reason, answerMs, input }
    this.rounds = [];   // { round, trackId, title, cast, year, solved, tier, by, team, points, bonusPoints, bonusMax, durationMs }
  }

  buzz(e) { this.buzzes.push(e); }
  attempt(e) { this.attempts.push(e); }
  round(e) { this.rounds.push(e); }
}

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const min = (xs) => (xs.length ? Math.min(...xs) : null);
const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const ms = (x) => (x == null ? null : Math.round(x));

function playerMetrics(rec, p) {
  const buzzes = rec.buzzes.filter((b) => b.playerId === p.id);
  const won = buzzes.filter((b) => b.won);
  const titleTries = rec.attempts.filter((a) => a.playerId === p.id && a.kind === 'title');
  const titles = titleTries.filter((a) => a.correct);
  const bonusTries = rec.attempts.filter((a) => a.playerId === p.id && a.kind !== 'title');
  const correctReactions = titles
    .map((t) => won.find((b) => b.round === t.round && b.tier === t.tier && b.seq === t.seq))
    .filter(Boolean).map((b) => b.reactionMs);

  // Longest run of consecutive titles this player solved.
  let streak = 0;
  let bestStreak = 0;
  for (const r of rec.rounds) {
    streak = r.by === p.id ? streak + 1 : 0;
    bestStreak = Math.max(bestStreak, streak);
  }

  return {
    id: p.id,
    name: p.name,
    team: p.team || null,
    bot: !!p.bot,
    points: p.score,
    titles: titles.length,
    attempts: titleTries.length,
    wrong: titleTries.filter((a) => !a.correct && a.reason !== 'timeout').length,
    timeouts: titleTries.filter((a) => a.reason === 'timeout').length,
    accuracy: titleTries.length ? round1((100 * titles.length) / titleTries.length) : null,
    buzzes: buzzes.length,
    avgReactionMs: ms(avg(won.map((b) => b.reactionMs))),
    fastestReactionMs: ms(min(won.map((b) => b.reactionMs))),
    fastestCorrectMs: ms(min(correctReactions)),
    avgSolveTier: round1(avg(titles.map((t) => t.tier + 1))),
    teaseSolves: titles.filter((t) => t.tier === 0).length,
    avgAnswerMs: ms(avg(titles.map((t) => t.answerMs))),
    bonusHits: bonusTries.filter((a) => a.correct).length,
    bonusTries: bonusTries.length,
    bestStreak,
  };
}

const AWARDS = [
  { key: 'fastest', emoji: '⚡', title: 'Fastest finger', pick: (ps) => best(ps, 'fastestCorrectMs', 'min'), fmt: (v) => `${(v / 1000).toFixed(2)} s` },
  { key: 'ear', emoji: '👂', title: 'Golden ear', pick: (ps) => best(ps.filter((p) => p.titles >= 2), 'avgSolveTier', 'min'), fmt: (v) => `avg clue ${v}` },
  { key: 'sharp', emoji: '🎯', title: 'Sharpshooter', pick: (ps) => best(ps.filter((p) => p.attempts >= 2), 'accuracy', 'max'), fmt: (v) => `${v}% accuracy` },
  { key: 'streak', emoji: '🔥', title: 'Hot streak', pick: (ps) => best(ps.filter((p) => p.bestStreak >= 2), 'bestStreak', 'max'), fmt: (v) => `${v} in a row` },
  { key: 'tease', emoji: '🔮', title: 'Mind reader', pick: (ps) => best(ps.filter((p) => p.teaseSolves >= 1), 'teaseSolves', 'max'), fmt: (v) => `${v} from the first clue` },
  { key: 'bonus', emoji: '🎤', title: 'Credits reader', pick: (ps) => best(ps.filter((p) => p.bonusHits >= 1), 'bonusHits', 'max'), fmt: (v) => `${v} bonus answer${v > 1 ? 's' : ''}` },
  { key: 'trigger', emoji: '🙈', title: 'Trigger happy', pick: (ps) => best(ps.filter((p) => p.wrong >= 2), 'wrong', 'max'), fmt: (v) => `${v} wrong buzzes` },
];

function best(ps, field, dir) {
  const xs = ps.filter((p) => p[field] != null);
  if (!xs.length) return null;
  return xs.reduce((a, b) => ((dir === 'min' ? b[field] < a[field] : b[field] > a[field]) ? b : a));
}

/**
 * @param {MatchRecorder} rec
 * @param {{players: object[], teams: object[]|null, teamScores: object, settings: object, endedAt: number}} ctx
 */
function summarize(rec, { players, teams, teamScores, settings, endedAt }) {
  const per = players.map((p) => playerMetrics(rec, p)).sort((a, b) => b.points - a.points);
  const teamRows = (teams || []).map((t) => {
    const solved = rec.rounds.filter((r) => r.team === t.id);
    return {
      id: t.id, name: t.name, color: t.color,
      points: teamScores[t.id] || 0,
      members: per.filter((p) => p.team === t.id).map((p) => p.id),
      solved: solved.length,
      avgSolveTier: round1(avg(solved.map((r) => r.tier + 1))),
    };
  }).sort((a, b) => b.points - a.points);

  const solved = rec.rounds.filter((r) => r.solved);
  const maxPoints = rec.rounds.reduce((n, r) => n + (settings.points[0] || 0) + (r.bonusMax || 0), 0);
  const humanTeam = teamRows.find((t) => t.id === 't1');
  const groupPoints = settings.playMode === 'versus' ? null : (humanTeam ? humanTeam.points : 0);
  const pct = groupPoints != null && maxPoints ? round1((100 * groupPoints) / maxPoints) : null;

  // Winners: top player (solo versus), top team's members (team modes), the human group (co-op).
  let winners = [];
  if (settings.playMode === 'coop') winners = per.filter((p) => !p.bot).map((p) => p.id);
  else if (teamRows.length) {
    const top = teamRows[0];
    if (!teamRows[1] || top.points > teamRows[1].points) winners = top.members;
  } else if (per[0] && (!per[1] || per[0].points > per[1].points)) winners = [per[0].id];

  const awards = AWARDS.map((a) => {
    const p = a.pick(per);
    if (!p) return null;
    const field = { fastest: 'fastestCorrectMs', ear: 'avgSolveTier', sharp: 'accuracy', streak: 'bestStreak', tease: 'teaseSolves', bonus: 'bonusHits', trigger: 'wrong' }[a.key];
    return { key: a.key, emoji: a.emoji, title: a.title, playerId: p.id, name: p.name, value: p[field], label: a.fmt(p[field]) };
  }).filter(Boolean);

  return {
    mode: settings.playMode,
    teamsCount: teamRows.length,
    guessMode: settings.guessMode,
    cpuLevel: settings.playMode === 'cpu' ? settings.cpuLevel : null,
    startedAt: rec.startedAt,
    endedAt,
    shown: rec.rounds.length,
    solved: solved.length,
    solveRate: rec.rounds.length ? round1((100 * solved.length) / rec.rounds.length) : null,
    avgSolveTier: round1(avg(solved.map((r) => r.tier + 1))),
    groupPoints,
    maxPoints,
    pct,
    stars: pct == null ? null : pct >= 80 ? 3 : pct >= 50 ? 2 : pct >= 20 ? 1 : 0,
    winners,
    players: per,
    teams: teamRows,
    awards,
    rounds: rec.rounds,
  };
}

module.exports = { MatchRecorder, summarize, playerMetrics, AWARDS };
