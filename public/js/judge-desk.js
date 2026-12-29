import { h } from './net.js';
import { t } from './i18n.js';
import { stageLabel, kindLabel, textClue, pictureClue, bonusQuestion, bonusVerdict, bonusWorth } from './ui.js';

// The judge's desk: answer sheet, round pacing, rulings, awards and score fixes.

/**
 * @param {{ now, sheet, award, scores, footer }} el containers to render into
 * @param {(type: string, extra?: object) => void} send
 * @returns {(state: object) => void} render
 */
export function createJudgeDesk(el, send) {
  let nowKey = '';

  const inRound = (s) => ['intro', 'cue', 'playing', 'window', 'buzzing', 'guess', 'bonus'].includes(s.phase);
  const playerName = (s, id) => (s.players.find((p) => p.id === id) || {}).name || t('Someone');
  const stage = (s) => s.tiers[s.tier] || s.tiers[0];
  const roundOf = (s) => t('Round {n} of {total}', { n: s.tier + 1, total: s.tiers.length });

  // ---------- what to do right now ----------

  function renderNow(s) {
    // Rebuild only when the situation changes, so taps aren't lost mid-render.
    const key = JSON.stringify([s.phase, s.tier, s.round, s.guesser, s.lastGuess, s.bonus, s.ready, s.players.length, s.result]);
    if (key === nowKey) return;
    nowKey = key;
    const btn = (label, type) => h('button', { onclick: () => send(type) }, label);
    const big = 'font-size:22px;padding:18px';
    let body = [];
    switch (s.phase) {
      case 'lobby':
        body = [
          h('h2', {}, t('Waiting to start')),
          h('p', { class: 'muted' }, t('{n} player(s) in the room. The host sets up the game on the big screen; you can start it from here.', { n: s.players.filter((p) => !p.bot).length })),
          h('button', { class: 'primary', style: big, onclick: () => send('start') }, `▶ ${t('Start the game')}`),
        ];
        break;
      case 'cue': {
        const st = stage(s);
        const humans = s.players.filter((p) => !p.bot && p.connected);
        const readyCount = humans.filter((p) => s.ready.includes(p.id)).length;
        body = [
          h('div', { class: 'eyebrow' }, `${roundOf(s)} · ${t('{n} pts', { n: st.points })}`),
          h('h2', {}, stageLabel(st.key)),
          h('div', { class: 'readyrow' }, humans.map((p) =>
            h('span', { class: `chip ${s.ready.includes(p.id) ? 'isready' : ''}` }, s.ready.includes(p.id) ? '✓ ' : '… ', p.name))),
          h('p', { class: 'muted' }, t('{n}/{total} ready', { n: readyCount, total: humans.length })),
          h('button', { class: 'primary', style: big, onclick: () => send('play') }, `▶ ${st.kind === 'visual' ? t('Show round {n}', { n: s.tier + 1 }) : t('Play round {n}', { n: s.tier + 1 })}`),
          btn(`⏭ ${t('Skip this round')}`, 'skip'),
        ];
        break;
      }
      case 'intro':
        body = [h('h2', {}, t('Get ready…'))];
        break;
      case 'playing':
      case 'window':
        body = [
          h('div', { class: 'eyebrow' }, `${roundOf(s)} · ${t('{n} pts', { n: s.points })}`),
          h('h2', {}, s.phase === 'playing' ? `▶ ${t('Playing…')}` : `⏳ ${t('Buzz window open')}`),
          s.lastWrong ? h('p', { class: 'muted' }, t('{name} was wrong ✗', { name: s.lastWrong.name })) : null,
          h('div', { class: 'controls' }, stage(s).kind !== 'visual' ? btn(`🔁 ${t('Replay')}`, 'replay') : null, btn(`⏭ ${t('Next round')}`, 'skip')),
        ];
        break;
      case 'buzzing':
        body = [h('h2', {}, `🔔 ${t('BUZZ!')}`)];
        break;
      case 'guess':
      case 'bonus': {
        const b = s.phase === 'bonus' ? s.bonus : null;
        const name = playerName(s, s.guesser);
        body = [
          h('div', { class: 'eyebrow' }, b ? `⭐ ${t('Bonus {i}/{n}', { i: b.index, n: b.total })} · ${bonusWorth(b)}` : `${roundOf(s)} · ${t('{n} pts', { n: s.points })}`),
          h('h2', {}, `🔔 ${b ? `${name}: ${bonusQuestion(b)}` : t('{name} names the title', { name })}`),
          s.lastGuess && s.lastGuess.phase === s.phase ? h('p', { class: 'typed' }, t('Typed: “{text}”', { text: s.lastGuess.text })) : h('p', { class: 'muted' }, t('Listen to their answer…')),
          b ? h('p', { class: 'answer', style: 'text-align:left' }, bonusAnswer(s.answer, b)) : null,
          h('div', { class: 'verdict' }, b ? bonusVerdict(b, send) : [
            h('button', { class: 'ok', onclick: () => send('judge', { correct: true }) }, `✓ ${t('Correct')}`),
            h('button', { class: 'bad', onclick: () => send('judge', { correct: false }) }, `✗ ${t('Wrong')}`)]),
          b ? h('div', { class: 'controls' }, btn(`⏭ ${t('Skip this question')}`, 'skip')) : null,
        ];
        break;
      }
      case 'reveal': {
        const w = s.result.winner;
        body = [
          h('h2', {}, w ? `🎉 ${w.name}${w.teamName && w.name !== w.teamName ? ` (${w.teamName})` : ''} +${w.points + w.bonusPoints}` : t('Nobody got it')),
          h('p', { class: 'muted' }, `${s.result.title} · ${s.result.year}`),
          h('button', { class: 'primary', style: big, onclick: () => send('next') }, s.round >= s.rounds ? `🏁 ${t('Final results')}` : `▶ ${t('Next title')}`),
        ];
        break;
      }
      case 'gameover':
        body = [
          h('h2', {}, `🏁 ${t('Game over')}`),
          h('p', { class: 'muted' }, t('Fix any scores below before announcing the winner. The big screen updates live.')),
          h('button', { class: 'primary', onclick: () => send('start') }, `🔁 ${t('Play again')}`),
        ];
        break;
      default:
        body = [];
    }
    el.now.replaceChildren(...body.filter(Boolean));
  }

  // ---------- answer sheet ----------

  function renderSheet(s) {
    const a = s.answer;
    const box = el.sheet;
    if (!a || !inRound(s)) return box.classList.add('hidden');
    box.classList.remove('hidden');
    const q = encodeURIComponent(`${a.title} ${a.year || ''}`);
    const row = (label, value) => (value ? h('div', { class: 'kv' }, h('span', { class: 'muted' }, label), h('span', {}, value)) : null);
    box.replaceChildren(...[
      h('div', { class: 'eyebrow' }, t('Answer sheet · only you see this')),
      h('div', { class: 'answer', style: 'text-align:left' }, a.title, h('small', {}, `${kindLabel(a.kind)} · ${a.year || '—'}`)),
      row(t('Original title'), a.originalTitle),
      row(t('Also accept'), a.aliases.join(', ')),
      row(a.kind === 'series' ? t('Created by') : t('Director'), a.director.join(', ')),
      row(t('Main actors'), a.cast.join(', ')),
      row(t('Characters'), a.characters.join(', ')),
      row(t('Notes'), a.notes),
      row(t('Tags'), a.tags.join(', ')),
      h('div', { class: 'judge-pics' },
        s.tiers.some((x) => x.key === 'text') ? textClue(a.text, 'small') : null,
        s.tiers.some((x) => x.key === 'title') ? pictureClue(a.picture, 'small') : null),
      h('div', { class: 'controls' },
        h('a', { href: `https://www.google.com/search?q=${q}`, target: '_blank', rel: 'noopener' }, h('button', {}, '🔎 Google')),
        h('a', { href: `https://www.youtube.com/results?search_query=${q}`, target: '_blank', rel: 'noopener' }, h('button', {}, '▶ YouTube'))),
    ].filter(Boolean));
  }

  // ---------- give the title to someone ----------

  function renderAward(s) {
    const box = el.award;
    if (!inRound(s) || s.phase === 'intro') return box.classList.add('hidden');
    box.classList.remove('hidden');
    const pts = stage(s).points;
    const targets = s.teams
      ? s.teams.map((x) => ({ id: x.id, label: x.name, color: x.color }))
      : s.players.filter((p) => !p.bot).map((p) => ({ id: p.id, label: p.name, color: p.color }));
    targets.sort((x, y) => x.label.localeCompare(y.label)); // fixed order, not by score, so buttons don't jump
    const give = (target) => {
      const question = target ? t('Give this title to {name} for {n} points?', { name: target.label, n: pts }) : t('End this title with nobody scoring?');
      if (confirm(question)) send('award', { target: target ? target.id : null });
    };
    box.replaceChildren(
      h('div', { class: 'eyebrow' }, t('Give this title to · {n} pts', { n: pts })),
      h('div', { class: 'awardrow' },
        targets.map((x) => h('button', { style: `border-color:${x.color}`, onclick: () => give(x) }, x.label)),
        h('button', { onclick: () => give(null) }, `🚫 ${t('Nobody')}`)));
  }

  // ---------- scores with corrections ----------

  function renderScores(s) {
    const rows = s.teams
      ? s.teams.map((x) => ({ id: x.id, name: x.name, color: x.color, score: x.score, sub: s.players.filter((p) => p.team === x.id).map((p) => p.name).join(', ') }))
      : s.players.filter((p) => !p.bot).map((p) => ({ id: p.id, name: p.name, color: p.color, score: p.score, sub: p.connected ? '' : t('away') }));
    const editable = s.phase !== 'lobby';
    el.scores.replaceChildren(
      h('div', { class: 'eyebrow' }, t('Scores')),
      ...rows.map((r) => h('div', { class: 'scorerow' },
        h('span', {}, h('span', { class: 'dot', style: `background:${r.color}` }), ' ', h('b', {}, r.name), r.sub ? h('small', { class: 'muted' }, ` ${r.sub}`) : null),
        editable ? h('button', { onclick: () => send('adjust', { target: r.id, delta: -10 }) }, '−10') : null,
        h('b', { class: 'pts' }, r.score),
        editable ? h('button', { onclick: () => send('adjust', { target: r.id, delta: 10 }) }, '+10') : null)));
  }

  function renderFooter(s) {
    const btns = [];
    if (inRound(s) || s.phase === 'reveal') btns.push(h('button', { onclick: () => confirm(t('End the game now and show the results?')) && send('end') }, `⏹ ${t('End game')}`));
    el.footer.replaceChildren(...btns);
  }

  return (s) => {
    renderNow(s);
    renderSheet(s);
    renderAward(s);
    renderScores(s);
    renderFooter(s);
  };
}

// The right answer to a bonus question, for the judge only.
function bonusAnswer(a, b) {
  if (!a) return '';
  return { director: a.director, creator: a.director, actors: a.cast, characters: a.characters, year: [a.year] }[b.ask].join(', ');
}
