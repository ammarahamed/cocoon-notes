/* The local model library: every model Cocoon Notes can download and run on
 * this computer, with plain-English guidance on what each is good for and who
 * should use it. Shared by the Models screen (home.js) and the speech engine
 * (engine.js), which reads `dtype` and `noLang` from here.
 *
 * Sizes are the download as of December 2026 (Ollama library and Hugging Face
 * file listings). `ram` is the memory we suggest; fitFor() decides from the
 * computer's real memory. Hearing models run inside the app (transformers.js:
 * WebGPU when there is a graphics chip, otherwise the CPU); writing models run
 * in Ollama. */

export const HEAR_MODELS = [
  {
    id: 'onnx-community/whisper-large-v3-turbo', name: 'Whisper Large v3 Turbo', maker: 'OpenAI', gb: 1.6, ram: 16,
    langs: 'multi', tier: 'best', pick: true,
    good: 'The most accurate offline hearing: English and Tamil, plus 97 other languages. Handles accents and people talking fast.',
    who: 'Most people with a recent Mac (M1 or newer) or a PC with a graphics card.',
    note: 'Weak on Sinhala, like every offline model today.',
  },
  {
    id: 'onnx-community/lite-whisper-large-v3-turbo-ONNX', name: 'Lite Whisper Turbo', maker: 'OpenAI, slimmed by Efficient Speech', gb: 1.0, ram: 8,
    langs: 'en', tier: 'best',
    good: 'A trimmed Turbo: about a third smaller and quicker, with nearly the same English accuracy.',
    who: 'English meetings on a laptop that finds Turbo slow.',
    note: 'Its makers tested it on English; use full Turbo for Tamil.',
  },
  {
    id: 'onnx-community/whisper-small', name: 'Whisper Small', maker: 'OpenAI', gb: 0.41, ram: 8,
    langs: 'multi', tier: 'balanced',
    good: 'A good balance of speed and accuracy in many languages.',
    who: 'Older laptops, or anyone short on disk space.',
  },
  {
    id: 'onnx-community/whisper-small.en', name: 'Whisper Small (English)', maker: 'OpenAI', gb: 0.41, ram: 8,
    langs: 'en', tier: 'balanced',
    good: 'English only, so it is noticeably more accurate in English than the same-size multilingual model.',
    who: 'English-only meetings on an 8 GB laptop.',
  },
  {
    id: 'onnx-community/whisper-base', name: 'Whisper Base', maker: 'OpenAI', gb: 0.17, ram: 4,
    langs: 'multi', tier: 'light',
    good: 'Small and quick. Fine for clear speech in a quiet room.',
    who: 'Very old computers. Expect mistakes on names and accents.',
  },
  {
    id: 'onnx-community/whisper-base.en', name: 'Whisper Base (English)', maker: 'OpenAI', gb: 0.17, ram: 4,
    langs: 'en', tier: 'light',
    good: 'Quick English dictation with low memory use.',
    who: 'Dictating short English notes on an old laptop.',
  },
  {
    id: 'onnx-community/whisper-tiny', name: 'Whisper Tiny', maker: 'OpenAI', gb: 0.1, ram: 4,
    langs: 'multi', tier: 'light',
    good: 'The smallest Whisper. Useful for trying offline hearing before a bigger download.',
    who: 'Testing only; too rough for real meetings.',
  },
  {
    id: 'onnx-community/moonshine-base-ONNX', name: 'Moonshine Base', maker: 'Useful Sensors', gb: 0.16, ram: 4,
    langs: 'en', tier: 'light', noLang: true,
    dtype: { webgpu: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, wasm: 'q8' },
    good: 'Built for live dictation: very fast on short phrases, even without a graphics chip.',
    who: 'Hold-to-talk dictation in English on any computer.',
    note: 'Best on short clips; pick Whisper for long meetings.',
  },
  {
    id: 'onnx-community/moonshine-tiny-ONNX', name: 'Moonshine Tiny', maker: 'Useful Sensors', gb: 0.08, ram: 4,
    langs: 'en', tier: 'light', noLang: true,
    dtype: { webgpu: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, wasm: 'q8' },
    good: 'The fastest option. English dictation on almost any machine.',
    who: 'Old or low-power laptops where every second counts.',
    note: 'Best on short clips.',
  },
  {
    id: 'santhosh63/whisper-tamil-medium-web', name: 'Whisper Tamil Medium', maker: 'IIT Madras SPRING Lab (community conversion)', gb: 1.1, ram: 16,
    langs: 'ta', tier: 'best',
    good: 'Whisper retrained on Tamil speech. Clearly better than standard Whisper for pure Tamil.',
    who: 'Tamil meetings that must stay offline.',
    note: 'Tamil only: English words may come out in Tamil script, so Tanglish can read oddly. Use Gemini for mixed speech.',
  },
  {
    id: 'Rexcreater/whisper-small-tamil-onnx', name: 'Whisper Tamil Small', maker: 'IIT Madras SPRING Lab (community conversion)', gb: 0.59, ram: 8,
    langs: 'ta', tier: 'balanced',
    dtype: { webgpu: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, wasm: { encoder_model: 'fp32', decoder_model_merged: 'q4' } },
    good: 'The lighter Tamil-trained Whisper.',
    who: 'Tamil meetings on an 8 GB laptop.',
    note: 'Tamil only.',
  },
];

/* Writing models (Ollama). `vision`: reads the screenshots you take during a
 * meeting. `ctx`: how much text it can read at once (K tokens): a one-hour
 * meeting is about 12K. `fast`: a mixture-of-experts model that only wakes
 * part of itself per word, so it answers quicker than its size suggests. */
export const WRITE_MODELS = [
  /* light: 8 GB computers */
  { id: 'qwen3.5:4b', name: 'Qwen 3.5 4B', maker: 'Alibaba', gb: 3.3, ram: 8, vision: true, ctx: 256, tier: 'light', pick: [0, 12],
    good: 'The best meeting notes you can get on an 8 GB computer.', who: '8 GB Macs and everyday laptops.' },
  { id: 'gemma4:e2b', name: 'Gemma 4 E2B', maker: 'Google', gb: 4.6, ram: 8, vision: true, ctx: 128, tier: 'light',
    good: 'Google’s small model. Follows your template closely.', who: '8 GB machines, when Qwen’s style isn’t to your taste.' },
  { id: 'ministral-3:3b', name: 'Ministral 3 3B', maker: 'Mistral', gb: 3.0, ram: 8, vision: true, ctx: 256, tier: 'light',
    good: 'Small but reads very long transcripts (256K), so whole-day workshops fit.', who: 'Long sessions on a small machine.' },
  { id: 'qwen3.5:2b', name: 'Qwen 3.5 2B', maker: 'Alibaba', gb: 2.7, ram: 8, vision: true, ctx: 256, tier: 'light',
    good: 'Quick tidy-ups and short English calls.', who: 'Older 8 GB laptops that struggle with 4B.' },
  { id: 'granite4.2:3b', name: 'Granite 4.2 3B', maker: 'IBM', gb: 2.2, ram: 8, ctx: 128, tier: 'light',
    good: 'Plain, businesslike summaries. Made for company use; Apache 2.0 licence.', who: 'Teams that need a model their IT department already trusts.' },
  { id: 'nemotron-3-nano:4b', name: 'Nemotron 3 Nano 4B', maker: 'NVIDIA', gb: 2.8, ram: 8, ctx: 256, tier: 'light',
    good: 'Small, quick and good with long transcripts. Runs best on NVIDIA graphics cards.', who: 'Windows PCs with an NVIDIA card.' },
  { id: 'llama3.2:3b', name: 'Llama 3.2 3B', maker: 'Meta', gb: 2.0, ram: 8, ctx: 128, tier: 'light',
    good: 'An older, very steady English writer.', who: 'English-only meetings on old hardware. Qwen 3.5 4B usually writes better.' },
  { id: 'qwen3.5:0.8b', name: 'Qwen 3.5 0.8B', maker: 'Alibaba', gb: 1.0, ram: 4, vision: true, ctx: 256, tier: 'light',
    good: 'Dictation clean-up only. Too small to write good meeting notes.', who: 'Very old machines where nothing else fits.' },

  /* everyday: 16 GB computers */
  { id: 'qwen3.5:9b', name: 'Qwen 3.5 9B', maker: 'Alibaba', gb: 6.6, ram: 16, vision: true, ctx: 256, tier: 'everyday', pick: [12, 24], fav: true,
    good: 'Our default. The best all-rounder at 16 GB: clear notes, and good with mixed languages.', who: 'Most people with a 16 GB Mac or PC.' },
  { id: 'gemma4:12b', name: 'Gemma 4 12B', maker: 'Google', gb: 7.7, ram: 16, vision: true, ctx: 256, tier: 'everyday',
    good: 'The strongest writer that fits in 16 GB, and the best at matching a custom template exactly.', who: 'People who care most about polished writing.' },
  { id: 'gemma4:e4b', name: 'Gemma 4 E4B', maker: 'Google', gb: 6.6, ram: 16, vision: true, ctx: 128, tier: 'everyday',
    good: 'Quick and light for its quality.', who: '16 GB machines that also run heavy apps during calls.' },
  { id: 'ministral-3:8b', name: 'Ministral 3 8B', maker: 'Mistral', gb: 6.0, ram: 16, vision: true, ctx: 256, tier: 'everyday',
    good: 'Tidy, well-structured notes and a very long memory (256K). Strong in European languages.', who: 'Long meetings and multi-hour workshops.' },
  { id: 'lfm2.5', name: 'LFM 2.5 8B', maker: 'Liquid AI', gb: 5.2, ram: 16, ctx: 125, tier: 'everyday', fast: true,
    good: 'The fastest model at this size: notes in seconds. Less polished writing.', who: 'People who want speed over polish.' },
  { id: 'ministral-3:14b', name: 'Ministral 3 14B', maker: 'Mistral', gb: 9.1, ram: 24, vision: true, ctx: 256, tier: 'everyday',
    good: 'A step up in reasoning from the 8B, with the same long memory.', who: '24 GB machines, or 16 GB with nothing else open.' },
  { id: 'gpt-oss:20b', name: 'gpt-oss 20B', maker: 'OpenAI', gb: 14, ram: 24, ctx: 128, tier: 'everyday', pick: [24, 32],
    good: 'Thinks before it writes, so it is the best at decisions, owners and deadlines. Text only.', who: '24 GB+ machines where action items matter most.' },

  /* pro: 32 GB computers */
  { id: 'qwen3.5:27b', name: 'Qwen 3.5 27B', maker: 'Alibaba', gb: 17, ram: 32, vision: true, ctx: 256, tier: 'pro', pick: [32, 48],
    good: 'Close to cloud quality. Our pick for mixed-language meetings when you must stay offline.', who: '32 GB Macs (M-series Pro or Max) and workstations.' },
  { id: 'gemma4:26b', name: 'Gemma 4 26B', maker: 'Google', gb: 16, ram: 32, vision: true, ctx: 256, tier: 'pro', fast: true,
    good: 'Big-model quality at small-model speed: only 4B of it works on each word.', who: '32 GB machines that want quick answers in the panel.' },
  { id: 'gemma4:31b', name: 'Gemma 4 31B', maker: 'Google', gb: 19, ram: 32, vision: true, ctx: 256, tier: 'pro',
    good: 'Google’s best open model. Excellent writing and template-following.', who: '32 GB+ machines; slower than the 26B.' },
  { id: 'qwen3.6:27b', name: 'Qwen 3.6 27B', maker: 'Alibaba', gb: 17, ram: 32, vision: true, ctx: 256, tier: 'pro',
    good: 'The newest Qwen. Sharper reasoning; notes are similar to Qwen 3.5 27B.', who: 'People who also use it for other work in Ollama.' },
  { id: 'muse-glimmer', name: 'Muse Glimmer 30B', maker: 'Meta', gb: 18, ram: 32, vision: true, ctx: 128, tier: 'pro',
    good: 'Meta’s newest open model, built to run all day on one machine. Apache 2.0 licence.', who: '32 GB machines that keep a model loaded all day.' },
  { id: 'inkling-2-mini', name: 'Inkling 2 Mini', maker: 'Thinking Machines', gb: 19, ram: 32, vision: true, ctx: 1000, tier: 'pro', fast: true,
    good: 'Reads up to a million tokens at once: a full conference day fits in one go.', who: 'Very long recordings, such as all-day workshops.' },
  { id: 'qwen3.5:35b', name: 'Qwen 3.5 35B', maker: 'Alibaba', gb: 22, ram: 48, vision: true, ctx: 256, tier: 'pro', fast: true, pick: [48, 96],
    good: 'Fast for its size (3B active) with notes better than the 27B.', who: '48 GB+ machines.' },

  /* workstation: 96 GB+ */
  { id: 'gpt-oss:120b', name: 'gpt-oss 120B', maker: 'OpenAI', gb: 65, ram: 96, ctx: 128, tier: 'workstation', fast: true, pick: [96, 1e9],
    good: 'Near the best cloud models for reasoning, on your own machine. Text only.', who: 'Mac Studio or workstations with 96 GB+.' },
  { id: 'qwen3.5:122b', name: 'Qwen 3.5 122B', maker: 'Alibaba', gb: 81, ram: 128, vision: true, ctx: 256, tier: 'workstation', fast: true,
    good: 'The largest Qwen 3.5: the best offline quality for mixed-language meetings.', who: '128 GB machines.' },
  { id: 'mistral-medium-3.5', name: 'Mistral Medium 3.5', maker: 'Mistral', gb: 80, ram: 128, vision: true, ctx: 256, tier: 'workstation',
    good: 'Mistral’s flagship: careful instructions, reasoning and writing in one model.', who: '128 GB machines in privacy-first organisations.' },
];

export const TIERS = {
  hear: { best: 'Most accurate', balanced: 'Balanced', light: 'Light and fast' },
  write: { light: 'Light: for 8 GB computers', everyday: 'Everyday: for 16–24 GB', pro: 'Pro: for 32–48 GB', workstation: 'Workstation: 96 GB and up' },
};

/* How well a model of `gb` runs on a computer with `totalGb` of memory.
 * Macs share memory with the graphics chip and let models use about two
 * thirds of it; we leave 1.5 GB for the conversation itself. */
export function fitFor(gb, totalGb) {
  if (!totalGb) return 'unknown';
  const need = gb + 1.5;
  if (need <= totalGb * 0.67) return 'good';
  if (need <= totalGb * 0.9) return 'tight';
  return 'big';
}

export const pickWriter = (totalGb) => WRITE_MODELS.find((m) => m.pick && totalGb >= m.pick[0] && totalGb < m.pick[1]) || WRITE_MODELS[0];
export const pickHearer = (totalGb) => HEAR_MODELS.find((m) => m.id === (totalGb >= 12 ? 'onnx-community/whisper-large-v3-turbo' : 'onnx-community/whisper-small'));
export const hearModel = (id) => HEAR_MODELS.find((m) => m.id === id);

/* The backup offline model to suggest: small enough to download without a
   second thought, good enough to keep a meeting going. English-only
   meetings get an English model; everything else a multilingual one. */
export function pickBackup(totalGb, lang) {
  const big = totalGb >= 16;
  const id = lang === 'en' ? (big ? 'onnx-community/lite-whisper-large-v3-turbo-ONNX' : 'onnx-community/whisper-small.en')
    : (big ? 'onnx-community/whisper-large-v3-turbo' : 'onnx-community/whisper-small');
  return hearModel(id);
}

/* The downloaded model that stands in when the internet drops: the one
   chosen as the backup, else the offline model picked in Models, else any
   downloaded one that can hear this meeting's language. */
export function backupHearer(s, lang) {
  const have = s.whisperDownloaded || [];
  const fits = (id) => {
    const m = hearModel(id);
    if (!m) return true;   // a Hugging Face model you added: trust your pick
    return m.langs === 'multi' || m.langs === lang || (lang === 'any' && m.langs === 'multi');
  };
  const id = [s.backupHear, s.whisperModel, ...have].find((x) => x && have.includes(x) && fits(x));
  if (!id) return null;
  const m = hearModel(id);
  return { id, name: m ? m.name : id.split('/').pop() };
}
