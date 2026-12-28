// The cinema screen: plays the clips the server asks for, on the host only.
//
//   { action: 'preload', items: [{ stage, slot, media, from }] }
//   { action: 'play', id, slot, media, from, to, offset, startAt, show, muted, zoom }
//   { action: 'stop' }
//
// There are two players ("slots"), one for the soundtrack and one for video,
// so each can buffer while the other plays. A cover sits on top and only opens
// while a clip marked `show` is really playing: a paused YouTube player shows
// the video's title, which would give the answer away.
//
// `from`/`to` are seconds in the file or video, `offset` is how much was
// already played before a buzz paused it, `startAt` is in server time.

const API_TIMEOUT = 6000;   // YouTube's player script didn't load: probably offline
const START_TIMEOUT = 7000; // a clip that hasn't started by now isn't going to

/** One slot backed by a <video> element (which plays audio files too). */
class FilePlayer {
  constructor(box, on) {
    this.on = on;
    this.el = document.createElement('video');
    this.el.playsInline = true;
    this.el.preload = 'auto';
    this.el.addEventListener('playing', () => this.active && this.on.playing());
    this.el.addEventListener('error', () => this.active && this.on.error());
    box.append(this.el);
  }

  load(media, from) {
    if (this.url === media.url) return;
    this.url = media.url;
    this.el.src = media.url;
    this.el.currentTime = from;
  }

  async play(media, from, muted) {
    this.active = true;
    this.load(media, from);
    this.el.muted = muted;
    this.el.currentTime = from;
    try { await this.el.play(); } catch (e) { if (this.active && e.name !== 'AbortError') this.on.error(); }
  }

  stop() { this.active = false; this.el.pause(); }

  mute(on) { this.el.muted = on; }

  time() { return this.el.currentTime; }

  ended() { return this.el.ended; }
}

let ytApi = null;
function loadYouTubeApi() {
  if (ytApi) return ytApi;
  ytApi = new Promise((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve(window.YT);
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { ytApi = null; s.remove(); reject(new Error('offline')); };
    document.head.append(s);
  });
  return ytApi;
}

/** One slot backed by the YouTube IFrame player. */
class YouTubePlayer {
  constructor(box, on) {
    this.on = on;
    this.box = box;
  }

  init() {
    if (!this.ready) {
      this.ready = loadYouTubeApi().then((YT) => new Promise((resolve) => {
        const el = document.createElement('div');
        this.box.append(el);
        this.player = new YT.Player(el, {
          width: '100%', height: '100%',
          playerVars: { controls: 0, disablekb: 1, rel: 0, playsinline: 1, iv_load_policy: 3, fs: 0 },
          events: { onReady: () => resolve(), onStateChange: (e) => this.changed(e.data), onError: () => this.error() },
        });
      }));
      this.ready.catch(() => { this.ready = null; }); // try again with the next clip
    }
    return this.ready;
  }

  changed(state) {
    if (state !== window.YT.PlayerState.PLAYING) return;
    this.player.unloadModule('captions'); // YouTube turns them on by itself when muted
    if (this.active) this.on.playing();
    else this.player.pauseVideo(); // it was only buffering ahead
  }

  error() {
    this.videoId = null; // refused while buffering ahead? play() asks once more
    if (this.active) this.on.error();
  }

  async load(media, from) {
    await this.init();
    if (this.active || this.videoId === media.videoId) return;
    this.videoId = media.videoId;
    this.player.mute(); // plays silently under the cover until it's buffered
    this.player.loadVideoById({ videoId: media.videoId, startSeconds: from });
  }

  async play(media, from, muted) {
    this.active = true;
    const turn = (this.turn = {});
    const late = new Promise((_, no) => setTimeout(() => no(new Error('timeout')), API_TIMEOUT));
    try { await Promise.race([this.init(), late]); } catch { if (this.turn === turn) this.on.error(); return; }
    if (this.turn !== turn) return; // stopped meanwhile
    if (muted) this.player.mute();
    else { this.player.unMute(); this.player.setVolume(100); }
    if (this.videoId === media.videoId) {
      this.player.seekTo(from, true);
      this.player.playVideo();
    } else {
      this.videoId = media.videoId;
      this.player.loadVideoById({ videoId: media.videoId, startSeconds: from });
    }
  }

  stop() {
    this.active = false;
    this.turn = null;
    if (this.player && this.player.pauseVideo) { this.player.mute(); this.player.pauseVideo(); }
  }

  mute(on) { if (this.player && this.player.mute) this.player[on ? 'mute' : 'unMute'](); }

  time() { return this.player.getCurrentTime ? this.player.getCurrentTime() : 0; }

  ended() { return this.player.getPlayerState && this.player.getPlayerState() === window.YT.PlayerState.ENDED; }
}

export class Screen {
  /**
   * @param {{ video: HTMLElement, music: HTMLElement, root: HTMLElement }} els
   * @param {(id: number) => void} onFail called when the clip of command `id` can't be played
   */
  constructor({ root, video, music }, onFail) {
    this.root = root;
    this.onFail = onFail;
    this.muted = false;
    this.slots = {};
    for (const [slot, box] of Object.entries({ video, music })) {
      const on = { playing: () => this.started(), error: () => this.fail() };
      this.slots[slot] = { box, file: new FilePlayer(box, on), youtube: new YouTubePlayer(box, on) };
    }
  }

  /** Must run inside a click: browsers only allow sound after one. */
  unlock() {
    for (const s of Object.values(this.slots)) s.youtube.init().catch(() => {});
  }

  handle(cmd, net) {
    if (cmd.action === 'stop') return this.stop();
    if (cmd.action === 'preload') {
      this.stop();
      const seen = new Set();
      for (const it of cmd.items) {
        if (seen.has(it.slot)) continue; // one clip per player; the rest load when their round comes
        seen.add(it.slot);
        Promise.resolve(this.slots[it.slot][it.media.type].load(it.media, it.from)).catch(() => {});
      }
      return;
    }
    if (cmd.action === 'play') this.play(cmd, net);
  }

  play(cmd, net) {
    this.stop();
    const slot = this.slots[cmd.slot];
    const player = slot[cmd.media.type];
    this.cmd = cmd;
    this.player = player;
    slot.box.dataset.type = cmd.media.type;
    slot.box.style.setProperty('--zoom', cmd.zoom || 1);
    const delay = Math.max(0, net.toLocal(cmd.startAt) - performance.now());
    this.timer = setTimeout(() => {
      this.watchdog = setTimeout(() => this.fail(), START_TIMEOUT);
      player.play(cmd.media, cmd.from + cmd.offset, cmd.muted || this.muted);
    }, delay);
  }

  /** The current clip is really playing: open the curtain and watch for its end. */
  started() {
    clearTimeout(this.watchdog);
    const { cmd, player } = this;
    if (!cmd || this.poll) return;
    if (cmd.show) this.root.classList.add('open');
    const begun = performance.now();
    const length = cmd.to - cmd.from - cmd.offset;
    this.poll = setInterval(() => {
      // Right after a seek YouTube may still report the old position, so a time
      // far past the end only counts once the clip should be over anyway.
      const past = player.time() - cmd.to;
      const over = past >= -0.03 && (past < 2 || performance.now() - begun > (length + 1) * 1000);
      if (over || player.ended()) this.stop();
    }, 25);
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.cmd && !this.cmd.muted) this.player.mute(muted);
  }

  fail() {
    const { cmd } = this;
    if (!cmd) return;
    this.stop();
    this.onFail(cmd.id);
  }

  stop() {
    clearTimeout(this.timer);
    clearTimeout(this.watchdog);
    clearInterval(this.poll);
    this.timer = this.watchdog = this.poll = null;
    this.root.classList.remove('open');
    if (this.player) this.player.stop();
    this.player = this.cmd = null;
  }
}
