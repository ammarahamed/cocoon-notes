/* Recordings brought in from a file: a call recorded elsewhere, a voice
 * memo, a video of a workshop. The file is checked, fingerprinted (so the
 * same one isn't imported twice by mistake), optionally copied into the
 * meeting's folder, and its details kept in meeting.json under `source`.
 * The sound itself is read and transcribed by the app window
 * (renderer/importer.js), through the same voices and speech models as a
 * live meeting.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { getSettings } from './store.js';
import * as lib from './library.js';

/* What Chromium's own decoder reads. Sound only is taken from videos. */
export const TYPES = {
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.flac': 'audio/flac',
  '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/opus', '.weba': 'audio/webm', '.webm': 'video/webm',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.3gp': 'video/3gpp', '.mkv': 'video/x-matroska',
};
export const MAX_BYTES = 2 * 1024 ** 3;          // the app reads the whole file into memory to decode it
const KINDS = Object.keys(TYPES).map((x) => x.slice(1).toUpperCase());

const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'recording';
/* "2026-12-09 Zoom meeting_final (1).mp4" → "Zoom meeting final" */
export function titleFrom(name) {
  return path.basename(String(name || ''), path.extname(String(name || '')))
    .replace(/^(?:\d{4}[-_.]?\d{2}[-_.]?\d{2}|\d{8})(?:[ _T-]?\d{2}[-_.:]?\d{2}(?:[-_.:]?\d{2})?)?[\s_-]*/, '')
    .replace(/[_]+/g, ' ').replace(/\s*\(\d+\)$/, '').replace(/\b(final|copy|edited|export(?:ed)?)\b/gi, '')
    .replace(/\s+/g, ' ').trim().slice(0, 80);
}

/* The file must be a plain file the user picked, of a kind we can read. */
function check(p, name) {
  if (typeof p !== 'string' || !p) throw new Error('Choose the file again: Cocoon Notes couldn’t find where it is.');
  const real = fs.realpathSync(p);
  const st = fs.statSync(real);
  if (!st.isFile()) throw new Error('That isn’t a file.');
  const ext = path.extname(real).toLowerCase() || path.extname(String(name || '')).toLowerCase();
  if (!TYPES[ext]) throw new Error('Cocoon Notes can read ' + KINDS.slice(0, -1).join(', ') + ' and ' + KINDS[KINDS.length - 1] + ' files.');
  if (st.size < 1024) throw new Error('That file is empty.');
  if (st.size > MAX_BYTES) throw new Error('That file is over 2 GB. Export just the sound (MP3 or M4A) and import that instead.');
  return { real, st, ext };
}

async function sha256(file) {
  const h = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), h);
  return h.digest('hex');
}

/* Meetings already made from this exact file. */
function importedBefore(hash) {
  const root = getSettings().meetingsDir;
  let dirs = [];
  try { dirs = fs.readdirSync(root); } catch { return null; }
  for (const d of dirs) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(root, d, 'meeting.json'), 'utf8'));
      if (m.source && m.source.sha256 === hash) return { id: m.id, title: m.title || 'Meeting' };
    } catch { /* not a meeting */ }
  }
  return null;
}

/* → { ok, id, source } or { ok: false, duplicate: { id, title } } */
export async function create({ path: p, name, title, lang, template, people, agenda, keepCopy = true, force = false }) {
  const { real, st, ext } = check(p, name);
  const hash = await sha256(real);
  const dup = importedBefore(hash);
  if (dup && !force) return { ok: false, duplicate: dup, message: 'You imported this file before, as “' + dup.title + '”.' };

  const file = safeName(path.basename(name || real));
  const m = lib.create({ title: String(title || '').trim().slice(0, 120) || titleFrom(file) || 'Recording', lang, template });
  const source = {
    kind: 'file', name: file, ext: ext.slice(1), type: TYPES[ext], size: st.size, sha256: hash,
    modified: st.mtime.toISOString(), created: (st.birthtime && st.birthtime.getTime() > 0 ? st.birthtime : st.mtime).toISOString(),
    imported: new Date().toISOString(), copy: null, status: 'reading',
  };
  if (keepCopy) {
    const dir = path.join(m.dir, 'recording');
    fs.mkdirSync(dir, { recursive: true });
    const to = path.join(dir, file.endsWith(ext) ? file : file + ext);
    fs.copyFileSync(real, to, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
    source.copy = path.relative(m.dir, to).split(path.sep).join('/');
  }
  /* The meeting is dated when the recording was made, as near as the file
     says: its last change, moved back by its length once that's known. */
  lib.update(m.id, {
    mode: 'room', source, started: source.modified, ended: source.modified,
    people: Array.isArray(people) ? people.slice(0, 60) : [], agenda: String(agenda || '').slice(0, 2000),
  });
  return { ok: true, id: m.id, source };
}

/* Progress and what was learnt about the sound, kept on the meeting. */
export function update(id, patch = {}) {
  const m = lib.get(id);
  if (!m.source) throw new Error('Not an imported recording.');
  const allowed = ['status', 'duration', 'channels', 'stage', 'error', 'voices', 'heardWith', 'finished', 'parts'];
  const src = { ...m.source };
  for (const k of allowed) if (k in patch) src[k] = patch[k];
  const out = { source: src };
  if (typeof patch.duration === 'number' && patch.duration > 0) {
    out.duration = Math.round(patch.duration);
    const end = Date.parse(src.modified);
    if (end) { out.started = new Date(end - patch.duration * 1000).toISOString(); out.ended = src.modified; }
  }
  return lib.update(id, out);
}

/* What the who's-who step needs after a restart. Names and lines only. */
const whoFile = (id) => path.join(lib.get(id).dir, 'import.json');
export function saveWho(id, data) { fs.writeFileSync(whoFile(id), JSON.stringify(data)); return true; }
export function readWho(id) { try { return JSON.parse(fs.readFileSync(whoFile(id), 'utf8')); } catch { return null; } }
export function dropWho(id) { try { fs.unlinkSync(whoFile(id)); } catch { /* gone */ } }

export function copyPath(id) {
  const m = lib.get(id);
  if (!m.source || !m.source.copy) return null;
  const f = path.resolve(m.dir, m.source.copy);
  return f.startsWith(path.resolve(m.dir) + path.sep) && fs.existsSync(f) ? f : null;
}

/* An import the app was closed in the middle of. */
export function markStopped() {
  const root = getSettings().meetingsDir;
  let dirs = [];
  try { dirs = fs.readdirSync(root); } catch { return; }
  for (const d of dirs) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(root, d, 'meeting.json'), 'utf8'));
      if (m.source && ['reading', 'hearing', 'hearing2', 'writing'].includes(m.source.status)) lib.update(m.id, { source: { ...m.source, status: 'stopped' } });
    } catch { /* not a meeting */ }
  }
}
