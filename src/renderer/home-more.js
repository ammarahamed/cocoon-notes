/* More of the main window: the numbers on Meetings, People, a meeting's
 * Insights, the Map, and the Settings sections for saving elsewhere,
 * insights, wellbeing and AI agents. home.js hands over its helpers with
 * init(); everything here builds text with h(), never HTML from a meeting.
 */
import * as Find from './home-find.js';
let X = null;
export function init(ctx) { X = ctx; }
const S = () => X.S();
/* append() prints null as text; this leaves the gaps out. */
const add = (el, ...xs) => el.append(...xs.flat(Infinity).filter((x) => x != null && x !== false && x !== ''));

const hrs = (min) => (min < 60 ? Math.round(min) + ' min' : (Math.round(min / 6) / 10) + ' h');
const talkTime = (sec) => (sec < 60 ? Math.max(1, Math.round(sec)) + ' s' : hrs(sec / 60));
const mmss = (s) => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(Math.round(s % 60)).padStart(2, '0');
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
function ago(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (!(s >= 0)) return '';
  if (s < 90) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
/* A steady colour per name, from the accent family plus a few others. */
const HUES = ['#1dda63', '#7c5cff', '#ff8a3d', '#1fa3ff', '#ff4f7b', '#00b8a9', '#e0b400', '#9b6bff'];
const hueOf = (name) => { let x = 0; for (const c of String(name)) x = (x * 31 + c.codePointAt(0)) >>> 0; return HUES[x % HUES.length]; };
const initials = (name) => String(name).trim().split(/\s+/).slice(0, 2).map((w) => [...w][0] || '').join('').toUpperCase() || '?';
function avatar(name, size = 36) {
  return X.h('div.avatar', { style: `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.4)}px;--hue:${hueOf(name)}` }, initials(name).slice(0, size < 40 ? 1 : 2));
}

/* ── Meetings: the numbers across all of them ── */
export function statsStrip() {
  const { h, api } = X;
  const box = h('div.stats');
  async function fill() {
    const d = await api.stats.dashboard();
    box.innerHTML = '';
    box.classList.toggle('hidden', !d.total);
    if (!d.total) return;
    const tile = (num, lab, sub) => h('div.stat', h('div.stat-n', String(num)), h('div.stat-l', lab), sub ? h('div.stat-s', sub) : null);
    const max = Math.max(1, ...d.days.map((x) => x.count));
    box.append(
      tile(d.week, d.week === 1 ? 'meeting this week' : 'meetings this week', d.weekMinutes ? hrs(d.weekMinutes) + ' of talking' : 'A quiet week so far'),
      tile(d.total, d.total === 1 ? 'meeting in all' : 'meetings in all', hrs(d.totalMinutes) + ' listened to'),
      tile(d.streak, 'day streak', d.streak ? 'Working days in a row' : 'Starts with your next meeting'),
      tile(d.peopleMet, d.peopleMet === 1 ? 'person met' : 'people met', d.top[0] ? 'Most often: ' + d.top[0].name : ''),
    );
    if (S().wellbeing && S().wellbeing.water) {
      const n = h('div.stat-n', String(d.glasses || 0));
      box.append(h('div.stat.water', n, h('div.stat-l', (d.glasses === 1 ? 'glass' : 'glasses') + ' of water today'),
        h('button.btn.sm', { onclick: async () => { await api.wellbeing.glass(1); fill(); } }, '+ 1 glass')));
    }
    box.style.gridTemplateColumns = 'repeat(' + box.children.length + ', minmax(0, 1fr))';
    box.append(h('div.stat.bars-tile',
      h('div.bars', d.days.map((x) => h('div.bar', { title: x.day + ': ' + plural(x.count, 'meeting') + (x.minutes ? ', ' + hrs(x.minutes) : '') },
        h('i' + (x.count ? '' : '.none'), { style: 'height:' + (x.count ? Math.max(14, Math.round((x.count / max) * 100)) : 4) + '%' }), h('span', x.label)))),
      h('div.stat-s', 'Last 14 days' + (d.busiest ? ' · busiest on ' + d.busiest : '') + (d.longest && d.longest.minutes ? ' · longest: ' + (d.longest.title || 'a meeting') + ', ' + hrs(d.longest.minutes) : ''))));
  }
  fill();
  const off = api.stats.onChange(() => { if (box.isConnected) fill(); else off(); });
  return box;
}

/* ── People ── */
const LINK_FIELDS = [
  ['linkedin', 'LinkedIn', 'https://linkedin.com/in/…'], ['x', 'X', 'https://x.com/…'], ['instagram', 'Instagram', 'https://instagram.com/…'],
  ['facebook', 'Facebook', 'https://facebook.com/…'], ['github', 'GitHub', 'https://github.com/…'], ['website', 'Website', 'https://…'],
];

/* Who someone is to the user. Blank means "worked out from the company". */
const REL = { colleague: 'Colleague', company: 'Company', friend: 'Friend', family: 'Family' };
const coKey = (c) => String(c || '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N} ]+/gu, ' ')
  .replace(/\b(pvt|private|ltd|limited|inc|incorporated|llc|plc|corp|corporation|co|company|gmbh|pte|pty|sdn bhd|bhd|sa|ag|the)\b/g, ' ').replace(/\s+/g, ' ').trim();
const sameCo = (a, b) => !!coKey(a) && coKey(a) === coKey(b);
function relationOf(p, mine) { return p.kind || (p.company && mine && sameCo(p.company, mine) ? 'colleague' : p.company ? 'company' : ''); }
function kindTag(p, mine) {
  const { h } = X;
  const k = relationOf(p, mine);
  return k ? h('span.tag.kind-' + k + (p.kind ? '' : '.auto'), { title: p.kind ? '' : 'From their company. Set it on their page.' }, REL[k]) : null;
}

/* The date a meeting folder was made, from its name ("2026-12-15 1747 …"). */
const dateOfId = (id) => (/^\d{4}-\d{2}-\d{2}/.test(id) ? id.slice(0, 10) : '');
const shortDay = (ymd) => { if (!ymd) return ''; const d = new Date(ymd + 'T12:00:00'); const now = new Date();
  return isNaN(d) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) }); };
const lastMet = (p) => p.meetings.map(dateOfId).filter(Boolean).sort().pop() || '';
const WAVE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 12h.5M7 8.5v7M11 5v14M15 8.5v7M19 11v2"/></svg>';

export async function peopleView(arg) {
  const { h, api, go, content, save, toast } = X;
  const page = h('div.page.people-page');
  const wide = () => window.matchMedia('(min-width: 1080px)').matches;
  let mine = String(S().myCompany || '').trim();
  let tab = (arg && arg.tab) || 'everyone', sort = 'meetings', picked = null;
  const q = h('input.people-search', { type: 'search', placeholder: 'Search people or companies', value: (arg && arg.q) || '', 'data-k': '', oninput: () => fill() });
  const myCoBtn = h('button.btn.outline', { onclick: () => askCompany(), title: 'Where you work: people there show as colleagues' }, 'My company');
  page.append(h('div.page-head', h('h1.grow', { title: 'Everyone from your meetings, with what Cocoon Notes has learnt about them. Kept on this computer.' }, 'People'),
    h('div.head-acts', myCoBtn, h('button.btn.green', { onclick: () => go('person', { add: true }) }, '+ Add person'))));
  page.append(h('div.find-wrap', q, h('kbd.k-hint', S().platform === 'darwin' ? '⌘ K' : 'Ctrl K')));
  const tabs = h('div.ptabs');
  const body = h('div.pbody');
  page.append(tabs, body);
  content.append(page);
  let all = await api.people.list();
  let meetingsAll = await api.meetings.list('').catch(() => []);

  function askCompany() {
    const input = h('input', { value: mine, placeholder: 'Your company', 'aria-label': 'Your company' });
    const back = h('div.modal-back', { onclick: (e) => { if (e.target === back) back.remove(); } });
    const done = async () => { mine = input.value.trim(); await save({ myCompany: mine }); back.remove(); toast(mine ? 'People at ' + mine + ' show as colleagues' : 'Company cleared'); fill(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') back.remove(); });
    back.append(h('div.modal', h('h2', 'My company'), h('p.hint', 'People who work there show as colleagues, and the rest are grouped by their company.'),
      input, h('div.row', { style: 'justify-content:flex-end;margin-top:6px' }, h('button.btn', { onclick: () => back.remove() }, 'Cancel'), h('button.btn.green', { onclick: done }, 'Save'))));
    document.body.append(back);
    input.focus();
  }
  /* Voices and names that still want a look, from every meeting. */
  function reviewItems() {
    const out = [];
    for (const m of meetingsAll) {
      if (m.imported && m.imported.status === 'who') out.push({ m, what: 'Say who each voice is to get the notes', act: 'Name voices', go: () => go('import', m.id) });
      else {
        if (m.unsure) out.push({ m, what: plural(m.unsure, 'name') + ' that could be more than one person in People', act: 'Choose who', go: () => go('meeting', m.id) });
        if (m.unnamed) out.push({ m, what: plural(m.unnamed, 'voice') + ' without a name', act: 'Open', go: () => go('meeting', m.id) });
      }
    }
    return out;
  }
  function companies(found) {
    const map = new Map();
    for (const p of found) {
      if (!p.company) continue;
      const k = coKey(p.company);
      if (!map.has(k)) map.set(k, { name: p.company, people: [], meetings: new Set(), last: '' });
      const c = map.get(k);
      c.people.push(p);
      p.meetings.forEach((x) => c.meetings.add(x));
      const l = lastMet(p); if (l > c.last) c.last = l;
    }
    return [...map.values()].sort((a, b) => b.meetings.size - a.meetings.size || a.name.localeCompare(b.name));
  }
  function detail(p) {
    if (!p) return h('div.pcard.empty', h('p.hint', 'Pick someone to see your notes on them and the meetings you shared.'));
    const card = h('div.pcard');
    const sub = [p.role, p.company].filter(Boolean).join(' · ');
    card.append(h('div.pc-head', avatar(p.name, 52), h('div.grow', h('div.pc-name', p.name), sub ? h('div.pc-sub', sub) : h('div.pc-sub', kindLabel(p) || 'No details yet')),
      h('button.btn.sm', { onclick: () => go('person', p.id) }, 'Edit')));
    const notes = (p.notes || '').trim() || (p.persona || '').trim();
    card.append(h('div.pc-sec', h('b', 'Notes'), h('p', notes ? notes.slice(0, 420) + (notes.length > 420 ? '…' : '') : 'Nothing yet. Add what matters about them with Edit.')));
    const sec = h('div.pc-sec', h('b', 'Shared meetings · ' + p.meetings.length));
    const ml = h('div.pc-meets', h('p.hint', 'Loading…'));
    sec.append(ml);
    card.append(sec);
    api.people.get(p.id).then((full) => {
      ml.innerHTML = '';
      const list = (full && full.meetingList) || [];
      if (!list.length) { ml.append(h('p.hint', 'No meetings yet.')); return; }
      for (const m of list.slice(0, 3)) {
        ml.append(h('button.pc-meet', { onclick: () => go('meeting', m.id) }, h('span.ic', { html: WAVE }),
          h('span.pc-mt', h('b', m.title || 'Meeting'), h('span', shortDay(String(m.started || '').slice(0, 10))))));
      }
      if (list.length > 3 || p.meetings.length > 3) ml.append(h('button.pc-all', { onclick: () => go('person', p.id) }, 'View all ' + plural(list.length, 'meeting') + ' →'));
    });
    return card;
  }
  const kindLabel = (p) => { const k = relationOf(p, mine); return k ? REL[k] : ''; };
  function fill() {
    const k = q.value.trim().toLowerCase();
    const found = all.filter((p) => !k || [p.name, p.role, p.company, ...p.tags, ...p.aka, ...p.emails].join(' ').toLowerCase().includes(k));
    const cos = companies(found);
    const review = reviewItems().filter((r) => !k || (r.m.title || '').toLowerCase().includes(k));
    tabs.innerHTML = '';
    const t = (key, label, n) => h('button' + (tab === key ? '.on' : ''), { onclick: () => { tab = key; fill(); } }, label, h('span.n', String(n)));
    const sortSel = h('select.psort', { 'aria-label': 'Order', onchange: (e) => { sort = e.target.value; fill(); } },
      h('option', { value: 'meetings' }, 'Most meetings'), h('option', { value: 'recent' }, 'Last met'), h('option', { value: 'name' }, 'Name'));
    sortSel.value = sort;
    tabs.append(t('everyone', 'Everyone', found.length), t('companies', 'Companies', cos.length), t('review', 'Review speakers', review.length), h('div.grow'), ...(tab === 'review' ? [] : [sortSel]));
    body.innerHTML = '';
    if (tab === 'companies') return fillCompanies(cos, k);
    if (tab === 'review') return fillReview(review);
    if (!found.length) {
      body.append(h('div.empty-list', k ? 'Nobody matches.' : h('div', h('b', 'No one here yet.'), h('p', 'After your next meeting, the people in it appear here, with what they talked about and how they like to work. You can add someone yourself too.'))));
      return;
    }
    const by = { meetings: (a, b) => b.meetings.length - a.meetings.length || lastMet(b).localeCompare(lastMet(a)) || a.name.localeCompare(b.name),
      recent: (a, b) => lastMet(b).localeCompare(lastMet(a)) || a.name.localeCompare(b.name), name: (a, b) => a.name.localeCompare(b.name) };
    const items = found.slice().sort(by[sort]);
    if (!picked || !items.some((p) => p.id === picked)) picked = items[0].id;
    const table = h('div.ptable', h('div.pt-head', h('span', 'Name'), h('span', 'Meetings'), h('span', 'Last met')));
    const side = h('div.pside');
    for (const p of items) {
      const row = h('div.pt-row' + (p.id === picked && wide() ? '.on' : ''), { tabindex: 0,
        onclick: () => { if (!wide()) { go('person', p.id); return; } picked = p.id; table.querySelectorAll('.pt-row.on').forEach((x) => x.classList.remove('on')); row.classList.add('on'); side.innerHTML = ''; side.append(detail(p)); },
        ondblclick: () => go('person', p.id),
        onkeydown: (e) => { if (e.key === 'Enter') row.click(); } },
        h('span.pt-name', avatar(p.name, 34), h('b', p.name), p.display !== p.name ? h('span.tag', { title: 'Someone else in People has this name too' }, 'same name') : null),
        h('span.pt-n', String(p.meetings.length)), h('span.pt-d', shortDay(lastMet(p)) || '—'));
      table.append(row);
    }
    side.append(detail(items.find((p) => p.id === picked)));
    body.append(h('div.pgrid', table, side));
  }
  function fillCompanies(cos, k) {
    if (!cos.length) { body.append(h('div.empty-list', k ? 'No company matches.' : h('div', h('b', 'No companies yet.'), h('p', 'Add someone’s company on their page, or it is picked up from your meetings.')))); return; }
    const sorted = cos.slice().sort(sort === 'name' ? (a, b) => a.name.localeCompare(b.name) : sort === 'recent' ? (a, b) => b.last.localeCompare(a.last) : () => 0);
    const table = h('div.ptable.full', h('div.pt-head.co', h('span', 'Company'), h('span', 'People'), h('span', 'Meetings'), h('span', 'Last met')));
    for (const c of sorted) {
      table.append(h('div.pt-row.co', { tabindex: 0, title: 'Show the people at ' + c.name, onclick: () => { q.value = c.name; tab = 'everyone'; fill(); } },
        h('span.pt-name', avatar(c.name, 34), h('b', c.name), mine && sameCo(c.name, mine) ? h('span.tag.kind-colleague', 'Your company') : null),
        h('span.pt-n', String(c.people.length)), h('span.pt-n', String(c.meetings.size)), h('span.pt-d', shortDay(c.last) || '—')));
    }
    body.append(table);
  }
  function fillReview(items) {
    if (!items.length) { body.append(h('div.empty-list', h('div', h('b', 'Nothing to review.'), h('p', 'Voices without a name, and names that could be more than one person, show up here.')))); return; }
    const list = h('div.ptable.full');
    for (const r of items) {
      list.append(h('div.pt-row.rv', { tabindex: 0, onclick: r.go, onkeydown: (e) => { if (e.key === 'Enter') r.go(); } },
        h('span.pt-name', h('span.rv-ic', { html: WAVE }), h('span.rv-t', h('b', r.m.title || 'Meeting'), h('span', r.what))),
        h('span.pt-d', shortDay(String(r.m.started || '').slice(0, 10))), h('span.rv-act', r.act + ' →')));
    }
    body.append(list);
  }
  fill();
  let resizeT = null;
  const onResize = () => { if (!page.isConnected) { window.removeEventListener('resize', onResize); return; } clearTimeout(resizeT); resizeT = setTimeout(fill, 150); };
  window.addEventListener('resize', onResize);
  const off = api.people.onChange(async () => { if (!page.isConnected) { off(); return; } all = await api.people.list(); fill(); });
}

export async function personView(arg) {
  const { h, api, go, toast, content, fmtDate, fmtDur } = X;
  const adding = !!(arg && arg.add);
  let p = adding
    ? { name: (arg && arg.name) || '', aka: [], role: '', company: '', emails: [], phones: [], links: {}, tags: [], notes: '', persona: '', facts: [], meetings: [], meetingList: [] }
    : await api.people.get(arg);
  if (!p) { go('people'); return; }
  const page = h('div.page');
  const field = (label, el, wide) => h('label.field' + (wide ? '.wide' : ''), h('span', label), el);
  const inp = (val, ph, type = 'text') => h('input', { type, value: val || '', placeholder: ph });
  const name = h('input.detail-title.grow', { value: p.name, placeholder: 'Their name' });
  const role = inp(p.role, 'Head of Sales'), company = inp(p.company, 'Company');
  company.setAttribute('list', 'co-names');
  const mine = String(X.S().myCompany || '').trim();
  /* Who they are to you: chosen here, or worked out from their company. */
  let kind = p.kind || '';
  const kinds = h('div.kind-pick');
  const drawKinds = () => {
    kinds.innerHTML = '';
    const auto = !kind ? relationOf({ ...p, company: company.value }, mine) : '';
    for (const [k, label] of Object.entries(REL)) {
      kinds.append(h('button.kind-chip.k-' + k + (kind === k ? '.on' : auto === k ? '.auto' : ''), {
        title: auto === k ? 'From their company. Click to keep it.' : '',
        onclick: async () => { kind = kind === k ? '' : k; drawKinds(); if (!adding) await saveNow(true); } }, label));
    }
  };
  drawKinds();
  company.addEventListener('input', drawKinds);
  const coHint = h('div.co-hint');
  const drawCoHint = () => {
    coHint.innerHTML = '';
    if (!p.company || p.companyFrom !== 'ai' || company.value.trim() !== p.company) return;
    const from = (p.meetingList || []).find((m) => m.id === p.companyMeeting);
    add(coHint, h('span', 'AI picked this up' + (from ? ' in “' + (from.title || 'a meeting') + '”' : ' in a meeting') + (p.companyWhy ? ': ' + p.companyWhy : '') + '. '),
      h('button.linkish', { onclick: async () => { p.companyFrom = 'user'; await saveNow(true); drawCoHint(); } }, 'Keep it'), ' · ',
      h('button.linkish', { onclick: async () => { p.companyNo = [...(p.companyNo || []), p.company]; company.value = ''; await saveNow(true); drawCoHint(); drawKinds(); } }, 'Not right'));
  };
  drawCoHint();
  const coList = h('datalist#co-names');
  api.people.list().then((all) => { const seen = new Map(); for (const x of all) if (x.company && !seen.has(coKey(x.company))) seen.set(coKey(x.company), x.company); if (mine) seen.set(coKey(mine), mine); for (const c of seen.values()) coList.append(h('option', { value: c })); });
  const aka = inp(p.aka.join(', '), 'Nicknames and other spellings, with commas');
  const emails = h('textarea', { rows: 2, placeholder: 'name@company.com, one a line', value: p.emails.join('\n') });
  const phones = h('textarea', { rows: 2, placeholder: '+94 77 123 4567, one a line', value: p.phones.join('\n') });
  const links = {};
  for (const [k, , ph] of LINK_FIELDS) links[k] = inp(p.links[k], ph, 'url');
  const tags = inp(p.tags.join(', '), 'client, board, Kandy office');
  const notes = h('textarea', { rows: 4, value: p.notes, placeholder: 'How to spell their name, what they look after, what to remember before you next meet them.' });
  const persona = h('textarea', { rows: 5, value: p.persona, placeholder: 'Written after your meetings with them: how they take part, what they care about, how they like to work. You can change it.' });
  const facts = h('div.chips');
  const split = (v, re) => v.split(re).map((x) => x.trim()).filter(Boolean);
  async function saveNow(quiet) {
    if (!name.value.trim()) { if (!quiet) toast('Give them a name first', true); return false; }
    const typed = company.value.trim();
    const out = {
      ...p, name: name.value.trim(), role: role.value, company: typed, aka: split(aka.value, ','), kind,
      companyFrom: typed && typed !== (p.company || '') ? 'user' : p.companyFrom,
      emails: split(emails.value, /[\n,;]/), phones: split(phones.value, /[\n,;]/),
      links: Object.fromEntries(Object.entries(links).map(([k, el]) => [k, el.value.trim()])),
      tags: split(tags.value, ','), notes: notes.value, persona: persona.value,
    };
    delete out.meetingList;
    const r = await api.people.save(out);
    if (!r.ok) { toast(r.message || 'Couldn’t save', true); return false; }
    p = { ...r.person, meetingList: p.meetingList };
    drawCoHint();
    if (adding) { go('person', p.id); return true; }
    if (!quiet) toast('Saved');
    return true;
  }
  function drawFacts() {
    facts.innerHTML = '';
    if (!p.facts.length) { facts.append(h('span.hint', 'Facts they mention in meetings collect here: where they’re based, what they run, dates that matter to the work.')); return; }
    p.facts.forEach((f, i) => facts.append(h('span.chip', f, h('button', { title: 'Remove', onclick: async () => { p.facts = p.facts.filter((_, j) => j !== i); drawFacts(); await saveNow(true); } }, '×'))));
  }
  drawFacts();
  if (!adding) for (const el of [name, role, company, aka, emails, phones, tags, notes, persona, ...Object.values(links)]) el.addEventListener('change', () => saveNow(true));

  const quick = h('div.quick');
  const drawQuick = () => {
    quick.innerHTML = '';
    const copy = (v) => h('button.chip.copy', { title: 'Copy', onclick: async () => { await navigator.clipboard.writeText(v); toast('Copied ' + v); } }, v);
    for (const e of p.emails) quick.append(copy(e));
    for (const ph of p.phones) quick.append(copy(ph));
    for (const [k, label] of LINK_FIELDS) if (/^https:\/\//.test(p.links[k] || '')) quick.append(h('a.chip', { href: p.links[k], target: '_blank' }, label + ' ↗'));
  };
  drawQuick();

  add(page,
    h('div.detail-head', h('button.btn.ghost.sm', { onclick: () => go('people') }, '← People'), h('div.grow'),
      adding ? null : h('button.btn.ghost.sm.danger', { onclick: async () => { if (confirm('Remove ' + p.name + ' from People? Their meetings stay as they are.')) { await api.people.remove(p.id); go('people'); } } }, 'Remove')),
    h('div.row', { style: 'gap:14px;align-items:center' }, avatar(name.value || '?', 52), name),
    adding ? null : h('div.row', { style: 'gap:6px;margin:8px 0 2px;flex-wrap:wrap' },
      h('span.hint', [p.role, p.company].filter(Boolean).map((x) => x + ' · ').join('') + plural(p.meetings.length, 'meeting') + (p.meetingList[0] ? ' · last met ' + fmtDate(p.meetingList[0].started).split(' · ')[0] : '')), p.tags.map((t) => h('span.tag', t))),
    h('div.row', { style: 'gap:10px;align-items:center;margin:10px 0 4px;flex-wrap:wrap' }, h('span.eyebrow', 'Who they are to you'), kinds),
    quick,
    h('h2.section', 'How they work'),
    h('div.card', persona,
      h('p.hint', { style: 'margin-top:8px' }, p.personaAt ? 'Updated from your meeting on ' + new Date(p.personaAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + '. ' : '',
        'Built from what they say and do in meetings, about work only. Switch it off in Settings › Meeting insights.'),
      h('div.eyebrow', { style: 'margin-top:12px' }, 'Facts'), facts),
    h('h2.section', 'Details'),
    coList,
    h('div.card', h('div.fields', field('Role', role), h('label.field', h('span', 'Company'), company, coHint), field('Also called', aka, true), field('Emails', emails), field('Phone numbers', phones),
      ...LINK_FIELDS.map(([k, label]) => field(label, links[k])), field('Tags', tags, true), field('Your notes about them', notes, true)),
      h('div.row', { style: 'margin-top:12px' }, h('button.btn.primary.sm', { onclick: async () => { if (await saveNow(false)) drawQuick(); } }, adding ? 'Add person' : 'Save'),
        h('span.hint', 'Kept on this computer only. Emails, phone numbers and profiles are never sent to an AI model; AI agents see them only if you allow it in Settings › AI agents.'))));
  if (!adding) {
    const ml = h('div.list');
    if (!p.meetingList.length) ml.append(h('p.hint', 'No meetings yet.'));
    for (const m of p.meetingList.slice(0, 50)) {
      /* "Not them": for when a shared name was put on the wrong person. */
      const notThem = h('button.btn.ghost.sm', { title: 'This meeting was someone else with the same name', onclick: async (e) => {
        e.stopPropagation();
        if (!confirm('Take “' + (m.title || 'this meeting') + '” off ' + p.name + '’s page? The meeting will ask who it was instead.')) return;
        await api.people.unassign({ meetingId: m.id, personId: p.id });
        go('person', p.id);
      } }, 'Not ' + p.name.split(' ')[0]);
      ml.append(h('div.mtg', { onclick: () => go('meeting', m.id) }, h('div.row', { style: 'gap:8px' }, h('div.t.grow', m.title || 'Meeting'), notThem), h('div.d', fmtDate(m.started), m.duration ? ' · ' + fmtDur(m.duration) : ''), h('div.p', m.preview || '')));
    }
    page.append(h('h2.section', 'Meetings'), ml);
    /* Two entries that are really one person. */
    const others = (await api.people.list()).filter((x) => x.id !== p.id);
    if (others.length) {
      const key = (n) => n.toLowerCase().split(' ')[0];
      others.sort((a, b) => (key(b.name) === key(p.name)) - (key(a.name) === key(p.name)) || a.name.localeCompare(b.name));
      const pick = h('select', h('option', { value: '' }, 'Choose someone…'), others.map((x) => h('option', { value: x.id }, x.display + (x.role || x.company ? ' · ' + [x.role, x.company].filter(Boolean).join(', ') : '') + ' · ' + plural(x.meetings.length, 'meeting'))));
      page.append(h('h2.section', 'Same person twice?'), h('div.card',
        h('p.hint', 'If someone here is ' + p.name + ' under another entry, fold them in. Their meetings, contact details and notes move here; nothing is lost.'),
        h('div.row', { style: 'gap:8px;margin-top:8px' }, pick, h('button.btn.sm', { onclick: async () => {
          if (!pick.value) return;
          const o = others.find((x) => x.id === pick.value);
          if (!confirm('Fold ' + o.display + ' into ' + p.name + '? This can’t be undone.')) return;
          const r = await api.people.merge({ keepId: p.id, dropId: o.id });
          if (r.ok) { toast('Merged'); go('person', p.id); } else toast(r.message || 'Couldn’t merge', true);
        } }, 'Merge'))));
    }
  }
  content.append(page);
  if (adding) name.focus();
}

/* ── One meeting: who spoke, topics, decisions ── */
const balanceWords = (b) => b == null ? '' : b >= 80 ? 'Everyone had a say' : b >= 55 ? 'Fairly even' : b >= 30 ? 'A few voices led' : 'One voice led';
export function insightsPane(id, hasNotes) {
  const { h, api, go, toast } = X;
  const box = h('div.ins');
  async function load(force) {
    box.innerHTML = '';
    box.append(h('p.hint', h('span.spin'), force ? ' Reading the meeting again…' : ' Loading…'));
    let ins;
    try { ins = force ? await api.insights.run(id) : await api.insights.get(id); } catch (e) { ins = { talk: { people: [] }, error: e.message }; }
    render(ins);
  }
  function render(ins) {
    box.innerHTML = '';
    const t = ins.talk;
    box.append(h('div.toolbar',
      h('button.btn.sm', { onclick: () => load(true) }, ins.ai ? 'Read it again' : 'Find topics and people'),
      h('button.btn.sm', { onclick: () => go('map', { focus: id }) }, 'Mind map'),
      h('div.grow'), h('span.hint', 'Talk time is counted on this computer.')));
    /* A shared name it couldn't settle: ask, never guess. */
    for (const u of ins.unsure || []) {
      const pickOne = async (personId) => {
        const r = await api.people.assign({ meetingId: id, label: u.label, personId });
        if (r.ok) { toast('Saved: ' + u.label + ' is ' + r.person.display); load(false); } else toast(r.message || 'Couldn’t save', true);
      };
      box.append(h('div.card.whois', h('b', 'Who was “' + u.label + '” in this meeting?'),
        h('p.hint', u.options.length ? 'More than one person in People has this name.' : 'Tell Cocoon Notes who this was.'),
        h('div.row', { style: 'gap:8px;flex-wrap:wrap;margin-top:8px' },
          u.options.map((o) => h('button.btn.sm', { onclick: () => pickOne(o.id) }, o.display + (o.role || o.company ? ' · ' + [o.role, o.company].filter(Boolean).join(', ') : ''))),
          h('button.btn.sm.ghost', { onclick: () => pickOne('new') }, 'Someone new'))));
    }
    if (!t.people.length) { box.append(h('p.hint', 'Nothing was transcribed in this meeting.')); return; }
    const top = (k) => t.people.slice().sort((a, b) => b[k] - a[k])[0];
    const most = t.people[0], eng = top('engagement'), asker = top('questions');
    box.append(h('div.stats.small',
      h('div.stat', h('div.stat-n', String(t.minutes || 0)), h('div.stat-l', 'minutes')),
      h('div.stat', h('div.stat-n', String(t.people.length)), h('div.stat-l', t.people.length === 1 ? 'speaker' : 'speakers')),
      h('div.stat', h('div.stat-n', String(t.turns)), h('div.stat-l', 'turns')),
      h('div.stat', h('div.stat-n', String(t.questions)), h('div.stat-l', t.questions === 1 ? 'question' : 'questions')),
      t.balance != null ? h('div.stat', h('div.stat-n', t.balance + '%'), h('div.stat-l', 'balance'), h('div.stat-s', balanceWords(t.balance))) : null));
    if (t.people.length > 1) {
      const who = (n) => h('b', n === 'Me' ? 'You' : n);
      const was = (n) => (n === 'Me' ? ' were' : ' was');
      const lead = h('p.ins-lead', who(most.name), ' spoke most (' + most.share + '%)');
      if (eng.name === most.name) lead.append(' and' + was(most.name) + ' the most engaged. ');
      else lead.append('. ', who(eng.name), was(eng.name) + ' the most engaged. ');
      if (asker.questions) lead.append('Most questions: ', who(asker.name), ' (' + asker.questions + ').');
      box.append(lead);
    }
    const rows = h('div.talk');
    for (const p of t.people) {
      rows.append(h('div.talk-row',
        h('div.talk-name', h('i', { style: 'background:' + hueOf(p.name) }), p.name === 'Me' ? 'You' : p.name),
        h('div.talk-bar', h('i', { style: 'width:' + Math.max(2, p.share) + '%;background:' + hueOf(p.name) })),
        h('div.talk-meta', p.share + '% · ' + talkTime(p.seconds) + ' · ' + plural(p.turns, 'turn') + (p.questions ? ' · ' + plural(p.questions, 'question') : '') + (p.longest > 45 ? ' · longest ' + mmss(p.longest) : '')),
        h('div.talk-eng', { title: 'Engagement: how often they joined in, asked questions and held the floor, against the busiest person in the room' }, h('span', String(p.engagement)), h('small', 'engaged'))));
    }
    box.append(h('h2.section', 'Who spoke'), rows);

    const ai = ins.ai;
    if (!ai) {
      const why = !hasNotes() ? 'Topics, decisions and each person’s part come after the notes are written.'
        : ins.error === 'off' ? 'Topics and personas are off. Turn them on in Settings › Meeting insights.'
          : ins.error ? 'Couldn’t read the topics this time: ' + ins.error
            : 'Topics, decisions and each person’s part are read from the meeting with your writing model.';
      box.append(h('div.card.soft', { style: 'margin-top:16px' }, h('p', why)));
      return;
    }
    if (ai.summary) box.append(h('p.ins-summary', ai.summary, ai.tone ? h('span.tag.violet', { style: 'margin-left:8px' }, ai.tone) : null));
    if (ai.topics.length) {
      const tl = h('div.topics');
      for (const tp of ai.topics) {
        tl.append(h('div.topic',
          h('div.topic-head', h('b', tp.title), tp.from ? h('span.hint', tp.from + (tp.to ? '–' + tp.to : '')) : null, h('div.grow'), tp.people.map((n) => h('span.tag', n))),
          tp.points.length ? h('ul', tp.points.map((x) => h('li', x))) : null));
      }
      box.append(h('h2.section', 'Topics'), tl);
    }
    if (ai.people.length) {
      const pl = h('div.ins-people');
      for (const p of ai.people) {
        pl.append(h('div.ins-person', avatar(p.name, 30), h('div.grow', h('div', h('b', p.name), p.role ? h('span.hint', ' · ' + p.role) : null),
          p.points.length ? h('ul', p.points.map((x) => h('li', x))) : null)));
      }
      box.append(h('h2.section', 'What each person brought'), pl);
    }
    if (ai.decisions.length) box.append(h('h2.section', 'Decided'), h('ul.ins-list', ai.decisions.map((x) => h('li', x))));
    if (ai.open.length) box.append(h('h2.section', 'Left open'), h('ul.ins-list', ai.open.map((x) => h('li', x))));
  }
  load(false);
  const off = api.insights.onChange((mid) => { if (!box.isConnected) { off(); return; } if (mid === id) load(false); });
  return box;
}

/* ── The map: meetings, people and topics, and how they connect ── */
const KIND = {
  meeting: { label: 'Meetings', one: 'Meeting', css: '--ink' }, person: { label: 'People', one: 'Person', css: '--green' }, topic: { label: 'Topics', one: 'Topic', css: '--violet' },
  point: { label: 'Points', one: 'Point', css: '--amber' }, decision: { label: 'Decisions', one: 'Decision', css: '--red' },
  note: { label: 'Your notes', one: 'Your note', css: '--violet-ink' },
};
const LEN = { attended: 70, covered: 64, raised: 96, point: 42, said: 44, decided: 52, user: 80 };

export async function mapView(arg) {
  const { h, api, go, content, toast } = X;
  const focus = arg && arg.focus;
  const scope = focus || 'all';
  const page = h('div.page.map-page');
  /* Find on the map: what you type lights up where it sits, Enter goes
     there, and a question is answered with its trace drawn on the map. */
  let ready = false, trace = null, termLive = '', asked = null, lastRes = null;
  const findPanel = h('div.map-find.hidden');
  const q = Find.bar({
    placeholder: 'Find or ask: a name, a company, “what happened with…”',
    value: (arg && arg.q) || '',
    onResults: (res, text) => showFind(res, text),
    onClear: () => clearFind(),
    onAsk: (text) => goFind(text),
  });
  q.addEventListener('input', () => { liveTerm(q.value); if (ready) draw(); });
  function liveTerm(text) {
    const t = String(text || '').trim().toLowerCase();
    termLive = !t || Find.isQuestion(t) || t.split(/\s+/).length > 3 ? '' : t;
    if (ready && termLive && !N.some((n) => String(n.label || '').toLowerCase().includes(termLive))) termLive = '';
  }
  const idsToNodes = (ids) => (ready ? [...new Set(ids || [])].map((id) => byId.get(id)).filter((n) => n && visible(n)) : []);
  /* A result's own place: the person, the meeting, or the line's path. */
  const own = (r) => (r.kind === 'person' || r.kind === 'meeting' ? (r.nodes || []).slice(0, 1) : r.nodes || []);
  const topNodes = (res) => idsToNodes(res && res.ok ? res.groups.flatMap((g) => g.items.slice(0, 2).flatMap(own)) : []);
  const answerOpts = () => ({ onPick: pickResult, onTrace: (x) => setTrace(idsToNodes(x.nodes), true), mapLabel: 'Light up the trace', onAnswer: (x) => { const ns = idsToNodes(x.nodes); if (ns.length) setTrace(ns, true); } });
  function showFind(res, text, keep) {
    lastRes = res;
    findPanel.innerHTML = '';
    findPanel.classList.remove('hidden');
    findPanel.append(h('button.mi-close', { title: 'Close', onclick: () => { q.value = ''; clearFind(); } }, '×'), h('div.eyebrow', 'Find'));
    if (asked && asked.q === text.trim()) findPanel.append(asked.el);
    else if (Find.isQuestion(text)) findPanel.append(h('button.find-ask', { onclick: () => ask(text.trim()) }, h('b', 'Ask: '), text.trim(), h('span.hint', ' · Enter')));
    findPanel.append(Find.results(res, { q: text, compact: true, onPick: pickResult, onTrace: Find.open, btn: 'Open' }));
    if (!keep && !(asked && asked.q === text.trim())) setTrace(topNodes(res), false);
  }
  function clearFind() {
    asked = null; trace = null; lastRes = null; termLive = '';
    findPanel.innerHTML = ''; findPanel.classList.add('hidden');
    if (ready) draw();
  }
  function ask(text) {
    asked = { q: text, el: Find.answer(text, answerOpts()) };
    findPanel.querySelectorAll('.find-answer, .find-ask').forEach((x) => x.remove());
    findPanel.querySelector('.eyebrow').after(asked.el);
  }
  /* Enter: a question is asked; a name or a word takes you to it. */
  async function goFind(text) {
    if (Find.isQuestion(text)) { if (!lastRes) showFind(await api.find.search({ q: text }), text); ask(text); return; }
    const res = lastRes || await api.find.search({ q: text });
    if (!lastRes) showFind(res, text);
    const ns = topNodes(res);
    if (!ns.length) { toast('Nothing on the map matches that yet.'); return; }
    sel = ns[0]; showInfo(sel);
    setTrace(ns, true);
  }
  function pickResult(r) {
    const ns = idsToNodes(r.nodes);
    if (!ns.length) { toast('That isn’t on the map yet: open it instead.'); return; }
    sel = idsToNodes(own(r))[0] || ns[0]; showInfo(sel);
    setTrace(ns, true);
  }
  function setTrace(ns, fitIt) {
    if (!ready) return;
    trace = ns.length ? new Set(ns) : null;
    if (fitIt && ns.length) fitTo(ns);
    draw();
  }
  const g = await api.graph.get(focus ? { focus } : {});
  const title = focus ? (g.nodes.find((n) => n.kind === 'meeting') || {}).label || 'Meeting' : '';
  page.append(h('div.page-head',
    h('div.grow', focus ? h('button.btn.ghost.sm', { style: 'margin-bottom:6px', onclick: () => go('map') }, '← All meetings') : null,
      h('h1', focus ? 'Mind map' : 'Map'),
      h('p', focus ? (title + ': the topics, who raised them, what they said and what was decided.') : 'How your meetings, the people in them and what you talked about connect. Drag to move, scroll to zoom, click anything. Double-click an empty spot to add a note.')),
    q));
  const hidden = new Set();
  const legend = h('div.legend');
  function drawLegend(list) {
    legend.innerHTML = '';
    const kinds = [...new Set(list.map((n) => n.kind))];
    for (const k of Object.keys(KIND).filter((x) => kinds.includes(x))) {
      const n = list.filter((x) => x.kind === k).length;
      legend.append(h('button.leg' + (hidden.has(k) ? '' : '.on'), { onclick: (e) => { const b = e.currentTarget; b.classList.toggle('on'); hidden[b.classList.contains('on') ? 'delete' : 'add'](k); draw(); } },
        h('i', { style: 'background:var(' + KIND[k].css + ')' }), KIND[k].label + ' ' + n));
    }
  }
  drawLegend(g.nodes);
  /* Editing: your own notes, links, names, hiding and where things sit.
     Saved on this computer, laid over the map; meetings stay as they are. */
  let hiddenCount = g.hidden || 0, linking = null;
  const edit = async (o) => {
    const r = await api.graph.edit(o);
    if (!r || r.ok === false) { toast((r && r.message) || 'Couldn’t save that', true); return null; }
    return r;
  };
  const banner = h('span.map-banner.hidden');
  const hiddenBtn = h('button.btn.sm.ghost', { title: 'Bring back everything you hid', onclick: async () => { if (await edit({ op: 'unhide', all: true })) go('map', arg); } });
  const tidyBtn = h('button.btn.sm.ghost', { title: 'Let everything you moved find its own place again', onclick: async () => { if (await edit({ op: 'tidy', scope })) go('map', arg); } }, 'Tidy up');
  const tools = h('div.map-tools', banner, hiddenBtn, tidyBtn, h('button.btn.sm', { onclick: () => addForm({}) }, '+ Add a note'));
  function drawTools() {
    hiddenBtn.textContent = 'Show hidden (' + hiddenCount + ')';
    hiddenBtn.style.display = hiddenCount ? '' : 'none';
    tidyBtn.style.display = N.some((n) => n.fx != null) ? '' : 'none';
  }
  const wrap = h('div.map-wrap');
  const canvas = h('canvas');
  const info = h('div.map-info.hidden');
  wrap.append(canvas, findPanel, info);
  page.append(h('div.map-bar', legend, h('div.grow'), tools), wrap);
  content.append(page);
  if (!g.nodes.length) {
    tools.style.display = 'none';
    wrap.append(h('div.map-empty', h('b', 'Nothing to map yet.'), h('p', 'Meetings, people and topics appear here once you’ve had a meeting and its notes are written.')));
    return;
  }

  /* Simulation: a few hundred nodes, so plain pairwise repulsion is fine. */
  const N = g.nodes.map((n, i) => ({ ...n, x: n.fx ?? Math.cos(i * 2.39996) * (30 + 9 * Math.sqrt(i) * 6), y: n.fy ?? Math.sin(i * 2.39996) * (30 + 9 * Math.sqrt(i) * 6), vx: 0, vy: 0, deg: 0 }));
  const byId = new Map(N.map((n) => [n.id, n]));
  const L = g.links.map((l) => ({ s: byId.get(l.source), t: byId.get(l.target), kind: l.kind, user: !!l.user })).filter((l) => l.s && l.t);
  const nb = new Map();
  function relink() {
    nb.clear();
    for (const n of N) { nb.set(n, new Set()); n.deg = 0; }
    for (const l of L) { nb.get(l.s).add(l.t); nb.get(l.t).add(l.s); l.s.deg++; l.t.deg++; }
  }
  relink();
  drawTools();
  ready = true;
  const rad = (n) => n.kind === 'note' ? 6 : n.kind === 'meeting' ? 7 : n.kind === 'person' ? 5 + Math.min(9, Math.sqrt(n.deg) * 1.7) : n.kind === 'topic' ? 4.5 + Math.min(9, Math.sqrt(n.deg) * 1.7) : n.kind === 'decision' ? 5 : 3.5;
  let alpha = 1, view = { k: 1, x: 0, y: 0 }, hover = null, sel = null, drag = null, raf = 0;
  const visible = (n) => !hidden.has(n.kind);
  function tick() {
    const vis = N.filter(visible);
    for (let i = 0; i < vis.length; i++) {
      const a = vis[i];
      for (let j = i + 1; j < vis.length; j++) {
        const b = vis[j];
        let dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
        if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
        if (d2 > 250000) continue;
        const f = (2600 * alpha) / d2;
        const fx = dx * f / Math.sqrt(d2), fy = dy * f / Math.sqrt(d2);
        a.vx -= fx; a.vy -= fy; b.vx += fx; b.vy += fy;
      }
    }
    for (const l of L) {
      if (!visible(l.s) || !visible(l.t)) continue;
      const dx = l.t.x - l.s.x, dy = l.t.y - l.s.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = ((d - (LEN[l.kind] || 60)) / d) * 0.08 * alpha;
      l.s.vx += dx * f; l.s.vy += dy * f; l.t.vx -= dx * f; l.t.vy -= dy * f;
    }
    for (const n of vis) {
      n.vx -= n.x * 0.0028 * alpha; n.vy -= n.y * 0.0028 * alpha;
      if (n === drag) { n.vx = n.vy = 0; continue; }
      if (n.fx != null) { n.x = n.fx; n.y = n.fy; n.vx = n.vy = 0; continue; }
      n.vx *= 0.55; n.vy *= 0.55; n.x += n.vx; n.y += n.vy;
    }
    alpha = Math.max(0, alpha * 0.985 - 0.0004);
  }
  const css = getComputedStyle(document.body);
  const col = (k) => css.getPropertyValue(KIND[k].css).trim() || '#888';
  const lineCol = css.getPropertyValue('--line-2').trim() || '#ccc';
  const inkCol = css.getPropertyValue('--ink').trim() || '#111';
  const paperCol = css.getPropertyValue('--white').trim() || '#fff';
  let W = 0, H = 0, dpr = 1;
  function size() {
    const r = wrap.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    W = wrap.clientWidth; H = wrap.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    void r;
    draw();
  }
  const toScreen = (n) => [W / 2 + view.x + n.x * view.k, H / 2 + view.y + n.y * view.k];
  function draw() {
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const term = termLive;
    const near = hover || sel;
    const lit = near ? nb.get(near) : null;
    for (const l of L) {
      if (!visible(l.s) || !visible(l.t)) continue;
      const [x1, y1] = toScreen(l.s), [x2, y2] = toScreen(l.t);
      const on = near && (l.s === near || l.t === near);
      const tr = trace && trace.has(l.s) && trace.has(l.t);
      ctx.strokeStyle = on || tr ? inkCol : lineCol;
      ctx.lineWidth = tr ? 2.4 : 1;
      ctx.globalAlpha = tr ? 0.95 : near && !on ? 0.2 : on ? 0.9 : trace ? 0.16 : 0.7;
      ctx.setLineDash(l.user ? [5, 4] : []);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.font = '600 11.5px ' + (css.getPropertyValue('--font').trim() || 'sans-serif');
    ctx.textBaseline = 'middle';
    const labels = [];
    for (const n of N) {
      if (!visible(n)) continue;
      const [x, y] = toScreen(n), r = rad(n) * Math.max(0.7, Math.min(1.6, view.k));
      if (x < -40 || y < -40 || x > W + 40 || y > H + 40) continue;
      const match = term && String(n.label || '').toLowerCase().includes(term);
      const inTrace = trace && trace.has(n);
      const dim = near ? n !== near && !lit.has(n) && !inTrace : trace ? !inTrace : term && !match;
      if (inTrace) { ctx.globalAlpha = 0.2; ctx.fillStyle = col(n.kind); ctx.beginPath(); ctx.arc(x, y, r + 8, 0, Math.PI * 2); ctx.fill(); }
      ctx.globalAlpha = dim ? 0.18 : 1;
      ctx.fillStyle = col(n.kind);
      ctx.beginPath();
      if (n.kind === 'note') ctx.roundRect(x - r, y - r, r * 2, r * 2, 3); else ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = n === sel || match || inTrace ? 3 : 1.5; ctx.strokeStyle = n === sel || match || inTrace ? inkCol : paperCol; ctx.stroke();
      const show = focus || n.kind === 'note' || n === linking || n === near || (lit && lit.has(n)) || match || inTrace || (n.kind !== 'point' && (n.deg >= 3 || view.k > 1.5)) || n.kind === 'meeting' && view.k > 1;
      if (show && !dim) labels.push([n, x, y, r]);
    }
    ctx.globalAlpha = 1;
    /* Labels: the one you're on first, then the best-connected; one that
       would sit on top of another is left out until you zoom in. */
    const rank = (n) => (n === near ? 1e6 : 0) + (lit && lit.has(n) ? 1e5 : 0) + (trace && trace.has(n) ? 5e4 : 0) + (term && String(n.label || '').toLowerCase().includes(term) ? 1e4 : 0) + ({ person: 300, topic: 200, meeting: 100, decision: 100 }[n.kind] || 0) + n.deg;
    labels.sort((a, b) => rank(b[0]) - rank(a[0]));
    const boxes = [];
    for (const [n, x, y, r] of labels) {
      const lb = String(n.label || '');
      if (!lb) continue;
      const t = lb.length > 42 ? lb.slice(0, 40) + '…' : lb;
      const w = ctx.measureText(t).width;
      const bx = { x: x + r + 3, y: y - 8, w: w + 6, h: 16 };
      if (boxes.some((o) => bx.x < o.x + o.w && o.x < bx.x + bx.w && bx.y < o.y + o.h && o.y < bx.y + bx.h)) continue;
      boxes.push(bx);
      ctx.fillStyle = paperCol; ctx.globalAlpha = 0.88;
      ctx.fillRect(bx.x, bx.y, bx.w, bx.h);
      ctx.globalAlpha = 1; ctx.fillStyle = inkCol;
      ctx.fillText(t, x + r + 6, y);
    }
  }
  function loop() {
    if (!canvas.isConnected) return;
    if (alpha > 0.002 || drag) { tick(); draw(); }
    raf = requestAnimationFrame(loop);
  }
  /* Pointer: CSS zoom (text size) scales the page, so measure against it. */
  function at(e) {
    const r = canvas.getBoundingClientRect(), s = W / (r.width || W);
    return [(e.clientX - r.left) * s, (e.clientY - r.top) * s];
  }
  function hit(sx, sy) {
    let best = null, bd = Infinity;
    for (const n of N) {
      if (!visible(n)) continue;
      const [x, y] = toScreen(n), d = Math.hypot(x - sx, y - sy), r = rad(n) * Math.max(0.7, Math.min(1.6, view.k)) + 4;
      if (d < r && d < bd) { best = n; bd = d; }
    }
    return best;
  }
  let down = null;
  canvas.addEventListener('pointerdown', (e) => {
    const [sx, sy] = at(e), n = hit(sx, sy);
    down = { sx, sy, n, vx: view.x, vy: view.y, moved: false };
    if (n) { drag = n; alpha = Math.max(alpha, 0.3); }
    try { canvas.setPointerCapture(e.pointerId); } catch { /* fine */ }
  });
  canvas.addEventListener('pointermove', (e) => {
    const [sx, sy] = at(e);
    if (down) {
      if (Math.hypot(sx - down.sx, sy - down.sy) > 3) down.moved = true;
      if (drag) { drag.x = (sx - W / 2 - view.x) / view.k; drag.y = (sy - H / 2 - view.y) / view.k; }
      else { view.x = down.vx + sx - down.sx; view.y = down.vy + sy - down.sy; }
      draw();
      return;
    }
    const n = hit(sx, sy);
    if (n !== hover) { hover = n; canvas.style.cursor = linking ? 'crosshair' : n ? 'pointer' : 'grab'; draw(); }
  });
  canvas.addEventListener('pointerup', () => {
    if (down && !down.moved && linking) {
      const from = linking; stopLink();
      if (down.n && down.n !== from) doLink(from, down.n);
    } else if (down && !down.moved) { sel = down.n || null; showInfo(sel); draw(); }
    else if (down && down.moved && down.n) {
      /* Something you moved stays where you put it, until Tidy up. */
      const n = down.n; n.fx = n.x; n.fy = n.y;
      edit({ op: 'move', id: n.id, scope, x: n.x, y: n.y });
      drawTools();
    }
    down = null; drag = null;
  });
  canvas.addEventListener('dblclick', (e) => {
    const [sx, sy] = at(e), n = hit(sx, sy);
    if (n) { sel = n; renameForm(n); draw(); return; }
    addForm({ at: { x: (sx - W / 2 - view.x) / view.k, y: (sy - H / 2 - view.y) / view.k } });
  });
  const onKey = (e) => {
    if (!canvas.isConnected) { window.removeEventListener('keydown', onKey); return; }
    if (e.key === 'Escape' && linking) stopLink();
    else if (e.key === 'Escape' && trace && document.activeElement !== q) { q.value = ''; clearFind(); }
  };
  window.addEventListener('keydown', onKey);
  canvas.addEventListener('pointerleave', () => { if (!down && hover) { hover = null; draw(); } });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [sx, sy] = at(e);
    const k = Math.max(0.15, Math.min(5, view.k * Math.exp(-e.deltaY * 0.0016)));
    const wx = (sx - W / 2 - view.x) / view.k, wy = (sy - H / 2 - view.y) / view.k;
    view.k = k; view.x = sx - W / 2 - wx * k; view.y = sy - H / 2 - wy * k;
    draw();
  }, { passive: false });
  function showInfo(n) {
    info.innerHTML = '';
    info.classList.toggle('hidden', !n);
    if (!n) return;
    const near = [...nb.get(n)];
    const group = (kind, label) => {
      const xs = near.filter((x) => x.kind === kind);
      if (!xs.length) return null;
      return h('div.mi-group', h('div.eyebrow', label + ' · ' + xs.length), h('div.mi-links', xs.slice(0, 14).map((x) => h('div.mi-chip',
        h('button.mi-link', { onclick: () => { sel = x; showInfo(x); draw(); } }, h('i', { style: 'background:var(' + KIND[x.kind].css + ')' }), x.label.length > 60 ? x.label.slice(0, 58) + '…' : x.label),
        h('button.mi-x', { title: 'Remove this link', onclick: () => unlink(n, x) }, '×')))));
    };
    add(info, closeBtn(), h('div.eyebrow', { style: 'color:var(' + KIND[n.kind].css + ')' }, KIND[n.kind].one + (n.orig ? ' · renamed' : '')), h('div.mi-title', n.label));
    if (n.kind === 'meeting') {
      add(info, n.date ? h('p.hint', n.date) : null, h('div.row', { style: 'gap:6px;margin:8px 0' },
        h('button.btn.sm.primary', { onclick: () => go('meeting', n.meeting) }, 'Open meeting'), focus ? null : h('button.btn.sm', { onclick: () => go('map', { focus: n.meeting }) }, 'Mind map')),
      group('person', 'People'), group('topic', 'Topics'), group('decision', 'Decided'));
    } else if (n.kind === 'person') {
      add(info, n.person ? h('div.row', { style: 'margin:8px 0' }, h('button.btn.sm.primary', { onclick: () => go('person', n.person) }, 'Open person')) : null,
        group('meeting', 'Meetings'), group('topic', 'Raised'), group('point', 'Said'));
    } else if (n.kind === 'topic') {
      add(info, group('meeting', 'Talked about in'), group('person', 'Raised by'), group('point', 'Points'));
    } else if (n.kind === 'note') {
      add(info, h('p.hint', { style: 'margin:4px 0 6px' }, 'Your note. Kept on this computer.'), group('meeting', 'Meetings'), group('person', 'People'), group('topic', 'Topics'), group('point', 'Points'), group('decision', 'Decided'));
    } else {
      add(info, group('topic', 'Topic'), group('person', 'Said by'), group('meeting', 'Meeting'));
    }
    if (n.kind !== 'note') add(info, group('note', 'Your notes'));
    add(info, h('div.mi-tools',
      h('button.btn.sm', { onclick: () => renameForm(n) }, n.kind === 'note' ? 'Edit' : 'Rename'),
      h('button.btn.sm', { onclick: () => startLink(n) }, 'Link to…'),
      nb.get(n).size ? h('button.btn.sm', { onclick: (e) => { const on = info.classList.toggle('unlinking'); e.currentTarget.textContent = on ? 'Done' : 'Unlink…'; } }, 'Unlink…') : null,
      h('button.btn.sm', { onclick: () => addForm({ linkTo: n }) }, 'Add a note'),
      n.kind === 'note' ? h('button.btn.sm.ghost.danger', { onclick: () => removeNote(n) }, 'Delete') : h('button.btn.sm.ghost', { title: 'Take it off the map. Show hidden brings it back.', onclick: () => hideNode(n) }, 'Hide')));
  }
  /* Where a node is on screen, for the app's own UI tests. */
  canvas.whereIs = (label) => {
    const n = N.find((x) => x.label === label);
    if (!n) return null;
    const [x, y] = toScreen(n), r = canvas.getBoundingClientRect(), k = (r.width || W) / W;
    return [r.left + x * k, r.top + y * k];
  };
  canvas.traced = () => (trace ? [...trace].map((n) => n.label) : []);
  function closeBtn() { return h('button.mi-close', { title: 'Close', onclick: () => { sel = null; showInfo(null); draw(); } }, '×'); }
  const short = (t) => (t.length > 40 ? t.slice(0, 38) + '…' : t);
  function dropNode(n) {
    for (let i = L.length - 1; i >= 0; i--) if (L[i].s === n || L[i].t === n) L.splice(i, 1);
    N.splice(N.indexOf(n), 1); byId.delete(n.id);
    if (sel === n) sel = null; if (hover === n) hover = null;
    relink(); drawLegend(N); drawTools(); showInfo(sel); draw();
  }
  async function hideNode(n) { if (await edit({ op: 'hide', id: n.id })) { hiddenCount++; dropNode(n); } }
  async function removeNote(n) { if (confirm('Delete this note from the map?') && await edit({ op: 'removeNote', id: n.id })) dropNode(n); }
  function startLink(n) {
    linking = n; canvas.style.cursor = 'crosshair';
    banner.textContent = 'Click what to link “' + short(n.label) + '” to · Esc to cancel';
    banner.classList.remove('hidden'); draw();
  }
  function stopLink() { linking = null; canvas.style.cursor = ''; banner.classList.add('hidden'); draw(); }
  async function doLink(a, b) {
    if (nb.get(a).has(b)) { toast('Those are already linked'); return; }
    if (!await edit({ op: 'link', a: a.id, b: b.id })) return;
    L.push({ s: a, t: b, kind: 'user', user: true });
    relink(); alpha = Math.max(alpha, 0.15); sel = a; showInfo(a); draw();
  }
  async function unlink(a, b) {
    if (!await edit({ op: 'unlink', a: a.id, b: b.id })) return;
    for (let i = L.length - 1; i >= 0; i--) if ((L[i].s === a && L[i].t === b) || (L[i].s === b && L[i].t === a)) L.splice(i, 1);
    relink(); showInfo(a); if (nb.get(a).size) info.classList.add('unlinking'); draw();
  }
  function renameForm(n) {
    const isNote = n.kind === 'note';
    const inp = h(isNote ? 'textarea' : 'input', { value: n.label, maxlength: 300, rows: isNote ? 4 : null });
    const save = async () => {
      const v = inp.value.replace(/\s+/g, ' ').trim();
      if (!v && isNote) { inp.focus(); return; }
      if (!await edit({ op: 'rename', id: n.id, label: v })) return;
      if (!isNote && !v) { n.label = n.orig || n.label; delete n.orig; } else { if (!isNote && !n.orig) n.orig = n.label; n.label = v; }
      showInfo(n); draw();
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (!isNote || e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } if (e.key === 'Escape') showInfo(n); });
    info.innerHTML = ''; info.classList.remove('hidden', 'unlinking');
    add(info, closeBtn(), h('div.eyebrow', isNote ? 'Edit note' : 'Rename on the map'), inp,
      isNote ? null : h('p.hint', 'Changes the name on this map only.' + (n.kind === 'person' ? ' To change their name everywhere, open their page.' : '') + (n.orig ? ' Clear it to go back to “' + short(n.orig) + '”.' : '')),
      h('div.row', { style: 'gap:6px;margin-top:8px' }, h('button.btn.sm.primary', { onclick: save }, 'Save'), h('button.btn.sm.ghost', { onclick: () => showInfo(n) }, 'Cancel')));
    inp.focus(); inp.select();
  }
  function addForm({ linkTo, at: spot }) {
    const meetingNode = focus ? N.find((x) => x.kind === 'meeting') : null;
    const to = linkTo || meetingNode;
    const ta = h('textarea', { rows: 3, maxlength: 300, placeholder: 'An idea, a question, something to follow up…' });
    const chk = to ? h('input', { type: 'checkbox', checked: true }) : null;
    const save = async () => {
      const v = ta.value.replace(/\s+/g, ' ').trim();
      if (!v) { ta.focus(); return; }
      const link = chk && chk.checked ? to : null;
      const r = await edit({ op: 'addNote', label: v, meeting: focus || null, linkTo: link ? link.id : null });
      if (!r) return;
      const p = spot || (link ? { x: link.x + 46, y: link.y + 34 } : { x: -view.x / view.k, y: -view.y / view.k });
      const n = { id: r.id, kind: 'note', label: v, user: true, meeting: focus || null, x: p.x, y: p.y, fx: p.x, fy: p.y, vx: 0, vy: 0, deg: 0 };
      N.push(n); byId.set(n.id, n);
      if (link) L.push({ s: n, t: link, kind: 'user', user: true });
      edit({ op: 'move', id: n.id, scope, x: n.x, y: n.y });
      relink(); drawLegend(N); drawTools(); sel = n; showInfo(n); draw();
    };
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } if (e.key === 'Escape') showInfo(sel); });
    info.innerHTML = ''; info.classList.remove('hidden', 'unlinking');
    add(info, closeBtn(), h('div.eyebrow', 'New note'), ta,
      to ? h('label.mini-check', { style: 'margin-top:8px' }, chk, ' Link it to ' + short(to.label)) : null,
      h('p.hint', 'Kept on this computer. It doesn’t change any meeting’s notes.'),
      h('div.row', { style: 'gap:6px;margin-top:8px' }, h('button.btn.sm.primary', { onclick: save }, 'Add'), h('button.btn.sm.ghost', { onclick: () => showInfo(sel) }, 'Cancel')));
    ta.focus();
  }
  /* Fit everything in view, never closer than 1.4×. */
  function fit() {
    const vis = N.filter(visible);
    if (!vis.length || !W) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of vis) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); }
    const k = Math.min(1.4, (W - 160) / Math.max(1, x1 - x0), (H - 80) / Math.max(1, y1 - y0));
    view.k = Math.max(0.2, k);
    view.x = -((x0 + x1) / 2) * view.k - 40; view.y = -((y0 + y1) / 2) * view.k;
  }
  /* Bring the trace into view, clear of the panels, gliding there. */
  function fitTo(ns) {
    if (!ns.length || !W) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of ns) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); }
    const left = findPanel.classList.contains('hidden') ? 0 : findPanel.offsetWidth + 20;
    const right = info.classList.contains('hidden') ? 0 : info.offsetWidth + 20;
    const label = 130;   // names sit to the right of their dot
    const k = Math.max(0.25, Math.min(1.6, (W - left - right - label - 60) / Math.max(1, x1 - x0), (H - 110) / Math.max(1, y1 - y0)));
    const to = { k, x: -((x0 + x1) / 2) * k + (left - right - label) / 2, y: -((y0 + y1) / 2) * k };
    const from = { ...view }, t0 = performance.now();
    const step = (t) => {
      const p = Math.min(1, (t - t0) / 380), e = 1 - Math.pow(1 - p, 3);
      view.k = from.k + (to.k - from.k) * e; view.x = from.x + (to.x - from.x) * e; view.y = from.y + (to.y - from.y) * e;
      draw();
      if (p < 1 && canvas.isConnected) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  new ResizeObserver(() => { const first = !W; size(); if (first) { fit(); draw(); } }).observe(wrap);
  size();
  /* Settle quietly first, so the map opens still rather than exploding in. */
  for (let i = 0; i < 260 && alpha > 0.04; i++) tick();
  fit();
  draw();
  loop();
  void raf;
  /* Came from Find on Meetings: the same results, answer and trace. */
  if (arg && (arg.trace || arg.q)) {
    if (arg.q) {
      liveTerm(arg.q);
      if (arg.answer) asked = { q: arg.q.trim(), el: Find.answer(arg.q.trim(), { ...answerOpts(), given: arg.answer, onAnswer: null }) };
      showFind(await api.find.search({ q: arg.q }), arg.q, !!arg.trace);
    }
    const ns = idsToNodes(arg.trace);
    if (ns.length) { if (!arg.answer) { sel = ns[0]; showInfo(sel); } setTrace(ns, true); }
    else if (arg.trace) toast('That isn’t on the map yet: its meeting has no topics or people to link.');
  }
}

/* ── Settings ── */
export function settingsSections(page) {
  const { h, api, toast, setrow, toggle, select, save } = X;
  const s = S();

  /* Save meetings to: up to five places */
  const sync = h('div.card#sync');
  async function drawSync() {
    const { dests, kinds, max, log } = await api.sync.list();
    sync.innerHTML = '';
    sync.append(h('p.hint', { style: 'margin:0 0 10px' }, 'When the notes are written, the meeting is also saved as a Markdown note, with who spoke, the topics and the transcript, to each place switched on here. Up to ' + max + ' places.'));
    for (const d of dests) {
      const l = log[d.id];
      const set = async (patch) => { const r = await api.sync.save({ ...d, ...patch }); if (!r.ok) toast(r.message || 'Couldn’t save', true); drawSync(); };
      const chk = (label, on, fn) => h('label.mini-check', h('input', { type: 'checkbox', checked: !!on, onchange: (e) => fn(e.target.checked) }), label);
      sync.append(h('div.dest',
        h('div.dest-top', h('b.dest-kind', kinds[d.kind] || d.kind), h('span.dest-path.grow', { title: d.kind === 'webhook' ? d.url : d.path }, d.kind === 'webhook' ? d.url : d.path + (d.sub ? ' / ' + d.sub : '')),
          toggle(d.on, (v) => set({ on: v })),
          h('button.btn.ghost.sm', { onclick: async () => { if (confirm('Stop saving to ' + (kinds[d.kind] || 'this place') + '? Notes already saved there stay.')) { await api.sync.remove(d.id); drawSync(); } } }, 'Remove')),
        h('div.dest-opts', chk('Transcript', d.transcript, (v) => set({ transcript: v })),
          d.kind !== 'webhook' ? chk('Pictures (screenshots, sketches, photos)', d.shots, (v) => set({ shots: v })) : null,
          d.kind !== 'webhook' ? chk('A page for each person and topic', d.pages, (v) => set({ pages: v })) : null,
          chk('Contact details', d.contacts, (v) => set({ contacts: v }))),
        l ? h('div.dest-log' + (l.ok ? '' : '.bad'), (l.ok ? 'Saved “' + l.meeting + '” ' : 'Couldn’t save “' + l.meeting + '”: ' + l.message + ', ') + ago(l.at)) : null));
    }
    if (dests.length < max) sync.append(addPlace(kinds));
    else sync.append(h('p.hint', 'That’s five places, the most. Remove one to add another.'));
    if (dests.length) {
      sync.append(h('div.row', { style: 'margin-top:10px' }, h('button.btn.sm', { onclick: async (e) => {
        const b = e.currentTarget; b.disabled = true; b.textContent = 'Saving every meeting…';
        const r = await api.sync.runAll();
        toast(r.failed ? 'Saved ' + r.ok + ', ' + r.failed + ' failed: ' + r.message : 'Saved ' + plural(r.ok, 'note'), !!r.failed);
        drawSync();
      } }, 'Save all meetings now')));
    }
    sync.append(h('p.hint', { style: 'margin-top:10px' }, 'Google Drive, iCloud Drive, Dropbox and OneDrive work through their desktop apps: the note goes into their folder on this computer and they sync it. Nothing passes through Cocoon.'));
  }
  function addPlace(kinds) {
    const pathIn = h('input', { type: 'text', placeholder: 'Folder on this computer' });
    const sub = h('input', { type: 'text', value: 'Cocoon Notes' });
    const url = h('input.hidden', { type: 'url', placeholder: 'https://hooks.zapier.com/…  (gets each meeting as JSON)' });
    const vault = h('select.hidden');
    const msg = h('span.hint');
    const choose = h('button.btn.sm', { onclick: async () => { const p = await api.sync.choose(kind.value); if (p) pathIn.value = p; } }, 'Choose…');
    const pathRow = h('div.row', { style: 'gap:6px' }, pathIn, choose);
    const subRow = h('label.field', h('span', 'In a folder called (leave empty for the top)'), sub);
    async function pick(k) {
      const web = k === 'webhook';
      url.classList.toggle('hidden', !web); pathRow.classList.toggle('hidden', web); subRow.classList.toggle('hidden', web); vault.classList.add('hidden');
      msg.textContent = '';
      if (web) return;
      const r = await api.sync.suggest(k);
      pathIn.value = r.path || '';
      sub.value = k === 'obsidian' ? 'Meetings' : 'Cocoon Notes';
      if (r.vaults && r.vaults.length > 1) {
        vault.innerHTML = '';
        for (const v of r.vaults) vault.append(new Option(v.split(/[\\/]/).pop() + '  (' + v + ')', v));
        vault.value = r.path; vault.classList.remove('hidden');
        vault.onchange = () => { pathIn.value = vault.value; };
      }
      if (!r.path && k !== 'folder') msg.textContent = k === 'obsidian' ? 'No vault found. Choose your vault’s folder.' : 'Not found on this computer. Install its desktop app, or choose its folder.';
    }
    const kind = select('obsidian', kinds, pick);
    pick('obsidian');
    return h('div.dest-add', h('div.eyebrow', 'Add a place'),
      h('div.row', { style: 'gap:6px;flex-wrap:wrap' }, kind, vault), pathRow, url, subRow,
      h('div.row', { style: 'gap:8px' }, h('button.btn.primary.sm', { onclick: async () => {
        const r = await api.sync.save({ kind: kind.value, path: pathIn.value, url: url.value, sub: sub.value });
        if (!r.ok) { toast(r.message || 'Couldn’t add it', true); return; }
        toast(r.dest.kind === 'webhook' ? 'Added. New meetings go there after their notes.' : 'Added. Saving your meetings there now.');
        drawSync();
      } }, 'Add'), msg));
  }
  drawSync();
  const off = api.sync.onDone(() => { if (!sync.isConnected) { off(); return; } drawSync(); });
  page.append(h('h2.section', 'Save meetings to'), sync);

  /* Insights */
  const ins = s.insights || {};
  page.append(h('h2.section', 'Meeting insights'), h('div.card#insights',
    setrow('Topics, decisions and each person’s part', 'Read from the meeting by your writing model after the notes. Talk time, turns and questions are always counted on this computer.', toggle(ins.ai !== false, (v) => save({ insights: { ai: v } }))),
    setrow('Personas of the people you meet', 'A short note on how each person works and what they care about, kept up to date across meetings. Work only, never private matters. Kept on this computer.', toggle(ins.personas !== false, (v) => save({ insights: { personas: v } }))),
    setrow('Companies from meetings', 'When someone says where they work (“Priya from Acme”), their company is filled in on People, marked as picked up by AI until you keep it. A company you type yourself is never changed.', toggle(ins.companies !== false, (v) => save({ insights: { companies: v } })))));

  /* Wellbeing */
  const w = s.wellbeing || {};
  const setW = (patch) => save({ wellbeing: patch });
  page.append(h('h2.section', 'Wellbeing'), h('div.card#wellbeing',
    setrow('Water reminders', 'A gentle nudge while you’re at the computer. Click it when you’ve had a glass, and Meetings counts them.', h('div.row', { style: 'gap:8px' },
      select(String(w.waterEvery || 45), { 30: 'Every 30 min', 45: 'Every 45 min', 60: 'Every hour', 90: 'Every 90 min' }, (v) => setW({ waterEvery: Number(v) })), toggle(!!w.water, (v) => setW({ water: v })))),
    setrow('Stretch after long meetings', 'When you’ve been in meetings for a while, a reminder to stand up at the next pause.', h('div.row', { style: 'gap:8px' },
      select(String(w.stretchAfter || 90), { 60: 'After 1 hour', 90: 'After 90 min', 120: 'After 2 hours' }, (v) => setW({ stretchAfter: Number(v) })), toggle(!!w.stretch, (v) => setW({ stretch: v })))),
    setrow('Hold water reminders during meetings', '', toggle(!!w.quietInMeetings, (v) => setW({ quietInMeetings: v })))));

  /* AI agents (MCP) */
  const agents = h('div.card#agents');
  async function drawAgents() {
    const m = await api.mcp.info();
    agents.innerHTML = '';
    agents.append(
      setrow('Let AI agents read my meetings', 'Read-only. Claude Code, Claude Desktop, Cursor, Dots and other apps that speak MCP can list, search and read your meetings, notes and people. Off until you turn it on.',
        toggle(m.enabled, async (v) => { await save({ mcp: { enabled: v } }); drawAgents(); })),
      setrow('Share contact details with agents', 'Emails, phone numbers and profiles of the people you’ve met. Off by default.', toggle(m.contacts, async (v) => { await save({ mcp: { contacts: v } }); drawAgents(); })));
    if (!m.enabled) return;
    const block = (label, text, where) => h('div.mcp-block', h('div.row', h('b.grow', label), h('button.btn.sm', { onclick: async () => { await api.mcp.copy(text); toast('Copied'); } }, 'Copy')),
      h('pre', text), where ? h('p.hint', where) : null);
    agents.append(
      block('Claude Code', m.claudeCode, 'Paste into a terminal once. Then ask Claude Code things like “what did Priya say about the budget last week?”'),
      block('Claude Desktop, Cursor, Dots and others', m.json, 'Add this to the app’s MCP settings: in Claude Desktop, Settings › Developer › Edit Config; in Cursor, ~/.cursor/mcp.json. Restart the app afterwards.'),
      h('p.hint', 'Agents get six tools: list_meetings, search_meetings, get_meeting, list_people, get_person and meeting_stats. They can’t change or delete anything, and turning this off stops them at once.'));
  }
  drawAgents();
  page.append(h('h2.section', 'AI agents'), agents);
}
