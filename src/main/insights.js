/* What a meeting was like, and what all of them add up to.
 *
 * Talk time, turns, questions and engagement are counted on this computer
 * from transcript.md and the voice times in meeting.json. Topics, each
 * person's points and their personas come from one writing-model pass after
 * the notes (engines.insights). Both go to insights.json in the meeting's
 * folder, so they travel with the meeting.
 */
import fs from 'node:fs';
import path from 'node:path';
import * as lib from './library.js';
import * as people from './people.js';
import * as engines from './engines.js';
import { getSettings } from './store.js';

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const words = (t) => (String(t).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;

export function parseTranscript(text) {
  const out = [];
  for (const raw of String(text || '').split('\n')) {
    const m = raw.match(/^\[(\d{1,3}):(\d{2})\]\s+([^:\n]{1,80}?):\s?(.*)$/);
    if (m) out.push({ t: Number(m[1]) * 60 + Number(m[2]), who: m[3].trim(), text: m[4].trim() });
  }
  return out;
}

/* Who talked, how much and how they took part. */
export function talkStats(meta, transcript) {
  const lines = parseTranscript(transcript);
  const voiceSecs = {};
  for (const v of meta.speakers || []) {
    const n = v.name || v.label;
    if (n && v.seconds > 0) voiceSecs[n] = (voiceSecs[n] || 0) + v.seconds;
  }
  const by = {};
  let turns = 0, prev = null;
  lines.forEach((l, i) => {
    const p = by[l.who] || (by[l.who] = { name: l.who, seconds: 0, words: 0, lines: 0, turns: 0, questions: 0, longest: 0, first: l.t, _run: 0 });
    const w = words(l.text);
    const next = lines[i + 1];
    const gap = next && next.t > l.t ? next.t - l.t : Infinity;
    const est = Math.max(1, Math.min(w / 2.6, gap, 90));
    p.seconds += est; p.words += w; p.lines += 1;
    if (/[?？]/.test(l.text)) p.questions += 1;
    if (prev !== l.who) { p.turns += 1; turns += 1; p._run = 0; }
    p._run += est; p.longest = Math.max(p.longest, p._run);
    prev = l.who;
  });
  const list = Object.values(by);
  for (const p of list) { if (voiceSecs[p.name]) p.seconds = voiceSecs[p.name]; delete p._run; p.seconds = Math.round(p.seconds); p.longest = Math.round(p.longest); }
  const total = list.reduce((a, p) => a + p.seconds, 0) || 1;
  const maxTurns = Math.max(1, ...list.map((p) => p.turns)), maxQ = Math.max(1, ...list.map((p) => p.questions)), maxShare = Math.max(0.01, ...list.map((p) => p.seconds / total));
  for (const p of list) {
    p.share = Math.round((p.seconds / total) * 1000) / 10;
    /* Engagement: how often they joined in, asked and held the floor, against the busiest person. */
    p.engagement = Math.round(100 * (0.5 * (p.turns / maxTurns) + 0.3 * (p.questions / maxQ) + 0.2 * ((p.seconds / total) / maxShare)));
  }
  list.sort((a, b) => b.seconds - a.seconds);
  /* Balance: 100 when everyone spoke equally, near 0 when one voice did all the talking. */
  const n = list.length;
  let balance = null;
  if (n > 1) {
    const H = -list.reduce((a, p) => { const s = p.seconds / total; return s > 0 ? a + s * Math.log(s) : a; }, 0);
    balance = Math.round((H / Math.log(n)) * 100);
  }
  return {
    people: list, turns, lines: lines.length, questions: list.reduce((a, p) => a + p.questions, 0),
    words: list.reduce((a, p) => a + p.words, 0), balance,
    minutes: Math.round((meta.duration || (lines.length ? lines[lines.length - 1].t : 0)) / 60),
  };
}

export function read(id) {
  const m = lib.get(id);
  const saved = readJson(path.join(m.dir, 'insights.json'), null);
  return { ...(saved || {}), talk: talkStats(m, m.transcript), unsure: unsureOf(m) };
}

/* Labels the meeting couldn't settle ("which Priya?"), with who they could be. */
function unsureOf(m) {
  return Object.entries(m.unsure || {}).filter(([label]) => !(m.links || {})[label]).map(([label, ids]) => ({
    label, options: (ids || []).map((pid) => people.get(pid)).filter(Boolean).map((p) => ({ id: p.id, display: p.display, role: p.role, company: p.company, meetings: p.meetings.length })),
  }));
}
/* Link the meeting's people and keep the result on the meeting. */
function linkPeople(id, m, list) {
  const r = people.linkMeeting(id, list, { links: m.links || {}, unsure: m.unsure || {} });
  lib.update(id, { links: r.links, unsure: r.unsure });
  m.links = r.links; m.unsure = r.unsure;
  return r;
}
/* The person a label in this meeting is, or null. */
export function personIn(m, label) {
  const pid = (m.links || {})[label];
  if (pid) return people.get(pid);
  if ((m.unsure || {})[label]) return null;
  return people.findByName(label);
}

/* Names that count as people in a meeting. */
export function namesIn(m) {
  const set = new Map();
  const add = (n, role) => { if (people.isRealName(n) && !set.has(n.toLowerCase())) set.set(n.toLowerCase(), { name: n.trim(), role: role || '' }); };
  for (const p of m.people || []) add(p.name, p.role);
  for (const v of m.speakers || []) add(v.name);
  for (const l of parseTranscript(m.transcript)) add(l.who);
  return [...set.values()];
}

const running = new Set();
/* The pass after the notes: people linked, AI topics and personas. */
export async function run(id, { force = false } = {}) {
  if (running.has(id)) return null;
  running.add(id);
  try {
    const m = lib.get(id);
    if (!m.transcript.trim()) return null;
    const named = namesIn(m);
    linkPeople(id, m, named);
    const s = getSettings();
    const saved = readJson(path.join(m.dir, 'insights.json'), null);
    if (saved && saved.ai && !force) return read(id);
    const out = { at: new Date().toISOString(), ai: null, error: null, engine: s.write };
    if (s.insights && s.insights.ai === false) { out.error = 'off'; }
    else {
      try {
        const peopleText = named.map((p) => p.name + (p.role ? ' — ' + p.role : '')).join('\n');
        const mine = String(s.myCompany || '').trim();
        const ai = await engines.insights({
          title: m.title, people: [mine ? '(The note-taker works at ' + mine + '.)' : '', [peopleText, people.contextFor(named.map((p) => p.name), m.links)].filter(Boolean).join('\n\nKNOWN ABOUT THEM:\n')].filter(Boolean).join('\n'),
          transcript: m.transcript, notes: m.notes, lang: m.lang,
          personas: s.insights && s.insights.personas === false ? '' : people.personasText(named.map((p) => p.name), m.links),
        });
        out.ai = ai;
        if (ai) {
          linkPeople(id, m, ai.people.map((p) => ({ name: p.name })));
          people.applyInsights(id, ai.people, m.links, { personas: !(s.insights && s.insights.personas === false), companies: !(s.insights && s.insights.companies === false) });
        }
      } catch (e) { out.error = e.message || String(e); }
    }
    fs.writeFileSync(path.join(m.dir, 'insights.json'), JSON.stringify(out, null, 2));
    return read(id);
  } finally { running.delete(id); }
}

/* ── Home: the numbers across all meetings ── */
const dayKey = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
export function dashboard() {
  const all = lib.list('');
  const now = new Date();
  const weekStart = new Date(now); weekStart.setHours(0, 0, 0, 0); weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const days = [];
  for (let i = 13; i >= 0; i--) { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i); days.push({ day: dayKey(d), label: d.toLocaleDateString('en-GB', { weekday: 'narrow' }), count: 0, minutes: 0 }); }
  const byDay = Object.fromEntries(days.map((d) => [d.day, d]));
  const weekday = [0, 0, 0, 0, 0, 0, 0];
  let week = 0, weekMin = 0, month = 0, totalMin = 0, longest = null;
  const meetingDays = new Set();
  for (const m of all) {
    if (!m.started) continue;
    const d = new Date(m.started), min = Math.round((m.duration || 0) / 60);
    totalMin += min;
    meetingDays.add(dayKey(d));
    weekday[(d.getDay() + 6) % 7] += 1;
    if (d >= weekStart) { week += 1; weekMin += min; }
    if (d >= monthStart) month += 1;
    const k = byDay[dayKey(d)]; if (k) { k.count += 1; k.minutes += min; }
    if (!longest || min > longest.minutes) longest = { id: m.id, title: m.title, minutes: min };
  }
  /* Streak: working days in a row with at least one meeting, up to today. */
  let streak = 0;
  for (let d = new Date(now); streak < 400; d.setDate(d.getDate() - 1)) {
    const wd = d.getDay();
    if (meetingDays.has(dayKey(d))) streak += 1;
    else if (wd === 0 || wd === 6 || dayKey(d) === dayKey(now)) continue;
    else break;
  }
  const folks = people.list().filter((p) => p.meetings.length);
  const top = folks.slice().sort((a, b) => b.meetings.length - a.meetings.length).slice(0, 5).map((p) => ({ id: p.id, name: p.name, meetings: p.meetings.length }));
  const names = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'];
  const busiest = weekday.some((n) => n) ? names[weekday.indexOf(Math.max(...weekday))] : null;
  return { total: all.length, week, weekMinutes: weekMin, month, totalMinutes: totalMin, longest, streak, days, busiest, peopleMet: folks.length, top };
}

/* ── The map: meetings, people and topics, and how they connect ── */
export const topicKey = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\b(the|a|an|and|of|for|to|on|in)\b/g, '').replace(/\s+/g, ' ').trim();
export function graph({ focus } = {}) {
  const nodes = new Map(), links = [];
  const node = (id, kind, label, extra = {}) => { if (!nodes.has(id)) nodes.set(id, { id, kind, label, weight: 0, ...extra }); const n = nodes.get(id); n.weight += 1; return n; };
  const link = (a, b, kind) => { if (a !== b) links.push({ source: a, target: b, kind }); };
  const meetings = lib.list('');
  for (const item of meetings) {
    if (focus && item.id !== focus) continue;
    let m; try { m = lib.get(item.id); } catch { continue; }
    const mid = 'm:' + item.id;
    node(mid, 'meeting', item.title, { meeting: item.id, date: (item.started || '').slice(0, 10) });
    const ins = readJson(path.join(m.dir, 'insights.json'), null);
    const found = ins && ins.ai ? ins.ai.people.filter((p) => people.isRealName(p.name)).map((p) => ({ name: p.name })) : [];
    const seenNames = new Set();
    /* A person is their People entry; someone not settled stays one node per meeting. */
    const pidOf = (n) => { const c = personIn(m, n); return c ? ['p:' + c.id, c] : ['p:?' + item.id + ':' + n.toLowerCase(), null]; };
    for (const p of [...namesIn(m), ...found]) {
      if (seenNames.has(p.name.toLowerCase())) continue;
      seenNames.add(p.name.toLowerCase());
      const [pid, c] = pidOf(p.name);
      node(pid, 'person', c ? (c.display || people.displayName(c)) : p.name, { person: c ? c.id : null });
      link(mid, pid, 'attended');
    }
    if (ins && ins.ai) {
      ins.ai.topics.forEach((t, ti) => {
        const tid = 't:' + topicKey(t.title);
        node(tid, 'topic', t.title);
        link(mid, tid, 'covered');
        for (const n of t.people) {
          const [pid] = pidOf(n);
          if (nodes.has(pid)) link(pid, tid, 'raised');
        }
        if (focus) t.points.forEach((pt, pi) => { const id = 'x:' + ti + ':' + pi; node(id, 'point', pt); link(tid, id, 'point'); });
      });
      if (focus) {
        for (const p of ins.ai.people) {
          const [pid] = pidOf(p.name);
          if (!nodes.has(pid)) continue;
          p.points.slice(0, 3).forEach((pt, i) => { const id = 'y:' + pid + ':' + i; node(id, 'point', pt); link(pid, id, 'said'); });
        }
        ins.ai.decisions.slice(0, 6).forEach((d, i) => { const id = 'd:' + i; node(id, 'decision', d); link(mid, id, 'decided'); });
      }
    }
  }
  const seen = new Set();
  const uniq = links.filter((l) => { const k = l.source + '>' + l.target; if (seen.has(k)) return false; seen.add(k); return true; });
  return { nodes: [...nodes.values()], links: uniq };
}
