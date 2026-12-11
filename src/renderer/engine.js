/* Runs Whisper on this computer with transformers.js: WebGPU when the
 * machine has it, otherwise WebAssembly. Models download once from Hugging
 * Face and are kept in this app's cache; after that it works offline. */
import { pipeline, env } from '../vendor/transformers.min.js';
import { hearModel } from '../shared/local-models.js';

const api = window.cocoon;
env.allowLocalModels = false;
env.useBrowserCache = true;
env.backends.onnx.wasm.wasmPaths = new URL('../vendor/', location.href).href;

const LANG = { si: 'sinhala', ta: 'tamil', en: 'english' };
const loaded = new Map();
let gpu = null;

async function hasGpu() {
  if (gpu !== null) return gpu;
  try { gpu = !!(navigator.gpu && await navigator.gpu.requestAdapter()); } catch { gpu = false; }
  return gpu;
}

async function load(model) {
  if (loaded.has(model)) return loaded.get(model);
  const webgpu = await hasGpu();
  const progress = (p) => {
    if (p.status === 'progress' || p.status === 'download' || p.status === 'done') {
      api.engine.progress({ model, status: p.status, file: p.file, loaded: p.loaded || 0, total: p.total || 0, progress: p.progress || 0 });
    }
  };
  const make = (device, dtype) => pipeline('automatic-speech-recognition', model, { device, dtype, progress_callback: progress });
  /* Most models ship every precision; a few community ones ship only some,
     so the catalog can say which files to fetch on each device. */
  const d = (hearModel(model) || {}).dtype || {};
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

async function hear({ model, wav, lang }) {
  const asr = await load(model);
  const audio = decodeWav(wav);
  const info = hearModel(model) || {};
  /* Moonshine reads a clip whole and takes no language; Whisper models work
     in 30-second windows and accept a language unless they are English-only. */
  /* transformers.js gives Moonshine 6 tokens per whole second, which cuts
     the last words off short clips; allow 8 a second plus a margin. */
  const opts = info.noLang ? { max_new_tokens: Math.ceil((audio.length / 16000) * 8) + 8 } : { chunk_length_s: 30, stride_length_s: 5, task: 'transcribe' };
  if (!info.noLang && info.langs !== 'en' && !/\.en$/.test(model) && LANG[lang]) opts.language = LANG[lang];
  const out = await asr(audio, opts);
  return String((out && out.text) || '').trim();
}

async function remove({ model }) {
  loaded.delete(model);
  try {
    const cache = await caches.open('transformers-cache');
    for (const req of await cache.keys()) if (req.url.includes('/' + model + '/')) await cache.delete(req);
  } catch { /* nothing cached */ }
  return true;
}

api.engine.onCall(async (msg) => {
  try {
    let result;
    if (msg.type === 'load') { await load(msg.model); result = { gpu: await hasGpu() }; }
    else if (msg.type === 'hear') result = await hear(msg);
    else if (msg.type === 'remove') result = await remove(msg);
    else throw new Error('unknown call ' + msg.type);
    api.engine.reply({ id: msg.id, ok: true, result });
  } catch (e) {
    api.engine.reply({ id: msg.id, ok: false, error: String(e && e.message || e) });
  }
});
api.engine.ready();
