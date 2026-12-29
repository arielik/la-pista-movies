'use strict';
const { Room } = require('../server/game');

// Deterministic clock: timers only fire when the test advances time.
class FakeClock {
  constructor() { this.t = 1_000_000; this.timers = []; this.seq = 0; }
  now() { return this.t; }
  setTimeout(fn, ms) { const id = ++this.seq; this.timers.push({ id, at: this.t + ms, fn }); return id; }
  clearTimeout(id) { this.timers = this.timers.filter((x) => x.id !== id); }
  advance(ms) {
    const end = this.t + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at);
      const next = this.timers[0];
      if (!next || next.at > end) break;
      this.timers.shift();
      this.t = next.at;
      next.fn();
    }
    this.t = end;
  }
}

const yt = (videoId, at, extra) => ({ type: 'youtube', videoId, at, ...extra });

const TITANIC = {
  id: 'titanic', kind: 'movie', title: 'Titanic', originalTitle: 'Titanic', year: 1997, country: 'US',
  director: ['James Cameron'], cast: ['Leonardo DiCaprio', 'Kate Winslet'], characters: ['Jack Dawson'], aliases: [], tags: ['1990s'],
  clips: { music: yt('music000000', 10), scene: yt('scene000000', 20, { zoom: 1.35 }), famous: yt('famous00000', 40) },
  clues: { text: { es: 'Un barco y un iceberg.', en: 'A ship and an iceberg.' }, titlePic: { emoji: '🚢🧊', images: [] } },
};

const make = (id, title, cast, extra = {}) => ({ ...TITANIC, id, title, originalTitle: title, cast, ...extra });

// The bonus questions are on by default in the app; most tests are about the rest.
const NO_BONUS = { bonusDirector: 0, bonusCast: 0, bonusYear: 0 };

/** A one-title room with two players, Ana and Beto. */
function setup(settings = {}, titles = [TITANIC], opts = {}) {
  const clock = new FakeClock();
  const room = new Room({ code: 'TEST', getTracks: () => titles, clock, rand: () => 0.5, settings: { rounds: 1, ...NO_BONUS, ...settings }, ...opts });
  const media = [];
  room.on('media', (c) => media.push(c));
  const a = room.join('Ana');
  const b = room.join('Beto');
  return { clock, room, media, a, b };
}

const plays = (media) => media.filter((c) => c.action === 'play' && c.stage !== 'reveal');

module.exports = { NO_BONUS, FakeClock, TITANIC, make, setup, plays };
