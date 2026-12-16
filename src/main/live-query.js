/* The live words address's settings for one meeting language. No imports,
   so the tests can load it. */
/* The Sri Lankan mix: left to pick from all its languages, the model takes
   Sinhala for Hindi or Arabic now and then, so it is told the three that
   are spoken (Sinhala first; English and Tamil too). `loose` drops that
   list if the service refuses it; `plain` drops every language option. */
const MIX_LANGS = { main: 'si', also: ['en', 'ta'] };
export function query(token, model, lang, plain, loose) {
  const q = new URLSearchParams({
    model_id: model, token, audio_format: 'pcm_16000', commit_strategy: 'vad',
    vad_silence_threshold_secs: '0.6', include_timestamps: 'true',
  });
  if (!plain) {
    if (!lang || lang === 'mix' || lang === 'any') q.set('multilang_mode', 'true');
    if (lang === 'mix' && !loose) {
      q.set('language_code', MIX_LANGS.main);
      for (const l of MIX_LANGS.also) q.append('secondary_languages', l);
    } else if (lang !== 'mix' && lang !== 'any' && /^[a-z]{2,3}$/.test(lang || '')) q.set('language_code', lang);
  }
  return q.toString();
}
