/* Find: one bar for meetings, people, companies, decisions, next steps and
 * anything anyone said. Used on Meetings and on the Map.
 *
 * Searching happens on this computer. Asking a question ("what happened
 * with the venue?") sends only the best-matching excerpts to the writing
 * model chosen in Models, and the answer cites them, so every line of it
 * can be traced back to the meeting, the moment and who said it.
 */
let X = null;
export function init(ctx) { X = ctx; }

const ICON = { meeting: 'M', person: 'P', company: 'C', decision: '✓', action: '→', update: '↑', open: '?', line: '“', mine: '✎', note: '≡', summary: '≡', topic: '#', picture: '▣', mapnote: '✎' };
const LABEL = { decision: 'Decided', action: 'Next step', update: 'Update', open: 'Still open', mine: 'Your notes', note: 'Notes', summary: 'Summary', topic: 'Topic', picture: 'Picture', mapnote: 'Your note on the map' };

/* Highlighted text: parts are [text, hit] pairs from the main process. */
export function partsEl(parts) {
  const { h } = X;
  return h('span', (parts || []).map(([t, hit]) => (hit ? h('mark', t) : t)));
}
const shortDate = (d) => { if (!d) return ''; const x = new Date(d + 'T12:00:00'); return isNaN(x) ? d : x.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); };

/* Where a result goes when you open it. */
export function open(r) {
  const { go } = X;
  if (r.kind === 'person' && r.person) return go('person', r.person.id);
  if (r.kind === 'company') return go('people', { q: r.company || r.title });
  if (r.kind === 'mapnote') return go('map', { trace: r.nodes, q: '' });
  if (r.meeting) return go('meeting', { id: r.meeting.id, tab: r.tab || 'notes', t: r.t, hl: r.hl });
}
const mapBtn = (r, opts) => X.h('button.find-map', { title: opts.btn ? 'Open it' : 'Show where this sits on the map', onclick: (e) => { e.stopPropagation(); (opts.onTrace || ((x) => X.go('map', { trace: x.nodes, q: opts.q })))(r); } }, opts.btn || 'Map');

function where(r) {
  const bits = [];
  if (r.meeting) bits.push(r.meeting.title, shortDate(r.meeting.date));
  if (r.time) bits.push(r.time);
  return bits.filter(Boolean).join(' · ');
}

/* One result row. */
export function row(r, opts = {}) {
  const { h } = X;
  const title = r.kind === 'person' || r.kind === 'company' || r.kind === 'meeting'
    ? (r.titleParts && r.titleParts.length ? partsEl(r.titleParts) : r.title)
    : (LABEL[r.kind] || '');
  let sub;
  if (r.kind === 'person') sub = partsEl(r.parts);
  else if (r.kind === 'company') sub = h('span', r.mine ? h('span.tag.green', 'Your company') : null, ' ', partsEl(r.parts));
  else if (r.kind === 'meeting') sub = h('span', r.hits ? h('span.find-count', r.hits + (r.hits === 1 ? ' match' : ' matches')) : null, (r.who ? r.who + ': ' : ''), partsEl(r.parts));
  else sub = h('span', r.who ? h('b', r.who + ': ') : null, partsEl(r.parts));
  return h('div.find-row', { 'data-kind': r.kind, onclick: () => (opts.onPick || open)(r) },
    h('span.find-ic', { 'data-kind': r.kind }, ICON[r.kind] || '·'),
    h('div.find-main',
      h('div.find-t', title, r.kind === 'meeting' && r.meeting ? h('span.find-when', shortDate(r.meeting.date)) : null,
        r.kind === 'person' && r.meetings ? h('span.find-when', r.meetings + (r.meetings === 1 ? ' meeting' : ' meetings')) : null,
        r.kind === 'company' && r.meetings ? h('span.find-when', r.meetings + (r.meetings === 1 ? ' meeting' : ' meetings')) : null),
      h('div.find-s', sub),
      r.kind !== 'meeting' && r.kind !== 'person' && r.kind !== 'company' && r.meeting ? h('div.find-w', where(r)) : null),
    (opts.btn || (r.nodes && r.nodes.length)) && opts.map !== false ? mapBtn(r, opts) : null);
}

/* The grouped results of a search. */
export function results(res, opts = {}) {
  const { h } = X;
  const box = h('div.find-results');
  if (!res || !res.ok) { box.append(h('p.hint', (res && res.message) || 'Couldn’t search.')); return box; }
  if (!res.groups.length) {
    box.append(h('div.empty-list', 'Nothing in your meetings, notes or people matches “' + res.query.trim() + '”.'));
    return box;
  }
  const per = opts.compact ? 3 : 6;
  for (const g of res.groups) {
    const list = h('div.find-list');
    const more = g.items.length > per;
    g.items.slice(0, per).forEach((r) => list.append(row(r, opts)));
    const sec = h('section.find-group', h('div.eyebrow', g.label, h('span.find-n', String(g.total))), list);
    if (more) sec.append(h('button.find-more', { onclick: (e) => { list.innerHTML = ''; g.items.forEach((r) => list.append(row(r, opts))); e.currentTarget.remove(); } }, 'Show all ' + g.items.length));
    box.append(sec);
  }
  return box;
}

/* An answer, with its sources numbered: [2] in the text is source 2. */
export function answer(q, opts = {}) {
  const { h, api } = X;
  const card = h('div.find-answer', h('div.eyebrow', 'Answer'), h('div.fa-q', q), h('div.fa-body', h('span.spin'), ' Reading your meetings…'));
  (async () => {
    /* A few words, not a question: ask what the meetings say about them. */
    const r = opts.given ? { ok: !!opts.given.text, answer: opts.given.text, sources: opts.given.sources || [], message: 'Showing where it comes up.' }
      : await api.find.answer({ q, question: isQuestion(q) ? q : 'What do my meetings say about “' + q + '”?' });
    const body = card.querySelector('.fa-body');
    body.innerHTML = '';
    const sources = (r && r.sources) || [];
    const byN = new Map(sources.map((s) => [s.n, s]));
    const cited = new Set();
    if (r && r.ok) {
      /* [3] and [3, 5] become small numbered links to the source. */
      const text = String(r.answer || '');
      const re = /\[(\d{1,2}(?:\s*[,–-]\s*\d{1,2})*)\]/g;
      let at = 0, m;
      while ((m = re.exec(text))) {
        body.append(text.slice(at, m.index));
        for (const n of m[1].split(/[^\d]+/).map(Number).filter((n) => byN.has(n))) {
          cited.add(n);
          const s = byN.get(n);
          body.append(h('button.fa-cite', { title: where(s) || s.title || '', onclick: () => open(s) }, String(n)));
        }
        at = m.index + m[0].length;
      }
      body.append(text.slice(at));
    } else {
      body.append(h('span.hint', (r && r.message) || 'Couldn’t answer that.'), sources.length ? ' Here is where it comes up:' : '');
    }
    if (!sources.length) return;
    /* The trace: what the answer rests on, cited first. */
    const used = cited.size ? sources.filter((s) => cited.has(s.n)) : sources.slice(0, 5);
    const rest = sources.filter((s) => !used.includes(s));
    const nodes = [...new Set(used.flatMap((s) => s.nodes || []))];
    const list = h('div.find-list');
    for (const s of used) list.append(h('div.fa-src', h('span.fa-n', String(s.n)), row(s, { ...opts, map: false })));
    card.append(h('div.fa-trace',
      h('div.fa-trace-head', h('div.eyebrow', cited.size ? 'Where this comes from' : 'Found in'),
        nodes.length && opts.onTrace !== false ? h('button.btn.sm', { onclick: () => (opts.onTrace || ((x) => X.go('map', { trace: x.nodes, q, answer: x.answer })))({ nodes, answer: { text: r && r.ok ? r.answer : '', sources } }) }, opts.mapLabel || 'Show the trace on the map') : null),
      list,
      rest.length ? h('button.find-more', { onclick: (e) => { for (const s of rest) list.append(h('div.fa-src', h('span.fa-n', String(s.n)), row(s, { ...opts, map: false }))); e.currentTarget.remove(); } }, 'Also searched: ' + rest.length + ' more') : null));
    if (opts.onAnswer) opts.onAnswer({ nodes, sources, cited: [...cited], text: r && r.ok ? r.answer : '' });
  })();
  return card;
}

/* The bar itself: results as you type, Enter asks. */
export function bar({ placeholder, onResults, onClear, onAsk, value }) {
  const { h, api, debounce } = X;
  let seq = 0;
  const input = h('input.search.find-input', { type: 'search', placeholder: placeholder || 'Find anything, or ask a question', value: value || '', spellcheck: false });
  const run = async () => {
    const q = input.value;
    const my = ++seq;
    if (!q.trim()) { onClear && onClear(); return; }
    const res = await api.find.search({ q });
    if (my !== seq) return;
    onResults && onResults(res, q);
  };
  input.addEventListener('input', debounce(run, 140));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && input.value) { e.preventDefault(); input.value = ''; seq++; onClear && onClear(); }
    if (e.key === 'Enter' && input.value.trim()) { e.preventDefault(); onAsk && onAsk(input.value.trim()); }
  });
  input.run = run;
  return input;
}

/* A question, as opposed to a few words to look up. */
export const isQuestion = (q) => /\?\s*$/.test(q) || /^\s*(what|who|whom|when|where|why|how|did|does|do|is|are|was|were|has|have|can|could|should|will|tell|show|summari[sz]e|explain|list|give)\b/i.test(q);

/* Mark the words that were found inside a page, and bring the first into view. */
export function mark(root, terms, { scroll = true } = {}) {
  const list = (terms || []).filter((t) => t && t.length > 1).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!list.length || !root) return null;
  const re = new RegExp('(?<![\\p{L}\\p{N}])(' + list.join('|') + ')[\\p{L}\\p{N}\\p{M}]*', 'giu');
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement && n.parentElement.closest('mark, script, style, textarea, input, button') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  const texts = [];
  const has = new RegExp(re.source, 'iu');
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (has.test(n.nodeValue)) texts.push(n);
  let first = null;
  for (const t of texts) {
    re.lastIndex = 0;
    const s = t.nodeValue, frag = document.createDocumentFragment();
    let at = 0, m;
    while ((m = re.exec(s))) {
      frag.append(s.slice(at, m.index));
      const mk = document.createElement('mark');
      mk.className = 'find-hit'; mk.textContent = m[0];
      frag.append(mk);
      first = first || mk;
      at = m.index + m[0].length;
    }
    frag.append(s.slice(at));
    t.replaceWith(frag);
  }
  if (first && scroll) first.scrollIntoView({ block: 'center' });
  return first;
}
