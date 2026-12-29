import { h } from './net.js';
import { t } from './i18n.js';

// Shared bits of game UI used by the big screen, phones and the judge.

const STAGE_LABELS = {
  music: 'The soundtrack',
  text: 'The written clue',
  title: 'The title in pictures',
  scene: 'The scene, no sound',
  famous: 'The famous scene',
};

export const stageLabel = (key) => t(STAGE_LABELS[key] || key);

export const kindLabel = (kind) => (kind === 'series' ? `📺 ${t('Series')}` : `🎬 ${t('Movie')}`);

/** Written clue, or the cast's initials when the title has none. */
export function textClue(clue, size = 'big') {
  if (!clue) return null;
  return h('div', { class: `pic pic-${size} pic-text` },
    h('div', { class: 'pic-label' }, clue.text ? t('What is it about?') : t('Starring')),
    h('p', {}, clue.text || clue.initials || '—'));
}

/** The title as emoji and/or photos, or its scrambled letters when it has neither. */
export function pictureClue(pic, size = 'big') {
  if (!pic) return null;
  return h('div', { class: `pic pic-${size}` },
    h('div', { class: 'pic-label' }, pic.scramble ? t('Scrambled title') : t('The title in pictures')),
    pic.emoji ? h('div', { class: 'pic-emoji' }, pic.emoji) : null,
    pic.images.length ? h('div', { class: 'pic-images' }, pic.images.map((src) => h('img', { src, alt: '' }))) : null,
    pic.scramble ? h('div', { class: 'pic-fallback' }, h('b', {}, pic.scramble)) : null);
}

// The bonus questions after a correct title, by what they ask.
const BONUS = {
  director: ['Who directed it?', 'Director…'],
  creator: ['Who created it?', 'Creator…'],
  actors: ['Who are the main actors?', 'Actor or actress…'],
  characters: ['Who are the main characters?', 'Character…'],
  year: ['What year is it from?', 'Year…'],
};
export const bonusQuestion = (b) => t(BONUS[b.ask][0]);
export const bonusPlaceholder = (b) => t(BONUS[b.ask][1]);

/** What a bonus question is worth: "+10 pts", or "+5 pts each, up to 2". */
export const bonusWorth = (b) => (b.need > 1 ? t('+{n} pts each, up to {max}', { n: b.points, max: b.need }) : t('+{n} pts', { n: b.points }));

/** Verdict buttons for a bonus question: right or wrong, or how many names they got. */
export function bonusVerdict(b, send) {
  const say = (count) => send('judge', { correct: count > 0, count });
  if (b.need === 1) {
    return [h('button', { class: 'ok', onclick: () => say(1) }, `✓ ${t('Correct')}`), h('button', { class: 'bad', onclick: () => say(0) }, `✗ ${t('Wrong')}`)];
  }
  return [...Array.from({ length: b.need }, (_, i) => b.need - i).map((n) => h('button', { class: 'ok', onclick: () => say(n) }, `✓ ${t('{n} right', { n })}`)),
    h('button', { class: 'bad', onclick: () => say(0) }, `✗ ${t('None')}`)];
}

/** Points won: "+80", or "+80 · ⭐ +20 bonus". */
export const wonPoints = (w) => `+${w.points}${w.bonusPoints ? ` · ⭐ ${t('+{n} bonus', { n: w.bonusPoints })}` : ''}`;

/** Who made it, who is in it and when: the line under the title at the reveal. */
export const creditsLine = (r) => [r.director && `🎬 ${r.director}`, r.cast, r.year].filter(Boolean).join(' · ');

export const sec = (ms) => (ms == null ? '—' : `${(ms / 1000).toFixed(2)}s`);

const AWARDS = {
  fastest: ['Fastest finger', (v) => sec(v)],
  ear: ['Golden ear', (v) => t('avg clue {v}', { v })],
  sharp: ['Sharpshooter', (v) => t('{v}% accuracy', { v })],
  streak: ['Hot streak', (v) => t('{v} in a row', { v })],
  tease: ['Mind reader', (v) => t('{v} from the soundtrack', { v })],
  bonus: ['Credits reader', (v) => t('{v} bonus answers', { v })],
  trigger: ['Trigger happy', (v) => t('{v} wrong buzzes', { v })],
};

/** Award title and value text in the current language. */
export function awardText(a) {
  const [title, fmt] = AWARDS[a.key] || [a.title, () => a.label];
  return { title: t(title), label: fmt(a.value) };
}
