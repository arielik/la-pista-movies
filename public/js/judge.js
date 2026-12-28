import { Net, $, h, countdown } from './net.js';
import { initI18n, t } from './i18n.js';
import { createJudgeDesk } from './judge-desk.js';

// The judge's phone: answer sheet, round pacing, rulings, awards and score fixes.

const params = new URLSearchParams(location.search);
const room = (params.get('room') || '').toUpperCase();
const token = params.get('t') || '';
let state = null;

const net = new Net(onMessage, (on) => $('#net').classList.toggle('on', on));
const send = (type, extra = {}) => net.send({ type, ...extra });

await initI18n();

const desk = createJudgeDesk({ now: $('#now'), sheet: $('#sheet'), award: $('#award'), scores: $('#scores'), footer: $('#footer') }, send);

try { $('#name').value = localStorage.getItem('pista.judgeName') || ''; } catch { /* private mode */ }
$('#joinBtn').addEventListener('click', join);
$('#name').addEventListener('keydown', (e) => e.key === 'Enter' && join());
if (!room || !token) $('#joinErr').textContent = t('Open this page from the judge QR code on the big screen.');

function join() {
  if (!room || !token) return;
  net.stopped = false;
  const name = $('#name').value.trim() || t('Judge');
  try { localStorage.setItem('pista.judgeName', name); } catch { /* private mode */ }
  let seat = null;
  try { seat = localStorage.getItem(`pista.judgeSeat.${room}`); } catch { /* private mode */ }
  net.connect({ type: 'hello', role: 'judge', room, token, name, seat });
}

function onMessage(m) {
  if (m.type === 'error') {
    // Refused (seat taken, link revoked, judge moved to the main computer): stop retrying.
    net.stop();
    $('#desk').classList.add('hidden');
    $('#join').classList.remove('hidden');
    $('#joinErr').textContent = m.error;
    return toast(m.error);
  }
  if (m.type === 'welcome') {
    try { localStorage.setItem(`pista.judgeSeat.${room}`, m.seat); } catch { /* private mode */ }
    net.hello.seat = m.seat; // reconnects keep the seat
    $('#join').classList.add('hidden');
    $('#desk').classList.remove('hidden');
    $('#judgeName').textContent = $('#name').value.trim() || t('Judge');
    return;
  }
  if (m.type === 'state') {
    state = m.state;
    render();
  }
}

function render() {
  const s = state;
  $('#roundInfo').textContent = s.rounds && s.phase !== 'lobby'
    ? `${t('Title {n}/{total}', { n: s.round, total: s.rounds })} · ${t('Room {code}', { code: s.code })}`
    : t('Room {code}', { code: s.code });
  desk(s);
}

function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add('hidden'), 3000);
}

countdown($('#timer'), net, () => state);
