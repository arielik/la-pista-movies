'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { normalize, levenshtein, isCorrectGuess, isCastGuess } = require('../server/match');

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

test('cast: actors and characters, surname alone counts', () => {
  assert.ok(isCastGuess('ricardo darin', tales));
  assert.ok(isCastGuess('darín', tales));
  assert.ok(isCastGuess('bombita', tales));
  assert.ok(isCastGuess('russel crow', gladiator));
  assert.ok(!isCastGuess('guillermo francella', tales));
  assert.ok(!isCastGuess('van', { cast: ['Rip van Winkle'] }), 'tiny fragments do not');
});
