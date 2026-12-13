/* Live words: one realtime speech connection per input (your microphone,
 * the call's sound), so words appear while people are still talking
 * instead of after each clip.
 *
 * The panel sends 100 ms of 16 kHz audio at a time; this end holds the
 * WebSocket to ElevenLabs Scribe and passes back what it hears: the words
 * so far ("partial", which keep changing) and each finished stretch of
 * speech ("committed", final, with word timings). The socket opens with a
 * single-use token from Cocoon Cloud or from your own ElevenLabs key
 * (engines.liveToken); the key itself never goes near it.
 *
 * Deliberately thin. The panel (src/renderer/live.js) decides when to
 * connect, what to send again after a drop, and where lines go. */
import { liveToken } from './engines.js';

const ENDPOINT = (process.env.COCOON_NOTES_TEST === '1' && process.env.COCOON_NOTES_LIVE_WS)
  || 'wss://api.elevenlabs.io/v1/speech-to-text/realtime';
const MAX_QUEUED = 600;   // a minute of audio waiting for the socket to open

const conns = new Map();
let nextId = 0;

/* What the connection is told. A finished stretch ends after 0.6 s of
   quiet: short enough to keep lines arriving, long enough not to cut people
   off mid-thought. The Sri Lankan mix and "any language" follow switches
   between languages mid-sentence; a named language is a hint. `plain`
   drops both, for a model that refuses them. */
function query(token, model, lang, plain) {
  const q = new URLSearchParams({
    model_id: model, token, audio_format: 'pcm_16000', commit_strategy: 'vad',
    vad_silence_threshold_secs: '0.6', include_timestamps: 'true',
  });
  if (!plain) {
    if (!lang || lang === 'mix' || lang === 'any') q.set('multilang_mode', 'true');
    else if (/^[a-z]{2,3}$/.test(lang)) q.set('language_code', lang);
  }
  return q.toString();
}

export async function open(sender, { lang, plain }) {
  let t;
  try { t = await liveToken(); } catch (e) { return { ok: false, error: e.code || 'live_failed', message: e.message }; }
  const id = ++nextId;
  const c = { id, sender, open: false, closed: false, queue: [] };
  const emit = (ev) => { if (!sender.isDestroyed()) sender.send('live:event', { id, ...ev }); };
  let ws;
  try { ws = new WebSocket(ENDPOINT + '?' + query(t.token, t.model, lang, !!plain)); } catch (e) {
    return { ok: false, error: 'live_failed', message: String(e.message || e) };
  }
  c.ws = ws;
  conns.set(id, c);
  ws.onopen = () => { c.open = true; for (const m of c.queue) ws.send(m); c.queue = []; };
  ws.onmessage = (e) => {
    let m;
    try { m = JSON.parse(typeof e.data === 'string' ? e.data : Buffer.from(e.data).toString('utf8')); } catch { return; }
    const type = String(m.message_type || '');
    if (type === 'session_started') emit({ kind: 'started' });
    else if (type === 'partial_transcript') emit({ kind: 'partial', text: String(m.text || '') });
    else if (type === 'committed_transcript') emit({ kind: 'committed', text: String(m.text || '') });
    else if (type === 'committed_transcript_with_timestamps') {
      emit({
        kind: 'words', text: String(m.text || ''), language: String(m.language_code || ''),
        words: (Array.isArray(m.words) ? m.words : []).map((w) => ({ text: String(w.text || ''), start: Number(w.start), end: Number(w.end), type: String(w.type || 'word') })),
      });
    } else if (m.error || /error|exceeded|limited|overflow|exhausted|throttled|unaccepted|insufficient/.test(type)) {
      emit({ kind: 'error', type, message: String(m.error || m.message || '').slice(0, 300) });
    }
  };
  ws.onerror = () => { /* onclose follows with the details */ };
  ws.onclose = (e) => {
    c.closed = true;
    conns.delete(id);
    emit({ kind: 'closed', code: e.code, reason: String(e.reason || '').slice(0, 200) });
  };
  return { ok: true, id, model: t.model };
}

function sendMsg(c, msg) {
  if (c.open) { try { c.ws.send(msg); } catch { /* closing */ } } else if (c.queue.length < MAX_QUEUED) c.queue.push(msg);
}

/* 16-bit little-endian mono PCM at 16 kHz. */
export function audio({ id, pcm }) {
  const c = conns.get(id);
  if (!c || c.closed || !pcm) return;
  sendMsg(c, JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: Buffer.from(pcm).toString('base64'), commit: false, sample_rate: 16000 }));
}

/* Finish what has been heard so far (before a pause or the end). */
export function commit({ id }) {
  const c = conns.get(id);
  if (!c || c.closed) return false;
  sendMsg(c, JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: '', commit: true, sample_rate: 16000 }));
  return true;
}

export function close({ id }) {
  const c = conns.get(id);
  if (!c) return false;
  try { c.ws.close(1000); } catch { /* gone */ }
  return true;
}

/* A panel that reloads or closes takes its connections with it. */
export function closeFor(sender) {
  for (const c of conns.values()) if (c.sender === sender) { try { c.ws.close(1000); } catch { /* gone */ } }
}
