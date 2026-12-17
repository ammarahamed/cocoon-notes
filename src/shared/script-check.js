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

/* English written in Tamil or Sinhala letters ("ரைட்" for right, "ඕකේ" for
   okay): the live model took English for Tamil, or a speaker's accent for
   it. Our transcripts keep English in Latin letters, so such a line is
   misheard too. Tamil words never end on a hard consonant (க், ட், ப் …)
   and English ones do all the time; ஃப / ෆ spell an "f"; and a short list
   catches the little words ("த" the, "டு" to). Sinhala words do end on
   ක්, ත්, න්, so only its rarer endings count. */
const TA_ENDS = /[கசடதபறஸஷஜஹங]்$/u;
const SI_ENDS = /[ටඩපෆසෂජ]්$/u;
const TA_WORDS = new Set(['த', 'தி', 'அ', 'டு', 'ஐ', 'யூ', 'ஓகே', 'ஓக்கே', 'சோ', 'ஸோ', 'அண்ட்', 'அன்ட்', 'அன்', 'பட்', 'இஸ்', 'இட்', 'இட்ஸ்', 'தட்', 'திஸ்', 'வீ', 'ஹி', 'ஷி', 'தே', 'மை', 'யுவர்', 'வாட்', 'ஹவ்', 'யெஸ்', 'நோ', 'ஹலோ', 'ஹாய்', 'ஹேய்', 'ரைட்', 'லைக்', 'ஜஸ்ட்', 'ஆல்சோ', 'ஈவன்', 'வில்', 'கேன்', 'டோன்ட்', 'ஹேவ்', 'ஆர்', 'ஆஃப்', 'ஃபார்', 'வித்', 'யா', 'யெஸ்']);
const SI_WORDS = new Set(['ඕකේ', 'ඕකෙ', 'සෝ', 'ටු', 'අයි', 'යූ', 'ඇන්ඩ්', 'බට්', 'ඉස්', 'ඉට්', 'ඉට්ස්', 'දැට්', 'දිස්', 'හලෝ', 'හායි', 'රයිට්', 'ලයික්', 'ජස්ට්', 'යෙස්', 'ඕල්සෝ', 'ඊවන්', 'වොට්']);
const TAMIL = /\p{Script=Tamil}/u, SINHALA = /\p{Script=Sinhala}/u;
export function englishInLocalLetters(text, lang) {
  if (!SRI_LANKAN.has(lang)) return false;
  const letters = String(text || '').match(/\p{L}/gu) || [];
  const ta = letters.filter((c) => TAMIL.test(c)).length, si = letters.filter((c) => SINHALA.test(c)).length;
  if (!letters.length || Math.max(ta, si) / letters.length < 0.6) return false;
  const tamil = ta >= si;
  const own = tamil ? TAMIL : SINHALA, ends = tamil ? TA_ENDS : SI_ENDS, list = tamil ? TA_WORDS : SI_WORDS;
  const words = String(text).split(/[\s.,!?;:…"'“”‘’()\-–—]+/u).filter((w) => own.test(w));
  let english = 0, counted = 0;
  for (const w of words) {
    const hit = list.has(w) || ends.test(w) || /ஃ|ෆ/u.test(w);
    if (!hit && [...w.replace(/[\p{M}‍]/gu, '')].length < 2) continue;   // "ஆ", "ம்": too short to tell
    counted++; if (hit) english++;
  }
  return counted > 0 && english / counted >= 0.5;
}
