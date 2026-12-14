/* Find: one search over everything kept on this computer.
 *
 * Meetings (titles, notes, transcripts, the user's own notes, pictures read
 * into text, topics, decisions and open questions), people, companies and
 * the notes on the Map. Searching never leaves the computer.
 *
 * Every result carries its trace: the meeting, the moment and who said it,
 * and the Map nodes it touches, so the Map can light up the path from a
 * result back to where it came from.
 *
 * answer() is the one step that uses the writing model: it sends only the
 * best-matching excerpts, numbered, and the reply cites them as [n].
 */
import fs from 'node:fs';
import path from 'node:path';
import * as lib from './library.js';
import * as people from './people.js';
import * as mapedits from './mapedits.js';
import * as engines from './engines.js';
import { parseTranscript, personIn, topicKey } from './insights.js';
import { getSettings } from './store.js';

/* ── words ── */
const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}'’]*/gu;
const norm = (s) => String(s == null ? '' : s).normalize('NFKC').toLowerCase();
function stem(w) {
  w = w.replace(/['’]s$/, '').replace(/['’]/g, '');
  if (/^[a-z]+$/.test(w)) {
    if (w.length > 4) w = w.replace(/ies$/, 'y').replace(/sses$/, 'ss').replace(/([^su])s$/, '$1');
    if (w.length > 5 && /(ing|ed)$/.test(w)) {
      w = w.replace(/(ing|ed)$/, '');
      if (/([b-df-hjkmnp-rtv-y])\1$/.test(w)) w = w.slice(0, -1);   // planning → plan, not call → cal
    }
  }
  return w;
}
/* hire / hiring → hir: a word matches a term, or the term with its e. */
const words = (s) => (norm(s).match(WORD) || []).map(stem).filter(Boolean);

/* Question words carry no topic ("what happened with the GDG event?"). */
const STOP = new Set(('a an the and or but of to in on at for from by with about into over after before between is are was were be been being am do does did done '
  + 'has have had having can could would should will shall may might must it its this that these those there here their they them he him his she her we us our '
  + 'you your i me my mine who whom whose what which when where why how any anything everything something all some please show tell find give get let know '
  + 'happen happened happening going go went say said says talk talked discuss discussed mention mentioned regarding re thing stuff just also very really '
  + 'did not no yes so than then too').split(' ').map(stem));
/* Words that say what kind of result is wanted, not what it is about. */
const HINT = {
  update: ['action', 'decision', 'update', 'open'], status: ['action', 'decision', 'update', 'open'], progress: ['action', 'update', 'decision'], latest: ['update', 'action', 'decision'],
  decision: ['decision'], decide: ['decision'], decid: ['decision'], agree: ['decision'], agreed: ['decision'],
  action: ['action'], todo: ['action'], task: ['action'], next: ['action'], step: ['action'], follow: ['action'], deadline: ['action'], owner: ['action'],
  result: ['decision', 'update', 'action'], outcome: ['decision', 'update'], conclusion: ['decision'],
  question: ['open'], risk: ['open'], issue: ['open'], blocker: ['open'],
  person: ['person'], people: ['person'], company: ['company'], quote: ['line'], phrase: ['line'],
  happen: ['decision', 'update', 'action'], agre: ['decision'], outcom: ['decision', 'update'],
};

/* ── the index ── */
const KIND = {
  meeting: { w: 1.35, group: 'meetings' }, summary: { w: 1.2, group: 'notes' },
  person: { w: 1.5, group: 'people' }, company: { w: 1.5, group: 'companies' },
  decision: { w: 1.25, group: 'updates' }, action: { w: 1.25, group: 'updates' }, update: { w: 1.2, group: 'updates' }, open: { w: 1.1, group: 'updates' },
  line: { w: 1, group: 'said' }, mine: { w: 1.05, group: 'said' },
  note: { w: 1.05, group: 'notes' }, topic: { w: 1.15, group: 'notes' }, picture: { w: 1, group: 'notes' }, mapnote: { w: 1.1, group: 'notes' },
};
const GROUPS = [
  ['people', 'People', 6], ['companies', 'Companies', 6], ['meetings', 'Meetings', 8],
  ['updates', 'Decisions, updates and next steps', 8], ['said', 'What was said', 10], ['notes', 'In the notes', 8],
];
const HEADING = [
  [/decision|decided|agreed|agreement|resolution|conclusion/i, 'decision'],
  [/action|next step|to-?do|follow[- ]?up|owner|task|deadline|due/i, 'action'],
  [/update|status|progress|result|outcome|highlight|achiev|win/i, 'update'],
  [/question|open|risk|blocker|issue|concern|unresolved/i, 'open'],
];

function doc(kind, fields) {
  const text = String(fields.text || '').replace(/\s+/g, ' ').trim();
  const title = String(fields.title || '').replace(/\s+/g, ' ').trim();
  return { kind, ...fields, title, text, ttoks: new Set(words(title)) };
}
const lowOf = (d) => norm(d.title + ' ' + d.text);
/* A bucket: some docs and their words, each word pointing at its docs. */
function bucket(docs) {
  const post = new Map();
  docs.forEach((d, i) => {
    for (const w of new Set(words(d.title + ' ' + d.text))) { const a = post.get(w); if (a) a.push(i); else post.set(w, [i]); }
  });
  return { docs, post, vocab: [...post.keys()].sort() };
}
const clock = (t) => String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(Math.floor(t % 60)).padStart(2, '0');
const secs = (mmss) => { const m = /^(\d{1,3}):(\d{2})$/.exec(String(mmss || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

/* One meeting's bucket, rebuilt only when one of its files changes. */
const meetingCache = new Map();
function meetingBucket(root, name) {
  const dir = path.join(root, name);
  const stamps = ['meeting.json', 'notes.md', 'transcript.md', 'my-notes.md', 'insights.json'].map((f) => mtime(path.join(dir, f)));
  if (!stamps[0]) return null;
  const sig = stamps.join('|');
  const hit = meetingCache.get(name);
  if (hit && hit.sig === sig) return hit.b;
  let m;
  try { m = lib.get(name); } catch { return null; }
  const item = { id: name, title: m.title || 'Meeting', started: m.started || '' };
  const ins = readJson(path.join(dir, 'insights.json'), null);
  const ai = ins && ins.ai;
  const date = (item.started || '').slice(0, 10);
  const mt = { id: item.id, title: item.title || 'Meeting', date };
  const base = { meeting: mt, at: item.started || '' };
  const mid = 'm:' + item.id;
  /* Map node of a name in this meeting, the same id the Map gives it. */
  const personNode = (name) => {
    if (!people.isRealName(name)) return null;
    const p = personIn(m, name);
    return p ? 'p:' + p.id : 'p:?' + item.id + ':' + String(name).trim().toLowerCase();
  };
  const personOf = (name) => { if (!people.isRealName(name)) return null; const p = personIn(m, name); return p ? { id: p.id, name: p.display || p.name } : null; };
  const topics = ai ? ai.topics.map((t) => ({ ...t, node: 't:' + topicKey(t.title), a: secs(t.from), b: secs(t.to) })) : [];
  const topicAt = (t) => topics.find((x) => x.a != null && x.b != null && t >= x.a && t <= x.b + 5);
  const out = [];
  out.push(doc('meeting', { ...base, title: mt.title, text: [ai && ai.summary, date].filter(Boolean).join(' · '), tab: 'notes', nodes: [mid] }));
  if (ai && ai.summary) out.push(doc('summary', { ...base, title: 'Summary', text: ai.summary, tab: 'insights', nodes: [mid] }));
  /* The notes, line by line, each under its heading. */
  let heading = '', hkind = 'note';
  for (const raw of String(m.notes || '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const hm = /^#{1,6}\s+(.*)$/.exec(line) || /^\*\*([^*]{2,80})\*\*:?$/.exec(line);
    if (hm) { heading = hm[1].replace(/[*_`]/g, '').trim(); hkind = (HEADING.find(([re]) => re.test(heading)) || [null, 'note'])[1]; continue; }
    const text = line.replace(/^[-*+]\s+(\[[ xX]\]\s+)?/, '').replace(/^\d+[.)]\s+/, '').replace(/[*_`]/g, '').trim();
    if (text.length < 3) continue;
    out.push(doc(hkind, { ...base, title: heading, text, tab: 'notes', nodes: [mid] }));
  }
  if (ai) {
    ai.decisions.forEach((d, i) => out.push(doc('decision', { ...base, title: 'Decided', text: d, tab: 'insights', nodes: [mid, 'd:' + i] })));
    (ai.open || []).forEach((d) => out.push(doc('open', { ...base, title: 'Still open', text: d, tab: 'insights', nodes: [mid] })));
    for (const t of topics) {
      const who = t.people.map(personNode).filter(Boolean);
      out.push(doc('topic', { ...base, title: t.title, text: t.points.join(' · '), t: t.a, tab: t.a != null ? 'transcript' : 'insights', nodes: [mid, t.node, ...who] }));
    }
  }
  /* What was said: one doc per line, linked to the lines either side. */
  let prev = null;
  for (const l of parseTranscript(m.transcript)) {
    if (!l.text) continue;
    const tp = topicAt(l.t);
    const d = doc('line', { ...base, title: '', text: l.text, who: l.who, t: l.t, person: personOf(l.who), prev,
      tab: 'transcript', nodes: [mid, personNode(l.who), tp && tp.node].filter(Boolean) });
    if (prev) prev.next = d;
    out.push(d); prev = d;
  }
  for (const raw of String(m.myNotes || '').split('\n')) {
    const text = raw.replace(/^[-*+]\s+/, '').trim();
    if (text.length > 2) out.push(doc('mine', { ...base, title: 'My notes', text, tab: 'mine', nodes: [mid] }));
  }
  for (const [list, label] of [['sketches', 'Sketch'], ['photos', 'Photo']]) {
    (m[list] || []).forEach((e, i) => {
      if (e.use === false || !(e.text || e.title || e.caption)) return;
      out.push(doc('picture', { ...base, title: label + ' ' + (i + 1) + (e.title ? ': ' + e.title : ''), text: [e.caption, e.text].filter(Boolean).join(' · '), t: e.t, tab: 'pictures', nodes: [mid] }));
    });
  }
  const b = bucket(out);
  meetingCache.set(name, { sig, b });
  return b;
}

function peopleDocs() {
  const all = people.list();
  const mine = String(getSettings().myCompany || '').trim();
  const out = [], cos = new Map();
  for (const p of all) {
    const name = p.display || p.name;
    out.push(doc('person', {
      title: name, person: { id: p.id, name }, company: p.company || '',
      text: [p.role, p.company, (p.aka || []).join(', '), (p.tags || []).join(', '), (p.facts || []).join(' · '), p.notes, p.persona].filter(Boolean).join(' · '),
      meetings: p.meetings.length, nodes: ['p:' + p.id, ...p.meetings.slice(-6).map((id) => 'm:' + id)],
      /* All a question may send about them: never emails, phones or your own notes. */
      brief: [p.role, p.company, (p.facts || []).join(' · ')].filter(Boolean).join(' · ').slice(0, 500),
    }));
    const k = people.companyKey(p.company);
    if (!k) continue;
    const c = cos.get(k) || { names: {}, people: [], meetings: new Set() };
    c.names[p.company] = (c.names[p.company] || 0) + 1;
    c.people.push({ id: p.id, name, role: p.role });
    for (const id of p.meetings) c.meetings.add(id);
    cos.set(k, c);
  }
  if (mine && !cos.has(people.companyKey(mine))) cos.set(people.companyKey(mine), { names: { [mine]: 1 }, people: [], meetings: new Set(), mine: true });
  for (const [k, c] of cos) {
    const name = Object.entries(c.names).sort((a, b) => b[1] - a[1])[0][0];
    const isMine = c.mine || (mine && people.companyKey(mine) === k);
    out.push(doc('company', {
      title: name, company: name, mine: !!isMine,
      text: (isMine ? 'Your company · ' : '') + c.people.length + (c.people.length === 1 ? ' person' : ' people') + (c.people.length ? ': ' + c.people.map((x) => x.name + (x.role ? ' (' + x.role + ')' : '')).join(', ') : ''),
      people: c.people, meetings: c.meetings.size, nodes: c.people.map((x) => 'p:' + x.id),
    }));
  }
  return out;
}

function mapDocs() {
  const E = mapedits.load();
  return E.notes.map((n) => doc('mapnote', {
    title: 'Your note on the map', text: n.label, at: n.at || '',
    nodes: [n.id, ...E.links.filter((l) => l.a === n.id || l.b === n.id).map((l) => (l.a === n.id ? l.b : l.a))],
  }));
}

/* Everything, as buckets. Typing fast reuses the last look for a moment.
   Reading many new meetings is done a slice at a time, so the app keeps
   running (a live meeting included) while a big library is first indexed. */
let scanned = null;
const breathe = () => new Promise((r) => setImmediate(r));
async function buckets() {
  if (scanned && Date.now() - scanned.at < 1500) return scanned.list;
  const root = getSettings().meetingsDir;
  let names = [];
  try { names = fs.readdirSync(root); } catch { /* no meetings yet */ }
  const list = [];
  let t0 = Date.now();
  for (const name of names) {
    const b = meetingBucket(root, name);
    if (b) list.push(b);
    if (Date.now() - t0 > 30) { await breathe(); t0 = Date.now(); }
  }
  const live = new Set(names);
  for (const k of meetingCache.keys()) if (!live.has(k)) meetingCache.delete(k);
  list.push(bucket([...peopleDocs(), ...mapDocs()]));
  scanned = { at: Date.now(), list };
  return list;
}
const allDocs = (B) => B.flatMap((b) => b.docs);
/* Words in a sorted list that start with w. */
function startingWith(vocab, w) {
  let lo = 0, hi = vocab.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (vocab[mid] < w) lo = mid + 1; else hi = mid; }
  const out = [];
  for (; lo < vocab.length && vocab[lo].startsWith(w); lo++) out.push(vocab[lo]);
  return out;
}

/* ── the query ── */
export function parseQuery(q) {
  const raw = String(q || '').slice(0, 400);
  const phrases = [...raw.matchAll(/"([^"]{2,120})"/g)].map((x) => norm(x[1]).trim()).filter(Boolean);
  const rest = raw.replace(/"[^"]*"?/g, ' ');
  const all = words(rest);
  const hints = new Set();
  for (const w of all) for (const k of HINT[w] || []) hints.add(k);
  let terms = all.filter((w) => !STOP.has(w));
  const topical = terms.filter((w) => !HINT[w]);
  /* "latest updates", "decisions": only kinds, nothing to match. */
  if (topical.length || phrases.length || hints.size) terms = topical;
  const ask = /\?\s*$/.test(raw) || /^\s*(what|who|whom|when|where|why|how|did|does|do|is|are|was|were|has|have|can|could|should|will|tell|show|summari[sz]e|explain|list|give|find)\b/i.test(raw);
  return { raw, terms: [...new Set(terms)].slice(0, 20), phrases, hints: [...hints], ask, partial: !/\s$/.test(raw) && !/["?]\s*$/.test(raw) };
}

/* Highlight: the text cut to a window around the first match, in parts. */
function snippet(text, stems, phrases, max = 220) {
  const t = String(text || '');
  const hits = [];
  for (const m of t.matchAll(WORD)) {
    const w = stem(norm(m[0]));
    if (stems.some((s) => w === s || (s.length >= 3 && w.startsWith(s)))) hits.push([m.index, m.index + m[0].length]);
  }
  const low = norm(t);
  for (const p of phrases) { let i = low.indexOf(p); while (i >= 0) { hits.push([i, i + p.length]); i = low.indexOf(p, i + p.length); } }
  hits.sort((a, b) => a[0] - b[0]);
  let a = 0, b = t.length;
  if (t.length > max) {
    const first = hits.length ? hits[0][0] : 0;
    a = Math.max(0, first - Math.round(max * 0.3));
    b = Math.min(t.length, a + max);
    a = Math.max(0, b - max);
  }
  const parts = [];
  let at = a;
  for (const [s, e] of hits) {
    if (e <= at || s >= b) continue;
    const s2 = Math.max(s, at), e2 = Math.min(e, b);
    if (s2 > at) parts.push([t.slice(at, s2), 0]);
    parts.push([t.slice(s2, e2), 1]);
    at = e2;
  }
  if (at < b) parts.push([t.slice(at, b), 0]);
  if (a > 0) parts.unshift(['…', 0]);
  if (b < t.length) parts.push(['…', 0]);
  return parts;
}

function rank(Q, B) {
  const terms = Q.terms;
  if (!terms.length && !Q.phrases.length) {
    if (!Q.hints.length) return [];
    /* Only a kind ("latest updates", "decisions"): the newest of that kind. */
    return allDocs(B).filter((d) => Q.hints.includes(d.kind)).sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))).slice(0, 60).map((d, i) => ({ d, s: 1 - i / 100, raw: 1 - i / 100, mask: 0 }));
  }
  const prefixOk = (term, i) => term.length >= 3 && (Q.partial ? i === terms.length - 1 || term.length >= 4 : term.length >= 4);
  /* Pass 1: in each bucket, which docs have each word (2: the word, 1: a
     longer word that starts with it, while you are still typing). */
  let N = 0;
  const df = terms.map(() => 0);
  const phraseWords = Q.phrases.map((p) => [...new Set(words(p))]);
  const hits = B.map((b) => {
    N += b.docs.length;
    const per = terms.map((term, i) => {
      const m = new Map();
      for (const w of [term, term + 'e']) for (const j of b.post.get(w) || []) m.set(j, 2);
      if (prefixOk(term, i)) for (const w of startingWith(b.vocab, term)) for (const j of b.post.get(w)) if (!m.has(j)) m.set(j, 1);
      df[i] += m.size;
      return m;
    });
    /* A quoted phrase: only docs with all of its words can have it. */
    let only = null;
    for (const ws of phraseWords) {
      let set = null;
      for (const w of ws) {
        const a = new Set(b.post.get(w) || []);
        set = set ? new Set([...set].filter((j) => a.has(j))) : a;
        if (!set.size) break;
      }
      only = only ? new Set([...only].filter((j) => set && set.has(j))) : set || new Set();
    }
    return { per, only };
  });
  const idf = df.map((n) => Math.log(1 + (N || 1) / (1 + n)));
  /* A few words: all of them. A question or a long query: most, and the
     more of them a result has, the higher it goes. */
  const need = Q.ask ? Math.max(1, Math.ceil(terms.length * 0.5)) : terms.length <= 2 ? terms.length : Math.ceil(terms.length * 0.66);
  const phrase = terms.length > 1 ? norm(Q.raw.replace(/"[^"]*"?/g, ' ')).match(WORD) : null;
  const sub = phrase ? phrase.filter((w) => !STOP.has(stem(w))).join(' ') : '';
  const now = Date.now();
  const out = [];
  B.forEach((b, bi) => {
    const { per, only } = hits[bi];
    let cands;
    if (only) cands = only;
    else { cands = new Set(); for (const m of per) for (const j of m.keys()) cands.add(j); }
    for (const j of cands) {
      const d = b.docs[j];
      let low = null;
      if (Q.phrases.length) { low = lowOf(d); if (Q.phrases.some((p) => !low.includes(p))) continue; }
      let s = Q.phrases.length * 3, got = 0, mask = 0;
      terms.forEach((term, i) => {
        const how = per[i].get(j);
        if (!how) return;
        got++; mask |= 1 << i;
        s += how === 2 ? idf[i] * (d.ttoks.has(term) || d.ttoks.has(term + 'e') ? 1.8 : 1) : idf[i] * 0.6;
      });
      if (got < need) continue;
      const cover = terms.length > 1 ? Math.pow(got / terms.length, 1.5) : 1;
      if (sub.length > 3 && got > 1 && (low || (low = lowOf(d))).includes(sub)) s *= 1.6;
      s *= (KIND[d.kind] || { w: 1 }).w;
      if (Q.hints.includes(d.kind)) s *= 1.6;
      if (d.kind === 'line' && d.text.length < 25) s *= 0.75;
      if (d.at) { const age = (now - Date.parse(d.at)) / 864e5; if (age >= 0) s *= 1 + 0.25 * Math.exp(-age / 60); }
      out.push({ d, s: s * cover, raw: s, mask });
    }
  });
  return out.sort((a, b) => b.s - a.s);
}

/* The same point said twice (the notes' Decisions and the insights). */
const sameKey = (d) => (d.meeting ? d.meeting.id : d.kind) + '|' + norm(d.text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/* What the windows get for one doc. */
function view(d, s, Q) {
  const stems = Q.terms;
  const r = {
    kind: d.kind, score: Math.round(s * 100) / 100, title: d.title, parts: snippet(d.text, stems, Q.phrases),
    titleParts: d.title ? snippet(d.title, stems, Q.phrases, 120) : [], meeting: d.meeting || null,
    t: d.t != null ? d.t : null, time: d.t != null ? clock(d.t) : '', who: d.who || '', person: d.person || null,
    company: d.company || '', tab: d.tab || '', nodes: d.nodes || [], hl: [...stems, ...Q.phrases],
  };
  if (d.kind === 'company') { r.people = d.people; r.meetings = d.meetings; r.mine = d.mine; }
  if (d.kind === 'person') r.meetings = d.meetings;
  return r;
}

/* Leave one meeting out: the one in progress, when Live insights look for
   what past meetings said. */
const notIn = (exclude) => (x) => !(exclude && x.d.meeting && x.d.meeting.id === exclude);

export async function search(q, { limit = 6, exclude = '' } = {}) {
  const Q = parseQuery(q);
  const ranked = rank(Q, await buckets()).filter(notIn(exclude));
  const groups = Object.fromEntries(GROUPS.map(([k]) => [k, []]));
  const counts = Object.fromEntries(GROUPS.map(([k]) => [k, 0]));
  const KEEP = Math.max(25, limit);
  /* Meetings: the meeting itself, or everything found in it, added up. */
  /* A meeting counts everything found in it: all the words can be spread
     over its lines, and many hits beat one. */
  const byMeeting = new Map();
  for (const { d, s, raw, mask } of ranked) {
    if (!d.meeting) continue;
    const e = byMeeting.get(d.meeting.id) || { raws: [], mask: 0, n: 0, best: null, self: null, at: d.meeting.date };
    e.n += 1; e.mask |= mask;
    if (d.kind === 'meeting') e.self = { d, raw };
    else { if (!e.best) e.best = { d, s }; e.raws.push(raw); }
    byMeeting.set(d.meeting.id, e);
  }
  const bits = (m) => { let n = 0; for (; m; m &= m - 1) n++; return n; };
  const status = Q.hints.includes('update') || Q.hints.includes('decision');
  const dates = [...byMeeting.values()].map((e) => e.at).sort();
  const rank1 = new Map(dates.map((d, i) => [d, i]));
  const scored = [...byMeeting.values()].map((e) => {
    const top = e.raws.sort((a, b) => b - a).slice(0, 6).reduce((a, x, i) => a + x / (i + 1), 0);
    let score = ((e.self ? e.self.raw : 0) + top) * (Q.terms.length > 1 ? Math.pow(bits(e.mask) / Q.terms.length, 1.5) : 1);
    /* "What happened with …": the latest word on it comes first. */
    if (status && dates.length > 1) score *= 1 + 0.6 * rank1.get(e.at) / (dates.length - 1);
    return { e, score };
  }).sort((a, b) => b.score - a.score);
  counts.meetings = scored.length;
  for (const { e, score } of scored.slice(0, KEEP)) {
    const lead = e.self || e.best;
    const r = view(lead.d, score, Q);
    r.kind = 'meeting'; r.title = lead.d.meeting.title; r.titleParts = snippet(r.title, Q.terms, Q.phrases, 120);
    r.hits = e.n - (e.self ? 1 : 0);
    if (e.best) { r.parts = snippet((e.best.d.kind === 'topic' ? e.best.d.title + ': ' : '') + e.best.d.text, Q.terms, Q.phrases, 160); r.t = e.best.d.t != null ? e.best.d.t : null; r.time = r.t != null ? clock(r.t) : ''; r.tab = e.best.d.tab; r.who = e.best.d.who || ''; }
    r.nodes = ['m:' + lead.d.meeting.id];
    groups.meetings.push(r);
  }
  /* Only the first few of each kind are drawn; the rest are counted. */
  const seen = [];
  for (const { d, s } of ranked) {
    const g = (KIND[d.kind] || {}).group;
    if (!g || g === 'meetings') continue;
    counts[g] += 1;
    if (groups[g].length >= KEEP) continue;
    const key = sameKey(d);
    if (d.kind !== 'line' && seen.some((k) => k === key || (key.length > 24 && k.length > 24 && (k.startsWith(key) || key.startsWith(k))))) { counts[g] -= 1; continue; }
    seen.push(key);
    groups[g].push(view(d, s, Q));
  }
  const total = ranked.length;
  const out = GROUPS.map(([key, label]) => ({ key, label, total: counts[key], items: groups[key] })).filter((g) => g.items.length);
  /* The best single answer to show first. */
  const tops = out.map((g) => g.items[0]).filter(Boolean).sort((a, b) => b.score - a.score);
  return { query: Q.raw, terms: Q.terms, hints: Q.hints, ask: Q.ask, total, best: tops[0] || null, groups: out };
}

/* ── answering a question from what was found ── */
const HOW = 'HOW TO ANSWER: the "transcript" above is not one meeting. It is numbered excerpts found across the user\'s meetings, notes and contacts by searching for the question. '
  + 'Answer only from them, briefly. After each fact, cite the excerpt number in square brackets, like [3]; you may cite several. Say which meeting and when when it helps. '
  + 'If the excerpts do not answer the question, say you could not find it in the meetings. Never guess.';

/* The best-matching excerpts, numbered [1], [2] … for a model to cite. */
export async function excerpts(q, { exclude = '', max = 14, budget = 14_000 } = {}) {
  const Q = parseQuery(q);
  if (!Q.terms.length && !Q.phrases.length && !Q.hints.length) return { Q, lines: [], sources: [] };
  const ranked = rank(Q, await buckets()).filter((x) => x.d.kind !== 'meeting').filter(notIn(exclude));
  const picked = [], seen = new Set();
  for (const x of ranked) {
    const key = sameKey(x.d);
    if (seen.has(key)) continue;
    seen.add(key); picked.push(x);
    if (picked.length >= max) break;
  }
  let size = 0;
  const lines = [], sources = [];
  picked.forEach(({ d, s }) => {
    const n = sources.length + 1;
    const where = d.meeting ? d.meeting.title + ' · ' + d.meeting.date : '';
    let text;
    if (d.kind === 'line') {
      const ctx = [d.prev && d.prev.text ? '(before: ' + d.prev.who + ': ' + d.prev.text.slice(0, 160) + ') ' : '', d.who + ': ' + d.text, d.next && d.next.text ? ' (after: ' + d.next.who + ': ' + d.next.text.slice(0, 160) + ')' : ''].join('');
      text = where + ' · ' + clock(d.t) + ' · ' + ctx;
    } else if (d.kind === 'person') text = 'Person: ' + d.title + (d.brief ? ' · ' + d.brief : '');
    else if (d.kind === 'company') text = 'Company: ' + d.title + ' · ' + d.text.slice(0, 400);
    else if (d.kind === 'mapnote') text = 'The user\'s own note on their map: ' + d.text;
    else text = where + ' · ' + ({ mine: 'their own notes', picture: 'a picture', topic: 'topic', summary: 'summary' }[d.kind] || 'notes') + (d.title ? ' (' + d.title + ')' : '') + ': ' + d.text.slice(0, 600);
    if (size + text.length > budget) return;
    size += text.length;
    lines.push('[' + n + '] ' + text);
    sources.push({ n, ...view(d, s, Q) });
  });
  return { Q, lines, sources };
}

export async function answer(q, question) {
  const { Q, lines, sources } = await excerpts(q);
  if (!Q.terms.length && !Q.phrases.length && !Q.hints.length) return { ok: false, message: 'Type what you want to know, for example “What happened with the venue?”' };
  if (!lines.length) return { ok: true, answer: 'Nothing in your meetings matches that yet.', sources: [] };
  try {
    const reply = await engines.ask({ question: String(question || Q.raw).slice(0, 450), transcript: lines.join('\n'), myNotes: HOW, images: [], people: '' });
    return { ok: true, answer: String(reply || '').trim(), sources };
  } catch (e) {
    return { ok: false, error: e.code, message: e.message, sources };
  }
}
