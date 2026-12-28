'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const es = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/i18n/es.json'), 'utf8'));
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// Every English key the UI can show: literal t('…') calls, data-i18n attributes,
// page titles, plus the few labels that reach t() through a variable.
function usedKeys() {
  const keys = new Set();
  const js = [...fs.readdirSync(path.join(ROOT, 'public/js')).map((f) => `public/js/${f}`), 'server/index.js'];
  for (const f of js) for (const m of read(f).matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)) keys.add(m[1]);
  for (const f of fs.readdirSync(path.join(ROOT, 'public')).filter((x) => x.endsWith('.html'))) {
    const s = read(`public/${f}`);
    for (const m of s.matchAll(/data-i18n(?:-placeholder)?="([^"]*)"/g)) keys.add(m[1].replace(/&amp;/g, '&'));
    for (const m of s.matchAll(/<title>([^<]*)<\/title>/g)) keys.add(m[1]);
  }
  const ui = read('public/js/ui.js');
  for (const m of ui.slice(ui.indexOf('STAGE_LABELS'), ui.indexOf('};')).matchAll(/: '([^']+)'/g)) keys.add(m[1]);
  for (const m of ui.matchAll(/\w+: \['([^']+)'/g)) keys.add(m[1]);
  const host = read('public/js/host.js');
  const labels = host.slice(host.indexOf('const PLAY_AS_LABELS'));
  for (const m of labels.slice(0, labels.indexOf('};')).matchAll(/'([^']+)'/g)) keys.add(m[1]);
  for (const m of read('public/js/voice.js').matchAll(/reason: '([^']+)'/g)) keys.add(m[1]);
  return keys;
}

test('every UI string has a Spanish translation', () => {
  const missing = [...usedKeys()].filter((k) => !(k in es) && k !== 'La Pista Movies');
  assert.deepStrictEqual(missing, []);
});

test('translations keep the same {placeholders}', () => {
  const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  const broken = Object.entries(es).filter(([en, tr]) => vars(en) !== vars(tr));
  assert.deepStrictEqual(broken, []);
});

test('server picks the language from --lang and falls back to Spanish', () => {
  const config = require('../server/config');
  config.setLanguage('en');
  assert.strictEqual(config.t('Room {code}', { code: 'ABCD' }), 'Room {code}'.replace('{code}', 'ABCD'));
  config.setLanguage('es');
  assert.strictEqual(config.t('Room {code}', { code: 'ABCD' }), 'Sala ABCD');
  config.setLanguage('xx');
  assert.strictEqual(config.getLang(), 'es');
});
