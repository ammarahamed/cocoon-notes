/* Find what was missed: stretches of the meeting's kept sound where someone
 * seems to be speaking but no line was written (the hearing model returned
 * nothing, or a clip was lost). Finding them is local and free: loud 50 ms
 * frames, judged against each input's own quiet, that no saved line covers.
 * Only the stretches found are heard again, and what comes back goes into
 * transcript.md at its time. Pure functions here; sound.js reads the sound,
 * main.js does the hearing. */

export const FRAME = 0.05;              // seconds a frame
const BRIDGE = 0.5;                     // a pause shorter than this keeps a stretch going
const MIN_VOICED = 0.8;                 // seconds of loud frames for a stretch to count
const PAD = 0.4;                        // a saved line covers a little either side
const MAX_PIECE = 25;                   // a long stretch is heard in pieces this long

/* A frame is loud when it stands well above this input's quiet: the 20th
   percentile of its frames with any sound, so a noisy room isn't speech. */
export function threshold(rms) {
  const heard = [];
  for (const x of rms) if (x > 1) heard.push(x);
  if (heard.length < 20) return Infinity;
  heard.sort((a, b) => a - b);
  const floor = heard[Math.floor(heard.length * 0.2)];
  return Math.max(300, floor * 4);
}

/* What the saved lines cover, in seconds: from the index (exact) and, for a
   line the index doesn't know, a few seconds from its time stamp. */
export function coverage(index, transcriptTimes) {
  const out = [];
  const known = new Set();
  for (const l of index || []) {
    const from = Number(l.from ?? l.t) || 0;
    out.push([from - PAD, from + Math.max(2, Number(l.dur) || 0) + PAD]);
    known.add(Math.floor(Number(l.t) || 0));
  }
  for (const t of transcriptTimes || []) if (!known.has(t)) out.push([t - 1, t + 4]);
  return out.sort((a, b) => a[0] - b[0]);
}

/* Stretches of loud frames that no line covers: [{ from, to, voiced }] in
   seconds of meeting time. `start` is the time of rms[0]. */
export function missedRuns(rms, start, thr, covered) {
  const n = rms.length;
  const free = new Uint8Array(n).fill(1);
  for (const [a, b] of covered) {
    const i0 = Math.max(0, Math.floor((a - start) / FRAME)), i1 = Math.min(n, Math.ceil((b - start) / FRAME));
    for (let i = i0; i < i1; i++) free[i] = 0;
  }
  const runs = [];
  let cur = null, quiet = 0;
  const close = () => {
    if (cur && cur.voiced * FRAME >= MIN_VOICED) runs.push({ from: start + cur.a * FRAME, to: start + (cur.b + 1) * FRAME, voiced: +(cur.voiced * FRAME).toFixed(2) });
    cur = null;
  };
  for (let i = 0; i < n; i++) {
    if (!free[i]) { close(); continue; }
    if (rms[i] >= thr) {
      if (!cur) cur = { a: i, b: i, voiced: 0 };
      cur.b = i; cur.voiced++; quiet = 0;
    } else if (cur && ++quiet * FRAME > BRIDGE) { close(); quiet = 0; }
  }
  close();
  /* A little lead-in and tail, so the first and last word aren't clipped. */
  return runs.map((r) => ({ ...r, from: Math.max(start, r.from - 0.2), to: r.to + 0.3 }));
}

/* Long stretches in pieces a hearing model takes well. */
export function pieces(runs) {
  const out = [];
  for (const r of runs) {
    for (let a = r.from; a < r.to; a += MAX_PIECE) out.push({ ...r, from: a, to: Math.min(r.to, a + MAX_PIECE) });
  }
  return out;
}

/* What a hearing model says to silence or noise: not a missed line. */
const NOISE = /^[[(]?(inaudible|silence|no speech|music|noise|background noise|applause|laughter|blank_audio)[\])]?\.?$/i;
const PHANTOM = /^(thank you( (very much|so much|all))?|thanks( for watching)?|you|bye|okay|ok|so|um+|uh+|hmm+|subtitles by .*|cocoon notes is taking notes.*)[.!?]*$/i;
export function isNothing(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return !t || NOISE.test(t) || PHANTOM.test(t) || t.replace(/[^\p{L}\p{N}]/gu, '').length < 3;
}

const words = (s) => String(s || '').toLowerCase().match(/[\p{L}\p{N}']{3,}/gu) || [];
/* Already said in a line close by (the microphone heard the speakers, say). */
export function isRepeat(text, near) {
  const w = words(text);
  if (!w.length) return true;
  const have = new Set(near.flatMap(words));
  return w.filter((x) => have.has(x)).length / w.length >= 0.6;
}

const pad = (n) => String(n).padStart(2, '0');
export const stamp = (t) => pad(Math.floor(t / 60)) + ':' + pad(Math.floor(t % 60));
const LINE = /^\[(\d{1,3}):(\d{2})\]\s+([^:\n]{1,80}?):\s?(.*)$/;
export const timeOf = (line) => { const p = String(line).match(LINE); return p ? Number(p[1]) * 60 + Number(p[2]) : null; };
export const textOf = (line) => { const p = String(line).match(LINE); return p ? p[4] : ''; };

/* Who to put on a found line: the nearest saved line from the same input
   (so names and "Room" carry over), else Me or Them. */
export function labelFor(raw, index, src, t) {
  let best = null;
  for (const l of index || []) {
    if (l.src !== src) continue;
    const d = Math.abs((Number(l.t) || 0) - t);
    if (d > 60 || (best && d >= best.d)) continue;
    const line = raw.find((x) => timeOf(x) === Math.floor(Number(l.t) || 0));
    const p = line && line.match(LINE);
    if (p) best = { d, who: p[3] };
  }
  return best ? best.who : src === 'me' ? 'Me' : 'Them';
}

/* Found lines go in at their time, before the first later line. */
export function insertLines(raw, found) {
  const out = raw.slice();
  for (const f of found.slice().sort((a, b) => a.t - b.t)) {
    const text = '[' + stamp(f.t) + '] ' + f.who + ': ' + f.text.replace(/\n+/g, ' ');
    let at = out.findIndex((x) => { const t = timeOf(x); return t != null && t > f.t; });
    if (at < 0) { at = out.length; while (at > 0 && !String(out[at - 1]).trim()) at--; }
    out.splice(at, 0, text);
  }
  return out;
}
