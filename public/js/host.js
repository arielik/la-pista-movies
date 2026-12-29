import { Net, $, h, countdown } from './net.js';
import { Screen } from './screen.js';
import { initI18n, t } from './i18n.js';
import { stageLabel, kindLabel, textClue, pictureClue, sec, awardText, bonusQuestion, bonusVerdict, bonusWorth, creditsLine, wonPoints } from './ui.js';

const key = new URLSearchParams(location.search).get('key') || '';
let state = null;
let info = null;
let settingsKey = '';

const net = new Net(onMessage, (on) => $('#net').classList.toggle('on', on));
const screen = new Screen({ root: $('#screen'), video: $('#videoSlot'), music: $('#musicSlot') }, (id) => send('clipFailed', { id }));
const session = {
  get: (k) => { try { return sessionStorage.getItem(`pista.${k}`); } catch { return null; } },
  set: (k, v) => { try { sessionStorage.setItem(`pista.${k}`, v); } catch { /* private mode */ } },
};

info = await initI18n();

$('#enable').addEventListener('click', () => {
  screen.unlock();
  $('#startOverlay').classList.add('hidden');
  net.connect({ type: 'hello', role: 'host', key, room: session.get('hostRoom') });
});

// Voice answers need the phones on the HTTPS port; everything else uses plain HTTP.
function lanHost() {
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  return local && info && info.addresses[0] ? info.addresses[0] : location.hostname;
}
function joinBase(s) {
  if (!info) return '';
  const voice = s.settings.guessMode === 'voice' && !s.settings.judge;
  return voice ? `https://${lanHost()}:${info.httpsPort}/` : `http://${lanHost()}:${info.port}/`;
}

function onMessage(m) {
  if (m.type === 'error') {
    $('#startOverlay').classList.remove('hidden');
    $('#keyErr').textContent = m.error;
    return toast(m.error);
  }
  if (m.type === 'welcome') return session.set('hostRoom', m.room);
  if (m.type === 'media') return screen.handle(m.cmd, net);
  if (m.type === 'state') {
    state = m.state;
    render();
  }
}

const send = (type, extra = {}) => net.send({ type, ...extra });

function render() {
  const s = state;
  $('#roomChip').textContent = s.judge && s.judge.connected
    ? `${t('Room {code}', { code: s.code })} · 🧑‍⚖️ ${s.judge.name}` : t('Room {code}', { code: s.code });
  renderScores(s);
  renderControls(s);
  renderScreen(s);

  const main = $('#main');
  if (s.phase === 'lobby' || s.phase === 'gameover') {
    // Don't wipe the settings form while someone is editing it.
    const k = JSON.stringify([s.phase, joinBase(s), s.players.map((p) => [p.id, p.name, p.team]), s.trackCount, s.settings, s.teams, s.judge,
      s.summary && s.summary.players.map((p) => p.points)]);
    if (k === settingsKey) return;
    settingsKey = k;
    return main.replaceChildren(...(s.phase === 'lobby' ? lobby(s) : gameover(s)).filter(Boolean));
  }
  settingsKey = '';
  main.replaceChildren(...inGame(s).filter(Boolean));
}

// The players stay mounted between titles (a display:none iframe may refuse to
// play), so outside a game the whole screen just moves out of sight.
function renderScreen(s) {
  const live = !['lobby', 'gameover'].includes(s.phase);
  $('#screen').classList.toggle('parked', !live);
  if (!live) return;
  const icon = s.clipBroken ? '📵' : s.phase === 'reveal' ? '🍿' : s.phase === 'guess' || s.phase === 'buzzing' ? '🔔' : s.phase === 'bonus' ? '⭐'
    : { music: '🎵', text: '📖', title: '🧩', scene: '🎞️', famous: '🎬' }[(s.tiers[s.tier] || {}).key] || '🎬';
  const facts = [s.revealed.kind && kindLabel(s.revealed.kind), s.revealed.year].filter(Boolean).join(' · ');
  const r = s.phase === 'reveal' ? s.result : null;
  $('#caption').replaceChildren(...(r ? [h('b', {}, r.title), ` ${r.year || ''}`] : []));
  if (r) {
    $('#cover').replaceChildren(
      h('div', { class: 'cover-icon' }, icon),
      h('div', { class: 'reveal-title' }, r.title),
      r.originalTitle ? h('div', { class: 'reveal-sub' }, `“${r.originalTitle}”`) : '',
      h('div', { class: 'reveal-sub' }, creditsLine(r)));
  } else if (s.revealed.text || s.revealed.titlePic) {
    // The written and picture clues stay here between clips, where everyone looks.
    $('#cover').replaceChildren(...[h('div', { class: 'cover-kind' }, facts), textClue(s.revealed.text, 'big'), pictureClue(s.revealed.titlePic, 'big')].filter(Boolean));
  } else {
    $('#cover').replaceChildren(
      h('div', { class: 'cover-icon' }, icon),
      h('div', { class: 'year' }, s.revealed.year || ''),
      h('div', { class: 'cover-kind' }, s.revealed.kind ? kindLabel(s.revealed.kind) : ''));
  }
}

function gameHeader(s) {
  return h('div', { class: 'row', style: 'justify-content:space-between' },
    h('div', { class: 'big', style: 'flex:0;white-space:nowrap' }, t('Title {n} / {total}', { n: s.round, total: s.rounds })),
    h('div', { class: 'timer', style: 'flex:1' }, h('i', { id: 'timer' })));
}

function lobby(s) {
  const joinUrl = joinBase(s);
  const url = `${joinUrl}?room=${s.code}`;
  const voice = s.settings.guessMode === 'voice' && !s.settings.judge;
  return [
    h('div', { class: 'join card' },
      joinUrl ? h('img', { src: `/api/qr?text=${encodeURIComponent(url)}`, alt: t('QR code to join') }) : null,
      h('div', {},
        h('div', { class: 'muted' }, t('Scan or open on your phone (same Wi-Fi):')),
        h('div', { class: 'big' }, joinUrl.replace(/^https?:\/\//, '')),
        voice ? h('div', { class: 'muted' }, `🎤 ${t('Voice mode: phones will warn about the certificate once. Tap “Advanced → Proceed”.')}`) : null,
        h('div', { class: 'muted', style: 'margin-top:10px' }, t('Room code')),
        h('div', { class: 'code' }, s.code))),
    s.settings.judge ? judgeCard(s) : null,
    s.teams && s.settings.playMode === 'versus' ? teamsLobby(s) : null,
    kindChoice(s),
    settingsForm(s),
    agentTeaser(),
    h('div', { class: 'controls' },
      h('button', { class: 'primary', style: 'font-size:22px;padding:16px 40px', disabled: !humans(s) || !s.trackCount, onclick: () => send('start') },
        humans(s) ? `▶ ${t('Start ({n} titles)', { n: Math.min(s.settings.rounds, s.trackCount) })}` : t('Waiting for players…')),
      h('a', { href: `/editor?key=${encodeURIComponent(key)}`, target: '_blank' }, h('button', {}, `🎚 ${t('Title editor')}`)),
      h('a', { href: `/stats?key=${encodeURIComponent(key)}`, target: '_blank' }, h('button', {}, `🏆 ${t('Leaderboard')}`))),
    h('p', { class: 'muted' }, t('{n} title(s) match the current filters.', { n: s.trackCount })),
  ];
}

// First choice of the night: movies, series or both, and maybe only Oscar winners.
function kindChoice(s) {
  const st = s.settings;
  const option = (kind, icon, label) => h('button', {
    class: `kind ${st.kind === kind ? 'on' : ''}`, 'aria-pressed': String(st.kind === kind),
    onclick: () => send('settings', { patch: kind === 'series' ? { kind, oscar: false } : { kind } }),
  }, h('span', { class: 'kind-icon' }, icon), h('b', {}, label), h('small', {}, t('{n} titles', { n: s.kindCounts[kind] })));
  return h('div', { class: 'card' },
    h('b', {}, t('What do you want to play with?')),
    h('div', { class: 'kinds' },
      option('movie', '🎬', t('Only movies')),
      option('series', '📺', t('Only series')),
      option('all', '🍿', t('Both'))),
    st.kind === 'series' ? null : h('label', { class: 'oscar' },
      h('input', { type: 'checkbox', checked: st.oscar, onchange: (e) => send('settings', { patch: { oscar: e.target.checked } }) }),
      `🏆 ${t('Only Oscar winners')}`));
}

function settingsForm(s) {
  const st = s.settings;
  const set = (patch) => send('settings', { patch });
  const sel = (name, label, options) => h('div', {},
    h('label', {}, label),
    h('select', { onchange: (e) => set({ [name]: coerce(e.target.value) }) },
      options.map(([v, l]) => h('option', { value: v, selected: String(st[name]) === String(v) }, l))));
  const numIn = (name, label, opts = {}) => h('div', {},
    h('label', {}, label),
    h('input', { type: 'number', value: st[name] ?? '', placeholder: opts.placeholder || '', min: opts.min ?? 0, step: opts.step || 1,
      onchange: (e) => set({ [name]: e.target.value === '' ? null : Number(e.target.value) * (opts.scale || 1) }),
      ...(opts.scale ? { value: st[name] == null ? '' : st[name] / opts.scale } : {}) }));
  const preset = (label, patch) => h('button', { onclick: () => set(patch) }, label);
  return h('div', { class: 'card' },
    h('b', {}, t('Game settings')),
    h('div', { class: 'presets' },
      preset(`🧑‍⚖️ ${t('Team vs team · with a judge')}`, { playMode: 'versus', teams: 2, judge: true, guessMode: 'host' }),
      preset(`👥 ${t('Team vs team · voice, no judge')}`, { playMode: 'versus', teams: 2, judge: false, guessMode: 'voice' }),
      preset(`🙋 ${t('Everyone for themselves · typed')}`, { playMode: 'versus', teams: 0, judge: false, guessMode: 'auto' }),
      preset(`🎯 ${t('Solo / together · score attack')}`, { playMode: 'coop', judge: false, guessMode: 'voice' })),
    h('div', { class: 'settings' },
      numIn('rounds', t('Titles per game'), { min: 1 }),
      sel('origin', t('Where from'), [['all', t('Argentina and the world')], ['argentina', t('Only from Argentina')], ['world', t('Only from the rest of the world')]]),
      sel('stages', t('Rounds per title'), [
        [3, t('3 · soundtrack, scene, famous scene')],
        [4, t('4 · + a written clue')],
        [5, t('5 · + the title in pictures')],
      ]),
      sel('difficulty', t('Difficulty'), [
        ['easy', t('Easy · music 10 s, scene 8 s, famous scene 12 s')],
        ['normal', t('Normal · music 6 s, scene 5 s, famous scene 8 s')],
        ['hard', t('Hard · music 4 s, scene 3 s, famous scene 5 s')],
      ]),
      h('div', {}, h('label', {}, t('Play as')),
        h('select', { onchange: (e) => set(PLAY_AS[e.target.value]) },
          Object.entries(PLAY_AS_LABELS).map(([v, l]) => h('option', { value: v, selected: playAs(st) === v }, t(l))))),
      h('div', {}, h('label', {}, t('Who runs the game')),
        h('select', { onchange: (e) => set(JUDGE_OPTIONS[e.target.value]) },
          [['none', t('Nobody: it runs itself')], ['phone', t('A judge, on their phone')]]
            .map(([v, l]) => h('option', { value: v, selected: judgeChoice(st) === v }, l)))),
      st.judge ? null : sel('guessMode', t('How guesses work'), [['auto', t('Typed on the phone')], ['voice', t('Voice on the phone (no judge)')], ['host', t('Spoken, host judges')]]),
      !st.judge && st.guessMode === 'voice' ? sel('voiceLang', t('Voice language'), [['es-AR', 'Español (Argentina)'], ['es-ES', 'Español (España)'], ['es-MX', 'Español (México)'], ['es-US', 'Español (EE. UU.)'], ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['pt-BR', 'Português (Brasil)'], ['fr-FR', 'Français'], ['it-IT', 'Italiano']]) : null,
      numIn('bonusDirector', t('Bonus: director (pts, 0 = off)')),
      numIn('bonusCast', t('Bonus: each main actor, up to 2 (pts, 0 = off)')),
      numIn('bonusYear', t('Bonus: year, ±1 (pts, 0 = off)')),
      numIn('bonusMs', t('Time per bonus question (s)'), { scale: 1000, min: 3 }),
      sel('lockScope', st.teams ? t('Wrong guess locks the team out for') : t('Wrong guess locks you out for'), [['tier', t('This round')], ['round', t('The whole title')]]),
      numIn('wrongPenalty', t('Wrong guess penalty (pts)')),
      numIn('windowMs', t('Buzz window (s)'), { scale: 1000, min: 1 }),
      numIn('guessMs', t('Time to answer (s)'), { scale: 1000, min: 3 }),
      numIn('revealMs', t('Auto-next after (s, 0 = manual)'), { scale: 1000 }),
      numIn('yearMin', t('Only titles from year'), { placeholder: t('any'), min: 1900 }),
      numIn('yearMax', t('Only titles up to year'), { placeholder: t('any'), min: 1900 }),
      h('div', {}, h('label', {}, t('Only tags (comma separated)')),
        h('input', { value: (st.tags || []).join(', '), placeholder: t('e.g. comedy, 1990s'),
          onchange: (e) => set({ tags: e.target.value.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean) }) }))));
}

const JUDGE_OPTIONS = {
  none: { judge: false },
  phone: { judge: true, guessMode: 'host' },
};
const judgeChoice = (st) => (st.judge ? 'phone' : 'none');

const PLAY_AS = {
  coop: { playMode: 'coop' },
  solo: { playMode: 'versus', teams: 0 },
  t2: { playMode: 'versus', teams: 2 },
  t3: { playMode: 'versus', teams: 3 },
  t4: { playMode: 'versus', teams: 4 },
};
const PLAY_AS_LABELS = {
  coop: '🎯 Solo / all together (score attack)',
  solo: '🙋 Everyone for themselves',
  t2: '👥 2 teams', t3: '👥 3 teams', t4: '👥 4 teams',
};
function playAs(st) {
  if (st.playMode !== 'versus') return st.playMode;
  return st.teams ? `t${st.teams}` : 'solo';
}

const humans = (s) => s.players.filter((p) => !p.bot).length;

// Teaser for the upcoming AI modes (not playable yet).
function agentTeaser() {
  const item = (title, text) => h('div', {}, h('b', {}, title), h('p', { class: 'muted', style: 'margin:4px 0 0' }, text));
  return h('div', { class: 'card teaser' },
    h('div', { class: 'chip', style: 'margin-bottom:10px' }, `✨ ${t('Coming soon')}`),
    h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px 24px' },
      item(`🤖 ${t('Play vs the AI')}`, t('Your group against AI players from easy to expert. They listen, buzz and sometimes get it wrong, just like a rival team.')),
      item(`🧠 ${t('Bring your own AI agent')}`, t('Add a custom agent to your team from another device. The leaderboard measures it with the same reaction-time and accuracy stats as humans.'))));
}

function teamsLobby(s) {
  const names = s.settings.teamNames || [];
  return h('div', { class: 'card' },
    h('b', {}, t('Teams')), h('span', { class: 'muted' }, ` · ${t('Players pick on their phone; click a name here to move them.')}`),
    h('div', { class: 'settings', style: 'margin-top:8px' }, s.teams.map((team, i) => h('div', {},
      h('input', { value: team.name, style: `border-color:${team.color};color:${team.color};font-weight:800`,
        onchange: (e) => { const n = names.slice(); n[i] = e.target.value; send('settings', { patch: { teamNames: n } }); } }),
      h('div', { style: 'display:flex;flex-wrap:wrap;gap:6px;margin-top:6px' },
        s.players.filter((p) => p.team === team.id).map((p) => h('span', {
          class: 'chip', style: 'cursor:pointer', title: t('Move to the next team'),
          onclick: () => {
            const ids = ['t1', 't2', 't3', 't4'].slice(0, s.settings.teams);
            send('setTeam', { id: p.id, team: ids[(ids.indexOf(p.team) + 1) % ids.length] });
          },
        }, p.name)))))));
}

function coerce(v) {
  if (v === 'true' || v === 'false') return v === 'true';
  return /^\d+$/.test(v) ? Number(v) : v;
}

let judgeQr = false; // the judge link is private: only shown when the host asks

// Lobby card: who the judge is, and their private QR code on demand.
function judgeCard(s) {
  const j = s.judge;
  const base = info ? `http://${lanHost()}:${info.port}` : '';
  const url = `${base}/judge?room=${s.code}&t=${s.judgeToken}`;
  return h('div', { class: 'card join' },
    judgeQr && base ? h('img', { src: `/api/qr?text=${encodeURIComponent(url)}`, alt: t('QR code for the judge') }) : null,
    h('div', { style: 'display:grid;gap:8px' },
      h('b', {}, `🧑‍⚖️ ${t('Judge')}`),
      h('div', {}, j && j.connected ? t('{name} is in the judge’s seat.', { name: j.name }) : t('No judge yet. Only the judge should scan this code: it shows the answers.')),
      judgeQr ? h('div', { class: 'muted', style: 'font-size:13px;word-break:break-all' }, url) : null,
      h('div', { class: 'muted', style: 'font-size:13px' }, t('Only one judge can join. Their phone can reconnect; any other device is refused.')),
      h('div', { class: 'controls' },
        h('button', { onclick: () => { judgeQr = !judgeQr; settingsKey = ''; render(); } }, judgeQr ? `🙈 ${t('Hide judge QR')}` : `📱 ${t('Show judge QR')}`),
        j && j.connected ? h('button', { onclick: () => confirm(t('Remove {name} as judge? The old QR code stops working.', { name: j.name })) && send('releaseJudge') }, `🚪 ${t('Free the judge seat')}`) : null)));
}

function inGame(s) {
  const guesser = s.players.find((p) => p.id === s.guesser);
  const out = [gameHeader(s)];

  out.push(h('div', { class: 'ladder', style: `grid-template-columns:repeat(${s.tiers.length},1fr)` }, s.tiers.map((stage, i) =>
    h('div', { class: i === s.tier ? 'now' : i < s.tier ? 'past' : '' }, h('b', {}, stage.points), stageLabel(stage.key)))));

  if (s.phase === 'reveal') {
    const r = s.result;
    const w = r.winner;
    out.push(h('div', { class: 'status buzz' }, w
      ? `🎉 ${w.name}${w.teamName && w.teamName !== w.name ? ` (${w.teamName})` : ''} ${wonPoints(w)}`
      : t('Nobody got it!')));
    out.push(h('div', { class: 'reveal-sub' }, [r.originalTitle && `“${r.originalTitle}”`, creditsLine(r)].filter(Boolean).join(' · ')));
    return out;
  }

  let status = '';
  if (s.phase === 'intro') status = t('Get ready…');
  else if (s.phase === 'cue') {
    const ready = s.players.filter((p) => !p.bot && p.connected);
    status = `⏸ ${t('Round {n} coming up · {ready}/{total} ready', { n: s.tier + 1, ready: ready.filter((p) => s.ready.includes(p.id)).length, total: ready.length })}`;
  } else if (s.clipBroken) status = `📵 ${t('This clip can’t be played here. Next clue!')}`;
  else if (s.phase === 'playing') status = (s.tiers[s.tier] || {}).key === 'music' ? `🎵 ${t('Listen…')}` : `👀 ${t('Watch…')}`;
  else if (s.phase === 'window') status = t('Buzz if you know it!');
  else if (s.phase === 'buzzing') status = `🔔 ${t('BUZZ!')}`;
  else if (s.phase === 'guess') status = `🔔 ${t('{name} is guessing…', { name: guesser ? guesser.name : '?' })}`;
  else if (s.phase === 'bonus') status = `⭐ ${guesser ? guesser.name : '?'}: ${bonusQuestion(s.bonus)}`;
  out.push(h('div', { class: `status ${s.phase === 'guess' || s.phase === 'buzzing' ? 'buzz' : ''}` }, status));

  if (s.phase === 'bonus') {
    out.push(h('div', { class: 'hostclue muted' }, `${t('Correct! Bonus {i}/{n}', { i: s.bonus.index, n: s.bonus.total })} · ${bonusWorth(s.bonus)}`));
    if (s.bonus.got.length) out.push(h('div', { class: 'hostclue' }, `✓ ${s.bonus.got.join(', ')}`));
  }

  // With a judge, rulings happen on the judge's phone, not on the shared TV.
  if ((s.phase === 'guess' || s.phase === 'bonus') && !(guesser && guesser.bot) && !s.settings.judge) {
    if (s.lastGuess) out.push(h('div', { class: 'hostclue' }, `“${s.lastGuess.text}”${s.lastGuess.wrong ? ` · ${t('not quite, one more try')}` : ''}`));
    // In typed/voice modes these are overrides for when the matcher or the mic gets it wrong.
    out.push(h('div', { class: 'controls verdicts', style: 'justify-content:center' }, s.phase === 'bonus' ? bonusVerdict(s.bonus, send) : [
      h('button', { class: 'ok', onclick: () => send('judge', { correct: true }) }, `✓ ${t('Correct title')}`),
      h('button', { class: 'bad', onclick: () => send('judge', { correct: false }) }, `✗ ${t('Wrong title')}`)]));
  }
  if (s.lastWrong && s.phase !== 'guess') {
    const w = s.lastWrong;
    let msg;
    if (w.reason === 'timeout') msg = t('{name} ran out of time ✗', { name: w.name });
    else if (w.text) msg = t('{name} said “{text}” ✗', { name: w.name, text: w.text });
    else msg = t('{name} was wrong ✗', { name: w.name });
    out.push(h('div', { class: 'hostclue muted' }, msg));
  }
  return out;
}

function gameover(s) {
  const sum = s.summary;
  return [
    h('h1', {}, `🏆 ${t('Final standings')}`),
    headline(s, sum),
    sum ? awardsView(sum) : null,
    sum ? statsTable(sum) : null,
    settingsForm(s),
    h('div', { class: 'controls' },
      h('button', { class: 'primary', onclick: () => send('start') }, `🔁 ${t('Play again')}`),
      h('button', { onclick: () => send('lobby') }, t('Back to lobby'))),
  ];
}

function headline(s, sum) {
  const mode = s.settings.playMode;
  if (sum && mode === 'coop') {
    const stars = '⭐'.repeat(sum.stars) + '☆'.repeat(3 - sum.stars);
    return h('div', {},
      h('div', { class: 'reveal-title' }, `${sum.groupPoints} / ${sum.maxPoints} ${t('pts')}  ${stars}`),
      h('div', { class: 'reveal-sub' }, `${sum.pct}% · ${t('{n} of {total} titles named', { n: sum.solved, total: sum.shown })}${sum.avgSolveTier ? ` · ${t('avg round {v}', { v: sum.avgSolveTier })}` : ''}`));
  }
  if (sum && sum.teams.length) {
    const [a, b] = sum.teams;
    return h('div', {},
      h('div', { class: 'reveal-title' }, sum.winners.length ? t('{name} wins with {n}!', { name: a.name, n: a.points }) : t('Tie at {n}!', { n: a.points })),
      b ? h('div', { class: 'reveal-sub' }, sum.teams.slice(1).map((x) => `${x.name} ${x.points}`).join(' · ')) : null);
  }
  const [a, b, c] = s.players;
  return h('div', {},
    h('div', { class: 'reveal-title' }, a ? t('{name} wins with {n}!', { name: a.name, n: a.score }) : t('Game over')),
    b ? h('div', { class: 'reveal-sub' }, `🥈 ${b.name} (${b.score})${c ? `   🥉 ${c.name} (${c.score})` : ''}`) : null);
}

function awardsView(sum) {
  if (!sum.awards.length) return null;
  return h('div', { class: 'awards' }, sum.awards.map((a) => {
    const { title, label } = awardText(a);
    return h('div', { class: 'award' }, h('span', { class: 'emoji' }, a.emoji), h('b', {}, title), h('div', {}, a.name), h('small', { class: 'muted' }, label));
  }));
}

const dash = (v, suffix = '') => (v == null ? '—' : `${v}${suffix}`);

function statsTable(sum) {
  const cols = [
    [t('Player'), (p) => p.name],
    [t('Pts'), (p) => p.points],
    [t('Titles'), (p) => `${p.titles}/${p.attempts}`],
    [t('Accuracy'), (p) => dash(p.accuracy, '%')],
    [t('Avg reaction'), (p) => sec(p.avgReactionMs)],
    [t('Fastest'), (p) => sec(p.fastestCorrectMs)],
    [t('Avg round'), (p) => dash(p.avgSolveTier)],
    [t('Round 1'), (p) => p.teaseSolves],
    [t('Bonus'), (p) => (p.bonusTries ? `${p.bonusHits}/${p.bonusTries}` : '—')],
    [t('Streak'), (p) => p.bestStreak],
  ];
  return h('div', { class: 'card', style: 'overflow-x:auto' },
    h('table', { class: 'stats' },
      h('thead', {}, h('tr', {}, cols.map(([c]) => h('th', {}, c)))),
      h('tbody', {}, sum.players.map((p) => h('tr', {}, cols.map(([, f]) => h('td', {}, f(p))))))));
}

function renderScores(s) {
  if (s.teams) {
    return $('#scores').replaceChildren(...s.teams.map((team) =>
      h('div', { class: `teamscore ${team.locked ? 'locked' : ''}`, style: `--team:${team.color}` },
        h('span', {}, h('span', { style: `color:${team.color}` }, team.name),
          h('small', {}, s.players.filter((p) => p.team === team.id)
            .map((p) => `${p.id === s.guesser && ['guess', 'bonus'].includes(s.phase) ? '🔔 ' : ''}${p.name}${p.connected ? '' : ` (${t('away')})`}`)
            .join(', ') || t('no players'))),
        h('b', {}, team.score))));
  }
  $('#scores').replaceChildren(...s.players.map((p) =>
    h('div', { class: `p ${p.locked ? 'locked' : ''} ${p.id === s.guesser ? 'guessing' : ''} ${p.connected ? '' : 'offline'}`,
      title: t('Double-click to remove'), ondblclick: () => confirm(t('Remove {name}?', { name: p.name })) && send('kick', { id: p.id }) },
      h('span', {}, h('span', { class: 'dot', style: `background:${p.color}` }), ' ', p.name),
      h('b', {}, p.score))));
}

function renderControls(s) {
  const btns = [];
  if (['intro', 'playing', 'window', 'bonus'].includes(s.phase)) btns.push(h('button', { onclick: () => send('skip') }, `⏭ ${s.phase === 'bonus' ? t('Skip this question') : t('Next round')}`));
  if (s.phase === 'reveal') btns.push(h('button', { class: 'primary', onclick: () => send('next') }, s.round >= s.rounds ? `🏁 ${t('Results')}` : `▶ ${t('Next title')}`));
  if (!['lobby', 'gameover'].includes(s.phase)) btns.push(h('button', { onclick: () => confirm(t('End the game now?')) && send('end') }, `⏹ ${t('End')}`));
  const soundLabel = () => (screen.muted ? `🔇 ${t('Muted')}` : `🔊 ${t('Sound')}`);
  btns.push(h('button', { onclick: (e) => { screen.setMuted(!screen.muted); e.target.textContent = soundLabel(); } }, soundLabel()));
  $('#controls').replaceChildren(...btns);
}

function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add('hidden'), 3000);
}

// The timer element is re-created on each render; keep the animation pointed at it.
const proxy = { style: {}, dataset: {} };
countdown(proxy, net, () => state);
(function syncTimer() {
  const el = document.getElementById('timer');
  if (el) el.style.transform = proxy.style.transform;
  requestAnimationFrame(syncTimer);
})();
