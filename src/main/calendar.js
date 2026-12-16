/* Calendars, by their private link (.ics).
 *
 * The link is a secret: anyone who has it can read the calendar. So it is
 * kept encrypted with the computer's keychain like the API keys, never sent
 * to a window, never logged, and only ever sent to its own calendar server.
 * This computer reads the calendar straight from Google, Microsoft or
 * whoever hosts it; nothing passes through Cocoon.
 *
 * What the windows get: what's coming up (titles, times, who's invited), and
 * for each calendar its name, its host and whether it synced.
 */
import { netMessage } from './neterr.js';
import { app, safeStorage, Notification, powerMonitor } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseIcs, occurrences, nameOf, agendaFrom, callApp } from '../shared/ics.js';
import { getSettings } from './store.js';
import * as people from './people.js';

const TEST = process.env.COCOON_NOTES_TEST === '1';
const SYNC_MS = (TEST && Number(process.env.COCOON_NOTES_CAL_MS)) || 10 * 60_000;
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_CALENDARS = 8;

const file = () => path.join(app.getPath('userData'), 'calendars.json');
const parsed = new Map();          // id -> parsed calendar
let events = [];                   // every calendar's meetings, from 12 hours ago to 8 days ahead
let syncing = false, syncedAt = 0;
const nudged = new Set();
let hooks = { changed: () => {}, isLive: () => false, start: () => {} };

/* ── the saved list: { id, enc, sealed, name, host, added, lastOk, error, count } ── */
function read() {
  try { const j = JSON.parse(fs.readFileSync(file(), 'utf8')); return Array.isArray(j.calendars) ? j.calendars : []; } catch { return []; }
}
function write(list) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file() + '.tmp', JSON.stringify({ calendars: list }, null, 2), { mode: 0o600 });
  fs.renameSync(file() + '.tmp', file());
}
async function seal(v) {
  if (await safeStorage.isAsyncEncryptionAvailable()) return { enc: (await safeStorage.encryptStringAsync(v)).toString('base64'), sealed: true };
  return { enc: Buffer.from(v, 'utf8').toString('base64'), sealed: false };
}
async function unseal(c) {
  try {
    if (!c.sealed) return Buffer.from(c.enc, 'base64').toString('utf8');
    return (await safeStorage.decryptStringAsync(Buffer.from(c.enc, 'base64'))).result;
  } catch { return ''; }
}

/* A calendar link as we'll fetch it: https only (webcal:// is https). */
export function cleanLink(raw) {
  let u = String(raw || '').trim().replace(/^<|>$/g, '');
  if (/^webcals?:\/\//i.test(u)) u = 'https://' + u.replace(/^webcals?:\/\//i, '');
  let x;
  try { x = new URL(u); } catch { return null; }
  if (x.username || x.password) return null;
  if (x.protocol === 'https:') return x.toString();
  if (TEST && x.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(x.hostname)) return x.toString();
  return null;
}
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const SERVICE = [[/google\.com$/, 'Google Calendar'], [/(outlook|office365|office|live)\.com$/, 'Outlook'], [/icloud\.com$/, 'iCloud'], [/fastmail\.com$/, 'Fastmail'], [/zoho\./, 'Zoho']];
const serviceOf = (host) => (SERVICE.find(([re]) => re.test(host)) || [null, host])[1];

/* Words for a failed fetch, without the link in them. */
class CalError extends Error {}
async function fetchIcs(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 25_000);
  try {
    let res;
    try {
      res = await fetch(url, { signal: ctl.signal, redirect: 'follow', headers: { accept: 'text/calendar, text/plain;q=0.8, */*;q=0.5', 'user-agent': 'CocoonNotes/' + app.getVersion() } });
    } catch (e) {
      throw new CalError(e.name === 'AbortError' ? 'The calendar took too long to answer. It will try again shortly.' : netMessage(e, 'your calendar'));
    }
    if (res.url && !cleanLink(res.url)) throw new CalError('The calendar link sent us somewhere that isn’t secure, so it wasn’t read.');
    if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 410) {
      throw new CalError('The calendar link no longer works. It may have been reset: copy it again from your calendar’s settings.');
    }
    if (!res.ok) throw new CalError('The calendar answered with an error (' + res.status + '). It will try again shortly.');
    if (Number(res.headers.get('content-length') || 0) > MAX_BYTES) throw new CalError('That calendar is too big to read (over 25 MB).');
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) { ctl.abort(); throw new CalError('That calendar is too big to read (over 25 MB).'); }
      chunks.push(value);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    const cal = parseIcs(text);
    if (!cal) throw new CalError('That link didn’t give a calendar. Use the private iCal (.ics) address, not the link to the calendar’s web page.');
    return cal;
  } finally { clearTimeout(t); }
}

/* The user's own emails: they are left out of the people, and meetings they
   declined are left out. */
function myEmails() {
  const s = getSettings();
  return [s.cocoonEmail, ...(Array.isArray(s.myEmails) ? s.myEmails : [])].filter(Boolean);
}

function rebuild() {
  const now = Date.now(), from = now - 12 * 3600_000, to = now + 8 * 86400_000;
  const me = myEmails();
  const seen = new Set();
  const all = [];
  for (const c of read()) {
    const cal = parsed.get(c.id);
    if (!cal) continue;
    for (const e of occurrences(cal, from, to, me)) {
      if (seen.has(e.key)) continue;
      seen.add(e.key);
      all.push({ ...e, calendarId: c.id, calendarName: c.name });
    }
  }
  events = all.sort((a, b) => a.start - b.start);
}

export async function refresh() {
  if (syncing) return status();
  syncing = true;
  try {
    const list = read();
    for (const c of list) {
      const url = await unseal(c);
      if (!url) { c.error = 'This calendar’s link couldn’t be unlocked on this computer. Remove it and add it again.'; continue; }
      try {
        const cal = await fetchIcs(url);
        parsed.set(c.id, cal);
        c.lastOk = new Date().toISOString();
        c.error = '';
        if (cal.name && !c.renamed) c.name = cal.name;
      } catch (e) {
        c.error = e instanceof CalError ? e.message : 'Couldn’t read the calendar.';
      }
    }
    const current = read();
    write(current.map((c) => { const n = list.find((x) => x.id === c.id); return n ? { ...c, lastOk: n.lastOk, error: n.error, name: n.name } : c; }));
    rebuild();
    syncedAt = Date.now();
  } finally { syncing = false; }
  hooks.changed();
  return status();
}

export async function add(raw) {
  const url = cleanLink(raw);
  if (!url) return { ok: false, message: 'Paste the calendar’s private link: it starts with https:// (or webcal://) and usually ends in .ics.' };
  const list = read();
  if (list.length >= MAX_CALENDARS) return { ok: false, message: 'That’s the most calendars Cocoon Notes keeps (' + MAX_CALENDARS + '). Remove one first.' };
  for (const c of list) if ((await unseal(c)) === url) return { ok: false, message: 'That calendar is already connected.' };
  let cal;
  try { cal = await fetchIcs(url); } catch (e) { return { ok: false, message: e instanceof CalError ? e.message : 'Couldn’t read the calendar.' }; }
  const host = hostOf(url);
  const id = crypto.randomUUID();
  const sealed = await seal(url);
  const name = cal.name || serviceOf(host);
  write([...read(), { id, ...sealed, name, host, added: new Date().toISOString(), lastOk: new Date().toISOString(), error: '' }]);
  parsed.set(id, cal);
  rebuild();
  syncedAt = Date.now();
  hooks.changed();
  const st = status();
  return { ok: true, name, soon: (st.calendars.find((c) => c.id === id) || {}).soon || 0, ...st };
}

export function remove(id) {
  write(read().filter((c) => c.id !== id));
  parsed.delete(id);
  rebuild();
  hooks.changed();
  return status();
}

export function rename(id, name) {
  const n = String(name || '').trim().slice(0, 60);
  write(read().map((c) => (c.id === id ? { ...c, name: n || c.name, renamed: !!n } : c)));
  rebuild();
  hooks.changed();
  return status();
}

/* For Settings: never the link. */
export function status() {
  const now = Date.now();
  return {
    syncing, syncedAt,
    calendars: read().map((c) => ({
      id: c.id, name: c.name, host: c.host, service: serviceOf(c.host), lastOk: c.lastOk || '', error: c.error || '', encrypted: !!c.sealed,
      soon: events.filter((e) => e.calendarId === c.id && !e.allDay && e.end > now && e.start < now + 7 * 86400_000).length,
    })),
  };
}

/* People invited, as names: their People entry's name when the email
   matches someone there. */
function invited(ev) {
  const all = people.list();
  const out = [];
  for (const a of ev.attendees) {
    const p = a.email ? all.find((x) => (x.emails || []).some((m) => m.toLowerCase() === a.email)) : null;
    const name = p ? p.name : nameOf(a);
    if (name && !out.some((x) => x.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out;
}

/* What's coming up, for the Meetings page. */
export function upcoming({ days = 7 } = {}) {
  const now = Date.now();
  return {
    connected: read().length > 0,
    syncedAt,
    errors: read().filter((c) => c.error).map((c) => ({ name: c.name, error: c.error })),
    events: events.filter((e) => Math.max(e.end, e.start + 30 * 60_000 * (e.end > e.start ? 0 : 1)) > now && e.start < now + days * 86400_000).map((e) => {
      const names = invited(e);
      return {
        key: e.key, title: e.title, start: e.start, end: e.end, allDay: e.allDay, app: e.app, call: !!e.call,
        location: e.app ? '' : String(e.location || '').slice(0, 120), people: names.slice(0, 8), peopleCount: names.length,
        calendar: e.calendarName, recurring: e.recurring,
      };
    }),
  };
}

const find = (key) => events.find((e) => e.key === key) || null;

/* A meeting started from a calendar event: its title, the people invited,
   the agenda from the description, and call or room by whether it has a
   call link. */
export function meetingFor(key) {
  const e = find(key);
  if (!e) return null;
  const mode = e.call ? 'call' : e.location ? 'room' : '';
  return {
    title: e.title,
    people: invited(e).map((name) => ({ name, role: '' })),
    agenda: agendaFrom(e.description),
    ...(mode ? { mode } : {}),
    calendar: { key: e.key, title: e.title, start: new Date(e.start).toISOString(), end: new Date(e.end).toISOString(), app: e.app || '' },
  };
}
export function callLink(key) { const e = find(key); return e && callApp(e.call) ? e.call : ''; }

/* The calendar meeting happening now, for the "call started" offer. */
export function now() {
  const t = Date.now();
  return events.find((e) => !e.allDay && e.start - 10 * 60_000 <= t && t < Math.max(e.end, e.start + 30 * 60_000)) || null;
}
export const markNudged = (key) => nudged.add(key);

/* A nudge when a calendar meeting starts, unless a meeting is already on. */
function nudge() {
  const s = getSettings();
  if (s.calendarNudge === false || hooks.isLive()) return;
  const t = Date.now();
  for (const e of events) {
    if (e.allDay || nudged.has(e.key)) continue;
    if (e.start - t > 60_000 || t - e.start > 5 * 60_000) continue;
    nudged.add(e.key);
    const body = (e.app ? e.app + ' · ' : '') + 'Starting now. Click to take notes. Nothing joins the call.';
    if (TEST) { console.log('[calendar] nudge: ' + e.title); continue; }
    if (!Notification.isSupported()) continue;
    const n = new Notification({ title: e.title, body, silent: true });
    n.on('click', () => hooks.start(e.key));
    n.show();
  }
}

export function init(h) {
  hooks = { ...hooks, ...h };
  if (read().length) refresh().catch(() => {});
  setInterval(() => { if (read().length) refresh().catch(() => {}); }, SYNC_MS);
  setInterval(() => { if (!read().length) return; rebuild(); nudge(); }, TEST ? 5000 : 20_000);
  powerMonitor.on('resume', () => { if (read().length) setTimeout(() => refresh().catch(() => {}), 5000); });
}
