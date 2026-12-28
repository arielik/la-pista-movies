// Thin wrapper over the browser's Web Speech API (Chrome/Android, Safari/iOS).
// Free and built in; needs a secure page (our https:// LAN port) and, in Chrome,
// internet access because recognition runs on Google's servers.

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export function voiceSupport() {
  if (!Recognition) return { ok: false, reason: 'This browser has no speech recognition. Try Chrome (Android) or Safari (iPhone).' };
  if (!window.isSecureContext) return { ok: false, reason: 'Voice needs the secure link (https://…) shown on the big screen.' };
  return { ok: true };
}

/**
 * Listen for one short phrase.
 * @returns {{ promise: Promise<{text: string, alternatives: string[]}>, stop: () => void }}
 */
export function listen(lang, onInterim = () => {}) {
  const rec = new Recognition();
  rec.lang = lang || 'es-ES';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 5;
  const promise = new Promise((resolve, reject) => {
    let final = null;
    rec.onresult = (e) => {
      const results = [...e.results];
      const text = results.map((r) => r[0].transcript).join(' ').trim();
      const last = results[results.length - 1];
      if (last.isFinal) {
        // Alternatives of the last segment, prefixed with the earlier segments' best guess.
        const head = results.slice(0, -1).map((r) => r[0].transcript).join(' ');
        final = { text, alternatives: [...last].map((a) => `${head} ${a.transcript}`.trim()) };
      } else {
        onInterim(text);
      }
    };
    rec.onerror = (e) => reject(new Error(e.error === 'not-allowed' ? 'Microphone permission denied' : e.error));
    rec.onend = () => (final ? resolve(final) : reject(new Error('no-speech')));
  });
  rec.start();
  return { promise, stop: () => { try { rec.stop(); } catch { /* already stopped */ } } };
}
