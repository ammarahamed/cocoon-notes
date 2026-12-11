/* Every model the app can use, behind four calls: hear, notes, polish, ask.
 *
 * Hearing (speech to text): Cocoon Cloud (free, through mycocoon.life),
 * your own Gemini, ElevenLabs or OpenAI key, or a Whisper model running on
 * this computer. Writing (notes, dictation clean-up, questions): Cocoon Cloud,
 * your own Claude, Gemini or OpenAI key, or a local model through Ollama or
 * LM Studio. The prompts are the same file the website uses
 * (src/shared/_notetaker_prompts.js), so every engine fills a template the
 * same way. */
import { app } from 'electron';
import Anthropic from '@anthropic-ai/sdk';
import { getSettings, getKey } from './store.js';
import * as P from '../shared/_notetaker_prompts.js';
import { TEMPLATE_BY_ID } from '../shared/_notetaker_templates.js';

const COCOON_API = 'https://mycocoon.life/api/notetaker';
const client = () => 'notes-desktop/' + app.getVersion();
const b64 = (buf) => Buffer.from(buf).toString('base64');

export class EngineError extends Error {
  constructor(message, code, status) { super(message); this.code = code || 'engine_error'; this.status = status || 0; }
}

/* ── Cocoon Cloud ── */
export async function cocoon(op, body, timeoutMs = 60_000) {
  const s = getSettings();
  let res;
  try {
    res = await fetch(COCOON_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cocoon-Client': client() },
      body: JSON.stringify({ op, email: s.cocoonEmail, code: await getKey('cocoonCode'), ...body }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new EngineError('Could not reach Cocoon Cloud. Check your internet connection.', 'offline');
  }
  let data = {};
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || data.ok === false) {
    const code = data.error || 'http_' + res.status;
    const msg = data.message || {
      bad_code: 'Your Cocoon access code was not accepted. Check the email and code in Settings.',
      quota: 'That is all the free Cocoon Cloud use for today.',
    }[code] || 'Cocoon Cloud said: ' + code;
    throw new EngineError(msg, code, res.status);
  }
  return data;
}

/* ── Gemini (your key) ── */
const busy = new Map();
const dead = new Set();
async function geminiGenerate(models, system, parts, { maxTokens = 4096, level = 'low', timeoutMs = 45_000 } = {}) {
  const key = await getKey('gemini');
  if (!key) throw new EngineError('Add your Gemini API key in Settings › Models.', 'no_key');
  const errs = [];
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
          body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts }], generationConfig }),
          signal: AbortSignal.timeout(timeoutMs),
        });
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
        if (text) return { text, model };
        errs.push(model + ' empty'); break;
      } catch (e) {
        if (e instanceof EngineError) throw e;
        busy.set(model, Date.now() + 30_000); errs.push(model + ' ' + (e.message || e)); break;
      }
    }
  }
  throw new EngineError('Gemini could not answer: ' + errs.join(' | '), 'gemini_failed');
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
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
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
async function chat(base, key, model, system, text, images, maxTokens) {
  const content = images && images.length
    ? [...images.map((d) => ({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + d } })), { type: 'text', text }]
    : text;
  const send = (c) => fetch(base.replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
    body: JSON.stringify({ model, max_completion_tokens: maxTokens, messages: [{ role: 'system', content: system }, { role: 'user', content: c }] }),
    signal: AbortSignal.timeout(240_000),
  });
  let res;
  try { res = await send(content); } catch (e) {
    throw new EngineError('Could not reach ' + base + '. ' + (/localhost|127\.0\.0\.1/.test(base) ? 'Is Ollama or LM Studio running?' : ''), 'offline');
  }
  /* A text-only local model refuses images: try again without them. */
  if (!res.ok && images && images.length && res.status < 500) res = await send(text);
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
  /* Opus and Sonnet 5.5 re-run a declined request on Anthropic's
     recommended fallback model inside the same call. */
  const withFallback = /^claude-(opus|sonnet)-5-5/.test(model);
  try {
    const params = { model, max_tokens: maxTokens, system, messages: [{ role: 'user', content }] };
    const stream = withFallback
      ? anthropic.beta.messages.stream({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
      : anthropic.messages.stream(params);
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') throw new EngineError('Claude declined this request.', 'refusal');
    return msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  } catch (e) {
    if (e instanceof EngineError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new EngineError('Claude did not accept your API key.', 'bad_key', 401);
    if (e instanceof Anthropic.RateLimitError) throw new EngineError('Claude is rate-limiting this key. Try again in a minute.', 'rate_limited', 429);
    if (e instanceof Anthropic.APIError) throw new EngineError('Claude: ' + e.status + ' ' + e.message, 'claude_failed', e.status);
    throw new EngineError('Could not reach Claude: ' + (e.message || e), 'offline');
  }
}

/* One call for every writing engine. `fast` picks the quick model of each
   family for dictation, where a second matters more than depth. */
async function write({ system, text, images, maxTokens = 4096, fast = false }) {
  const s = getSettings();
  switch (s.write) {
    case 'claude':
      return claude(fast ? 'claude-haiku-5-5' : s.claudeModel, system, text, images, fast ? 2048 : Math.max(maxTokens, 8192));
    case 'gemini': {
      const parts = (images || []).map((d) => ({ inlineData: { mimeType: 'image/jpeg', data: d } }));
      parts.push({ text });
      const models = fast ? ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', s.geminiWrite] : [s.geminiWrite, 'gemini-4-hydrogen', 'gemini-3.8-flash'];
      return (await geminiGenerate(models, system, parts, { maxTokens, level: fast ? 'minimal' : 'low' })).text;
    }
    case 'openai':
      if (!await getKey('openai')) throw new EngineError('Add your OpenAI API key in Settings › Models.', 'no_key');
      return chat('https://api.openai.com/v1', await getKey('openai'), fast ? 'gpt-6-luna' : s.openaiModel, system, text, images, maxTokens);
    case 'local':
      return chat(s.localBase, await getKey('local'), s.localModel, system, text, images, maxTokens);
    default:
      throw new EngineError('Unknown writing engine ' + s.write, 'bad_engine');
  }
}

/* ── hearing ── */
let localHearFn = null;   // set by main.js: runs Whisper in the hidden engine window
export function setLocalHear(fn) { localHearFn = fn; }

const ISO3 = { si: 'sin', ta: 'tam', en: 'eng' };

export async function hear({ wav, lang, script, prev, purpose, smart, sourceText }) {
  const s = getSettings();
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
      return { text: r.smart ? String(r.text || '').trim() : P.cleanHeard(r.text), engine: r.engine || 'cocoon', model: r.model, smart: !!r.smart };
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
      if (ISO3[lang]) form.append('language_code', ISO3[lang]);
      form.append('tag_audio_events', 'false');
      const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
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
      if (lang !== 'mix') form.append('language', lang);
      if (s.vocab) form.append('prompt', s.vocab.slice(0, 600));
      const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: form, signal: AbortSignal.timeout(45_000),
      });
      if (res.status === 401) throw new EngineError('OpenAI did not accept your API key.', 'bad_key', 401);
      if (!res.ok) throw new EngineError('OpenAI: ' + res.status + ' ' + (await res.text()).slice(0, 160), 'stt_failed', res.status);
      const data = await res.json();
      return { text: String(data.text || '').trim(), engine: 'openai', model: s.openaiHear };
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
    title, date, duration, vocab: s.vocab, notesLang: s.notesLang, mixed: (lang || s.lang) !== 'en',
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
export async function ask({ question, transcript, myNotes, images, lang, people }) {
  const s = getSettings();
  const shots = s.includeShots ? (images || []).slice(-3) : [];
  if (s.write === 'cocoon') {
    const r = await cocoon('ask', { question, transcript, myNotes, images: shots, lang: lang || s.lang, vocab: s.vocab.slice(0, 300), people: people || '' }, 60_000);
    return r.answer;
  }
  const o = { mixed: (lang || s.lang) !== 'en', vocab: s.vocab, images: shots.length > 0 };
  return P.cleanPolished(await write({ system: P.askSystem(o), text: P.askUserText(transcript, myNotes, question, people), images: shots, maxTokens: 1500 }));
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
  const o = { mixed: (lang || s.lang) !== 'en' };
  const text = await write({ system: P.speakersSystem(o), text: P.speakersUserText({ people, agenda, voices, transcript }), maxTokens: 1024, fast: true });
  return P.parseSpeakers(text);
}

/* ── key checks for Settings ── */
export async function testKey(name) {
  const key = await getKey(name);
  if (!key && name !== 'local') return { ok: false, message: 'No key saved.' };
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
    } else if (name === 'local') {
      const s = getSettings();
      const r = await fetch(s.localBase.replace(/\/+$/, '') + '/models', { headers: key ? { Authorization: 'Bearer ' + key } : {} });
      if (!r.ok) throw new Error('HTTP ' + r.status);
    }
    return { ok: true, message: 'Works ✓' };
  } catch (e) {
    return { ok: false, message: String(e.message || e).slice(0, 200) };
  }
}
