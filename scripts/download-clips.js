'use strict';
// Downloads only the few seconds each clip needs into media/clips/, so the game
// plays without YouTube (no ads, no buffering, no internet at the party).
// Needs yt-dlp and ffmpeg. For personal use: media/ is git-ignored, keep it so.
//
//   npm run download                          every title
//   npm run download -- titanic nueve-reinas  some titles, by id
//   npm run download -- 1990s argentina       by tag, kind or origin
//   npm run download -- --dry-run 1990s       list what would be downloaded
//
// Clips already there are skipped, so it's safe to stop and run it again. A
// clip whose video or start second changes in the editor is downloaded anew.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const tracks = require('../server/tracks');
const { CLIP_SECONDS } = require('../server/clues');
const { selectTitles } = require('./select');

const YTDLP = process.env.YTDLP || 'yt-dlp';

function ytdlpArgs(clip, name, out) {
  const format = name === 'music'
    ? ['-f', 'ba[ext=m4a]/ba/b', '-x', '--audio-format', 'm4a']
    : ['-f', 'bv*[height<=720]+ba/b[height<=720]/b', '-S', 'vcodec:h264,acodec:aac', '--merge-output-format', 'mp4', '--recode-video', 'mp4', '--force-keyframes-at-cuts'];
  return ['--no-playlist', '--no-warnings', '--quiet', ...format,
    '--download-sections', `*${clip.at}-${clip.at + CLIP_SECONDS[name]}`,
    '-o', `${out}.%(ext)s`, `https://www.youtube.com/watch?v=${clip.videoId}`];
}

function requireTool(cmd, flag, help) {
  if (spawnSync(cmd, [flag]).error) throw new Error(`${cmd} is not installed. ${help}`);
}

/** yt-dlp reports success even when the start second is past the end of the video. */
function seconds(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  return parseFloat(r.stdout) || 0;
}

function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const todo = [];
  for (const t of selectTitles(args.filter((a) => a !== '--dry-run'))) {
    for (const name of tracks.CLIP_NAMES) {
      const clip = t.clips[name];
      if (clip && clip.type === 'youtube' && !tracks.downloadedClip(t, name)) todo.push({ t, name, clip });
    }
  }
  if (!todo.length) return console.log('Every clip is already in media/clips/.');
  if (dryRun) {
    for (const { t, name, clip } of todo) console.log(`${t.title} · ${name} · ${clip.at}s +${CLIP_SECONDS[name]}s · https://youtu.be/${clip.videoId}`);
    return console.log(`${todo.length} clips to download.`);
  }
  requireTool(YTDLP, '--version', 'See https://github.com/yt-dlp/yt-dlp/wiki/Installation');
  requireTool('ffmpeg', '-version', 'See https://ffmpeg.org/download.html');
  fs.mkdirSync(tracks.CLIPS_DIR, { recursive: true });

  const failed = [];
  for (const [i, { t, name, clip }] of todo.entries()) {
    const label = `[${i + 1}/${todo.length}] ${t.title} · ${name}`;
    // Work under a temporary name: a half-written file must never look finished.
    const base = tracks.clipFileBase(t, name);
    const tmp = path.join(tracks.CLIPS_DIR, `tmp-${base}`);
    const r = spawnSync(YTDLP, ytdlpArgs(clip, name, tmp), { encoding: 'utf8' });
    const ext = name === 'music' ? 'm4a' : 'mp4';
    const got = r.status === 0 && fs.existsSync(`${tmp}.${ext}`);
    if (got && seconds(`${tmp}.${ext}`) >= 1) {
      fs.renameSync(`${tmp}.${ext}`, path.join(tracks.CLIPS_DIR, `${base}.${ext}`));
      console.log(`✓ ${label}`);
    } else {
      const why = (r.stderr || '').trim().split('\n').pop() || (got ? `The video ends before second ${clip.at}.` : `yt-dlp ended with code ${r.status}`);
      console.log(`✗ ${label}\n    ${why}`);
      failed.push(label);
      for (const f of fs.readdirSync(tracks.CLIPS_DIR)) if (f.startsWith(`tmp-${base}`)) fs.unlinkSync(path.join(tracks.CLIPS_DIR, f));
      if (/not a bot|HTTP Error 429/i.test(why)) {
        console.log('YouTube is limiting this connection. Wait a while and run the same command again; finished clips are kept.');
        break;
      }
    }
  }
  if (failed.length) {
    console.log(`${failed.length} failed. Those clips still stream from YouTube during the game.`);
    process.exitCode = 1;
  }
}

try { main(); } catch (e) { console.error(e.message); process.exit(1); }
