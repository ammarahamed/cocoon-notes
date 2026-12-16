/* Open models from Hugging Face: search, and a check that a model will run
 * here before anything downloads.
 *
 * Hearing models run inside the app with transformers.js, so a repo needs
 * ONNX files in an onnx/ folder (the layout transformers.js reads) and a
 * speech model type it knows. Writing models run in Ollama, which downloads
 * GGUF files straight from Hugging Face ("hf.co/<repo>:<quant>").
 *
 * Only huggingface.co is ever asked, only for public, ungated repos; nothing
 * about the user or their meetings is sent. */
import { netMessage } from './neterr.js';

const HF = 'https://huggingface.co';
const UA = 'CocoonNotes';
const ID = /^[A-Za-z0-9][\w.-]{0,95}\/[A-Za-z0-9][\w.-]{0,95}$/;
const QUANT = /^[A-Za-z0-9_.-]{1,40}$/;

/* The speech model types the bundled transformers.js (4.3) can run. */
const SEQ2SEQ = new Set(['whisper', 'lite-whisper', 'moonshine', 'cohere_asr']);
const CTC = new Set(['wav2vec2', 'wav2vec2-bert', 'unispeech', 'unispeech-sat', 'hubert', 'parakeet_ctc']);

/* transformers.js file suffix for each precision. */
const SUFFIX = { fp32: '', fp16: '_fp16', q8: '_quantized', int8: '_int8', uint8: '_uint8', q4: '_q4', q4f16: '_q4f16', bnb4: '_bnb4' };
/* What to fetch on each device, best first. The graphics chip wants full or
   half precision for the encoder and a 4-bit decoder; the processor wants
   8-bit everywhere. */
const PREFER = {
  webgpu: {
    encoder_model: ['fp16', 'fp32', 'q4f16', 'q4', 'q8', 'int8', 'uint8', 'bnb4'],
    decoder_model_merged: ['q4', 'q4f16', 'fp16', 'fp32', 'q8', 'int8', 'uint8', 'bnb4'],
    model: ['fp16', 'fp32', 'q4f16', 'q8', 'int8', 'uint8', 'q4', 'bnb4'],
  },
  wasm: {
    encoder_model: ['q8', 'int8', 'uint8', 'fp32', 'q4', 'bnb4', 'fp16'],
    decoder_model_merged: ['q8', 'int8', 'uint8', 'q4', 'fp32', 'bnb4', 'fp16'],
    model: ['q8', 'int8', 'uint8', 'fp32', 'q4', 'bnb4', 'fp16'],
  },
};
const THREE = { sin: 'si', tam: 'ta', eng: 'en', hin: 'hi', urd: 'ur', ben: 'bn', mal: 'ml', tel: 'te', kan: 'kn', mar: 'mr', ara: 'ar', zho: 'zh', jpn: 'ja', kor: 'ko', spa: 'es', fra: 'fr', deu: 'de' };
const GB = 1e9;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export class HfError extends Error {}

/* "user/repo", a huggingface.co or hf.co link, or "hf.co/user/repo:Q4_K_M". */
export function parseId(input) {
  let s = String(input || '').trim();
  s = s.replace(/^https?:\/\//i, '').replace(/^(www\.)?(huggingface\.co|hf\.co)\//i, '');
  let quant = '';
  const colon = s.indexOf(':');
  if (colon > 0) { quant = s.slice(colon + 1); s = s.slice(0, colon); }
  s = s.split(/[?#]/)[0].split('/').slice(0, 2).join('/');
  if (!ID.test(s)) return null;
  return { id: s, quant: QUANT.test(quant) ? quant : '' };
}

async function get(path, { timeout = 15_000, text = false } = {}) {
  let r;
  try {
    r = await fetch(HF + path, { headers: { Accept: text ? '*/*' : 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(timeout) });
  } catch (e) {
    throw new HfError(netMessage(e, 'Hugging Face'));
  }
  if (r.status === 401 || r.status === 403 || r.status === 404) return { missing: true, status: r.status };
  if (!r.ok) throw new HfError('Hugging Face answered ' + r.status + '. Try again in a minute.');
  return text ? r.text() : r.json();
}

const tagValue = (tags, key) => { const t = (tags || []).find((x) => String(x).startsWith(key + ':')); return t ? t.slice(key.length + 1) : ''; };
function langsOf(list) {
  const codes = [...new Set((Array.isArray(list) ? list : list ? [list] : []).map((c) => String(c).toLowerCase()).map((c) => THREE[c] || c).filter((c) => /^[a-z]{2}$/.test(c)))];
  return codes;
}

/* Search: hearing models packaged for transformers.js, or GGUF models for
   Ollama, most downloaded first. */
export async function search(kind, q) {
  const query = String(q || '').trim().slice(0, 80);
  const p = new URLSearchParams({ sort: 'downloads', direction: '-1', limit: '24' });
  if (query) p.set('search', query);
  if (kind === 'hear') { p.set('pipeline_tag', 'automatic-speech-recognition'); p.set('filter', 'transformers.js'); }
  else p.set('filter', 'gguf');
  const list = await get('/api/models?' + p.toString());
  if (!Array.isArray(list)) return [];
  return list.filter((m) => m && ID.test(m.id) && !m.private).map((m) => ({
    id: m.id,
    downloads: m.downloads || 0,
    likes: m.likes || 0,
    licence: tagValue(m.tags, 'license'),
    langs: langsOf((m.tags || []).filter((t) => /^[a-z]{2,3}$/.test(t))).slice(0, 4),
    vision: (m.pipeline_tag || '') === 'image-text-to-text',
  }));
}

async function meta(id) {
  const m = await get('/api/models/' + id);
  if (m.missing) throw new HfError('Hugging Face has no public model called ' + id + '. Check the name.');
  if (m.private) throw new HfError(id + ' is private.');
  if (m.gated) throw new HfError(id + ' asks you to sign in to Hugging Face and accept its terms before downloading. Cocoon Notes downloads open models only.');
  return m;
}

/* A hearing model: will it run, which files to fetch, and how big. */
export async function inspectHear(input) {
  const ref = parseId(input);
  if (!ref) throw new HfError('Type a Hugging Face model as owner/name, or paste its link.');
  const m = await meta(ref.id);
  const type = String((m.config && m.config.model_type) || '');
  if (m.pipeline_tag && m.pipeline_tag !== 'automatic-speech-recognition') throw new HfError(ref.id + ' isn’t a speech-to-text model (Hugging Face lists it as ' + m.pipeline_tag + ').');
  if (type && !SEQ2SEQ.has(type) && !CTC.has(type)) throw new HfError(ref.id + ' is a ' + type + ' model, which can’t run inside Cocoon Notes yet. Whisper, Moonshine and wav2vec2-style models can.');
  const tree = await get('/api/models/' + ref.id + '/tree/main/onnx');
  if (!Array.isArray(tree)) throw new HfError(ref.id + ' has no ONNX version, so it can’t run inside the app. Look for a copy with “ONNX” or “transformers.js” in its name.');
  const files = new Map(tree.filter((f) => f.type === 'file').map((f) => [f.path.split('/').pop(), f.size || (f.lfs && f.lfs.size) || 0]));
  const has = (name) => [...files.keys()].some((f) => f.startsWith(name) && f.endsWith('.onnx'));
  const parts = has('encoder_model') && has('decoder_model_merged') ? ['encoder_model', 'decoder_model_merged'] : has('model') ? ['model'] : null;
  const kind = parts && parts.length === 1 ? 'ctc' : 'seq2seq';
  if (!parts || (type && (kind === 'ctc') !== CTC.has(type))) {
    throw new HfError(ref.id + ' doesn’t have the ONNX files Cocoon Notes needs (' + (CTC.has(type) ? 'onnx/model.onnx' : 'onnx/encoder_model and onnx/decoder_model_merged') + ').');
  }
  const dtype = {}, ext = {}, bytes = {};
  for (const device of ['webgpu', 'wasm']) {
    dtype[device] = {}; ext[device] = {}; bytes[device] = 0;
    for (const part of parts) {
      const pick = PREFER[device][part].find((d) => files.has(part + SUFFIX[d] + '.onnx'));
      if (!pick) throw new HfError(ref.id + ' is missing a file the app needs (' + part + ').');
      const file = part + SUFFIX[pick] + '.onnx';
      dtype[device][part] = pick;
      bytes[device] += files.get(file);
      /* Big models keep their weights beside the .onnx file, sometimes in
         several pieces: file.onnx_data, file.onnx_data_1, … */
      let n = 0;
      while (files.has(file + '_data' + (n ? '_' + n : ''))) { bytes[device] += files.get(file + '_data' + (n ? '_' + n : '')); n++; }
      if (n) ext[device][file] = n;
    }
    if (parts.length === 1) dtype[device] = dtype[device].model;
  }
  const card = m.cardData || {};
  let langs = langsOf(card.language);
  if (!langs.length) langs = langsOf((m.tags || []).filter((t) => /^[a-z]{2,3}$/.test(t)));
  const english = /\.en$|[-_]en$/i.test(ref.id) || type === 'moonshine';
  const lang = langs.length === 1 ? langs[0] : english ? 'en' : (type === 'whisper' || type === 'lite-whisper') ? 'multi' : langs.length ? 'multi' : '';
  return {
    id: ref.id,
    name: cap(ref.id.split('/')[1].replace(/[-_]+/g, ' ').replace(/\bonnx\b|\bweb\b/gi, '').replace(/\s+/g, ' ').trim()) || ref.id,
    maker: ref.id.split('/')[0],
    type, kind,
    langs: lang,
    noLang: kind === 'ctc' || type === 'moonshine',
    dtype, ext,
    gb: Math.round((Math.max(bytes.webgpu, bytes.wasm) / GB) * 100) / 100,
    licence: card.license || tagValue(m.tags, 'license'),
    downloads: m.downloads || 0,
    custom: true,
  };
}

/* A writing model: the GGUF sizes Ollama can fetch. */
export async function inspectWrite(input) {
  const ref = parseId(input);
  if (!ref) throw new HfError('Type a Hugging Face model as owner/name, or paste its link.');
  const m = await meta(ref.id);
  const tree = await get('/api/models/' + ref.id + '/tree/main?recursive=true', { timeout: 25_000 });
  if (!Array.isArray(tree)) throw new HfError('Couldn’t read the files of ' + ref.id + '.');
  const ggufs = tree.filter((f) => f.type === 'file' && /\.gguf$/i.test(f.path));
  const vision = ggufs.some((f) => /mmproj/i.test(f.path));
  const quants = new Map();
  for (const f of ggufs) {
    const name = f.path.split('/').pop();
    if (/mmproj/i.test(name)) continue;
    /* "model.i1-Q4_K_M.gguf" is Q4_K_M; Unsloth's "UD-Q4_K_XL" keeps its
       prefix, which is part of the name Ollama asks for. */
    const q = name.replace(/-\d{5}-of-\d{5}(?=\.gguf$)/i, '').match(/[._-](?:i1-)?((?:UD-)?(?:I?Q\d(?:_[A-Z0-9]+)*|F16|BF16|F32|MXFP4(?:_MOE)?))\.gguf$/i);
    const tag = q ? q[1].toUpperCase() : '';
    /* Q4_0_4_4 and friends were ARM-only repacks that llama.cpp has since dropped. */
    if (!tag || /^Q4_0_\d_\d$/.test(tag)) continue;
    quants.set(tag, (quants.get(tag) || 0) + (f.size || (f.lfs && f.lfs.size) || 0));
  }
  if (!quants.size) throw new HfError(ref.id + ' has no GGUF files, which is what Ollama runs. Search for a copy with “GGUF” in its name.');
  const list = [...quants].map(([tag, b]) => ({ tag, gb: Math.round((b / GB) * 100) / 100 })).sort((a, b) => a.gb - b.gb);
  return {
    id: ref.id,
    name: cap(ref.id.split('/')[1].replace(/[-_](i1[-_])?GGUF$/i, '').replace(/[-_]+/g, ' ')),
    quants: list,
    quant: ref.quant && quants.has(ref.quant.toUpperCase()) ? ref.quant.toUpperCase() : '',
    vision,
    licence: (m.cardData || {}).license || tagValue(m.tags, 'license'),
    downloads: m.downloads || 0,
  };
}

/* The name Ollama pulls. */
export function ollamaName(id, quant) {
  const ref = parseId(id);
  if (!ref) throw new HfError('Not a Hugging Face model name.');
  const q = String(quant || '').trim();
  if (q && !QUANT.test(q)) throw new HfError('Not a quantisation name.');
  return 'hf.co/' + ref.id + (q ? ':' + q : '');
}
