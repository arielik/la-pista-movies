'use strict';
// Asks YouTube whether every clip in the library still exists and may be
// embedded. Downloads nothing. A clip blocked only in your country passes this
// check; the game skips it and prints its name when that happens.
//
//   npm run check                 every title
//   npm run check -- argentina    only some (see scripts/select.js)

const { youtubeMeta } = require('../server/enrich');
const { selectTitles, pool } = require('./select');

async function main() {
  const uses = new Map(); // videoId -> ["Titanic (scene)", …]
  for (const t of selectTitles(process.argv.slice(2))) {
    for (const [name, c] of Object.entries(t.clips)) {
      if (c.type !== 'youtube') continue;
      if (!uses.has(c.videoId)) uses.set(c.videoId, []);
      uses.get(c.videoId).push(`${t.title} (${name})`);
    }
  }
  const bad = [];
  await pool([...uses], 6, async ([id, where]) => {
    try { await youtubeMeta(id); } catch (e) { bad.push(`✗ ${where.join(', ')}  https://youtu.be/${id}\n    ${e.message}`); }
  });
  for (const line of bad.sort()) console.log(line);
  console.log(`${uses.size - bad.length} of ${uses.size} videos are available to embed.`);
  if (bad.length) process.exitCode = 1;
}

main().catch((e) => { console.error(e.message); process.exit(1); });
