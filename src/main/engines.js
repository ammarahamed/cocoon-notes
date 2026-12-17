/* Every model the app can use, behind four calls: hear, notes, polish, ask.
 *
 * Hearing (speech to text): Cocoon Cloud (by request, through mycocoon.life),
 * your own Gemini, ElevenLabs or OpenAI key, any OpenAI-compatible speech
 * service, or a Whisper model running on this computer. Writing (notes,
 * dictation clean-up, questions): Cocoon Cloud, your own Claude, Gemini,
 * OpenAI, OpenRouter or Roar AI key, any OpenAI-compatible service, or a local model
 * through Ollama or LM Studio. The prompts are the same file the website uses
 * (src/shared/_notetaker_prompts.js), so every engine fills a template the
 * same way. */
import { app } from 'electron';
import Anthropic from '@anthropic-ai/sdk';
import { getSettings, getKey } from './store.js';
import { netMessage, isNetError, hostName, isLocal } from './neterr.js';
import * as P from '../shared/_notetaker_prompts.js';
import { backupHearer } from '../shared/local-models.js';
import { TEMPLATE_BY_ID } from '../shared/_notetaker_templates.js';
import { pickNewest, writingModels, GEMINI_NEWEST_NOW } from '../shared/_gemini_newest.js';
import { pickNewestGpt, pickNewestClaude, gptModels, claudeModels, gptName, claudeName, GPT_NEWEST_NOW, CLAUDE_NEWEST_NOW } from '../shared/_newest_models.js';

/* Tests may point at a local copy of the endpoint; a normal run never can. */
const COCOON_API = (process.env.COCOON_NOTES_TEST === '1' && process.env.COCOON_NOTES_API) || 'https://mycocoon.life/api/notetaker';
const client = () => 'notes-desktop/' + app.getVersion();
const b64 = (buf) => Buffer.from(buf).toString('base64');

export class EngineError extends Error {
  constructor(message, code, status) { super(message); this.code = code || 'engine_error'; this.status = status || 0; }
}

/* fetch, but a failed connection says why, in words (src/main/neterr.js).
   The code stays 'offline' whatever the cause. */
async function reach(name, url, init, opts) {
  try { return await fetch(url, init); } catch (e) {
    if (e instanceof EngineError) throw e;
    throw new EngineError(netMessage(e, name, opts), 'offline');
  }
}
/* What to call an OpenAI-style address: the service, or the host typed. */
const KNOWN_HOSTS = { 'api.openai.com': 'OpenAI', 'openrouter.ai': 'OpenRouter', 'api.roar-ai.com': 'Roar AI' };
const serviceOf = (base) => {
  const host = hostName(base);
  return KNOWN_HOSTS[host] ? { name: KNOWN_HOSTS[host] } : { name: host, typed: true, local: isLocal(base) };
};

/* ── Cocoon Cloud ── */
export async function cocoon(op, body, timeoutMs = 60_000) {
  const s = getSettings();
  const res = await reach('Cocoon Cloud', COCOON_API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cocoon-Client': client() },
    body: JSON.stringify({ op, email: s.cocoonEmail, code: (body && body.code) || await getKey('cocoonCode'), ...body }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  let data = {};
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || data.ok === false) {
    const code = data.error || 'http_' + res.status;
    const msg = data.message || {
      bad_code: 'Your Cocoon access code was not accepted. Check the email and code in Settings.',
      not_approved: 'Cocoon Cloud is by request. Ask for access in Settings, or use your own key.',
      request_access: 'Cocoon Cloud is by request. Ask for access in Settings first.',
      quota: 'That is all the Cocoon Cloud use for today.',
    }[code] || 'Cocoon Cloud said: ' + code;
    throw new EngineError(msg, code, res.status);
  }
  return data;
}

/* ── Gemini (your key) ── */
const busy = new Map();
const dead = new Set();
async function geminiGenerate(models, system, parts, { maxTokens = 4096, level = 'low', timeoutMs = 45_000, tools = null } = {}) {
  const key = await getKey('gemini');
  if (!key) throw new EngineError('Add your Gemini API key in Settings › Models.', 'no_key');
  const errs = [];
  let net = null, other = false;
  for (const model of [...new Set(models.filter(Boolean))]) {
    if (dead.has(model) || (busy.get(model) || 0) > Date.now()) continue;
    const thinking = /^gemini-4/.test(model) ? { thinkingLevel: 'low' } : { thinkingLevel: level };
    for (const tc of [thinking, null]) {
      try {
        const generationConfig = { maxOutputTokens: maxTokens };
        if (tc) generationConfig.thinkingConfig = tc;
        const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts }], generationConfig, ...(tools ? { tools } : {}) }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        other = true;
        if (res.status === 404) { dead.add(model); errs.push(model + ' 404'); break; }
        if (res.status === 400 || res.status === 403) {
          const t = await res.text();
          if (tc && /think/i.test(t)) continue;
          if (/API_KEY|api key/i.test(t)) throw new EngineError('Gemini did not accept your API key.', 'bad_key', res.status);
          errs.push(model + ' ' + res.status + ' ' + t.slice(0, 140)); break;
        }
        if (!res.ok) { busy.set(model, Date.now() + 30_000); errs.push(model + ' ' + res.status); break; }
        const data = await res.json();
        const c = data.candidates && data.candidates[0];
        const text = ((c && c.content && c.content.parts) || []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('').trim();
        if (text) return { text, model, grounding: (c && c.groundingMetadata) || null };
        errs.push(model + ' empty'); break;
      } catch (e) {
        if (e instanceof EngineError) throw e;
        if (isNetError(e)) net = e; else other = true;
        busy.set(model, Date.now() + 30_000); errs.push(model + ' ' + (e.message || e)); break;
      }
    }
  }
  /* Nothing got through at all: that's the connection, not Gemini. */
  if (net && !other) throw new EngineError(netMessage(net, 'Gemini'), 'offline');
  throw new EngineError('Gemini could not answer: ' + errs.join(' | '), 'gemini_failed');
}

/* Each service's own list of the models a key can use, kept six hours (and
   forgotten when the key changes). It decides what "Newest Gemini", "Newest
   GPT" and "Newest Claude" mean today and fills the Models screen, so a new
   model shows up and is used without an app update. */
const modelLists = {};
async function listFor(keyName, read) {
  /* Tests hand in the services' lists from a file, so no real key is needed. */
  if (process.env.COCOON_NOTES_TEST === '1' && process.env.COCOON_NOTES_MODEL_LISTS) {
    try { return JSON.parse((await import('node:fs')).readFileSync(process.env.COCOON_NOTES_MODEL_LISTS, 'utf8'))[keyName] || null; } catch { return null; }
  }
  const key = await getKey(keyName);
  if (!key) return null;
  const tag = key.length + ':' + key.slice(-6);
  const c = modelLists[keyName];
  if (c && c.tag === tag && Date.now() - c.at < 6 * 3600_000) return c.models;
  try {
    const models = await read(key);
    if (!Array.isArray(models)) return null;
    modelLists[keyName] = { at: Date.now(), tag, models };
    return models;
  } catch { return null; }
}
const geminiList = () => listFor('gemini', async (key) => {
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) return null;
  return (((await r.json()) || {}).models || []).filter((m) => m && /^models\/gemini-/.test(String(m.name || '')));
});
const openaiList = () => listFor('openai', async (key) => {
  const r = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) return null;
  return (((await r.json()) || {}).data || []).filter((m) => m && typeof m.id === 'string');
});
const claudeList = () => listFor('anthropic', async (key) => {
  const out = [];
  for await (const m of new Anthropic({ apiKey: key, timeout: 10_000, maxRetries: 1 }).models.list({ limit: 1000 })) {
    out.push({ id: m.id, display_name: m.display_name });
    if (out.length >= 500) break;
  }
  return out;
});
/* The model to write with: the one chosen, or today's newest. */
async function openaiModel() {
  const s = getSettings();
  return s.openaiModel === 'newest' || !s.openaiModel ? (pickNewestGpt(await openaiList() || []) || GPT_NEWEST_NOW) : s.openaiModel;
}
async function claudeModel() {
  const s = getSettings();
  return s.claudeModel === 'newest' || !s.claudeModel ? (pickNewestClaude(await claudeList() || []) || CLAUDE_NEWEST_NOW) : s.claudeModel;
}
/* A model a service has retired answers 404 (or 400 naming the model):
   then the next one in the chain writes the notes instead. */
const retired = (e) => e && (e.status === 404 || (e.status === 400 && /model|retention/i.test(e.message || '')));
/* The writing chain: the chosen model (or today's newest), then the others. */
async function geminiWriteChain() {
  const s = getSettings();
  const first = s.geminiWrite === 'newest' || !s.geminiWrite ? (pickNewest(await geminiList() || []) || GEMINI_NEWEST_NOW) : s.geminiWrite;
  return [first, GEMINI_NEWEST_NOW, 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.8-flash'];
}
/* For the Models screen: today's newest, and every Gemini writing model the key can use. */
export async function geminiModels() {
  const list = await geminiList();
  return { ok: !!list, newest: (list && pickNewest(list)) || GEMINI_NEWEST_NOW, models: list ? writingModels(list) : [] };
}
export async function openaiModels() {
  const list = await openaiList();
  const newest = (list && pickNewestGpt(list)) || GPT_NEWEST_NOW;
  return { ok: !!list, newest, newestName: gptName(newest), models: list ? gptModels(list) : [] };
}
export async function claudeModelList() {
  const list = await claudeList();
  const newest = (list && pickNewestClaude(list)) || CLAUDE_NEWEST_NOW;
  return { ok: !!list, newest, newestName: claudeName(newest), models: list ? claudeModels(list) : [] };
}

/* Gemini Transcribe 1, on the Interactions API. */
async function geminiTranscribe(wav, { lang, smart, sourceText }) {
  const key = await getKey('gemini');
  if (!key) throw new EngineError('Add your Gemini API key in Settings › Models.', 'no_key');
  const s = getSettings();
  const tc = {};
  const vocab = s.vocab.split(/[,;\n]/).map((v) => v.trim()).filter(Boolean).slice(0, 1000);
  if (vocab.length) tc.custom_vocabulary = vocab;
  if (lang === 'en') tc.language_codes = ['en-US', 'en-GB', 'en-IN'];
  if (sourceText) tc.mode = { type: 'smart', source_text: sourceText };
  else if (smart) tc.mode = 'smart';
  const res = await reach('Gemini', 'https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      model: 'gemini-transcribe-1',
      input: [{ type: 'audio', data: b64(wav), mime_type: 'audio/wav' }],
      generation_config: { transcription_config: tc },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new EngineError('Gemini Transcribe 1: ' + res.status + ' ' + (await res.text()).slice(0, 160), 'gemini_failed', res.status);
  const data = await res.json();
  let text = typeof data.output_text === 'string' ? data.output_text : '';
  if (!text) for (const st of data.steps || []) for (const c of st.content || []) if (typeof c.text === 'string') text += c.text;
  return { text: smart || sourceText ? text.trim() : P.cleanHeard(text), engine: 'gemini', model: 'gemini-transcribe-1', smart: !!(smart || sourceText) };
}

/* ── OpenAI-style chat (OpenAI, Ollama, LM Studio, any compatible server) ── */
/* A key is only ever sent over https, or to this computer. */
export function safeBase(base) {
  const b = String(base || '').trim().replace(/\/+$/, '');
  let u; try { u = new URL(b); } catch { throw new EngineError('The server address isn’t a web address. It should look like https://api.example.com/v1', 'bad_base'); }
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new EngineError('Use an https:// address, so your key and your meetings are encrypted on the way (http is only for a server on this computer).', 'bad_base');
  return b;
}
const OPENROUTER = 'https://openrouter.ai/api/v1';
const OR_HEADERS = { 'HTTP-Referer': 'https://mycocoon.life/notes-app', 'X-Title': 'Cocoon Notes', 'X-OpenRouter-Title': 'Cocoon Notes' };
/* Roar AI, a Cocoon partner: one key for 200+ models, OpenAI-style. It refuses
   any request that carries an Origin header, so it is only ever called from
   here, the main process, never from a window. */
const ROAR = 'https://api.roar-ai.com/v1';

async function chat(base, key, model, system, text, images, maxTokens, mustSee = false, opts = {}) {
  const content = images && images.length
    ? [...images.map((d) => ({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + d } })), { type: 'text', text }]
    : text;
  const send = (c) => fetch(base.replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}), ...(opts.headers || {}) },
    body: JSON.stringify({ model, [opts.tokenField || 'max_completion_tokens']: maxTokens, messages: [{ role: 'system', content: system }, { role: 'user', content: c }] }),
    signal: AbortSignal.timeout(240_000),
  });
  const where = serviceOf(base);
  let res;
  try { res = await send(content); } catch (e) {
    throw new EngineError(netMessage(e, where.name, where), 'offline');
  }
  /* A text-only local model refuses images: try again without them. */
  if (!res.ok && images && images.length && res.status < 500) {
    if (mustSee) throw new EngineError(model + ' can’t read pictures. In Models, choose one that does (the list marks it “reads pictures”).', 'no_vision', res.status);
    res = await send(text);
  }
  if (!res.ok) {
    const t = (await res.text()).slice(0, 200);
    if (res.status === 401) throw new EngineError('The API key was not accepted.', 'bad_key', 401);
    throw new EngineError(model + ': ' + res.status + ' ' + t, 'chat_failed', res.status);
  }
  const data = await res.json();
  const m = data.choices && data.choices[0] && data.choices[0].message;
  return String((m && m.content) || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

/* ── Claude (your key) ── */
async function claude(model, system, text, images, maxTokens) {
  const apiKey = await getKey('anthropic');
  if (!apiKey) throw new EngineError('Add your Claude API key in Settings › Models.', 'no_key');
  const anthropic = new Anthropic({ apiKey });
  const content = [
    ...(images || []).map((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })),
    { type: 'text', text },
  ];
  /* Fable 5.2 and Opus and Sonnet 5.5 re-run a declined request on
     Anthropic's recommended fallback model inside the same call. */
  const withFallback = /^claude-((opus|sonnet)-5-5|fable-5-2)/.test(model);
  try {
    const params = { model, max_tokens: maxTokens, system, messages: [{ role: 'user', content }] };
    /* Fable thinks hard by default; notes don't need its longest turns. */
    if (/^claude-fable-/.test(model)) params.output_config = { effort: 'medium' };
    const stream = withFallback
      ? anthropic.beta.messages.stream({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
      : anthropic.messages.stream(params);
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') throw new EngineError('Claude declined this request.', 'refusal');
    return msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  } catch (e) {
    if (e instanceof EngineError) throw e;
    /* The library's connection error is a kind of APIError: ask first. */
    if (e instanceof Anthropic.APIConnectionError || isNetError(e)) throw new EngineError(netMessage(e, 'Claude'), 'offline');
    if (e instanceof Anthropic.AuthenticationError) throw new EngineError('Claude did not accept your API key.', 'bad_key', 401);
    if (e instanceof Anthropic.RateLimitError) throw new EngineError('Claude is rate-limiting this key. Try again in a minute.', 'rate_limited', 429);
    if (e instanceof Anthropic.APIError) throw new EngineError('Claude: ' + e.status + ' ' + e.message, 'claude_failed', e.status);
    throw new EngineError('Could not reach Claude: ' + (e.message || e), 'offline');
  }
}

/* One call for every writing engine. `fast` picks the quick model of each
   family for dictation, where a second matters more than depth. */
async function write({ system, text, images, maxTokens = 4096, fast = false, mustSee = false, engine = '' }) {
  const s = getSettings();
  if (process.env.COCOON_NOTES_TEST === '1' && process.env.COCOON_NOTES_WRITE) {
    if (process.env.COCOON_NOTES_LOG_PROMPTS) console.log('[prompt] images=' + (images || []).length + ' ' + String(text).slice(0, 4000).replace(/\n/g, ' ⏎ '));
    return (await import('../../scripts/script-write.mjs')).write(process.env.COCOON_NOTES_WRITE, system);
  }
  switch (engine || s.write) {
    case 'claude':
      if (fast) return claude('claude-haiku-5-5', system, text, images, 2048);
      {
        const first = await claudeModel();
        try { return await claude(first, system, text, images, Math.max(maxTokens, 8192)); } catch (e) {
          if (first === CLAUDE_NEWEST_NOW || !retired(e)) throw e;
          return claude(CLAUDE_NEWEST_NOW, system, text, images, Math.max(maxTokens, 8192));
        }
      }
    case 'gemini': {
      const parts = (images || []).map((d) => ({ inlineData: { mimeType: 'image/jpeg', data: d } }));
      parts.push({ text });
      const models = fast ? ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-4-hydrogen'] : await geminiWriteChain();
      return (await geminiGenerate(models, system, parts, { maxTokens, level: fast ? 'minimal' : 'low' })).text;
    }
    case 'openai':
      if (!await getKey('openai')) throw new EngineError('Add your OpenAI API key in Settings › Models.', 'no_key');
      if (fast) return chat('https://api.openai.com/v1', await getKey('openai'), 'gpt-6-luna', system, text, images, maxTokens, mustSee);
      {
        const chain = [...new Set([await openaiModel(), 'gpt-6.2-sol', 'gpt-6-luna'])];
        for (let i = 0; ; i++) {
          try { return await chat('https://api.openai.com/v1', await getKey('openai'), chain[i], system, text, images, maxTokens, mustSee); } catch (e) {
            if (i === chain.length - 1 || !retired(e)) throw e;
          }
        }
      }
    case 'openrouter': {
      const key = await getKey('openrouter');
      if (!key) throw new EngineError('Add your OpenRouter key in Settings › Your own API keys.', 'no_key');
      if (!s.openrouterModel) throw new EngineError('Choose an OpenRouter model in Models.', 'no_model');
      return chat(OPENROUTER, key, s.openrouterModel, system, text, images, maxTokens, mustSee, { tokenField: 'max_tokens', headers: OR_HEADERS });
    }
    case 'roar': {
      const key = await getKey('roar');
      if (!key) throw new EngineError('Add your Roar AI key in Settings › Your own API keys.', 'no_key');
      if (!s.roarModel) throw new EngineError('Choose a Roar AI model in Models.', 'no_model');
      return chat(ROAR, key, s.roarModel, system, text, images, maxTokens, mustSee, { tokenField: 'max_tokens' });
    }
    case 'custom': {
      if (!s.customModel) throw new EngineError('Add the model name for your service in Models.', 'no_model');
      return chat(safeBase(s.customBase), await getKey('custom'), s.customModel, system, text, images, maxTokens, mustSee, { tokenField: 'max_tokens' });
    }
    case 'local':
      return chat(s.localBase, await getKey('local'), s.localModel, system, text, images, maxTokens, mustSee);
    default:
      throw new EngineError('Unknown writing engine ' + (engine || s.write), 'bad_engine');
  }
}

/* ── hearing ── */
let localHearFn = null;   // set by main.js: runs Whisper in the hidden engine window
export function setLocalHear(fn) { localHearFn = fn; }

/* The backup: when the service can't be reached (the Wi-Fi or mobile data
   drops), a downloaded offline model hears the clip, so the transcript
   keeps going. After one such failure it stays offline for a minute
   rather than waiting on the network for every clip, then tries again.
   Not for the careful pass: live words already have that line. It also
   steps in when Cocoon Cloud can't answer (a server error) or today's use
   is used up, so the meeting keeps going either way. */
let offlineUntil = 0, offlineWhy = 'offline';
const OFFLINE_WAIT = (process.env.COCOON_NOTES_TEST === '1' && Number(process.env.COCOON_NOTES_OFFLINE_MS)) || 60_000;
const backupWhen = (code) => code === 'offline' || code === 'quota' || /^http_5/.test(code || '');
export async function hear(o) {
  const s = getSettings();
  const lang = P.LANG_MODES.includes(o.lang) ? o.lang : s.lang;
  const backup = o.purpose !== 'refine' && s.hear !== 'local' && localHearFn && s.offlineBackup !== false
    ? backupHearer(s, lang) : null;
  const offline = async (why) => {
    const text = await localHearFn(Buffer.from(o.wav), lang, backup.id);
    return { text: String(text || '').trim(), engine: 'local', model: backup.id, backup: backup.name, why };
  };
  if (backup && Date.now() < offlineUntil) return offline(offlineWhy);
  try {
    const r = await hearOnline(o);
    offlineUntil = 0;
    return r;
  } catch (e) {
    if (!backup || !backupWhen(e.code)) throw e;
    offlineWhy = e.code === 'quota' ? 'quota' : e.code === 'offline' ? 'offline' : 'server';
    offlineUntil = Date.now() + (offlineWhy === 'quota' ? 30 * 60_000 : OFFLINE_WAIT);
    return offline(offlineWhy);
  }
}

const ISO3 = { si: 'sin', ta: 'tam', en: 'eng' };
/* What each meeting language means to the writing prompts. */
const langOpts = (lang) => ({ mixed: P.isLankan(lang), other: P.otherLang(lang) });

async function hearOnline({ wav, lang, script, prev, purpose, smart, sourceText, names }) {
  /* Names known for this meeting (an imported recording, once you've said
     who's who) help the model spell them; they go with the user's words. */
  const base = getSettings();
  const extra = (Array.isArray(names) ? names : []).map((n) => String(n).replace(/[,;\n]/g, ' ').trim()).filter(Boolean).slice(0, 40);
  const s = extra.length ? { ...base, vocab: extra.join(', ') + (base.vocab ? ', ' + base.vocab : '') } : base;
  lang = P.LANG_MODES.includes(lang) ? lang : s.lang;
  script = script || s.script;
  const buf = Buffer.from(wav);
  switch (s.hear) {
    case 'cocoon': {
      const r = await cocoon('transcribe', {
        audio: b64(buf), lang, script: script === 'roman' ? 'roman' : 'native', vocab: s.vocab.slice(0, 300),
        prev: (prev || '').slice(-300), purpose, smart: !!smart, sourceText: sourceText || '',
        engine: s.geminiHear === 'gemini-transcribe-1' ? 'transcribe-1' : undefined,
      });
      return { text: r.smart ? String(r.text || '').trim() : P.cleanHeard(r.text), engine: r.engine || 'cocoon', model: r.model, smart: !!r.smart, note: r.note ? String(r.note).slice(0, 80) : undefined };
    }
    case 'gemini': {
      const one = s.geminiHear === 'gemini-transcribe-1' || (s.geminiHear === 'auto' && (lang === 'en' || smart || sourceText));
      if (one) {
        try { return await geminiTranscribe(buf, { lang, smart, sourceText }); } catch (e) {
          if (e.code === 'no_key') throw e;          // otherwise fall back to Gemini 4 below
        }
      }
      const first = s.geminiHear && s.geminiHear.startsWith('gemini-4') ? s.geminiHear : 'gemini-4-hydrogen';
      const r = await geminiGenerate([first, 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest'],
        P.hearPrompt(lang, script === 'roman' ? 'roman' : 'native', s.vocab.slice(0, 300), (prev || '').slice(-300), purpose),
        [{ inlineData: { mimeType: 'audio/wav', data: b64(buf) } }, { text: 'Transcribe this clip.' }],
        { maxTokens: 4096, level: 'minimal', timeoutMs: 25_000 });
      return { text: P.cleanHeard(r.text), engine: 'gemini', model: r.model };
    }
    case 'elevenlabs': {
      const key = await getKey('elevenlabs');
      if (!key) throw new EngineError('Add your ElevenLabs API key in Settings › Models.', 'no_key');
      const form = new FormData();
      form.append('model_id', 'scribe_v3');
      form.append('file', new Blob([buf], { type: 'audio/wav' }), 'clip.wav');
      if (ISO3[lang] || P.WORLD_LANGS[lang]) form.append('language_code', ISO3[lang] || lang);
      form.append('tag_audio_events', 'false');
      const res = await reach('ElevenLabs', 'https://api.elevenlabs.io/v1/speech-to-text', {
        method: 'POST', headers: { 'xi-api-key': key }, body: form, signal: AbortSignal.timeout(45_000),
      });
      if (res.status === 401) throw new EngineError('ElevenLabs did not accept your API key.', 'bad_key', 401);
      if (!res.ok) throw new EngineError('ElevenLabs: ' + res.status + ' ' + (await res.text()).slice(0, 160), 'stt_failed', res.status);
      const data = await res.json();
      return { text: String(data.text || '').trim(), engine: 'elevenlabs', model: 'scribe_v3' };
    }
    case 'openai': {
      const key = await getKey('openai');
      if (!key) throw new EngineError('Add your OpenAI API key in Settings › Models.', 'no_key');
      const form = new FormData();
      form.append('model', s.openaiHear || 'gpt-transcribe');
      form.append('file', new Blob([buf], { type: 'audio/wav' }), 'clip.wav');
      if (lang !== 'mix' && lang !== 'any') form.append('language', lang);
      if (s.vocab) form.append('prompt', s.vocab.slice(0, 600));
      const res = await reach('OpenAI', 'https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: form, signal: AbortSignal.timeout(45_000),
      });
      if (res.status === 401) throw new EngineError('OpenAI did not accept your API key.', 'bad_key', 401);
      if (!res.ok) throw new EngineError('OpenAI: ' + res.status + ' ' + (await res.text()).slice(0, 160), 'stt_failed', res.status);
      const data = await res.json();
      return { text: String(data.text || '').trim(), engine: 'openai', model: s.openaiHear };
    }
    case 'custom': {
      /* Any service with an OpenAI-style /audio/transcriptions endpoint. */
      if (!s.customHearModel) throw new EngineError('Add the speech model name for your service in Models.', 'no_model');
      const key = await getKey('custom');
      const form = new FormData();
      form.append('model', s.customHearModel);
      form.append('file', new Blob([buf], { type: 'audio/wav' }), 'clip.wav');
      if (lang !== 'mix' && lang !== 'any') form.append('language', lang);
      if (s.vocab) form.append('prompt', s.vocab.slice(0, 600));
      const base = safeBase(s.customBase);
      const res = await reach(hostName(base), base + '/audio/transcriptions', { method: 'POST', headers: key ? { Authorization: 'Bearer ' + key } : {}, body: form, signal: AbortSignal.timeout(45_000) },
        { typed: true, local: isLocal(base) });
      if (res.status === 401) throw new EngineError('Your service did not accept the key.', 'bad_key', 401);
      if (!res.ok) throw new EngineError(s.customHearModel + ': ' + res.status + ' ' + (await res.text()).slice(0, 160), 'stt_failed', res.status);
      const data = await res.json();
      return { text: String(data.text || '').trim(), engine: 'custom', model: s.customHearModel };
    }
    case 'local': {
      if (!localHearFn) throw new EngineError('The local model is not ready yet.', 'local_not_ready');
      const text = await localHearFn(buf, lang);
      return { text: String(text || '').trim(), engine: 'local', model: s.whisperModel };
    }
    default:
      throw new EngineError('Unknown hearing engine ' + s.hear, 'bad_engine');
  }
}

/* ── meeting notes ── */
/* A single-use token for one live-words connection (src/main/live.js):
   from Cocoon Cloud, or minted here with your own ElevenLabs key. Either
   way only the token reaches the speech service's socket. */
export const LIVE_MODEL = 'scribe_v3_live';
export const liveAvailable = () => ['cocoon', 'elevenlabs'].includes(getSettings().hear);
export async function liveToken() {
  const s = getSettings();
  if (s.hear === 'cocoon') {
    const r = await cocoon('live', {}, 15_000);
    if (!r.token) throw new EngineError('Cocoon Cloud sent no live token.', 'live_failed');
    return { token: String(r.token), model: r.model || LIVE_MODEL };
  }
  if (s.hear === 'elevenlabs') {
    const key = await getKey('elevenlabs');
    if (!key) throw new EngineError('Add your ElevenLabs API key in Settings › Models.', 'no_key');
    const res = await reach('ElevenLabs', 'https://api.elevenlabs.io/v1/single-use-token/realtime_scribe', {
      method: 'POST', headers: { 'xi-api-key': key }, signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401) throw new EngineError('ElevenLabs did not accept your API key.', 'bad_key', 401);
    if (!res.ok) throw new EngineError('ElevenLabs: ' + res.status + ' ' + (await res.text()).slice(0, 160), 'live_failed', res.status);
    const j = await res.json().catch(() => ({}));
    if (!j.token) throw new EngineError('ElevenLabs sent no live token.', 'live_failed');
    return { token: String(j.token), model: LIVE_MODEL };
  }
  throw new EngineError('Live words need Cocoon Cloud or your own ElevenLabs key.', 'no_live');
}

export async function notes({ transcript, myNotes, images, title, date, duration, template, templateText, lang, people, agenda }) {
  const s = getSettings();
  const shots = s.includeShots ? (images || []).slice(0, 6) : [];
  if (s.write === 'cocoon') {
    const r = await cocoon('notes', {
      transcript, myNotes, images: shots, title, date, duration: Math.min(60, duration || 0),
      template, templateText, lang: lang || s.lang, notesLang: s.notesLang, vocab: s.vocab.slice(0, 300), speakers: true,
      people: people || '', agenda: agenda || '',
    }, 150_000);
    return { notes: r.notes, engine: r.engine || 'cocoon' };
  }
  const tpl = templateText
    ? { id: 'custom', custom: true, focus: 'a meeting', skeleton: templateText }
    : (() => { const t = TEMPLATE_BY_ID[template] || TEMPLATE_BY_ID.general; return { id: t.id, custom: false, focus: t.focus, skeleton: t.skeleton }; })();
  const o = {
    title, date, duration, vocab: s.vocab, notesLang: s.notesLang, ...langOpts(lang || s.lang),
    speakers: true, myNotes, images: shots.length ? shots : null, people: people || '', agenda: agenda || '',
  };
  const text = await write({ system: P.notesSystem(tpl, o), text: P.notesUserText(transcript, o), images: shots, maxTokens: 8192 });
  return { notes: P.cleanNotes(text), engine: s.write };
}

/* ── dictation clean-up and voice editing ── */
export async function polish({ text, style, script, appName, mode, selected }) {
  const s = getSettings();
  const d = s.dictation;
  const o = { style, script: script || d.script, vocab: s.vocab, app: appName, snippets: d.snippets };
  if (s.write === 'cocoon') {
    const r = await cocoon('polish', { text, mode, selected, style, script: o.script, vocab: s.vocab.slice(0, 300), app: appName, snippets: d.snippets }, 30_000);
    return r.text || '';
  }
  const out = await write({
    system: mode === 'edit' ? P.editSystem(o) : P.polishSystem(o),
    text: mode === 'edit' ? P.editUserText(selected, text) : text,
    maxTokens: 2048, fast: true,
  });
  return P.cleanPolished(out);
}

/* ── questions about a meeting ── */
export async function ask({ question, transcript, myNotes, images, lang, people, engine = '' }) {
  const s = getSettings();
  const shots = s.includeShots ? (images || []).slice(-3) : [];
  engine = engine || s.write;
  if (engine === 'cocoon') {
    const r = await cocoon('ask', { question, transcript, myNotes, images: shots, lang: lang || s.lang, vocab: s.vocab.slice(0, 300), people: people || '' }, 60_000);
    return r.answer;
  }
  const o = { ...langOpts(lang || s.lang), vocab: s.vocab, images: shots.length > 0 };
  return P.cleanPolished(await write({ system: P.askSystem(o), text: P.askUserText(transcript, myNotes, question, people), images: shots, maxTokens: 1500, engine }));
}

/* ── Live insights and web research ──
   Insights can run on their own engine (Settings › Live insights), or on
   the writing engine. The quick model of the family writes each live card;
   web research and drafted replies use the full model. */
export function insightsEngine() {
  const s = getSettings();
  return (s.assist && s.assist.engine) || s.write;
}
const WEB_ENGINES = ['cocoon', 'claude', 'gemini', 'openai', 'openrouter'];
/* Every model can now answer from the web: with a search key, or with the
   free quick answers when it has no search of its own. */
export const canSearch = () => true;

/* ── Web search with the user's own key ──
   The search runs first (about a second), then the insights model writes
   from those results alone. Only the search words go to the search
   service; the meeting goes only to the model. */
export const SEARCH_KEYS = ['exa', 'tavily', 'firecrawl'];
const SEARCH_NAME = { exa: 'Exa', tavily: 'Tavily', firecrawl: 'Firecrawl', duckduckgo: 'DuckDuckGo' };
const SEARCH_MOCK = process.env.COCOON_NOTES_TEST === '1' ? String(process.env.COCOON_NOTES_SEARCH_MOCK || '').replace(/\/+$/, '') : '';
const searchBase = (p, real) => (SEARCH_MOCK ? SEARCH_MOCK + '/web/' + p : real);

/* Which search answers: { kind: 'key', provider, key } | { kind: 'model' } |
   { kind: 'cloud' } (Cocoon's own fast search) | { kind: 'free' }. */
export async function webPlan() {
  const s = getSettings();
  const want = (s.assist && s.assist.search) || 'auto';
  const engine = insightsEngine();
  if (SEARCH_KEYS.includes(want)) {
    const key = await getKey(want);
    if (!key) throw new EngineError('Add your ' + SEARCH_NAME[want] + ' key in Settings › Your own API keys, or pick another web search in Settings › Live insights.', 'no_key');
    return { kind: 'key', provider: want, key };
  }
  if (want === 'duckduckgo') return { kind: 'free' };
  if (want === 'auto') {
    /* A locked key is skipped here: auto just moves on to the next way. */
    for (const p of SEARCH_KEYS) { const key = await getKey(p).catch(() => ''); if (key) return { kind: 'key', provider: p, key }; }
  }
  if (engine === 'cocoon') return { kind: 'cloud' };
  if (WEB_ENGINES.includes(engine)) return { kind: 'model' };
  return { kind: 'free' };
}

const clipText = (v, n) => String(v || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
function webItem(title, url, text, date) {
  url = String(url || '');
  if (!/^https:\/\//.test(url)) return null;
  const t = clipText(text, 1200);
  return t.length < 20 ? null : { title: clipText(title, 140) || hostOf(url), url, site: hostOf(url), date: String(date || '').slice(0, 10), text: t };
}
async function searchOne(provider, key, q) {
  const timeout = AbortSignal.timeout(8000);
  const post = (url, headers, body) => fetch(url, { method: 'POST', signal: timeout, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  let res;
  try {
    if (provider === 'exa') res = await post(searchBase('exa', 'https://api.exa.ai') + '/search', { 'x-api-key': key }, { query: q, type: 'auto', numResults: 5, contents: { text: { maxCharacters: 1500 } } });
    else if (provider === 'tavily') res = await post(searchBase('tavily', 'https://api.tavily.com') + '/search', { Authorization: 'Bearer ' + key }, { query: q, search_depth: 'basic', max_results: 5, include_answer: false, include_raw_content: false, include_published_date: true });
    else if (provider === 'firecrawl') res = await post(searchBase('firecrawl', 'https://api.firecrawl.dev') + '/v2/search', { Authorization: 'Bearer ' + key }, { query: q, limit: 5, sources: [{ type: 'web' }], highlights: true, timeout: 8000 });
    else res = await fetch(searchBase('ddg', 'https://api.duckduckgo.com') + '/?' + new URLSearchParams({ q, format: 'json', no_html: '1', skip_disambig: '1', no_redirect: '1', t: 'cocoon-notes' }), { signal: timeout });
  } catch (e) {
    throw new EngineError(netMessage(e, SEARCH_NAME[provider]), 'offline');
  }
  if (res.status === 401 || res.status === 403) throw new EngineError(SEARCH_NAME[provider] + ' did not accept your key. Check it in Settings › Your own API keys.', 'bad_key', res.status);
  if (res.status === 402 || res.status === 429) throw new EngineError(SEARCH_NAME[provider] + ' says the key is out of credits or busy. Try again in a minute, or check your plan.', 'quota', res.status);
  if (!res.ok) throw new EngineError(SEARCH_NAME[provider] + ': ' + res.status + ' ' + (await res.text()).slice(0, 140), 'research_failed', res.status);
  const d = await res.json();
  if (provider === 'exa') return (d.results || []).map((x) => webItem(x.title, x.url, x.text, x.publishedDate));
  if (provider === 'tavily') return (d.results || []).map((x) => webItem(x.title, x.url, x.content, x.published_date));
  if (provider === 'firecrawl') {
    const list = Array.isArray(d.data) ? d.data : (d.data && d.data.web) || [];
    return list.map((x) => webItem(x.title, x.url, [x.description, ...(Array.isArray(x.highlights) ? x.highlights : [])].filter(Boolean).join(' … '), x.date));
  }
  /* DuckDuckGo's free answers: an abstract, a direct answer or a
     definition, and related topics. Short, but quick and keyless. */
  const out = [webItem(d.Heading || d.AbstractSource, d.AbstractURL, d.AbstractText),
    d.Answer ? webItem('Quick answer', 'https://duckduckgo.com/?q=' + encodeURIComponent(q), d.Answer) : null,
    webItem(d.DefinitionSource || 'Definition', d.DefinitionURL, d.Definition)];
  const topics = (d.Results || []).concat(...(d.RelatedTopics || []).map((t) => (t.Topics ? t.Topics : [t])));
  for (const t of topics.slice(0, 6)) out.push(webItem(String(t.Text || '').split(' - ')[0], t.FirstURL, t.Text));
  return out;
}
/* The question and the topic's own search at once, interleaved, best first. */
async function searchAll(provider, key, queries) {
  const lists = await Promise.allSettled(queries.slice(0, 2).map((q) => searchOne(provider, key, q)));
  if (lists.every((x) => x.status === 'rejected')) throw lists[0].reason;
  const got = lists.map((x) => (x.status === 'fulfilled' ? x.value.filter(Boolean) : []));
  const out = [], seen = new Set();
  for (let i = 0; i < 6; i++) for (const l of got) { const x = l[i]; if (x && !seen.has(x.url)) { seen.add(x.url); out.push(x); } }
  return out.slice(0, 6);
}

export async function cue({ title, agenda, people, topics, given, transcript, lang, me }) {
  const s = getSettings();
  const engine = insightsEngine();
  const quick = !s.assist || s.assist.quick !== false;
  if (engine === 'cocoon') {
    const r = await cocoon('cue', { title, agenda, people, topics, given, transcript, lang: lang || s.lang, me, notesLang: s.notesLang, vocab: s.vocab.slice(0, 300) }, 40_000);
    return r.cue || null;
  }
  const o = { ...langOpts(lang || s.lang), me, vocab: s.vocab, outLang: P.NOTES_LANGS[s.notesLang] || 'English' };
  const text = await write({ system: P.cueSystem(o), text: P.cueUserText({ title, agenda, people, topics, given, transcript }), maxTokens: 1200, fast: quick, engine });
  return P.parseCue(text);
}

/* One quick web search, answered with its sources: [{ title, url }]. */
export async function research({ question, context, lang, also }) {
  const s = getSettings();
  const engine = insightsEngine();
  const plan = await webPlan();
  if (process.env.COCOON_NOTES_TEST === '1' && process.env.COCOON_NOTES_WRITE && plan.kind === 'model') {
    return { answer: (await import('../../scripts/script-write.mjs')).write(process.env.COCOON_NOTES_WRITE, 'research'), sources: [{ title: 'Example source', url: 'https://example.org/' }], searched: [question] };
  }
  const outLang = lang && P.NOTES_LANGS[lang] ? P.NOTES_LANGS[lang] : '';
  const system = P.researchSystem({ outLang });
  const text = P.researchUserText(String(question).slice(0, 400), String(context || '').slice(0, 1500));
  const done = (answer, sources, searched) => {
    const seen = new Set();
    const list = (sources || []).filter((x) => x && /^https?:\/\//.test(x.url) && !seen.has(x.url) && seen.add(x.url))
      .slice(0, 8).map((x) => ({ title: String(x.title || '').replace(/\s+/g, ' ').trim().slice(0, 140) || hostOf(x.url), url: x.url }));
    return { answer: P.cleanResearch(answer), sources: list, searched: (searched || []).slice(0, 4) };
  };
  /* Search first, then write from the results. */
  if (plan.kind === 'key' || plan.kind === 'free') {
    const queries = [String(question).slice(0, 400), String(also || '').slice(0, 200)].filter(Boolean);
    const found = await searchAll(plan.provider || 'duckduckgo', plan.key, queries);
    if (!found.length) {
      if (plan.kind === 'free' && WEB_ENGINES.includes(engine) && engine !== 'cocoon') { /* the model's own search, below */ }
      else throw new EngineError(plan.kind === 'free'
        ? 'No quick answer for that. Add an Exa, Tavily or Firecrawl key in Settings › Your own API keys for full web search.'
        : 'The search found nothing for that. Try other words.', 'no_results');
    } else {
      if (engine === 'cocoon') {
        const r = await cocoon('research', { question, context, lang: lang || s.lang, sources: found }, 40_000);
        return done(r.answer, found, queries);
      }
      const quick = !s.assist || s.assist.quick !== false;
      const answer = await write({ system: P.researchSystem({ outLang, fromSources: true }), text: text + '\n\n' + P.researchSourcesText(found), maxTokens: 1200, fast: quick, engine });
      return done(answer, found, queries);
    }
  }
  switch (engine) {
    case 'cocoon': {
      const r = await cocoon('research', { question, context, also, lang: lang || s.lang }, 60_000);
      return done(r.answer, r.sources, r.searched);
    }
    case 'claude': return claudeResearch(await claudeModel(), system, text, done);
    case 'gemini': {
      const r = await geminiGenerate(await geminiWriteChain(), system, [{ text }], { maxTokens: 2048, tools: [{ google_search: {} }], timeoutMs: 50_000 });
      const g = r.grounding || {};
      return done(r.text, (g.groundingChunks || []).map((c) => c.web && { title: c.web.title, url: c.web.uri }), g.webSearchQueries);
    }
    case 'openai': {
      const key = await getKey('openai');
      if (!key) throw new EngineError('Add your OpenAI API key in Settings › Models.', 'no_key');
      return responsesResearch('https://api.openai.com/v1', key, await openaiModel(), system, text, [{ type: 'web_search', search_context_size: 'low' }], {}, done);
    }
    case 'openrouter': {
      const key = await getKey('openrouter');
      if (!key) throw new EngineError('Add your OpenRouter key in Settings › Your own API keys.', 'no_key');
      if (!s.openrouterModel) throw new EngineError('Choose an OpenRouter model in Models.', 'no_model');
      try {
        return await responsesResearch(OPENROUTER, key, s.openrouterModel, system, text, [{ type: 'openrouter:web_search', parameters: { max_results: 5, max_uses: 3 } }], OR_HEADERS, done);
      } catch (e) {
        if (e.code !== 'no_responses') throw e;
        /* Older route: the web plugin on chat completions. */
        const res = await fetch(OPENROUTER + '/chat/completions', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key, ...OR_HEADERS },
          body: JSON.stringify({ model: s.openrouterModel, max_tokens: 2048, plugins: [{ id: 'web', max_results: 5 }], messages: [{ role: 'system', content: system }, { role: 'user', content: text }] }),
          signal: AbortSignal.timeout(90_000),
        }).catch((e) => { throw new EngineError(netMessage(e, 'OpenRouter'), 'offline'); });
        if (!res.ok) throw new EngineError('OpenRouter: ' + res.status + ' ' + (await res.text()).slice(0, 160), 'research_failed', res.status);
        const m = ((await res.json()).choices || [])[0]?.message || {};
        return done(String(m.content || '').replace(/<think>[\s\S]*?<\/think>/g, ''), (m.annotations || []).map((a) => a.url_citation || a));
      }
    }
    default:
      throw new EngineError('Web search needs Cocoon Cloud, Claude, Gemini, OpenAI or OpenRouter. Choose one for Live insights in Settings; your own notes and meetings still answer here.', 'no_web');
  }
}
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

/* Claude with its web search tool. A long search can pause the turn: send
   it back unchanged and the server carries on. */
async function claudeResearch(model, system, text, done) {
  const apiKey = await getKey('anthropic');
  if (!apiKey) throw new EngineError('Add your Claude API key in Settings › Models.', 'no_key');
  const anthropic = new Anthropic({ apiKey });
  const tools = [{ type: 'web_search_20260318', name: 'web_search', max_uses: 3 }];
  const messages = [{ role: 'user', content: text }];
  const withFallback = /^claude-((opus|sonnet)-5-5|fable-5-2)/.test(model);
  const sources = [], searched = [];
  let msg, container = null;
  try {
    for (let turn = 0; turn < 4; turn++) {
      const params = { model, max_tokens: 8192, system, tools, messages, output_config: { effort: 'low' }, ...(container ? { container } : {}) };
      const stream = withFallback
        ? anthropic.beta.messages.stream({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
        : anthropic.messages.stream(params);
      msg = await stream.finalMessage();
      if (msg.container && msg.container.id) container = msg.container.id;
      for (const b of msg.content) {
        if (b.type === 'server_tool_use' && b.name === 'web_search' && b.input && b.input.query) searched.push(String(b.input.query));
        if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const r of b.content) sources.push({ title: r.title, url: r.url, later: true });
        if (b.type === 'text' && Array.isArray(b.citations)) for (const c of b.citations) if (c.url) sources.push({ title: c.title, url: c.url });
      }
      if (msg.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: msg.content });
    }
  } catch (e) {
    /* The library's connection error is a kind of APIError: ask first. */
    if (e instanceof Anthropic.APIConnectionError || isNetError(e)) throw new EngineError(netMessage(e, 'Claude'), 'offline');
    if (e instanceof Anthropic.AuthenticationError) throw new EngineError('Claude did not accept your API key.', 'bad_key', 401);
    if (e instanceof Anthropic.RateLimitError) throw new EngineError('Claude is rate-limiting this key. Try again in a minute.', 'rate_limited', 429);
    if (e instanceof Anthropic.APIError) throw new EngineError('Claude: ' + e.status + ' ' + e.message, 'claude_failed', e.status);
    throw new EngineError('Could not reach Claude: ' + (e.message || e), 'offline');
  }
  if (msg.stop_reason === 'refusal') throw new EngineError('Claude declined this search.', 'refusal');
  if (msg.stop_reason === 'pause_turn') throw new EngineError('The search took too long. Try a narrower question.', 'research_failed');
  const answer = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  /* Cited sources first, then whatever else the search found. */
  sources.sort((a, b) => (a.later ? 1 : 0) - (b.later ? 1 : 0));
  return done(answer, sources, searched);
}

/* OpenAI's Responses API, which OpenRouter also speaks, with a search tool. */
async function responsesResearch(base, key, model, system, text, tools, headers, done) {
  const where = serviceOf(base);
  const res = await reach(where.name, base + '/responses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key, ...headers },
    body: JSON.stringify({ model, instructions: system, input: text, tools, max_output_tokens: 4000 }),
    signal: AbortSignal.timeout(90_000),
  }, where);
  if (res.status === 404 || res.status === 405) throw new EngineError('No search route here.', 'no_responses', res.status);
  if (res.status === 401) throw new EngineError('The API key was not accepted.', 'bad_key', 401);
  if (!res.ok) throw new EngineError(model + ': ' + res.status + ' ' + (await res.text()).slice(0, 200), 'research_failed', res.status);
  const data = await res.json();
  let answer = '';
  const sources = [], searched = [];
  for (const it of data.output || []) {
    if (it.type === 'web_search_call' && it.action) for (const q of [].concat(it.action.queries || it.action.query || [])) searched.push(String(q));
    if (it.type !== 'message') continue;
    for (const c of it.content || []) {
      if (c.type !== 'output_text') continue;
      answer += c.text || '';
      for (const a of c.annotations || []) if (a.type === 'url_citation') sources.push({ title: a.title, url: a.url });
    }
  }
  if (!answer && data.output_text) answer = data.output_text;
  return done(answer.replace(/<think>[\s\S]*?<\/think>/g, ''), sources, searched);
}

/* ── who is speaking ──
   Voices V1, V2 … from the voice matcher, a recent stretch of transcript,
   the people and the agenda → [{ voice, name, confidence, why }]. Uses the
   quick model of the chosen writing engine: it runs about once a minute. */
export async function speakers({ transcript, voices, people, agenda, lang }) {
  const s = getSettings();
  if (s.write === 'cocoon') {
    const r = await cocoon('speakers', { transcript, voices, people, agenda, lang: lang || s.lang }, 40_000);
    return r.assign || [];
  }
  const o = langOpts(lang || s.lang);
  const text = await write({ system: P.speakersSystem(o), text: P.speakersUserText({ people, agenda, voices, transcript }), maxTokens: 1024, fast: true });
  return P.parseSpeakers(text);
}

/* After the notes: topics, each person's part, updated personas. */
export async function insights({ title, people, transcript, notes, personas, lang }) {
  const s = getSettings();
  if (s.write === 'cocoon') {
    const r = await cocoon('insights', { title, people, transcript, notes, personas, lang: lang || s.lang }, 70_000);
    return r.insights || null;
  }
  const o = langOpts(lang || s.lang);
  const text = await write({ system: P.insightsSystem(o), text: P.insightsUserText({ title, people, transcript: transcript.slice(-60_000), notes: (notes || '').slice(0, 12_000), personas }), maxTokens: 4096 });
  return P.parseInsights(text);
}

/* A sketch or photo the user added, read into text for the notes. */
export async function see({ image, kind, legend, title, caption, meeting }) {
  const s = getSettings();
  if (s.write === 'cocoon') {
    const r = await cocoon('see', { image, kind, legend, title, caption, meeting }, 60_000);
    return P.cleanSee(r.text);
  }
  return P.cleanSee(await write({ system: P.seeSystem({ kind, legend }), text: P.seeUserText({ title, caption, meeting }), images: [image], maxTokens: 1500, mustSee: true }));
}

/* OpenRouter's model list, so nobody types a model name from memory. Kept an
   hour. What each model takes in decides whether it can read pictures. */
let orModels = null;
export async function openrouterModels() {
  if (orModels && Date.now() - orModels.at < 3600_000) return orModels.list;
  const key = await getKey('openrouter');
  const r = await fetch(OPENROUTER + '/models', { headers: { ...(key ? { Authorization: 'Bearer ' + key } : {}), ...OR_HEADERS }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new EngineError('Couldn’t load OpenRouter’s models (' + r.status + ').', 'or_models', r.status);
  const data = (await r.json()) || {};
  const list = (Array.isArray(data.data) ? data.data : []).filter((m) => m && typeof m.id === 'string').map((m) => {
    const ins = (m.architecture && m.architecture.input_modalities) || null;
    const outs = (m.architecture && m.architecture.output_modalities) || null;
    const p = m.pricing || {};
    const perM = (v) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) * 1e6 : null);
    return { id: m.id.slice(0, 120), name: String(m.name || m.display_name || m.id).slice(0, 120), created: Number(m.created) || 0,
      images: ins ? ins.includes('image') : null, text: outs ? outs.includes('text') : true,
      inPrice: perM(p.prompt), outPrice: perM(p.completion), context: m.context_length || m.max_input_tokens || null };
  }).filter((m) => m.text !== false).sort((a, b) => b.created - a.created);
  orModels = { at: Date.now(), list };
  return list;
}

/* Roar AI's model list: it needs the key, and gives each model's price per
   million tokens and whether it reads pictures. Kept an hour. Speech, image
   and embedding models are left out: this list is for writing notes. */
let roarList = null;
export async function roarModels() {
  if (roarList && Date.now() - roarList.at < 3600_000) return roarList.list;
  const key = await getKey('roar');
  if (!key) throw new EngineError('Add your Roar AI key in Settings first; then pick a model here.', 'no_key');
  const r = await fetch(ROAR + '/models', { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new EngineError(r.status === 401 ? 'Roar AI did not accept your key.' : 'Couldn’t load Roar AI’s models (' + r.status + ').', 'roar_models', r.status);
  const data = (await r.json()) || {};
  const yes = (v) => (v === 'yes' || v === true ? true : v === 'no' || v === false ? false : null);
  const num = (v) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  const list = (Array.isArray(data.data) ? data.data : []).filter((m) => m && typeof m.id === 'string')
    .filter((m) => !/embed|tts|transcri|whisper|moderation|speech|image-gen|dall-e|imagen/i.test(m.id))
    .filter((m) => !Array.isArray(m.roar_modalities) || !m.roar_modalities.length || m.roar_modalities.some((x) => /text/i.test(String(x))))
    .map((m) => {
      const p = m.roar_pricing || {};
      return { id: m.id.slice(0, 120), name: String(m.name || m.id).slice(0, 120), created: Number(m.created) || 0,
        images: yes(m.roar_image_input), inPrice: num(p.inputPer1M), outPrice: num(p.outputPer1M), context: m.context_length || null };
    }).sort((a, b) => b.created - a.created);
  roarList = { at: Date.now(), list };
  return list;
}

/* ── key checks for Settings ── */
export async function testKey(name) {
  const key = await getKey(name);
  if (!key && name !== 'local' && name !== 'custom') return { ok: false, message: 'No key saved.' };
  try {
    if (name === 'anthropic') {
      await new Anthropic({ apiKey: key }).messages.create({ model: 'claude-haiku-5-5', max_tokens: 16, messages: [{ role: 'user', content: 'Reply with OK.' }] });
    } else if (name === 'gemini') {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': key } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
    } else if (name === 'openai') {
      const r = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: 'Bearer ' + key } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
    } else if (name === 'elevenlabs') {
      const r = await fetch('https://api.elevenlabs.io/v1/user', { headers: { 'xi-api-key': key } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
    } else if (name === 'openrouter') {
      const r = await fetch(OPENROUTER + '/key', { headers: { Authorization: 'Bearer ' + key, ...OR_HEADERS } });
      if (!r.ok) throw new Error(r.status === 401 ? 'OpenRouter did not accept that key.' : 'HTTP ' + r.status);
      const d = ((await r.json()) || {}).data || {};
      const left = d.limit_remaining != null ? ' $' + Number(d.limit_remaining).toFixed(2) + ' left on this key.' : '';
      return { ok: true, message: 'Works ✓' + left };
    } else if (name === 'roar') {
      const r = await fetch(ROAR + '/usage', { headers: { Authorization: 'Bearer ' + key } });
      if (!r.ok) throw new Error(r.status === 401 ? 'Roar AI did not accept that key.' : 'HTTP ' + r.status);
      roarList = null;
      const lim = ((await r.json()) || {}).limit || null;
      const left = lim && lim.remaining_usd != null ? ' $' + Number(lim.remaining_usd).toFixed(2) + ' left on this key' + (lim.period === 'day' ? ' today' : lim.period ? ' this ' + lim.period : '') + '.' : '';
      return { ok: true, message: 'Works ✓' + left };
    } else if (SEARCH_KEYS.includes(name)) {
      /* One small search: the only way these services check a key. */
      const n = (await searchOne(name, key, 'Colombo Sri Lanka')).filter(Boolean).length;
      return { ok: true, message: 'Works ✓' + (n ? '' : ' (no results for the test search)') };
    } else if (name === 'custom') {
      const s = getSettings();
      const r = await fetch(safeBase(s.customBase) + '/models', { headers: key ? { Authorization: 'Bearer ' + key } : {} });
      if (!r.ok) throw new Error(r.status === 401 ? 'Your service did not accept that key.' : 'HTTP ' + r.status);
    } else if (name === 'local') {
      const s = getSettings();
      const r = await fetch(s.localBase.replace(/\/+$/, '') + '/models', { headers: key ? { Authorization: 'Bearer ' + key } : {} });
      if (!r.ok) throw new Error('HTTP ' + r.status);
    }
    return { ok: true, message: 'Works ✓' };
  } catch (e) {
    if (!(e instanceof EngineError) && (e instanceof Anthropic.APIConnectionError || isNetError(e))) {
      const s = getSettings();
      const where = name === 'custom' ? serviceOf(s.customBase) : name === 'local' ? serviceOf(s.localBase) : { name: KEY_NAMES[name] || SEARCH_NAME[name] || name };
      return { ok: false, message: netMessage(e, where.name, where) };
    }
    return { ok: false, message: String(e.message || e).slice(0, 200) };
  }
}
const KEY_NAMES = { anthropic: 'Claude', gemini: 'Gemini', openai: 'OpenAI', elevenlabs: 'ElevenLabs', openrouter: 'OpenRouter', roar: 'Roar AI' };
