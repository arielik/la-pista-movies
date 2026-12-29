'use strict';
const test = require('node:test');
const assert = require('node:assert');
const tracks = require('../server/tracks');
const { normalize, isCorrectGuess } = require('../server/match');

const titles = require('../data/titles.json');

test('the library has both kinds, Argentina and the world, and unique ids', () => {
  assert.strictEqual(new Set(titles.map((t) => t.id)).size, titles.length);
  for (const kind of ['movie', 'series']) {
    for (const local of [true, false]) assert.ok(titles.filter((t) => t.kind === kind && (t.country === 'AR') === local).length >= 10, `${kind} ${local}`);
  }
});

test('there are over 400 titles, many of them Oscar winners', () => {
  assert.ok(titles.length > 400);
  assert.ok(titles.filter((t) => t.tags.includes('oscar')).length > 100);
});

test('every title is saved exactly as the editor would save it', () => {
  for (const t of titles) assert.deepStrictEqual(tracks.sanitize(t), t, t.id);
});

test('every title is complete: year, people, clues in both languages and pictures', () => {
  for (const t of titles) {
    assert.ok(t.year >= 1989 && t.year <= 2026, `${t.id} year`);
    assert.ok(t.cast.length + t.characters.length + t.director.length, `${t.id} people`);
    assert.ok(t.clues.text.es && t.clues.text.en, `${t.id} text`);
    assert.ok(t.clues.titlePic.emoji, `${t.id} emoji`);
    assert.ok(t.clips.scene && t.clips.famous, `${t.id} video`);
  }
});

test('written clues do not give away the title or the people in it', () => {
  for (const t of titles) {
    for (const [lang, text] of Object.entries(t.clues.text)) {
      const clue = ` ${normalize(text)} `;
      for (const name of [t.title, t.originalTitle, ...t.aliases, ...t.director, ...t.cast, ...t.characters]) assert.ok(!clue.includes(` ${normalize(name)} `), `${t.id} ${lang}: ${name}`);
    }
  }
});

test('no title is accepted as the answer to another one', () => {
  for (const a of titles) {
    for (const b of titles) if (a !== b) assert.ok(!isCorrectGuess(a.title, b, titles), `${a.title} → ${b.title}`);
  }
});
