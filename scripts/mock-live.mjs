/* Test stand-in for Cocoon Cloud and the live speech service, so live words
 * can be tested end to end without an account, a key or the keychain.
 * Not packaged with the app.
 *
 *   node scripts/mock-live.mjs [port]           (default 8797)
 *   COCOON_NOTES_TEST=1 COCOON_NOTES_API=http://127.0.0.1:8797/ \
 *   COCOON_NOTES_LIVE_WS=ws://127.0.0.1:8797/v1/speech-to-text/realtime npx electron . …
 *
 * The speech side behaves like the realtime service: a session_started,
 * a partial every few frames while there is sound, and after 0.6 s of quiet
 * (or a commit) committed_transcript and committed_transcript_with_timestamps
 * with word times counted from the start of the connection's audio. The
 * words name where they came from ("c2s3w4" = connection 2, stretch 3, word
 * 4) so a test can check nothing is lost or doubled.
 *
 * MOCK_LIVE_REFUSE=quota makes every token request fail that way;
 * MOCK_LIVE_SKIP=2,3 answers those commits with nothing (speech missed);
 * MOCK_LIVE_DROP=<seconds> closes each connection after that much audio;
 * MOCK_LIVE_MUTE=1 takes the audio and never answers; MOCK_LIVE_MUTE_AFTER=<s>
 * stops answering after that much audio. MOCK_LIVE_HINDI=1 answers in
 * Hindi letters (language hin), as the real model sometimes does for
 * Sinhala, and the careful pass answers in Sinhala; MOCK_LIVE_TANGLISH=1
 * writes English in Tamil letters (language tam), and the careful pass
 * answers in English; MOCK_REFINE_FAIL_FIRST=<n>
 * makes the first n careful passes fail the way Cocoon Cloud does when Gemini
 * is busy (engine none); MOCK_LIVE_REFUSE_LANGS=1 refuses a connection that
 * lists secondary_languages. MOCK_OFFLINE_FIRST=<n> drops the connection on
 * the first n clips, the way a dead Wi-Fi does, so the backup offline model
 * steps in (run the app with COCOON_NOTES_FAKE_LOCAL=1). */
import http from 'node:http';
import crypto from 'node:crypto';

const PORT = Number(process.argv[2] || 8797);
const REFUSE = process.env.MOCK_LIVE_REFUSE || '';
const DROP = Number(process.env.MOCK_LIVE_DROP || 0);
const MUTE = process.env.MOCK_LIVE_MUTE === '1';   // take audio, never answer
const MUTE_AFTER = Number(process.env.MOCK_LIVE_MUTE_AFTER || 0);   // …after this much audio
const HINDI = process.env.MOCK_LIVE_HINDI === '1';
const TANGLISH = process.env.MOCK_LIVE_TANGLISH === '1';   // English heard as Tamil letters
const REFINE_FAIL_FIRST = Number(process.env.MOCK_REFINE_FAIL_FIRST || 0);
const REFUSE_LANGS = process.env.MOCK_LIVE_REFUSE_LANGS === '1';
const OFFLINE_FIRST = Number(process.env.MOCK_OFFLINE_FIRST || 0);
const SKIP = new Set(String(process.env.MOCK_LIVE_SKIP || '').split(',').filter(Boolean).map(Number));   // these commits come back empty: speech that was missed
let dropped = 0;
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);
let tokens = 0, connections = 0;
const stats = { tokens: 0, refines: 0, clips: 0, commits: 0, connections: [], cues: 0, research: 0, asks: 0, lastCue: null, lastAsk: null, web: [], lastResearch: null };

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/stats') { res.end(JSON.stringify(stats)); return; }
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    let b = {};
    try { b = JSON.parse(body || '{}'); } catch { /* empty */ }
    const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    /* Stand-ins for the web search services (COCOON_NOTES_SEARCH_MOCK). */
    const web = req.url.match(/^\/web\/(exa|tavily|firecrawl|ddg)\//);
    if (web) {
      const p = web[1], q = p === 'ddg' ? new URL(req.url, 'http://x').searchParams.get('q') : b.query;
      const auth = req.headers['x-api-key'] || req.headers.authorization || '';
      stats.web.push({ p, auth: auth ? auth.replace(/[A-Za-z0-9]{4}$/, '****') : '', q });
      if (/bad/.test(auth)) return send(401, { error: 'invalid key' });
      const text = 'Workshop venues in Kandy charge Rs. 40,000 a day with lunch in 2026, ' + p + ' says, for the query ' + q + '.';
      if (p === 'exa') return send(200, { results: [{ title: 'Exa result: ' + q, url: 'https://venues.example.lk/' + p + '/1', publishedDate: '2026-11-01', text }, { title: 'Second', url: 'https://news.example.lk/2', text: text + ' More.' }] });
      if (p === 'tavily') return send(200, { results: [{ title: 'Tavily result: ' + q, url: 'https://venues.example.lk/' + p + '/1', content: text, score: 0.9 }] });
      if (p === 'firecrawl') return send(200, { success: true, data: { web: [{ title: 'Firecrawl result: ' + q, url: 'https://venues.example.lk/' + p + '/1', description: text }] } });
      return send(200, /nothing/.test(q) ? { AbstractText: '', RelatedTopics: [] } : { Heading: 'Kandy', AbstractText: text, AbstractURL: 'https://en.wikipedia.org/wiki/Kandy', AbstractSource: 'Wikipedia', RelatedTopics: [{ Text: 'Kandy Lake - a lake in Kandy', FirstURL: 'https://duckduckgo.com/Kandy_Lake' }] });
    }
    log('op', b.op, b.purpose || '');
    switch (b.op) {
      case 'version': return send(200, { ok: true, version: process.env.MOCK_VERSION || '9.9.9', page: 'https://mycocoon.life/notes-app' });
      case 'verify': return send(200, { ok: true, remaining: 40 });
      case 'start': return send(200, { ok: true, remaining: 39 });
      case 'live':
        if (REFUSE) return send(REFUSE === 'quota' ? 429 : 502, { ok: false, error: REFUSE, message: 'mock refused: ' + REFUSE });
        stats.tokens++;
        return send(200, { ok: true, token: 'tok-' + (++tokens), model: 'scribe_v3_live' });
      case 'transcribe': {
        const secs = Math.round(((Buffer.from(String(b.audio || ''), 'base64').length - 44) / 32000) * 10) / 10;
        if (b.purpose === 'refine') {
          stats.refines++;
          if (stats.refines <= REFINE_FAIL_FIRST) return send(200, { ok: true, text: '', engine: 'none', note: 'Gemini 503: busy' });
          return send(200, { ok: true, text: HINDI ? 'හරි, තේරෙනවා (' + secs + ' s).' : TANGLISH ? 'And that is right (' + secs + ' s).' : 'Refined (' + secs + ' s)' + (b.lang && b.lang !== 'mix' ? ' in ' + b.lang : '') + '.', engine: 'gemini', model: 'mock' });
        }
        if (dropped < OFFLINE_FIRST) { dropped++; stats.dropped = dropped; log('dropping clip', dropped); req.socket.destroy(); return; }
        stats.clips++;
        /* A clip heard in another language says which, so a test can tell. */
        return send(200, { ok: true, text: 'Clip of ' + secs + ' s' + (b.lang && b.lang !== 'en' ? ' in ' + b.lang : '') + '.', engine: 'gemini', model: 'mock' });
      }
      case 'notes': return send(200, { ok: true, notes: '## Summary\n- Mock notes.' });
      /* Live insights: a card every call; every second one carries a
         question asked of the user. */
      case 'cue': {
        stats.cues++;
        stats.lastCue = { chars: String(b.transcript || '').length, me: b.me || '', given: String(b.given || '').split('\n').filter(Boolean).length, topics: b.topics || '' };
        return send(200, { ok: true, cue: { topic: 'Workshop venue ' + stats.cues, points: ['Ask what the venue costs per day', 'Point ' + stats.cues + ': compare with Kandy'],
          facts: [{ text: 'Budget is Rs. 25,000', at: '00:05' }], searches: ['Colombo workshop venue prices 2026', 'Kandy hotel conference rates'],
          question: stats.cues % 2 === 0 ? { who: 'Them', text: 'What do you think about the venue?', at: '00:20' } : null, keywords: ['venue', 'Kandy'] } });
      }
      case 'research':
        stats.research++;
        stats.lastResearch = { question: b.question, also: b.also || '', sources: Array.isArray(b.sources) ? b.sources.length : 0 };
        return send(200, { ok: true, answer: 'Mock research for: ' + b.question + '\n• Day rates start at Rs. 40,000 (Example Board, 2026)', sources: [{ title: 'Example source', url: 'https://example.org/venues' }], searched: [b.question] });
      case 'ask':
        stats.asks++;
        stats.lastAsk = { question: b.question, excerpts: (String(b.myNotes || '').match(/^\[\d+\]/gm) || []).length };
        return send(200, { ok: true, answer: 'Mock answer to: ' + b.question + (stats.lastAsk.excerpts ? ' Last time you chose the Kandy venue [1].' : '') });
      default: return send(200, { ok: true });
    }
  });
});

/* ── a minimal WebSocket server (RFC 6455: text, close, ping) ── */
function frame(op, payload) {
  const p = Buffer.from(payload);
  const head = p.length < 126 ? Buffer.from([0x80 | op, p.length])
    : p.length < 65536 ? Buffer.from([0x80 | op, 126, p.length >> 8, p.length & 255])
      : (() => { const h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(p.length), 2); return h; })();
  return Buffer.concat([head, p]);
}

server.on('upgrade', (req, socket) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/v1/speech-to-text/realtime') { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  const id = ++connections;
  let sec = 0;
  const q = Object.fromEntries(url.searchParams);
  const info = { id, token: q.token, model_id: q.model_id, language_code: q.language_code || '', multilang_mode: q.multilang_mode || '', secondary: url.searchParams.getAll('secondary_languages'), audio: 0, stretches: 0 };
  stats.connections.push(info);
  log('ws open', id, JSON.stringify({ ...q, token: q.token ? 'given' : 'MISSING' }));
  const say = (o) => { if (!socket.destroyed && !((MUTE || (MUTE_AFTER && sec >= MUTE_AFTER)) && o.message_type !== 'session_started')) socket.write(frame(1, JSON.stringify(o))); };
  const close = (code) => { if (!socket.destroyed) { const p = Buffer.alloc(2); p.writeUInt16BE(code); socket.write(frame(8, p)); socket.end(); } };
  if (!q.token || !q.token.startsWith('tok-')) { say({ message_type: 'auth_error', error: 'bad token' }); close(1008); return; }
  if (REFUSE_LANGS && info.secondary.length) { info.refused = true; say({ message_type: 'invalid_request', error: 'secondary_languages is not allowed here' }); close(1008); return; }
  say({ message_type: 'session_started', session_id: 'mock-' + id, config: { model_id: q.model_id } });

  let quiet = 0, seg = null, n = 0;
  const commit = () => {
    stats.commits++;
    if (!seg) { say({ message_type: 'committed_transcript', text: '' }); return; }
    const words = [];
    seg.words.forEach((w, i) => {
      if (i) words.push({ text: ' ', start: w.start, end: w.start, type: 'spacing' });
      words.push({ text: w.text, start: Math.round(w.start * 1000) / 1000, end: Math.round(w.end * 1000) / 1000, type: 'word', logprob: -0.1 });
    });
    const text = SKIP.has(stats.commits) ? '' : seg.words.map((w) => w.text).join(' ');
    if (!text) words.length = 0;
    say({ message_type: 'committed_transcript', text });
    setTimeout(() => say({ message_type: 'committed_transcript_with_timestamps', text, language_code: HINDI ? 'hin' : TANGLISH ? 'tam' : 'en', words }), 30);
    info.stretches++;
    seg = null;
  };
  const chunk = (m) => {
    const pcm = Buffer.from(String(m.audio_base_64 || ''), 'base64');
    const secs = pcm.length / 32000;
    let sq = 0;
    for (let i = 0; i + 1 < pcm.length; i += 2) { const v = pcm.readInt16LE(i) / 32768; sq += v * v; }
    const rms = pcm.length ? Math.sqrt(sq / (pcm.length / 2)) : 0;
    if (secs) {
      if (rms > 0.02) {
        quiet = 0;
        if (!seg) { seg = { n: ++n, words: [], next: sec }; log('speech', id, 'stretch', seg.n, 'at audio', sec.toFixed(2) + 's', 'wall', Date.now()); }
        while (seg.next <= sec + secs) {
          seg.words.push({ text: HINDI ? ['हिंदी', 'नहीं', 'धन्यवाद', 'कौन'][seg.words.length % 4] : TANGLISH ? ['அண்ட்', 'ரைட்', 'தட்', 'ஓகே'][seg.words.length % 4] : 'c' + id + 's' + seg.n + 'w' + (seg.words.length + 1), start: seg.next, end: seg.next + 0.35 });
          seg.next += 0.4;
        }
        say({ message_type: 'partial_transcript', text: seg.words.map((w) => w.text).join(' ') });
      } else if (seg) {
        quiet += secs;
        if (quiet >= 0.6) commit();
      }
      sec += secs; info.audio = Math.round(sec * 10) / 10;
      if (DROP && sec >= DROP) { log('ws drop', id); close(1011); return; }
    }
    if (m.commit) commit();
  };

  let buf = Buffer.alloc(0);
  socket.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 2) return;
      const op = buf[0] & 15, masked = buf[1] & 128;
      let len = buf[1] & 127, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const mask = masked ? buf.subarray(off, off + 4) : null;
      if (masked) off += 4;
      if (buf.length < off + len) return;
      const p = Buffer.from(buf.subarray(off, off + len));
      if (mask) for (let i = 0; i < p.length; i++) p[i] ^= mask[i & 3];
      buf = buf.subarray(off + len);
      if (op === 8) { log('ws closed by app', id); close(1000); return; }
      if (op === 9) { socket.write(frame(10, p)); continue; }
      if (op === 1) { try { chunk(JSON.parse(p.toString('utf8'))); } catch (e) { log('bad message', e.message); } }
    }
  });
  socket.on('error', () => {});
});

server.listen(PORT, '127.0.0.1', () => log('mock live on', PORT));
