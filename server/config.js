'use strict';
// Startup configuration: the game language, plus env vars (PISTA_*).
//
// Language, first match wins:
//   npm start -- --lang en        (or: npm run start:en / start:es)
//   PISTA_LANG=en npm start
//   an interactive question when started from a terminal (Enter keeps the last choice)
//   otherwise the last choice, saved in data/config.json (default: Spanish)

const fs = require('fs');
const path = require('path');
const readline = require('readline');

const LANGS = { es: 'Español', en: 'English' };
const FILE = path.join(__dirname, '..', 'data', 'config.json');
const DICT_DIR = path.join(__dirname, '..', 'public', 'i18n');

let lang = 'es';
let dict = {};

function env(name) {
  return process.env[`PISTA_${name}`];
}

function readSaved() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; }
}

function save(patch) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify({ ...readSaved(), ...patch }, null, 2));
  } catch { /* read-only checkout: not worth failing over */ }
}

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (answer) => { rl.close(); resolve(answer.trim().toLowerCase()); }));
}

async function chooseLanguage(argv = process.argv.slice(2)) {
  const i = argv.indexOf('--lang');
  const fromArg = i >= 0 ? argv[i + 1] : (argv.find((a) => a.startsWith('--lang=')) || '').slice(7);
  const last = readSaved().lang || 'es';
  let choice = fromArg || env('LANG');
  if (!choice && process.stdin.isTTY && process.stdout.isTTY) {
    const answer = await ask(`\n  Idioma / Language:  [1] Español   [2] English   (Enter = ${LANGS[last]}) › `);
    choice = { 1: 'es', 2: 'en', es: 'es', en: 'en', español: 'es', espanol: 'es', english: 'en' }[answer] || last;
  }
  setLanguage(LANGS[choice] ? choice : last);
  save({ lang });
  return lang;
}

function setLanguage(l) {
  lang = LANGS[l] ? l : 'es';
  try { dict = lang === 'en' ? {} : JSON.parse(fs.readFileSync(path.join(DICT_DIR, `${lang}.json`), 'utf8')); } catch { dict = {}; }
}

/** Server-side strings use the same dictionary as the pages. */
function t(key, vars = {}) {
  return (dict[key] || key).replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? `{${k}}`));
}

module.exports = { chooseLanguage, setLanguage, t, env, getLang: () => lang, LANGS };
