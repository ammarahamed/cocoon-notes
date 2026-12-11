/* The main window: meetings, dictation, templates, models, settings. */
const api = window.cocoon;
const content = document.getElementById('content');
let S = null, K = null, view = 'meetings', templates = [];

/* ── tiny DOM helper: h('div.cls#id', {attrs}, ...children). Text is always
   text, never HTML, so nothing from a meeting can inject markup. ── */
function h(tag, attrs, ...kids) {
  const m = tag.match(/^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i);
  const el = document.createElement(m[1] || 'div');
  for (const part of (m[2] || '').match(/[.#][\w-]+/g) || []) part[0] === '.' ? el.classList.add(part.slice(1)) : (el.id = part.slice(1));
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;   // only ever our own markup
    else if (k in el && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k instanceof Node ? k : String(k));
  return el;
}
function toast(msg, err) {
  const t = h('div.toast' + (err ? '.err' : ''), msg);
  document.body.appendChild(t);
  setTimeout(() => t.remove(), err ? 4500 : 2200);
}
async function save(patch) { S = await api.settings.set(patch); renderChip(); return S; }
const fmtDate = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };
const fmtDur = (s) => !s ? '' : s < 3600 ? Math.round(s / 60) + ' min' : Math.floor(s / 3600) + ' h ' + Math.round((s % 3600) / 60) + ' min';
const LANGS = { mix: 'Mixed (Sinhala, Tamil, English)', en: 'English', si: 'Sinhala', ta: 'Tamil' };
const select = (value, options, onchange, attrs = {}) => {
  const s = h('select', { ...attrs, onchange: (e) => onchange(e.target.value) });
  for (const [v, label] of Object.entries(options)) s.append(h('option', { value: v }, label));
  s.value = value;
  return s;
};
const toggle = (checked, onchange) => h('label.toggle', h('input', { type: 'checkbox', checked, onchange: (e) => onchange(e.target.checked) }), h('i'));
const setrow = (title, sub, control) => h('div.setrow', h('div.lbl', h('b', title), sub ? h('span', sub) : null), control);

/* ── engines: names for people ── */
const HEAR = {
  cocoon: { name: 'Cocoon Cloud', blurb: 'Free with a Cocoon email code. Gemini on our servers: the best for Sinhala, Tamil and the mix.', key: 'cocoonCode' },
  gemini: { name: 'Gemini (your key)', blurb: 'Gemini Transcribe 1 for English, Gemini 4 for Sinhala, Tamil and the mix. Billed to your Google account.', key: 'gemini' },
  elevenlabs: { name: 'ElevenLabs Scribe v3 (your key)', blurb: 'Strong on accents and noisy rooms; supports Sinhala and Tamil.', key: 'elevenlabs' },
  openai: { name: 'OpenAI (your key)', blurb: 'gpt-transcribe. Good English; weaker on Sinhala and Tamil.', key: 'openai' },
  local: { name: 'On this computer (Whisper)', blurb: 'Private and offline after one download. Good English; rough on Sinhala and Tamil.', key: null },
};
const WRITE = {
  cocoon: { name: 'Cocoon Cloud', blurb: 'Free with a Cocoon email code.', key: 'cocoonCode' },
  claude: { name: 'Claude (your key)', blurb: 'Opus 5.5, Sonnet 5.5 or Haiku 5.5. The most careful notes and the best at following your template.', key: 'anthropic' },
  gemini: { name: 'Gemini (your key)', blurb: 'Gemini 4 Neon by default. Strong on Sinhala and Tamil notes.', key: 'gemini' },
  openai: { name: 'OpenAI (your key)', blurb: 'GPT-6.2 Sol by default.', key: 'openai' },
  local: { name: 'On this computer (Ollama or LM Studio)', blurb: 'Private and offline. Needs a recent Mac or a PC with a good graphics card.', key: null },
};
const CLAUDE = { 'claude-opus-5-5': 'Claude Opus 5.5 (best)', 'claude-sonnet-5-5': 'Claude Sonnet 5.5 (fast)', 'claude-haiku-5-5': 'Claude Haiku 5.5 (fastest, cheapest)' };
const GEM_WRITE = { 'gemini-4-neon': 'Gemini 4 Neon', 'gemini-4-hydrogen': 'Gemini 4 Hydrogen (faster)', 'gemini-3.8-flash': 'Gemini 3.8 Flash (cheapest)' };
const GEM_HEAR = { auto: 'Automatic (Transcribe 1 for English, Gemini 4 for the rest)', 'gemini-transcribe-1': 'Gemini Transcribe 1 for everything', 'gemini-4-hydrogen': 'Gemini 4 Hydrogen for everything', 'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite (cheapest)' };
const OPENAI = { 'gpt-6.2-sol': 'GPT-6.2 Sol', 'gpt-6.2-astra': 'GPT-6.2 Astra (best)', 'gpt-6-luna': 'GPT-6 Luna (cheapest)' };
const WHISPER = [
  { id: 'onnx-community/whisper-large-v3-turbo', name: 'Whisper Large v3 Turbo', size: '~1.6 GB', note: 'Best quality; needs a recent Mac or a graphics card' },
  { id: 'onnx-community/whisper-small', name: 'Whisper Small', size: '~250 MB', note: 'Good balance for most laptops' },
  { id: 'onnx-community/whisper-base', name: 'Whisper Base', size: '~80 MB', note: 'Fastest; English mostly' },
];
const OLLAMA_PICKS = [
  { id: 'qwen3.5:9b', name: 'Qwen 3.5 9B', size: '~6 GB', note: 'Best all-rounder for 16 GB machines; reads Sinhala and Tamil' },
  { id: 'gemma4:e4b', name: 'Gemma 4 E4B', size: '~3 GB', note: 'Light and quick, for 8 GB machines' },
  { id: 'gemma4:12b', name: 'Gemma 4 12B', size: '~8 GB', note: 'Strong writing; can read screenshots' },
  { id: 'qwen3.5:27b', name: 'Qwen 3.5 27B', size: '~17 GB', note: 'Near cloud quality on 32 GB+ machines' },
];
function engineReady(kind, id) {
  const e = (kind === 'hear' ? HEAR : WRITE)[id];
  if (!e) return false;
  if (id === 'cocoon') return !!(S.cocoonEmail && K.cocoonCode);
  if (id === 'local') return kind === 'hear' ? (S.whisperDownloaded || []).includes(S.whisperModel) : true;
  return !!K[e.key];
}
function renderChip() {
  const hear = HEAR[S.hear] ? HEAR[S.hear].name : S.hear;
  const write = S.write === 'claude' ? CLAUDE[S.claudeModel].split(' (')[0] : WRITE[S.write] ? WRITE[S.write].name.replace(' (your key)', '') : S.write;
  const chip = document.getElementById('engineChip');
  chip.innerHTML = '';
  chip.append('Hearing: ', h('b', hear.replace(' (your key)', '')), h('br'), 'Writing: ', h('b', write));
}

/* ── navigation ── */
function go(v, arg) {
  view = v;
  for (const b of document.querySelectorAll('#nav button')) b.classList.toggle('on', b.dataset.view === (v === 'meeting' ? 'meetings' : v));
  content.scrollTop = 0;
  content.innerHTML = '';
  ({ meetings, meeting: detail, dictation, templates: templatesView, models, settings: settingsView })[v](arg);
}
document.getElementById('nav').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) go(b.dataset.view); });
document.getElementById('startBtn').addEventListener('click', async () => {
  const r = await api.meeting.start({});
  if (!r.ok) toast(r.message || 'Couldn’t start', true);
});
api.home.onNavigate((arg) => {
  if (!arg) return;
  if (arg.view === 'meeting') go('meeting', arg.id);
  else go(arg.view, arg);
  if (arg.message) toast(arg.message, true);
});
api.meetings.onChange(() => { if (view === 'meetings') go('meetings'); });
api.settings.onChange((s) => { S = s; renderChip(); });

/* ── Meetings ── */
async function meetings() {
  const page = h('div.page');
  const ready = engineReady('hear', S.hear) && engineReady('write', S.write);
  page.append(h('div.page-head', h('div.grow', h('h1', 'Meetings'), h('p', 'Every meeting is a folder of plain files on this computer.')),
    h('input.search', { type: 'search', placeholder: 'Search notes and transcripts', oninput: debounce((e) => fill(e.target.value), 250) })));
  if (!ready) page.append(welcome());
  const list = h('div.list');
  page.append(list);
  content.append(page);
  async function fill(q) {
    const items = await api.meetings.list(q);
    list.innerHTML = '';
    if (!items.length) {
      list.append(h('div.empty-list', q ? 'Nothing matches “' + q + '”.' : h('div', h('b', 'No meetings yet.'), h('p', 'Start one from the button on the left, from the menu bar, or with ', h('kbd', S.hotkeys.panel.replace('CommandOrControl', S.platform === 'darwin' ? '⌘' : 'Ctrl').replace(/\+/g, ' ')), '. The panel sits beside your call; nothing joins the meeting.'))));
      return;
    }
    for (const m of items) {
      list.append(h('div.mtg', { onclick: () => go('meeting', m.id) },
        h('div.t', m.title || 'Meeting'), h('div.d', fmtDate(m.started), m.duration ? ' · ' + fmtDur(m.duration) : ''),
        h('div.p', m.hasNotes ? m.preview || 'Notes ready' : 'No notes written yet')));
    }
  }
  fill('');
}
function welcome() {
  return h('div.welcome',
    h('h2', 'Welcome to Cocoon Notes'),
    h('p', 'AI meeting notes that sit beside your call instead of joining it, and dictation that types anywhere. In Sinhala, Tamil, English, Singlish and Tanglish.'),
    h('div.steps',
      h('div.step', h('b', '1 · CHOOSE YOUR MODELS'), 'Free with a Cocoon email code, your own Claude, Gemini or OpenAI key, or fully on this computer.', h('button.btn.green.sm', { onclick: () => go('models') }, 'Set up models')),
      h('div.step', h('b', '2 · ALLOW ACCESS'), 'The microphone, and on a Mac the screen and system audio permission, so it can hear the call.', h('button.btn.sm', { onclick: () => go('settings', { focus: 'perms' }) }, 'Check permissions')),
      h('div.step', h('b', '3 · TRY DICTATION'), h('span', 'Hold ', h('kbd', S.platform === 'darwin' ? 'Right ⌥' : 'Right Ctrl'), ' and talk in any app. Let go and the words appear.'), h('button.btn.sm', { onclick: () => go('dictation') }, 'Dictation'))));
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

/* ── one meeting ── */
async function detail(id) {
  const m = await api.meeting.get(id);
  let notes = m.notes || '';
  const page = h('div.page');
  const title = h('input.detail-title.grow', { value: m.title || '', placeholder: 'Untitled meeting', onchange: (e) => api.meeting.update({ id, patch: { title: e.target.value.trim() } }) });
  page.append(
    h('div.detail-head', h('button.btn.ghost.sm', { onclick: () => go('meetings') }, '← Meetings'), h('div.grow'),
      h('button.btn.ghost.sm', { onclick: () => api.meeting.reveal(id) }, 'Show files'),
      h('button.btn.ghost.sm.danger', { onclick: async () => { if (confirm('Move this meeting to the Trash?')) { await api.meeting.remove(id); go('meetings'); } } }, 'Delete')),
    title,
    h('div.row', { style: 'gap:6px;margin-top:6px;flex-wrap:wrap' }, h('span.hint', fmtDate(m.started) + (m.duration ? ' · ' + fmtDur(m.duration) : '')),
      m.lang ? h('span.tag', LANGS[m.lang] || m.lang) : null, m.engine ? h('span.tag.green', 'Notes: ' + m.engine) : null,
      m.shots.length ? h('span.tag.violet', m.shots.length + ' screenshot' + (m.shots.length > 1 ? 's' : '')) : null));
  const tabs = h('div.subtabs');
  const body = h('div');
  const show = (name) => {
    for (const b of tabs.children) b.classList.toggle('on', b.dataset.t === name);
    body.innerHTML = '';
    if (name === 'notes') body.append(notesPane());
    if (name === 'transcript') body.append(transcriptPane());
    if (name === 'mine') body.append(h('div.notes', m.myNotes ? h('div', { html: window.NotesKit.toHtml(m.myNotes) }) : h('p.hint', 'You didn’t type notes in this meeting.')));
    if (name === 'shots') body.append(shotsPane());
  };
  for (const [t, label] of [['notes', 'Notes'], ['transcript', 'Transcript'], ['mine', 'My notes'], ['shots', 'Screenshots']]) tabs.append(h('button', { 'data-t': t, onclick: () => show(t) }, label));
  page.append(tabs, body);
  content.append(page);
  show('notes');

  function notesPane() {
    const box = h('div');
    const tplSel = templateSelect(m.template || S.template);
    const view = h('div.notes');
    const edit = h('textarea.hidden', { style: 'min-height:420px;font-family:var(--mono);font-size:12.5px' });
    const writeBtn = h('button.btn.primary.sm', { onclick: write }, notes ? 'Rewrite' : 'Write notes');
    const editBtn = h('button.btn.ghost.sm', { onclick: toggleEdit }, 'Edit');
    const actions = [
      h('button.btn.sm', { onclick: copy }, 'Copy'),
      h('button.btn.sm', { onclick: docx }, 'Word'),
      h('button.btn.sm', { onclick: () => api.file.save({ name: fname('md'), data: notes, filters: [{ name: 'Markdown', extensions: ['md'] }] }) }, 'Markdown'),
      editBtn,
    ];
    box.append(h('div.toolbar', tplSel, writeBtn, h('div.grow'), actions), view, edit, askBox());
    const render = () => {
      view.innerHTML = notes ? window.NotesKit.toHtml(notes) : '';
      if (!notes) view.append(h('p.hint', m.transcript.trim() ? 'No notes yet. Pick a template and write them.' : 'Nothing was transcribed in this meeting.'));
      actions.forEach((a) => (a.disabled = !notes));
    };
    render();
    async function write() {
      writeBtn.disabled = true;
      view.innerHTML = '';
      view.append(h('p.hint', h('span.spin'), ' Writing your notes…'));
      const r = await api.meeting.notes({ id, template: tplSel.value });
      writeBtn.disabled = false;
      if (!r.ok) { toast(r.message || 'Couldn’t write the notes', true); render(); return; }
      notes = r.notes; writeBtn.textContent = 'Rewrite'; render();
    }
    async function toggleEdit() {
      if (edit.classList.contains('hidden')) { edit.value = notes; edit.classList.remove('hidden'); view.classList.add('hidden'); editBtn.textContent = 'Done'; edit.focus(); }
      else { notes = edit.value; await api.meeting.saveNotes({ id, text: notes }); edit.classList.add('hidden'); view.classList.remove('hidden'); editBtn.textContent = 'Edit'; render(); }
    }
    async function copy() {
      const html = window.NotesKit.toHtml(notes);
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([notes], { type: 'text/plain' }) })]);
      toast('Copied. Paste into Word, Notion, Gmail or WhatsApp');
    }
    async function docx() {
      const blob = window.NotesKit.toDocx(notes, { footer: 'Written with Cocoon Notes · mycocoon.life' });
      await api.file.save({ name: fname('docx'), data: new Uint8Array(await blob.arrayBuffer()), filters: [{ name: 'Word', extensions: ['docx'] }] });
    }
    return box;
  }
  function fname(ext) { return (title.value || 'Meeting notes').replace(/[\\/:*?"<>|]+/g, ' ').trim() + ' ' + (m.started || '').slice(0, 10) + '.' + ext; }
  function transcriptPane() {
    const pre = h('div.transcript-view');
    const lines = m.transcript.split('\n').filter(Boolean);
    if (!lines.length) pre.append(h('p.hint', 'No transcript.'));
    for (const l of lines) {
      const x = l.match(/^\[(\d+:\d+)\]\s+(Me|Them):\s?(.*)$/);
      if (!x) { pre.append(l, '\n'); continue; }
      pre.append(h('span.ts', x[1] + '  '), h('span.' + x[2].toLowerCase(), x[2] + ': '), x[3], '\n');
    }
    return h('div', h('div.toolbar', h('button.btn.sm', { onclick: () => api.file.save({ name: fname('txt').replace('.txt', ' transcript.txt'), data: m.transcript, filters: [{ name: 'Text', extensions: ['txt'] }] }) }, 'Save transcript')), pre);
  }
  function shotsPane() {
    if (!m.shots.length) return h('p.hint', 'No screenshots in this meeting.');
    const g = h('div.shots-grid');
    m.shots.forEach((s, i) => {
      const cb = h('input', { type: 'checkbox', checked: s.use !== false, onchange: (e) => api.meeting.shotUse({ id, index: i, use: e.target.checked }) });
      g.append(h('figure', h('img', { src: s.url, loading: 'lazy' }), h('figcaption', String(Math.floor(s.t / 60)).padStart(2, '0') + ':' + String(s.t % 60).padStart(2, '0'), h('label.row', { style: 'gap:4px' }, cb, 'Use in notes'))));
    });
    return g;
  }
  function askBox() {
    const out = h('div');
    const input = h('input.grow', { placeholder: 'Ask about this meeting: “What did Nimal agree to?”' });
    const form = h('form.askbox', { onsubmit: async (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (!q) return;
      input.value = '';
      const a = h('div.answer', h('b', q), h('br'), h('span.spin'));
      out.prepend(a);
      const r = await api.meeting.ask({ id, question: q });
      a.lastChild.remove();
      a.append(r.ok ? r.answer : (r.message || 'Couldn’t answer that.'));
    } }, input, h('button.btn.primary.sm', { type: 'submit' }, 'Ask'));
    return h('div', h('h2.section', 'Ask this meeting'), form, out);
  }
}
function templateSelect(selected) {
  const sel = h('select');
  const groups = [['Templates', templates.filter((t) => t.builtIn)], ['My templates', templates.filter((t) => !t.builtIn)]];
  for (const [label, items] of groups) if (items.length) sel.append(h('optgroup', { label }, items.map((t) => h('option', { value: t.id }, t.name))));
  sel.value = templates.some((t) => t.id === selected) ? selected : 'general';
  return sel;
}

/* ── Dictation ── */
async function dictation() {
  const d = S.dictation;
  const mac = S.platform === 'darwin';
  const perms = await api.perms.get();
  const holdName = { RightAlt: mac ? 'Right Option ⌥' : 'Right Alt', RightCtrl: 'Right Ctrl', RightCmd: 'Right Command ⌘', RightShift: 'Right Shift', F13: 'F13' };
  const short = (acc) => acc.replace('CommandOrControl', mac ? '⌘' : 'Ctrl').replace('Shift', mac ? '⇧' : 'Shift').replace(/\+/g, ' ');
  const page = h('div.page');
  const setD = (patch) => save({ dictation: patch });
  page.append(h('div.page-head', h('div.grow', h('h1', 'Dictation'), h('p', 'Talk instead of typing, in any app. Your words are cleaned up (no ums, fixed punctuation, your self-corrections applied) and typed where your cursor is.')), toggle(d.enabled, (v) => setD({ enabled: v }))));
  if (mac && !perms.accessibility) page.append(h('div.warn', 'To type for you and to hear the dictation key, Cocoon Notes needs Accessibility access. ', h('button.btn.sm', { onclick: () => api.perms.ask('accessibility') }, 'Allow in System Settings')));
  if (!S.hookAvailable) page.append(h('div.warn', 'Hold-to-talk isn’t available on this computer. Use the shortcut below to start and stop.'));
  page.append(h('div.keys-explain',
    h('div.card', h('b', 'Hold to talk'), h('span.hint', h('span', 'Hold ', h('kbd', holdName[d.holdKey] || d.holdKey), ', speak, let go. The text appears where you were typing.'))),
    h('div.card', h('b', 'Hands-free'), h('span.hint', 'Double-tap the key, or press ', h('kbd', short(d.toggleShortcut)), '. Tap again to finish. ', h('kbd', 'Esc'), ' cancels.')),
    h('div.card', h('b', 'Edit with your voice'), h('span.hint', 'Select text, press ', h('kbd', short(d.editShortcut)), ' and say what to do: “make it more polite”, “translate to Sinhala”, “turn into bullets”.'))));
  const card = h('div.card', { style: 'margin-top:16px' },
    setrow('Talk key', 'The key you hold down to dictate.', select(d.holdKey, holdName, (v) => setD({ holdKey: v }))),
    setrow('Start/stop shortcut', 'Works everywhere, even without the talk key.', h('input', { type: 'text', value: d.toggleShortcut, onchange: (e) => setD({ toggleShortcut: e.target.value.trim() }) })),
    setrow('Edit shortcut', 'Speak an instruction to change the selected text.', h('input', { type: 'text', value: d.editShortcut, onchange: (e) => setD({ editShortcut: e.target.value.trim() }) })),
    setrow('Language you speak', 'Mixed handles Sinhala, Tamil and English in one sentence.', select(d.lang, { auto: 'Same as meetings', ...LANGS }, (v) => setD({ lang: v }))),
    setrow('Write it as', 'For Singlish and Tanglish, choose how it’s typed.', select(d.script, { native: 'Each word in its own script', roman: 'English letters (Singlish / Tanglish)', english: 'Translate everything to English' }, (v) => setD({ script: v }))),
    setrow('Style', 'Automatic picks by app: Slack and WhatsApp get a message, Mail gets an email.', select(d.style, { auto: 'Automatic, by app', clean: 'Clean text', message: 'Chat message', email: 'Email', notes: 'Bullet notes' }, (v) => setD({ style: v }))),
    setrow('Keep a history', 'The last 200 dictations, on this computer only.', toggle(d.history, (v) => setD({ history: v }))));
  page.append(card);
  page.append(h('h2.section', 'Snippets'), h('p.hint', 'Say the phrase on the left and the text on the right is typed. One per line.'),
    h('textarea', { rows: 4, placeholder: 'my email => name@company.lk\nbank details => Account 1234, Commercial Bank, Colombo 03', value: d.snippets, onchange: (e) => setD({ snippets: e.target.value }) }));
  page.append(h('h2.section', 'Try it'), h('textarea', { rows: 3, placeholder: 'Click here, then hold the talk key and speak.' }));
  const hist = h('div.history');
  const drawHist = (items) => {
    hist.innerHTML = '';
    if (!items || !items.length) { hist.append(h('p.hint', 'Nothing yet.')); return; }
    for (const it of items.slice(0, 30)) hist.append(h('div.h', h('div', it.text, h('br'), h('small', new Date(it.at).toLocaleString() + (it.app ? ' · ' + it.app : '') + (it.mode === 'edit' ? ' · edit' : '') + ' · ' + (it.ms / 1000).toFixed(1) + ' s')),
      h('button.btn.ghost.sm', { onclick: () => { navigator.clipboard.writeText(it.text); toast('Copied'); } }, 'Copy')));
  };
  drawHist(S.dictHistory);
  api.dict.onHistory((items) => view === 'dictation' && drawHist(items));
  page.append(h('h2.section', 'History'), hist);
  content.append(page);
}

/* ── Templates ── */
async function templatesView() {
  templates = await api.templates.list();
  const page = h('div.page');
  page.append(h('div.page-head', h('div.grow', h('h1', 'Templates'), h('p', 'Notes come out in exactly the shape you choose: the headings, tables and checkboxes of the template, filled from the meeting.'))));
  page.append(setrow('Default template', 'Used when a meeting starts. You can change it on each meeting.', select(S.template, Object.fromEntries(templates.map((t) => [t.id, t.name])), (v) => save({ template: v }))));
  page.append(h('h2.section', 'Add your own'));
  const name = h('input', { type: 'text', placeholder: 'Template name, e.g. Board meeting' });
  const text = h('textarea', { rows: 9, placeholder: '# [Meeting title]\n**Date:** [date]\n\n## Decisions\n- [decision]\n\n## Actions\n| Action | Owner | Due |\n|---|---|---|\n| [action] | [name] | [date] |' });
  const file = h('input', { type: 'file', accept: '.docx,.dotx,.md,.txt', class: 'hidden', onchange: async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try { text.value = await window.NotesKit.readTemplate(f); if (!name.value) name.value = f.name.replace(/\.[^.]+$/, ''); toast('Read ' + f.name); }
    catch (err) { toast(err.message, true); }
    e.target.value = '';
  } });
  page.append(h('div.card', h('p.hint', { style: 'margin-bottom:10px' }, 'Upload a Word file (.docx), a Markdown or a text file with the headings and layout you want, or paste it. Anything in [square brackets], {{braces}} or ____ is treated as a blank to fill.'),
    h('label.field', h('span', 'Name'), name), h('label.field', h('span', 'Template'), text),
    h('div.row', h('button.btn.sm', { onclick: () => file.click() }, 'Upload .docx / .md / .txt'), file, h('div.grow'),
      h('button.btn.primary.sm', { onclick: async () => {
        const t = text.value.trim().slice(0, 6000);
        if (!t || !name.value.trim()) { toast('Give it a name and some content', true); return; }
        const id = 'my-' + Date.now().toString(36);
        await save({ customTemplates: [...(S.customTemplates || []), { id, name: name.value.trim().slice(0, 60), text: t }] });
        toast('Template saved'); go('templates');
      } }, 'Save template'))));
  const mine = templates.filter((t) => !t.builtIn);
  if (mine.length) {
    page.append(h('h2.section', 'My templates'));
    const l = h('div.list');
    for (const t of mine) l.append(tplRow(t, true));
    page.append(l);
  }
  page.append(h('h2.section', 'Built in'));
  const l2 = h('div.list');
  for (const t of templates.filter((x) => x.builtIn)) l2.append(tplRow(t, false));
  page.append(l2);
  content.append(page);
  function tplRow(t, removable) {
    const row = h('div.tpl', h('div', h('b', t.name), t.blurb ? h('div.hint', t.blurb) : null),
      h('div.row', h('button.btn.ghost.sm', { onclick: () => row.classList.toggle('open') }, 'Preview'),
        removable ? h('button.btn.ghost.sm', { onclick: async () => { await save({ customTemplates: S.customTemplates.filter((x) => x.id !== t.id), template: S.template === t.id ? 'general' : S.template }); go('templates'); } }, 'Delete') : null),
      h('pre', t.skeleton));
    return row;
  }
}

/* ── Models ── */
async function models(arg) {
  const page = h('div.page');
  page.append(h('div.page-head', h('div.grow', h('h1', 'Models'), h('p', 'Pick what hears the meeting and what writes the notes. Mix them freely: hear with Cocoon Cloud and write with your own Claude, or keep everything on this computer.'))));
  if (arg && arg.message) page.append(h('div.warn', arg.message));
  page.append(h('h2.section', 'Hearing (speech to text)'));
  page.append(choices('hear', HEAR, (id) => {
    if (id === 'gemini') return select(S.geminiHear, GEM_HEAR, (v) => save({ geminiHear: v }));
    if (id === 'openai') return select(S.openaiHear, { 'gpt-transcribe': 'gpt-transcribe' }, (v) => save({ openaiHear: v }));
    if (id === 'local') return whisperList();
    if (id === 'cocoon' && S.hear === 'cocoon') return select(S.geminiHear === 'gemini-transcribe-1' ? 'gemini-transcribe-1' : 'auto', { auto: 'Automatic (best model per language)', 'gemini-transcribe-1': 'Prefer Gemini Transcribe 1' }, (v) => save({ geminiHear: v }));
    return null;
  }));
  page.append(h('div.ok-box', 'Sinhala and Tamil: Gemini (through Cocoon Cloud or your own key) is clearly the best today. Gemini Transcribe 1 is used for English only, because Google’s list of its languages doesn’t include Sinhala or Tamil yet.'));
  page.append(h('h2.section', 'Writing (notes, dictation clean-up, questions)'));
  page.append(choices('write', WRITE, (id) => {
    if (id === 'claude') return h('div', { style: 'display:grid;gap:6px' }, select(S.claudeModel, CLAUDE, (v) => save({ claudeModel: v })),
      h('span.hint', 'If Opus or Sonnet declines a request, Anthropic’s server-side fallback answers with its recommended model in the same call. Dictation clean-up uses Haiku 5.5 for speed.'));
    if (id === 'gemini') return select(S.geminiWrite, GEM_WRITE, (v) => save({ geminiWrite: v }));
    if (id === 'openai') return select(S.openaiModel, OPENAI, (v) => save({ openaiModel: v }));
    if (id === 'local') return ollamaPanel();
    return null;
  }));
  content.append(page);

  function choices(kind, defs, sub) {
    const g = h('div.grid2');
    for (const [id, e] of Object.entries(defs)) {
      const on = S[kind] === id;
      const ready = engineReady(kind, id);
      const needs = !ready && e.key ? h('span.tag.amber', e.key === 'cocoonCode' ? 'Needs your Cocoon code' : 'Needs a key') : ready && e.key ? h('span.tag.green', 'Ready') : null;
      const c = h('div.choice' + (on ? '.on' : ''), { onclick: async (ev) => { if (ev.target.closest('.sub')) return; await save({ [kind]: id }); go('models'); } },
        h('b', e.name), h('span.hint', e.blurb), h('div.row', needs, !ready && e.key ? h('button.btn.ghost.sm', { onclick: (ev) => { ev.stopPropagation(); go('settings', { focus: e.key === 'cocoonCode' ? 'account' : 'keys' }); } }, e.key === 'cocoonCode' ? 'Get a free code →' : 'Add key →') : null));
      const s = on ? sub(id) : null;
      if (s) c.append(h('div.sub', s));
      g.append(c);
    }
    return g;
  }
  function whisperList() {
    const box = h('div');
    const have = new Set(S.whisperDownloaded || []);
    for (const w of WHISPER) {
      const bar = h('div.progress.hidden', h('i'));
      const status = h('span.hint');
      const use = have.has(w.id)
        ? (S.whisperModel === w.id ? h('span.tag.green', 'In use') : h('button.btn.sm', { onclick: async () => { await save({ whisperModel: w.id }); go('models'); } }, 'Use'))
        : h('button.btn.sm', { onclick: async (e) => {
          e.target.disabled = true; bar.classList.remove('hidden'); status.textContent = 'Downloading…';
          const r = await api.models.whisperDownload(w.id);
          if (r.ok) { await save({ whisperModel: w.id }); toast(w.name + ' is ready'); go('models'); } else { status.textContent = r.message; e.target.disabled = false; }
        } }, 'Download ' + w.size);
      box.append(h('div.model-row', { 'data-model': w.id }, h('div', h('b', w.name), h('div.hint', w.note), status), use, bar));
    }
    return box;
  }
  function ollamaPanel() {
    const box = h('div', { style: 'display:grid;gap:8px' });
    const base = h('input', { type: 'text', value: S.localBase, onchange: (e) => save({ localBase: e.target.value.trim() }) });
    const model = h('input', { type: 'text', value: S.localModel, onchange: (e) => save({ localModel: e.target.value.trim() }) });
    const status = h('div.hint', 'Checking for Ollama…');
    const list = h('div');
    box.append(h('label.field', h('span', 'Server (Ollama: localhost:11434/v1, LM Studio: localhost:1234/v1)'), base), h('label.field', h('span', 'Model'), model), status, list);
    api.models.ollamaStatus().then((st) => {
      status.innerHTML = '';
      if (!st.running) { status.append('Ollama isn’t running. ', h('a', { href: 'https://ollama.com/download', target: '_blank' }, 'Install Ollama'), ' (free), open it, then come back. LM Studio works too.'); return; }
      status.append('Ollama is running with ' + st.models.length + ' model' + (st.models.length === 1 ? '' : 's') + '.');
      const installed = new Set(st.models.map((m) => m.name));
      for (const p of OLLAMA_PICKS) {
        const bar = h('div.progress.hidden', h('i'));
        const has = installed.has(p.id) || installed.has(p.id + ':latest');
        const btn = has
          ? (S.localModel === p.id ? h('span.tag.green', 'In use') : h('button.btn.sm', { onclick: async () => { await save({ localModel: p.id }); go('models'); } }, 'Use'))
          : h('button.btn.sm', { onclick: async (e) => {
            e.target.disabled = true; bar.classList.remove('hidden');
            const r = await api.models.ollamaPull(p.id);
            if (r.ok) { await save({ localModel: p.id }); toast(p.name + ' is ready'); go('models'); } else { toast(r.message, true); e.target.disabled = false; }
          } }, 'Download ' + p.size);
        list.append(h('div.model-row', { 'data-model': p.id }, h('div', h('b', p.name), h('div.hint', p.note)), btn, bar));
      }
    });
    return box;
  }
}
api.models.onProgress((p) => {
  const row = document.querySelector('.model-row[data-model="' + CSS.escape(p.model) + '"]');
  if (!row) return;
  const bar = row.querySelector('.progress');
  bar && bar.classList.remove('hidden');
  const pct = p.total ? Math.round((p.loaded / p.total) * 100) : p.progress ? Math.round(p.progress) : 0;
  if (bar) bar.firstChild.style.width = pct + '%';
  const st = row.querySelector('.hint + .hint, .hint:last-child');
  if (p.status === 'error') toast(p.error || 'Download failed', true);
});

/* ── Settings ── */
async function settingsView(arg) {
  K = await api.keys.status();
  const perms = await api.perms.get();
  const mac = S.platform === 'darwin';
  const page = h('div.page');
  page.append(h('div.page-head', h('div.grow', h('h1', 'Settings'), h('p', 'Everything here stays on this computer. API keys are encrypted with your ' + (mac ? 'Mac’s keychain' : 'Windows account') + '.'))));

  /* Cocoon account */
  const email = h('input', { type: 'email', value: S.cocoonEmail, placeholder: 'you@company.lk' });
  const code = h('input', { type: 'password', placeholder: K.cocoonCode ? 'Saved ' + K.cocoonCode : '6-digit code', autocomplete: 'off' });
  const accMsg = h('div.hint');
  const account = h('div.card#account',
    h('div.eyebrow', 'Cocoon Cloud: free'), h('p.hint', { style: 'margin:6px 0 12px' }, 'Free meeting notes and dictation on Cocoon’s servers, with Gemini for Sinhala and Tamil. A few meetings a day; add your own key for unlimited use.'),
    h('div.grid2', h('label.field', h('span', 'Email'), email), h('label.field', h('span', 'Code'), code)),
    h('div.row', h('button.btn.sm', { onclick: async () => {
      if (!email.value.includes('@')) { toast('Enter your email', true); return; }
      const r = await api.account.signup({ email: email.value }).catch((e) => ({ ok: false, message: e.message }));
      accMsg.textContent = r.ok ? 'Code sent. Check your inbox (and spam).' : (r.message || 'Couldn’t send a code.');
    } }, 'Email me a code'), h('button.btn.primary.sm', { onclick: async () => {
      if (!code.value.trim() && !K.cocoonCode) { toast('Enter the code from the email', true); return; }
      const r = await api.account.verify({ email: email.value, code: code.value.trim() || undefined });
      if (r.ok) { K = await api.keys.status(); accMsg.textContent = 'Connected ✓ ' + (r.remaining != null ? r.remaining + ' free meetings left today.' : ''); code.value = ''; code.placeholder = 'Saved ' + K.cocoonCode; }
      else accMsg.textContent = r.message || 'That code wasn’t accepted.';
    } }, 'Connect'), accMsg));
  page.append(account);

  /* Keys */
  const keys = h('div.card#keys', h('div.eyebrow', 'Your own API keys'), h('p.hint', { style: 'margin:6px 0 8px' }, 'Bring your own key and use any model without Cocoon’s daily limits. You pay the provider directly. For a Gemini key, turn on billing in Google AI Studio: on the free tier Google may use what you send to improve its models.'));
  const KEYDEF = [
    ['anthropic', 'Claude (Anthropic)', 'https://platform.claude.com/settings/keys'],
    ['gemini', 'Gemini (Google)', 'https://aistudio.google.com/api-keys'],
    ['openai', 'OpenAI', 'https://platform.openai.com/api-keys'],
    ['elevenlabs', 'ElevenLabs', 'https://elevenlabs.io/app/settings/api-keys'],
    ['local', 'Local server key (optional)', null],
  ];
  for (const [name, label, url] of KEYDEF) {
    const input = h('input', { type: 'password', placeholder: K[name] ? 'Saved ' + K[name] : 'Paste key', autocomplete: 'off' });
    const st = h('span.state', K[name] ? 'Saved' : '');
    keys.append(h('div.keyrow', h('div', h('div.name', label), url ? h('a.hint', { href: url, target: '_blank' }, 'Get a key') : null), input,
      h('button.btn.sm', { onclick: async () => {
        if (!input.value.trim()) return;
        K = await api.keys.set(name, input.value.trim()); input.value = ''; input.placeholder = 'Saved ' + K[name]; st.textContent = 'Testing…';
        const r = await api.keys.test(name); st.textContent = r.message;
      } }, 'Save'),
      h('button.btn.ghost.sm', { onclick: async () => { K = await api.keys.set(name, ''); input.placeholder = 'Paste key'; st.textContent = 'Removed'; } }, 'Remove'), st));
  }
  page.append(h('div', { style: 'height:14px' }), keys);

  /* Languages */
  page.append(h('h2.section', 'Languages'), h('div.card',
    setrow('Meetings are usually in', 'You can change it in the panel for each meeting.', select(S.lang, LANGS, (v) => save({ lang: v }))),
    setrow('Write Sinhala and Tamil speech as', 'In the transcript.', select(S.script, { native: 'Sinhala and Tamil script', roman: 'English letters (Singlish / Tanglish)' }, (v) => save({ script: v }))),
    setrow('Write the notes in', 'Notes can be in another language than the meeting.', select(S.notesLang, { en: 'English', si: 'Sinhala', ta: 'Tamil' }, (v) => save({ notesLang: v }))),
    h('label.field', { style: 'margin-top:10px' }, h('span', 'Names and words to spell right (for hearing, notes and dictation)'),
      h('textarea', { rows: 2, placeholder: 'Ruwani, Nimal Perera, Dialog, HNB, KPI, OKR', value: S.vocab, onchange: (e) => save({ vocab: e.target.value }) }))));

  /* Meetings */
  const folder = h('span.hint', S.meetingsDir);
  page.append(h('h2.section', 'Meetings'), h('div.card',
    setrow('Meetings folder', folder, h('div.row', h('button.btn.sm', { onclick: () => api.meetings.openFolder() }, 'Open'), h('button.btn.sm', { onclick: async () => { const p = await api.meetings.chooseFolder(); if (p) { folder.textContent = p; S.meetingsDir = p; } } }, 'Change'))),
    setrow('Offer to take notes when a Zoom call starts', 'A notification; nothing records until you say so.', toggle(S.detectMeetings, (v) => save({ detectMeetings: v }))),
    setrow('Screenshot when the shared screen changes', 'Slides and dashboards end up in the notes. Saved only in the meeting folder.', toggle(S.autoShots, (v) => save({ autoShots: v }))),
    setrow('Use screenshots when writing notes', 'They are sent to the writing model with the transcript.', toggle(S.includeShots, (v) => save({ includeShots: v }))),
    setrow('Hide the panel from screen sharing', 'Others never see your notes, even when you share your whole screen.', toggle(S.hideFromShare, (v) => save({ hideFromShare: v }))),
    setrow('Keep the panel on top', '', toggle(S.panelPinned, (v) => save({ panelPinned: v }))),
    setrow('Panel side', '', select(S.panelSide, { right: 'Right', left: 'Left' }, (v) => save({ panelSide: v }))),
    h('label.field', { style: 'margin-top:10px' }, h('span', 'Consent message (copied from the panel, to paste in the meeting chat)'),
      h('textarea', { rows: 2, value: S.consentText, onchange: (e) => save({ consentText: e.target.value }) })),
    h('p.hint', 'Recording laws differ by country. Tell people you’re taking notes, and get consent where it’s needed.')));

  /* Permissions */
  const pstate = (v) => v === 'granted' || v === true ? h('span.tag.green', 'Allowed') : h('span.tag.amber', 'Not allowed');
  const perm = h('div.card#perms',
    setrow('Microphone', 'Your side of the meeting, and dictation.', h('div.row', pstate(perms.mic), perms.mic !== 'granted' ? h('button.btn.sm', { onclick: async () => { await api.perms.ask('mic'); go('settings', { focus: 'perms' }); } }, 'Allow') : null)));
  if (mac) {
    perm.append(setrow('Screen & system audio recording', 'Hears the other side of the call, and takes screenshots. Nothing is recorded until you start a meeting.', h('div.row', pstate(perms.screen), perms.screen !== 'granted' ? h('button.btn.sm', { onclick: () => api.perms.ask('screen') }, 'Open setting') : null)));
    perm.append(setrow('Accessibility', 'Types your dictation and hears the talk key.', h('div.row', pstate(perms.accessibility), !perms.accessibility ? h('button.btn.sm', { onclick: () => api.perms.ask('accessibility') }, 'Allow') : null)));
  }
  page.append(h('h2.section', 'Permissions'), perm);

  /* Shortcuts and general */
  page.append(h('h2.section', 'General'), h('div.card',
    setrow('Start or show meeting notes', '', h('input', { type: 'text', value: S.hotkeys.panel, onchange: (e) => save({ hotkeys: { panel: e.target.value.trim() } }) })),
    setrow('Screenshot during a meeting', '', h('input', { type: 'text', value: S.hotkeys.screenshot, onchange: (e) => save({ hotkeys: { screenshot: e.target.value.trim() } }) })),
    setrow('Open at login', 'Starts quietly in the ' + (mac ? 'menu bar' : 'system tray') + ', ready for dictation.', toggle(S.launchAtLogin, (v) => save({ launchAtLogin: v })))));

  page.append(h('h2.section', 'Privacy'), h('div.card', h('p', { style: 'font-size:13.5px;line-height:1.6' },
    'No bot joins your meetings. Audio is sent in short clips to the hearing model you chose and is not stored by Cocoon; with a local model it never leaves this computer. Transcripts, notes and screenshots are saved only in your meetings folder. Cocoon Cloud keeps no copy of your meetings.')));
  page.append(h('h2.section', 'About'), h('div.card', h('p', h('b', 'Cocoon Notes ' + S.version), ' · Made by Cocoon in Sri Lanka · ', h('a', { href: 'https://mycocoon.life/notes-app', target: '_blank' }, 'mycocoon.life/notes-app')),
    h('p.hint', 'Open source under the MIT licence. The Cocoon name and logo are Cocoon’s trademarks.')));
  content.append(page);
  if (arg && arg.focus) { const el = document.getElementById(arg.focus); el && el.scrollIntoView({ block: 'start' }); }
}

/* ── boot ── */
(async () => {
  S = await api.settings.get();
  K = await api.keys.status();
  templates = await api.templates.list();
  if (S.platform !== 'darwin') document.body.classList.add('win');
  renderChip();
  go('meetings');
})();
