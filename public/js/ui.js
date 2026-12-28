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

export const sec = (ms) => (ms == null ? '—' : `${(ms / 1000).toFixed(2)}s`);

const AWARDS = {
  fastest: ['Fastest finger', (v) => sec(v)],
  ear: ['Golden ear', (v) => t('avg clue {v}', { v })],
  sharp: ['Sharpshooter', (v) => t('{v}% accuracy', { v })],
  streak: ['Hot streak', (v) => t('{v} in a row', { v })],
  tease: ['Mind reader', (v) => t('{v} from the soundtrack', { v })],
  cast: ['Credits reader', (v) => t('{v} cast bonuses', { v })],
  trigger: ['Trigger happy', (v) => t('{v} wrong buzzes', { v })],
};

/** Award title and value text in the current language. */
export function awardText(a) {
  const [title, fmt] = AWARDS[a.key] || [a.title, () => a.label];
  return { title: t(title), label: fmt(a.value) };
}
