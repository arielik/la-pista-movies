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

const answers = new WeakMap(); // normalizing the whole library on every guess adds up
function answersFor(track) {
  if (!answers.has(track)) answers.set(track, [track.title, track.originalTitle, ...(track.aliases || [])].map(normalize).filter(Boolean));
  return answers.get(track);
}

/**
 * True when `guess` names the track's title (or one of its aliases). With the
 * whole library at hand, a guess that is closer to some other title is wrong:
 * "Fargo" is not a typo of "Argo", and "V de venganza" is not "Venganza".
 */
function isCorrectGuess(guess, track, library = []) {
  const g = normalize(guess);
  if (!g) return false;
  const mine = answersFor(track);
  if (!mine.some((a) => matchesOne(g, a))) return false;
  const distance = Math.min(...mine.map((a) => levenshtein(g, a)));
  return !distance || !library.some((t) => t.id !== track.id && answersFor(t).some((a) => levenshtein(g, a) < distance && matchesOne(g, a)));
}

/**
 * The names on `names` that a guess mentions. People usually say just the
 * surname ("DiCaprio", "Darín"), so trailing parts of a name count too, and one
 * guess may hold several names ("DiCaprio y Winslet"). A surname two people
 * share counts for one of them.
 */
function namesIn(guess, names) {
  const g = normalize(guess);
  if (!g) return [];
  const used = new Set();
  return (names || []).filter((raw) => {
    const name = normalize(raw).replace(/ (jr|sr)$/, '');
    if (!name) return false;
    const words = name.split(' ');
    const spans = [name, ...words.map((_, i) => words.slice(i).join(' ')).filter((x) => x.length >= 3)];
    const hit = spans.find((x) => matchesOne(g, x));
    if (!hit || used.has(hit)) return false;
    used.add(hit);
    return true;
  });
}

/** The year in a guess ("1994", "en el 94"), or null. */
function yearIn(guess) {
  const m = String(guess || '').match(/\b(?:19|20)\d\d\b/) || String(guess || '').match(/\b\d\d\b/);
  if (!m) return null;
  const n = Number(m[0]);
  return n > 99 ? n : n >= 50 ? 1900 + n : 2000 + n;
}

module.exports = { normalize, levenshtein, isCorrectGuess, namesIn, yearIn };
