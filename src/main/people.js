/* People the user meets: a small address book that fills itself in.
 *
 * Kept in userData/people.json, on this computer only. Every named speaker
 * in a meeting becomes (or updates) a person here, linked to the meeting.
 * The user adds what the app can't know: emails, phone numbers, social
 * profiles, their own notes. After each meeting the writing model updates
 * a short persona from what that meeting showed, so the notes, questions
 * and agents understand who someone is.
 */
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

const file = () => path.join(app.getPath('userData'), 'people.json');
let cache = null;

const clean = (s, n = 200) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const key = (name) => clean(name, 80).toLowerCase();
export const isRealName = (n) => !!clean(n) && !/^(me|them|speaker \d+|unknown|…)$/i.test(clean(n));

function load() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { cache = []; }
  if (!Array.isArray(cache)) cache = [];
  return cache;
}
function persist() {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file() + '.tmp', JSON.stringify(cache, null, 2));
  fs.renameSync(file() + '.tmp', file());
}

const LINKS = ['linkedin', 'x', 'instagram', 'facebook', 'github', 'website'];
export const KINDS = ['colleague', 'company', 'friend', 'family'];
/* "Acme (Pvt) Ltd" and "acme" are the same company. */
export const companyKey = (c) => String(c || '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N} ]+/gu, ' ')
  .replace(/\b(pvt|private|ltd|limited|inc|incorporated|llc|plc|corp|corporation|co|company|gmbh|pte|pty|sdn bhd|bhd|sa|ag|the)\b/g, ' ').replace(/\s+/g, ' ').trim();
export const sameCompany = (a, b) => !!companyKey(a) && companyKey(a) === companyKey(b);
/* Colleague, company contact, friend or family: chosen, or from the company. */
export function relation(p, mine) {
  if (p.kind) return p.kind;
  if (p.company && mine && sameCompany(p.company, mine)) return 'colleague';
  return p.company ? 'company' : '';
}
function shape(p) {
  const links = {};
  for (const k of LINKS) links[k] = clean(p.links && p.links[k], 300);
  return {
    id: p.id || 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: clean(p.name, 80),
    aka: (Array.isArray(p.aka) ? p.aka : []).map((a) => clean(a, 80)).filter(Boolean).slice(0, 8),
    role: clean(p.role, 120), company: clean(p.company, 120),
    emails: (Array.isArray(p.emails) ? p.emails : String(p.emails || '').split(/[,;\n]/)).map((e) => clean(e, 120)).filter(Boolean).slice(0, 6),
    phones: (Array.isArray(p.phones) ? p.phones : String(p.phones || '').split(/[,;\n]/)).map((e) => clean(e, 40)).filter(Boolean).slice(0, 6),
    links,
    tags: (Array.isArray(p.tags) ? p.tags : String(p.tags || '').split(',')).map((t) => clean(t, 40)).filter(Boolean).slice(0, 12),
    /* Who they are to the user. Blank: worked out from the company. */
    kind: KINDS.includes(p.kind) ? p.kind : '',
    /* Where the company came from: the user, or the AI reading a meeting
       (then it's a suggestion, replaced by newer ones until the user keeps it). */
    companyFrom: p.company ? (p.companyFrom === 'ai' ? 'ai' : 'user') : '',
    companyWhy: p.company && p.companyFrom === 'ai' ? clean(p.companyWhy, 200) : '',
    companyMeeting: p.company && p.companyFrom === 'ai' ? clean(p.companyMeeting, 200) : '',
    companyNo: (Array.isArray(p.companyNo) ? p.companyNo : []).map((c) => clean(c, 120)).filter(Boolean).slice(-10),   // AI guesses the user said were wrong
    notes: String(p.notes || '').slice(0, 6000),
    persona: String(p.persona || '').slice(0, 2000),
    personaAt: p.personaAt || null,
    facts: (Array.isArray(p.facts) ? p.facts : []).map((f) => clean(f, 160)).filter(Boolean).slice(-20),
    meetings: (Array.isArray(p.meetings) ? p.meetings : []).filter((m) => typeof m === 'string').slice(-500),
    created: p.created || new Date().toISOString(),
    updated: new Date().toISOString(),
  };
}

/* ── Same names ──
   Two people can share a name, in one meeting or across meetings. A meeting
   labels them apart ("Priya (Finance)", "Priya 2"), and remembers which
   person each label is in meeting.json `links`, so nothing is ever matched
   by name alone twice. When it can't tell, it asks instead of guessing. */

/* "Priya (Finance)" → Priya + Finance; "Priya 2" → Priya. */
export function splitLabel(label) {
  const t = clean(label, 120);
  let m = t.match(/^(.+?)\s*\(([^()]{1,60})\)$/);
  if (m) return { base: m[1].trim(), hint: m[2].trim() };
  m = t.match(/^(.+?)\s+(\d{1,2})$/);
  if (m && !/\d/.test(m[1])) return { base: m[1].trim(), hint: '' };
  return { base: t, hint: '' };
}
const tagOf = (p) => p.company || p.role || ((p.emails[0] || '').split('@')[1] || '');
/* How a person is shown wherever names must be unique: the map, exports. */
export function displayName(p, all = load()) {
  const same = all.filter((x) => key(x.name) === key(p.name));
  if (same.length < 2) return p.name;
  const tag = clean(tagOf(p), 40);
  if (tag && !same.some((x) => x !== p && clean(tagOf(x), 40).toLowerCase() === tag.toLowerCase())) return p.name + ' (' + tag + ')';
  const order = same.slice().sort((a, b) => String(a.created).localeCompare(String(b.created)));
  return p.name + ' (' + (order.indexOf(p) + 1) + ')';
}
const withDisplay = (p, all) => ({ ...p, display: displayName(p, all) });

export function list() { const all = load(); return all.slice().sort((a, b) => String(b.updated).localeCompare(String(a.updated))).map((p) => withDisplay(p, all)); }
export function get(id) { const p = load().find((x) => x.id === id); return p ? withDisplay(p, load()) : null; }
const raw = (id) => load().find((x) => x.id === id) || null;
/* Everyone a name could be. */
export function candidates(name) {
  const k = key(name);
  if (!k) return [];
  return load().filter((p) => key(p.name) === k || p.aka.some((a) => key(a) === k));
}
/* The one person a name is, or null when none or more than one could be. */
export function findByName(name) {
  let c = candidates(name);
  if (!c.length) { const { base } = splitLabel(name); if (base !== clean(name, 120)) c = candidates(base); }
  return c.length === 1 ? c[0] : null;
}

/* Which person a meeting label is. Uses, in order: the meeting's saved link,
   then the name, then for a shared name the role or company given and the
   colleagues they usually meet with. `unsure` lists who it could be. */
export function resolve(label, { links = {}, role = '', others = [] } = {}) {
  if (links[label] && raw(links[label])) return { person: raw(links[label]) };
  const { base, hint } = splitLabel(label);
  let c = candidates(label);
  if (!c.length && base !== label) c = candidates(base);
  if (c.length <= 1) return { person: c[0] || null };
  const want = (role || hint || '').toLowerCase().split(',')[0].trim();
  const theirs = new Set(others.flatMap((o) => o.meetings));
  const score = (p) => (want && (p.role + ' ' + p.company + ' ' + p.tags.join(' ')).toLowerCase().includes(want) ? 4 : 0)
    + Math.min(3, p.meetings.filter((m) => theirs.has(m)).length);
  const ranked = c.map((p) => [p, score(p)]).sort((a, b) => b[1] - a[1]);
  if (ranked[0][1] > 0 && ranked[0][1] >= ranked[1][1] + 2) return { person: ranked[0][0] };
  return { person: null, unsure: c.map((p) => p.id) };
}

export function save(p) {
  const all = load();
  const i = p.id ? all.findIndex((x) => x.id === p.id) : -1;
  const next = shape(i >= 0 ? { ...all[i], ...p } : p);
  if (!next.name) throw new Error('A person needs a name.');
  if (i >= 0) all[i] = next; else all.push(next);
  persist();
  return next;
}
export function remove(id) {
  cache = load().filter((p) => p.id !== id);
  persist();
  return true;
}

/* Everyone named in a meeting, linked to it. Roles typed in the meeting's
   people list fill an empty role; nothing the user wrote is overwritten.
   Returns the meeting's links (label → person id) and the labels it could
   not settle (label → the people it could be), for the meeting to keep. */
export function linkMeeting(meetingId, people, { links = {}, unsure = {} } = {}) {
  const all = load();
  /* Questions already open stay open until someone answers them. */
  const out = { links: { ...links }, unsure: { ...unsure } };
  const list = (people || []).filter((r) => isRealName(r.name));
  /* Settle the clear ones first, so they can help place a shared name. */
  const settled = [];
  const pending = [];
  for (const r of list) {
    if (out.unsure[r.name] && !out.links[r.name]) continue;
    const got = resolve(r.name, { links: out.links, role: r.role });
    if (got.person || !got.unsure) settled.push([r, got.person]); else pending.push(r);
  }
  const touch = (p, r) => {
    if (!p.role && r.role) p.role = clean(r.role, 120);
    if (!p.meetings.includes(meetingId)) p.meetings.push(meetingId);
    p.updated = new Date().toISOString();
    out.links[r.name] = p.id;
    delete out.unsure[r.name];
  };
  for (const [r, found] of settled) {
    let p = found;
    if (!p) { const { base, hint } = splitLabel(r.name); p = shape({ name: base, role: r.role || hint || '' }); all.push(p); }
    touch(p, r);
  }
  const others = Object.values(out.links).map(raw).filter(Boolean);
  for (const r of pending) {
    const got = resolve(r.name, { links: out.links, role: r.role, others });
    if (got.person) touch(got.person, r); else out.unsure[r.name] = got.unsure;
  }
  persist();
  return out;
}

/* The user says who a label was: a person, or someone new. */
export function assign(meetingId, label, personId) {
  const all = load();
  let p = personId && personId !== 'new' ? raw(personId) : null;
  if (!p) { const { base, hint } = splitLabel(label); p = shape({ name: base, role: hint }); all.push(p); }
  if (!p.meetings.includes(meetingId)) p.meetings.push(meetingId);
  p.updated = new Date().toISOString();
  persist();
  return p;
}
/* "Not this person": the meeting comes off their page. */
export function unassign(meetingId, personId) {
  const p = raw(personId);
  if (!p) return null;
  p.meetings = p.meetings.filter((m) => m !== meetingId);
  p.facts = p.facts.slice();
  persist();
  return p;
}
/* Two entries that are one person: keep one, fold the other in. */
export function merge(keepId, dropId) {
  const keep = raw(keepId), drop = raw(dropId);
  if (!keep || !drop || keep === drop) throw new Error('Pick two different people.');
  const uniq = (a) => [...new Set(a.filter(Boolean))];
  keep.aka = uniq([...keep.aka, ...(key(drop.name) !== key(keep.name) ? [drop.name] : []), ...drop.aka]).filter((a) => key(a) !== key(keep.name)).slice(0, 8);
  keep.role = keep.role || drop.role; keep.company = keep.company || drop.company;
  keep.emails = uniq([...keep.emails, ...drop.emails]).slice(0, 6);
  keep.phones = uniq([...keep.phones, ...drop.phones]).slice(0, 6);
  for (const k of LINKS) keep.links[k] = keep.links[k] || drop.links[k];
  keep.tags = uniq([...keep.tags, ...drop.tags]).slice(0, 12);
  keep.notes = [keep.notes, drop.notes].filter(Boolean).join('\n\n').slice(0, 6000);
  keep.persona = keep.persona || drop.persona;
  keep.facts = uniq([...keep.facts, ...drop.facts]).slice(-20);
  keep.meetings = uniq([...keep.meetings, ...drop.meetings]).slice(-500);
  keep.updated = new Date().toISOString();
  cache = load().filter((p) => p !== drop);
  persist();
  return keep;
}

/* Forget a deleted meeting everywhere. */
export function unlinkMeeting(meetingId) {
  let changed = false;
  for (const p of load()) {
    const n = p.meetings.length;
    p.meetings = p.meetings.filter((m) => m !== meetingId);
    if (p.meetings.length !== n) changed = true;
  }
  if (changed) persist();
}

/* What the writing model already knows about these people. `links` is the
   meeting's own label → person map; the label is what the transcript says. */
const who = (n, links) => (links && links[n] ? raw(links[n]) : findByName(n));
export function personasText(names, links) {
  return (names || []).map((n) => [n, who(n, links)]).filter(([, p]) => p && (p.persona || p.role || p.company))
    .map(([n, p]) => n + (p.role ? ' (' + p.role + (p.company ? ', ' + p.company : '') + ')' : p.company ? ' (' + p.company + ')' : '') + ': ' + (p.persona || '(no persona yet)'))
    .join('\n');
}

/* The model's view of each person after a meeting. */
export function applyInsights(meetingId, people, links, { personas = true, companies = true } = {}) {
  const all = load();
  let changed = false;
  for (const x of people || []) {
    const p = who(x.name, links);
    if (!p) continue;
    /* A company the AI heard, unless the user has set one themselves. */
    if (companies && x.company && (!p.company || p.companyFrom === 'ai') && !sameCompany(p.company, x.company) && !(p.companyNo || []).some((c) => sameCompany(c, x.company))) {
      p.company = clean(x.company, 120); p.companyFrom = 'ai'; p.companyWhy = clean(x.companyWhy, 200); p.companyMeeting = meetingId; changed = true;
    }
    if (!personas) { if (!p.meetings.includes(meetingId)) { p.meetings.push(meetingId); changed = true; } continue; }
    if (x.persona) { p.persona = x.persona; p.personaAt = new Date().toISOString(); changed = true; }
    for (const f of x.facts || []) if (!p.facts.includes(f)) { p.facts.push(f); changed = true; }
    p.facts = p.facts.slice(-20);
    if (!p.meetings.includes(meetingId)) { p.meetings.push(meetingId); changed = true; }
  }
  if (changed) { cache = all; persist(); }
}

/* People for the notes and questions: who they are, in one line each. */
export function contextFor(names, links) {
  return (names || []).map((n) => [n, who(n, links)]).filter(([, p]) => p)
    .map(([n, p]) => n + [p.role, p.company].filter(Boolean).map((x) => ', ' + x).join('') + (p.persona ? '. ' + p.persona.split(/(?<=\.)\s/)[0] : ''))
    .join('\n');
}
