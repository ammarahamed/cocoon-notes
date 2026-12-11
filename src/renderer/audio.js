/* Audio helpers shared by the meeting panel and the dictation pill. */
export const RATE = 16000;
const FRAME_S = 0.1;

let ctx = null;
export async function audioContext() {
  if (ctx) { if (ctx.state === 'suspended') await ctx.resume(); return ctx; }
  ctx = new AudioContext({ latencyHint: 'interactive' });
  await ctx.audioWorklet.addModule('recorder-worklet.js');
  return ctx;
}

/* One input (microphone or the computer's sound) → 100 ms frames. */
export class Track {
  constructor(stream, onFrame) { this.stream = stream; this.onFrame = onFrame; }
  async start() {
    const c = await audioContext();
    this.src = c.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(c, 'cocoon-recorder');
    this.sink = c.createGain(); this.sink.gain.value = 0;   // keeps the node pulled, silently
    this.src.connect(this.node); this.node.connect(this.sink); this.sink.connect(c.destination);
    this.node.port.onmessage = (e) => this.onFrame(e.data.pcm, e.data.rms);
    return this;
  }
  pause() { this.node && this.node.port.postMessage('pause'); }
  resume() { this.node && this.node.port.postMessage('resume'); }
  stop() {
    try { this.src && this.src.disconnect(); this.node && this.node.disconnect(); this.sink && this.sink.disconnect(); } catch { /* gone */ }
    for (const t of this.stream.getTracks()) t.stop();
  }
}

/* Speech detector with a noise floor that follows the room. */
export class Voice {
  constructor() { this.floor = 0.004; }
  isSpeech(rms) {
    if (rms < this.floor * 1.5) this.floor = Math.max(0.0015, this.floor * 0.95 + rms * 0.05);
    else this.floor = Math.min(0.03, this.floor * 1.0015);
    return rms > Math.max(0.01, this.floor * 3);
  }
}

/* Cuts a stream of frames into clips at natural pauses: at least `min`
   seconds, cut at the first 0.6 s pause after that, never longer than `max`.
   Clips with almost no speech are dropped (silence makes speech models
   invent words). */
export class Chunker {
  constructor({ min = 8, max = 20, onChunk }) {
    this.min = min; this.max = max; this.onChunk = onChunk;
    this.frames = []; this.speech = 0; this.quiet = 0; this.t = 0; this.t0 = 0; this.voice = new Voice();
    this.lastSpeechAt = 0;
  }
  push(pcm, rms) {
    if (!this.frames.length) this.t0 = this.t;
    const s = this.voice.isSpeech(rms);
    this.frames.push(pcm);
    this.t += FRAME_S;
    if (s) { this.speech++; this.quiet = 0; this.lastSpeechAt = this.t; } else this.quiet++;
    const len = this.frames.length * FRAME_S;
    if ((len >= this.min && this.quiet >= 6) || len >= this.max) this.flush();
    return s;
  }
  flush() {
    const frames = this.frames;
    const speech = this.speech;
    this.frames = []; this.speech = 0; this.quiet = 0;
    if (speech < 4) return;                // under 0.4 s of speech
    this.onChunk({ pcm: join(frames), t0: this.t0, seconds: frames.length * FRAME_S });
  }
}

export function join(frames) {
  const out = new Float32Array(frames.reduce((n, f) => n + f.length, 0));
  let o = 0;
  for (const f of frames) { out.set(f, o); o += f.length; }
  return out;
}

/* 16-bit mono WAV. */
export function wav(pcm, rate = RATE) {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  /* Gentle gain so quiet speakers reach a useful level, without clipping. */
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) { const a = Math.abs(pcm[i]); if (a > peak) peak = a; }
  const g = peak > 0 && peak < 0.5 ? Math.min(4, 0.7 / peak) : 1;
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i] * g)) * 0x7fff, true);
  return buf;
}

/* Split a long recording at its quietest moments into parts of at most
   `maxS` seconds (cloud speech models take about a minute per request). */
export function splitLong(pcm, maxS = 55, rate = RATE) {
  const max = maxS * rate;
  if (pcm.length <= max) return [pcm];
  const parts = [];
  let start = 0;
  while (pcm.length - start > max) {
    const from = start + Math.floor(max * 0.6), to = start + max;
    let best = to, bestE = Infinity;
    for (let i = from; i + 1600 <= to; i += 800) {
      let e = 0;
      for (let k = i; k < i + 1600; k++) e += pcm[k] * pcm[k];
      if (e < bestE) { bestE = e; best = i + 800; }
    }
    parts.push(pcm.subarray(start, best));
    start = best;
  }
  parts.push(pcm.subarray(start));
  return parts;
}
