/* Sinhala, Tamil and the Sri Lankan mix are written in three scripts:
   Sinhala, Tamil and English letters. A line in Devanagari, Arabic or any
   other script was misheard: the live model took Sinhala for Hindi, say.
   Such a line is heard again with the careful pass before it's kept. */

export const SRI_LANKAN = new Set(['si', 'ta', 'mix']);
const OWN = /[\p{Script=Latin}\p{Script=Sinhala}\p{Script=Tamil}]/u;

/** True when most letters of `text` are in a script nobody in a `lang`
    meeting writes in. Even one such letter is enough on its own: "अ…". */
export function offScript(text, lang) {
  if (!SRI_LANKAN.has(lang)) return false;
  const letters = String(text || '').match(/\p{L}/gu) || [];
  if (!letters.length) return false;
  const own = letters.filter((c) => OWN.test(c)).length;
  return own / letters.length < 0.7;
}

/* The live model's language codes that belong in such a meeting
   (ISO 639-1 or 639-3; empty means it didn't say). */
const LANGS = new Set(['si', 'sin', 'ta', 'tam', 'en', 'eng']);
export const offLanguage = (code, lang) => SRI_LANKAN.has(lang) && !!code && !LANGS.has(String(code).toLowerCase().split(/[-_]/)[0]);
