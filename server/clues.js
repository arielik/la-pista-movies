'use strict';
// Clue stages for one title (a movie or a series). The host picks how many
// stages a title has (3–5) and a difficulty. Stages go from hardest to easiest:
//
//   music   a few seconds of the soundtrack, nothing on screen
//   text    a written clue about the plot, without names          (4+ stages)
//   title   the title in pictures: emoji and/or photos            (5 stages)
//   scene   a few seconds of video from the movie, muted
//   famous  the well-known scene, with sound
//
// To change the running order, reorder STAGE_SETS.
// Labels are translated on the client; the server only deals in stage keys.

const STAGES = {
  music: { key: 'music', kind: 'audio' },
  text: { key: 'text', kind: 'visual' },
  title: { key: 'title', kind: 'visual' },
  scene: { key: 'scene', kind: 'video' },
  famous: { key: 'famous', kind: 'video' },
};

const STAGE_SETS = {
  3: ['music', 'scene', 'famous'],
  4: ['music', 'text', 'scene', 'famous'],
  5: ['music', 'text', 'title', 'scene', 'famous'],
};

// Seconds of soundtrack or video per stage.
const DIFFICULTY = {
  hard: { music: 4, scene: 3, famous: 5 },
  normal: { music: 6, scene: 5, famous: 8 },
  easy: { music: 10, scene: 8, famous: 12 },
};

const REVEAL_SECONDS = 15; // of the famous scene, played over the answer screen

// What to download so every difficulty (and the reveal) fits, with a little slack.
const CLIP_SECONDS = { music: 12, scene: 10, famous: REVEAL_SECONDS + 1 };

// A title may lack one of its three clips; the next one in line stands in.
const STAND_INS = {
  music: ['music', 'famous', 'scene'],
  scene: ['scene', 'famous'],
  famous: ['famous', 'scene'],
};

function stagesFor(count) {
  const n = Math.max(3, Math.min(5, Number(count) || 5));
  return STAGE_SETS[n].map((k) => STAGES[k]);
}

/** Name of the clip a stage plays: its own, or the closest one the title has. */
function clipNameFor(track, stageKey) {
  const clips = track.clips || {};
  return STAND_INS[stageKey === 'reveal' ? 'famous' : stageKey].find((k) => clips[k]) || null;
}

/** Seconds a stage lasts at a difficulty. */
function lengthFor(stageKey, difficulty = 'normal') {
  if (stageKey === 'reveal') return REVEAL_SECONDS;
  const s = (DIFFICULTY[difficulty] || DIFFICULTY.normal)[stageKey];
  if (!s) throw new Error(`no clip for stage ${stageKey}`);
  return s;
}

function initials(name) {
  return String(name || '').split(/\s+/).filter(Boolean).map((w) => `${w[0].toUpperCase()}.`).join(' ');
}

// Shuffle letters within each word, keep word lengths/spaces as a fair hint.
function scramble(title, rand = Math.random) {
  return String(title)
    .split(' ')
    .map((word) => {
      const chars = word.split('');
      if (chars.length < 3) return word.toUpperCase();
      for (let tries = 0; tries < 5; tries++) {
        for (let i = chars.length - 1; i > 0; i--) {
          const j = Math.floor(rand() * (i + 1));
          [chars[i], chars[j]] = [chars[j], chars[i]];
        }
        if (chars.join('') !== word) break;
      }
      return chars.join('').toUpperCase();
    })
    .join(' ');
}

/** Written clue in the game's language, or the cast's initials when nobody wrote one. */
function textClue(track, lang = 'es') {
  const text = (track.clues || {}).text || {};
  const written = text[lang] || text.es || text.en;
  if (written) return { stage: 'text', text: written, initials: null };
  return { stage: 'text', text: null, initials: (track.cast || []).slice(0, 2).map(initials).join('  ·  ') };
}

/**
 * The title as emoji and/or photos. A title with neither shows its letters
 * scrambled, so the stage still works.
 * @param {(i: number) => string} imageUrl maps a photo index to its tokenized URL
 */
function pictureClue(track, imageUrl, rand) {
  const c = (track.clues || {}).titlePic || {};
  const images = (c.images || []).map((_, i) => imageUrl(i));
  const emoji = c.emoji || '';
  return { stage: 'title', emoji, images, scramble: !emoji && !images.length ? scramble(track.title, rand) : null };
}

module.exports = { STAGES, STAGE_SETS, DIFFICULTY, CLIP_SECONDS, stagesFor, clipNameFor, lengthFor, textClue, pictureClue, initials, scramble };
