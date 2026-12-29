'use strict';
// Computer opponents. A bot is an ordinary player driven server-side through
// the same buzz()/guess() API a phone uses, so its reaction times and accuracy
// land in the same stats as humans. This is also the seam where external AI
// agents will plug in later (they'll speak the WebSocket protocol instead).
//
// Each round a bot secretly "knows" the title from some clue onwards (or never),
// then buzzes after a human-like reaction time and answers with some accuracy.

const LEVELS = {
  //          P(knows it from clue 1..5)     reaction ms   title acc  bonus acc
  easy:   { know: [0.03, 0.12, 0.2, 0.2, 0.2], reaction: [1600, 3800], accuracy: 0.75, bonus: 0.5, name: 'Easy' },
  normal: { know: [0.12, 0.25, 0.22, 0.18, 0.1], reaction: [900, 2400], accuracy: 0.85, bonus: 0.7, name: 'Normal' },
  hard:   { know: [0.3, 0.3, 0.18, 0.12, 0.05], reaction: [550, 1500], accuracy: 0.92, bonus: 0.85, name: 'Hard' },
  expert: { know: [0.6, 0.25, 0.1, 0.05, 0], reaction: [300, 900], accuracy: 0.97, bonus: 0.95, name: 'Expert' },
};
const THINK_MS = [900, 2200]; // time to "type/say" the answer

class BotDriver {
  constructor(room) {
    this.room = room;
    this.state = new Map(); // botId -> { round, knowTier, buzzTimer, answerTimer }
    room.on('state', () => this.tick());
  }

  tick() {
    const r = this.room;
    for (const bot of r.players.values()) {
      if (!bot.bot) continue;
      const s = this._stateFor(bot);
      const level = LEVELS[bot.level] || LEVELS.normal;
      if (s.round !== r.roundIndex) {
        this._clear(s);
        s.round = r.roundIndex;
        s.knowTier = pickTier(level.know, r.rand());
      }
      const canBuzz = (r.phase === 'playing' || r.phase === 'window') && !r.lockouts.has(bot.id)
        && s.knowTier != null && r.tier >= s.knowTier;
      if (canBuzz && !s.buzzTimer) {
        // Clips start LEAD_MS after they're announced; react to the sound, not the message.
        const lead = r.phase === 'playing' && r.playing ? Math.max(0, r.playing.startAt - r.clock.now()) : 0;
        s.buzzTimer = r.clock.setTimeout(() => {
          s.buzzTimer = null;
          if ((r.phase === 'playing' || r.phase === 'window') && !r.lockouts.has(bot.id)) r.buzz(bot.id);
        }, lead + lerp(level.reaction, r.rand()));
      } else if (!canBuzz && s.buzzTimer && r.phase !== 'buzzing') {
        r.clock.clearTimeout(s.buzzTimer);
        s.buzzTimer = null;
      }

      const myTurn = (r.phase === 'guess' || r.phase === 'bonus') && r.guesser === bot.id;
      if (myTurn && !s.answerTimer) {
        const phase = r.phase;
        s.answerTimer = r.clock.setTimeout(() => {
          s.answerTimer = null;
          if (r.phase !== phase || r.guesser !== bot.id) return;
          if (phase === 'bonus') r.guess(bot.id, r.rand() < level.bonus ? bonusAnswer(r) : 'No idea');
          else r.guess(bot.id, r.rand() < level.accuracy ? r.track.title : wrongTitle(r));
        }, lerp(THINK_MS, r.rand()));
      } else if (!myTurn && s.answerTimer) {
        r.clock.clearTimeout(s.answerTimer);
        s.answerTimer = null;
      }
    }
  }

  _stateFor(bot) {
    if (!this.state.has(bot.id)) this.state.set(bot.id, { round: null, knowTier: null, buzzTimer: null, answerTimer: null });
    return this.state.get(bot.id);
  }

  _clear(s) {
    if (s.buzzTimer) this.room.clock.clearTimeout(s.buzzTimer);
    if (s.answerTimer) this.room.clock.clearTimeout(s.answerTimer);
    s.buzzTimer = s.answerTimer = null;
  }
}

function pickTier(dist, x) {
  let acc = 0;
  for (let i = 0; i < dist.length; i++) {
    acc += dist[i];
    if (x < acc) return i;
  }
  return null; // never recognizes this one
}

function lerp([a, b], t) {
  return a + (b - a) * t;
}

function bonusAnswer(room) {
  const { bonus, track } = room;
  if (bonus.step === 'year') return String(track.year);
  if (bonus.step === 'director') return track.director[0];
  return room._bonusPeople().slice(0, bonus.need).join(' ');
}

function wrongTitle(room) {
  const others = room.getTracks().filter((t) => t.id !== room.track.id);
  return others.length ? others[Math.floor(room.rand() * others.length)].title : 'Casablanca';
}

module.exports = { BotDriver, LEVELS };
