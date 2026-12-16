/* The screens for bringing in a recording (importer.js does the work):
 * the button and drop area on Meetings, the short form before it starts,
 * the progress cards, the "who's who" page, and the file's details on the
 * meeting page. */
import * as Imp from './importer.js';
import { parsePeople } from './speakers.js';

let X = null;
export function init(ctx) { X = ctx; }

export const fmtBytes = (n) => !n ? '' : n < 1024 ** 2 ? Math.max(1, Math.round(n / 1024)) + ' KB' : n < 1024 ** 3 ? (n / 1024 ** 2).toFixed(n < 10 * 1024 ** 2 ? 1 : 0) + ' MB' : (n / 1024 ** 3).toFixed(2) + ' GB';
const fmtLeft = (s) => !s ? '' : s < 60 ? 'under a minute left' : s < 3600 ? 'about ' + Math.round(s / 60) + ' min left' : 'about ' + Math.floor(s / 3600) + ' h ' + Math.round((s % 3600) / 60) + ' min left';
const KINDS = 'MP3, M4A, WAV, MP4, MOV, WEBM, OGG, FLAC and more';
/* append() prints null as "null": leave the gaps out. */
const add = (el, ...xs) => { el.append(...xs.flat().filter((x) => x != null && x !== false)); return el; };
const talk = (s) => s < 60 ? Math.max(1, Math.round(s)) + ' s' : Math.round(s / 60) + ' min';

/* ── Meetings page: the button, dropping files, and imports in progress ── */
export function meetingsBar(page) {
  const { h } = X;
  const input = h('input', { type: 'file', accept: Imp.ACCEPT + ',audio/*,video/*', style: 'display:none', onchange: (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) setup(f); } });
  const btn = h('button.btn.outline', { title: 'A recording of a call, a voice memo or a video: ' + KINDS, onclick: () => input.click() }, h('span.ic', { html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 14v5h14v-5"/></svg>' }), 'Import recording');
  const cards = h('div.imp-cards');
  const draw = () => {
    if (!cards.isConnected && page.isConnected) return;
    cards.innerHTML = '';
    for (const j of Imp.jobs()) cards.append(jobCard(j));
  };
  draw();
  const off = Imp.onChange(() => { if (!page.isConnected) { off(); return; } draw(); });
  /* Drop a file anywhere on the page. */
  const veil = h('div.drop-veil.hidden', h('div', h('b', 'Drop to import'), h('p', KINDS)));
  page.append(veil);
  let depth = 0;
  page.addEventListener('dragenter', (e) => { if (hasFile(e)) { depth++; veil.classList.remove('hidden'); } });
  page.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; veil.classList.add('hidden'); } });
  page.addEventListener('dragover', (e) => { if (hasFile(e)) e.preventDefault(); });
  page.addEventListener('drop', (e) => {
    e.preventDefault(); depth = 0; veil.classList.add('hidden');
    const f = [...(e.dataTransfer.files || [])][0];
    if (f) setup(f);
  });
  return { button: h('div', btn, input), cards };
}
const hasFile = (e) => [...(e.dataTransfer && e.dataTransfer.types || [])].includes('Files');

function jobCard(j) {
  const { h, go } = X;
  const pct = j.total ? Math.round((j.done / j.total) * 100) : 0;
  const busy = ['reading', 'decoding', 'voices', 'hearing', 'who-wait', 'hearing2', 'writing', 'waiting'].includes(j.stage);
  return h('div.imp-card' + (j.stage === 'failed' ? '.bad' : ''),
    h('div.row', { style: 'gap:10px;align-items:center' },
      h('span.imp-icon', j.stage === 'who' ? '?' : j.stage === 'done' ? '✓' : j.stage === 'failed' ? '!' : h('span.spin')),
      h('div.grow',
        h('div.t', j.name || 'Recording', j.size ? h('span.hint', '  ' + fmtBytes(j.size)) : null),
        h('div.hint', j.stage === 'hearing' || j.stage === 'hearing2'
          ? j.text + ' · part ' + j.done + ' of ' + j.total + (j.left ? ' · ' + fmtLeft(j.left) : '')
          : j.stage === 'who' ? 'Heard. ' + (j.who ? j.who.voices.length + (j.who.voices.length === 1 ? ' voice' : ' voices') + ' to name.' : '') : j.text)),
      j.stage === 'who' ? h('button.btn.sm.primary', { onclick: () => go('import', j.id) }, 'Say who’s who') : null,
      j.stage === 'done' ? h('button.btn.sm', { onclick: () => go('meeting', j.id) }, 'Open') : null,
      busy && j.stage !== 'writing' ? h('button.btn.sm.ghost', { onclick: () => { if (confirm('Stop importing ' + (j.name || 'this recording') + '? What was heard so far stays in the meeting.')) Imp.stop(j.id); } }, 'Stop') : null),
    j.stage === 'hearing' || j.stage === 'hearing2' ? h('div.imp-bar', h('i', { style: 'width:' + pct + '%' })) : null);
}

/* ── Before it starts: what it's called, the language, who was there ── */
async function setup(file) {
  const { h, api, toast, langSelect, templateSelect, S } = X;
  const t = await api.recording.types();
  const ext = '.' + (file.name.split('.').pop() || '').toLowerCase();
  if (!t.types[ext]) { toast('Cocoon Notes can read ' + KINDS + ' files.', true); return; }
  if (file.size > t.max) { toast('That file is over 2 GB. Export just the sound (MP3 or M4A) and import that instead.', true); return; }
  const s = S();
  const stem = file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
  const title = h('input', { value: stem.slice(0, 80), placeholder: 'What was it?' });
  let lang = s.lang;
  const langSel = langSelect(s.lang, (v) => { lang = v; });
  const tpl = templateSelect(s.template);
  const people = h('textarea', { rows: 3, placeholder: 'Who was there? One a line, with their role if you like:\nPriya, Finance\nAlex, Sales lead' });
  const agenda = h('textarea', { rows: 2, placeholder: 'What was it about? (optional)' });
  const keep = h('input', { type: 'checkbox', checked: true });
  const big = file.size > 1024 ** 3;
  const close = () => back.remove();
  const go2 = async (force) => {
    goBtn.disabled = true; goBtn.textContent = 'Starting…';
    const r = await Imp.start(file, { title: title.value.trim(), lang, template: tpl.value, people: parsePeople(people.value), agenda: agenda.value.trim(), keepCopy: keep.checked, force });
    if (!r.ok && r.duplicate) {
      if (confirm(r.message + ' Import it again as a new meeting?')) return go2(true);
      goBtn.disabled = false; goBtn.textContent = 'Import'; return;
    }
    if (!r.ok) { toast(r.message || 'Couldn’t import that file', true); goBtn.disabled = false; goBtn.textContent = 'Import'; return; }
    close();
    toast('Importing ' + file.name);
  };
  const goBtn = h('button.btn.primary', { onclick: () => go2(false) }, 'Import');
  const back = h('div.modal-back', { onclick: (e) => { if (e.target === back) close(); } },
    h('div.modal', { role: 'dialog', 'aria-label': 'Import a recording' },
      h('h2', 'Import a recording'),
      h('div.imp-file', h('b', file.name), h('span.hint', ' · ' + fmtBytes(file.size) + ' · ' + (file.type || ext.slice(1).toUpperCase()) + (file.lastModified ? ' · saved ' + new Date(file.lastModified).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''))),
      h('label.fld', h('span', 'Title'), title),
      h('div.row', { style: 'gap:12px' }, h('label.fld.grow', h('span', 'Spoken in'), langSel), h('label.fld.grow', h('span', 'Notes template'), tpl)),
      h('label.fld', h('span', 'Who was there'), people, h('small.hint', 'Optional, but it helps put the right names on the voices. Same names are fine: add the role.')),
      h('label.fld', h('span', 'About'), agenda),
      h('label.mini-check', keep, ' Keep a copy of the file with the meeting (' + fmtBytes(file.size) + ')'),
      big ? h('p.hint', 'A long video takes a lot of memory to read. If it struggles, export just the sound and import that.') : null,
      h('p.hint', 'The sound is heard by the model you chose in Models, a part at a time, the same as a live meeting. Voices are told apart on this computer. You’ll be asked who’s who before anything is named.'),
      h('div.row', { style: 'gap:8px;justify-content:flex-end;margin-top:6px' }, h('button.btn.ghost', { onclick: close }, 'Cancel'), goBtn)));
  document.body.append(back);
  title.focus(); title.select();
}

/* ── Who's who ── */
export async function whoView(id) {
  const { h, api, toast, go, content } = X;
  const page = h('div.page');
  content.append(page);
  const m = await api.meeting.get(id).catch(() => null);
  if (!m) { page.append(h('p.hint', 'That meeting is gone.')); return; }
  const j = Imp.jobFor(id);
  let who = j && j.who;
  if (!who) { const r = await api.recording.readWho({ id }); who = r.ok && r.data; }
  page.append(h('div.detail-head', h('button.btn.ghost.sm', { onclick: () => go('meeting', id) }, '← ' + (m.title || 'Meeting'))));
  if (!who) {
    page.append(h('h1', 'Who’s who'), h('p.hint', m.source && m.source.status === 'done' ? 'This recording is done: open the meeting.' : 'There’s nothing waiting to be named for this recording.'));
    return;
  }
  if (!Imp.canPlay(id) && m.source && m.source.copy) {
    const wait = h('p.hint', h('span.spin'), ' Loading the sound so you can play each voice…');
    page.append(wait);
    await Imp.reload(m).catch(() => false);
    wait.remove();
    if (!page.isConnected) return;
  }
  const all = await api.people.list().catch(() => []);
  const listed = (who.listed || []).map((p) => p.base || p.name);
  const nameList = [...new Set([...listed, ...all.map((p) => p.name)])];
  const dl = h('datalist#who-names', nameList.map((n) => h('option', { value: n })));
  const names = {}, merge = {};
  const canPlay = Imp.canPlay(id);
  add(page, dl,
    h('h1', 'Who’s who'),
    h('p', { style: 'max-width:680px' }, 'Cocoon Notes heard ' + who.voices.length + (who.voices.length === 1 ? ' voice' : ' different voices') + ' in ', h('b', m.source ? m.source.name : 'this recording'),
      '. Here’s what each one said and who they might be. Pick a name, type one, or leave it as a speaker number.'),
    who.note ? h('p.hint', who.note) : null,
    who.failed ? h('p.hint', who.failed + (who.failed === 1 ? ' part' : ' parts') + ' couldn’t be heard and are left out.') : null);
  const others = (k) => who.voices.filter((v) => v.key !== k);
  for (const v of who.voices) {
    const inp = h('input', { list: 'who-names', placeholder: v.label + ' (no name)', oninput: () => { names[v.key] = inp.value.trim(); mark(); } });
    const chips = h('div.who-sugg');
    const mark = () => { for (const c of chips.querySelectorAll('button')) c.classList.toggle('on', c.dataset.name === inp.value.trim()); };
    const pick = (n) => { inp.value = n; names[v.key] = n; mark(); };
    for (const s of v.suggestions) {
      chips.append(h('button.who-chip', { 'data-name': s.name, title: s.why, onclick: () => pick(s.name) },
        h('b', s.name), h('span', (s.from === 'ai' ? 'AI, ' + Math.round(s.score * 100) + '%: ' : s.from === 'memory' ? 'voice: ' : 'clue: ') + s.why)));
    }
    chips.append(h('button.who-chip.me', { 'data-name': 'Me', onclick: () => pick('Me') }, h('b', 'That’s me')));
    const same = others(v.key).length ? h('select', { onchange: (e) => { if (e.target.value) merge[v.key] = e.target.value; else delete merge[v.key]; card.classList.toggle('merged', !!e.target.value); } },
      h('option', { value: '' }, 'Different person'), others(v.key).map((o) => h('option', { value: o.key }, 'Same person as ' + o.label))) : null;
    const card = h('div.card.who',
      h('div.row', { style: 'gap:10px;align-items:baseline;flex-wrap:wrap' }, h('b.who-label', v.label),
        h('span.hint', talk(v.seconds) + ' · ' + v.share + '% of the talking · ' + v.turns + (v.turns === 1 ? ' turn' : ' turns') + ' · first at ' + Imp.clock(v.first)),
        h('div.grow'),
        canPlay && v.sample ? h('button.btn.sm', { onclick: () => Imp.play(id, v.sample.a, v.sample.b) }, '▶ Play their voice') : null),
      h('div.who-quotes', v.quotes.map((q) => h('p', h('span.hint', Imp.clock(q.t) + '  '), '“' + q.text + '”'))),
      v.suggestions.length ? h('div.eyebrow', { style: 'margin-top:8px' }, 'Might be') : h('div.eyebrow', { style: 'margin-top:8px' }, 'No clues to a name'),
      chips,
      h('div.row', { style: 'gap:8px;margin-top:8px;flex-wrap:wrap' }, inp, same));
    /* A strong clue is filled in; the user can change it. */
    const top = v.suggestions[0];
    if (top && top.score >= 0.85) pick(top.name);
    page.append(card);
  }
  const again = h('input', { type: 'checkbox', checked: canPlay });
  const goBtn = h('button.btn.primary', { onclick: async () => {
    goBtn.disabled = true; goBtn.textContent = 'Working…';
    const r = await Imp.finish(id, { names, merge, hearAgain: again.checked });
    if (r.ok) { toast(r.notes ? 'Notes written' : 'Transcript ready'); go('meeting', id); }
    else { toast(r.message || 'Couldn’t finish', true); goBtn.disabled = false; goBtn.textContent = 'Use these names'; }
  } }, 'Use these names');
  add(page, h('div.card', { style: 'margin-top:14px' },
    canPlay ? h('label.mini-check', again, ' Listen again with these names (takes about as long again; names are spelt better)') : h('p.hint', 'The sound isn’t in memory any more, so it won’t be heard again; the names go on the lines as they are.'),
    h('p.hint', 'Then the transcript is written with these names on every line, and the notes, insights and People are made as for any meeting.'),
    h('div.row', { style: 'gap:8px;margin-top:8px' }, goBtn, h('button.btn.ghost', { onclick: () => go('meeting', id) }, 'Later'))));
  const off = Imp.onChange((jj) => { if (!page.isConnected) { off(); return; } if (jj && jj.id === id && ['hearing2', 'writing'].includes(jj.stage)) goBtn.textContent = jj.stage === 'hearing2' ? 'Listening again · ' + jj.done + ' of ' + jj.total : 'Writing the notes…'; });
}

/* ── On the meeting page: where it came from ── */
export function sourceLine(m) {
  const { h, api, go, toast } = X;
  const s = m.source;
  if (!s) return null;
  const when = (iso) => iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  const details = [s.name, fmtBytes(s.size), (s.ext || '').toUpperCase(), s.duration ? Math.round(s.duration / 60) + ' min' : '', 'imported ' + when(s.imported)].filter(Boolean).join(' · ');
  const box = h('div.src-line', h('span.tag', 'Imported'), h('span.hint', { title: 'File saved ' + when(s.modified) + (s.sha256 ? '\nSHA-256 ' + s.sha256 : '') }, details),
    s.copy ? h('button.btn.ghost.sm', { onclick: () => api.recording.reveal({ id: m.id }) }, 'Show file') : null);
  const live = Imp.jobFor(m.id);
  const status = live ? live.stage : s.status;
  let banner = null;
  if (status === 'who') banner = h('div.card.imp-banner', h('b', 'Heard. Who’s who?'), h('span.hint', ' Say who each voice is, then the notes are written.'), h('button.btn.sm.primary', { onclick: () => go('import', m.id) }, 'Say who’s who'));
  else if (['stopped', 'failed'].includes(status) && !live) banner = h('div.card.imp-banner', h('b', status === 'failed' ? 'The import didn’t finish.' : 'The import was stopped part way.'),
    h('span.hint', ' ' + (s.error || 'What was heard is in the transcript.')),
    s.copy ? h('button.btn.sm', { onclick: async () => { const r = await Imp.again(m); if (r.ok) { toast('Starting again'); go('meetings'); } else toast(r.message, true); } }, 'Start again') : null);
  else if (live && live.stage !== 'done') banner = h('div.card.imp-banner', h('span.spin'), h('span.hint', ' ' + live.text + (live.total ? ' · part ' + live.done + ' of ' + live.total : '')));
  return h('div', box, banner);
}
