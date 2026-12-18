/* Meetings live as plain files in one folder per meeting, so they belong to
 * the user, open in any editor and back up like anything else:
 *
 *   Documents/Cocoon Notes/2026-12-11 1430 Weekly sync/
 *     meeting.json     title, times, language, template, screenshots
 *     transcript.md    "[mm:ss] Me: …" lines, written as they arrive
 *     my-notes.md      what the user typed during the meeting
 *     notes.md         the finished notes
 *     screenshots/     001.jpg, 002.jpg …
 *     recording/       an imported recording, only if you chose to keep a copy,
 *                      or Recording.wav of a live meeting, only with
 *                      Settings › Meetings › Save a recording
 *                      (or Save a copy on the meeting's page)
 *
 * Otherwise a live meeting's sound is never written here: it is kept, locked,
 * in the app's own data folder until 5 minutes after or Done checking (sound.js), or held in
 * memory only, as the switches in Settings › Meetings say. */
import fs from 'node:fs';
import path from 'node:path';
import { shell } from 'electron';
import { getSettings } from './store.js';

const root = () => {
  const dir = getSettings().meetingsDir;
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const safe = (s) => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
const pad = (n) => String(n).padStart(2, '0');

function dirOf(id) {
  const d = path.join(root(), path.basename(String(id || '')));
  if (!id || !fs.existsSync(path.join(d, 'meeting.json'))) throw new Error('Meeting not found');
  return d;
}
const readJson = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return dflt; } };
const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

export function create({ title, lang, template }) {
  const now = new Date();
  const stamp = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) + ' ' + pad(now.getHours()) + pad(now.getMinutes());
  let id = (stamp + ' ' + (safe(title) || 'Meeting')).trim();
  let n = 2;
  while (fs.existsSync(path.join(root(), id))) id = stamp + ' ' + (safe(title) || 'Meeting') + ' (' + n++ + ')';
  const d = path.join(root(), id);
  fs.mkdirSync(path.join(d, 'screenshots'), { recursive: true, mode: 0o700 });   // only you can open it
  const meta = { id, title: title || '', started: now.toISOString(), ended: null, duration: 0, lang, template, shots: [], engine: null, app: 'Cocoon Notes' };
  fs.writeFileSync(path.join(d, 'meeting.json'), JSON.stringify(meta, null, 2));
  fs.writeFileSync(path.join(d, 'transcript.md'), '');
  return { ...meta, dir: d };
}

export function update(id, patch) {
  const d = dirOf(id);
  const meta = { ...readJson(path.join(d, 'meeting.json'), {}), ...patch, id };
  fs.writeFileSync(path.join(d, 'meeting.json'), JSON.stringify(meta, null, 2));
  return meta;
}

/* Crash-safe: every finished clip is on disk before the next starts. */
export function appendLines(id, lines) {
  const d = dirOf(id);
  const fmt = (l) => '[' + pad(Math.floor(l.t / 60)) + ':' + pad(Math.floor(l.t % 60)) + '] ' + l.who + ': ' + l.text.replace(/\n+/g, ' ') + '\n';
  fs.appendFileSync(path.join(d, 'transcript.md'), lines.map(fmt).join(''));
}

export function writeFile(id, name, text) {
  if (!['my-notes.md', 'notes.md', 'transcript.md'].includes(name)) throw new Error('bad file');
  fs.writeFileSync(path.join(dirOf(id), name), String(text || ''));
}

export function addShot(id, jpeg, t, meta = {}) {
  const d = dirOf(id);
  const m = readJson(path.join(d, 'meeting.json'), {});
  const shots = m.shots || [];
  const file = 'screenshots/' + String(shots.length + 1).padStart(3, '0') + '.jpg';
  fs.writeFileSync(path.join(d, file), jpeg);
  shots.push({ file, t, ...meta, use: true });
  update(id, { shots });
  return { file, path: path.join(d, file), t, index: shots.length - 1 };
}

export function setShotUse(id, index, use) {
  const d = dirOf(id);
  const m = readJson(path.join(d, 'meeting.json'), {});
  if (m.shots && m.shots[index]) { m.shots[index].use = !!use; update(id, { shots: m.shots }); }
}

/* Up to `max` screenshots the user kept, spread across the meeting. */
export function shotsForModel(id, max = 6) {
  const d = dirOf(id);
  const m = readJson(path.join(d, 'meeting.json'), {});
  const kept = (m.shots || []).filter((s) => s.use !== false);
  const pick = max <= 0 ? [] : kept.length <= max ? kept : max === 1 ? [kept[kept.length - 1]] : Array.from({ length: max }, (_, i) => kept[Math.round(i * (kept.length - 1) / (max - 1))]);
  return pick.map((s) => { try { return fs.readFileSync(path.join(d, s.file)).toString('base64'); } catch { return null; } }).filter(Boolean);
}

export function get(id) {
  const d = dirOf(id);
  const meta = readJson(path.join(d, 'meeting.json'), {});
  return {
    ...meta, dir: d,
    transcript: readText(path.join(d, 'transcript.md')),
    myNotes: readText(path.join(d, 'my-notes.md')),
    notes: readText(path.join(d, 'notes.md')),
    shots: (meta.shots || []).map((s) => ({ ...s, path: path.join(d, s.file) })),
  };
}

/* Who was in a meeting, for the list: the named voices (most talk first),
   then the people listed for it; whether you spoke; and how many voices or
   names still want a look (unnamed voices that said a few things, and names
   that could be more than one person in People). */
const PLAIN = /^(me|them|room|you)$/i;
function whoWasThere(meta) {
  const sp = Array.isArray(meta.speakers) ? meta.speakers : [];
  const seen = new Set(), people = [];
  const add = (n) => { n = String(n || '').trim(); const k = n.toLowerCase(); if (n && !PLAIN.test(n) && !/^speaker \d+$/i.test(n) && !seen.has(k)) { seen.add(k); people.push(n.slice(0, 60)); } };
  for (const v of sp.filter((x) => x && x.name).sort((a, b) => (b.seconds || 0) - (a.seconds || 0))) add(v.name);
  for (const p of Array.isArray(meta.people) ? meta.people : []) add(p && p.name);
  const you = sp.some((v) => v && /^me$/i.test(v.name || '')) || (meta.mode === 'call' && sp.some((v) => v && v.track === 'me' && v.lines > 0));
  const unnamed = sp.filter((v) => v && !v.name && (v.lines || 0) >= 2).length;
  const unsure = Object.keys(meta.unsure || {}).filter((l) => !(meta.links || {})[l]).length;
  return { people: people.slice(0, 8), peopleCount: people.length, you, unnamed, unsure };
}

export function list(query) {
  const q = String(query || '').trim().toLowerCase();
  const out = [];
  for (const name of fs.readdirSync(root())) {
    const d = path.join(root(), name);
    const meta = readJson(path.join(d, 'meeting.json'), null);
    if (!meta) continue;
    const notes = readText(path.join(d, 'notes.md'));
    if (q) {
      const hay = (meta.title + '\n' + notes + '\n' + readText(path.join(d, 'my-notes.md')) + '\n' + readText(path.join(d, 'transcript.md'))).toLowerCase();
      if (!hay.includes(q)) continue;
    }
    const firstLine = notes.split('\n').find((l) => l.trim() && !/^#/.test(l)) || '';
    out.push({ id: name, title: meta.title || name.slice(16) || 'Meeting', started: meta.started, duration: meta.duration, hasNotes: !!notes.trim(), preview: firstLine.replace(/[*_#>`-]/g, '').trim().slice(0, 140), shots: (meta.shots || []).length,
      imported: meta.source && meta.source.kind === 'file' ? { name: meta.source.name, status: meta.source.status } : null,
      pinned: !!meta.pinned, calendar: (meta.calendar && meta.calendar.key) || '', ...whoWasThere(meta) });
  }
  return out.sort((a, b) => String(b.started).localeCompare(String(a.started)));
}

export async function remove(id) {
  await shell.trashItem(dirOf(id));   // to the Trash / Recycle Bin, not deleted
}
/* Meeting folders made before folders were private: only you can open them
   now. (Windows already keeps your Documents to you.) */
export function tighten() {
  if (process.platform === 'win32') return 0;
  let n = 0;
  for (const name of fs.readdirSync(root())) {
    const d = path.join(root(), name);
    try {
      const st = fs.lstatSync(d);
      if (!st.isDirectory() || !fs.existsSync(path.join(d, 'meeting.json'))) continue;
      if (st.mode & 0o077) { fs.chmodSync(d, 0o700); n++; }
    } catch { /* skip it */ }
  }
  return n;
}
export function reveal(id) { shell.showItemInFolder(path.join(dirOf(id), 'notes.md')); }
export function openRoot() { shell.openPath(root()); }

/* ── Sketches and photos the user adds to a meeting ──
   sketches/001.jpg (+ 001.json, the strokes, so a sketch can be edited)
   photos/001.jpg  (re-encoded by the app: no location or camera data)
   Each has `text`: what the AI read in it, which goes into the notes. */
const PIC = { sketch: { list: 'sketches', dir: 'sketches' }, photo: { list: 'photos', dir: 'photos' } };
const MAX_PIC = 20 * 1024 * 1024, MAX_STROKES = 6 * 1024 * 1024;
const isJpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const cleanS = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
function picKind(kind) { const k = PIC[kind]; if (!k) throw new Error('Unknown picture kind.'); return k; }
function picBytes(jpeg) {
  const buf = Buffer.from(jpeg instanceof Uint8Array ? jpeg : typeof jpeg === 'string' ? Buffer.from(jpeg, 'base64') : []);
  if (!isJpeg(buf)) throw new Error('That isn’t a picture Cocoon Notes can keep.');
  if (buf.length > MAX_PIC) throw new Error('That picture is too big (over 20 MB).');
  return buf;
}
function strokesText(strokes) {
  const t = JSON.stringify(strokes || null);
  if (t.length > MAX_STROKES) throw new Error('That sketch is too big to keep its strokes.');
  return t;
}
export function addPicture(id, kind, jpeg, meta = {}) {
  const k = picKind(kind), d = dirOf(id), buf = picBytes(jpeg);
  fs.mkdirSync(path.join(d, k.dir), { recursive: true });
  const m = readJson(path.join(d, 'meeting.json'), {});
  const list = m[k.list] || [];
  let n = list.length + 1, file;
  do { file = k.dir + '/' + String(n++).padStart(3, '0') + '.jpg'; } while (fs.existsSync(path.join(d, file)));
  fs.writeFileSync(path.join(d, file), buf);
  const entry = { file, at: new Date().toISOString(), t: Number.isFinite(meta.t) ? meta.t : null, title: cleanS(meta.title, 120), caption: cleanS(meta.caption, 600),
    name: cleanS(meta.name, 200), w: Number(meta.w) || 0, h: Number(meta.h) || 0, text: '', readAt: null, readError: null, use: true };
  if (kind === 'sketch') { entry.strokes = file.replace(/\.jpg$/, '.json'); fs.writeFileSync(path.join(d, entry.strokes), strokesText(meta.strokes)); }
  list.push(entry);
  update(id, { [k.list]: list });
  return { index: list.length - 1, entry };
}
/* A sketch edited again: same place in the list, new picture, read again. */
export function replaceSketch(id, index, jpeg, strokes) {
  const d = dirOf(id), buf = picBytes(jpeg);
  const m = readJson(path.join(d, 'meeting.json'), {});
  const e = (m.sketches || [])[index];
  if (!e) throw new Error('That sketch is gone.');
  fs.writeFileSync(path.join(d, e.file), buf);
  fs.writeFileSync(path.join(d, e.strokes || e.file.replace(/\.jpg$/, '.json')), strokesText(strokes));
  Object.assign(e, { text: '', readAt: null, readError: null, edited: new Date().toISOString() });
  update(id, { sketches: m.sketches });
  return { index, entry: e };
}
export function updatePicture(id, kind, index, patch = {}) {
  const k = picKind(kind), d = dirOf(id);
  const m = readJson(path.join(d, 'meeting.json'), {});
  const e = (m[k.list] || [])[index];
  if (!e) throw new Error('That picture is gone.');
  if ('title' in patch) e.title = cleanS(patch.title, 120);
  if ('caption' in patch) e.caption = cleanS(patch.caption, 600);
  if ('text' in patch) e.text = String(patch.text || '').slice(0, 6000);
  if ('use' in patch) e.use = !!patch.use;
  if ('readAt' in patch) e.readAt = patch.readAt || null;
  if ('readError' in patch) e.readError = patch.readError ? cleanS(patch.readError, 300) : null;
  update(id, { [k.list]: m[k.list] });
  return e;
}
export async function removePicture(id, kind, index) {
  const k = picKind(kind), d = dirOf(id);
  const m = readJson(path.join(d, 'meeting.json'), {});
  const list = m[k.list] || [];
  const e = list[index];
  if (!e) return false;
  for (const f of [e.file, e.strokes].filter(Boolean)) { try { await shell.trashItem(path.join(d, f)); } catch { /* already gone */ } }
  list.splice(index, 1);
  update(id, { [k.list]: list });
  return true;
}
export function pictureBase64(id, kind, index) {
  const k = picKind(kind), d = dirOf(id);
  const e = (readJson(path.join(d, 'meeting.json'), {})[k.list] || [])[index];
  if (!e) throw new Error('That picture is gone.');
  return { data: fs.readFileSync(path.join(d, e.file)).toString('base64'), entry: e };
}
export function sketchStrokes(id, index) {
  const d = dirOf(id);
  const e = (readJson(path.join(d, 'meeting.json'), {}).sketches || [])[index];
  if (!e) return null;
  try { return JSON.parse(fs.readFileSync(path.join(d, e.strokes || e.file.replace(/\.jpg$/, '.json')), 'utf8')); } catch { return null; }
}
/* What the AI read in the sketches and photos, for the notes and questions. */
export function picturesText(m) {
  const clock = (t) => Number.isFinite(t) && t != null ? ' at ' + String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0') : '';
  const out = [];
  (m.sketches || []).forEach((e, i) => { if (e.use !== false && e.text) out.push('Sketch ' + (i + 1) + clock(e.t) + (e.title ? ' (' + e.title + ')' : '') + ':\n' + e.text); });
  (m.photos || []).forEach((e, i) => { if (e.use !== false && e.text) out.push('Photo ' + (i + 1) + clock(e.t) + (e.title ? ' (' + e.title + ')' : '') + (e.caption ? ', the user’s note: ' + e.caption : '') + ':\n' + e.text); });
  return out.length ? 'PICTURES THE USER ADDED (read by AI; colour codes, arrows and highlights kept):\n\n' + out.join('\n\n') : '';
}
/* The kept sketches and photos first (the user made or chose them), then screenshots. */
export function picturesForModel(id, max = 6) {
  const d = dirOf(id);
  const m = readJson(path.join(d, 'meeting.json'), {});
  const mine = [...(m.sketches || []), ...(m.photos || [])].filter((e) => e.use !== false).slice(-max);
  const read = (f) => { try { return fs.readFileSync(path.join(d, f)).toString('base64'); } catch { return null; } };
  return [...mine.map((e) => read(e.file)).filter(Boolean), ...shotsForModel(id, max - mine.length)].slice(0, max);
}
