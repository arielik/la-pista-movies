// WebSocket connection with auto-reconnect and NTP-style clock sync.
// serverNow() lets every device agree on "when" to start audio and lets the
// server compare buzzer taps by when they happened, not when they arrived.

export class Net {
  constructor(onMessage, onStatus = () => {}) {
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.samples = [];
    this.offset = 0; // serverTime - performance.now()
    this.rtt = null;
    this.hello = null;
    this.ws = null;
    this.retry = 0;
  }

  connect(hello) {
    this.hello = hello;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.onStatus(true);
      this.send(this.hello);
      this._burst();
    };
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.type === 'pong') return this._sample(m);
      this.onMessage(m);
    };
    ws.onclose = () => {
      this.onStatus(false);
      clearInterval(this.pingTimer);
      if (this.stopped) return;
      const wait = Math.min(5000, 300 * 2 ** this.retry++);
      setTimeout(() => this.connect(this.hello), wait);
    };
  }

  /** Stop for good (e.g. the server refused us); no more reconnects. */
  stop() {
    this.stopped = true;
    if (this.ws) this.ws.close();
  }

  send(msg) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  serverNow(localMs = performance.now()) {
    return localMs + this.offset;
  }

  toLocal(serverMs) {
    return serverMs - this.offset;
  }

  _burst() {
    let n = 0;
    const tick = () => {
      this.send({ type: 'ping', t0: performance.now() });
      if (++n < 8) setTimeout(tick, 120);
    };
    tick();
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => this.send({ type: 'ping', t0: performance.now() }), 3000);
  }

  _sample({ t0, ts }) {
    const t1 = performance.now();
    const rtt = t1 - t0;
    this.samples.push({ rtt, offset: ts - (t0 + rtt / 2) });
    if (this.samples.length > 12) this.samples.shift();
    // The lowest-RTT sample has the least queuing noise.
    const best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
    this.offset = best.offset;
    this.rtt = best.rtt;
  }
}

export function $(sel, root = document) {
  return root.querySelector(sel);
}

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}

// Animates a countdown bar towards a server-time deadline.
export function countdown(el, net, getState) {
  let lastDeadline = null;
  let total = 1;
  const loop = () => {
    const s = getState();
    if (s && s.deadline && s.phase !== 'buzzing') {
      const left = Math.max(0, net.toLocal(s.deadline) - performance.now());
      if (s.deadline !== lastDeadline) { lastDeadline = s.deadline; total = left || 1; }
      el.style.transform = `scaleX(${Math.min(1, left / total)})`;
      el.dataset.secs = Math.ceil(left / 1000);
    } else {
      el.style.transform = 'scaleX(0)';
      el.dataset.secs = '';
    }
    requestAnimationFrame(loop);
  };
  loop();
}
