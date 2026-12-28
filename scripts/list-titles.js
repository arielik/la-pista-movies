'use strict';
// Writes docs/TITLES.md: every title with a link to each clip at its start second.
//   npm run list
const fs = require('fs');
const path = require('path');
const { selectTitles } = require('./select');

const link = (c) => {
  if (!c) return '—';
  if (c.type === 'file') return `\`${c.path}\` @ ${c.at}s`;
  return `[${c.at}s](https://www.youtube.com/watch?v=${c.videoId}&t=${Math.floor(c.at)}s)`;
};
const section = (name, titles) => [
  `## ${name} (${titles.length})`, '',
  '| Title | Year | Soundtrack | Scene (no sound) | Famous scene | Pictures |', '|---|---|---|---|---|---|',
  ...titles.sort((a, b) => a.year - b.year).map((t) => `| ${t.title}${t.originalTitle !== t.title ? ` (*${t.originalTitle}*)` : ''} | ${t.year} | ${link(t.clips.music)} | ${link(t.clips.scene)} | ${link(t.clips.famous)} | ${(t.clues.titlePic || {}).emoji || ''} |`), ''];

const all = selectTitles([]);
const pick = (kind, local) => all.filter((t) => t.kind === kind && (t.country === 'AR') === local);
fs.writeFileSync(path.join(__dirname, '..', 'docs', 'TITLES.md'), [
  '# Titles and clip sources', '',
  `${all.length} titles. Spoilers: this is the answer key. Generated from \`data/titles.json\` with \`npm run list\`; edit titles in the editor, not here. Links open YouTube at the second where the clip starts.`, '',
  ...section('Argentine movies', pick('movie', true)), ...section('Argentine series', pick('series', true)),
  ...section('Movies from the rest of the world', pick('movie', false)), ...section('Series from the rest of the world', pick('series', false)),
].join('\n'));
console.log(`docs/TITLES.md: ${all.length} titles`);
