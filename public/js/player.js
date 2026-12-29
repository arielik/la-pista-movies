import { Net, $, h, countdown } from './net.js';
import { voiceSupport, listen } from './voice.js';
import { initI18n, t } from './i18n.js';
import { stageLabel, kindLabel, textClue, pictureClue, sec, awardText, bonusPlaceholder, bonusQuestion, bonusWorth, creditsLine, wonPoints } from './ui.js';

const params = new URLSearchParams(location.search);
let state = null;
let me = null; // { playerId, name, color }
let stageKey = '';
let pressed = false;

const net = new Net(onMessage, (on) => $('#net').classList.toggle('on', on));
const store = {
  get: (k) => { try { return localStorage.getItem(`pista.${k}`); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(`pista.${k}`, v); } catch { /* private mode */ } },
};

await initI18n();

$('#room').value = (params.get('room') || store.get('room') || '').toUpperCase();
$('#name').value = store.get('name') || '';
$('#joinBtn').addEventListener('click', join);
$('#name').addEventListener('keydown', (e) => e.key === 'Enter' && join());

// Rejoin automatically after a reload / screen lock.
const savedRoom = $('#room').value;
if (savedRoom && store.get(`token.${savedRoom}`) && $('#name').value) {
  $('#joinBtn').textContent = t('Rejoin {room}', { room: savedRoom });
}

function join() {
  const room = $('#room').value.trim().toUpperCase();
  const name = $('#name').value.trim();
  if (room.length !== 4) return ($('#joinErr').textContent = t('Enter the 4-letter code from the big screen.'));
  if (!name) return ($('#joinErr').textContent = t('Pick a name.'));
  store.set('room', room);
  store.set('name', name);
  requestWakeLock();
  net.connect({ type: 'hello', role: 'player', room, name, token: store.get(`token.${room}`) });
}

function onMessage(m) {
  if (m.type === 'error') {
    $('#joinErr').textContent = m.error;
    return toast(m.error);
  }
  if (m.type === 'welcome') {
    me = m;
    store.set(`token.${m.room}`, m.token);
    net.hello.token = m.token; // reconnects keep the same player and score
    $('#join').classList.add('hidden');
    $('#game').classList.remove('hidden');
    $('#myName').textContent = m.name;
    $('#myColor').style.background = m.color;
    return;
  }
  if (m.type === 'state') {
    const prev = state;
    state = m.state;
    if (prev && state.lastWrong && JSON.stringify(state.lastWrong) !== JSON.stringify(prev.lastWrong)) {
      const w = state.lastWrong;
      const mineWrong = w.id === me.playerId;
      let msg;
      if (w.reason === 'timeout') msg = mineWrong ? t('You ran out of time ✗') : t('{name} ran out of time ✗', { name: w.name });
      else if (w.text) msg = mineWrong ? t('You said “{text}” ✗', { text: w.text }) : t('{name} said “{text}” ✗', { name: w.name, text: w.text });
      else msg = mineWrong ? t('You were wrong ✗') : t('{name} was wrong ✗', { name: w.name });
      toast(msg);
      if (mineWrong) vibrate([60, 40, 60]);
    }
    render();
  }
}

function render() {
  const s = state;
  const mine = s.players.find((p) => p.id === me.playerId) || { score: 0, locked: false };
  const myTeam = s.teams && s.teams.find((x) => x.id === mine.team);
  $('#myScore').textContent = myTeam ? `${myTeam.score}` : mine.score;
  $('#myColor').style.background = myTeam ? myTeam.color : me.color;
  $('#myName').textContent = myTeam ? `${me.name} · ${myTeam.name}` : me.name;
  $('#roundInfo').textContent = s.rounds ? t('Title {n}/{total}', { n: s.round, total: s.rounds }) : t('Room {code}', { code: s.code });

  // Clue panel
  const clues = $('#clues');
  clues.replaceChildren();
  if (s.tier >= 0 && ['cue', 'playing', 'window', 'buzzing', 'guess'].includes(s.phase)) {
    const stage = s.tiers[s.tier];
    clues.append(h('div', { class: 'clue' }, `${t('Round {n}/{total}', { n: s.tier + 1, total: s.tiers.length })} · ${stageLabel(stage.key)} · `, h('b', {}, t('{n} pts', { n: s.points }))));
  }
  const live = !['reveal', 'bonus', 'gameover', 'lobby'].includes(s.phase);
  if (s.revealed.kind && live) clues.append(h('div', { class: 'clue' }, kindLabel(s.revealed.kind), s.revealed.year ? h('b', {}, ` · ${s.revealed.year}`) : ''));
  if (live && s.revealed.text) clues.append(textClue(s.revealed.text, 'small'));
  if (live && s.revealed.titlePic) clues.append(pictureClue(s.revealed.titlePic, 'small'));

  // Stage: only rebuilt when its shape changes, so typing/speaking a guess isn't interrupted.
  const iGuess = s.guesser === me.playerId;
  const canBuzz = (s.phase === 'playing' || s.phase === 'window') && !mine.locked;
  const retry = iGuess && s.lastGuess && s.lastGuess.wrong ? s.lastGuess.text : '';
  const key = [s.phase, iGuess, canBuzz, mine.locked, s.guesser, s.round, s.tier, retry, mine.team, s.ready.join(','),
    s.bonus && [s.bonus.step, s.bonus.got.length].join(),
    s.phase === 'reveal' && JSON.stringify(s.result)].join('|');
  if (key === stageKey && s.phase !== 'lobby' && s.phase !== 'gameover') return;
  stageKey = key;
  if (s.phase !== 'buzzing') pressed = false;
  if (!iGuess) stopListening();
  $('#stage').replaceChildren(...stageFor(s, mine, iGuess, retry).filter(Boolean));
  const input = $('#guessInput');
  if (input && s.settings.guessMode === 'auto' && !s.settings.judge) input.focus();
}

function stageFor(s, mine, iGuess, retry) {
  const guesser = s.players.find((p) => p.id === s.guesser);
  const teamPlay = !!s.teams;
  const mode = s.settings.playMode;
  const humans = s.players.filter((p) => !p.bot);
  switch (s.phase) {
    case 'lobby':
      return [
        h('div', { class: 'big' }, `${t('You’re in!')} 🍿`),
        mode === 'versus' && teamPlay ? teamPicker(s, mine) : null,
        mode === 'coop' ? h('p', {}, `🎯 ${t('Score attack: you all play together. Name as many titles as you can.')}`) : null,
        h('p', { class: 'muted' }, t('Waiting for the host to start… {n} player(s) here.', { n: humans.length })),
        voiceNotice(s),
        teamPlay ? null : ranking(s),
      ];
    case 'cue': {
      const isReady = s.ready.includes(me.playerId);
      const connected = humans.filter((p) => p.connected);
      const stage = s.tiers[s.tier];
      const readyCount = connected.filter((p) => s.ready.includes(p.id)).length;
      return [
        h('div', { class: 'muted' }, `${t('Round {n}', { n: s.tier + 1 })} · ${stageLabel(stage.key)} · ${t('{n} pts', { n: stage.points })}`),
        h('button', { class: `ready-big ${isReady ? 'on' : ''}`, onclick: () => net.send({ type: 'ready', ready: !isReady }) }, isReady ? `✓ ${t('Ready')}` : t('I’m ready')),
        h('p', { class: 'muted' }, `${t('{n}/{total} ready', { n: readyCount, total: connected.length })} · ${s.judge && s.judge.connected ? t('{name} starts the round', { name: s.judge.name }) : t('waiting for the judge')}`),
      ];
    }
    case 'intro':
      return [h('div', { class: 'muted' }, t('Title {n} of {total}', { n: s.round, total: s.rounds })), h('div', { class: 'big' }, t('Get ready…')), buzzer(false, t('READY'))];
    case 'playing':
    case 'window':
      if (mine.locked) return [buzzer(false, t('LOCKED')), h('p', { class: 'muted' }, teamPlay ? t('Your team is out for this round.') : t('You’re out for this round.'))];
      return [buzzer(true, t('BUZZ')), h('p', { class: 'muted' }, s.phase === 'playing' ? `👀 ${t('Eyes on the big screen')}` : t('Buzz if you know it!'))];
    case 'buzzing':
      return [buzzer(false, pressed ? '…' : t('LOCKED'), pressed)];
    case 'guess':
    case 'bonus': {
      if (iGuess) return answerForm(s, retry);
      const name = guesser ? guesser.name : t('Someone');
      return [buzzer(false, t('WAIT')), h('div', { class: 'big' },
        s.phase === 'bonus' ? `⭐ ${name}: ${bonusQuestion(s.bonus)}` : t('{name} is guessing…', { name }))];
    }
    case 'reveal': {
      const r = s.result;
      const w = r.winner;
      const won = w && (w.id === me.playerId || (teamPlay && w.team === mine.team));
      if (won) vibrate([40, 30, 40, 30, 120]);
      const pts = w ? wonPoints(w) : '';
      const who = w ? (teamPlay && w.teamName && w.name !== w.teamName ? `${w.name} (${w.teamName})` : w.name) : '';
      let headline;
      if (!w) headline = `${t('Nobody got it')} 😅`;
      else if (won) headline = `🎉 ${w.id === me.playerId ? '' : `${who} · `}${pts}!`;
      else headline = t('{who} got it {pts}', { who, pts });
      return [
        h('div', { class: 'big' }, headline),
        h('div', { class: 'answer' }, r.title, h('small', {}, creditsLine(r))),
        ranking(s),
      ];
    }
    case 'gameover':
      return [h('div', { class: 'big' }, gameoverTitle(s)), myStats(s), ranking(s)];
    default:
      return [];
  }
}

function teamPicker(s, mine) {
  return h('div', { class: 'teams' }, s.teams.map((team) => {
    const names = s.players.filter((p) => p.team === team.id).map((p) => p.name).join(', ');
    return h('button', {
      class: `team ${mine.team === team.id ? 'mine' : ''}`, style: `--team:${team.color}`,
      onclick: () => net.send({ type: 'team', team: team.id }),
    }, h('b', {}, team.name), h('small', {}, names || t('empty')));
  }));
}

function voiceNotice(s) {
  if (s.settings.guessMode !== 'voice' || s.settings.judge) return null;
  const v = voiceSupport();
  return h('p', { class: v.ok ? 'muted' : 'warn' }, v.ok
    ? `🎤 ${t('Voice answers are on. You’ll be asked for the microphone the first time.')}`
    : `⚠️ ${t(v.reason)} ${t('You can still type.')}`);
}

function buzzer(enabled, label, mineState = false) {
  const b = h('button', { class: `buzzer${mineState ? ' me' : ''}`, disabled: !enabled }, label);
  if (enabled) {
    // pointerdown fires before click and before the finger lifts: lowest latency.
    const fire = (e) => {
      e.preventDefault();
      if (pressed) return;
      pressed = true;
      const tapAt = net.serverNow(e.timeStamp || performance.now());
      net.send({ type: 'buzz', tapAt });
      b.classList.add('pressed', 'me');
      b.textContent = '…';
      vibrate(35);
    };
    b.addEventListener('pointerdown', fire);
  }
  return b;
}

// ---------- answering: typed, voice or spoken to the host / judge ----------

let listening = null;

function stopListening() {
  if (listening) listening.stop();
  listening = null;
}

function answerForm(s, retry) {
  const mode = s.settings.judge ? 'host' : s.settings.guessMode; // a judge always decides
  const bonus = s.phase === 'bonus' ? s.bonus : null;
  const yearStep = !!bonus && bonus.step === 'year';
  const input = h('input', { id: 'guessInput', placeholder: bonus ? bonusPlaceholder(bonus) : t('Title of the movie or series…'), inputmode: yearStep ? 'numeric' : 'text', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'send' });
  const btn = h('button', { class: mode === 'voice' ? '' : 'primary' }, t('Submit'));
  const sendGuess = (text, alternatives = []) => {
    stopListening();
    net.send({ type: 'guess', text, alternatives });
    input.disabled = true;
    btn.disabled = true;
    if (mic) mic.disabled = true;
    if (mode === 'host') heard.textContent = s.settings.judge ? t('The judge is deciding…') : t('The host is deciding…');
    else heard.textContent = t('Checking “{text}”…', { text });
  };
  const submit = () => input.value.trim() && sendGuess(input.value.trim());
  btn.addEventListener('click', submit);
  input.addEventListener('keydown', (e) => e.key === 'Enter' && submit());
  const heard = h('p', { class: 'heard' }, retry ? t('Heard “{text}”. Not quite, try again!', { text: retry }) : '');

  let mic = null;
  const v = voiceSupport();
  if (mode === 'voice' && v.ok) {
    mic = h('button', { class: 'mic' }, '🎤', h('small', {}, bonus ? t('Tap & say it') : t('Tap & say the title')));
    mic.addEventListener('click', () => {
      if (listening) return stopListening();
      mic.classList.add('on');
      heard.textContent = t('Listening…');
      listening = listen(s.settings.voiceLang, (partial) => { heard.textContent = `“${partial}”…`; });
      listening.promise
        .then((r) => sendGuess(r.text, r.alternatives))
        .catch((e) => {
          mic.classList.remove('on');
          heard.textContent = e.message === 'no-speech' ? t('Didn’t catch that. Tap and try again.') : t('Mic error: {msg}. Type instead.', { msg: e.message });
        })
        .finally(() => { listening = null; });
    });
  }

  vibrate(80);
  const title = {
    host: `🎤 ${t('Say it out loud!')}`,
    voice: `🎤 ${t('Your guess!')}`,
    auto: `✍️ ${t('Your guess!')}`,
  }[mode];
  return [
    h('div', { class: 'big' }, bonus ? `⭐ ${bonusQuestion(bonus)}` : title),
    bonus ? h('p', { class: 'muted' }, `${t('Bonus {i}/{n}', { i: bonus.index, n: bonus.total })} · ${bonusWorth(bonus)} · ${t('a miss costs nothing')}`) : null,
    bonus && bonus.got.length ? h('p', { class: 'heard' }, `✓ ${bonus.got.join(', ')}. ${t('One more!')}`) : null,
    mic,
    heard,
    mode === 'voice' && !v.ok ? h('p', { class: 'warn' }, `⚠️ ${t(v.reason)}`) : null,
    h('div', { class: 'guessbox' }, input, btn),
    bonus ? h('button', { onclick: () => { stopListening(); net.send({ type: 'pass' }); } }, `⏭ ${t('Skip this question')}`) : null,
    mode === 'host' ? h('p', { class: 'muted' }, s.settings.judge ? t('Or type it. The judge decides.') : t('Or type it. The host decides.')) : null,
  ];
}

function gameoverTitle(s) {
  const sum = s.summary;
  if (!sum) return `🏆 ${t('Final scores')}`;
  if (sum.mode === 'coop') return `🎯 ${sum.groupPoints}/${sum.maxPoints} · ${'⭐'.repeat(sum.stars)}${'☆'.repeat(3 - sum.stars)}`;
  return sum.winners.includes(me.playerId) ? `🏆 ${t('You win!')}` : `🏁 ${t('Game over')}`;
}

// Your own numbers for the match, plus any awards you took home.
function myStats(s) {
  const sum = s.summary;
  const p = sum && sum.players.find((x) => x.id === me.playerId);
  if (!p) return null;
  const cell = (label, value) => h('div', {}, h('b', {}, value), h('small', { class: 'muted' }, label));
  const mine = sum.awards.filter((a) => a.playerId === me.playerId).map((a) => ({ ...a, ...awardText(a) }));
  return h('div', { style: 'width:100%;display:grid;gap:8px' },
    mine.length ? h('div', { class: 'clue' }, mine.map((a) => `${a.emoji} ${a.title} (${a.label})`).join(' · ')) : null,
    h('div', { class: 'mystats' },
      cell(t('your points'), p.points),
      cell(t('titles named'), `${p.titles}/${p.attempts}`),
      cell(t('accuracy'), p.accuracy == null ? '—' : `${p.accuracy}%`),
      cell(t('avg reaction'), sec(p.avgReactionMs)),
      cell(t('fastest correct'), sec(p.fastestCorrectMs)),
      cell(t('avg clue solved'), p.avgSolveTier ?? '—')));
}

function ranking(s) {
  if (s.teams) {
    return h('div', { class: 'ranking' }, s.teams.map((team, i) =>
      h('div', { class: `${team.members.includes(me.playerId) ? 'me' : ''}` },
        h('span', {}, `${i + 1}. `, h('span', { class: 'dot', style: `background:${team.color}` }), ' ', h('b', {}, team.name), ' ',
          h('small', { class: 'muted' }, s.players.filter((p) => p.team === team.id).map((p) => p.name).join(', '))),
        h('b', {}, team.score))));
  }
  return h('div', { class: 'ranking' }, s.players.map((p, i) =>
    h('div', { class: `${p.id === me.playerId ? 'me' : ''} ${p.connected ? '' : 'offline'}` },
      h('span', {}, `${i + 1}. `, h('span', { class: 'dot', style: `background:${p.color}` }), ' ', p.name),
      h('b', {}, p.score))));
}

function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add('hidden'), 2500);
}

function vibrate(p) {
  try { navigator.vibrate && navigator.vibrate(p); } catch { /* unsupported */ }
}

async function requestWakeLock() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* needs https on most browsers */ }
}
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && me && requestWakeLock());

countdown($('#timer'), net, () => state);
