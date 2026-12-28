'use strict';
// YouTube oEmbed: video title + channel for a URL. Free, no API key, no download.

function youtubeId(input) {
  const s = String(input || '').trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  const m = s.match(/(?:v=|youtu\.be\/|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/);
  return m ? m[1] : null;
}

async function youtubeMeta(url) {
  const id = youtubeId(url);
  if (!id) throw new Error('Not a YouTube URL');
  const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`);
  if (!res.ok) throw new Error(`YouTube oEmbed ${res.status} (private, deleted or embedding disabled)`);
  const j = await res.json();
  return { videoId: id, title: j.title, channel: j.author_name };
}

module.exports = { youtubeId, youtubeMeta };
