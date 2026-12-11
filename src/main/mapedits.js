/* The user's own changes to the Map: notes they added, links they drew or
 * took away, names they changed, things they hid and where they put things.
 * Kept in userData/map-edits.json on this computer. The map itself is always
 * rebuilt from the meetings, then these are laid on top, so nothing here can
 * change a meeting's notes or transcript.
 */
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

const file = () => path.join(app.getPath('userData'), 'map-edits.json');
const EMPTY = () => ({ notes: [], links: [], unlinked: [], hidden: [], names: {}, pos: {} });
let cache = null;

const clean = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
/* Node ids come from the map; keep them short and plain. */
const okId = (id) => typeof id === 'string' && id.length > 1 && id.length < 400 && !/[\u0000-\u001f]/.test(id);
const okScope = (s) => typeof s === 'string' && s.length < 300 && !/[\u0000-\u001f]/.test(s);
const pairKey = (a, b) => (a < b ? a + '>' + b : b + '>' + a);

export function load() {
  if (cache) return cache;
  try { cache = { ...EMPTY(), ...JSON.parse(fs.readFileSync(file(), 'utf8')) }; } catch { cache = EMPTY(); }
  for (const k of ['notes', 'links', 'unlinked', 'hidden']) if (!Array.isArray(cache[k])) cache[k] = [];
  for (const k of ['names', 'pos']) if (!cache[k] || typeof cache[k] !== 'object' || Array.isArray(cache[k])) cache[k] = {};
  return cache;
}
function persist() {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file() + '.tmp', JSON.stringify(cache, null, 2));
  fs.renameSync(file() + '.tmp', file());
}

/* One change. Returns what the map needs to show it (a new note's id). */
export function apply(o) {
  const E = load();
  const op = o && o.op;
  const out = { ok: true };
  if (op === 'addNote') {
    const label = clean(o.label, 300);
    if (!label) throw new Error('Write something for the note.');
    if (E.notes.length >= 2000) throw new Error('That’s a lot of notes: remove some first.');
    const id = 'n:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    E.notes.push({ id, label, meeting: okScope(o.meeting) ? o.meeting : null, at: new Date().toISOString() });
    if (okId(o.linkTo)) E.links.push({ a: id, b: o.linkTo });
    out.id = id;
  } else if (op === 'removeNote') {
    E.notes = E.notes.filter((n) => n.id !== o.id);
    E.links = E.links.filter((l) => l.a !== o.id && l.b !== o.id);
    delete E.names[o.id];
    for (const s of Object.values(E.pos)) delete s[o.id];
  } else if (op === 'link') {
    if (!okId(o.a) || !okId(o.b) || o.a === o.b) throw new Error('Pick two different things to link.');
    const k = pairKey(o.a, o.b);
    E.unlinked = E.unlinked.filter((x) => x !== k);
    if (!E.links.some((l) => pairKey(l.a, l.b) === k)) E.links.push({ a: o.a, b: o.b });
    if (E.links.length > 5000) E.links = E.links.slice(-5000);
  } else if (op === 'unlink') {
    if (!okId(o.a) || !okId(o.b)) throw new Error('Pick a link.');
    const k = pairKey(o.a, o.b);
    const mine = E.links.some((l) => pairKey(l.a, l.b) === k);
    E.links = E.links.filter((l) => pairKey(l.a, l.b) !== k);
    /* A link the meetings made is hidden; one the user drew is just gone. */
    if (!mine && !E.unlinked.includes(k)) E.unlinked.push(k);
  } else if (op === 'rename') {
    if (!okId(o.id)) throw new Error('Pick something to rename.');
    const label = clean(o.label, 300);
    const note = E.notes.find((n) => n.id === o.id);
    if (note) { if (!label) throw new Error('A note needs some words.'); note.label = label; }
    else if (label) E.names[o.id] = label; else delete E.names[o.id];
  } else if (op === 'hide') {
    if (!okId(o.id)) throw new Error('Pick something to hide.');
    if (!E.hidden.includes(o.id)) E.hidden.push(o.id);
  } else if (op === 'unhide') {
    E.hidden = o.all ? [] : E.hidden.filter((x) => x !== o.id);
  } else if (op === 'move') {
    if (!okId(o.id) || !okScope(o.scope)) throw new Error('Nothing to move.');
    const x = Number(o.x), y = Number(o.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Nothing to move.');
    (E.pos[o.scope] = E.pos[o.scope] || {})[o.id] = [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  } else if (op === 'tidy') {
    if (okScope(o.scope)) delete E.pos[o.scope];
  } else {
    throw new Error('Unknown change.');
  }
  persist();
  return out;
}

/* Lay the user's changes over a freshly built map. */
export function overlay(g, { focus } = {}) {
  const E = load();
  const nodes = new Map(g.nodes.map((n) => [n.id, n]));
  for (const n of nodes.values()) if (E.names[n.id]) { n.orig = n.label; n.label = E.names[n.id]; }
  const linked = (id) => E.links.some((l) => (l.a === id && nodes.has(l.b)) || (l.b === id && nodes.has(l.a)));
  for (const nt of E.notes) {
    if (focus && nt.meeting !== focus && !linked(nt.id)) continue;
    nodes.set(nt.id, { id: nt.id, kind: 'note', label: nt.label, weight: 1, meeting: nt.meeting, user: true });
  }
  let links = g.links.slice();
  for (const l of E.links) if (nodes.has(l.a) && nodes.has(l.b)) links.push({ source: l.a, target: l.b, kind: 'user', user: true });
  const hiddenHere = E.hidden.filter((id) => nodes.has(id));
  for (const id of hiddenHere) nodes.delete(id);
  const cut = new Set(E.unlinked);
  links = links.filter((l) => nodes.has(l.source) && nodes.has(l.target) && (l.user || !cut.has(pairKey(l.source, l.target))));
  const pos = E.pos[focus || 'all'] || {};
  for (const n of nodes.values()) if (pos[n.id]) { n.fx = pos[n.id][0]; n.fy = pos[n.id][1]; }
  return { nodes: [...nodes.values()], links, hidden: hiddenHere.length, cut: g.links.filter((l) => cut.has(pairKey(l.source, l.target))).length };
}
