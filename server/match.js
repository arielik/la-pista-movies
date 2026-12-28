'use strict';
// Server-side guess validation. Guesses are normalized (accents, punctuation,
// bracketed suffixes, leading articles) and then compared
// with a Levenshtein distance budget proportional to the answer length, so
// "gladiator" for "gladiador" or "relatos salvages" still count.

const ARTICLES = /^(the|a|an|el|la|los|las|un|una|le|les|il|lo|der|die|das)\s+/;

function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // strip accents
    .replace(/\s*[([{].*?[)\]}]\s*/g, ' ')              // "(2004)", "[HD]"
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(ARTICLES, '');
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[b.length];
}

// Allowed typos: ~1 per 5 characters, at least 1 for answers longer than 3.
function tolerance(len) {
  if (len <= 3) return 0;
  return Math.max(1, Math.floor(len / 5));
}

function matchesOne(guess, answer) {
  if (!guess || !answer) return false;
  if (levenshtein(guess, answer) <= tolerance(answer.length)) return true;
  // "creo que es titanic" / "titanic con di caprio": accept if any window of
  // the guess with the same word count as the answer is close enough.
  // Short answers must match exactly here, or the "los" in any longer Spanish
  // title would count as "Lost".
  const budget = answer.length <= 5 ? 0 : tolerance(answer.length);
  const gw = guess.split(' ');
  const n = answer.split(' ').length;
  if (gw.length > n) {
    for (let i = 0; i + n <= gw.length; i++) {
      const win = gw.slice(i, i + n).join(' ');
      if (levenshtein(win, answer) <= budget) return true;
    }
  }
  return false;
}

/** True when `guess` names the track's title (or one of its aliases). */
function isCorrectGuess(guess, track) {
  const g = normalize(guess);
  if (!g) return false;
  const answers = [track.title, track.originalTitle, ...(track.aliases || [])].map(normalize).filter(Boolean);
  return answers.some((a) => matchesOne(g, a));
}

/**
 * True when `guess` names anyone in the cast list, actor or character. People
 * usually say just the surname ("DiCaprio", "Darín"), so trailing parts of a
 * name count too.
 */
function isCastGuess(guess, track) {
  const g = normalize(guess);
  if (!g) return false;
  return (track.cast || []).map(normalize).filter(Boolean).some((name) => {
    const words = name.split(' ');
    const spans = words.map((_, i) => words.slice(i).join(' ')).filter((x) => x.length >= 4);
    return [name, ...spans].some((x) => matchesOne(g, x));
  });
}

module.exports = { normalize, levenshtein, isCorrectGuess, isCastGuess };
