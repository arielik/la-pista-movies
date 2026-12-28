'use strict';
// Shared by the clip scripts: which titles the command line asks for.
const tracks = require('../server/tracks');

/**
 * Arguments are title ids, tags, "movie", "series", "argentina" or "world";
 * a title matching any of them is picked. No arguments = everything.
 */
function selectTitles(args) {
  const wanted = args.map((a) => a.toLowerCase());
  const matches = (t, w) => t.id === w || t.kind === w || t.tags.includes(w)
    || (w === 'argentina' && t.country === 'AR') || (w === 'world' && t.country !== 'AR');
  const all = tracks.load();
  const unknown = wanted.filter((w) => !all.some((t) => matches(t, w)));
  if (unknown.length) throw new Error(`Nothing matches: ${unknown.join(', ')}. Use a title id, a tag (1990s), movie, series, argentina or world.`);
  return wanted.length ? all.filter((t) => wanted.some((w) => matches(t, w))) : all;
}

/** Runs `fn` over `items`, `limit` at a time. */
async function pool(items, limit, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: limit }, async () => {
    while (queue.length) await fn(queue.shift());
  }));
}

module.exports = { selectTitles, pool };
