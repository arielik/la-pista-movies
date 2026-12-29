'use strict';
// Authoritative game state machine for one room.
//
//   lobby → intro (year and kind) → playing (clip) → window (5s) ─┐
//              ▲                       │ buzz            │ buzz    │ timeout
//              │                       ▼                 ▼         ▼
//              │                    buzzing (tie window, ~40ms)  next tier
//              │                       ▼                  (after tier 5: reveal)
//              │                     guess (10s) ── wrong/timeout → lock player (or team),
//              │                       │ correct          resume clip/window
//              │                       ▼
//              │                  bonus (director, actors, year; optional)
//              └──── next ──── reveal ◄┘
//
// With a judge (settings.judge) the round pauses in `cue` before every clue:
// players tap "ready", the judge presses play, and the judge decides answers,
// can replay a clip, give the title to anyone (or nobody) and adjust scores.
//
// The room never touches sockets or real timers: it emits 'state' and 'media'
// events and uses an injected clock, which keeps it deterministic under test.

const { EventEmitter } = require('events');
const crypto = require('crypto');
const { DIFFICULTY, stagesFor, lengthFor, textClue, pictureClue } = require('./clues');
const { clipFor } = require('./tracks');
const { normalize, isCorrectGuess, namesIn, yearIn } = require('./match');
const { MatchRecorder, summarize } = require('./stats');
const { BotDriver, LEVELS } = require('./bots');

const realClock = {
  now: () => performance.timeOrigin + performance.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (t) => clearTimeout(t),
};

const DEFAULT_SETTINGS = {
  playMode: 'versus',       // 'versus' = compete (solo or teams), 'coop' = everyone together chasing a score,
                            // 'cpu' = vs AI players (engine only, not offered yet — see allowAi)
  cpuLevel: 'normal',       // easy | normal | hard | expert
  cpuCount: 1,
  rounds: 10,
  judge: false,             // a judge paces the rounds and decides every answer
  guessMode: 'auto',        // 'auto' = typed, 'voice' = phone mic (both auto-checked), 'host' = spoken, host judges
  voiceLang: 'es-AR',       // speech recognition language for voice mode
  teams: 0,                 // versus only: 0 = everyone for themselves, 2–4 = team vs team
  teamNames: [],            // optional custom names, by team index
  stages: 5,                // clue stages per title: 3 = soundtrack + video, 4 = + written clue, 5 = + title in pictures
  difficulty: 'normal',     // hard | normal | easy: seconds of soundtrack and video per stage (see clues.js)
  points: [100, 80, 60, 40, 20], // by stage position
  introMs: 3000,
  windowMs: 5000,
  hintWindowMs: 12000,      // buzz window for written and picture clues (nothing plays, so a bit longer)
  guessMs: 10000,
  bonusMs: 12000,           // time for each bonus question
  lockScope: 'tier',        // 'tier' = locked out for this clue, 'round' = for the whole title
  wrongPenalty: 0,          // points lost on a wrong guess
  // After a correct title the same player may answer up to three bonus questions.
  // A miss costs nothing and 0 turns a question off.
  bonusDirector: 10,        // the director (or, for a series, its creator)
  bonusCast: 5,             // each main actor, up to CAST_WANTED
  bonusYear: 10,            // the release year, give or take YEAR_SLACK
  revealMs: 0,              // 0 = host presses "next"; otherwise auto-advance
  oscar: false,             // only Oscar winners
  kind: 'all',              // 'all' | 'movie' | 'series'
  origin: 'all',            // 'all' | 'argentina' | 'world' (= everything but Argentina)
  yearMin: null,
  yearMax: null,
  tags: [],                 // only tracks having any of these tags (empty = all)
};

const TIE_WINDOW_MS = 40;   // buzzes this close together are compared by tap time
const MAX_TAP_COMP_MS = 150; // how far back a client-reported tap time may reach
const LEAD_MS = 350;  // clips are scheduled this far ahead so every device starts together
const CAST_WANTED = 2;      // main actors that score in the bonus question
const YEAR_SLACK = 1;
const VOICE_ATTEMPTS = 2;   // misheard voice guesses get one retry within the answer time
const TEAMS = [
  { id: 't1', name: 'Red', color: '#ff4d6d' },
  { id: 't2', name: 'Blue', color: '#4cc9f0' },
  { id: 't3', name: 'Green', color: '#06d6a0' },
  { id: 't4', name: 'Yellow', color: '#ffd166' },
];
const GROUP_TEAM = { id: 't1', name: 'Together', color: '#ff4d6d' }; // co-op / vs-CPU human side
const CPU_TEAM = { id: 'cpu', name: 'CPU', color: '#9aa0b5' };
const COLORS = ['#ff4d6d', '#ffd166', '#06d6a0', '#4cc9f0', '#b388ff', '#ff9f1c', '#2ec4b6', '#f72585', '#90be6d', '#e9c46a'];

class Room extends EventEmitter {
  /**
   * @param {boolean} [opts.allowAi] enable the not-yet-released "vs the AI" mode (bots); off in the app for now
   * @param {object} [opts.labels] default names in the game's language: { teams: [4 names], group, you }
   */
  constructor({ code, getTracks, clock = realClock, rand = Math.random, settings = {}, allowAi = false, labels = {}, lang = 'es' }) {
    super();
    this.labels = { teams: TEAMS.map((x) => x.name), group: GROUP_TEAM.name, you: 'You', ...labels };
    this.allowAi = allowAi;
    this.lang = lang; // language of the written clues
    this.code = code;
    this.getTracks = getTracks;
    this.clock = clock;
    this.rand = rand;
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
    this.players = new Map();
    this.phase = 'lobby';
    this.timer = null;
    this.mediaSeq = 0;
    this.teamScores = {};
    this.rec = null;
    this.summary = null;
    this.buzzSeq = 0;
    this.judgeToken = crypto.randomBytes(6).toString('hex'); // private judge link, shown on the big screen on demand
    this.judgeInfo = null; // { name, connected }
    this.judgeSeatToken = null; // proves "I'm the judge who already sat down" on reconnect
    this._resetRound();
    this.roundIndex = -1;
    this.queue = [];
    this.history = [];
    if (this.settings.playMode === 'cpu' && !allowAi) this.settings.playMode = 'versus';
    this.bots = new BotDriver(this);
    this._syncBots();
  }

  // ---------- players ----------

  join(name, token) {
    const existing = token && [...this.players.values()].find((p) => p.token === token);
    if (existing) {
      existing.connected = true;
      if (name) existing.name = cleanName(name);
      this._changed();
      return existing;
    }
    const p = {
      id: crypto.randomBytes(4).toString('hex'),
      token: crypto.randomBytes(12).toString('hex'),
      name: cleanName(name) || `Player ${this.players.size + 1}`,
      color: COLORS[this.players.size % COLORS.length],
      score: 0,
      connected: true,
      team: null,
      bot: false,
    };
    this.players.set(p.id, p);
    if (this._teamPlay()) p.team = this._smallestTeam();
    this._changed();
    return p;
  }

  /** Players pick (or the host moves them to) a team between games. */
  setTeam(id, team) {
    const p = this.players.get(id);
    if (!p || p.bot || this.settings.playMode !== 'versus' || !this.settings.teams) return false;
    if (!this._teams().some((t) => t.id === team)) return false;
    if (this.phase !== 'lobby' && this.phase !== 'gameover') return false;
    p.team = team;
    this._changed();
    return true;
  }

  setConnected(id, connected) {
    const p = this.players.get(id);
    if (!p) return;
    p.connected = connected;
    this._changed();
  }

  kick(id) {
    this.players.delete(id);
    this.lockouts.delete(id);
    if (this.guesser === id && this.phase === 'guess') this._wrong(id, 'left');
    else if (this.guesser === id && this.phase === 'bonus') this._reveal(this.winner);
    this._changed();
  }

  updateSettings(patch) {
    if (this.phase !== 'lobby' && this.phase !== 'gameover') return false;
    for (const k of Object.keys(patch || {})) {
      if (k in DEFAULT_SETTINGS) this.settings[k] = patch[k];
    }
    this.settings.teams = Math.max(0, Math.min(TEAMS.length, Number(this.settings.teams) || 0));
    if (this.settings.teams === 1) this.settings.teams = 2;
    this.settings.teamNames = (Array.isArray(this.settings.teamNames) ? this.settings.teamNames : [])
      .slice(0, TEAMS.length).map((n) => cleanName(n));
    const modes = this.allowAi ? ['versus', 'coop', 'cpu'] : ['versus', 'coop'];
    if (!modes.includes(this.settings.playMode)) this.settings.playMode = 'versus';
    if (!LEVELS[this.settings.cpuLevel]) this.settings.cpuLevel = 'normal';
    this.settings.cpuCount = Math.max(1, Math.min(3, Number(this.settings.cpuCount) || 1));
    this.settings.stages = Math.max(3, Math.min(5, Number(this.settings.stages) || 5));
    if (!DIFFICULTY[this.settings.difficulty]) this.settings.difficulty = 'normal';
    if (!['all', 'movie', 'series'].includes(this.settings.kind)) this.settings.kind = 'all';
    if (!['all', 'argentina', 'world'].includes(this.settings.origin)) this.settings.origin = 'all';
    for (const k of ['bonusDirector', 'bonusCast', 'bonusYear']) this.settings[k] = Math.max(0, Math.min(100, Number(this.settings[k]) || 0));
    this.settings.oscar = !!this.settings.oscar;
    this._syncBots();
    // Re-home players whose team no longer exists (or who joined in another mode).
    if (this._teamPlay()) {
      const valid = new Set(this._teams().map((t) => t.id));
      for (const p of this.players.values()) if (!p.bot && (!valid.has(p.team) || p.team === CPU_TEAM.id)) p.team = this._smallestTeam();
    }
    this._changed();
    return true;
  }

  // ---------- host controls ----------

  start() {
    if (this.phase !== 'lobby' && this.phase !== 'gameover') return false;
    const pool = this._eligibleTracks();
    if (!pool.length) return false;
    if (![...this.players.values()].some((p) => !p.bot)) return false;
    for (const p of this.players.values()) p.score = 0;
    this.teamScores = {};
    this.queue = shuffle(pool, this.rand).slice(0, Math.max(1, this.settings.rounds));
    this.roundIndex = -1;
    this.history = [];
    this.summary = null;
    this.rec = new MatchRecorder({ mode: this.settings.playMode, startedAt: Date.now() });
    this._startRound();
    return true;
  }

  /** Host "skip": jump to the next clue, or to the next title from the reveal screen. */
  skip() {
    if (this.phase === 'reveal') return this.next();
    if (this.phase === 'bonus') return this._bonusResult(this.bonus.got.length, 'skipped'), true;
    if (this.phase === 'buzzing' || this.phase === 'guess') return false;
    if (['intro', 'cue', 'playing', 'window'].includes(this.phase)) {
      this._stopMedia();
      this._endTier();
      return true;
    }
    return false;
  }

  // ---------- judge controls ----------

  /**
   * One judge per room, hard rule. A phone may take the seat when it's free
   * (nobody seated, or the seated judge dropped off), or when it brings the
   * seat token it got last time (a reconnect after the screen locked).
   * @returns {{ ok: true, seat: string } | { ok: false, reason: 'taken' }}
   */
  claimJudgeSeat(seat) {
    const seated = this.judgeInfo && this.judgeInfo.connected;
    if (seated && seat !== this.judgeSeatToken) return { ok: false, reason: 'taken' };
    if (!seat || seat !== this.judgeSeatToken) this.judgeSeatToken = crypto.randomBytes(8).toString('hex');
    return { ok: true, seat: this.judgeSeatToken };
  }

  /** Host frees the judge seat: the current judge is out and the old QR stops working. */
  releaseJudge() {
    this.judgeToken = crypto.randomBytes(6).toString('hex');
    this.judgeSeatToken = null;
    this.judgeInfo = null;
    this._changed();
  }

  setJudge(name, connected) {
    this.judgeInfo = connected || name ? { name: cleanName(name) || 'Judge', connected: !!connected } : null;
    this._changed();
  }

  /** Judge presses play: start the clue the round is waiting on. */
  play() {
    if (this.phase !== 'cue') return false;
    this._startTier(this.cueTier);
    return true;
  }

  /** Play the current clue's clip again from the top (judge mode, between buzzes). */
  replay() {
    if (!this.clip || (this.phase !== 'window' && this.phase !== 'playing')) return false;
    this._clearTimer();
    this._stopMedia();
    this.clip.offset = 0;
    this._playClip();
    return true;
  }

  /** Players check in before a clue; the judge sees who's ready. */
  setReady(id, ready = true) {
    if (this.phase !== 'cue' || !this.players.has(id)) return false;
    if (ready) this.ready.add(id);
    else this.ready.delete(id);
    this._changed();
    return true;
  }

  /**
   * Judge hands the title to a player or a team (e.g. someone shouted it without
   * buzzing), or to nobody. Works at any moment of a round.
   * @param {string|null} target player id, team id, or null for nobody
   */
  award(target) {
    if (!this.track || ['lobby', 'reveal', 'gameover'].includes(this.phase)) return false;
    this._clearTimer();
    this._stopMedia();
    if (target == null) return this._reveal(null), true;
    const tier = Math.max(0, this.tier);
    const points = this.settings.points[tier] ?? 0;
    const p = this.players.get(target);
    const team = this._teamPlay() && this._teams().find((t) => t.id === (p ? p.team : target));
    if (!p && !team) return false;
    if (p) {
      this.guessStart = this.guessStart || this.clock.now();
      this._record(p.id, 'title', true, 'awarded');
      this._award(p.id, points);
    } else {
      this.teamScores[team.id] = (this.teamScores[team.id] || 0) + points;
    }
    this.winner = {
      id: p ? p.id : null, name: p ? p.name : team.name, team: team ? team.id : null, teamName: team ? team.name : null,
      points, bonusPoints: 0, bonuses: [], awarded: true,
    };
    this._reveal(this.winner);
    return true;
  }

  /** Manual score correction for a player or a team (judge or host). */
  adjust(target, delta) {
    delta = Math.round(Number(delta));
    if (!delta || this.phase === 'lobby') return false;
    if (this.players.has(target)) {
      this._award(target, delta);
    } else if (this._teamPlay() && this._teams().some((t) => t.id === target)) {
      this.teamScores[target] = (this.teamScores[target] || 0) + delta;
    } else {
      return false;
    }
    if (this.phase === 'gameover' && this.rec) this.summary = this._summarize();
    this._changed();
    return true;
  }

  next() {
    if (this.phase !== 'reveal') return false;
    if (this.roundIndex + 1 >= this.queue.length) {
      this._finish();
    } else {
      this._startRound();
    }
    return true;
  }

  endGame() {
    if (this.phase === 'lobby' || this.phase === 'gameover') return;
    this._finish();
  }

  _finish() {
    this._clearTimer();
    this._stopMedia();
    this.phase = 'gameover';
    this.deadline = null;
    this.summary = this.rec ? this._summarize() : null;
    // Only matches with at least one finished title go into the history.
    if (this.summary && this.summary.shown > 0) this.emit('matchEnd', this.summary);
    this._changed();
  }

  _summarize() {
    return summarize(this.rec, {
      players: [...this.players.values()],
      teams: this._teamPlay() ? this._teams() : null,
      teamScores: this.teamScores,
      settings: this.settings,
      endedAt: Date.now(),
    });
  }

  backToLobby() {
    this._clearTimer();
    this._stopMedia();
    this.phase = 'lobby';
    this._resetRound();
    this._changed();
  }

  /**
   * Host verdict, used in spoken-guess mode or to override the matcher.
   * @param {number} [count] in the actors question: how many they named
   */
  judge(correct, count) {
    if (!this.guesser) return false;
    if (this.phase === 'bonus') {
      const { need } = this.bonus;
      this._bonusResult(!correct ? 0 : Math.max(1, Math.min(need, Number(count) || need)));
      return true;
    }
    if (this.phase !== 'guess') return false;
    if (correct) this._correct(this.guesser);
    else this._wrong(this.guesser, 'host');
    return true;
  }

  // ---------- player actions ----------

  /**
   * @param {string} id player id
   * @param {number} [tapAt] client tap time already converted to server clock
   */
  buzz(id, tapAt) {
    const p = this.players.get(id);
    if (!p || this.lockouts.has(id)) return false;
    const now = this.clock.now();
    const at = Number.isFinite(tapAt) ? Math.min(now, Math.max(now - MAX_TAP_COMP_MS, tapAt)) : now;

    if (this.phase === 'buzzing') {
      if (!this.pendingBuzz.some((b) => b.id === id)) this.pendingBuzz.push({ id, at });
      return true;
    }
    if (this.phase !== 'playing' && this.phase !== 'window') return false;

    // Freeze the clock for everyone immediately: stop the clip and remember where to resume.
    this._clearTimer();
    if (this.phase === 'playing') {
      const played = Math.max(0, (now - this.playing.startAt) / 1000);
      this.clip.offset = Math.min(this.clip.length, this.clip.offset + played);
      this.resume = { kind: 'clip' };
      this._stopMedia();
    } else {
      this.resume = { kind: 'window', ms: Math.max(1000, this.deadline - now) };
    }
    this.phase = 'buzzing';
    this.deadline = null;
    this.pauseStart = now;
    this.pendingBuzz = [{ id, at }];
    this._changed();
    this._setTimer(TIE_WINDOW_MS, () => this._resolveBuzz());
    return true;
  }

  /**
   * @param {string} text what the player typed, or the best speech transcript
   * @param {string[]} [alternatives] other speech-recognition candidates; any match counts
   */
  guess(id, text, alternatives = []) {
    if ((this.phase !== 'guess' && this.phase !== 'bonus') || this.guesser !== id) return false;
    text = String(text || '').slice(0, 120);
    const candidates = [text, ...(Array.isArray(alternatives) ? alternatives : [])]
      .map((x) => String(x || '').slice(0, 120)).filter(Boolean).slice(0, 6);
    this.lastGuess = { id, text, phase: this.phase };
    const p = this.players.get(id);
    if ((this.settings.judge || this.settings.guessMode === 'host') && !(p && p.bot)) {
      this._changed(); // host sees the text and judges
      return true;
    }
    if (this.phase === 'bonus') return this._bonusGuess(candidates), true;
    const library = this.getTracks();
    if (candidates.some((c) => isCorrectGuess(c, this.track, library))) return this._correct(id), true;
    this.attempts++;
    if (this.settings.guessMode === 'voice' && !(p && p.bot) && this.attempts < VOICE_ATTEMPTS) {
      this.lastGuess.wrong = true; // probably misheard: let them say it again
      this._changed();
      return true;
    }
    this._wrong(id, 'wrong', text);
    return true;
  }

  /** "I don't know": the player gives up on the current bonus question. */
  pass(id) {
    if (this.phase !== 'bonus' || this.guesser !== id) return false;
    this._bonusResult(this.bonus.got.length, 'skipped');
    return true;
  }

  // ---------- internals ----------

  _resetRound() {
    this._clearTimer();
    this.track = null;
    this.tier = -1;
    this.lockouts = new Set();
    this.guesser = null;
    this.pendingBuzz = [];
    this.deadline = null;
    this.revealed = {};
    this.clip = null;
    this.playing = null;
    this.resume = null;
    this.lastGuess = null;
    this.lastWrong = null;
    this.result = null;
    this.mediaToken = null; // for picture clues, which reach the phones
    this.clipToken = null;  // for video and soundtrack files, which only the big screen gets
    this.brokenClips = new Set();
    this.attempts = 0;
    this.winner = null;
    this.bonus = null; // the bonus question being asked: { step, ask, points, need, got, index, total }
    this.bonusQueue = [];
    this.pauseStart = null;
    this.pausedMs = 0;
    this.cueTier = null;
    this.ready = new Set();
  }

  _eligibleTracks(override = {}) {
    const { kind, origin, yearMin, yearMax, tags, oscar } = { ...this.settings, ...override };
    return this.getTracks().filter((t) => {
      if (kind !== 'all' && t.kind !== kind) return false;
      if (origin !== 'all' && (t.country === 'AR') !== (origin === 'argentina')) return false;
      if (oscar && !(t.tags || []).includes('oscar')) return false;
      if (yearMin && t.year < yearMin) return false;
      if (yearMax && t.year > yearMax) return false;
      if (tags && tags.length && !(t.tags || []).some((x) => tags.includes(x))) return false;
      return true;
    });
  }

  _startRound() {
    this._resetRound();
    this.roundIndex++;
    this.track = this.queue[this.roundIndex];
    this.mediaToken = crypto.randomBytes(8).toString('hex');
    this.clipToken = crypto.randomBytes(8).toString('hex');
    // The year is a free hint, unless it is worth points later.
    this.revealed = { year: this.settings.bonusYear ? null : this.track.year, kind: this.track.kind };
    this._preload();
    if (this.settings.judge) return this._cue(0);
    this.phase = 'intro';
    this.deadline = this.clock.now() + this.settings.introMs;
    this._changed();
    this._setTimer(this.settings.introMs, () => this._startTier(0));
  }

  // Judge mode: wait (no timer) until the judge plays clue i. Players can check in as ready.
  _cue(i) {
    this._clearTimer();
    this.phase = 'cue';
    this.cueTier = i;
    this.tier = i; // ladder and points show the upcoming clue
    this.clip = null;
    this.ready = new Set();
    this.deadline = null;
    this.lastWrong = null;
    this._changed();
  }

  _startTier(i) {
    this.tier = i;
    if (this.settings.lockScope === 'tier') this.lockouts = new Set();
    this.lastWrong = null;
    const def = this._stages()[i];
    // Written and picture clues stay on screen for the rest of the title.
    if (def.key === 'text') this.revealed.text = textClue(this.track, this.lang);
    if (def.key === 'title') this.revealed.titlePic = pictureClue(this.track, (n) => `/clue/${this.code}/${this.mediaToken}/${n}`, this.rand);
    if (this._eligibleBuzzers().length === 0) return this._endTierSoon();

    // Reaction times are measured from when the clue starts playing (or is shown).
    this.tierStart = this.clock.now() + (def.kind === 'visual' ? 0 : LEAD_MS);
    this.pausedMs = 0;
    if (def.kind === 'visual') return this._openWindow(this.settings.hintWindowMs);

    this.clip = { stage: def.key, length: lengthFor(def.key, this.settings.difficulty), offset: 0 };
    if (!this._clipFor(def.key)) return this._clipMissing();
    this._playClip();
  }

  _playClip() {
    const c = this.clip;
    const remaining = c.length - c.offset; // seconds
    if (remaining <= 0.05) return this._openWindow(this.settings.windowMs);
    const startAt = this.clock.now() + LEAD_MS;
    this.playing = { startAt };
    this._emitPlay(c.stage, c.length, c.offset, startAt);
    this.phase = 'playing';
    this.deadline = startAt + remaining * 1000;
    this._changed();
    this._setTimer(this.deadline - this.clock.now(), () => this._openWindow(this.settings.windowMs));
  }

  _openWindow(ms) {
    this.phase = 'window';
    this.deadline = this.clock.now() + ms;
    this._changed();
    this._setTimer(ms, () => this._endTier());
  }

  _endTier() {
    this._clearTimer();
    const next = this.tier + 1;
    if (next >= this._stages().length) this._reveal(null);
    else if (this.settings.judge) this._cue(next);
    else this._startTier(next);
  }

  // Everyone is locked out: give a short beat so the "wrong" feedback is visible.
  _endTierSoon() {
    this.phase = 'window';
    this.deadline = this.clock.now() + 1200;
    this._changed();
    this._setTimer(1200, () => this._endTier());
  }

  _resolveBuzz() {
    const winner = this.pendingBuzz.slice().sort((a, b) => a.at - b.at)[0];
    const seq = ++this.buzzSeq;
    for (const b of this.pendingBuzz) {
      this.rec && this.rec.buzz({
        playerId: b.id, round: this.roundIndex, tier: this.tier, seq: b === winner ? seq : null, won: b === winner,
        reactionMs: Math.max(0, b.at - this.tierStart - this.pausedMs),
      });
    }
    this.pendingBuzz = [];
    if (!winner || !this.players.has(winner.id)) return this._resumeAfterBuzz();
    this.currentSeq = seq;
    this.guessStart = this.clock.now();
    this.guesser = winner.id;
    this.lastGuess = null;
    this.attempts = 0;
    this.phase = 'guess';
    this.deadline = this.clock.now() + this.settings.guessMs;
    this._changed();
    this._setTimer(this.settings.guessMs, () => this._wrong(winner.id, 'timeout'));
  }

  _record(id, kind, correct, reason) {
    if (!this.rec) return;
    const p = this.players.get(id);
    const start = kind === 'title' ? this.guessStart : this.bonusStart;
    this.rec.attempt({
      playerId: id, round: this.roundIndex, tier: this.tier, seq: this.currentSeq, kind, correct, reason: reason || null,
      answerMs: this.clock.now() - start,
      input: p && p.bot ? 'bot' : this.settings.guessMode,
    });
  }

  _correct(id) {
    this._clearTimer();
    this._record(id, 'title', true);
    const p = this.players.get(id);
    const points = this.settings.points[this.tier] ?? 0;
    this._award(id, points);
    const team = p && this._teamPlay() ? this._teams().find((t) => t.id === p.team) : null;
    this.winner = { id, name: p && p.name, team: team && team.id, teamName: team && team.name, points, bonusPoints: 0, bonuses: [] };
    this.bonusQueue = this._bonusQuestions();
    this._nextBonus();
  }

  /** The bonus questions this title can answer, in order. */
  _bonusQuestions() {
    const { bonusDirector, bonusCast, bonusYear } = this.settings;
    const { director = [], cast = [], year, kind } = this.track;
    const people = this._bonusPeople();
    const all = [
      { step: 'director', ask: kind === 'series' ? 'creator' : 'director', points: director.length ? bonusDirector : 0, need: 1 },
      { step: 'cast', ask: cast.length ? 'actors' : 'characters', points: people.length ? bonusCast : 0, need: Math.min(CAST_WANTED, people.length) },
      { step: 'year', ask: 'year', points: year ? bonusYear : 0, need: 1 },
    ].filter((q) => q.points > 0);
    return all.map((q, i) => ({ ...q, got: [], index: i + 1, total: all.length }));
  }

  /** Who counts in the actors question. Cartoons ask for characters, except the ones named in the title. */
  _bonusPeople() {
    const { cast = [], characters = [], title, originalTitle } = this.track;
    if (cast.length) return cast;
    const given = new Set(normalize(`${title} ${originalTitle}`).split(' '));
    return characters.filter((c) => !normalize(c).split(' ').some((w) => given.has(w)));
  }

  _nextBonus() {
    this._clearTimer();
    this.bonus = this.bonusQueue.shift() || null;
    if (!this.bonus) return this._reveal(this.winner);
    this.phase = 'bonus';
    this.bonusStart = this.clock.now();
    this.lastGuess = null;
    this.attempts = 0;
    this.deadline = this.clock.now() + this.settings.bonusMs;
    this._changed();
    this._setTimer(this.settings.bonusMs, () => this._bonusResult(this.bonus.got.length, 'timeout'));
  }

  _bonusGuess(candidates) {
    const { step, need, got } = this.bonus;
    const { track } = this;
    if (step === 'year') {
      if (candidates.map(yearIn).some((y) => y && Math.abs(y - track.year) <= YEAR_SLACK)) return this._bonusResult(1);
    } else {
      const people = step === 'director' ? track.director : this._bonusPeople();
      const left = people.filter((n) => !got.includes(n));
      const hits = candidates.map((c) => namesIn(c, left)).reduce((a, b) => (b.length > a.length ? b : a), []);
      got.push(...hits.slice(0, need - got.length));
      if (got.length >= need) return this._bonusResult(got.length);
      if (hits.length) return this._changed(); // one down, keep going on the same clock
    }
    this.attempts++;
    const p = this.players.get(this.guesser);
    if (this.settings.guessMode === 'voice' && !(p && p.bot) && this.attempts < VOICE_ATTEMPTS) {
      this.lastGuess.wrong = true;
      return this._changed();
    }
    this._bonusResult(got.length, 'wrong');
  }

  /** Close the current bonus question with `n` right answers and ask the next one. */
  _bonusResult(n, reason) {
    if (this.phase !== 'bonus') return;
    const { step, points } = this.bonus;
    if (n || reason !== 'skipped') this._record(this.winner.id, step, n > 0, n > 0 ? null : reason);
    this._award(this.winner.id, n * points);
    this.winner.bonusPoints += n * points;
    this.winner.bonuses.push({ step, points: n * points });
    this._nextBonus();
  }

  _award(id, delta) {
    const p = this.players.get(id);
    if (!p || !delta) return;
    p.score += delta;
    if (this._teamPlay() && p.team) this.teamScores[p.team] = (this.teamScores[p.team] || 0) + delta;
  }

  _wrong(id, reason, text) {
    if (this.phase !== 'guess' || this.guesser !== id) return;
    this._clearTimer();
    this._record(id, 'title', false, reason);
    const p = this.players.get(id);
    const delta = -this.settings.wrongPenalty;
    this._award(id, delta);
    // In team play a wrong answer burns the whole team's buzz for this clue.
    for (const q of this.players.values()) {
      if (q.id === id || (this._teamPlay() && p && q.team === p.team)) this.lockouts.add(q.id);
    }
    this.lastWrong = { id, name: p && p.name, team: p && p.team, text: text || null, reason, delta };
    this.guesser = null;
    this._resumeAfterBuzz();
  }

  _resumeAfterBuzz() {
    const r = this.resume;
    this.resume = null;
    const now = this.clock.now();
    if (this.pauseStart != null) this.pausedMs += (r && r.kind === 'clip' ? now + LEAD_MS : now) - this.pauseStart;
    this.pauseStart = null;
    if (this._eligibleBuzzers().length === 0) return this._endTierSoon();
    if (r && r.kind === 'clip') this._playClip();
    else this._openWindow(r ? r.ms : this.settings.windowMs);
  }

  _stages() {
    return stagesFor(this.settings.stages);
  }

  _teamPlay() {
    return this.settings.playMode !== 'versus' || this.settings.teams > 0;
  }

  _teams() {
    const names = this.settings.teamNames;
    if (this.settings.playMode === 'coop') return [{ ...GROUP_TEAM, name: names[0] || this.labels.group }];
    if (this.settings.playMode === 'cpu') return [{ ...GROUP_TEAM, name: names[0] || this.labels.you }, CPU_TEAM];
    return TEAMS.slice(0, this.settings.teams).map((t, i) => ({ ...t, name: names[i] || this.labels.teams[i] }));
  }

  /** Team for a new human player: the smallest versus team, or the single human side. */
  _smallestTeam() {
    if (this.settings.playMode !== 'versus') return GROUP_TEAM.id;
    const teams = this._teams();
    const size = (t) => [...this.players.values()].filter((p) => p.team === t.id).length;
    return teams.reduce((a, b) => (size(b) < size(a) ? b : a)).id;
  }

  _syncBots() {
    const wanted = this.settings.playMode === 'cpu' ? this.settings.cpuCount : 0;
    const bots = [...this.players.values()].filter((p) => p.bot);
    bots.slice(wanted).forEach((b) => this.players.delete(b.id));
    for (let i = 0; i < wanted; i++) {
      const id = `cpu-${i + 1}`;
      const level = LEVELS[this.settings.cpuLevel];
      const name = `🤖 CPU ${level.name}${wanted > 1 ? ` ${i + 1}` : ''}`;
      const bot = this.players.get(id) || { id, token: null, score: 0, connected: true, bot: true, color: CPU_TEAM.color };
      Object.assign(bot, { name, level: this.settings.cpuLevel, team: CPU_TEAM.id });
      this.players.set(id, bot);
    }
  }

  _eligibleBuzzers() {
    return [...this.players.values()].filter((p) => p.connected && !this.lockouts.has(p.id));
  }

  _reveal(winner) {
    this._clearTimer();
    this._stopMedia();
    this.phase = 'reveal';
    this.result = {
      winner, title: this.track.title, director: (this.track.director || []).slice(0, 3).join(', '), cast: castLine(this.track), year: this.track.year, kind: this.track.kind,
      originalTitle: this.track.originalTitle !== this.track.title ? this.track.originalTitle : null,
    };
    this.history.push({ trackId: this.track.id, winner: winner && winner.id, tier: this.tier });
    if (this.rec) {
      this.rec.round({
        round: this.roundIndex, trackId: this.track.id, title: this.track.title, cast: castLine(this.track), year: this.track.year,
        solved: !!winner, tier: winner ? this.tier : null, by: winner ? winner.id : null, team: winner ? winner.team : null,
        points: winner ? winner.points : 0, bonusPoints: winner ? winner.bonusPoints : 0,
        bonusMax: this._bonusQuestions().reduce((n, q) => n + q.points * q.need, 0),
      });
    }
    const autoNext = this.settings.revealMs && !this.settings.judge; // a judge always moves on by hand
    this.deadline = autoNext ? this.clock.now() + this.settings.revealMs : null;
    // Celebrate with the famous scene on the big screen.
    this._emitPlay('reveal', lengthFor('reveal'), 0, this.clock.now() + LEAD_MS);
    this._changed();
    if (autoNext) this._setTimer(this.settings.revealMs, () => this.next());
  }

  _stopMedia() {
    if (this.track) this._emitMedia({ action: 'stop' });
    this.playing = null;
  }

  _clipFor(stageKey) {
    return this.track && clipFor(this.track, stageKey);
  }

  /**
   * What the big screen needs to play a clip. Files get a one-time URL, so the
   * file name (which gives the answer away) never shows up anywhere.
   */
  _media(clip) {
    if (clip.type === 'youtube') return { type: 'youtube', videoId: clip.videoId };
    return { type: 'file', url: `/media/${this.code}/${this.clipToken}/${clip.name}` };
  }

  /** Let the big screen buffer this title's clips before they're needed. */
  _preload() {
    const items = [];
    for (const def of this._stages()) {
      const clip = def.kind === 'visual' ? null : this._clipFor(def.key);
      if (clip) items.push({ stage: def.key, slot: slotFor(def.key), media: this._media(clip), from: clip.at });
    }
    this._emitMedia({ action: 'preload', items });
  }

  _emitPlay(stage, length, offset, startAt) {
    const clip = this._clipFor(stage);
    if (!clip) return;
    this._emitMedia({
      action: 'play', stage, slot: slotFor(stage), media: this._media(clip),
      from: clip.at, to: clip.at + length, offset, startAt,
      show: stage !== 'music', muted: stage === 'scene', zoom: clip.zoom,
    });
  }

  _emitMedia(cmd) {
    this.emit('media', { id: ++this.mediaSeq, ...cmd });
  }

  /**
   * The big screen couldn't play a clip (video removed, blocked in this
   * country, no internet). Move on instead of leaving everyone staring at a
   * black screen.
   */
  clipFailed(id) {
    // Slow connections report late, when the buzz window is already open.
    if (!['playing', 'window'].includes(this.phase) || !this.clip || id !== this.mediaSeq) return null;
    const { stage } = this.clip;
    const clip = this._clipFor(stage);
    this._clipMissing();
    return { title: this.track.title, stage, clip };
  }

  _clipMissing() {
    this._clearTimer();
    this._stopMedia();
    this.brokenClips.add(this.tier);
    this.phase = 'window';
    this.deadline = this.clock.now() + 2000;
    this._changed();
    this._setTimer(2000, () => this._endTier());
  }

  _setTimer(ms, fn) {
    this._clearTimer();
    this.timer = this.clock.setTimeout(() => { this.timer = null; fn(); }, Math.max(0, ms));
  }

  _clearTimer() {
    if (this.timer) this.clock.clearTimeout(this.timer);
    this.timer = null;
  }

  _changed() {
    this.emit('state');
  }

  /**
   * State as seen by a client. The answer only leaves the server at reveal time
   * (except on the judge's phone).
   * @param {'host'|'judge'|'player'} role
   */
  view(role) {
    const asHost = role === 'host';
    const asJudge = role === 'judge';
    const players = [...this.players.values()]
      .map(({ id, name, color, score, connected, team, bot }) => ({ id, name, color, score, connected, bot: !!bot, team: this._teamPlay() ? team : null, locked: this.lockouts.has(id) }))
      .sort((a, b) => b.score - a.score);
    const teams = this._teamPlay()
      ? this._teams().map((t) => {
        const members = players.filter((p) => p.team === t.id);
        return { ...t, score: this.teamScores[t.id] || 0, members: members.map((m) => m.id), locked: members.length > 0 && members.every((m) => m.locked) };
      }).sort((a, b) => b.score - a.score)
      : null;
    const v = {
      code: this.code,
      phase: this.phase,
      settings: this.settings,
      round: this.roundIndex + 1,
      rounds: this.queue.length,
      tier: this.tier,
      tiers: this._stages().map((t, i) => ({ key: t.key, kind: t.kind, points: this.settings.points[i] })),
      points: this.tier >= 0 ? this.settings.points[this.tier] : this.settings.points[0],
      revealed: this.revealed,
      clipBroken: this.brokenClips.has(this.tier),
      deadline: this.deadline,
      guesser: this.guesser,
      lastWrong: this.lastWrong,
      lastGuess: asHost || asJudge || (!this.settings.judge && this.settings.guessMode !== 'host') ? this.lastGuess : null,
      bonus: this.phase === 'bonus' ? this.bonus : null,
      result: this.phase === 'reveal' ? this.result : null,
      players,
      teams,
      ready: this.phase === 'cue' ? [...this.ready] : [],
      judge: this.judgeInfo,
      // Live match numbers after each title; the full summary (awards etc.) at game over.
      summary: this.phase === 'gameover' ? this.summary : this.phase === 'reveal' && this.rec ? this._summarize() : null,
    };
    if (role === 'host') v.judgeToken = this.judgeToken;
    // The judge sees the answer sheet for the whole round.
    if (asJudge && this.track) {
      const t = this.track;
      v.answer = {
        title: t.title, originalTitle: t.originalTitle !== t.title ? t.originalTitle : null, kind: t.kind,
        director: t.director || [], cast: t.cast || [], characters: t.characters || [], year: t.year, aliases: t.aliases || [], tags: t.tags || [], notes: t.notes || null,
        text: textClue(t, this.lang),
        picture: pictureClue(t, (n) => `/clue/${this.code}/${this.mediaToken}/${n}?t=${this.judgeToken}`, () => 0.42),
      };
      v.guessDetail = this.lastGuess;
    }
    if (asHost) {
      const count = (o) => this._eligibleTracks(o).length;
      v.trackCount = count();
      v.kindCounts = { movie: count({ kind: 'movie' }), series: count({ kind: 'series', oscar: false }), all: count({ kind: 'all' }) };
    }
    return v;
  }
}

// The soundtrack has its own player, so the video can buffer meanwhile.
const slotFor = (stage) => (stage === 'music' ? 'music' : 'video');

function castLine(track) {
  const actors = track.cast || [];
  return (actors.length ? actors : track.characters || []).slice(0, 3).join(', ');
}

function cleanName(n) {
  return String(n || '').replace(/[<>]/g, '').trim().slice(0, 20);
}

function shuffle(arr, rand) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

module.exports = { Room, DEFAULT_SETTINGS, TEAMS, LEVELS, TIE_WINDOW_MS, LEAD_MS, MAX_TAP_COMP_MS };
