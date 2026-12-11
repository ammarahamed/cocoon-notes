/* The languages people can pick, grouped for the menus. The codes match
   LANG_MODES and WORLD_LANGS in src/shared/_notetaker_prompts.js
   (npm run check makes sure they stay the same). */
export const LANG_GROUPS = [
  ['Sri Lanka', { mix: 'Mixed (Sinhala, Tamil, English)', si: 'Sinhala · සිංහල', ta: 'Tamil · தமிழ்', en: 'English' }],
  ['Any language', { any: 'Any language (it works it out)' }],
  ['South Asia', { hi: 'Hindi · हिन्दी', ur: 'Urdu · اردو', bn: 'Bengali · বাংলা', ml: 'Malayalam · മലയാളം', te: 'Telugu · తెలుగు', kn: 'Kannada · ಕನ್ನಡ', mr: 'Marathi · मराठी', gu: 'Gujarati · ગુજરાતી', pa: 'Punjabi · ਪੰਜਾਬੀ', ne: 'Nepali · नेपाली' }],
  ['Middle East', { ar: 'Arabic · العربية', fa: 'Persian · فارسی', tr: 'Turkish · Türkçe' }],
  ['East Asia', { zh: 'Chinese · 中文', ja: 'Japanese · 日本語', ko: 'Korean · 한국어' }],
  ['Europe', { es: 'Spanish · Español', fr: 'French · Français', de: 'German · Deutsch', pt: 'Portuguese · Português', it: 'Italian · Italiano', nl: 'Dutch · Nederlands', ru: 'Russian · Русский', uk: 'Ukrainian · Українська', pl: 'Polish · Polski', sv: 'Swedish · Svenska' }],
  ['Southeast Asia and Africa', { id: 'Indonesian · Bahasa Indonesia', ms: 'Malay · Bahasa Melayu', th: 'Thai · ไทย', vi: 'Vietnamese · Tiếng Việt', tl: 'Filipino · Tagalog', sw: 'Swahili · Kiswahili' }],
];
export const LANG_NAMES = Object.assign({}, ...LANG_GROUPS.map((g) => g[1]));
/* Short names for the meeting panel's small menu. */
export const shortName = (code) => code === 'mix' ? 'Mixed' : code === 'any' ? 'Any' : code === 'en' ? 'English'
  : (LANG_NAMES[code] || code).includes(' · ') ? LANG_NAMES[code].split(' · ')[1] : LANG_NAMES[code] || code;

/* Fill a <select> with groups. skip: codes to leave out; first: extra
   options before the groups, e.g. { auto: 'Same as meetings' }. */
export function fillLangSelect(sel, { value, skip = [], first = {}, short = false } = {}) {
  sel.innerHTML = '';
  for (const [v, label] of Object.entries(first)) sel.append(new Option(label, v));
  for (const [title, langs] of LANG_GROUPS) {
    const codes = Object.keys(langs).filter((c) => !skip.includes(c));
    if (!codes.length) continue;
    const g = document.createElement('optgroup');
    g.label = title;
    for (const c of codes) g.append(new Option(short ? shortName(c) : langs[c], c));
    sel.append(g);
  }
  if (value != null) sel.value = value;
  return sel;
}
