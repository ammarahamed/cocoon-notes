/* Save meetings to up to five other places, after the notes are written.
 *
 * Most "connectors" are folders that something else already syncs: an
 * Obsidian vault, Google Drive for desktop, iCloud Drive, Dropbox, OneDrive
 * or any folder. Writing files there needs no sign-in and no keys, and the
 * files stay readable. Each meeting becomes one Markdown note with links to
 * People and Topic notes, so Obsidian's graph joins meetings, people and
 * topics. A webhook sends the same meeting as JSON to Zapier, Make, n8n or
 * a server of the user's own.
 */
import { netMessage, hostName, isLocal } from './neterr.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import * as lib from './library.js';
import * as people from './people.js';
import * as insights from './insights.js';
import { getSettings, setSettings } from './store.js';

export const MAX = 5;
export const KINDS = {
  obsidian: 'Obsidian vault', gdrive: 'Google Drive', icloud: 'iCloud Drive', dropbox: 'Dropbox',
  onedrive: 'OneDrive', folder: 'A folder', webhook: 'Webhook (Zapier, Make, n8n…)',
};

const safe = (s) => String(s || '').replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Untitled';
const firstDir = (dirs) => dirs.find((d) => { try { return d && fs.statSync(d).isDirectory(); } catch { return false; } }) || '';
function cloudDir(prefix) {
  const base = path.join(os.homedir(), 'Library', 'CloudStorage');
  try { return fs.readdirSync(base).filter((n) => n.startsWith(prefix)).map((n) => path.join(base, n)); } catch { return []; }
}

/* Where each kind usually lives on this computer, to suggest a folder. */
export function suggest(kind) {
  const home = os.homedir();
  switch (kind) {
    case 'gdrive': return firstDir([...cloudDir('GoogleDrive-').map((d) => path.join(d, 'My Drive')), 'G:\\My Drive', path.join(home, 'Google Drive')]);
    case 'icloud': return firstDir([path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs'), path.join(home, 'iCloudDrive')]);
    case 'dropbox': return firstDir([...cloudDir('Dropbox'), path.join(home, 'Dropbox')]);
    case 'onedrive': return firstDir([...cloudDir('OneDrive'), path.join(home, 'OneDrive')]);
    case 'obsidian': return vaults()[0] || '';
    default: return '';
  }
}
/* Obsidian lists its vaults in its own settings file. */
export function vaults() {
  const f = process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support', 'obsidian', 'obsidian.json')
    : path.join(app.getPath('appData'), 'obsidian', 'obsidian.json');
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    return Object.values(j.vaults || {}).sort((a, b) => (b.ts || 0) - (a.ts || 0)).map((v) => v.path).filter((p) => firstDir([p]));
  } catch { return []; }
}

export const list = () => (getSettings().destinations || []).slice(0, MAX);
export function save(dest) {
  const all = list();
  const d = {
    id: dest.id || 'd' + Date.now().toString(36),
    kind: KINDS[dest.kind] ? dest.kind : 'folder',
    path: String(dest.path || '').trim(), url: String(dest.url || '').trim(),
    on: dest.on !== false, transcript: dest.transcript !== false, shots: !!dest.shots,
    pages: dest.pages !== undefined ? !!dest.pages : dest.kind === 'obsidian', contacts: !!dest.contacts,
    sub: String(dest.sub == null ? 'Cocoon Notes' : dest.sub).replace(/[\\:*?"<>|]/g, '').trim(),
  };
  if (d.kind === 'webhook' ? !/^https:\/\/\S+$/.test(d.url) : !d.path) throw new Error(d.kind === 'webhook' ? 'Give an https:// address.' : 'Choose a folder.');
  const i = all.findIndex((x) => x.id === d.id);
  if (i < 0 && all.length >= MAX) throw new Error('You can save to up to ' + MAX + ' places.');
  if (i >= 0) all[i] = d; else all.push(d);
  setSettings({ destinations: all });
  return d;
}
export function remove(id) { setSettings({ destinations: list().filter((d) => d.id !== id) }); }

/* ── the Markdown note for one meeting ── */
const fmtMin = (s) => (s > 0 && s < 60 ? Math.round(s) + ' s' : Math.round((s || 0) / 60) + ' min');
const yaml = (v) => JSON.stringify(v);
/* Everyone in the meeting: the people list, named voices, transcript
   labels, and anyone the insights pass found by name. */
function namesOf(m, ins) {
  const out = new Map();
  for (const n of [...insights.namesIn(m).map((p) => p.name), ...((ins.ai && ins.ai.people) || []).map((p) => p.name)]) {
    if (people.isRealName(n) && !out.has(n.toLowerCase())) out.set(n.toLowerCase(), n.trim());
  }
  return [...out.values()];
}
function meetingNote(m, ins, d, shotFiles, pictures) {
  const names = namesOf(m, ins);
  const topics = (ins.ai && ins.ai.topics) || [];
  const link = (n) => (d.pages ? '[[' + safe(n) + ']]' : n);
  /* A person links to their own page, which is named so two Priyas never share one. */
  const pageOf = (n) => { const p = insights.personIn(m, n); return safe(p ? p.display : n); };
  const plink = (n) => { if (!d.pages) return n; const t = pageOf(n); return t === safe(n) ? '[[' + t + ']]' : '[[' + t + '|' + n + ']]'; };
  const out = ['---',
    'title: ' + yaml(m.title || 'Meeting'), 'date: ' + (m.started || '').slice(0, 10), 'started: ' + yaml(m.started || ''),
    'duration: ' + yaml(fmtMin(m.duration)),
    'people: ' + yaml(names.map((n) => (d.pages ? '[[' + pageOf(n) + ']]' : n))),
    'topics: ' + yaml(topics.map((t) => t.title)), 'tags: [meeting, cocoon-notes]', 'source: Cocoon Notes',
    /* An imported recording: which file it came from (no path, no copy). */
    ...(m.source && m.source.kind === 'file' ? ['recording: ' + yaml(m.source.name || ''), 'recording_size: ' + yaml(m.source.size ? Math.round(m.source.size / 1024) + ' KB' : ''), 'imported: ' + yaml(m.source.imported || '')] : []),
    '---', ''];
  /* The notes usually open with their own title; don't print it twice. */
  if (!/^#\s/.test((m.notes || '').trim())) out.push('# ' + (m.title || 'Meeting'), '');
  if (names.length) out.push('**People:** ' + names.map(plink).join(', '), '');
  if (ins.ai && ins.ai.summary) out.push('> ' + ins.ai.summary, '');
  if (topics.length) out.push('**Topics:** ' + topics.map((t) => link(t.title)).join(', '), '');
  out.push((m.notes || '').trim() || '_No notes written yet._', '');
  const t = ins.talk;
  if (t && t.people.length) {
    out.push('## Who spoke', '', '| Person | Talk time | Share | Turns | Questions |', '|---|---|---|---|---|');
    const talkTime = (sec) => (sec < 60 ? Math.max(1, Math.round(sec)) + ' s' : Math.round(sec / 60) + ' min');
    for (const p of t.people) out.push('| ' + (people.isRealName(p.name) ? plink(p.name) : p.name) + ' | ' + talkTime(p.seconds) + ' | ' + p.share + '% | ' + p.turns + ' | ' + p.questions + ' |');
    out.push('');
  }
  if (topics.length) {
    out.push('## Topics', '');
    for (const tp of topics) {
      out.push('### ' + tp.title + (tp.from ? ' (' + tp.from + (tp.to ? '–' + tp.to : '') + ')' : ''));
      for (const pt of tp.points) out.push('- ' + pt);
      if (tp.people.length) out.push('- Raised by ' + tp.people.map(plink).join(', '));
      out.push('');
    }
  }
  if (m.myNotes && m.myNotes.trim()) out.push('## My notes', '', m.myNotes.trim(), '');
  const pics = pictures || picturesOf(m);
  if (pics.length) {
    out.push('## Sketches and photos', '');
    for (const p of pics) {
      out.push('### ' + (p.title || (p.kind === 'sketch' ? 'Sketch' : 'Photo')) + (p.t != null ? ' (' + String(Math.floor(p.t / 60)).padStart(2, '0') + ':' + String(p.t % 60).padStart(2, '0') + ')' : ''));
      if (p.copied) out.push('![[' + p.copied + ']]');
      if (p.text) out.push('', p.text.trim());
      out.push('');
    }
  }
  if (shotFiles.length) { out.push('## Screenshots', ''); for (const f of shotFiles) out.push('![[' + f + ']]'); out.push(''); }
  if (d.transcript && m.transcript.trim()) out.push('## Transcript', '', m.transcript.trim(), '');
  return out.join('\n');
}

function personNote(p, meetingTitles, d) {
  const rel = people.relation(p, String(getSettings().myCompany || '').trim());
  const out = ['---', 'type: person', 'role: ' + yaml(p.role || ''), 'company: ' + yaml(p.company || ''), ...(rel ? ['relation: ' + rel] : []), 'tags: [person, cocoon-notes' + (rel ? ', ' + rel : '') + ']', '---', '', '# ' + p.name, ''];
  if (p.role || p.company) out.push([p.role, p.company].filter(Boolean).join(', '), '');
  if (p.persona) out.push('## Persona', '', p.persona, '');
  if (d.contacts) {
    const rows = [...p.emails.map((e) => '- Email: ' + e), ...p.phones.map((e) => '- Phone: ' + e),
      ...Object.entries(p.links).filter(([, v]) => v).map(([k, v]) => '- ' + k[0].toUpperCase() + k.slice(1) + ': ' + v)];
    if (rows.length) out.push('## Contact', '', ...rows, '');
  }
  if (p.facts.length) { out.push('## Known facts', ''); for (const f of p.facts) out.push('- ' + f); out.push(''); }
  if (meetingTitles.length) { out.push('## Meetings', ''); for (const t of meetingTitles) out.push('- [[' + t + ']]'); out.push(''); }
  return out.join('\n');
}

function writeIfChanged(f, text) {
  try { if (fs.readFileSync(f, 'utf8') === text) return; } catch { /* new */ }
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
}

/* Sketches and photos the user kept in the notes, with what the AI read in them. */
function picturesOf(m) {
  const out = [];
  for (const [kind, list] of [['sketch', m.sketches], ['photo', m.photos]])
    for (const e of list || []) if (e.use !== false) out.push({ kind, file: e.file, title: e.title || '', t: e.t, text: e.text || '' });
  return out;
}

/* The meeting's folder name: date, time and title, so two meetings with the same title never share a note. */
const noteName = (m) => safe(m.id || (m.started || '').slice(0, 10) + ' ' + (m.title || 'Meeting'));

async function toDest(d, m, ins) {
  if (d.kind === 'webhook') {
    const body = {
      app: 'Cocoon Notes', event: 'meeting.notes',
      meeting: { id: m.id, title: m.title, started: m.started, duration: m.duration, lang: m.lang, people: namesOf(m, ins) },
      notes: m.notes, myNotes: m.myNotes, transcript: d.transcript ? m.transcript : undefined,
      talk: ins.talk, insights: ins.ai || null,
      /* What the AI read in the sketches and photos (the pictures themselves stay on this computer). */
      pictures: picturesOf(m).map((p) => ({ kind: p.kind, title: p.title, text: p.text })),
    };
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
    try {
      let r;
      try { r = await fetch(d.url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'CocoonNotes' }, body: JSON.stringify(body), signal: ctl.signal }); } catch (e) {
        throw new Error(netMessage(e, 'the webhook (' + hostName(d.url) + ')', { typed: true, local: isLocal(d.url) }));
      }
      if (!r.ok) throw new Error('The webhook answered ' + r.status);
    } finally { clearTimeout(t); }
    return;
  }
  if (!fs.existsSync(d.path)) throw new Error('The folder isn’t there: ' + d.path);
  const base = d.sub ? path.join(d.path, d.sub) : d.path;
  const shotFiles = [], pics = picturesOf(m);
  if (d.shots) {
    for (const s of m.shots || []) {
      if (s.use === false) continue;
      const name = safe(m.id) + ' ' + path.basename(s.file);
      const dst = path.join(base, 'attachments', name);
      if (!fs.existsSync(dst)) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(s.path, dst); }
      shotFiles.push(name);
    }
    /* Sketches and photos too; a sketch changed since is copied again. */
    for (const p of pics) {
      const name = safe(m.id) + ' ' + p.kind + ' ' + path.basename(p.file);
      const dst = path.join(base, 'attachments', name), src = path.join(m.dir, p.file);
      try {
        const fresh = !fs.existsSync(dst) || fs.statSync(dst).mtimeMs < fs.statSync(src).mtimeMs;
        if (fresh) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); }
        p.copied = name;
      } catch { /* the picture went missing: the text still goes */ }
    }
  }
  writeIfChanged(path.join(base, noteName(m) + '.md'), meetingNote(m, ins, d, shotFiles, pics));
  if (!d.pages) return;
  /* People and Topic notes, rebuilt from everything known so links stay whole. */
  const titleOf = new Map(lib.list('').map((x) => [x.id, noteName(x)]));
  for (const n of namesOf(m, ins)) {
    const p = insights.personIn(m, n);
    if (!p) continue;
    writeIfChanged(path.join(base, 'People', safe(p.display) + '.md'), personNote(p, p.meetings.map((id) => titleOf.get(id)).filter(Boolean), d));
  }
  for (const tp of (ins.ai && ins.ai.topics) || []) {
    const f = path.join(base, 'Topics', safe(tp.title) + '.md');
    let text; try { text = fs.readFileSync(f, 'utf8'); } catch { text = '---\ntype: topic\ntags: [topic, cocoon-notes]\n---\n\n# ' + tp.title + '\n\n## Meetings\n'; }
    const line = '- [[' + noteName(m) + ']]' + (tp.points[0] ? ': ' + tp.points[0] : '');
    if (!text.includes('[[' + noteName(m) + ']]')) writeIfChanged(f, text.trimEnd() + '\n' + line + '\n');
  }
}

/* The same note, for a download: no front matter, the date under the title,
   pictures as their titles and text, the transcript only when asked for. */
export function readableNote(id, { transcript = false } = {}) {
  const m = lib.get(id);
  const md = meetingNote(m, insights.read(id), { pages: false, transcript }, [], null);
  const body = md.replace(/^---\n[\s\S]*?\n---\n\n?/, '');
  const when = m.started ? new Date(m.started) : null;
  const line = '_' + [when && !isNaN(when) ? when.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '', m.duration ? fmtMin(m.duration) : ''].filter(Boolean).join(' · ') + '_';
  const lines = body.split('\n');
  /* The notes' own title goes first, above people and topics. */
  const at = lines.findIndex((l) => /^#\s/.test(l));
  if (at > 0) { const [t] = lines.splice(at, 1); if (lines[at] === '') lines.splice(at, 1); lines.unshift(t, ''); }
  if (line !== '__') lines.splice(at < 0 ? 0 : 1, 0, at < 0 ? line : '', ...(at < 0 ? [''] : [line]));
  return { md: lines.join('\n').replace(/\n{3,}/g, '\n\n'), m };
}

/* Send one meeting everywhere that's switched on. */
export async function exportMeeting(id, only) {
  const dests = list().filter((d) => d.on && (!only || d.id === only));
  if (!dests.length) return [];
  const m = lib.get(id);
  const ins = insights.read(id);
  const results = [];
  for (const d of dests) {
    try { await toDest(d, m, ins); results.push({ id: d.id, ok: true }); }
    catch (e) { results.push({ id: d.id, ok: false, message: e.message || String(e) }); }
  }
  const synced = { ...(m.synced || {}) };
  for (const r of results) if (r.ok) synced[r.id] = new Date().toISOString();
  lib.update(id, { synced });
  const log = getSettings().syncLog || {};
  for (const r of results) log[r.id] = { at: new Date().toISOString(), ok: r.ok, message: r.message || '', meeting: m.title };
  setSettings({ syncLog: log });
  return results;
}

/* Every meeting with notes, for a new place or "Save all now". */
export async function exportAll(only) {
  let ok = 0, failed = 0, last = '';
  for (const m of lib.list('').filter((x) => x.hasNotes)) {
    const r = await exportMeeting(m.id, only);
    for (const x of r) { if (x.ok) ok++; else { failed++; last = x.message; } }
  }
  return { ok, failed, message: last };
}
