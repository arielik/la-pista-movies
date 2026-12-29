import { $, h } from './net.js';
import { initI18n, t, getLang } from './i18n.js';

const key = new URLSearchParams(location.search).get('key') || '';
const sec = (ms) => (ms == null ? '—' : `${(ms / 1000).toFixed(2)}s`);
const dash = (v, suffix = '') => (v == null ? '—' : `${v}${suffix}`);
const date = (ts) => (ts ? new Date(ts).toLocaleString(getLang(), { dateStyle: 'medium', timeStyle: 'short' }) : '—');

let data = null;
let tab = 'players';
let sort = { field: 'points', dir: -1 };

// [label, field, render, better: 1 = higher is better, -1 = lower is better]
await initI18n();

const PLAYER_COLS = [
  [t('Player'), 'name', (p) => p.name, 0],
  [t('Games'), 'games', (p) => p.games, 1],
  [t('Wins'), 'wins', (p) => `${p.wins} (${dash(p.winRate, '%')})`, 1],
  [t('Points'), 'points', (p) => p.points, 1],
  [t('Avg pts'), 'avgPoints', (p) => p.avgPoints, 1],
  [t('Best game'), 'bestPoints', (p) => p.bestPoints, 1],
  [t('Titles'), 'titles', (p) => p.titles, 1],
  [t('Accuracy'), 'accuracy', (p) => dash(p.accuracy, '%'), 1],
  [t('Avg reaction'), 'avgReactionMs', (p) => sec(p.avgReactionMs), -1],
  [t('Fastest'), 'fastestCorrectMs', (p) => sec(p.fastestCorrectMs), -1],
  [t('Avg round'), 'avgSolveTier', (p) => dash(p.avgSolveTier), -1],
  [t('Round 1'), 'teaseSolves', (p) => p.teaseSolves, 1],
  [t('Avg answer'), 'avgAnswerMs', (p) => sec(p.avgAnswerMs), -1],
  [t('Bonus'), 'bonusRate', (p) => (p.bonusTries ? `${p.bonusHits}/${p.bonusTries}` : '—'), 1],
  [t('Wrong'), 'wrong', (p) => p.wrong, -1],
  [t('Streak'), 'bestStreak', (p) => p.bestStreak, 1],
];

const TABS = {
  players: t('Players'),
  records: t('Hall of fame'),
  attack: t('Score attack'),
  recent: t('Recent matches'),
  hardest: t('Hardest titles'),
};

async function load() {
  const mode = $('#mode').value;
  const q = new URLSearchParams();
  if (key) q.set('key', key);
  if (mode) q.set('mode', mode);
  data = await fetch(`/api/stats?${q}`).then((r) => r.json());
  render();
}

function render() {
  $('#tabs').replaceChildren(...Object.entries(TABS)
    .filter(([k]) => k !== 'hardest' || data.tracks)
    .map(([k, label]) => h('button', { class: tab === k ? 'on' : '', onclick: () => { tab = k; render(); } }, label)));
  const view = { players, records, attack, recent, hardest }[tab]();
  $('#view').replaceChildren(view);
  $('#foot').textContent = `${t('{n} match(es) recorded.', { n: data.matches })}${data.tracks ? '' : ` ${t('Open this page from the host screen to see per-title stats.')}`}`;
}

function table(cols, rows) {
  return h('div', { class: 'card', style: 'overflow-x:auto' }, h('table', { class: 'stats' },
    h('thead', {}, h('tr', {}, cols.map(([label, field, , better]) => h('th', {
      class: sort.field === field ? 'sorted' : '',
      onclick: () => {
        sort = { field, dir: sort.field === field ? -sort.dir : (better === -1 ? 1 : -1) };
        render();
      },
    }, label + (sort.field === field ? (sort.dir < 0 ? ' ↓' : ' ↑') : ''))))),
    h('tbody', {}, rows.map((r) => h('tr', {}, cols.map(([, , f]) => h('td', {}, f(r))))))));
}

function sorted(rows) {
  const { field, dir } = sort;
  return rows.slice().sort((a, b) => {
    const x = a[field];
    const y = b[field];
    if (x == null && y == null) return 0;
    if (x == null) return 1; // blanks last whichever the direction
    if (y == null) return -1;
    return (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir;
  });
}

function empty(text) {
  return h('div', { class: 'card muted' }, text);
}

function players() {
  if (!data.players.length) return empty(t('No games yet. Play a match and come back!'));
  return table(PLAYER_COLS, sortOr(data.players, 'points'));
}

function records() {
  const r = data.records;
  const card = (emoji, title, rec, fmt) => h('div', { class: 'award' },
    h('span', { class: 'emoji' }, emoji), h('b', {}, title),
    rec ? h('div', {}, rec.name) : h('div', { class: 'muted' }, '—'),
    rec ? h('small', { class: 'muted' }, `${fmt(rec.value)}${rec.titleName ? ` · ${rec.titleName}` : ''}${rec.at ? ` · ${date(rec.at)}` : ''}`) : null);
  const top = (field, dir, f) => {
    const xs = data.players.filter((p) => p[field] != null && (field !== 'accuracy' || p.attempts >= 5));
    if (!xs.length) return null;
    const p = xs.reduce((a, b) => ((dir < 0 ? b[field] < a[field] : b[field] > a[field]) ? b : a));
    return { name: p.name, value: f ? f(p) : p[field] };
  };
  const acc = top('accuracy', 1);
  const react = top('avgReactionMs', -1);
  const ear = top('avgSolveTier', -1);
  return h('div', { class: 'awards' },
    card('⚡', t('Fastest correct buzz ever'), r.fastestBuzz, sec),
    card('💯', t('Highest score in a match'), r.highestScore, (v) => t('{n} pts', { n: v })),
    card('🔥', t('Longest streak'), r.longestStreak, (v) => t('{v} titles in a row', { v })),
    card('🔮', t('Most round-1 solves in a match'), r.mostTeaseSolves, (v) => t('{v} in round 1', { v })),
    card('🎯', t('Most accurate (5+ answers)'), acc, (v) => `${v}%`),
    card('⏱️', t('Best average reaction'), react, sec),
    card('👂', t('Best ear (lowest avg round)'), ear, (v) => t('round {v}', { v })));
}

function attack() {
  if (!data.scoreAttack.length) return empty(t('No solo or together games yet.'));
  const cols = [
    [t('Players'), 'players', (m) => m.players.join(', '), 0],
    [t('Mode'), 'mode', (m) => (m.mode === 'cpu' ? `${t('vs AI')} (${m.cpuLevel})${m.won ? ' 🏆' : ''}` : t('Together')), 0],
    [t('Titles'), 'shown', (m) => m.shown, 1],
    [t('Score'), 'points', (m) => `${m.points}/${m.maxPoints}`, 1],
    ['%', 'pct', (m) => `${m.pct}%`, 1],
    [t('Stars'), 'stars', (m) => '⭐'.repeat(m.stars) || '—', 1],
    [t('When'), 'at', (m) => date(m.at), 1],
  ];
  return table(cols, sortOr(data.scoreAttack, 'pct'));
}

function recent() {
  if (!data.recent.length) return empty(t('No matches yet.'));
  const label = (m) => {
    if (m.mode === 'coop') return t('Together');
    if (m.mode === 'cpu') return `${t('vs AI')} (${m.cpuLevel})`;
    return m.teams ? t('{n} teams', { n: m.teams }) : t('Free for all');
  };
  return h('div', { style: 'display:grid;gap:10px' }, data.recent.map((m) => h('div', { class: 'card' },
    h('div', { class: 'row', style: 'justify-content:space-between' },
      h('b', { style: 'flex:0;white-space:nowrap' }, label(m)), h('span', { class: 'muted', style: 'text-align:right' }, date(m.at))),
    h('div', {}, `${t('{n} of {total} titles named', { n: m.solved, total: m.shown })} · `, m.top.map((p) => `${p.name} ${p.points}`).join(' · ')),
    m.winners.length ? h('div', {}, `🏆 ${m.winners.join(', ')}`) : null,
    m.awards.length ? h('div', { class: 'muted' }, m.awards.join(' · ')) : null)));
}

function hardest() {
  const cols = [
    [t('Title'), 'title', (x) => `${x.title} · ${x.cast}`, 0],
    [t('Year'), 'year', (x) => x.year || '—', 0],
    [t('Plays'), 'plays', (x) => x.plays, 1],
    [t('Named'), 'solveRate', (x) => `${x.solved}/${x.plays} (${x.solveRate}%)`, 1],
    [t('Avg round'), 'avgSolveTier', (x) => dash(x.avgSolveTier), -1],
  ];
  return table(cols, sortOr(data.tracks, 'solveRate'));
}

// Use the clicked column if it belongs to this table, else a sensible default.
function sortOr(rows, fallback) {
  if (!(sort.field in (rows[0] || {}))) sort = { field: fallback, dir: fallback === 'solveRate' ? 1 : -1 };
  return sorted(rows);
}

$('#mode').addEventListener('change', load);
load();
