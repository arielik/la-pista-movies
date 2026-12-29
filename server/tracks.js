'use strict';
// Library of movies and series, persisted as JSON. One entry:
// {
//   id, kind: 'movie' | 'series', title, originalTitle, year, country: 'AR',
//   director: ['James Cameron'],           // for a series, whoever created it
//   cast: ['Leonardo DiCaprio'],           // main actors; empty for cartoons
//   characters: ['Jack', 'Rose'],
//   aliases: [], tags: [],                 // the tag 'oscar' marks Oscar winners
//   clips: {                               // where each clip comes from and the second it starts at
//     music:  { type: 'youtube', videoId, at },
//     scene:  { type: 'youtube', videoId, at, zoom },   // zoom > 1 crops the edges (channel logos, on-screen titles)
//     famous: { type: 'file', path: 'my-clip.mp4', at },
//   },
//   clues: {
//     text: { es, en },                    // written clue
//     titlePic: { emoji: '🚢🧊', images: ['ship.jpg'] },
//   },
//   notes?                                 // shown to the judge
// }
//
// A YouTube clip that was saved with `npm run download` is played from
// media/clips/ instead. The file name carries the video and the start second,
// so changing either in the editor goes back to streaming until it is
// downloaded again.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { clipNameFor } = require('./clues');

const ROOT = path.join(__dirname, '..');
const MEDIA_DIR = path.join(ROOT, 'media');
const CLIPS_DIR = path.join(MEDIA_DIR, 'clips');
const DATA_FILE = process.env.PISTA_TITLES || path.join(ROOT, 'data', 'titles.json');
const CLIP_NAMES = ['music', 'scene', 'famous'];

let cache = null;

function load() {
  if (cache) return cache;
  try {
    cache = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')).map(sanitize).filter(Boolean);
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn(`Could not read ${DATA_FILE}: ${e.message}`);
    cache = [];
  }
  return cache;
}

function save(list) {
  cache = list.map(sanitize).filter(Boolean);
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2) + '\n');
  fs.renameSync(tmp, DATA_FILE);
  return cache;
}

function upsert(track) {
  const list = load().slice();
  const t = sanitize({ ...track, id: track.id || newId() });
  if (!t) throw new Error('A title needs a name and at least one video or soundtrack clip');
  const i = list.findIndex((x) => x.id === t.id);
  if (i >= 0) list[i] = t;
  else list.push(t);
  save(list);
  return t;
}

function remove(id) {
  save(load().filter((t) => t.id !== id));
}

function newId() {
  return crypto.randomBytes(5).toString('hex');
}

function sanitizeClip(c) {
  if (!c) return null;
  const at = Math.max(0, Math.round((Number(c.at) || 0) * 10) / 10);
  const zoom = Math.min(2, Math.max(1, Number(c.zoom) || 1));
  const extra = { at, ...(zoom > 1 ? { zoom } : {}) };
  if (c.type === 'youtube') {
    const videoId = String(c.videoId || '').replace(/[^\w-]/g, '').slice(0, 20);
    return videoId ? { type: 'youtube', videoId, ...extra } : null;
  }
  const file = path.basename(String(c.path || ''));
  return file ? { type: 'file', path: file, ...extra } : null;
}

function sanitize(t) {
  if (!t || !t.title) return null;
  const clips = {};
  for (const k of CLIP_NAMES) {
    const c = sanitizeClip((t.clips || {})[k]);
    if (c) clips[k] = c;
  }
  if (!Object.keys(clips).length) return null;
  const list = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean);
  const c = t.clues || {};
  const clues = {};
  const text = {};
  for (const lang of ['es', 'en']) if (c.text && c.text[lang]) text[lang] = String(c.text[lang]).trim().slice(0, 300);
  if (Object.keys(text).length) clues.text = text;
  const pic = c.titlePic || {};
  const emoji = String(pic.emoji || '').trim().slice(0, 40);
  const images = (Array.isArray(pic.images) ? pic.images : []).map((f) => path.basename(String(f))).filter(Boolean).slice(0, 6);
  if (emoji || images.length) clues.titlePic = { emoji, images };
  const title = String(t.title).trim();
  return {
    id: String(t.id || newId()),
    kind: t.kind === 'series' ? 'series' : 'movie',
    title,
    originalTitle: String(t.originalTitle || title).trim(),
    year: parseInt(t.year, 10) || null,
    country: String(t.country || '').trim().toUpperCase().slice(0, 2),
    director: list(t.director),
    cast: list(t.cast),
    characters: list(t.characters),
    aliases: list(t.aliases),
    tags: list(t.tags).map((x) => x.toLowerCase()),
    clips,
    clues,
    ...(t.notes ? { notes: String(t.notes).slice(0, 1000) } : {}),
  };
}

/** File name (without extension) of a downloaded YouTube clip. */
function clipFileBase(track, name) {
  const c = track.clips[name];
  return `${track.id}-${name}-${c.videoId}-${c.at}`.replace(/[^\w.-]/g, '_');
}

/** Path of the downloaded copy of a YouTube clip, or null. */
function downloadedClip(track, name) {
  const c = track.clips[name];
  if (!c || c.type !== 'youtube') return null;
  const file = path.join(CLIPS_DIR, `${clipFileBase(track, name)}.${name === 'music' ? 'm4a' : 'mp4'}`);
  return fs.existsSync(file) ? file : null;
}

/**
 * The clip a stage plays: { name, type: 'youtube', videoId, at, zoom } or
 * { name, type: 'file', file, at, zoom }. Null when the title has no clips.
 */
function clipFor(track, stageKey) {
  const name = clipNameFor(track, stageKey);
  if (!name) return null;
  const c = track.clips[name];
  const zoom = c.zoom || 1;
  if (c.type === 'file') return { name, type: 'file', file: path.join(MEDIA_DIR, c.path), at: c.at, zoom };
  const file = downloadedClip(track, name);
  if (file) return { name, type: 'file', file, at: 0, zoom };
  return { name, type: 'youtube', videoId: c.videoId, at: c.at, zoom };
}

module.exports = { load, save, upsert, remove, sanitize, clipFor, clipFileBase, downloadedClip, CLIP_NAMES, MEDIA_DIR, CLIPS_DIR, DATA_FILE };
