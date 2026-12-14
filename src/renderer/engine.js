/* Runs Whisper on this computer with transformers.js: WebGPU when the
 * machine has it, otherwise WebAssembly. Models download once from Hugging
 * Face and are kept in this app's cache; after that it works offline. */
import { pipeline, env, AutoFeatureExtractor, AutoModelForAudioFrameClassification, AutoModel } from '../vendor/transformers.min.js';
import { hearModel } from '../shared/local-models.js';

const api = window.cocoon;
env.allowLocalModels = false;
env.useBrowserCache = true;
env.backends.onnx.wasm.wasmPaths = new URL('../vendor/', location.href).href;

/* Whisper's own names for the languages Cocoon Notes offers. */
const LANG = {
  si: 'sinhala', ta: 'tamil', en: 'english', hi: 'hindi', ur: 'urdu', bn: 'bengali', ml: 'malayalam', te: 'telugu', kn: 'kannada', mr: 'marathi',
  gu: 'gujarati', pa: 'punjabi', ne: 'nepali', ar: 'arabic', fa: 'persian', tr: 'turkish', zh: 'chinese', ja: 'japanese', ko: 'korean',
  es: 'spanish', fr: 'french', de: 'german', pt: 'portuguese', it: 'italian', nl: 'dutch', ru: 'russian', uk: 'ukrainian', pl: 'polish',
  sv: 'swedish', id: 'indonesian', ms: 'malay', th: 'thai', vi: 'vietnamese', tl: 'tagalog', sw: 'swahili',
};
const loaded = new Map();
let gpu = null;

async function hasGpu() {
  if (gpu !== null) return gpu;
  try { gpu = !!(navigator.gpu && await navigator.gpu.requestAdapter()); } catch { gpu = false; }
  return gpu;
}

/* A model from the catalog, or one added from Hugging Face, which main
   checked and sends along (its files and whether it takes a language). */
const about = (model, info) => info || hearModel(model) || {};

async function load(model, info) {
  if (loaded.has(model)) return loaded.get(model);
  const webgpu = await hasGpu();
  const progress = (p) => {
    if (p.status === 'progress' || p.status === 'download' || p.status === 'done') {
      api.engine.progress({ model, status: p.status, file: p.file, loaded: p.loaded || 0, total: p.total || 0, progress: p.progress || 0 });
    }
  };
  const m = about(model, info);
  /* Big models keep their weights in separate .onnx_data files. */
  const make = (device, dtype) => pipeline('automatic-speech-recognition', model, {
    device, dtype, progress_callback: progress,
    ...(m.ext && m.ext[device] && Object.keys(m.ext[device]).length ? { use_external_data_format: m.ext[device] } : {}),
  });
  /* Most models ship every precision; a few community ones ship only some,
     so the catalog (or the check of an added model) says which files to
     fetch on each device. */
  const d = m.dtype || {};
  const gpuType = d.webgpu || { encoder_model: 'fp16', decoder_model_merged: 'q4' };
  const cpuType = d.wasm || 'q8';
  const p = (webgpu
    ? make('webgpu', gpuType).catch(() => make('wasm', cpuType))
    : make('wasm', cpuType));
  loaded.set(model, p);
  try { return await p; } catch (e) { loaded.delete(model); throw e; }
}

function decodeWav(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 12, data = null, rate = 16000, bits = 16, ch = 1;
  while (o + 8 <= v.byteLength) {
    const id = String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
    const size = v.getUint32(o + 4, true);
    if (id === 'fmt ') { ch = v.getUint16(o + 10, true); rate = v.getUint32(o + 12, true); bits = v.getUint16(o + 22, true); }
    if (id === 'data') { data = [o + 8, size]; break; }
    o += 8 + size + (size % 2);
  }
  if (!data || bits !== 16) throw new Error('Unsupported audio');
  const n = Math.floor(data[1] / 2 / ch);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = v.getInt16(data[0] + i * 2 * ch, true) / 32768;
  if (rate === 16000) return out;
  const r = rate / 16000, m = Math.floor(n / r), res = new Float32Array(m);
  for (let i = 0; i < m; i++) res[i] = out[Math.floor(i * r)];
  return res;
}

async function hear({ model, info: given, wav, lang }) {
  const asr = await load(model, given);
  const audio = decodeWav(wav);
  const info = about(model, given);
  /* Moonshine reads a clip whole and takes no language; Whisper models work
     in 30-second windows and accept a language unless they are English-only. */
  /* transformers.js gives Moonshine 6 tokens per whole second, which cuts
     the last words off short clips; allow 8 a second plus a margin. */
  const opts = info.noLang ? { max_new_tokens: Math.ceil((audio.length / 16000) * 8) + 8 } : { chunk_length_s: 30, stride_length_s: 5, task: 'transcribe' };
  /* A model trained on one language (say a Sinhala fine-tune) is told that
     language when the meeting is set to the mix or to any language. */
  const language = LANG[lang] || (info.custom && LANG[info.langs]);
  if (!info.noLang && info.langs !== 'en' && !/\.en$/.test(model) && language) opts.language = language;
  const out = await asr(audio, opts);
  let text = String((out && out.text) || '').trim();
  /* wav2vec2-style models spell in capitals with no punctuation: make it
     read like a sentence. */
  if (info.kind === 'ctc' && text && text === text.toUpperCase()) {
    text = text.toLowerCase().replace(/\bi\b/g, 'I').replace(/\bi'(m|d|ll|ve)\b/g, "I'$1");
    text = text.charAt(0).toUpperCase() + text.slice(1);
  }
  return text;
}

/* ── Telling voices apart ──
   Two small models, 33 MB together, the ones pyannote's own diarization
   uses: a segmentation model that marks, every 17 ms, whether nobody, one of
   up to three people, or two at once are talking; and WeSpeaker, which turns
   a stretch of one person's speech into a 256-number voice fingerprint.
   Both run on the CPU in well under a second for a 20 s clip. Fingerprints
   are numbers, not audio, and never leave this computer. */
const SEG = 'onnx-community/pyannote-segmentation-3.0';
const EMB = 'onnx-community/wespeaker-voxceleb-resnet34-LM';
let voiceP = null;
function voiceModels() {
  if (voiceP) return voiceP;
  const progress = (p) => {
    if (p.status === 'progress' || p.status === 'download' || p.status === 'done') {
      api.engine.progress({ model: 'voice', status: p.status, file: p.file, loaded: p.loaded || 0, total: p.total || 0, progress: p.progress || 0 });
    }
  };
  const o = { device: 'wasm', dtype: 'fp32', progress_callback: progress };
  voiceP = Promise.all([
    AutoFeatureExtractor.from_pretrained(SEG, o), AutoModelForAudioFrameClassification.from_pretrained(SEG, o),
    AutoFeatureExtractor.from_pretrained(EMB, o), AutoModel.from_pretrained(EMB, o),
  ]).then(([segFx, seg, embFx, emb]) => ({ segFx, seg, embFx, emb }));
  voiceP.catch(() => { voiceP = null; });
  return voiceP;
}

/* Powerset classes → who is talking: 0 nobody, 1-3 one person, 4-6 two at once. */
const WHO = [[], [1], [2], [3], [1, 2], [1, 3], [2, 3]];

async function fingerprint(m, pcm) {
  const out = await m.emb(await m.embFx(pcm));
  const t = out.embeddings || out.last_hidden_state || Object.values(out)[0];
  const v = Array.from(t.data);
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

/* → { turns: [{ start, end, spk, emb }] }
   Turns are runs where exactly one person talks; overlaps and gaps split
   them. Each turn of 0.8 s or more gets its own fingerprint: the
   segmentation model finds the change of speaker reliably, but its own
   "speaker 1/2/3" labels sometimes give two similar voices the same number,
   so who is who is left to the fingerprints. Shorter turns carry no
   fingerprint and are joined to a neighbour by the panel. */
async function voice({ pcm }) {
  const m = await voiceModels();
  pcm = pcm instanceof Float32Array ? pcm : new Float32Array(pcm);
  const { logits } = await m.seg(await m.segFx(pcm));
  const segs = m.segFx.post_process_speaker_diarization(logits, pcm.length)[0];
  let turns = [];
  for (const s of segs) {
    const who = WHO[s.id] || [];
    if (who.length !== 1) continue;
    const last = turns[turns.length - 1];
    if (last && last.spk === who[0] && s.start - last.end < 0.5) last.end = s.end;
    else turns.push({ spk: who[0], start: s.start, end: s.end });
  }
  turns = turns.filter((t) => t.end - t.start >= 0.25);
  const out = [];
  for (const t of turns) {
    const a = Math.max(0, Math.floor(t.start * 16000)), b = Math.min(pcm.length, Math.ceil(t.end * 16000));
    const r2 = (x) => Math.round(x * 100) / 100;
    out.push({ start: r2(t.start), end: r2(t.end), spk: t.spk, emb: t.end - t.start >= 0.8 ? await fingerprint(m, pcm.slice(a, Math.min(b, a + 20 * 16000))) : null });
  }
  return { turns: out };
}

async function remove({ model }) {
  loaded.delete(model);
  try {
    const cache = await caches.open('transformers-cache');
    for (const req of await cache.keys()) if (req.url.includes('/' + model + '/')) await cache.delete(req);
  } catch { /* nothing cached */ }
  return true;
}

/* One call at a time per model: an inference session must not run twice at
   once (a live meeting's two tracks, or an import hearing two clips). The
   speech model and the voice models have separate lines, so they overlap. */
const lines = new Map();
api.engine.onCall((msg) => {
  const k = msg.type === 'voice' || msg.type === 'voiceLoad' ? 'voice' : 'speech';
  const next = (lines.get(k) || Promise.resolve()).then(() => run(msg));
  lines.set(k, next);
});
async function run(msg) {
  try {
    let result;
    if (msg.type === 'load') { await load(msg.model, msg.info); result = { gpu: await hasGpu() }; }
    else if (msg.type === 'hear') result = await hear(msg);
    else if (msg.type === 'remove') result = await remove(msg);
    else if (msg.type === 'voice') result = await voice(msg);
    else if (msg.type === 'voiceLoad') { await voiceModels(); result = true; }
    else throw new Error('unknown call ' + msg.type);
    api.engine.reply({ id: msg.id, ok: true, result });
  } catch (e) {
    api.engine.reply({ id: msg.id, ok: false, error: String(e && e.message || e) });
  }
}
api.engine.ready();
