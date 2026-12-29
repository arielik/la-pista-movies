import { $, h } from './net.js';
import { initI18n, t } from './i18n.js';

const key = new URLSearchParams(location.search).get('key') || '';
const api = (p, opts) => fetch(`${p}${p.includes('?') ? '&' : '?'}key=${encodeURIComponent(key)}`, opts).then(async (r) => {
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
});
const mediaUrl = (f) => `/api/media/${encodeURIComponent(f)}?key=${encodeURIComponent(key)}`;

// Seconds each clip plays at normal difficulty, for the preview buttons.
const PREVIEW = { music: 6, scene: 5, famous: 8 };

const form = $('#form');
const fileEl = $('#fileEl');
let titles = [];
let files = [];
let clips = {};
let pic = { emoji: '', images: [] };
let loaded = null; // the source in the preview player: 'youtube:ID' or 'file:NAME'
let stopAt = null;
let yt = null;
let ytReady = null;

await initI18n();

const CLIPS = [
  { name: 'music', label: `🎵 ${t('Soundtrack')}`, help: t('The theme or best known song. Its picture is never shown.') },
  { name: 'scene', label: `🎬 ${t('Scene without sound')}`, help: t('Avoid logos, captions and on-screen titles.') },
  { name: 'famous', label: `⭐ ${t('Famous scene with sound')}`, help: t('The moment everyone remembers.') },
];

// ---------- preview player ----------

function loadYT() {
  ytReady ||= new Promise((resolve) => {
    window.onYouTubeIframeAPIReady = () => {
      yt = new YT.Player('ytEditor', { width: '100%', height: '100%', playerVars: { playsinline: 1, rel: 0 }, events: { onReady: resolve } });
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    document.head.append(s);
  });
  return ytReady;
}

const onYT = () => Boolean(loaded && loaded.startsWith('youtube:'));

function position() {
  if (onYT()) return yt && yt.getCurrentTime ? yt.getCurrentTime() : 0;
  return fileEl.currentTime || 0;
}

function pause() {
  if (yt && yt.pauseVideo) yt.pauseVideo();
  fileEl.pause();
}

function sourceOf(c) {
  if (c.type === 'youtube') { const id = videoIdFrom(c.videoId); return id && `youtube:${id}`; }
  return c.path && `file:${c.path}`;
}

/** Plays `c` from its start second, for `seconds` or until paused. */
async function preview(c, seconds = null) {
  const src = sourceOf(c);
  if (!src) return toast(t('Pick a source first'));
  pause();
  const start = Number(c.at) || 0;
  const isNew = src !== loaded;
  loaded = src;
  $('#ytBox').classList.toggle('hidden', !onYT());
  fileEl.classList.toggle('hidden', onYT());
  stopAt = null;
  if (onYT()) {
    await loadYT();
    if (isNew) yt.loadVideoById({ videoId: src.slice(8), startSeconds: start });
    else { yt.seekTo(start, true); yt.playVideo(); }
  } else {
    if (isNew) fileEl.src = mediaUrl(c.path);
    fileEl.currentTime = start;
    fileEl.play().catch((e) => toast(e.message));
  }
  stopAt = seconds ? start + seconds : null;
}

setInterval(() => {
  const now = position();
  $('#pos').textContent = `${now.toFixed(1)}s`;
  if (stopAt != null && now >= stopAt && now < stopAt + 2) { stopAt = null; pause(); }
}, 50);

function videoIdFrom(s) {
  s = String(s || '').trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  const m = s.match(/(?:v=|youtu\.be\/|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/);
  return m ? m[1] : null;
}

// ---------- the three clips ----------

function renderClips() {
  const small = { type: 'button', style: 'flex:0;white-space:nowrap' };
  $('#clips').replaceChildren(...CLIPS.map(({ name, label, help }) => {
    const c = clips[name];
    const at = h('input', { type: 'number', step: '0.1', min: 0, value: c.at, title: t('Starts at (s)'), 'data-clip': name, 'data-field': 'at', oninput: (e) => { c.at = e.target.value; } });
    const source = c.type === 'youtube'
      ? h('input', { value: c.videoId, placeholder: 'https://www.youtube.com/watch?v=…', 'data-clip': name, 'data-field': 'videoId', oninput: (e) => { c.videoId = e.target.value; }, onchange: () => checkVideo(c) })
      : h('select', { onchange: (e) => { c.path = e.target.value; } },
        h('option', { value: '' }, files.length ? t('Pick a file') : t('No files yet: upload one')),
        ...files.map((f) => h('option', { value: f, selected: f === c.path }, f)));
    return h('div', { class: 'mark' },
      h('label', {}, label), h('small', { class: 'muted' }, help),
      h('div', { class: 'row' },
        h('select', { style: 'flex:0 0 110px', onchange: (e) => { c.type = e.target.value; renderClips(); } },
          h('option', { value: 'youtube', selected: c.type === 'youtube' }, 'YouTube'),
          h('option', { value: 'file', selected: c.type === 'file' }, t('File'))),
        source),
      h('div', { class: 'row' }, at,
        h('button', { ...small, onclick: () => { c.at = position().toFixed(1); at.value = c.at; } }, `◀ ${t('now')}`),
        h('button', { ...small, onclick: () => preview(c, PREVIEW[name]) }, `▶ ${PREVIEW[name]} s`),
        h('button', { ...small, onclick: () => preview(c) }, `▶ ${t('all')}`),
        name === 'music' ? null : h('select', { style: 'flex:0 0 100px', title: t('Zoom in to crop logos and captions'), onchange: (e) => { c.zoom = Number(e.target.value); } },
          ...[...new Set([1, 1.15, 1.35, 1.6, c.zoom])].sort((a, b) => a - b).map((z) => h('option', { value: z, selected: z === c.zoom }, `🔍 ${z}×`)))));
  }));
}

async function checkVideo(c) {
  const id = videoIdFrom(c.videoId);
  if (!id) return;
  try {
    const m = await api(`/api/youtube?url=${encodeURIComponent(id)}`);
    toast(t('Found “{title}” by {channel}', { title: m.title, channel: m.channel }));
  } catch (e) { toast(e.message); }
}

// ---------- picture clue ----------

async function upload(f) {
  toast(t('Uploading {name}…', { name: f.name }));
  return (await api(`/api/upload?name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f })).path;
}

function renderPics() {
  const file = h('input', { type: 'file', accept: 'image/*', class: 'hidden', onchange: async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try { pic.images.push(await upload(f)); renderPics(); } catch (err) { toast(err.message); }
  } });
  $('#pics').replaceChildren(h('div', { class: 'picedit' },
    h('label', {}, t('Title in pictures')),
    h('small', { class: 'muted' }, t('Emoji and/or photos, e.g. 🚢🧊 for Titanic. Empty = scrambled title.')),
    h('input', { value: pic.emoji, placeholder: '🚢🧊', style: 'font-size:24px', oninput: (e) => { pic.emoji = e.target.value; } }),
    h('div', { class: 'thumbs' },
      pic.images.map((f, i) => h('span', { class: 'thumb' }, h('img', { src: mediaUrl(f), alt: f }),
        h('button', { type: 'button', title: t('Remove'), onclick: () => { pic.images.splice(i, 1); renderPics(); } }, '×'))),
      h('label', { class: 'chip', style: 'cursor:pointer;margin:0' }, `⬆ ${t('Add photo')}`, file))));
}

// ---------- list / form ----------

function renderList() {
  const q = $('#filter').value.trim().toLowerCase();
  const rows = titles.filter((x) => !q || [x.title, x.originalTitle, x.country, ...x.tags, ...x.director, ...x.cast, ...x.characters].join(' ').toLowerCase().includes(q));
  const picCell = (p) => (p ? `${p.emoji || ''}${p.images && p.images.length ? ` 🖼×${p.images.length}` : ''}` : '—');
  $('#list').replaceChildren(...rows.map((x) => h('tr', {},
    h('td', {}, `${x.kind === 'series' ? '📺' : '🎬'} ${x.title}`), h('td', {}, x.year || '—'),
    h('td', {}, CLIPS.map((c) => (x.clips[c.name] ? c.label.split(' ')[0] : '·')).join(' ')),
    h('td', {}, picCell(x.clues.titlePic)),
    h('td', {}, h('button', { onclick: () => edit(x) }, t('Edit'))))));
  if (!titles.length) $('#list').append(h('tr', {}, h('td', { colspan: 5, class: 'muted' }, t('No titles yet. Add the first one.'))));
}

async function refresh() {
  titles = await api('/api/tracks');
  renderList();
}

async function edit(x = null) {
  form.classList.remove('hidden');
  form.reset();
  pause();
  files = await api('/api/media');
  $('#formTitle').textContent = x ? t('Editing “{title}”', { title: x.title }) : t('New title');
  $('#del').classList.toggle('hidden', !x);
  const c = (x && x.clues) || {};
  for (const k of ['id', 'title', 'originalTitle', 'year', 'country', 'notes']) form[k].value = (x && x[k]) || '';
  for (const k of ['aliases', 'director', 'cast', 'characters', 'tags']) form[k].value = x ? x[k].join(', ') : '';
  form.kind.value = x ? x.kind : 'movie';
  form.textEs.value = (c.text && c.text.es) || '';
  form.textEn.value = (c.text && c.text.en) || '';
  pic = { emoji: (c.titlePic && c.titlePic.emoji) || '', images: [...((c.titlePic && c.titlePic.images) || [])] };
  clips = Object.fromEntries(CLIPS.map(({ name }) => [name, { type: 'youtube', videoId: '', path: '', at: 0, zoom: 1, ...((x && x.clips[name]) || {}) }]));
  renderClips();
  renderPics();
  form.scrollIntoView({ behavior: 'smooth' });
}

$('#filter').addEventListener('input', renderList);
$('#newBtn').addEventListener('click', () => edit(null));
$('#cancel').addEventListener('click', () => { pause(); form.classList.add('hidden'); });

$('#del').addEventListener('click', async () => {
  if (!confirm(t('Delete this title?'))) return;
  try {
    await api(`/api/tracks/${form.id.value}`, { method: 'DELETE' });
    form.classList.add('hidden');
    await refresh();
  } catch (e) { toast(e.message); }
});

$('#upload').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    await upload(f);
    files = await api('/api/media');
    renderClips();
    toast(t('Uploaded ✓'));
  } catch (err) { toast(err.message); }
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = {};
  for (const { name } of CLIPS) {
    const c = clips[name];
    if (c.type === 'youtube' && c.videoId.trim() && !videoIdFrom(c.videoId)) return toast(t('That is not a YouTube link: {link}', { link: c.videoId }));
    if (sourceOf(c)) out[name] = c.type === 'youtube' ? { ...c, videoId: videoIdFrom(c.videoId) } : c;
  }
  if (!Object.keys(out).length) return toast(t('Pick a source first'));
  const v = (k) => form[k].value;
  try {
    await api('/api/tracks', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: v('id') || undefined, kind: v('kind'), title: v('title'), originalTitle: v('originalTitle'), year: v('year'), country: v('country'),
        director: v('director'), cast: v('cast'), characters: v('characters'), aliases: v('aliases'), tags: v('tags'), notes: v('notes'),
        clips: out, clues: { text: { es: v('textEs'), en: v('textEn') }, titlePic: pic },
      }),
    });
    pause();
    toast(t('Saved ✓'));
    form.classList.add('hidden');
    await refresh();
  } catch (err) { toast(err.message); }
});

function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add('hidden'), 3500);
}

refresh().catch((e) => toast(`${e.message}. ${t('Open the editor from the link printed by the server.')}`));
