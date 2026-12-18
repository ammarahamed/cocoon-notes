/* The main window: meetings, dictation, templates, models, settings. */
import { HEAR_MODELS, WRITE_MODELS, TIERS, fitFor, pickWriter, pickHearer, hearModel, pickBackup } from '../shared/local-models.js';
import { LANG_NAMES, fillLangSelect } from './langs.js';
import { consentText, consentToSave, consentDefault, consentMode, spokenText, spokenToSave, spokenDefault, pickVoice, recordingMode } from '../shared/consent.js';
import * as More from './home-more.js';
import * as Imports from './home-import.js';
import * as Sketch from './home-sketch.js';
import * as Pictures from './home-pictures.js';
import * as Find from './home-find.js';
import * as Exports from './home-export.js';
import * as Cal from './home-calendar.js';
import { followLook, brandEl, cocoonMark, logoUrl, ACCENTS, THEMES, FONTS, SIZES, DEFAULT_LOOK, DEFAULT_DOCK, validColour } from './look.js';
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
const fmtDur = (s) => { if (!s) return ''; if (s < 3600) return Math.max(1, Math.round(s / 60)) + ' min'; const m = Math.round((s % 3600) / 60); return Math.floor(s / 3600) + ' h' + (m ? ' ' + m + ' min' : ''); };
const LANGS = LANG_NAMES;
const langSelect = (value, onchange, o = {}) => { const s = fillLangSelect(h('select'), { value, ...o }); s.addEventListener('change', () => onchange(s.value)); return s; };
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
  cocoon: { name: 'Cocoon Cloud', blurb: 'By request: ask in Settings and we email you a code. Words appear as people speak, with an extra careful pass for Sinhala and the mix.', key: 'cocoonCode' },
  gemini: { name: 'Gemini (your key)', blurb: 'Gemini Transcribe 1 for English, Gemini 4 for Sinhala, Tamil and the mix. Billed to your Google account.', key: 'gemini' },
  elevenlabs: { name: 'ElevenLabs Scribe v3 (your key)', blurb: 'Strong on accents and noisy rooms; supports Sinhala and Tamil.', key: 'elevenlabs' },
  openai: { name: 'OpenAI (your key)', blurb: 'gpt-transcribe. Good English; weaker on Sinhala and Tamil.', key: 'openai' },
  custom: { name: 'Any OpenAI-compatible service', blurb: 'Groq, Together, your company’s own server… anything with an OpenAI-style speech endpoint. Your key, billed by them.', key: 'custom' },
  local: { name: 'On this computer', blurb: 'Private and offline after one download: Whisper, or any open speech model from Hugging Face. Good English; rough on Sinhala and Tamil.', key: null },
};
const WRITE = {
  cocoon: { name: 'Cocoon Cloud', blurb: 'By request: ask in Settings and we email you a code.', key: 'cocoonCode' },
  roar: { name: 'Roar AI (your key)', blurb: 'Cocoon partner. One key for 200+ models: Claude, GPT, Gemini, DeepSeek and more, with servers in Colombo. You pay Roar AI.', key: 'roar' },
  claude: { name: 'Claude (your key)', blurb: 'The newest Claude Opus by default, or Fable, Sonnet or Haiku. The most careful notes and the best at following your template.', key: 'anthropic' },
  openrouter: { name: 'OpenRouter (your key)', blurb: 'One key for hundreds of models: Claude, Gemini, GPT, Llama, Mistral and more. You pay OpenRouter.', key: 'openrouter' },
  gemini: { name: 'Gemini (your key)', blurb: 'The newest Gemini by default, and it moves up when Google releases a new one. Strong on Sinhala and Tamil notes.', key: 'gemini' },
  openai: { name: 'ChatGPT models (your OpenAI key)', blurb: 'GPT-6.2 Sol by default, GPT-6.3 Astra for the hardest meetings, or the newest GPT as it comes out.', key: 'openai' },
  custom: { name: 'Any OpenAI-compatible service', blurb: 'Together, Groq, Mistral, Azure, your company’s own server… a web address, a model and a key.', key: 'custom' },
  local: { name: 'On this computer (Ollama or LM Studio)', blurb: 'Private and offline. Needs a recent Mac or a PC with a good graphics card.', key: null },
};
/* Services with one key for many models, picked from their own live list. */
const GATEWAY = {
  openrouter: { id: 'openrouter', who: 'OpenRouter', saveKey: 'openrouterModel', example: 'llama', browse: 'https://openrouter.ai/models', list: () => api.openrouter.models() },
  roar: { id: 'roar', who: 'Roar AI', saveKey: 'roarModel', example: 'deepseek', browse: 'https://roar-ai.com/models', list: () => api.roar.models() },
};
const CLAUDE = { 'claude-fable-5-2': 'Claude Fable 5.2 (most capable, slower, twice the price)', 'claude-opus-5-5': 'Claude Opus 5.5 (best everyday)', 'claude-sonnet-5-5': 'Claude Sonnet 5.5 (fast)', 'claude-haiku-5-5': 'Claude Haiku 5.5 (fastest, cheapest)' };
const GEM_WRITE = { 'gemini-4-carbon': 'Gemini 4 Carbon (most capable)', 'gemini-4-neon': 'Gemini 4 Neon', 'gemini-4-hydrogen': 'Gemini 4 Hydrogen (faster)', 'gemini-3.8-flash': 'Gemini 3.8 Flash (cheapest)' };
const GEM_HEAR = { auto: 'Automatic (Transcribe 1 for English, Gemini 4 for the rest)', 'gemini-transcribe-1': 'Gemini Transcribe 1 for everything', 'gemini-4-hydrogen': 'Gemini 4 Hydrogen for everything', 'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite (cheapest)' };
const OPENAI = { 'gpt-6.3-astra': 'GPT-6.3 Astra (most capable, four times the price of Sol)', 'gpt-6.2-sol': 'GPT-6.2 Sol (everyday)', 'gpt-6.1-terra': 'GPT-6.1 Terra (faster)', 'gpt-6-luna': 'GPT-6 Luna (cheapest)' };
/* What each "Newest" choice follows, and its pick on 15 Dec 2026. */
const pretty = (id) => String(id).replace(/ \(.*\)$/, '');
const NEWEST = {
  gemini: { saveKey: 'geminiWrite', known: GEM_WRITE, label: 'Gemini', who: 'Google', key: 'gemini', now: 'gemini-4-carbon', list: () => api.gemini.models(),
    name: (id) => GEM_WRITE[id] || id.replace(/^gemini-/, 'Gemini ').replace(/-/g, ' ').replace(/\b([a-z])/g, (c) => c.toUpperCase()) },
  openai: { saveKey: 'openaiModel', known: OPENAI, label: 'GPT', who: 'OpenAI', key: 'openai', now: 'gpt-6.3-astra', list: () => api.openai.models(),
    name: (id) => OPENAI[id] || id.replace(/^gpt-([\d.]+)-([a-z]+)$/, (m, v, k) => 'GPT-' + v + ' ' + k[0].toUpperCase() + k.slice(1)) },
  claude: { saveKey: 'claudeModel', known: CLAUDE, label: 'Claude', who: 'Anthropic', key: 'anthropic', now: 'claude-opus-5-5', list: () => api.claude.models(), moves: 'a newer Opus',
    name: (id) => CLAUDE[id] || id.replace(/^claude-([a-z]+)-(\d+)(?:-(\d+))?$/, (m, f, a, b) => 'Claude ' + f[0].toUpperCase() + f.slice(1) + ' ' + a + (b ? '.' + b : '')) },
};
function engineReady(kind, id) {
  const e = (kind === 'hear' ? HEAR : WRITE)[id];
  if (!e) return false;
  if (id === 'cocoon') return !!(S.cocoonEmail && K.cocoonCode);
  if (id === 'local') return kind === 'hear' ? (S.whisperDownloaded || []).includes(S.whisperModel) : true;
  if (id === 'custom') return !!(S.customBase && (kind === 'hear' ? S.customHearModel : S.customModel));
  if (id === 'openrouter') return !!(K.openrouter && S.openrouterModel);
  if (id === 'roar') return !!(K.roar && S.roarModel);
  return !!K[e.key];
}
const CHIP_ICON = {
  cloud: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18h10.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.3 9.6 4.3 4.3 0 0 0 7 18z"/></svg>',
  local: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/></svg>',
  key: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="14" r="4"/><path d="M11 11l8-8M16 6l2 2M14 8l2 2"/></svg>',
};
function renderChip() {
  const short = (n) => String(n).replace(' (your key)', '').replace(/^Any OpenAI-compatible service$/, 'Your own service');
  const hear = short(HEAR[S.hear] ? HEAR[S.hear].name : S.hear);
  const nw = NEWEST[S.write];
  const chosen = nw && S[nw.saveKey];
  const write = nw ? (chosen === 'newest' || !chosen ? 'Newest ' + nw.label : pretty(nw.name(chosen))) : S.write === 'openrouter' && S.openrouterModel ? 'OpenRouter · ' + S.openrouterModel.split('/').pop() : S.write === 'roar' && S.roarModel ? 'Roar AI · ' + S.roarModel.split('/').pop() : S.write === 'custom' && S.customModel ? S.customModel : WRITE[S.write] ? short(WRITE[S.write].name) : S.write;
  const chip = document.getElementById('engineChip');
  chip.innerHTML = '';
  const same = S.hear === S.write;
  const icon = S.hear === 'cocoon' ? 'cloud' : S.hear === 'local' ? 'local' : 'key';
  chip.append(h('span.ec-ic', { html: CHIP_ICON[icon] }),
    h('span.ec-t', h('b', same ? short(WRITE[S.write] ? WRITE[S.write].name : hear).replace(/ \(Ollama or LM Studio\)$/, '') : hear),
      h('span', same && S.write === 'cocoon' ? 'Transcription & notes' : same ? 'Hearing, and notes by ' + write : 'Hearing · notes by ' + write)));
  chip.title = 'Hearing: ' + hear + '\nWriting: ' + write + '\nClick to change';
}
/* ── navigation ── */
function go(v, arg) {
  view = v;
  const tab = { meeting: 'meetings', person: 'people', import: 'meetings', sketch: 'meetings' }[v] || v;
  for (const b of document.querySelectorAll('#nav button')) b.classList.toggle('on', b.dataset.view === tab);
  content.scrollTop = 0;
  content.innerHTML = '';
  ({ meetings, meeting: detail, import: Imports.whoView, sketch: Sketch.sketchView, people: More.peopleView, person: More.personView, map: More.mapView, dictation, templates: templatesView, models, settings: settingsView })[v](arg);
}
document.getElementById('nav').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) go(b.dataset.view); });
async function startMeeting() {
  const r = await api.meeting.start({});
  if (!r.ok) toast(r.message || 'Couldn’t start', true);
}
const engineChip = document.getElementById('engineChip');
engineChip.addEventListener('click', () => go('models'));
engineChip.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go('models'); } });
document.getElementById('builtMark').append(cocoonMark());
/* ⌘K / Ctrl+K: the search box of this page, or the meetings search. */
document.addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== 'k') return;
  e.preventDefault();
  let el = content.querySelector('[data-k]');
  if (!el) { go('meetings'); el = content.querySelector('[data-k]'); }
  if (el) { el.focus(); el.select && el.select(); }
});
api.home.onNavigate((arg) => {
  if (!arg) return;
  if (arg.view === 'meeting') go('meeting', arg.id);
  else if (arg.view === 'find-open') { if (arg.item) Find.open(arg.item); }
  else go(arg.view, arg);
  if (arg.message) toast(arg.message, true);
});
api.meetings.onChange(() => { if (view === 'meetings') go('meetings'); });
api.settings.onChange((s) => { S = s; renderChip(); showBrand(); });
/* A newer version: a small note above the engine chip, until Download or Later. */
function showUpdate(r) {
  let box = document.getElementById('updateBox');
  if (!r) { if (box) box.remove(); return; }
  if (!box) { box = h('div.update-box#updateBox'); document.getElementById('engineChip').before(box); }
  box.innerHTML = '';
  box.append(h('b', 'Cocoon Notes ' + r.latest + ' is ready'), h('span', 'You have ' + r.current + '.'),
    h('div.row', h('button.btn.green.sm', { onclick: () => api.updates.open() }, 'Download'), h('button.btn.ghost.sm', { onclick: () => api.updates.later() }, 'Later')));
}
api.updates.onAvailable(showUpdate);
api.updates.status().then(showUpdate);
function showBrand() { const t = document.querySelector('.side-top'); t.innerHTML = ''; t.append(brandEl(S.look)); }

/* ── Meetings ── */
const IC = {
  wave: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 12h.5M7 8.5v7M11 5v14M15 8.5v7M19 11v2"/></svg>',
  doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6l-1 6 3.5 3.5h-11L10 9z"/><path d="M12 12.5V21"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/></svg>',
  sort: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4v16M4.5 16.5 8 20l3.5-3.5M16 20V4M12.5 7.5 16 4l3.5 3.5"/></svg>',
};
const icon = (k) => h('span.ic', { html: IC[k] });
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
const sameDay = (a, b) => a.toDateString() === b.toDateString();
/* "Today · 16 Dec", "Yesterday · 15 Dec", "Mon · 14 Dec", "Fri 14 Nov 2025" */
function dayLabel(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return 'Undated';
  const now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
  const dm = d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  if (sameDay(d, now)) return 'Today · ' + dm;
  if (sameDay(d, y)) return 'Yesterday · ' + dm;
  if (now - d < 6 * 864e5 && now > d) return d.toLocaleDateString(undefined, { weekday: 'short' }) + ' · ' + dm;
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}
const timeOf = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };
/* "Antonio, Ayyash and you", "Caesar and 4 others" */
function whoLine(m) {
  const names = m.people || [];
  if (!names.length) return '';
  const all = m.you ? [...names, 'you'] : names.slice();
  const total = (m.peopleCount || names.length) + (m.you ? 1 : 0);
  if (total > 3) return names[0] + ' and ' + (total - 1) + ' others';
  return all.length === 1 ? all[0] : all.slice(0, -1).join(', ') + ' and ' + all[all.length - 1];
}

async function meetings(arg) {
  const page = h('div.page.meetings-page');
  const ready = engineReady('hear', S.hear) && engineReady('write', S.write);
  const imp = Imports.meetingsBar(page);
  /* Find: results as you type; Enter asks, and the answer shows its trace. */
  const found = h('div.find-box.hidden');
  const home = h('div');
  const showFound = (on) => { found.classList.toggle('hidden', !on); home.classList.toggle('hidden', on); };
  let asked = null;
  const finder = Find.bar({
    placeholder: 'Search meetings, people or notes',
    value: (arg && arg.q) || '',
    onResults: (res, q) => {
      found.innerHTML = '';
      if (asked && asked.q === q.trim()) found.append(asked.el);
      else found.append(h('button.find-ask', { onclick: () => ask(q.trim()) }, Find.isQuestion(q) ? [h('b', 'Ask: '), q.trim()] : [h('b', 'Sum up '), 'what your meetings say about “' + q.trim() + '”'], h('span.hint', ' · Enter')));
      found.append(Find.results(res, { q }));
      showFound(true);
    },
    onClear: () => { asked = null; found.innerHTML = ''; showFound(false); },
    onAsk: (q) => ask(q),
  });
  finder.setAttribute('data-k', '');
  finder.title = 'Find anything: a name, a company, a phrase… or ask a question and press Enter';
  function ask(q) {
    asked = { q, el: Find.answer(q) };
    found.querySelectorAll('.find-answer, .find-ask').forEach((x) => x.remove());
    found.prepend(asked.el);
    showFound(true);
  }
  page.append(h('div.page-head', h('h1.grow', { title: 'Every meeting is a folder of plain files on this computer. Drop a recording here to import it.' }, 'Meetings'),
    h('div.head-acts',
      h('button.icon-btn.boxed', { onclick: () => Exports.all(), title: 'Download every meeting in one zip, locked with a password if you like', 'aria-label': 'Download all meetings' }, icon('download')),
      imp.button,
      h('button.btn.green.start', { onclick: startMeeting }, icon('wave'), 'Start meeting'))));
  page.append(h('div.find-wrap', finder, h('kbd.k-hint', S.platform === 'darwin' ? '⌘ K' : 'Ctrl K')), found, home);
  home.append(imp.cards);
  if (!ready) home.append(welcome());
  permTip().then((el) => { if (el) home.prepend(el); });
  lockedTip().then((el) => { if (el) home.prepend(el); });
  backupTip().then((el) => { if (el) home.insertBefore(el, home.querySelector('.welcome') ? home.querySelector('.welcome').nextSibling : home.firstChild); });
  const coming = Cal.comingUp();
  home.append(coming.el, activity());
  const bar = h('div.list-bar');
  const list = h('div.mlist');
  home.append(bar, list);
  content.append(page);
  if (finder.value) finder.run();
  let items = [], filter = (arg && arg.filter) || 'all', newest = true;
  /* Meetings whose sound waits to be checked (Settings › Meetings › Delete the sound). */
  let toCheck = new Map();
  const loadToCheck = async () => { toCheck = new Map(((await api.sound.waiting().catch(() => [])) || []).map((w) => [w.id, w.until])); };
  /* The meeting being recorded right now sits at the top, with its clock
     running; a click brings its panel forward. */
  let live = null;
  const since = (ms) => { const s = Math.max(0, Math.floor((Date.now() - ms) / 1000)); const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60; return (hh ? hh + ':' + String(mm).padStart(2, '0') : String(mm)) + ':' + String(ss).padStart(2, '0'); };
  function liveRow(m) {
    const clock = h('span.live-clock', since(live.started));
    const open = () => api.meeting.start({}).then((r) => { if (r && r.ok === false) toast(r.message || 'Couldn’t open the panel', true); });
    return h('div.mrow.live', { tabindex: 0, title: 'Recording now. Click to bring the meeting panel forward.', onclick: open, onkeydown: (e) => { if (e.key === 'Enter') open(); } },
      h('div.mtile.live', h('i.rec-dot')),
      h('div.mmain', h('div.mt', m.title || live.title || 'Meeting'), h('div.ms', h('span.tag.red', 'Recording now'), ' ', clock)),
      h('div.mside', h('button.btn.sm', { onclick: (e) => { e.stopPropagation(); open(); } }, 'Open panel')));
  }
  function row(m) {
    if (live && m.id === live.id) return liveRow(m);
    const draft = !m.hasNotes;
    const needs = m.imported && m.imported.status === 'who';
    const stopped = m.imported && ['stopped', 'failed'].includes(m.imported.status);
    const checkBy = toCheck.get(m.id);
    const sub = needs ? [h('span.tag.violet', 'Needs names'), ' Say who each voice is to get the notes']
      : stopped ? [h('span.tag', 'Import stopped'), ' Open it to start again']
      : checkBy ? [h('span.tag.amber', { title: 'The sound is kept, locked, until you press Done checking on the meeting’s page, or until ' + new Date(checkBy).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }) }, 'To check'), ' ', draft ? 'No notes yet' : whoLine(m) || m.preview || 'Notes ready']
      : draft ? 'No notes yet' : whoLine(m) || m.preview || 'Notes ready';
    const pin = h('button.pin' + (m.pinned ? '.on' : ''), { title: m.pinned ? 'Unpin' : 'Pin it to the top of Pinned', 'aria-label': m.pinned ? 'Unpin' : 'Pin', 'aria-pressed': String(!!m.pinned),
      onclick: async (e) => {
        e.stopPropagation();
        m.pinned = !m.pinned;
        draw();
        await api.meeting.update({ id: m.id, patch: { pinned: m.pinned } }).catch(() => { toast('Couldn’t pin that meeting', true); });
      } }, icon('pin'));
    return h('div.mrow', { tabindex: 0, onclick: () => go('meeting', m.id), onkeydown: (e) => { if (e.key === 'Enter') go('meeting', m.id); } },
      h('div.mtile' + (draft ? '.draft' : ''), icon(draft ? 'doc' : 'wave')),
      h('div.mmain', h('div.mt', m.title || 'Meeting'), h('div.ms', sub)),
      h('div.mside',
        draft && !needs && !stopped ? h('span.badge-draft', 'Draft') : null,
        h('span.mtime', timeOf(m.started)),
        h('span.mdur', m.duration ? fmtDur(m.duration) : m.imported ? 'imported' : ''),
        pin));
  }
  function draw() {
    const pinned = items.filter((m) => m.pinned), drafts = items.filter((m) => !m.hasNotes && !(live && m.id === live.id));
    bar.innerHTML = '';
    const pill = (key, label, n) => h('button.fpill' + (filter === key ? '.on' : ''), { onclick: () => { filter = key; draw(); } }, label, n ? h('span', String(n)) : null);
    const checks = items.filter((m) => toCheck.has(m.id));
    bar.append(pill('all', 'All meetings', items.length), pill('pinned', 'Pinned', pinned.length), pill('drafts', 'Drafts', drafts.length),
      checks.length || filter === 'check' ? pill('check', 'To check', checks.length) : null, h('div.grow'),
      h('button.sort', { onclick: () => { newest = !newest; draw(); }, title: 'Change the order' }, icon('sort'), newest ? 'Newest first' : 'Oldest first'));
    bar.classList.toggle('hidden', !items.length);
    const shown = (filter === 'pinned' ? pinned : filter === 'drafts' ? drafts : filter === 'check' ? checks : items).slice()
      .sort((a, b) => (newest ? 1 : -1) * String(b.started).localeCompare(String(a.started)));
    list.innerHTML = '';
    if (!items.length) {
      list.append(h('div.empty-list', h('div', h('b', 'No meetings yet.'), h('p', 'Start one with Start meeting, from the menu bar, or with ', h('kbd', S.hotkeys.panel.replace('CommandOrControl', S.platform === 'darwin' ? '⌘' : 'Ctrl').replace(/\+/g, ' ')), '. The panel sits beside your call; nothing joins the meeting.'))));
      return;
    }
    if (!shown.length) {
      list.append(h('div.empty-list', filter === 'pinned' ? 'Nothing pinned yet. Pin a meeting to keep it here.' : 'No drafts: every meeting has its notes.'));
      return;
    }
    let day = null;
    const now = live && items.find((m) => m.id === live.id);
    if (now && filter === 'all') list.append(h('div.day-h.now', h('span', 'Now')), liveRow(now));
    for (const m of shown) {
      if (now && m.id === now.id) continue;
      const label = dayLabel(m.started);
      if (label !== day) { day = label; list.append(h('div.day-h', h('span', label))); }
      list.append(row(m));
    }
  }
  live = await api.meeting.current().catch(() => null);
  items = await api.meetings.list('');
  await loadToCheck();
  coming.setMeetings(items);
  draw();
  const offGone = api.sound.onGone(async () => { if (!page.isConnected) { offGone(); return; } await loadToCheck(); draw(); });
  /* A meeting starting or stopping redraws the list; the clock ticks. */
  const offState = api.meeting.onState(async () => {
    if (!page.isConnected) { offState(); return; }
    live = await api.meeting.current().catch(() => null);
    items = await api.meetings.list('');
    setTimeout(async () => { if (page.isConnected) { await loadToCheck(); draw(); } }, 400);   // the sound is handed over just after the stop
    draw();
  });
  const tick = setInterval(() => {
    if (!page.isConnected) { clearInterval(tick); return; }
    if (live) for (const c of page.querySelectorAll('.live-clock')) c.textContent = since(live.started);
  }, 1000);
}
/* This week at a glance; "View activity" opens the full numbers. */
function activity() {
  const box = h('div.activity.hidden');
  const full = h('div.act-full.hidden', More.statsStrip());
  (async () => {
    const d = await api.stats.dashboard().catch(() => null);
    if (!d || !d.total) return;
    box.classList.remove('hidden');
    const max = Math.max(1, ...d.days.map((x) => x.count));
    const spark = h('div.spark', { 'aria-hidden': 'true' }, d.days.slice(-14).map((x) => h('i' + (x.count ? '' : '.none'), { style: 'height:' + (x.count ? Math.max(25, Math.round((x.count / max) * 100)) : 14) + '%' })));
    const parts = [plural(d.week, 'meeting') + ' this week'];
    if (d.weekMinutes) parts.push((Math.round(d.weekMinutes / 6) / 10) + ' hours');
    if (d.streak) parts.push(d.streak + '-day streak');
    const more = h('button.act-more', { 'aria-expanded': 'false', onclick: () => {
      const open = full.classList.toggle('hidden') === false;
      more.setAttribute('aria-expanded', String(open));
      more.textContent = open ? 'Hide activity' : 'View activity ›';
    } }, 'View activity ›');
    box.append(h('div.act-row', spark, h('div.act-t', parts.join(' · ')), h('div.grow'), more), full);
  })();
  return box;
}
/* The talk key: preset names, or a key the person pressed (code:<n>). */
function holdNames() {
  const mac = S.platform === 'darwin';
  return { RightAlt: mac ? 'Right Option ⌥' : 'Right Alt', RightCtrl: 'Right Ctrl', RightCmd: mac ? 'Right Command ⌘' : 'Right Windows key', RightShift: 'Right Shift',
    LeftAlt: mac ? 'Left Option ⌥' : 'Left Alt', LeftCtrl: 'Left Ctrl', CapsLock: 'Caps Lock', F13: 'F13' };
}
function keyLabel(d = S.dictation) { return holdNames()[d.holdKey] || d.holdLabel || String(d.holdKey).replace(/^code:/, 'Key '); }
/* "Press a key": the next key pressed anywhere becomes the talk key. */
function pressKeyBtn(done, text = 'Press a key') {
  const b = h('button.btn.sm', { onclick: async () => {
    b.disabled = true; b.textContent = 'Press it now… (Esc cancels)';
    const r = await api.dict.recordKey();
    b.disabled = false; b.textContent = text;
    if (r && r.error) { toast(r.error, true); return; }
    if (!r || r.cancelled) return;
    const label = holdNames()[r.key] || String(r.name).replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/^Alt Right$/, 'Right Alt');
    await save({ dictation: { holdKey: r.key, holdLabel: label } });
    toast('Talk key: ' + keyLabel());
    done && done();
  } }, text);
  return b;
}

function welcome() {
  return h('div.welcome',
    h('h2', 'Welcome to Cocoon Notes'),
    h('p', 'AI meeting notes that sit beside your call instead of joining it, and dictation that types anywhere. In 35 languages, including Sinhala, Tamil, Singlish and Tanglish, even mixed mid-sentence.'),
    h('div.steps',
      h('div.step', h('b', '1 · CHOOSE YOUR MODELS'), 'Cocoon Cloud by request, your own Roar AI, Claude, OpenRouter, Gemini or OpenAI key, or fully on this computer.', h('button.btn.green.sm', { onclick: () => go('models') }, 'Set up models')),
      h('div.step', h('b', '2 · ALLOW ACCESS'), 'The microphone, and on a Mac the screen and system audio permission, so it can hear the call.', h('button.btn.sm', { onclick: () => go('settings', { focus: 'perms' }) }, 'Check permissions')),
      h('div.step', h('b', '3 · TRY DICTATION'), h('span', 'Hold ', h('kbd.talk-key', keyLabel()), ' and talk in any app. Let go and the words appear.'),
        h('div.row', { style: 'gap:8px' }, h('button.btn.sm', { onclick: () => go('dictation') }, 'Dictation'), pressKeyBtn(() => document.querySelectorAll('.talk-key').forEach((k) => { k.textContent = keyLabel(); }), 'Change key')))));
}
/* A permission that worked before is off now: on the Mac, an update of the
   (not yet Developer ID signed) app leaves the switch with the old version.
   One click clears it and asks again. Dismissed per version. */
async function permTip() {
  if (S.platform !== 'darwin' || S.permTipFor === S.version) return null;
  const p = await api.perms.get().catch(() => null);
  if (!p) return null;
  const sound = S.soundGranted && p.screen !== 'granted', typing = S.typingGranted && !p.accessibility;
  if (!sound && !typing) return null;
  const what = sound && typing ? 'the computer’s sound (the other side of your calls) and dictation typing are' : sound ? 'the computer’s sound (the other side of your calls) is' : 'dictation typing is';
  const fix = h('button.btn.green.sm', { onclick: async () => {
    fix.disabled = true;
    for (const k of [sound && 'screen', typing && 'accessibility'].filter(Boolean)) {
      const r = await api.perms.renew(k).catch(() => ({ ok: false }));
      if (!r.ok && !r.already) { toast(r.message || 'Couldn’t clear it: in System Settings, remove Cocoon Notes with − and add it again with +', true); api.perms.ask(k); }
    }
    card.querySelector('p').textContent = 'Now switch on Cocoon Notes in the window that opened. If macOS asks to Quit & Reopen, choose it, unless a meeting is recording: then pick Later and reopen the app after it.';
    fix.remove();
  } }, 'Fix it for me');
  const card = h('div.backup-tip.warn-tip',
    h('div', h('b', 'macOS switched off a permission after the update'),
      h('p', 'Right now ' + what + ' off. macOS keeps the switch for the old version until Cocoon Notes is signed with its developer certificate. Fix it for me clears the old switch so you only turn it on again.')),
    h('div.row', { style: 'gap:8px;align-items:center;flex-wrap:wrap' }, fix,
      h('button.btn.ghost.sm', { onclick: async () => { await save({ permTipFor: S.version }); card.remove(); } }, 'Not now')));
  return card;
}

/* Saved keys that are there but locked (store.js KeyLockedError): on a Mac
   the keychain trusts only the build that saved them, and every update of
   the not yet Developer ID signed app is a new build. Shown until they open,
   because nothing that needs them works meanwhile. */
function lockedSay(what) {
  const thing = { code: 'Your Cocoon Cloud code is', key: 'This key is', one: 'It’s', all: 'They’re' }[what];
  const it = what === 'all' ? 'them' : 'it';
  return S.platform === 'darwin'
    ? thing + ' still saved on this computer, but macOS is keeping ' + it + ' locked: it trusts only the version of Cocoon Notes that saved ' + it + ', and this is a new version. Reopen Cocoon Notes, and when macOS asks whether it may use “Cocoon Notes Safe Storage”, type your Mac password and click Always Allow.'
    : thing + ' still saved on this computer, but ' + (what === 'all' ? 'they' : 'it') + ' couldn’t be unlocked. Reopen Cocoon Notes; if ' + (what === 'all' ? 'they stay' : 'it stays') + ' locked, enter ' + it + ' again in Settings.';
}
function reopenBtn(msg) {
  const b = h('button.btn.green.sm', { onclick: async () => {
    b.disabled = true;
    const r = await api.keys.reopen().catch(() => ({ ok: false }));
    if (!r.ok) { b.disabled = false; if (msg) msg.textContent = r.message || 'Couldn’t reopen. Quit Cocoon Notes and open it again.'; else toast(r.message || 'Couldn’t reopen. Quit Cocoon Notes and open it again.', true); }
  } }, 'Reopen Cocoon Notes');
  return b;
}
async function lockedTip() {
  const k = await api.keys.status().catch(() => null);
  const names = (k && k.locked) || [];
  if (!names.length) return null;
  const NAMES = { cocoonCode: 'Cocoon Cloud', anthropic: 'Claude', gemini: 'Gemini', openai: 'OpenAI', elevenlabs: 'ElevenLabs', openrouter: 'OpenRouter', roar: 'Roar AI', exa: 'Exa', tavily: 'Tavily', firecrawl: 'Firecrawl', custom: 'your own service', local: 'your local server' };
  const list = names.map((n) => NAMES[n] || n);
  const which = list.length === 1 ? list[0] : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
  return h('div.backup-tip.warn-tip.locked-tip',
    h('div', h('b', (names.length === 1 ? 'Your ' + which + (names[0] === 'cocoonCode' ? ' code is' : ' key is') : 'Your keys for ' + which + ' are') + ' locked'),
      h('p', lockedSay(names.length === 1 ? 'one' : 'all'))),
    h('div.row', { style: 'gap:8px;align-items:center;flex-wrap:wrap' }, reopenBtn(),
      h('button.btn.ghost.sm', { onclick: () => go('settings') }, names.length === 1 ? 'Enter it again' : 'Enter them again')));
}

/* Suggested once, after setup: a backup offline model. If the internet
   drops in a meeting it hears on this computer, and the lines it heard are
   heard again by the usual model once the connection is back. */
async function backupTip() {
  if (S.backupTipDone || S.hear === 'local' || (S.whisperDownloaded || []).length) return null;
  const info = await api.models.sysInfo().catch(() => ({}));
  const m = pickBackup((info.totalMem || 0) / 2 ** 30, S.lang);
  if (!m) return null;
  const size = m.gb >= 1 ? m.gb.toFixed(1) + ' GB' : Math.round(m.gb * 1000) + ' MB';
  const state = h('span.hint');
  const files = {};
  const go = h('button.btn.green.sm', { onclick: async () => {
    go.disabled = later.disabled = true;
    state.textContent = 'Downloading…';
    const off = api.models.onProgress((p) => {
      if (p.kind !== 'whisper' || p.model !== m.id || !p.file) return;
      files[p.file] = [p.status === 'done' ? (files[p.file] || [0, 0])[1] : p.loaded || 0, p.total || (files[p.file] || [0, 0])[1]];
      const [a, b] = Object.values(files).reduce((s, [x, y]) => [s[0] + x, s[1] + y], [0, 0]);
      if (b) state.textContent = 'Downloading… ' + Math.min(99, Math.round((a / b) * 100)) + '%';
    });
    const r = await api.models.whisperDownload(m.id).catch((e) => ({ ok: false, message: String(e.message || e) }));
    off();
    if (r.ok) {
      await save({ backupTipDone: true, backupHear: m.id, offlineBackup: true });
      card.replaceWith(h('div.backup-tip.done', h('b', m.name + ' is ready as your backup. '), h('span', 'If the internet drops in a meeting, it takes over until you’re back online.')));
    } else { state.textContent = r.message || 'The download didn’t finish. Try again later from Models.'; go.disabled = later.disabled = false; }
  } }, 'Download ' + m.name + ' (' + size + ')');
  const later = h('button.btn.ghost.sm', { onclick: async () => { await save({ backupTipDone: true }); card.remove(); toast('You can add a backup any time in Models › Library'); } }, 'Not now');
  const card = h('div.backup-tip',
    h('div', h('b', 'Add a backup for when the internet drops'),
      h('p', 'Download a model that runs on this computer. If the Wi-Fi or mobile data drops during a meeting, it keeps transcribing, and those lines are heard again properly once you’re back online. ' + (m.langs === 'en' ? '' : 'Offline models are weaker on Sinhala, so it keeps the meeting going rather than matching Cocoon Cloud.'))),
    h('div.row', { style: 'gap:8px;align-items:center;flex-wrap:wrap' }, go, later, state));
  return card;
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

/* A meeting's consent record (panel-consent.js): a tag by the date, and
   what was said when you open it. */
const CONSENT_TAG = {
  agreed: ['green', 'Everyone agreed'], 'no-objection': ['green', 'Nobody objected'],
  'kept-going': ['amber', 'Kept going after a no'], objected: ['red', 'Someone may have said no'],
  listening: ['green', 'Nobody objected'], 'not-announced': ['amber', 'Not announced'], skipped: ['', 'Consent check skipped'],
  'no-recording': ['amber', 'Recording stopped after a no'],
};
const CONSENT_HOW = { spoken: 'Said out loud by Cocoon Notes', said: 'You said it', chat: 'Copied for the chat', told: 'You marked it as told' };
function consentRecord(c) {
  if (!c || !c.outcome || !CONSENT_TAG[c.outcome]) return { tag: null, box: '' };
  const [color, word] = CONSENT_TAG[c.outcome];
  const at = (t) => String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(Math.floor(t % 60)).padStart(2, '0');
  const a = c.announced;
  const box = h('div.consent-rec.hidden',
    h('p', a ? (CONSENT_HOW[a.how] || 'Announced') + ' at ' + at(a.t || 0) + (a.text ? ': “' + a.text + '”' : '.') : 'It wasn’t announced in the panel.'),
    (c.replies || []).length
      ? h('ul', (c.replies || []).map((r) => h('li', h('span.hint', at(r.t || 0) + ' '), h('b', (r.who || 'Someone') + ': '), '“' + r.text + '”', r.said === 'no' ? h('span.no', ' sounded like no') : r.said === 'yes' ? h('span.yes', ' sounded like yes') : null)))
      : a ? h('p.hint', 'No replies were heard in the minute after.') : null,
    c.recording ? h('p.hint', 'Recording when it was announced: ' + (c.recording === 'brief' && c.until === 'checked' ? 'kept until the meeting was checked (a day at most), then deleted' : ({ off: 'none', brief: 'kept until 5 minutes after, then deleted', keep: 'kept as a recording' })[c.recording]) + '.') : null,
    c.decidedBy === 'you' ? h('p.hint', c.outcome === 'agreed' ? 'You marked that everyone agreed.' : c.outcome === 'no-recording' ? 'You stopped the recording and kept taking notes.' : 'You chose to keep going.') : null,
    h('p.hint', 'Read from the transcript, so it can miss or mishear a reply.'));
  const tag = h('button.tag.consent-tag' + (color ? '.' + color : ''), { type: 'button', title: 'Consent at the start: show what was said', onclick: () => box.classList.toggle('hidden') }, word);
  return { tag, box };
}

/* Settings › Meetings: consent at the start. */
function consentSettings() {
  const spoken = h('textarea', { rows: 3, value: spokenText(S), onchange: (e) => { const v = spokenToSave(e.target.value); save({ consent: { spoken: v } }); if (!v) e.target.value = spokenDefault(S); } });
  const chat = h('textarea', { rows: 3, value: consentText(S), onchange: (e) => { const v = consentToSave(S, e.target.value); save({ consentText: v }); if (!v) e.target.value = consentDefault(S); } });
  /* Recording or not: the default messages say which, so they change with it. */
  /* Recording as two switches: keep the sound after the meeting (to fix
     lines), and save a recording (which keeps it too). Stored as one setting,
     `recording`: off | brief | keep, plus how long the locked sound stays,
     `soundUntil`: minutes | checked. The default messages change with them. */
  const setRec = async (patch) => {
    const follow = { spoken: spokenText(S) === spokenDefault(S), chat: consentText(S) === consentDefault(S) };
    await save(patch);
    keepBox.checked = recordingMode(S) !== 'off'; saveBox.checked = recordingMode(S) === 'keep';
    untilRow.classList.toggle('hidden', recordingMode(S) === 'off');
    if (follow.spoken) spoken.value = spokenDefault(S);
    if (follow.chat) chat.value = consentDefault(S);
    if (!follow.spoken || !follow.chat) toast('Your own consent wording stays as you wrote it: check it still says whether you record, and for how long.');
  };
  const keepSw = toggle(recordingMode(S) !== 'off', (on) => setRec({ recording: on ? (saveBox.checked ? 'keep' : 'brief') : 'off' }));
  const saveSw = toggle(recordingMode(S) === 'keep', (on) => setRec({ recording: on ? 'keep' : (keepBox.checked ? 'brief' : 'off') }));
  const keepBox = keepSw.querySelector('input'), saveBox = saveSw.querySelector('input');
  const untilSel = select(S.soundUntil === 'checked' ? 'checked' : 'minutes',
    { minutes: '5 minutes after', checked: 'When I’ve checked it' }, (v) => setRec({ soundUntil: v }));
  const untilRow = setrow('Delete the sound', '5 minutes after the meeting, or when you’ve checked it: the meeting shows “To check”, and its page has a Done checking button. Press it once the transcript is right, changed or not, and the sound is deleted then. If you don’t, it goes 24 hours after the meeting. While it waits, its key is kept in ' + (S.platform === 'darwin' ? 'your Mac’s keychain' : 'your Windows account’s key store') + ', so it lasts through quitting the app.', untilSel);
  if (recordingMode(S) === 'off') untilRow.classList.add('hidden');
  const tryBtn = h('button.btn.sm', { onclick: async () => {
    if (!('speechSynthesis' in window)) return;
    if (speechSynthesis.speaking) { speechSynthesis.cancel(); tryBtn.textContent = 'Try it'; return; }
    const u = new SpeechSynthesisUtterance(spoken.value.trim() || spokenDefault(S));
    const v = await pickVoice();
    if (v) { u.voice = v; u.lang = v.lang; }
    u.onend = u.onerror = () => { tryBtn.textContent = 'Try it'; };
    tryBtn.textContent = 'Stop';
    speechSynthesis.speak(u);
  } }, 'Try it');
  return h('div', null,
    setrow('Keep the sound after the meeting', 'So you can hear any line again in another language, during the meeting and after it. It stays on this computer, locked, then it’s deleted. Off: the sound is only used while it’s turned into words.', keepSw),
    untilRow,
    setrow('Save a recording', 'When the meeting ends, a WAV of it (about 115 MB an hour) goes in the meeting’s folder and plays on its page. Turns on the switch above too. The consent messages below say whether you record.', saveSw),
    setrow('Consent at the start', 'When notes start, the panel asks you to tell everyone, or says it out loud for you. Then it listens for a minute: if someone says no, it asks whether to carry on with notes only (no recording), stop and delete the meeting, or keep going. What happened is kept with the meeting.',
      select(consentMode(S), { remind: 'Remind me', speak: 'Say it for me', off: 'Off' }, (v) => save({ consent: { mode: v } }))),
    h('label.field', { style: 'margin-top:10px' }, h('span', 'What it says out loud'), spoken),
    h('div.row', { style: 'gap:8px;margin-top:6px;align-items:center' }, tryBtn,
      h('span.hint', 'It plays through your speakers, so the call hears it. On headphones only you do: tell them yourself.')),
    h('label.field', { style: 'margin-top:12px' }, h('span', 'Consent message for the chat (copied from the panel)'),
      chat),
    h('p.hint', 'Left as they are, both follow your engines: they mention an AI service unless both hearing and writing run on this computer. Recording laws differ by country. Tell people you’re taking notes, and get consent where it’s needed.'));
}

/* ── one meeting ── */
async function detail(arg) {
  const id = arg && typeof arg === 'object' ? arg.id : arg;
  let m = await api.meeting.get(id);
  let notes = m.notes || '';
  const page = h('div.page');
  const consentRec = consentRecord(m.consent);
  const title = h('input.detail-title.grow', { value: m.title || '', placeholder: 'Untitled meeting', onchange: (e) => api.meeting.update({ id, patch: { title: e.target.value.trim() } }) });
  page.append(
    h('div.detail-head', h('button.btn.ghost.sm', { onclick: () => go('meetings') }, '← Meetings'), h('div.grow'),
      h('button.btn.sm', { onclick: () => Exports.meeting(id, title.value.trim() || m.title || ''), title: 'PDF, Word, Markdown or the whole meeting as a zip' }, '⤓ Download'),
      h('button.btn.ghost.sm', { onclick: () => api.meeting.reveal(id) }, 'Show files'),
      h('button.btn.ghost.sm.danger', { onclick: async () => { if (confirm('Move this meeting to the Trash?')) { await api.meeting.remove(id); go('meetings'); } } }, 'Delete')),
    title,
    h('div.row', { style: 'gap:6px;margin-top:6px;flex-wrap:wrap' }, h('span.hint', fmtDate(m.started) + (m.duration ? ' · ' + fmtDur(m.duration) : '')),
      m.lang ? h('span.tag', LANGS[m.lang] || m.lang) : null, m.engine ? h('span.tag.green', 'Notes: ' + m.engine) : null,
      m.shots.length ? h('span.tag.violet', m.shots.length + ' screenshot' + (m.shots.length > 1 ? 's' : '')) : null,
      (m.sketches || []).length ? h('span.tag.violet', m.sketches.length + ' sketch' + (m.sketches.length > 1 ? 'es' : '')) : null,
      (m.photos || []).length ? h('span.tag.violet', m.photos.length + ' photo' + (m.photos.length > 1 ? 's' : '')) : null,
      consentRec.tag),
    consentRec.box,
    Imports.sourceLine(m) || '');
  const tabs = h('div.subtabs');
  const body = h('div');
  let current = 'notes';
  const show = (name) => {
    current = name;
    for (const b of tabs.children) b.classList.toggle('on', b.dataset.t === name);
    body.innerHTML = '';
    if (name === 'notes') body.append(notesPane());
    if (name === 'transcript') body.append(transcriptPane());
    if (name === 'mine') body.append(h('div.notes', m.myNotes ? h('div', { html: window.NotesKit.toHtml(m.myNotes) }) : h('p.hint', 'You didn’t type notes in this meeting.')));
    if (name === 'pictures') body.append(Pictures.picturesPane(m));
    if (name === 'insights') body.append(More.insightsPane(id, () => !!notes));
  };
  for (const [t, label] of [['notes', 'Notes'], ['insights', 'Insights'], ['transcript', 'Transcript'], ['mine', 'My notes'], ['pictures', 'Pictures']]) tabs.append(h('button', { 'data-t': t, onclick: () => show(t) }, label));
  const recSlot = h('div');
  const showRecording = () => {
    recSlot.innerHTML = '';
    if (!m.recordingFile || m.source) return;
    const src = 'app://meetings/' + [id, ...String(m.recordingFile).split('/')].map(encodeURIComponent).join('/');
    recSlot.append(h('div.rec-file', h('span.hint', 'Recording'), h('audio', { controls: true, preload: 'metadata', src }),
      h('button.btn.ghost.sm', { onclick: () => api.meeting.reveal(id) }, 'Show in folder')));
  };
  showRecording();
  page.append(recSlot, soundBar(), tabs, body);
  content.append(page);
  const tabFor = arg && ['notes', 'insights', 'transcript', 'mine', 'pictures'].includes(arg.tab) ? arg.tab : 'notes';
  show(tabFor);
  /* Came from Find: bring the line into view and mark the words. */
  if (arg && typeof arg === 'object' && (arg.hl || arg.t != null)) {
    const pick = () => {
      if (tabFor === 'transcript' && arg.t != null) {
        const lines = [...body.querySelectorAll('.tline')];
        const line = lines.filter((l) => Number(l.dataset.t) <= arg.t + 0.5).pop() || lines[0];
        if (line) { line.classList.add('flash'); line.scrollIntoView({ block: 'center' }); }
        Find.mark(line || body, arg.hl, { scroll: false });
        Find.mark(body, arg.hl, { scroll: false });
        return true;
      }
      return !!Find.mark(body, arg.hl);
    };
    /* Insights and pictures fill in a moment later. */
    let tries = 0;
    const again = () => { if (!page.isConnected || pick() || ++tries > 12) return; setTimeout(again, 150); };
    requestAnimationFrame(again);
  }
  /* Pictures being read, added or removed: redraw that tab. */
  const offPics = api.pictures.onChange(async (e) => {
    if (!page.isConnected) { offPics(); return; }
    if (!e || e.id !== id) return;
    m = await api.meeting.get(id);
    if (current === 'pictures') { const y = content.scrollTop; show('pictures'); content.scrollTop = y; }
  });
  Pictures.pasteHandler(id, () => page.isConnected);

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
  /* The meeting's sound, kept until 5 minutes after it ends, or until Done checking (sound.js):
     hear it again from any line, in another language, or save a copy. */
  function soundBar() {
    const bar = h('div.sound-bar.hidden');
    (async () => {
      const st = await api.sound.status(id).catch(() => null);
      /* Checked: a quiet line saying the sound is gone, for good. */
      const checkedLine = (at) => h('div.sound-bar.checked', h('b', 'Checked' + (at ? ' ' + new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '') + '. '), 'The meeting’s sound is deleted. The transcript and notes stay as they are.');
      if ((!st || !st.kept) && m.soundChecked && page.isConnected) { bar.replaceWith(checkedLine(m.soundChecked)); return; }
      if (!st || !st.kept || st.live || !page.isConnected) return;   // while it runs, the panel does this
      const ends = Date.now() + (st.left || 0);
      const left = h('b');
      /* Kept until checked: the time it goes, not a countdown. */
      const when = (t) => { const d = new Date(t), now = new Date(); const day = d.toDateString() === now.toDateString() ? 'today' : 'tomorrow'; return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' ' + day; };
      const tick = () => {
        if (st.untilChecked) { left.textContent = when(ends); return; }
        const s = Math.max(0, Math.round((ends - Date.now()) / 1000)); left.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
      };
      tick();
      const timer = setInterval(() => { if (!page.isConnected) { clearInterval(timer); return; } tick(); }, 1000);
      const opts = {};
      for (const raw of String(m.transcript || '').split('\n')) {
        const x = raw.match(/^\[(\d+):(\d{2})\]\s+([^:\n]{1,80}?):\s?(.*)$/);
        if (!x) continue;
        const t = String(Number(x[1]) * 60 + Number(x[2]));
        if (!(t in opts)) opts[t] = x[1] + ':' + x[2] + '  ' + x[3] + ': ' + x[4].slice(0, 40) + (x[4].length > 40 ? '…' : '');
      }
      /* Find what was missed: speech in the kept sound that no line covers.
         Finding it is local and free; Hear them sends only those stretches. */
      let busyMissed = false;
      const mmss = (t) => String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(Math.floor(t % 60)).padStart(2, '0');
      const missedRow = (langOf) => {
        const row = h('div.sound-missed.hidden');
        const say = h('span'), out = h('span.hint');
        (async () => {
          const r = await api.sound.gaps(id).catch(() => null);
          if (!r || !r.ok || !r.gaps.length || !page.isConnected) return;
          const ts = [...new Set(r.gaps.map((g) => mmss(g.from)))];
          say.textContent = (ts.length === 1 ? 'Someone spoke but nothing was written at ' : ts.length + ' times someone spoke but nothing was written: ') + ts.slice(0, 5).join(', ') + (ts.length > 5 ? ' and ' + (ts.length - 5) + ' more' : '') + '.';
          const rw = h('button.btn.sm', { onclick: async () => {
            rw.disabled = true; out.textContent = 'Writing the notes again…';
            const n = await api.meeting.notes({ id, template: m.template || S.template });
            if (!n.ok) { rw.disabled = false; out.textContent = n.message || 'Couldn’t write the notes'; return; }
            notes = n.notes; out.textContent = 'The notes are written again with the found lines.'; show('notes');
          } }, 'Rewrite the notes');
          const go = h('button.btn.green.sm', { onclick: async () => {
            go.disabled = true; busyMissed = true; out.textContent = 'Listening to them…';
            const off = api.sound.onProgress((e) => { if (e.id === id) out.textContent = 'Heard ' + e.done + ' of ' + e.total + '…'; });
            const res = await api.sound.missed({ id, lang: langOf() }).catch((e) => ({ ok: false, message: String(e.message || e) }));
            off(); busyMissed = false;
            if (!res.ok) { go.disabled = false; out.textContent = res.message || 'Couldn’t hear them.'; return; }
            const failed = res.failed ? res.failed + ' couldn’t be heard' + (res.why ? ' (' + res.why + ')' : '') + '.' : '';
            if (!res.found.length) { say.textContent = res.failed && res.failed === res.total ? 'Those stretches couldn’t be heard.' : 'Nothing more was said there: only noise.'; go.remove(); out.textContent = failed; return; }
            m = await api.meeting.get(id);
            if (current === 'transcript') show('transcript');
            say.textContent = 'Found ' + res.found.length + ' missed line' + (res.found.length === 1 ? '' : 's') + ', now in the transcript: ' + res.found.map((f) => mmss(f.t)).join(', ') + '.';
            go.replaceWith(rw);
            out.textContent = failed;
          } }, 'Hear them');
          row.append(h('div', say), h('div.row', { style: 'gap:10px;align-items:center;flex-wrap:wrap' }, go, out));
          row.classList.remove('hidden');
          bar.classList.remove('hidden');
        })();
        return row;
      };
      if (!Object.keys(opts).length) {
        /* No lines at all: the sound may still hold what was said. */
        const b = st.untilChecked ? h('button.btn.green.sm', { onclick: async () => { b.disabled = true; await api.sound.done(id).catch(() => {}); bar.remove(); toast('The meeting’s sound is deleted'); } }, 'Delete the sound') : null;
        bar.append(st.untilChecked ? h('div', 'No lines were written, but the meeting’s sound is kept, locked, until you’ve checked it, ', left, ' at the latest.')
          : h('div', 'No lines were written, but the meeting’s sound is kept for ', left, ' more.'),
        missedRow(() => m.lang || S.lang), b ? h('div.row', { style: 'margin-top:8px' }, b) : null);
        if (st.untilChecked) bar.classList.remove('hidden');
        return;
      }
      const from = select(Object.keys(opts)[0], opts, () => {}, { 'aria-label': 'From this line' });
      from.style.maxWidth = '300px';
      const lang = langSelect(m.lang || S.lang, () => {}, {});
      lang.style.maxWidth = '240px';
      const msg = h('span.hint');
      const again = h('button.btn.green.sm', { onclick: async () => {
        again.disabled = true; msg.textContent = 'Hearing it again…';
        const r = await api.sound.rehear({ id, from: Number(from.value), lang: lang.value }).catch((e) => ({ ok: false, message: String(e.message || e) }));
        again.disabled = false;
        if (!r.ok) { msg.textContent = r.message; return; }
        m = await api.meeting.get(id);
        if (current === 'transcript') show('transcript');
        msg.innerHTML = '';
        msg.append(r.changed + ' of ' + r.total + ' lines heard again' + (r.failed ? ', ' + r.failed + ' couldn’t be' + (r.why ? ' (' + r.why + ')' : '') : '') + '. ',
          r.changed ? h('button.btn.sm', { onclick: rewrite }, 'Rewrite the notes') : '');
      } }, 'Hear again');
      async function rewrite(e) {
        e.currentTarget.disabled = true; msg.textContent = 'Writing the notes again…';
        const r = await api.meeting.notes({ id, template: m.template || S.template });
        if (!r.ok) { msg.textContent = r.message || 'Couldn’t write the notes'; return; }
        notes = r.notes; msg.textContent = 'The notes are written again from the new transcript.'; show('notes');
      }
      const keep = m.recordingFile ? null : h('button.btn.ghost.sm', { title: 'Your microphone and the computer’s sound, mixed, as a WAV file in this meeting’s folder', onclick: async () => {
        const r = await api.sound.save(id).catch((e) => ({ ok: false, message: String(e.message || e) }));
        toast(r.ok ? 'Saved as ' + r.name + ' in the meeting’s folder' : r.message, !r.ok);
        if (r.ok) { m.recordingFile = r.rel; showRecording(); keep.remove(); }
      } }, 'Save a copy (WAV)');
      /* Done checking: right as it is, or right after the changes. Either way
         the sound has done its job. */
      let checking = false;
      const checked = checkedLine(new Date().toISOString());
      const doneBtn = st.untilChecked ? h('button.btn.green.sm', { onclick: async () => {
        if (!confirm('Delete this meeting’s sound now? The transcript and notes stay; lines can’t be heard again after this.')) return;
        doneBtn.disabled = true; checking = true;
        const r = await api.sound.done(id).catch((e) => ({ ok: false, message: String(e.message || e) }));
        if (!r.ok) { doneBtn.disabled = false; checking = false; msg.textContent = r.message || 'Couldn’t delete it.'; return; }
        m.soundChecked = new Date().toISOString();
        if (bar.isConnected) bar.replaceWith(checked);
        toast('The meeting’s sound is deleted');
      } }, 'Done checking: delete the sound') : null;
      const lead = st.untilChecked
        ? (m.recordingFile ? ['The recording stays in the meeting’s folder. Its locked working copy waits until you’ve checked this meeting, ', left, ' at the latest. Wrong language or speaker from some point? Hear it again from']
          : ['The meeting’s sound is kept, locked, until you’ve checked this meeting, ', left, ' at the latest. Wrong language from some point? Hear it again from'])
        : (m.recordingFile ? ['The recording stays in the meeting’s folder. Its locked working copy is deleted in ', left, '. Until then, wrong language from some point? Hear it again from']
          : ['The meeting’s sound is kept for ', left, ' more, then deleted. Wrong language from some point? Hear it again from']);
      bar.append(h('div', ...lead),
        h('div.row', { style: 'gap:8px;align-items:center;flex-wrap:wrap' }, from, h('span', 'in'), lang, again, keep), msg,
        missedRow(() => lang.value),
        doneBtn ? h('div.row.sound-done', { style: 'gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px' }, doneBtn,
          h('span.hint', 'When the transcript is right, changed or not. The transcript and notes stay.')) : null);
      bar.classList.remove('hidden');
      const offProg = api.sound.onProgress((e) => { if (!page.isConnected) { offProg(); return; } if (e.id === id && !busyMissed) msg.textContent = 'Heard ' + e.done + ' of ' + e.total + '…'; });
      /* Gone: by Done checking (it can arrive before the button's answer), or its time ran out. */
      const offGone = api.sound.onGone((e) => { if (!page.isConnected) { offGone(); return; } if (e.id === id) { if (checking) bar.replaceWith(checked); else bar.remove(); offGone(); } });
    })();
    return bar;
  }
  function transcriptPane() {
    const pre = h('div.transcript-view');
    const lines = m.transcript.split('\n').filter(Boolean);
    const foundAt = new Set((m.soundFound || []).map((f) => f.t));
    if (!lines.length) pre.append(h('p.hint', 'No transcript.'));
    for (const l of lines) {
      const x = l.match(/^\[(\d+):(\d{2})\]\s+([^:\n]{1,80}?):\s?(.*)$/);
      if (!x) { pre.append(l, '\n'); continue; }
      const who = x[3], cls = who === 'Me' ? 'me' : who === 'Them' ? 'them' : 'who';
      const t = Number(x[1]) * 60 + Number(x[2]);
      pre.append(h('span.tline', { 'data-t': String(t) }, h('span.ts', x[1] + ':' + x[2] + '  '), h('span.' + cls, who + ': '), x[4],
        foundAt.has(t) ? h('span.found-tag', { title: 'Missed at first, found later in the meeting’s kept sound' }, 'found later') : null), '\n');
    }
    return h('div', h('div.toolbar', h('button.btn.sm', { onclick: () => api.file.save({ name: fname('txt').replace('.txt', ' transcript.txt'), data: m.transcript, filters: [{ name: 'Text', extensions: ['txt'] }] }) }, 'Save transcript')), pre);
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
  const holdName = holdNames();
  if (!holdName[d.holdKey]) holdName[d.holdKey] = keyLabel(d);
  const short = (acc) => acc.replace('CommandOrControl', mac ? '⌘' : 'Ctrl').replace('Shift', mac ? '⇧' : 'Shift').replace(/\+/g, ' ');
  const page = h('div.page');
  const setD = (patch) => save({ dictation: patch });
  page.append(h('div.page-head', h('div.grow', h('h1', 'Dictation'), h('p', 'Talk instead of typing, in any app. Your words are cleaned up (no ums, fixed punctuation, your self-corrections applied) and typed where your cursor is.')), toggle(d.enabled, (v) => setD({ enabled: v }))));
  if (mac && !perms.accessibility) page.append(h('div.warn', 'To type for you and to hear the dictation key, Cocoon Notes needs Accessibility access. ', h('button.btn.sm', { onclick: () => api.perms.ask('accessibility') }, 'Allow in System Settings')));
  if (!S.hookAvailable) page.append(h('div.warn', 'Hold-to-talk isn’t available on this computer. Use the shortcut below to start and stop.'));
  page.append(h('div.keys-explain',
    h('div.card', h('b', 'Hold to talk'), h('span.hint', h('span', 'Hold ', h('kbd', keyLabel(d)), ', speak, let go. The text appears where you were typing.'))),
    h('div.card', h('b', 'Hands-free'), h('span.hint', 'Double-tap the key, or press ', h('kbd', short(d.toggleShortcut)), '. Tap again to finish. ', h('kbd', 'Esc'), ' cancels.')),
    h('div.card', h('b', 'Edit with your voice'), h('span.hint', 'Select text, press ', h('kbd', short(d.editShortcut)), ' and say what to do: “make it more polite”, “translate to Sinhala”, “turn into bullets”.'))));
  const card = h('div.card', { style: 'margin-top:16px' },
    setrow('Talk key', 'The key you hold down to dictate. Pick one from the list, or press “Press a key” and then the key you want. Keys you type with can’t be used.',
      h('div.row', { style: 'gap:8px' }, select(d.holdKey, holdName, (v) => setD({ holdKey: v, holdLabel: '' })), pressKeyBtn(() => go('dictation')))),
    setrow('Start/stop shortcut', 'Works everywhere, even without the talk key.', h('input', { type: 'text', value: d.toggleShortcut, onchange: (e) => setD({ toggleShortcut: e.target.value.trim() }) })),
    setrow('Edit shortcut', 'Speak an instruction to change the selected text.', h('input', { type: 'text', value: d.editShortcut, onchange: (e) => setD({ editShortcut: e.target.value.trim() }) })),
    setrow('Language you speak', 'Mixed handles Sinhala, Tamil and English in one sentence. 35 languages, each fine mixed with English.', langSelect(d.lang, (v) => setD({ lang: v }), { first: { auto: 'Same as meetings' } })),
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
let libTab = 'write', libFilter = 'all';
const GB = 2 ** 30;
const fmtGb = (gb) => gb >= 10 ? Math.round(gb) + ' GB' : gb >= 1 ? gb.toFixed(1).replace(/\.0$/, '') + ' GB' : Math.round(gb * 1000) + ' MB';
const FIT = { good: ['green', 'Runs well here'], tight: ['amber', 'Tight: close other apps'], big: ['red', 'Too big for this computer'], unknown: [null, ''] };
const LANG_TAG = { multi: '99 languages', en: 'English only', ta: 'Tamil only' };
/* A hearing model from the catalog, or one added from Hugging Face. */
const anyHear = (id) => hearModel(id) || (S.hfHear || []).find((m) => m.id === id) || null;
const langName = (code) => String(LANGS[code] || code).split(' · ')[0];
const langTag = (code) => LANG_TAG[code] || (code ? langName(code) + ' only' : 'Language not stated');
const fmtCount = (n) => n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n || 0);

/* Re-draw the Models screen where the person was, instead of jumping to the top. */
async function refreshModels(arg) {
  if (view !== 'models') return;
  const y = content.scrollTop;
  content.innerHTML = '';
  await models(arg);
  content.scrollTop = y;
}

async function models(arg) {
  arg = arg || {};
  if (arg.tab) libTab = arg.tab;
  const page = h('div.page');
  page.append(h('div.page-head', h('div.grow', h('h1', 'Models'), h('p', 'Pick what hears the meeting and what writes the notes. Mix them freely: hear with Cocoon Cloud and write with your own Claude, or keep everything on this computer.'))));
  if (arg.message) page.append(h('div.warn', arg.message));
  page.append(h('h2.section', 'Hearing (speech to text)'));
  page.append(choices('hear', HEAR, (id) => {
    if (id === 'gemini') return select(S.geminiHear, GEM_HEAR, (v) => save({ geminiHear: v }));
    if (id === 'openai') return select(S.openaiHear, { 'gpt-transcribe': 'gpt-transcribe' }, (v) => save({ openaiHear: v }));
    if (id === 'local') return localHearSub();
    if (id === 'custom') return customSub('hear');
    if (id === 'cocoon' && S.hear === 'cocoon') return select(S.geminiHear === 'gemini-transcribe-1' ? 'gemini-transcribe-1' : 'auto', { auto: 'Automatic (best model per language)', 'gemini-transcribe-1': 'Prefer Gemini Transcribe 1' }, (v) => save({ geminiHear: v }));
    return null;
  }));
  if (S.hear === 'cocoon' || S.hear === 'elevenlabs') {
    page.append(h('div.settings', setrow('Live words', 'Words appear as people speak, and settle into lines when they pause. In Sinhala and the mix, Cocoon Cloud also hears each line again more carefully and tidies it a few seconds later. Off: lines arrive every few seconds instead.',
      toggle(S.liveWords !== false, (v) => save({ liveWords: v })))));
  }
  if (S.hear !== 'local') {
    const have = S.whisperDownloaded || [];
    const opts = {};
    for (const id of have) { const m = anyHear(id); opts[id] = m ? m.name : id.split('/').pop(); }
    const pick = have.includes(S.backupHear) ? S.backupHear : have.includes(S.whisperModel) ? S.whisperModel : have[0];
    page.append(h('div.settings', setrow('Backup when the internet drops',
      have.length ? 'If the connection drops or Cocoon Cloud can’t answer during a meeting, this model hears on this computer. Those lines are heard again by ' + ((HEAR[S.hear] || {}).name || 'your usual model') + ' once you’re back online.'
        : 'Download a hearing model in the library and it takes over when the internet drops, so the meeting keeps going.',
      have.length ? h('div.row', { style: 'gap:8px;align-items:center' }, select(pick, opts, (v) => save({ backupHear: v })), toggle(S.offlineBackup !== false, (v) => save({ offlineBackup: v })))
        : h('button.btn.sm', { onclick: toLibrary('hear') }, 'Open the library'))));
  }
  page.append(h('div.ok-box', 'Sinhala and Tamil: Gemini (through Cocoon Cloud or your own key) is clearly the best today. Gemini Transcribe 1 is used for English only, because Google’s list of its languages doesn’t include Sinhala or Tamil yet.'));
  page.append(h('h2.section', 'Writing (notes, dictation clean-up, questions)'));
  page.append(choices('write', WRITE, (id) => {
    if (id === 'claude') return newestSub('claude', h('span.hint', 'If Claude declines a request, Anthropic’s server-side fallback answers with its recommended model in the same call. Dictation clean-up uses Haiku 5.5 for speed.'));
    if (id === 'gemini') return newestSub('gemini');
    if (id === 'openai') return newestSub('openai');
    if (id === 'local') return localWriteSub();
    if (id === 'openrouter') return gatewaySub(GATEWAY.openrouter);
    if (id === 'roar') return gatewaySub(GATEWAY.roar);
    if (id === 'custom') return customSub('write');
    return null;
  }));
  content.append(page);
  await localLibrary(page);
  if (arg.focus === 'library') document.getElementById('library')?.scrollIntoView({ block: 'start' });

  function choices(kind, defs, sub) {
    const g = h('div.grid2');
    for (const [id, e] of Object.entries(defs)) {
      const on = S[kind] === id;
      const ready = engineReady(kind, id);
      const needs = !ready && e.key ? h('span.tag.amber', (K.locked || []).includes(e.key) ? 'Locked' : e.key === 'cocoonCode' ? 'By request' : id === 'custom' ? 'Needs setting up' : GATEWAY[id] && K[id] ? 'Pick a model' : 'Needs a key') : ready && e.key ? h('span.tag.green', 'Ready') : null;
      const c = h('div.choice' + (on ? '.on' : ''), { onclick: async (ev) => { if (ev.target.closest('.sub')) return; await save({ [kind]: id }); refreshModels(); } },
        h('b', e.name), h('span.hint', e.blurb), h('div.row', needs, !ready && e.key && id !== 'custom' && !(GATEWAY[id] && K[id]) ? h('button.btn.ghost.sm', { onclick: (ev) => { ev.stopPropagation(); go('settings', { focus: e.key === 'cocoonCode' ? 'account' : 'keys' }); } }, e.key === 'cocoonCode' ? 'Ask for access →' : 'Add key →') : null));
      const s = on ? sub(id) : null;
      if (s) c.append(h('div.sub', s));
      g.append(c);
    }
    return g;
  }
  function toLibrary(tab) { return (e) => { e.preventDefault(); libTab = tab; refreshModels({ focus: 'library' }); }; }
  function localHearSub() {
    const m = anyHear(S.whisperModel);
    const ready = (S.whisperDownloaded || []).includes(S.whisperModel);
    return h('div.hint', ready ? 'Using ' + (m ? m.name : S.whisperModel) + '. ' : 'Download a hearing model first. ', h('a', { href: '#', onclick: toLibrary('hear') }, 'Open the library ↓'));
  }
  /* Gemini, GPT and Claude: "Newest" follows each service's releases, and
     the list below it comes from the service itself, so a new model appears
     here without an app update. */
  function newestSub(id, footer) {
    const c = NEWEST[id];
    const saved = S[c.saveKey] || 'newest';
    const opts = { newest: 'Newest ' + c.label + ' (updates itself)', ...c.known };
    if (!opts[saved]) opts[saved] = c.name(saved);
    const names = {};
    const nice = (m) => pretty(names[m] || c.name(m));
    const sel = select(saved, opts, (v) => { save({ [c.saveKey]: v }); tell(); });
    const info = h('span.hint', K[c.key] ? 'Asking ' + c.who + ' for its newest models…' : 'Add your ' + c.who + ' key in Settings to see every model ' + c.who + ' offers you.');
    let newest = c.now;
    const tell = () => {
      info.textContent = sel.value === 'newest'
        ? 'Uses ' + nice(newest) + ' today, and switches by itself when ' + c.who + ' releases ' + (c.moves || 'a newer ' + c.label) + '.'
        : 'Stays on ' + nice(sel.value) + '. Pick “Newest ' + c.label + '” to move up automatically.';
    };
    c.list().then((r) => {
      if (!r) return;
      for (const m of r.models || []) names[m.id] = m.name;
      newest = r.newest || newest;
      sel.options[0].textContent = 'Newest ' + c.label + ' (now ' + nice(newest) + ')';
      const extra = (r.models || []).filter((m) => !c.known[m.id] && ![...sel.options].some((o) => o.value === m.id));
      if (extra.length) {
        const g = h('optgroup', { label: 'More from ' + c.who });
        for (const m of extra) g.append(h('option', { value: m.id }, m.name));
        sel.append(g);
        sel.value = saved;
      }
      tell();
    });
    if (!K[c.key]) tell();
    return h('div', { style: 'display:grid;gap:6px' }, sel, info, footer || null);
  }
  /* OpenRouter and Roar AI: pick from the service's live list, with the price
     and whether it reads pictures. */
  function gatewaySub(g) {
    const input = h('input', { type: 'text', value: S[g.saveKey], placeholder: 'Search, e.g. claude, gemini, ' + g.example, list: g.id + '-models', spellcheck: false });
    const dl = h('datalist#' + g.id + '-models');
    const info = h('span.hint', K[g.id] ? 'Loading ' + g.who + '’s models…' : 'Add your ' + g.who + ' key in Settings first; then pick a model here.');
    let models = [];
    const describe = () => {
      const m = models.find((x) => x.id === input.value.trim());
      if (!input.value.trim()) { info.textContent = models.length ? models.length + ' models, newest first. Type to search.' : info.textContent; return; }
      if (!m) { info.textContent = models.length ? 'Not in ' + g.who + '’s list. Check the name.' : ''; return; }
      const price = m.inPrice != null ? '$' + m.inPrice.toFixed(2) + ' in / $' + (m.outPrice || 0).toFixed(2) + ' out per million tokens' : '';
      info.textContent = [m.name, price, m.images === true ? 'reads pictures' : m.images === false ? 'text only: sketches, photos and screenshots are skipped' : ''].filter(Boolean).join(' · ');
    };
    input.addEventListener('input', describe);
    input.addEventListener('change', async () => { await save({ [g.saveKey]: input.value.trim() }); describe(); });
    if (K[g.id] || g.id === 'openrouter') g.list().then((r) => {
      if (!r.ok) { info.textContent = r.message || 'Couldn’t load the list. You can still type a model name.'; return; }
      models = r.models;
      dl.append(...models.slice(0, 600).map((m) => h('option', { value: m.id }, m.name)));
      describe();
    });
    return h('div', { style: 'display:grid;gap:8px' }, h('label.field', h('span', 'Model'), input), dl, info,
      h('a.hint', { href: g.browse, target: '_blank' }, 'Browse ' + g.who + '’s models ↗'));
  }
  /* Any OpenAI-compatible service: one address and key, a model for each job. */
  function customSub(kind) {
    const base = h('input', { type: 'url', value: S.customBase, placeholder: 'https://api.example.com/v1', spellcheck: false });
    const model = h('input', { type: 'text', value: kind === 'hear' ? S.customHearModel : S.customModel, placeholder: kind === 'hear' ? 'e.g. whisper-large-v3' : 'e.g. llama-4-70b-instruct', spellcheck: false });
    const msg = h('span.hint', K.custom ? 'Key saved in Settings.' : 'If it needs a key, add it in Settings › Your own API keys.');
    base.addEventListener('change', async () => {
      const v = base.value.trim().replace(/\/+$/, '');
      if (v && !/^https:\/\//i.test(v) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(v)) { msg.textContent = 'Use an https:// address, so your key and meetings are encrypted on the way. http works only for a server on this computer.'; return; }
      await save({ customBase: v }); msg.textContent = 'Saved.';
    });
    model.addEventListener('change', () => save(kind === 'hear' ? { customHearModel: model.value.trim() } : { customModel: model.value.trim() }));
    return h('div', { style: 'display:grid;gap:8px' },
      h('label.field', h('span', 'Web address (the part before /chat/completions)'), base),
      h('label.field', h('span', kind === 'hear' ? 'Speech model' : 'Model'), model), msg,
      h('button.btn.ghost.sm', { style: 'justify-self:start', onclick: async () => { msg.textContent = 'Testing…'; const r = await api.keys.test('custom'); msg.textContent = r.message; } }, 'Test the connection'));
  }
  function localWriteSub() {
    const base = h('input', { type: 'text', value: S.localBase, onchange: (e) => save({ localBase: e.target.value.trim() }) });
    const model = h('input', { type: 'text', value: S.localModel, onchange: (e) => save({ localModel: e.target.value.trim() }) });
    return h('div', { style: 'display:grid;gap:8px' },
      h('label.field', h('span', 'Model'), model),
      h('label.field', h('span', 'Server (Ollama: localhost:11434/v1, LM Studio: localhost:1234/v1)'), base),
      h('a.hint', { href: '#', onclick: toLibrary('write') }, 'Choose from the library ↓'));
  }
}

/* The local model library: what each model is good for, who should use it,
   whether it fits this computer, and one click to download, use or remove. */
async function localLibrary(page) {
  const info = await api.models.sysInfo().catch(() => ({}));
  const mem = Math.round((info.totalMem || 0) / GB);
  const free = (info.freeDisk || 0) / GB;
  const chipName = info.appleSilicon ? 'Apple silicon' : String(info.cpu || '').replace(/\((R|TM)\)|CPU|Processor|@.*$/gi, '').replace(/\s+/g, ' ').trim().slice(0, 30) || info.arch || '—';
  const lib = h('div.lib#library');
  page.append(lib);
  lib.append(h('div.lib-head',
    h('div', h('h2', 'Local model library'), h('p.hint', 'Free, private and offline once downloaded: nothing said in your meetings leaves this computer. Each model says what it is good for and who it suits.')),
    h('div.sys', stat('Memory', mem ? mem + ' GB' : '—'), stat('Free space', free ? fmtGb(free) : '—'), stat('Chip', chipName))));
  if (free && free < 8) lib.append(h('div.warn', 'Only ' + fmtGb(free) + ' free on this disk. Large models won’t fit: free up some space or choose a light model.'));
  const recW = pickWriter(mem || 16), recH = pickHearer(mem || 16);
  lib.append(h('div.rec',
    h('div.eyebrow', 'Suggested for this computer'),
    h('p', h('b', recH.name), ' to hear and ', h('b', recW.name), ' to write' + (mem ? ': both run comfortably in ' + mem + ' GB.' : '.')),
    h('p.hint', 'Sinhala, or Sinhala mixed with English: no offline model hears it well yet. Hear with Gemini (your key) or Cocoon Cloud (by request), and keep the writing on this computer if you want.')));
  lib.append(h('div.seg', segBtn('write', 'Writing notes', WRITE_MODELS.length), segBtn('hear', 'Hearing speech', HEAR_MODELS.length + (S.hfHear || []).length)));
  const body = h('div.lib-body');
  lib.append(body);
  if (libTab === 'hear') hearTab(body); else await writeTab(body);

  function segBtn(id, label, n) { return h('button' + (libTab === id ? '.on' : ''), { onclick: () => { libTab = id; libFilter = 'all'; refreshModels(); } }, label, h('span', String(n))); }
  function stat(k, v) { return h('div', h('span', k), h('b', v)); }
  function fitTag(gb) { const [c, t] = FIT[fitFor(gb, mem)]; return t ? h('span.tag' + (c ? '.' + c : ''), t) : null; }
  function chips(F) { return h('div.chips', Object.entries(F).map(([k, [label]]) => h('button.chipf' + (libFilter === k ? '.on' : ''), { onclick: () => { libFilter = k; refreshModels(); } }, label))); }
  function enoughDisk(gb, name) {
    if (free && gb + 0.5 > free) { toast('Not enough free space for ' + name + ': it needs ' + fmtGb(gb) + ' and this disk has ' + fmtGb(free) + ' free.', true); return false; }
    return true;
  }
  function bigOk(gb, name) { return fitFor(gb, mem) !== 'big' || confirm(name + ' needs about ' + fmtGb(gb + 1.5) + ' of memory and this computer has ' + mem + ' GB. It will be very slow or may not load. Download anyway?'); }
  function row(id, kids, actions) {
    return h('div.lm', { 'data-model': id }, h('div.lm-main', kids), h('div.lm-act', actions),
      h('div.lm-dl.hidden', h('div.progress', h('i')), h('span.dl-status', 'Starting…'), h('button.btn.ghost.sm.dl-cancel.hidden', 'Stop')));
  }
  function startDl(el, cancel) {
    if (!el) return;
    el.querySelector('.lm-dl').classList.remove('hidden');
    for (const b of el.querySelectorAll('.lm-act button')) b.disabled = true;
    const stop = el.querySelector('.dl-cancel');
    if (cancel) { stop.classList.remove('hidden'); stop.onclick = () => { stop.disabled = true; cancel(); }; }
  }
  const rowEl = (id) => document.querySelector('.lm[data-model="' + CSS.escape(id) + '"]');

  /* writing models, through Ollama */
  async function writeTab(body) {
    const st = await api.models.ollamaStatus();
    const installed = new Map(st.models.map((m) => [m.name.replace(/:latest$/, ''), m]));
    const has = (id) => installed.has(id.replace(/:latest$/, ''));
    const usingOther = !/:11434\b/.test(S.localBase);
    if (!st.running) {
      body.append(h('div.warn', usingOther
        ? 'Cocoon Notes is set to use ' + S.localBase + '. Downloads here need Ollama. In LM Studio, download a model in its Discover tab and type its name under Model above.'
        : ['Downloads need Ollama, a free app that runs these models. ', h('a', { href: 'https://ollama.com/download', target: '_blank' }, 'Install Ollama'), ', open it, then ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); refreshModels(); } }, 'check again'), '.']));
    } else {
      body.append(h('p.hint.lib-note', 'Ollama is running' + (installed.size ? ' with ' + installed.size + ' model' + (installed.size === 1 ? '' : 's') + '.' : '. No models downloaded yet.') +
        (S.platform === 'win32' ? ' On Windows, speed depends on your graphics card’s memory as well as RAM.' : '')));
    }
    const F = {
      all: ['All', () => true],
      fits: ['Fits this computer', (m) => fitFor(m.gb, mem) !== 'big'],
      vision: ['Reads screenshots', (m) => m.vision],
      long: ['Long meetings', (m) => m.ctx >= 256],
      fast: ['Fastest', (m) => m.fast || m.gb <= 3.5],
    };
    body.append(chips(F));
    const test = (F[libFilter] || F.all)[1];
    for (const [tier, title] of Object.entries(TIERS.write)) {
      const list = WRITE_MODELS.filter((m) => m.tier === tier && test(m));
      if (!list.length) continue;
      body.append(h('h3.tier', title));
      for (const m of list) {
        const inUse = S.write === 'local' && S.localModel === m.id;
        body.append(row(m.id, [
          h('div.lm-title', h('b', m.name), h('span.maker', m.maker + ' · ' + m.id)),
          h('div.lm-tags', h('span.tag', fmtGb(m.gb)), fitTag(m.gb), m.id === recW.id ? h('span.tag.green', 'Suggested') : null,
            m.vision ? h('span.tag.violet', 'Reads screenshots') : null, m.ctx >= 256 ? h('span.tag', m.ctx >= 1000 ? 'Reads 1M tokens' : 'Long meetings') : null, m.fast ? h('span.tag', 'Fast') : null),
          h('p.good', m.good), h('p.who', h('b', 'Suits: '), m.who)],
          writeActions(m.id, m.name, m.gb, has(m.id), inUse, st.running)));
      }
    }
    const known = new Set(WRITE_MODELS.map((m) => m.id.replace(/:latest$/, '')));
    const others = [...installed.values()].filter((m) => !known.has(m.name.replace(/:latest$/, '')));
    if (others.length) {
      body.append(h('h3.tier', 'Also on this computer'));
      for (const o of others) {
        const id = o.name.replace(/:latest$/, ''), gb = (o.size || 0) / GB;
        const inUse = S.write === 'local' && S.localModel.replace(/:latest$/, '') === id;
        const hfName = /^hf\.co\//i.test(id) ? id.slice(6) : '';
        const short = hfName ? hfName.split('/')[1].replace(/:.*/, '').replace(/[-_](i1[-_])?GGUF$/i, '') : id;
        body.append(row(id, [h('div.lm-title', h('b', short), hfName ? h('span.maker', 'From Hugging Face · ' + hfName) : null),
          h('div.lm-tags', h('span.tag', fmtGb(gb)), fitTag(gb))], writeActions(id, short, gb, true, inUse, true)));
      }
    }
    body.append(hfBox('write', st.running, has));
    const input = h('input', { type: 'text', placeholder: 'e.g. deepseek-r1:8b or hf.co/user/model-GGUF', onkeydown: (e) => { if (e.key === 'Enter') go2(); } });
    const any = h('div.lm.anybox',
      h('div.lm-main', h('b', 'Want a model that isn’t listed?'),
        h('p.hint', ['Type any name from ', h('a', { href: 'https://ollama.com/library', target: '_blank' }, 'ollama.com/library'), '. Any chat model can write notes.'])),
      h('div.lm-act', input, h('button.btn.sm', { disabled: !st.running, onclick: go2 }, 'Download')),
      h('div.lm-dl.hidden', h('div.progress', h('i')), h('span.dl-status', 'Starting…'), h('button.btn.ghost.sm.dl-cancel.hidden', 'Stop')));
    body.append(any);
    function go2() { const id = input.value.trim(); if (!id) return; any.dataset.model = id; pullWrite(id, id, 0); }
  }
  function writeActions(id, name, gb, have, inUse, running) {
    const remove = () => h('button.btn.ghost.sm', { onclick: async () => {
      if (!confirm('Remove ' + name + ' from this computer? It frees ' + fmtGb(gb) + '. You can download it again later.')) return;
      const r = await api.models.ollamaDelete(id);
      if (r.ok) { toast(name + ' removed'); refreshModels(); } else toast(r.message, true);
    } }, 'Remove');
    if (inUse) return [h('span.tag.green', 'In use'), remove()];
    if (have) return [h('button.btn.sm', { onclick: async () => { await save({ write: 'local', localModel: id }); toast(name + ' now writes your notes'); refreshModels(); } }, 'Use'), remove()];
    return [h('button.btn.sm', { disabled: !running, title: running ? '' : 'Install and open Ollama first', onclick: () => pullWrite(id, name, gb) }, gb ? 'Download ' + fmtGb(gb) : 'Download')];
  }
  async function pullWrite(id, name, gb) {
    if (gb && (!enoughDisk(gb, name) || !bigOk(gb, name))) return;
    startDl(rowEl(id), () => api.models.ollamaCancel(id));
    const r = await api.models.ollamaPull(id);
    if (r.ok) {
      if (S.write === 'local') await save({ localModel: id });
      toast(S.write === 'local' ? name + ' is ready and now writes your notes' : name + ' is ready. Press Use to write notes with it.');
    } else toast(r.message, !r.cancelled);
    refreshModels();
  }

  /* hearing models, run inside the app */
  function hearTab(body) {
    const have = new Set(S.whisperDownloaded || []);
    body.append(h('p.hint.lib-note', 'These run inside Cocoon Notes, on your graphics chip when there is one: no extra app needed. The same model hears your meetings and your dictation.'));
    const F = {
      all: ['All', () => true],
      en: ['English', (m) => m.langs !== 'ta'],
      ta: ['Tamil', (m) => m.langs !== 'en'],
      dict: ['Quick dictation', (m) => m.gb <= 0.45],
    };
    body.append(chips(F));
    const test = (F[libFilter] || F.all)[1];
    for (const [tier, title] of Object.entries(TIERS.hear)) {
      const list = HEAR_MODELS.filter((m) => m.tier === tier && test(m));
      if (!list.length) continue;
      body.append(h('h3.tier', title));
      for (const m of list) {
        const got = have.has(m.id);
        const inUse = got && S.hear === 'local' && S.whisperModel === m.id;
        const clash = inUse && ((m.langs === 'en' && S.lang !== 'en') || (m.langs === 'ta' && S.lang !== 'ta'));
        body.append(row(m.id, [
          h('div.lm-title', h('b', m.name), h('span.maker', m.maker)),
          h('div.lm-tags', h('span.tag', fmtGb(m.gb)), h('span.tag' + (m.langs === 'multi' ? '' : '.violet'), LANG_TAG[m.langs]), fitTag(m.gb), m.id === recH.id ? h('span.tag.green', 'Suggested') : null),
          h('p.good', m.good), h('p.who', h('b', 'Suits: '), m.who), m.note ? h('p.note', m.note) : null,
          clash ? h('div.warn', 'Your meetings are set to ' + (LANGS[S.lang] || S.lang) + ', but this model only hears ' + (m.langs === 'en' ? 'English' : 'Tamil') + '. Change the language in Settings or pick another model.') : null],
          hearActions(m, got, inUse)));
      }
    }
    const added = (S.hfHear || []).filter((m) => libFilter === 'all' || test(m));
    if (added.length) {
      body.append(h('h3.tier', 'Added from Hugging Face'));
      for (const m of added) {
        const got = have.has(m.id);
        const inUse = got && S.hear === 'local' && S.whisperModel === m.id;
        const clash = inUse && m.langs && m.langs !== 'multi' && S.lang !== m.langs && !(m.langs !== 'en' && ['mix', 'any'].includes(S.lang));
        body.append(row(m.id, [
          h('div.lm-title', h('b', m.name), h('span.maker', m.id)),
          hearTags(m),
          h('p.note', 'Community model: Cocoon Notes hasn’t tested it, so try it on a short meeting first.' + (m.kind === 'ctc' ? ' It writes plain words without punctuation; the notes still come out tidy.' : '')),
          clash ? h('div.warn', 'Your meetings are set to ' + (LANGS[S.lang] || S.lang) + ', but this model was trained on ' + langName(m.langs) + '. Change the language in Settings or pick another model.') : null],
          hearActions(m, got, inUse)));
      }
    }
    body.append(hfBox('hear', true));
  }
  function hearTags(m) {
    return h('div.lm-tags', h('span.tag', fmtGb(m.gb)), h('span.tag' + (m.langs === 'multi' ? '' : '.violet'), langTag(m.langs)), fitTag(m.gb),
      m.licence ? h('span.tag', 'Licence: ' + m.licence) : null);
  }
  function hearActions(m, got, inUse) {
    const remove = () => h('button.btn.ghost.sm', { onclick: async () => {
      if (!confirm(m.custom
        ? 'Remove ' + m.name + '? It frees about ' + fmtGb(m.gb) + ' and leaves the list. You can add it from Hugging Face again later.'
        : 'Remove ' + m.name + ' from this computer? It frees about ' + fmtGb(m.gb) + '.')) return;
      await api.models.whisperRemove(m.id);
      if (m.custom) await api.models.hfForgetHear(m.id);
      S = await api.settings.get();
      toast(m.name + ' removed');
      refreshModels();
    } }, 'Remove');
    if (inUse) return [h('span.tag.green', 'In use'), remove()];
    if (got) return [h('button.btn.sm', { onclick: async () => { await save({ hear: 'local', whisperModel: m.id }); toast(m.name + ' now hears your meetings'); refreshModels(); } }, 'Use'), remove()];
    return [h('button.btn.sm', { onclick: () => pullHear(m) }, 'Download ' + fmtGb(m.gb)), m.custom ? remove() : null];
  }
  /* Add an open model from Hugging Face: search, or paste a name or link;
     the main process checks it will run here before anything downloads. */
  function hfBox(kind, ready, haveWrite) {
    const hear = kind === 'hear';
    const input = h('input', { type: 'text', spellcheck: false, placeholder: hear ? 'e.g. sinhala, tamil, or owner/model' : 'e.g. sinhala, qwen, or owner/model-GGUF', onkeydown: (e) => { if (e.key === 'Enter') find(); } });
    const btn = h('button.btn.sm', { onclick: find }, 'Search');
    const out = h('div.hf-out');
    const box = h('div.lm.anybox.hfbox',
      h('div.lm-main', h('b', 'Add an open model from Hugging Face'),
        h('p.hint', hear
          ? ['Search open speech models, or paste a model’s name or link. A model runs inside the app when it has an ONNX copy: look for “ONNX” or “transformers.js” in its name. ',
            h('a', { href: 'https://huggingface.co/models?pipeline_tag=automatic-speech-recognition&library=transformers.js&sort=downloads', target: '_blank' }, 'Browse them ↗')]
          : ['Search open-weight GGUF models, or paste a model’s name or link. Ollama downloads it straight from Hugging Face. Chat or “instruct” models write the best notes. ',
            h('a', { href: 'https://huggingface.co/models?library=gguf&sort=downloads', target: '_blank' }, 'Browse them ↗')])),
      h('div.lm-act', input, btn), out);
    async function find() {
      const q = input.value.trim();
      if (!q) return;
      if (q.includes('/')) return check(q);
      btn.disabled = true;
      out.replaceChildren(h('p.hint', 'Searching Hugging Face…'));
      const r = await api.models.hfSearch({ kind, q });
      btn.disabled = false;
      if (!r.ok) { out.replaceChildren(h('div.warn', r.message)); return; }
      if (!r.models.length) {
        out.replaceChildren(h('p.hint', hear ? 'No speech models with an ONNX copy match “' + q + '”. Try another word, such as the language’s name in English.' : 'No GGUF models match “' + q + '”. Try another word.'));
        return;
      }
      out.replaceChildren(...r.models.map((m) => h('div.hf-hit',
        h('div.hf-hit-main', h('b', m.id), h('span.hint', [fmtCount(m.downloads) + ' downloads', m.licence && 'Licence: ' + m.licence, m.langs.map(langName).join(', ')].filter(Boolean).join(' · '))),
        h('button.btn.ghost.sm', { onclick: () => check(m.id) }, 'Check'))));
    }
    async function check(id) {
      btn.disabled = true;
      out.replaceChildren(h('p.hint', 'Checking ' + id + '…'));
      const r = await api.models.hfInspect({ kind, id });
      btn.disabled = false;
      if (!r.ok) { out.replaceChildren(h('div.warn', r.message), h('a.hint', { href: '#', onclick: (e) => { e.preventDefault(); find(); } }, input.value.includes('/') ? '' : '← Back to the results')); return; }
      out.replaceChildren(hear ? hearPick(r.model) : await writePick(r.model));
    }
    function hearPick(m) {
      const builtIn = hearModel(m.id);
      const got = (S.whisperDownloaded || []).includes(m.id);
      const act = got && anyHear(m.id) ? [h('span.tag.green', 'Already downloaded')]
        : builtIn ? [h('span.hint', 'Already in the library above. '), h('button.btn.sm', { onclick: () => pullHear(builtIn) }, 'Download ' + fmtGb(builtIn.gb))]
        : [h('button.btn.sm', { onclick: async () => {
          if (!enoughDisk(m.gb, m.name) || !bigOk(m.gb, m.name)) return;
          const r = await api.models.hfAddHear(m.id);
          if (!r.ok) { toast(r.message, true); return; }
          S = await api.settings.get();
          pullHear(r.model);
        } }, 'Add and download ' + fmtGb(m.gb))];
      return row(m.id, [
        h('div.lm-title', h('b', m.name), h('span.maker', m.id)),
        hearTags(m),
        h('p.good', (m.kind === 'ctc' ? 'A wav2vec2-style model: quick, and writes plain words without punctuation.' : m.type === 'moonshine' ? 'A Moonshine model: fast, English.' : 'A Whisper-style model.') +
          (m.downloads ? ' ' + fmtCount(m.downloads) + ' downloads on Hugging Face.' : '')),
        h('p.note', 'Community model: Cocoon Notes hasn’t tested it, so try it on a short meeting first.')], act);
    }
    async function writePick(m) {
      const fits = (q) => fitFor(q.gb, mem) !== 'big';
      const best = m.quants.find((q) => q.tag === m.quant) || m.quants.find((q) => q.tag === 'Q4_K_M' && fits(q))
        || [...m.quants].reverse().find((q) => /^Q4/.test(q.tag) && fits(q)) || [...m.quants].reverse().find(fits) || m.quants[0];
      const sel = h('select', m.quants.map((q) => h('option', { value: q.tag, selected: q.tag === best.tag },
        q.tag + ' · ' + fmtGb(q.gb) + (fitFor(q.gb, mem) === 'big' ? ' · too big here' : ''))));
      const go = h('button.btn.sm', { disabled: !ready, title: ready ? '' : 'Install and open Ollama first' }, 'Download ' + fmtGb(best.gb));
      const quant = () => m.quants.find((q) => q.tag === sel.value) || best;
      const r = await api.models.hfOllamaName({ id: m.id, quant: best.tag });
      const named = async () => { const n = await api.models.hfOllamaName({ id: m.id, quant: quant().tag }); return n.ok ? n.name : ''; };
      const label = async () => {
        const n = await named();
        const got = n && haveWrite && haveWrite(n);
        go.textContent = got ? 'Already downloaded' : 'Download ' + fmtGb(quant().gb);
        go.disabled = got || !ready;
      };
      sel.addEventListener('change', label);
      label();
      const el = row(r.ok ? r.name : m.id, [
        h('div.lm-title', h('b', m.name), h('span.maker', m.id)),
        h('div.lm-tags', h('span.tag', fmtGb(best.gb)), fitTag(best.gb), m.licence ? h('span.tag', 'Licence: ' + m.licence) : null),
        h('label.field.hf-quant', h('span', 'Size (smaller is faster; Q4_K_M is a good balance)'), sel),
        h('p.note', 'Open-weight model from Hugging Face. Cocoon Notes hasn’t tested it, so try it on one meeting first.')], [go]);
      go.onclick = async () => {
        const q = quant();
        const n = await api.models.hfOllamaName({ id: m.id, quant: q.tag });
        if (!n.ok) { toast(n.message, true); return; }
        el.dataset.model = n.name;
        pullWrite(n.name, m.name, q.gb);
      };
      return el;
    }
    return box;
  }
  async function pullHear(m) {
    if (!enoughDisk(m.gb, m.name)) return;
    startDl(rowEl(m.id), null);
    const r = await api.models.whisperDownload(m.id);
    S = await api.settings.get();
    if (r.ok) {
      if (S.hear === 'local') await save({ whisperModel: m.id });
      toast(S.hear === 'local' ? m.name + ' is ready and now hears your meetings' : m.name + ' is ready. Press Use to hear with it.');
    } else toast(r.message || 'Download failed', true);
    refreshModels();
  }
}

/* Download progress for both kinds. Ollama reports one layer at a time; the
   speech engine reports one file at a time, so we add the files up. */
const dlFiles = new Map();
api.models.onProgress((p) => {
  const row = document.querySelector('.lm[data-model="' + CSS.escape(p.model) + '"]');
  const dl = row && row.querySelector('.lm-dl');
  if (!dl) return;
  dl.classList.remove('hidden');
  let loaded = p.loaded || 0, total = p.total || 0;
  if (p.kind === 'whisper' && p.file) {
    const files = dlFiles.get(p.model) || {};
    files[p.file] = [p.status === 'done' ? (files[p.file] || [0, 0])[1] : loaded, total || (files[p.file] || [0, 0])[1]];
    dlFiles.set(p.model, files);
    loaded = 0; total = 0;
    for (const [a, b] of Object.values(files)) { loaded += a; total += b; }
  }
  if (p.done) dlFiles.delete(p.model);
  const pct = total ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
  dl.querySelector('.progress > i').style.width = (p.done && p.status !== 'error' && p.status !== 'cancelled' ? 100 : pct) + '%';
  dl.querySelector('.dl-status').textContent =
    p.status === 'error' ? (p.error || 'Download failed') :
    p.status === 'cancelled' ? 'Stopped' :
    p.done ? 'Ready' :
    total > 5e6 ? 'Downloading ' + pct + '% · ' + fmtGb(loaded / GB) + ' of ' + fmtGb(total / GB) :
    total ? 'Finishing…' :
    /verif|writing|success/i.test(p.status || '') ? 'Checking the download…' : 'Starting…';
});

/* ── Settings ── */
async function settingsView(arg) {
  K = await api.keys.status();
  const perms = await api.perms.get();
  const mac = S.platform === 'darwin';
  const page = h('div.page');
  page.append(h('div.page-head', h('div.grow', h('h1', 'Settings'), h('p', 'Everything here stays on this computer. API keys are encrypted with your ' + (mac ? 'Mac’s keychain' : 'Windows account') + '.'))));

  /* Cocoon Cloud: by request in the app. Ask, get approved, get a code by email. */
  const accMsg = h('div.hint', { style: 'margin-top:8px' });
  const account = h('div.card#account');
  const drawAccount = () => {
    account.innerHTML = '';
    const connected = !!(S.cocoonEmail && K.cocoonCode);
    const locked = !connected && (K.locked || []).includes('cocoonCode') && !account.dataset.retype;
    account.append(h('div.eyebrow', 'Cocoon Cloud: by request'),
      h('p.hint', { style: 'margin:6px 0 12px' }, 'Meeting notes, dictation and picture reading on Cocoon’s servers, with Gemini for Sinhala and Tamil. A few meetings a day. It’s by request: ask below and we’ll email you a code when it’s approved. Or use a model on this computer, or your own key below.'));
    if (locked) {
      account.append(h('div.row', { style: 'gap:10px' }, h('span.tag.amber', 'Locked'), S.cocoonEmail ? h('span', S.cocoonEmail) : null),
        h('p', { style: 'margin:10px 0' }, lockedSay('code')),
        h('div.row', { style: 'gap:10px' }, reopenBtn(accMsg),
          h('button.btn.ghost.sm', { onclick: () => { account.dataset.retype = '1'; drawAccount(); } }, 'Enter my code again')), accMsg);
      return;
    }
    if (connected) {
      account.append(h('div.row', { style: 'gap:10px' }, h('span.tag.green', 'Connected'), h('span', S.cocoonEmail),
        h('button.btn.ghost.sm', { onclick: async () => { const r = await api.account.verify({ email: S.cocoonEmail }); accMsg.textContent = r.ok ? 'Working. ' + (r.remaining != null ? r.remaining + ' meetings left today.' : '') : (r.message || 'Not working.'); } }, 'Check'),
        h('button.btn.ghost.sm', { onclick: async () => { if (!confirm('Disconnect Cocoon Cloud on this computer? You can connect again with the same code.')) return; K = await api.account.disconnect(); drawAccount(); } }, 'Disconnect')), accMsg);
      return;
    }
    const name = h('input', { placeholder: 'Your name', maxLength: 120 });
    const email = h('input', { type: 'email', value: S.cocoonEmail, placeholder: 'you@company.lk', maxLength: 200 });
    const org = h('input', { placeholder: 'Company or organisation (optional)', maxLength: 160 });
    const reason = h('textarea', { rows: 2, placeholder: 'What will you use it for? (board meetings, client calls, classes…)', maxLength: 1000 });
    const ask = h('button.btn.primary.sm', { onclick: async () => {
      if (!name.value.trim()) { toast('Add your name', true); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) { toast('Enter your email', true); return; }
      ask.disabled = true; accMsg.textContent = 'Sending…';
      const r = await api.account.request({ email: email.value, name: name.value, org: org.value, reason: reason.value });
      ask.disabled = false;
      accMsg.textContent = r.ok ? (r.status === 'approved' ? (r.message || 'You already have access.') : 'Thanks. Your request is with Cocoon. When it’s approved you’ll get an email with your code: enter it below.') : (r.message || 'Couldn’t send that. Try again later.');
      if (r.ok) S.cocoonEmail = email.value.trim();
    } }, 'Ask for access');
    const cEmail = h('input', { type: 'email', value: S.cocoonEmail, placeholder: 'The email you asked with' });
    const code = h('input', { type: 'password', placeholder: '6-digit code', autocomplete: 'off', inputMode: 'numeric', maxLength: 6 });
    account.append(
      h('div.grid2', h('label.field', h('span', 'Name'), name), h('label.field', h('span', 'Email'), email)),
      h('div.grid2', h('label.field', h('span', 'Organisation'), org), h('label.field', h('span', 'Use'), reason)),
      h('div.row', ask),
      h('p.hint', { style: 'margin-top:8px' }, 'Cocoon keeps these details to decide on your request and to email you about it. ', h('a', { href: 'https://mycocoon.life/privacy#notes', target: '_blank' }, 'Privacy policy')),
      h('div.eyebrow', { style: 'margin-top:16px' }, 'Approved? Enter your code'),
      h('div.grid2', h('label.field', h('span', 'Email'), cEmail), h('label.field', h('span', 'Code'), code)),
      h('div.row', { style: 'gap:10px' },
        h('button.btn.primary.sm', { onclick: async () => {
          if (!cEmail.value.includes('@') || !/^\d{6}$/.test(code.value.trim())) { toast('Enter your email and the 6-digit code from the email', true); return; }
          const r = await api.account.verify({ email: cEmail.value.trim(), code: code.value.trim() });
          if (r.ok) { K = await api.keys.status(); S.cocoonEmail = cEmail.value.trim(); drawAccount(); accMsg.textContent = 'Connected. ' + (r.remaining != null ? r.remaining + ' meetings left today.' : ''); }
          else accMsg.textContent = r.message || 'That code wasn’t accepted.';
        } }, 'Connect'),
        h('button.linkish', { onclick: async () => {
          if (!cEmail.value.includes('@')) { toast('Enter your email', true); return; }
          const r = await api.account.signup({ email: cEmail.value.trim() });
          accMsg.textContent = r.ok ? 'Sent. Check your inbox (and spam).' : (r.message || 'Couldn’t send it.');
        } }, 'Email my code again')),
      accMsg);
  };
  drawAccount();
  page.append(account);

  /* Keys */
  const keys = h('div.card#keys', h('div.eyebrow', 'Your own API keys'), h('p.hint', { style: 'margin:6px 0 8px' }, 'Bring your own key and use any model without Cocoon’s daily limits. You pay the provider directly. For a Gemini key, turn on billing in Google AI Studio: on the free tier Google may use what you send to improve its models.'));
  const KEYDEF = [
    ['roar', 'Roar AI (Cocoon partner, 200+ models)', 'https://cloud.roar-ai.com/console/signup'],
    ['anthropic', 'Claude (Anthropic)', 'https://platform.claude.com/settings/keys'],
    ['openrouter', 'OpenRouter (hundreds of models)', 'https://openrouter.ai/settings/keys'],
    ['gemini', 'Gemini (Google)', 'https://aistudio.google.com/api-keys'],
    ['openai', 'OpenAI', 'https://platform.openai.com/api-keys'],
    ['elevenlabs', 'ElevenLabs', 'https://elevenlabs.io/app/settings/api-keys'],
    ['exa', 'Exa (web search for Live insights)', 'https://dashboard.exa.ai/api-keys'],
    ['tavily', 'Tavily (web search for Live insights)', 'https://app.tavily.com/home'],
    ['firecrawl', 'Firecrawl (web search for Live insights)', 'https://www.firecrawl.dev/app/api-keys'],
    ['custom', 'Your OpenAI-compatible service', null],
    ['local', 'Local server key (optional)', null],
  ];
  for (const [name, label, url] of KEYDEF) {
    const isLocked = !K[name] && (K.locked || []).includes(name);
    const input = h('input', { type: 'password', placeholder: K[name] ? 'Saved ' + K[name] : isLocked ? 'Saved, but locked' : 'Paste key', autocomplete: 'off' });
    const st = h('span.state', K[name] ? 'Saved' : isLocked ? 'Locked' : '');
    if (isLocked) st.title = lockedSay('key');
    keys.append(h('div.keyrow', h('div', h('div.name', label), url ? h('a.hint', { href: url, target: '_blank' }, 'Get a key') : null), input,
      h('button.btn.sm', { onclick: async () => {
        if (!input.value.trim()) return;
        K = await api.keys.set(name, input.value.trim());
        if (K.error) { st.textContent = K.error; return; }
        input.value = ''; input.placeholder = 'Saved ' + K[name]; st.textContent = 'Testing…';
        const r = await api.keys.test(name); st.textContent = r.message;
      } }, 'Save'),
      h('button.btn.ghost.sm', { onclick: async () => { K = await api.keys.set(name, ''); input.placeholder = 'Paste key'; st.textContent = 'Removed'; } }, 'Remove'), st));
  }
  page.append(h('div', { style: 'height:14px' }), keys);

  /* Languages */
  page.append(h('h2.section', 'Languages'), h('div.card',
    setrow('Meetings are usually in', 'You can change it in the panel for each meeting. Any of them can be mixed with English.', langSelect(S.lang, (v) => save({ lang: v }))),
    setrow('Write the speech as', 'In the transcript.', select(S.script, { native: 'Each language in its own script', roman: 'English letters (Singlish, Tanglish, Hinglish…)' }, (v) => save({ script: v }))),
    setrow('Write the notes in', 'Notes can be in another language than the meeting.', langSelect(S.notesLang, (v) => save({ notesLang: v }), { skip: ['mix', 'any'] })),
    h('label.field', { style: 'margin-top:10px' }, h('span', 'Names and words to spell right (for hearing, notes and dictation)'),
      h('textarea', { rows: 2, placeholder: 'Ruwani, Nimal Perera, Dialog, HNB, KPI, OKR', value: S.vocab, onchange: (e) => save({ vocab: e.target.value }) }))));

  /* Meetings */
  const folder = h('span.hint', S.meetingsDir);
  page.append(h('h2.section', 'Meetings'), h('div.card',
    setrow('Meetings folder', folder, h('div.row', h('button.btn.sm', { onclick: () => api.meetings.openFolder() }, 'Open'), h('button.btn.sm', { onclick: async () => { const p = await api.meetings.chooseFolder(); if (p) { folder.textContent = p; S.meetingsDir = p; } } }, 'Change'))),
    setrow('Offer to take notes when a Zoom call starts', 'A notification; nothing records until you say so.', toggle(S.detectMeetings, (v) => save({ detectMeetings: v }))),
    setrow('Screenshot when the shared screen changes', 'Slides and dashboards end up in the notes. Saved only in the meeting folder.', toggle(S.autoShots, (v) => save({ autoShots: v }))),
    setrow('Use screenshots when writing notes', 'They are sent to the writing model with the transcript.', toggle(S.includeShots, (v) => save({ includeShots: v }))),
    setrow('While a meeting runs, show', 'Just record: no lines, questions or insight cards while you talk, only that it’s recording, like a plain recorder. The transcript, notes and insights appear when you stop. Switch any time at the top of the panel.',
      select(S.meetingView || 'transcript', { transcript: 'The transcript, as people speak', quiet: 'Just record: results when it ends' }, (v) => save({ meetingView: v }))),
    setrow('Privacy mode', 'On: the meeting panel, the pill and the dictation bar stay out of screen shares, recordings and screenshots, even of your whole screen, so only you see your notes and insights. Off: they show like any other window. Either way, the app’s own screenshots of the call leave them out. Switch it any time with the eye in the panel.', toggle(S.hideFromShare, (v) => save({ hideFromShare: v }))),
    setrow('See-through in privacy mode', 'While privacy mode is on, the meeting panel fades so the call behind it shows through. It turns solid when you point at it or type in it.',
      select(String(S.privacyFade ?? 80), { 100: 'Off: solid', 90: 'Slightly', 80: 'See-through', 65: 'Very see-through' }, (v) => save({ privacyFade: Number(v) }))),
    setrow('Keep the panel on top', '', toggle(S.panelPinned, (v) => save({ panelPinned: v }))),
    setrow('Panel side', '', select(S.panelSide, { right: 'Right', left: 'Left' }, (v) => save({ panelSide: v }))),
    consentSettings()));

  /* Calendar: a private link, read by this computer */
  page.append(h('h2.section', 'Calendar'), Cal.settings());

  /* Live insights in the meeting panel */
  const A = { live: true, quick: true, autoWeb: false, engine: '', name: '', search: 'auto', ...(S.assist || {}) };
  const saveA = (patch) => save({ assist: patch });
  const WEB = ['cocoon', 'claude', 'gemini', 'openai', 'openrouter'];
  const engineOpts = { '': 'Same as writing (' + ((WRITE[S.write] || {}).name || S.write).replace(/ \(your key\)$/, '') + ')' };
  for (const [id, e] of Object.entries(WRITE)) engineOpts[id] = e.name;
  /* Which search answers Research it, said in words. */
  const webNote = h('p.hint', { style: 'margin:4px 0 0' });
  const SNAME = { exa: 'Exa', tavily: 'Tavily', firecrawl: 'Firecrawl' };
  const noteWeb = () => {
    const e = A.engine || S.write, want = A.search || 'auto';
    const saved = ['exa', 'tavily', 'firecrawl'].filter((k) => K[k]);
    let t;
    if (SNAME[want]) t = K[want] ? SNAME[want] + ' finds the pages, then the insights model writes the answer from them. Each search uses your ' + SNAME[want] + ' credits.' : 'Add your ' + SNAME[want] + ' key under Your own API keys, above, first.';
    else if (want === 'duckduckgo') t = 'Free and needs no key, but only gives short facts and definitions. For numbers and news, add an Exa, Tavily or Firecrawl key.';
    else if (want === 'auto' && saved.length) t = 'Using your ' + SNAME[saved[0]] + ' key: about a second to search, then the insights model writes the answer from the pages.';
    else if (e === 'cocoon') t = 'Cocoon’s fast web search, included with Cocoon Cloud.';
    else if (WEB.includes(e)) t = 'The model searches the web itself: thorough, but often 5 to 15 seconds. A search key (Exa, Tavily or Firecrawl) answers in a few seconds.';
    else t = 'This model has no web search of its own, so it uses DuckDuckGo’s free quick answers. Add an Exa, Tavily or Firecrawl key for full web search.';
    webNote.textContent = t;
  };
  noteWeb();
  page.append(h('h2.section', 'Live insights'), h('div.card',
    h('p.hint', { style: 'margin:0 0 8px' }, 'In the meeting panel’s Insights tab: the topic, things you could say, numbers that came up and what your past meetings say about it, about every half minute. When someone asks you a question, a draft answer appears, and Research it checks the web with sources. With Privacy mode on, nobody else sees it.'),
    setrow('Show live insights during meetings', 'You can also switch them off in the panel.', toggle(A.live, (v) => saveA({ live: v }))),
    setrow('Your name', 'How people address you, so questions asked of you are noticed.', h('input', { type: 'text', value: A.name, placeholder: 'e.g. Ammar', style: 'max-width:200px', onchange: (e) => saveA({ name: e.target.value.trim().slice(0, 60) }) })),
    setrow('Model for insights', 'Uses the model you picked for that service in Models. A strong model gives better replies and research.', h('div', { style: 'display:grid;gap:4px;width:340px;max-width:100%' },
      select(A.engine, engineOpts, (v) => { A.engine = v; saveA({ engine: v }); noteWeb(); }, { style: 'width:100%' }))),
    setrow('Search the web with', 'For Research it and suggested searches. A search key is the fastest: it finds the pages in about a second and the model writes from them, citing each one.', h('div', { style: 'display:grid;gap:4px;width:340px;max-width:100%' },
      select(A.search || 'auto', { auto: 'Automatic: your search key if you added one', model: 'The model’s own web search', exa: 'Exa (your key)', tavily: 'Tavily (your key)', firecrawl: 'Firecrawl (your key)', duckduckgo: 'DuckDuckGo (free, quick facts only)' },
        (v) => { A.search = v; saveA({ search: v }); noteWeb(); }, { style: 'width:100%' }), webNote)),
    setrow('Quick model for the live cards', 'Faster and cheaper (Haiku, Flash Lite, Luna) for the cards and for answers written from search results. Drafted replies use the full model.', toggle(A.quick, (v) => saveA({ quick: v }))),
    setrow('Search the web for each new topic', 'One search per new topic, with sources, without asking. Off: only when you click Research it or a suggested search.', toggle(A.autoWeb, (v) => saveA({ autoWeb: v })))));

  /* The minimised pill */
  const D = () => ({ ...DEFAULT_DOCK, ...(S.dock || {}) });
  const L = () => ({ ...DEFAULT_LOOK, ...(S.look || {}) });
  const pillPrev = h('div.pill-prev');
  function drawPill() {
    const d = D(), l = L();
    pillPrev.innerHTML = '';
    pillPrev.className = 'pill-prev ' + d.colour + ' ' + d.size;
    const logo = h('div.pp-logo');
    if (d.logo === 'mine' && l.logo) logo.append(h('img', { src: logoUrl(l), alt: '' }));
    else if (d.logo !== 'none') logo.append(cocoonMark());
    pillPrev.append(h('div.pp-card', h('div.pp-head', h('b', 'Weekly sales review'), h('span', h('i'), '12:48')),
      h('div.pp-q', h('div.pp-eye', 'New voice'), h('div', h('b', 'Speaker 3'), ' is speaking. Who is it?'), h('div.pp-chips', h('span', 'Ruwani'), h('span', 'Alex'), h('span', 'Someone else')))),
    h('div.pp-rail', logo, h('div.pp-bars', h('i'), h('i'), h('i'))));
  }
  const dsave = (patch) => save({ dock: patch }).then(drawPill);
  const logoChoice = select(D().logo, { cocoon: 'Cocoon logo', mine: 'Your logo', none: 'Just the sound' }, (v) => {
    if (v === 'mine' && !L().logo) { toast('Add your logo under Appearance first'); logoChoice.value = D().logo; return; }
    dsave({ logo: v });
  });
  page.append(h('h2.section#pill', 'Minimised pill'), h('div.card.pill-card',
    h('div.pill-top', h('div', h('p.hint', 'During a meeting, press – in the panel and it shrinks to a small pill at the edge of the screen. Hover over it to see what’s being said; a new voice pops up a card asking who it is; click it to open the panel again. It sits on the same side as the panel. Drag it up or down to move it.')), pillPrev),
    setrow('Show on the pill', '', logoChoice),
    setrow('Pill colour', '', select(D().colour, { dark: 'Dark', light: 'Light', accent: 'Your colour' }, (v) => dsave({ colour: v }))),
    setrow('Pill size', '', select(D().size, SIZES, (v) => dsave({ size: v }))),
    setrow('Open when the mouse is over it', 'Shows the time, the latest lines and quick buttons.', toggle(D().hover !== false, (v) => dsave({ hover: v }))),
    setrow('Show what’s being said', 'Turn off if people near you can see your screen.', toggle(D().lines !== false, (v) => dsave({ lines: v }))),
    setrow('Pop up when a new voice is heard', 'Asks who it is, with the names from the meeting’s people list.', toggle(D().newVoice !== false, (v) => dsave({ newVoice: v }))),
    setrow('Pop up when a voice is named automatically', 'Says who, and why, with Undo.', toggle(D().named !== false, (v) => dsave({ named: v }))),
    setrow('Start meetings minimised', 'The panel stays hidden until you click the pill.', toggle(!!D().startMin, (v) => dsave({ startMin: v })))));
  drawPill();

  /* Appearance */
  const swatches = h('div.swatches');
  const custom = h('input', { type: 'color', title: 'Pick any colour', value: validColour(L().accent) ? L().accent : DEFAULT_LOOK.accent,
    oninput: (e) => { clearTimeout(custom._t); custom._t = setTimeout(() => lsave({ accent: e.target.value }), 120); } });
  function drawSwatches() {
    swatches.innerHTML = '';
    const cur = String(L().accent).toLowerCase();
    let known = false;
    for (const [c, name] of ACCENTS) {
      const on = c === cur; known = known || on;
      swatches.append(h('button.swatch' + (on ? '.on' : ''), { title: name, style: 'background:' + c, onclick: () => lsave({ accent: c }) }));
    }
    swatches.append(h('label.swatch.own' + (!known ? '.on' : ''), { title: 'Your own colour', style: known ? '' : 'background:' + cur }, custom));
  }
  const themeSeg = h('div.seg-mini');
  function drawTheme() {
    themeSeg.innerHTML = '';
    for (const [v, label] of Object.entries(THEMES)) themeSeg.append(h('button' + (L().theme === v ? '.on' : ''), { onclick: () => lsave({ theme: v }) }, label));
  }
  const logoBox = h('div.logo-box');
  function drawLogo() {
    const l = L();
    logoBox.innerHTML = '';
    if (l.logo) logoBox.append(h('img', { src: logoUrl(l), alt: 'Your logo' }));
    logoBox.append(h('button.btn.sm', { onclick: async () => { const r = await api.look.logo(); if (r && r.message) toast(r.message, true); } }, l.logo ? 'Change' : 'Choose a logo'));
    if (l.logo) logoBox.append(h('button.btn.ghost.sm', { onclick: () => api.look.logoClear() }, 'Remove'));
  }
  function lsave(patch) { return save({ look: patch }).then(() => { drawSwatches(); drawTheme(); drawLogo(); drawPill(); }); }
  const fontSel = select(L().font, FONTS, (v) => lsave({ font: v }));
  page.append(h('h2.section#appearance', 'Appearance'), h('div.card',
    setrow('Theme', '', themeSeg),
    setrow('Colour', 'Buttons, highlights and the sound bars.', swatches),
    setrow('Font', h('span.font-sample', 'Notes in English, සිංහල and தமிழ்'), fontSel),
    setrow('Text size', '', select(L().size, SIZES, (v) => lsave({ size: v }))),
    setrow('Name at the top', 'Leave empty for Cocoon Notes.', h('input', { type: 'text', value: L().name, maxlength: 40, placeholder: 'e.g. Acme Notes', onchange: (e) => lsave({ name: e.target.value.trim() }) })),
    setrow('Your logo', 'PNG, JPG, SVG or WebP, up to 2 MB. Shown at the top of the app, and on the minimised pill if you choose.', logoBox),
    h('div.row', { style: 'margin-top:10px' }, h('button.btn.ghost.sm', { onclick: async () => { await api.look.logoClear(); await save({ look: { ...DEFAULT_LOOK }, dock: { colour: 'dark', logo: 'cocoon', size: 'regular' } }); go('settings', { focus: 'appearance' }); } }, 'Back to Cocoon’s look'))));
  drawSwatches(); drawTheme(); drawLogo();
  /* A logo chosen in the file dialog arrives as a settings change. */
  const offLook = api.settings.onChange(() => { if (!document.body.contains(logoBox)) { offLook(); return; } drawLogo(); drawSwatches(); drawPill(); });

  /* Speakers */
  const sp = S.speakers || { separate: true, remember: false };
  const known = h('div.voices-known');
  async function showKnown() {
    const list = await api.voice.list().catch(() => []);
    known.innerHTML = '';
    if (!list.length) { known.append(h('p.hint', sp.remember ? 'No voices remembered yet. Your own voice, and each voice you name in a meeting, is kept when it ends.' : 'Nothing is remembered.')); return; }
    for (const v of list) known.append(h('div.setrow', h('div.lbl', h('b', v.name), h('span', 'Heard in ' + v.meetings + (v.meetings === 1 ? ' meeting' : ' meetings'))),
      h('button.btn.sm', { onclick: async () => { await api.voice.forget(v.name); showKnown(); } }, 'Forget')));
    known.append(h('div.row', { style: 'margin-top:6px' }, h('button.btn.ghost.sm', { onclick: async () => { if (confirm('Forget every remembered voice? This can’t be undone.')) { await api.voice.forget(''); showKnown(); } } }, 'Forget all voices')));
  }
  page.append(h('h2.section', 'Speakers'), h('div.card',
    setrow('Tell speakers apart by voice', 'Labels each person in the transcript, on a call or around one microphone in a room. Runs on this computer; the voice model (33 MB) downloads once.', toggle(sp.separate !== false, (v) => save({ speakers: { ...sp, separate: v } }).then(() => { sp.separate = v; }))),
    setrow('Remember voices between meetings', 'Keeps a voice print (a list of numbers, never a recording) for you and for each person you name, so they are recognised next time. Only sure names are learned (yours, or a clear clue like someone introducing themselves; never a guess), and a print only learns from a meeting where the voice fits it. Off by default; ask people before you turn it on.', toggle(!!sp.remember, (v) => save({ speakers: { ...sp, remember: v } }).then(() => { sp.remember = v; showKnown(); }))),
    known,
    h('p.hint', 'Voice prints stay in this app’s data folder and are never uploaded. Names, not voice prints, are sent with the transcript when notes are written.')));
  showKnown();

  More.settingsSections(page);

  /* Permissions */
  const pstate = (v) => v === 'granted' || v === true ? h('span.tag.green', 'Allowed') : h('span.tag.amber', 'Not allowed');
  const perm = h('div.card#perms',
    setrow('Microphone', 'Your side of the meeting, and dictation.', h('div.row', pstate(perms.mic), perms.mic !== 'granted' ? h('button.btn.sm', { onclick: async () => { await api.perms.ask('mic'); go('settings', { focus: 'perms' }); } }, 'Allow') : null)));
  if (mac) {
    /* Was on before and isn't now: an update left the old build's switch. */
    const renew = (kind) => h('button.btn.green.sm', { title: 'Clears the switch macOS kept for the old version and asks again', onclick: async () => {
      const r = await api.perms.renew(kind).catch(() => ({ ok: false }));
      toast(r.already ? 'It’s working now' : r.ok ? 'Now switch on Cocoon Notes in the window that opened' : (r.message || 'Couldn’t clear it: remove Cocoon Notes with − and add it again with +'), !r.ok && !r.already);
      setTimeout(() => go('settings', { focus: 'perms' }), 1500);
    } }, 'Fix it for me');
    perm.append(setrow('Screen & system audio recording', 'Hears the other side of the call, and takes screenshots. Nothing is recorded until you start a meeting.' + (perms.screen !== 'granted' && S.soundGranted ? ' It was on before: after an update macOS keeps the switch for the old version.' : ''),
      h('div.row', pstate(perms.screen), perms.screen !== 'granted' ? renew('screen') : null, perms.screen !== 'granted' ? h('button.btn.sm', { onclick: () => api.perms.ask('screen') }, 'Open setting') : null)));
    perm.append(setrow('Accessibility', 'Types your dictation and hears the talk key.' + (!perms.accessibility && S.typingGranted ? ' It was on before: after an update macOS keeps the switch for the old version.' : ''),
      h('div.row', pstate(perms.accessibility), !perms.accessibility ? renew('accessibility') : null, !perms.accessibility ? h('button.btn.sm', { onclick: () => api.perms.ask('accessibility') }, 'Allow') : null)));
  }
  page.append(h('h2.section', 'Permissions'), perm);

  /* Shortcuts and general */
  page.append(h('h2.section', 'General'), h('div.card',
    setrow('Start or show meeting notes', '', h('input', { type: 'text', value: S.hotkeys.panel, onchange: (e) => save({ hotkeys: { panel: e.target.value.trim() } }) })),
    setrow('Screenshot during a meeting', '', h('input', { type: 'text', value: S.hotkeys.screenshot, onchange: (e) => save({ hotkeys: { screenshot: e.target.value.trim() } }) })),
    setrow('Open at login', 'Starts quietly in the ' + (mac ? 'menu bar' : 'system tray') + ', ready for dictation.', toggle(S.launchAtLogin, (v) => save({ launchAtLogin: v })))));

  /* Updates: the app asks mycocoon.life which version is on the download page. */
  const upMsg = h('span.hint');
  const upRow = h('div.row', { style: 'gap:8px;align-items:center;flex-wrap:wrap' });
  const showUp = (r) => {
    upRow.innerHTML = '';
    if (!r) return;
    if (!r.ok) { upMsg.textContent = r.message; return; }
    upMsg.textContent = r.newer ? 'Cocoon Notes ' + r.latest + ' is ready. You have ' + r.current + '.' : 'You have the newest version (' + r.current + ').';
    if (r.newer) upRow.append(h('button.btn.green.sm', { onclick: () => api.updates.open() }, 'Download ' + r.latest));
  };
  page.append(h('h2.section', 'Updates'), h('div.card#updates',
    setrow('Check for updates', 'Once a day the app asks mycocoon.life whether a newer version is out, and tells you. It sends only its version number; nothing downloads by itself.', toggle(S.checkUpdates !== false, (v) => save({ checkUpdates: v }))),
    setrow('Cocoon Notes ' + S.version, upMsg,
      h('div.row', { style: 'gap:8px' }, upRow, h('button.btn.ghost.sm', { onclick: async (e) => { e.target.disabled = true; upMsg.textContent = 'Checking…'; showUp(await api.updates.check()); e.target.disabled = false; } }, 'Check now')))));
  api.updates.status().then((r) => { if (r) showUp(r); else upMsg.textContent = S.updateCheckedAt ? 'Last checked ' + new Date(S.updateCheckedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) + '.' : 'Not checked yet.'; });

  const POLICY = 'https://mycocoon.life/privacy#notes';
  page.append(h('h2.section', 'Privacy'), h('div.card.privacy-card',
    h('p', h('b', 'Your meetings stay on this computer. '), 'No bot joins the call. Transcripts, notes, pictures, people and voice prints are plain files in your meetings folder. A meeting’s sound is kept as you choose in Settings › Meetings: locked, until 5 minutes after it ends or until you’ve checked the meeting (a day at most), then deleted; as a recording in the meeting’s folder; or not at all. The app sends Cocoon no analytics.'),
    h('p', h('b', 'Who hears the audio is your choice. '), 'A model on this computer: nothing leaves it. Your own key: it goes straight to that service. Cocoon Cloud: it passes to our AI providers to be transcribed and written up, and isn’t stored.'),
    h('p', h('b', 'Cocoon keeps only what Cocoon Cloud needs: '), 'your email, name, access code and how many meetings you start each day. Your keys and calendar link stay encrypted on this computer.'),
    h('p.hint', 'Tell people when you’re taking notes. ', h('a', { href: POLICY, target: '_blank' }, 'Read the privacy policy'))));
  page.append(h('h2.section', 'About'), h('div.card', h('p', h('b', 'Cocoon Notes ' + S.version), ' · Built by Cocoon in Sri Lanka · Free and open for all · ', h('a', { href: 'https://mycocoon.life/notes-app', target: '_blank' }, 'mycocoon.life/notes-app')),
    h('p.hint', 'Open source under the Apache License 2.0. The Cocoon name and logo are Cocoon’s trademarks.'),
    h('p.hint.credit', 'Built by ', h('a', { href: 'https://ammarahamed.life', target: '_blank' }, 'Ammar Ahamed'))));
  content.append(page);
  if (arg && arg.focus) { const el = document.getElementById(arg.focus); el && el.scrollIntoView({ block: 'start' }); }
}

/* ── boot ── */
(async () => {
  S = await api.settings.get();
  K = await api.keys.status();
  templates = await api.templates.list();
  if (S.platform !== 'darwin') document.body.classList.add('win');
  followLook(api, S.look);
  More.init({ api, h, toast, go: (v, a) => go(v, a), setrow, toggle, select, save, S: () => S, fmtDate, fmtDur, content });
  Cal.init({ api, h, toast, go: (v, a) => go(v, a), setrow, toggle, save, S: () => S });
  Sketch.init({ api, h, toast, go: (v, a) => go(v, a), S: () => S, save, content });
  Pictures.init({ api, h, toast, go: (v, a) => go(v, a), S: () => S, content });
  Find.init({ api, h, toast, go: (v, a) => go(v, a), debounce });
  Exports.init({ api, h, toast });
  Imports.init({ api, h, toast, go: (v, a) => go(v, a), S: () => S, content, langSelect, templateSelect: (v) => templateSelect(v) });
  showBrand();
  renderChip();
  go('meetings');
})();
