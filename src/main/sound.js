/* The meeting's sound, kept for a short while so a line can be heard again:
 * in another language, or every line from a moment on.
 *
 * Each input (your microphone "me", the computer's sound "them") is one file
 * of 16 kHz 16-bit samples, where a sample's place in the file is its time
 * in the meeting. The files are locked (AES-256-CTR) with a key that only
 * ever exists in this app's memory, so a copied file, or one a crash left
 * behind, is noise. They live in the app's own data folder under a random
 * name, never in the meetings folder, and are deleted 5 minutes after the
 * meeting ends, when the app quits, and at the next start if anything is
 * left. Nothing here is sent anywhere: a line heard again goes to the same
 * hearing model as before. "Save a copy" is the one way to keep the sound,
 * as a WAV in the meeting's folder, and only because you asked. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { app } from 'electron';

export const RATE = 16000;
export const KEEP_AFTER_MS = (process.env.COCOON_NOTES_TEST === '1' && Number(process.env.COCOON_NOTES_SOUND_MS)) || 5 * 60_000;
const MAX_BYTES = 6 * 3600 * RATE * 2;   // six hours a track
const TRACKS = new Set(['me', 'them']);
const kept = new Map();   // meeting id -> { key, dir, tracks: { who: { fd, nonce, base, size } }, index, ended, timer }
let onGone = () => {};

const root = () => path.join(app.getPath('userData'), 'sound');

/* Called with a meeting id when its sound is deleted. */
export function whenGone(fn) { onGone = fn; }

/* Start of the app: no meeting is running, so nothing kept can be wanted. */
export function clearAll() {
  for (const id of [...kept.keys()]) drop(id);
  try { fs.rmSync(root(), { recursive: true, force: true }); } catch { /* not there */ }
}

export function begin(id) {
  if (kept.has(id)) return;
  const dir = path.join(root(), crypto.randomUUID());
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  kept.set(id, { key: crypto.randomBytes(32), dir, tracks: {}, index: [], ended: 0, timer: null });
}

export function end(id) {
  const e = kept.get(id);
  if (!e || e.ended) return;
  e.ended = Date.now();
  e.timer = setTimeout(() => drop(id), KEEP_AFTER_MS);
}

export function drop(id) {
  const e = kept.get(id);
  if (!e) return;
  clearTimeout(e.timer);
  for (const t of Object.values(e.tracks)) { try { fs.closeSync(t.fd); } catch { /* closed */ } }
  try { fs.rmSync(e.dir, { recursive: true, force: true }); } catch { /* gone */ }
  e.key.fill(0);
  kept.delete(id);
  try { onGone(id); } catch { /* no one listening */ }
}

export const has = (id) => kept.has(id);

/* How long it's kept for: null while the meeting runs. */
export function status(id) {
  const e = kept.get(id);
  if (!e) return { kept: false };
  const seconds = Math.max(0, ...Object.values(e.tracks).map((t) => (t.base + t.size) / 2 / RATE));
  return { kept: true, live: !e.ended, left: e.ended ? Math.max(0, e.ended + KEEP_AFTER_MS - Date.now()) : null, seconds };
}

/* CTR keystream from any byte of the file: each track has its own nonce. */
function lock(e, t, buf, pos) {
  const iv = Buffer.alloc(16);
  t.nonce.copy(iv, 0);
  const block = Math.floor(pos / 16);
  iv.writeUInt32BE(Math.floor(block / 2 ** 32) >>> 0, 8);
  iv.writeUInt32BE(block >>> 0, 12);
  const c = crypto.createCipheriv('aes-256-ctr', e.key, iv);
  const skip = pos % 16;
  if (skip) c.update(Buffer.alloc(skip));
  return c.update(buf);
}

/* Samples (Int16) from `at` seconds into the meeting. */
export function write(id, who, at, pcm) {
  const e = kept.get(id);
  if (!e || e.ended || !TRACKS.has(who) || !pcm || !pcm.byteLength) return false;
  let buf = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength - (pcm.byteLength % 2));
  const pos = Math.max(0, Math.round(Number(at) * RATE) || 0) * 2;
  let t = e.tracks[who];
  if (!t) {
    t = e.tracks[who] = { fd: fs.openSync(path.join(e.dir, who + '.pcm'), 'w+', 0o600), nonce: crypto.randomBytes(8), base: pos, size: 0 };
  }
  let at0 = pos - t.base;
  if (at0 < 0) return false;                        // before this input started
  /* Never write the same stretch twice: the old sound stays, and the lock's
     keystream is used once per byte. */
  if (at0 < t.size) {
    const cut = t.size - at0;
    if (cut >= buf.length) return true;
    buf = buf.subarray(cut); at0 = t.size;
  }
  if (at0 + buf.length > MAX_BYTES) return false;
  /* A gap (a pause) is filled with silence, so time stays where it is. */
  if (at0 > t.size) {
    const gap = Buffer.alloc(at0 - t.size);
    fs.writeSync(t.fd, lock(e, t, gap, t.size), 0, gap.length, t.size);
  }
  fs.writeSync(t.fd, lock(e, t, buf, at0), 0, buf.length, at0);
  t.size = Math.max(t.size, at0 + buf.length);
  return true;
}

/* Samples (Int16Array) between two times; silence where nothing was kept. */
export function read(id, who, from, to) {
  const e = kept.get(id);
  const a = Math.max(0, Math.round(Number(from) * RATE) || 0) * 2;
  const z0 = Math.max(0, Math.round(Number(to) * RATE) || 0) * 2;
  const b = Math.min(a + 30 * 60 * RATE * 2, Math.max(a, z0));
  const out = Buffer.alloc(b - a);
  const t = e && e.tracks[who];
  if (t) {
    const s = Math.max(a, t.base), z = Math.min(b, t.base + t.size);
    if (z > s) {
      const part = Buffer.alloc(z - s);
      fs.readSync(t.fd, part, 0, part.length, s - t.base);
      lock(e, t, part, s - t.base).copy(out, s - a);
    }
  }
  return new Int16Array(out.buffer, out.byteOffset, out.length / 2);
}

/* Which input each saved line came from and how long it ran, so a line can
   be heard again after the meeting. Kept in memory only. */
export function setIndex(id, lines) {
  const e = kept.get(id);
  if (!e || !Array.isArray(lines)) return;
  e.index = lines.slice(0, 20000).map((l) => ({ t: Number(l.t) || 0, from: Number(l.from ?? l.t) || 0, dur: Math.min(120, Math.max(0, Number(l.dur) || 0)), src: TRACKS.has(l.src) ? l.src : 'me' }));
}
export const index = (id) => (kept.get(id) || {}).index || [];

/* A WAV file's 44-byte header. */
export function wavHeader(bytes, rate = RATE) {
  const v = Buffer.alloc(44);
  v.write('RIFF', 0); v.writeUInt32LE(36 + bytes, 4); v.write('WAVE', 8); v.write('fmt ', 12);
  v.writeUInt32LE(16, 16); v.writeUInt16LE(1, 20); v.writeUInt16LE(1, 22); v.writeUInt32LE(rate, 24);
  v.writeUInt32LE(rate * 2, 28); v.writeUInt16LE(2, 32); v.writeUInt16LE(16, 34); v.write('data', 36); v.writeUInt32LE(bytes, 40);
  return v;
}
/* With the same gentle gain the panel uses, so quiet speakers are heard. */
export function toWav(pcm) {
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) { const a = Math.abs(pcm[i]); if (a > peak) peak = a; }
  const g = peak > 0 && peak < 16384 ? Math.min(4, 22937 / peak) : 1;
  const out = g === 1 ? pcm : Int16Array.from(pcm, (x) => Math.max(-32768, Math.min(32767, Math.round(x * g))));
  return Buffer.concat([wavHeader(out.byteLength), Buffer.from(out.buffer, out.byteOffset, out.byteLength)]);
}

/* Both inputs mixed into one WAV, written a minute at a time. */
export function saveCopy(id, file) {
  const e = kept.get(id);
  if (!e) throw new Error('The sound of this meeting isn’t kept any more.');
  const total = Math.ceil(status(id).seconds);
  if (!total) throw new Error('No sound was kept for this meeting.');
  const fd = fs.openSync(file, 'w', 0o600);
  try {
    fs.writeSync(fd, wavHeader(total * RATE * 2));
    for (let s = 0; s < total; s += 60) {
      const to = Math.min(total, s + 60);
      const me = read(id, 'me', s, to), them = read(id, 'them', s, to);
      const mix = new Int16Array(me.length);
      for (let i = 0; i < mix.length; i++) mix[i] = Math.max(-32768, Math.min(32767, me[i] + them[i]));
      fs.writeSync(fd, Buffer.from(mix.buffer));
    }
  } finally { fs.closeSync(fd); }
  return file;
}
