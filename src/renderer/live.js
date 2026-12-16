/* Live words for one input (the microphone, or the call's sound).
 *
 * Every 100 ms frame goes to a realtime speech connection (src/main/live.js)
 * as it arrives, so the words someone is saying show up while they say them
 * ("partial") and settle into a line when they pause ("final"). This end
 * keeps the last two minutes of audio so that:
 *   - after a dropped connection, whatever wasn't final yet is sent again
 *     to the next one, and nothing is lost;
 *   - each final line comes with its own audio, for telling voices apart
 *     and for the more careful second hearing in Sinhala and the mix;
 *   - if live words can't be had at all, the unfinished audio goes back to
 *     the clip-by-clip path (onFail) and the meeting carries on.
 * A connection that has heard nothing for two minutes is closed (silence is
 * billed too) and opens again, with a second of what came before, when
 * there is sound again.
 *
 * Times are meeting times in seconds, the same clock as the rest of the
 * panel. */
import { Voice, RATE } from './audio.js';

const api = window.cocoon;
const FRAME = 0.1;
const KEEP_S = 120;        // audio kept for resending and slicing
const RESEND_S = 30;       // the most that is sent again after a drop
const IDLE_S = 120;        // quiet this long: close until there is sound
const MUTE_S = 8;          // speech sent with nothing back this long: broken
const STOPPERS = new Set(['quota', 'not_approved', 'request_access', 'bad_code', 'no_key', 'bad_key', 'no_live', 'not_configured',
  'auth_error', 'quota_exceeded', 'unaccepted_terms']);

const conns = new Map();   // connection id → { stream, conn }
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  api.live.onEvent((ev) => { const x = conns.get(ev.id); if (x) x.stream.event(x.conn, ev); });
}

export class LiveStream {
  constructor({ lang, onPartial, onFinal, onFail }) {
    listen();
    this.lang = lang;
    this.onPartial = onPartial; this.onFinal = onFinal; this.onFail = onFail;
    this.buf = [];            // { pcm, rms, t, speech, stir }
    this.done = 0;            // audio before this time is final
    this.conn = null;         // the connection audio goes to now
    this.opening = false; this.wantOpen = false; this.ended = true;
    this.failed = false; this.failures = 0; this.retryAt = 0; this.plain = false; this.loose = false; this.drops = 0;
    this.vad = new Voice();
    this.lastSpeech = -1e9; this.lastStir = -1e9;
    this.finals = 0; this.lastError = '';
  }

  /* Start, or carry on after a pause, from meeting time t. */
  start(t) {
    this.ended = false;
    this.wantOpen = true;
    if (t != null) { this.done = Math.max(this.done, t); this.lastSpeech = t; }
  }

  /* One frame. Returns whether it sounds like speech (for the meters). */
  push(pcm, rms, t) {
    const speech = this.vad.isSpeech(rms);
    const stir = rms > Math.max(0.006, this.vad.floor * 2);
    if (speech) this.lastSpeech = t;
    if (stir) this.lastStir = t;
    this.buf.push({ pcm, rms, t, speech, stir });
    while (this.buf.length && this.buf[0].t < t - KEEP_S) this.buf.shift();
    if (this.failed || this.ended) return speech;
    const c = this.conn;
    if (c) {
      this.send(c, pcm, t);
      /* A connection that takes speech and gives nothing back is broken in
         a way no error says: after 8 s of it, go back to clips (they pick
         up everything not yet final, so nothing is lost). */
      if (c.started && speech && !c.finishing && (c.mute = (c.mute || 0) + FRAME) >= MUTE_S) { this.fail('no words came back'); return speech; }
      if (c.started && t - this.lastStir > IDLE_S && t - c.from > IDLE_S) this.finish({ idle: true });
    } else if (!this.opening && Date.now() >= this.retryAt && (this.wantOpen || stir)) this.connect();
    return speech;
  }

  send(c, pcm, t) {
    if (c.t0 == null) c.t0 = t;
    const out = new Int16Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) out[i] = Math.max(-1, Math.min(1, pcm[i])) * 0x7fff;
    api.live.audio({ id: c.id, pcm: out.buffer });
    c.sentTo = t + FRAME;
  }

  async connect() {
    this.opening = true;
    this.wantOpen = false;
    const r = await api.live.open({ lang: this.lang, plain: this.plain, loose: this.loose }).catch((e) => ({ ok: false, message: String(e.message || e) }));
    this.opening = false;
    if (!r.ok) { this.openFailed(r.error || 'live_failed', r.message); return; }
    if (this.ended || this.failed) { api.live.close({ id: r.id }); return; }
    const c = { id: r.id, t0: null, from: 0, started: false, finishing: false, sentTo: 0 };
    conns.set(r.id, { stream: this, conn: c });
    this.conn = c;
    /* What isn't final yet goes first, from a second before its first
       sound (most of it is often silence after a long pause). */
    const now = this.buf.length ? this.buf[this.buf.length - 1].t : 0;
    const from = Math.max(this.done, now - RESEND_S);
    const first = this.buf.find((f) => f.t >= from && f.stir);
    const backlog = first ? this.buf.filter((f) => f.t >= Math.max(from, first.t - 1)) : [];
    c.from = backlog.length ? backlog[0].t : now;
    for (const f of backlog) this.send(c, f.pcm, f.t);
  }

  openFailed(code, message) {
    this.lastError = code + (message ? ': ' + message : '');
    this.failures++;
    if (STOPPERS.has(code) || this.failures >= 4) { this.fail(code === 'quota' ? 'today’s live limit is reached' : message || code); return; }
    this.retryAt = Date.now() + 1000 * 2 ** (this.failures - 1);
    this.wantOpen = true;
  }

  /* Give up on live words for this meeting: the clip path takes over from
     the first audio that isn't final yet. */
  fail(why) {
    if (this.failed) return;
    this.failed = true;
    const c = this.conn;
    this.conn = null;
    if (c) api.live.close({ id: c.id });
    this.onPartial('', 0);
    this.onFail(String(why || 'unavailable').slice(0, 120), this.buf.filter((f) => f.t >= this.done));
  }

  event(c, ev) {
    switch (ev.kind) {
      case 'started':
        c.started = true; c.startedAt = Date.now(); this.failures = 0;
        break;
      case 'partial':
        if (ev.text) { c.unfinished = true; c.mute = 0; }
        if (c === this.conn && !c.finishing) this.onPartial(ev.text, this.startOfSpeech());
        break;
      case 'committed':
        /* Its word timings follow in a moment; if they don't, this text is
           used as it is. */
        c.mute = 0;
        c.pendingText = ev.text;
        clearTimeout(c.wait);
        c.wait = setTimeout(() => { if (c.pendingText != null) { const text = c.pendingText; c.pendingText = null; this.final(c, { text }); } }, 1500);
        break;
      case 'words':
        c.mute = 0;
        clearTimeout(c.wait); c.pendingText = null;
        this.final(c, ev);
        break;
      case 'error':
        this.lastError = ev.type + (ev.message ? ': ' + ev.message : '');
        c.error = ev.type;
        console.warn('live words:', this.lastError);
        break;
      case 'closed': {
        conns.delete(c.id);
        clearTimeout(c.wait);
        if (c.pendingText != null) { const text = c.pendingText; c.pendingText = null; this.final(c, { text }); }
        if (c.settled) c.settled();
        if (this.conn !== c) break;
        this.conn = null;
        if (this.failed || this.ended) break;
        /* An unexpected end. One that never started is a failed open; a
           refused language option is dropped and tried again. */
        if (c.error === 'invalid_request' && !this.plain) {
          if (this.lang === 'mix' && !this.loose) this.loose = true; else this.plain = true;
          this.wantOpen = true; break;
        }
        if (!c.started) { this.openFailed(c.error || 'live_failed', ev.reason); break; }
        if (STOPPERS.has(c.error)) { this.fail(this.lastError); break; }
        this.onPartial('', 0);
        /* Nothing half-heard on it: what it was sent needs no second
           sending (the last second aside, in case words were on the way). */
        if (!c.unfinished && c.sentTo) this.done = Math.max(this.done, c.sentTo - 1);
        /* A connection that keeps dying young waits longer each time, and
           after six in a row live words give up (each one costs a token). */
        if (Date.now() - (c.startedAt || 0) < 20_000) {
          if (++this.drops >= 6) { this.fail('the live connection keeps dropping'); break; }
          this.retryAt = Date.now() + Math.min(30_000, 500 * 2 ** (this.drops - 1));
        } else this.drops = 0;
        /* Talking now: back at once. Quiet: when there is sound again. */
        if (this.buf.length && this.buf[this.buf.length - 1].t - this.lastStir < 10) this.wantOpen = true;
        break;
      }
    }
  }

  /* Where the words now being said began: the first sound after the last
     final line. */
  startOfSpeech() {
    const f = this.buf.find((x) => x.t >= this.done && x.speech) || this.buf.find((x) => x.t >= this.done && x.stir);
    return f ? f.t : (this.buf.length ? this.buf[this.buf.length - 1].t : this.done);
  }

  /* A finished stretch: place it in time, cut its audio, hand it on. */
  final(c, ev) {
    const text = String(ev.text || '').trim();
    const latest = this.buf.length ? this.buf[this.buf.length - 1].t + FRAME : this.done;
    let t0 = null, t1 = null, words = null;
    const timed = (ev.words || []).filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end));
    const spoken = timed.filter((w) => w.type === 'word');
    if (spoken.length && c.t0 != null) {
      const a = c.t0 + spoken[0].start, b = c.t0 + spoken[spoken.length - 1].end;
      /* The model's word times count from the start of this connection's
         audio. Anything that doesn't fit what was actually sent is not
         trusted, and our own speech detector places the line instead. */
      if (b > a && a >= this.done - 1.5 && b <= Math.max(latest, c.sentTo) + 0.5) {
        t0 = a; t1 = b;
        /* Spaces come as tokens of their own, sometimes without times:
           they take the time of the word before. */
        let at = a;
        words = (ev.words || []).map((w) => {
          if (Number.isFinite(w.start) && Number.isFinite(w.end)) at = c.t0 + (w.start + w.end) / 2;
          return { text: w.text, at };
        });
      }
    }
    if (t0 == null) [t0, t1] = this.heard(this.done, latest - 0.5);
    this.done = Math.max(this.done, t1);
    c.unfinished = false;
    if (c.settled && c.finishing) setTimeout(c.settled, 0);
    if (!text) return;
    this.finals++;
    const from = Math.max(0, t0 - 0.15);
    this.onFinal({ text, words, t0: from, t1, pcm: this.slice(from, t1 + 0.2), language: String(ev.language || '') });
  }

  /* The span of sound between two times, by our own detector. */
  heard(a, b) {
    const s = this.buf.filter((f) => f.t >= a && f.t < b && (f.speech || f.stir));
    if (!s.length) return [Math.max(a, b - 2), Math.max(a, b)];
    return [s[0].t, s[s.length - 1].t + FRAME];
  }

  slice(a, b) {
    const parts = this.buf.filter((f) => f.t + FRAME > a && f.t < b);
    const out = new Float32Array(parts.length * 1600);
    parts.forEach((f, i) => out.set(f.pcm, i * 1600));
    return out;
  }

  /* Finish what has been heard and close: before a pause, at the end, or
     after a long quiet (idle), when it opens again on the next sound. */
  async finish({ idle = false } = {}) {
    if (!idle) { this.ended = true; this.wantOpen = false; }
    const c = this.conn;
    if (!c) return;
    this.conn = null;
    c.finishing = true;
    const waited = new Promise((r) => { c.settled = r; });
    const sure = this.lastSpeech > this.done ? 6000 : 2500;
    await api.live.commit({ id: c.id }).catch(() => {});
    await Promise.race([waited, new Promise((r) => setTimeout(r, sure))]);
    api.live.close({ id: c.id });
    this.onPartial('', 0);
  }

  /* Speech that never became a line: the service went quiet at the very
     end, or was still reconnecting when the meeting stopped. The clips
     hear it instead. */
  leftover() {
    const rest = this.buf.filter((f) => f.t >= this.done);
    let speech = 0;
    for (const f of rest) if (f.speech) speech += FRAME;
    return speech >= 0.4 ? rest : [];
  }

  /* A new meeting language: the next connection uses it. */
  setLang(lang) {
    if (lang === this.lang) return;
    this.lang = lang; this.plain = false; this.loose = false;
    if (this.conn && !this.ended) this.finish({ idle: true }).then(() => { if (!this.ended && !this.failed) this.wantOpen = true; });
  }

  status() {
    return { failed: this.failed, open: !!(this.conn && this.conn.started), finals: this.finals, done: Math.round(this.done * 10) / 10, error: this.lastError };
  }
}

export const SAMPLE_RATE = RATE;
