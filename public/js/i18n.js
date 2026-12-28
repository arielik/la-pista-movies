// Tiny gettext-style translation: the English text is the key, Spanish lives in
// /i18n/es.json. The language is chosen when the server starts (see /api/info).
// Missing translations fall back to English, so nothing ever renders blank.

let lang = 'es';
let dict = {};
let info = null;

export async function initI18n() {
  try {
    info = await fetch('/api/info').then((r) => r.json());
    lang = info.lang || 'es';
    if (lang !== 'en') dict = await fetch(`/i18n/${lang}.json`).then((r) => r.json());
  } catch { /* offline preview: keep English */ }
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
  document.title = t(document.title);
  return info;
}

/** t('Title {n} of {total}', { n: 1, total: 10 }) */
export function t(key, vars = {}) {
  const s = dict[key] || key;
  return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? `{${k}}`));
}

export const getLang = () => lang;
export const serverInfo = () => info;
