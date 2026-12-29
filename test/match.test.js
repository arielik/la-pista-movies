'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { normalize, levenshtein, isCorrectGuess, namesIn, yearIn } = require('../server/match');

const gladiator = { title: 'Gladiador', originalTitle: 'Gladiator', cast: ['Russell Crowe', 'Máximo'], aliases: [] };
const tales = { title: 'Relatos salvajes', originalTitle: 'Relatos salvajes', cast: ['Ricardo Darín', 'Bombita'], aliases: ['Wild Tales'] };
const lost = { title: 'Lost', originalTitle: 'Lost', cast: ['Matthew Fox'], aliases: ['Perdidos'] };

test('normalize strips accents, brackets and articles', () => {
  assert.strictEqual(normalize('La sociedad de la nieve (2023)'), 'sociedad de la nieve');
  assert.strictEqual(normalize('The Last of Us [HD]'), 'last of us');
  assert.strictEqual(normalize('  ¡Mi pobre angelito!  '), 'mi pobre angelito');
  assert.strictEqual(normalize('El niño Ñoño'), 'nino nono');
});

test('levenshtein', () => {
  assert.strictEqual(levenshtein('kitten', 'sitting'), 3);
  assert.strictEqual(levenshtein('', 'abc'), 3);
  assert.strictEqual(levenshtein('same', 'same'), 0);
});

test('accepts small typos, the original title and aliases', () => {
  assert.ok(isCorrectGuess('gladiador', gladiator));
  assert.ok(isCorrectGuess('GLADIATOR!!', gladiator));
  assert.ok(isCorrectGuess('relatos salbajes', tales));
  assert.ok(isCorrectGuess('wild tales', tales));
});

test('accepts the title embedded in a longer guess', () => {
  assert.ok(isCorrectGuess('creo que es relatos salvajes con darin', tales));
  assert.ok(isCorrectGuess('es lost', lost));
});

test('rejects wrong or empty guesses', () => {
  assert.ok(!isCorrectGuess('', tales));
  assert.ok(!isCorrectGuess('nueve reinas', tales));
  assert.ok(!isCorrectGuess('relatos', tales));
  assert.ok(!isCorrectGuess('el señor de los anillos', lost), '"los" is not a typo of Lost');
});

test('a guess closer to another title of the library is wrong', () => {
  const [argo, fargo] = ['Argo', 'Fargo'].map((title) => ({ id: title, title, originalTitle: title }));
  assert.ok(isCorrectGuess('argo', argo, [argo, fargo]));
  assert.ok(isCorrectGuess('argos', argo, [argo, fargo]));
  assert.ok(!isCorrectGuess('fargo', argo, [argo, fargo]));
});

test('names: the surname alone counts, several in one answer, and small typos', () => {
  const names = ['Ricardo Darín', 'Robert Downey Jr.', 'Ang Lee', 'Tomás Fonzi', 'Dolores Fonzi'];
  assert.deepStrictEqual(namesIn('ricardo darin', names), ['Ricardo Darín']);
  assert.deepStrictEqual(namesIn('es darín y downey', names), ['Ricardo Darín', 'Robert Downey Jr.']);
  assert.deepStrictEqual(namesIn('lee', names), ['Ang Lee']);
  assert.deepStrictEqual(namesIn('russel crow', ['Russell Crowe']), ['Russell Crowe']);
  assert.deepStrictEqual(namesIn('fonzi', names), ['Tomás Fonzi'], 'a shared surname counts once');
  assert.deepStrictEqual(namesIn('ricardo', names), [], 'a first name is not enough');
  assert.deepStrictEqual(namesIn('', names), []);
});

test('years: four digits, or two as people say them', () => {
  assert.strictEqual(yearIn('creo que 1994'), 1994);
  assert.strictEqual(yearIn('en el 94'), 1994);
  assert.strictEqual(yearIn('05'), 2005);
  assert.strictEqual(yearIn('ni idea'), null);
});
