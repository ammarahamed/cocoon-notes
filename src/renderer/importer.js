/* Bringing in a recording: a call recorded elsewhere, a voice memo, the
 * sound of a video.
 *
 *   1. The file is checked and copied by the main process (recordings.js),
 *      which keeps its name, size, type, dates and fingerprint.
 *   2. Here its sound is decoded at 16 kHz, cut into clips at pauses, and
 *      each clip goes through the same steps as a live meeting: voice
 *      fingerprints say where the speaker changes and who sounds like whom
 *      (speakers.js), then the chosen speech model hears each piece.
 *   3. Clues in the words ("Thanks, Priya", "my name is Alex") and the
 *      writing model's read of the conversation suggest who each voice is.
 *      Nothing is named without the user: they see each voice with what it
 *      said, can play a few seconds of it, and pick or type a name.
 *   4. With the names in, each piece can be heard again with those names in
 *      the vocabulary (better spelling), the transcript is written with the
 *      names on every line, and the usual notes, insights and People follow.
 *
 * One import runs at a time; others wait. No DOM here: home-import.js shows
 * it. Audio stays in memory only while the import runs.
 */
import { Room, uniquePeople } from './speakers.js';
import { RATE, Voice, wav } from './audio.js';

const api = window.cocoon;
const FRAME = 1600;                                   // 0.1 s
const pad = (n) => String(n).padStart(2, '0');
export const clock = (t) => pad(Math.floor(t / 60)) + ':' + pad(Math.floor(t % 60));
export const ACCEPT = '.mp3,.m4a,.aac,.wav,.flac,.ogg,.oga,.opus,.weba,.webm,.mp4,.m4v,.mov,.3gp,.mkv';
const FATAL = new Set(['no_key', 'bad_key', 'bad_code', 'quota', 'local_not_ready', 'not_allowed', 'no_access']);

let job = null;                 // the one being heard now
const waiting = [];             // picked, not started
const parked = new Map();       // heard, waiting for the user to say who's who
const subs = new Set();
export function onChange(fn) { subs.add(fn); return () => subs.delete(fn); }
/* Every import this window knows about, newest work first. */
export const jobs = () => [...(job ? [job] : []), ...parked.values(), ...waiting];
export const jobFor = (id) => jobs().find((j) => j.id === id) || null;
function emit() { for (const f of [...subs]) { try { f(job); } catch { /* a closed view */ } } }
function stage(j, name, text, extra = {}) { Object.assign(j, { stage: name, text, ...extra }); emit(); }

/* ── sound ── */
function mono(ab) {
  const n = ab.length, ch = ab.numberOfChannels;
  if (ch === 1) return ab.getChannelData(0).slice();
  const out = new Float32Array(n);
  for (let c = 0; c < ch; c++) { const d = ab.getChannelData(c); for (let i = 0; i < n; i++) out[i] += d[i] / ch; }
  return out;
}
/* Clips at natural pauses, like the live Chunker: at least 10 s, cut at the
   first 0.6 s pause after that, never over 20 s; near-silent ones dropped. */
function cut(pcm) {
  const v = new Voice(), out = [];
  let start = 0, speech = 0, quiet = 0;
  for (let a = 0; a < pcm.length; a += FRAME) {
    const b = Math.min(pcm.length, a + FRAME);
    let e = 0;
    for (let k = a; k < b; k++) e += pcm[k] * pcm[k];
    if (v.isSpeech(Math.sqrt(e / Math.max(1, b - a)))) { speech++; quiet = 0; } else quiet++;
    const len = (b - start) / RATE;
    if ((len >= 10 && quiet >= 6) || len >= 20 || b === pcm.length) {
      if (speech >= 4) out.push({ a: start, b });
      start = b; speech = 0; quiet = 0;
    }
  }
  return out;
}

/* ── starting ── */
/* file: a File from a picker or a drop. opts: { title, lang, template,
   people: [{ name, role }], agenda, keepCopy, force }. */
export async function start(file, opts = {}) {
  const path = api.recording.pathFor(file);
  const r = await api.recording.create({ path, name: file.name, title: opts.title, lang: opts.lang, template: opts.template, people: opts.people || [], agenda: opts.agenda || '', keepCopy: opts.keepCopy !== false, force: !!opts.force });
  if (!r.ok) return r;
  const j = { id: r.id, file, name: file.name, size: file.size, source: r.source, lang: opts.lang, template: opts.template, people: opts.people || [], stage: 'waiting', text: 'Waiting for the import before it', done: 0, total: 0 };
  waiting.push(j);
  emit();
  next();
  return { ok: true, id: r.id };
}
/* An import that was stopped, from the copy kept with the meeting. */
export async function again(m) {
  if (!m.source || !m.source.copy) return { ok: false, message: 'No copy of the file was kept with this meeting. Import the file again.' };
  if (jobFor(m.id)) return { ok: true };
  const j = { id: m.id, url: copyUrl(m), name: m.source.name, size: m.source.size, source: m.source, lang: m.lang, template: m.template, people: m.people || [], stage: 'waiting', text: 'Waiting', done: 0, total: 0 };
  waiting.push(j);
  emit();
  next();
  return { ok: true };
}
export function stop(id) {
  const j = jobFor(id);
  if (!j) return;
  j.stopped = true;
  const i = waiting.indexOf(j);
  if (i >= 0) { waiting.splice(i, 1); api.recording.update({ id, patch: { status: 'stopped' } }); emit(); }
}

async function next() {
  if (job || !waiting.length) return;
  job = waiting.shift();
  try {
    await run(job);
    /* Heard: it waits for names without holding up the next import. Only
       the two newest keep their sound in memory (for playing samples and
       hearing again). */
    parked.set(job.id, job);
    const old = [...parked.values()].slice(0, -2);
    for (const o of old) o.pcm = null;
    job = null;
    emit();
    next();
  } catch (e) {
    const msg = String((e && e.message) || e);
    job.error = msg;
    /* What was heard before it stopped stays in the meeting. */
    if (job.lines && job.lines.length && job.room) saveSoFar(job);
    await api.recording.update({ id: job.id, patch: { status: job.stopped ? 'stopped' : 'failed', error: job.stopped ? null : msg } }).catch(() => {});
    stage(job, job.stopped ? 'stopped' : 'failed', job.stopped ? 'Stopped' : msg);
    job.pcm = null;
    job = null;
    emit();
    next();
  }
}

async function run(j) {
  const S = await api.settings.get();
  j.settings = S;
  j.lang = j.lang || S.lang;
  stage(j, 'reading', 'Reading ' + j.name);
  await api.recording.update({ id: j.id, patch: { status: 'reading' } });
  const buf = j.file ? await j.file.arrayBuffer() : await (await fetch(j.url)).arrayBuffer();
  if (j.stopped) throw new Error('stopped');
  stage(j, 'decoding', 'Taking the sound out of the file');
  let ab;
  try { ab = await new OfflineAudioContext(1, RATE, RATE).decodeAudioData(buf); } catch {
    throw new Error('The sound in this file couldn’t be read. Save or export it as MP3, M4A or WAV and import that.');
  }
  j.pcm = mono(ab);
  j.duration = ab.duration;
  await api.recording.update({ id: j.id, patch: { duration: ab.duration, channels: ab.numberOfChannels, status: 'hearing' } });
  const clips = cut(j.pcm);
  if (!clips.length) throw new Error('No one seems to speak in this recording.');

  /* Voices: the same local models as a live meeting, if they're on. */
  j.voices = S.speakers ? S.speakers.separate !== false : true;
  if (j.voices) {
    stage(j, 'voices', 'Getting ready to tell voices apart');
    const r = await api.voice.load().catch((e) => ({ ok: false, message: String(e.message || e) }));
    if (r && r.ok === false) { j.voices = false; j.note = 'Voices couldn’t be told apart on this computer (' + (r.message || 'the voice model didn’t load') + '), so everyone is one speaker. You can name lines later.'; }
  }
  const known = j.voices && S.speakers && S.speakers.remember ? await api.voice.known().catch(() => []) : [];
  j.room = new Room({ mode: 'room', people: j.people, known });
  j.one = j.room.create('them', null, 0).id;
  j.lines = [];
  j.prev = '';
  await hearAll(j, clips);
  if (j.stopped) throw new Error('stopped');

  /* Who's who: clues and the writing model's read, never names by itself. */
  stage(j, 'who-wait', 'Working out who might be who');
  const who = await suggest(j);
  await api.recording.saveWho({ id: j.id, data: who });
  await api.recording.update({ id: j.id, patch: { status: 'who', voices: who.voices.length } });
  await writeTranscript(j.id, who, {});
  j.who = who;
  stage(j, 'who', 'Say who’s who', { done: j.total, total: j.total });
}

async function hearAll(j, clips) {
  j.total = clips.length; j.done = 0;
  const audio = clips.reduce((s, c) => s + (c.b - c.a), 0) / RATE;
  let heardSec = 0, failedInRow = 0, at = 0, fatal = null;
  const began = Date.now();
  const worker = async () => {
    while (at < clips.length && !j.stopped && !fatal) {
      const c = clips[at++];
      const pcm = j.pcm.subarray(c.a, c.b), secs = (c.b - c.a) / RATE;
      let parts = null;
      if (j.voices) {
        const r = await api.voice.analyse({ pcm }).catch((e) => ({ ok: false, message: String(e.message || e) }));
        if (r.ok) parts = j.room.pieces('them', r.turns || [], secs);
      }
      if (!parts || !parts.length) parts = [{ voice: j.lastVoice || j.one, from: 0, to: secs }];
      for (const p of parts) {
        if (j.stopped || fatal) break;
        const a = c.a + Math.floor(p.from * RATE), b = Math.min(c.b, c.a + Math.ceil(p.to * RATE));
        if (b - a < RATE * 0.3) continue;
        const r = await api.meeting.hear({ wav: wav(j.pcm.subarray(a, b)), prev: j.prev, lang: j.lang, at: a / RATE });
        if (!r.ok) {
          if (FATAL.has(r.error) || ++failedInRow >= 4) fatal = r.message || 'The speech model stopped answering.';
          j.failed = (j.failed || 0) + 1;
          continue;
        }
        failedInRow = 0;
        const text = String(r.text || '').trim();
        if (!text || /^\[?(inaudible|silence|no speech|music)\]?\.?$/i.test(text)) continue;
        const voice = j.room.resolve(p.voice);
        j.lines.push({ t: a / RATE, a, b, voice, text });
        const v = j.room.get(voice); if (v) v.lines++;
        j.prev = text.slice(-300);
        j.lastVoice = voice;
      }
      j.done++;
      heardSec += secs;
      const rate = (Date.now() - began) / 1000 / Math.max(1, heardSec);
      j.left = Math.max(0, Math.round((audio - heardSec) * rate));
      stage(j, 'hearing', 'Listening', { done: j.done, total: j.total });
      if (j.done % 15 === 0) saveSoFar(j);
    }
  };
  await Promise.all([worker(), worker()]);
  if (fatal) throw new Error(fatal);
  j.lines.sort((x, y) => x.t - y.t);
  /* One person heard as two voices (a cough, moving away from the mic). */
  j.room.tidy();
  for (const l of j.lines) l.voice = j.room.resolve(l.voice);
}

function saveSoFar(j) {
  const lines = j.lines.slice().sort((x, y) => x.t - y.t);
  const text = lines.map((l) => '[' + clock(l.t) + '] ' + j.room.label(l.voice) + ': ' + l.text.replace(/\n+/g, ' ') + '\n').join('');
  api.meeting.transcript({ id: j.id, text }).catch(() => {});
}

/* → { voices: [{ key, label, seconds, turns, share, first, quotes, sample, suggestions, remembered }], lines, listed } */
async function suggest(j) {
  const room = j.room, lines = j.lines;
  const used = [...new Set(lines.map((l) => l.voice))];
  const sugg = new Map(used.map((id) => [id, new Map()]));
  const add = (id, name, why, score, from) => {
    id = room.resolve(id);
    if (!sugg.has(id) || !name) return;
    const m = sugg.get(id), k = name.toLowerCase(), was = m.get(k);
    if (!was || was.score < score) m.set(k, { name, why, score: Math.max(score, was ? was.score : 0), from });
  };
  /* Clues in what was said. */
  const seen = [];
  for (const l of lines) {
    const line = { voice: l.voice, text: l.text, t: l.t };
    for (let a of room.hear(line)) {
      if (a.kind === 'thanked') a = room.thanked(a, seen);
      if (a && a.kind === 'name') add(a.voice, a.name, a.why, a.strong ? 0.9 : 0.6, 'clue');
    }
    seen.push(line);
  }
  for (const id of used) { const v = room.get(id); if (v && v.name && v.source === 'memory') add(id, v.name, 'sounds like ' + v.name + ' from an earlier meeting', 0.85, 'memory'); }
  /* The writing model reads the conversation (a sample of a long one). */
  const keyed = lines.map((l) => '[' + clock(l.t) + '] ' + room.key(l.voice) + ': ' + l.text);
  let sample = keyed;
  if (keyed.length > 220) { const step = (keyed.length - 140) / 80; sample = [...keyed.slice(0, 140), ...Array.from({ length: 80 }, (_, i) => keyed[140 + Math.floor(i * step)])]; }
  if (used.length) {
    stage(j, 'who-wait', 'Reading the conversation for names');
    const voicesText = used.map((id) => room.key(id) + ': not named yet').join('\n');
    const r = await api.meeting.speakers({ id: j.id, transcript: sample.join('\n'), voices: voicesText }).catch(() => ({ ok: false }));
    if (r.ok) for (const a of r.assign || []) { const v = room.byKey(a.voice); if (v && a.name) add(v.id, a.name, a.why || 'from the conversation', Math.min(0.89, Number(a.confidence) || 0.5), 'ai'); }
  }
  const total = lines.reduce((s, l) => s + (l.b - l.a), 0) / RATE || 1;
  const voices = used.map((id) => {
    const mine = lines.filter((l) => l.voice === id);
    const seconds = mine.reduce((s, l) => s + (l.b - l.a), 0) / RATE;
    const longest = mine.slice().sort((x, y) => (y.b - y.a) - (x.b - x.a));
    const quotes = [mine[0], ...longest.slice(0, 3)].filter((x, i, arr) => x && arr.indexOf(x) === i).slice(0, 3).map((l) => ({ t: l.t, text: l.text.length > 180 ? l.text.slice(0, 178) + '…' : l.text }));
    const s = longest[0];
    return {
      key: room.key(id), label: room.label(id), seconds: Math.round(seconds), turns: mine.length, share: Math.round((seconds / total) * 100),
      first: mine[0] ? mine[0].t : 0, quotes, sample: s ? { a: s.a, b: Math.min(s.b, s.a + 8 * RATE) } : null,
      suggestions: [...sugg.get(id).values()].sort((x, y) => y.score - x.score).slice(0, 4),
    };
  }).sort((x, y) => x.first - y.first);
  return { voices, lines: lines.map((l) => ({ t: Math.round(l.t * 100) / 100, k: room.key(l.voice), text: l.text, a: l.a, b: l.b })), listed: j.people, note: j.note || '', failed: j.failed || 0 };
}

/* After a restart (or for an older import): the sound read back from the
   copy kept with the meeting, so voices can be played and heard again. */
const copyUrl = (m) => 'app://meetings/' + [m.id, ...m.source.copy.split('/')].map(encodeURIComponent).join('/');
export async function reload(m) {
  if (canPlay(m.id)) return true;
  if (!m.source || !m.source.copy) return false;
  const r = await api.recording.readWho({ id: m.id });
  if (!r.ok || !r.data) return false;
  const res = await fetch(copyUrl(m));
  if (!res.ok) return false;
  const ab = await new OfflineAudioContext(1, RATE, RATE).decodeAudioData(await res.arrayBuffer());
  const S = await api.settings.get();
  const j = parked.get(m.id) || { id: m.id, name: m.source.name, size: m.source.size, source: m.source, lang: m.lang, template: m.template, people: m.people || [], stage: 'who', text: 'Say who’s who', done: 0, total: 0 };
  Object.assign(j, { pcm: mono(ab), who: r.data, settings: S, lang: j.lang || S.lang });
  parked.set(m.id, j);
  for (const o of [...parked.values()].filter((x) => x !== j).slice(0, -1)) o.pcm = null;
  return true;
}

/* Play a few seconds of one voice, while the sound is still in memory. */
let playing = null;
export function canPlay(id) { const j = parked.get(id); return !!(j && j.pcm); }
export async function play(id, a, b) {
  if (!canPlay(id)) return false;
  try { if (playing) playing.stop(); } catch { /* already done */ }
  const pcm = parked.get(id).pcm.subarray(a, Math.min(b, a + 8 * RATE));
  const ctx = new AudioContext();
  const buf = ctx.createBuffer(1, pcm.length, RATE);
  buf.copyToChannel(pcm, 0);
  const src = ctx.createBufferSource();
  src.buffer = buf; src.connect(ctx.destination); src.start();
  playing = src;
  src.onended = () => { ctx.close(); if (playing === src) playing = null; };
  return true;
}

/* ── after who's who ── */
function labelsFor(who, names, merge) {
  const root = (k) => { const seen = new Set(); while (merge[k] && !seen.has(k)) { seen.add(k); k = merge[k]; } return k; };
  const out = {};
  let n = 0;
  for (const v of who.voices) {
    const k = root(v.key);
    if (out[k]) continue;
    const name = String(names[k] || '').trim();
    out[k] = name || 'Speaker ' + ++n;
  }
  return (k) => out[root(k)] || 'Speaker';
}
async function writeTranscript(id, who, { names = {}, merge = {} } = {}) {
  const label = labelsFor(who, names, merge);
  const text = who.lines.map((l) => '[' + clock(l.t) + '] ' + label(l.k) + ': ' + l.text.replace(/\n+/g, ' ') + '\n').join('');
  await api.meeting.transcript({ id, text });
  return label;
}

/* names: { V3: 'Priya' | 'Me' | '' }, merge: { V5: 'V3' }, hearAgain: bool */
export async function finish(id, { names = {}, merge = {}, hearAgain = false } = {}) {
  const live = parked.get(id) || null;
  let who = live && live.who;
  if (!who) { const r = await api.recording.readWho({ id }); who = r.ok && r.data; }
  if (!who) return { ok: false, message: 'The voices for this recording are gone. Start the import again.' };
  const j = live || { id, name: '', stage: 'naming', text: '', done: 0, total: 0 };
  if (j.finishing) return { ok: false, message: 'Already on it.' };
  j.finishing = true;
  parked.set(id, j);
  try {
    const label = labelsFor(who, names, merge);
    const named = [...new Set(who.voices.map((v) => label(v.key)))].filter((n) => !/^Speaker \d+$/.test(n));
    /* Heard again with the names known, while the sound is in memory. */
    if (hearAgain && j.pcm) {
      await api.recording.update({ id, patch: { status: 'hearing2' } });
      j.total = who.lines.length; j.done = 0;
      let prev = '';
      for (const l of who.lines) {
        if (j.stopped) throw new Error('stopped');
        const r = await api.meeting.hear({ wav: wav(j.pcm.subarray(l.a, l.b)), prev, lang: j.lang, at: l.a / RATE, names: named.filter((n) => n !== 'Me') });
        if (r.ok && String(r.text || '').trim()) { l.text = String(r.text).trim(); prev = l.text.slice(-300); }
        j.done++;
        stage(j, 'hearing2', 'Listening again with the names');
      }
    }
    stage(j, 'writing', 'Writing the transcript and notes');
    await api.recording.update({ id, patch: { status: 'writing', heardWith: hearAgain && j.pcm ? named.filter((n) => n !== 'Me') : null } });
    await writeTranscript(id, who, { names, merge });
    /* The people in it: the names given, with roles from the list typed in. */
    const listed = uniquePeople(who.listed || []);
    const people = uniquePeople([...listed, ...named.filter((n) => n !== 'Me' && !listed.some((p) => (p.base || p.name).toLowerCase() === n.toLowerCase() || p.name.toLowerCase() === n.toLowerCase())).map((n) => ({ name: n, role: '' }))]);
    /* One row per person: voices said to be the same person are added up. */
    const byLabel = new Map();
    for (const v of who.voices) {
      const l = label(v.key), row = byLabel.get(l);
      if (row) { row.seconds += v.seconds; row.lines += v.turns; continue; }
      byLabel.set(l, { id: v.key.toLowerCase(), label: l, name: /^Speaker \d+$/.test(l) ? '' : l, source: /^Speaker \d+$/.test(l) ? '' : 'user', seconds: v.seconds, lines: v.turns });
    }
    const speakers = [...byLabel.values()];
    await api.meeting.update({ id, patch: { people, speakers, mode: 'room' } });
    /* Voice memory, if it's on: the named voices, never the audio. */
    if (live && live.room && live.settings && live.settings.speakers && live.settings.speakers.remember) {
      for (const v of who.voices) { const n = label(v.key); const rv = live.room.byKey(v.key); if (rv && n !== 'Me' && !/^Speaker \d+$/.test(n)) rv.name = n; }
      await api.voice.save(live.room.prints()).catch(() => {});
    }
    const m = await api.meeting.get(id);
    const r = await api.meeting.notes({ id, template: m.template });
    await api.recording.update({ id, patch: { status: r.ok ? 'done' : 'noted-failed', finished: new Date().toISOString(), error: r.ok ? null : r.message } });
    await api.recording.dropWho({ id });
    stage(j, 'done', r.ok ? 'Done' : 'The transcript is ready; the notes couldn’t be written: ' + (r.message || ''));
    return { ok: true, notes: r.ok };
  } catch (e) {
    const msg = String((e && e.message) || e);
    await api.recording.update({ id, patch: { status: j.stopped ? 'stopped' : 'who', error: msg } }).catch(() => {});
    stage(j, 'who', 'Say who’s who');
    return { ok: false, message: msg };
  } finally {
    j.finishing = false;
    if (j.stage === 'done') { j.pcm = null; parked.delete(id); setTimeout(emit, 1500); }
    emit();
  }
}
