/* Meetings live as plain files in one folder per meeting, so they belong to
 * the user, open in any editor and back up like anything else:
 *
 *   Documents/Cocoon Notes/2026-12-11 1430 Weekly sync/
 *     meeting.json     title, times, language, template, screenshots
 *     transcript.md    "[mm:ss] Me: …" lines, written as they arrive
 *     my-notes.md      what the user typed during the meeting
 *     notes.md         the finished notes
 *     screenshots/     001.jpg, 002.jpg …
 *     audio/           me.webm, them.webm (only when "keep audio" is on)
 */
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
  fs.mkdirSync(path.join(d, 'screenshots'), { recursive: true });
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
  const pick = kept.length <= max ? kept : Array.from({ length: max }, (_, i) => kept[Math.round(i * (kept.length - 1) / (max - 1))]);
  return pick.map((s) => { try { return fs.readFileSync(path.join(d, s.file)).toString('base64'); } catch { return null; } }).filter(Boolean);
}

export function audioPath(id, track) {
  const d = path.join(dirOf(id), 'audio');
  fs.mkdirSync(d, { recursive: true });
  return path.join(d, track === 'me' ? 'me.webm' : 'them.webm');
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
    out.push({ id: name, title: meta.title || name.slice(16) || 'Meeting', started: meta.started, duration: meta.duration, hasNotes: !!notes.trim(), preview: firstLine.replace(/[*_#>`-]/g, '').trim().slice(0, 140), shots: (meta.shots || []).length });
  }
  return out.sort((a, b) => String(b.started).localeCompare(String(a.started)));
}

export async function remove(id) {
  await shell.trashItem(dirOf(id));   // to the Trash / Recycle Bin, not deleted
}
export function reveal(id) { shell.showItemInFolder(path.join(dirOf(id), 'notes.md')); }
export function openRoot() { shell.openPath(root()); }
