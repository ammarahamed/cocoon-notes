/* Downloads: one meeting as a PDF, Word file, Markdown or the whole folder
   as a zip; or every meeting at once. A zip can be locked with a password,
   which is used once and never kept. Everything is made on this computer. */
import { fmtBytes } from './home-import.js';

let X;
export function init(ctx) { X = ctx; }

const MIN = 8;
const FORMATS = [
  ['pdf', 'PDF', 'The notes, people and topics, ready to share or print.'],
  ['docx', 'Word', 'The same, to edit in Word or Google Docs.'],
  ['md', 'Markdown', 'Plain text for Notion, Obsidian or any editor.'],
  ['zip', 'Everything (.zip)', 'The whole meeting folder: notes, transcript, your notes and pictures.'],
];

/* Strength: a nudge, not a rule beyond the minimum. */
function strength(p) {
  if (!p) return '';
  if (p.length < MIN) return 'At least ' + MIN + ' characters.';
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length;
  return p.length >= 14 || (p.length >= 10 && kinds >= 3) ? 'Strong.' : 'OK. Longer is safer: a short sentence works well.';
}

function lockFields(onChange) {
  const { h } = X;
  const on = h('input', { type: 'checkbox' });
  const pass = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'Password', spellcheck: false });
  const again = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'Type it again', spellcheck: false });
  const note = h('small.hint');
  const box = h('div.exp-lock.hidden', h('div.row', { style: 'gap:8px' }, pass, again), note,
    h('p.hint', 'Cocoon Notes doesn’t keep this password. If it’s lost, the download can’t be opened. Locked zips open with 7-Zip on Windows, or Keka or The Unarchiver on a Mac (the built-in unzip can’t open them).'));
  const check = () => {
    const p = pass.value;
    note.textContent = !on.checked ? '' : again.value && again.value !== p ? 'The two don’t match.' : strength(p);
    onChange();
  };
  on.addEventListener('change', () => { box.classList.toggle('hidden', !on.checked); if (on.checked) pass.focus(); check(); });
  pass.addEventListener('input', check); again.addEventListener('input', check);
  return {
    el: h('div', h('label.mini-check', on, ' Lock it with a password'), box),
    ok: () => !on.checked || (pass.value.length >= MIN && pass.value === again.value),
    value: () => (on.checked ? pass.value : ''),
    clear: () => { pass.value = ''; again.value = ''; },
  };
}

function sheet(title, body, goBtn) {
  const { h } = X;
  const close = () => { back.remove(); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const back = h('div.modal-back', { onclick: (e) => { if (e.target === back) close(); } },
    h('div.modal.exp', { role: 'dialog', 'aria-label': title }, h('h2', title), ...body,
      h('div.row', { style: 'gap:8px;justify-content:flex-end;margin-top:6px' }, h('button.btn.ghost', { onclick: close }, 'Cancel'), goBtn)));
  document.addEventListener('keydown', esc);
  document.body.append(back);
  return close;
}

function progress() {
  const { h, api } = X;
  const bar = h('div.imp-bar.hidden', h('i', { style: 'width:0%' }));
  const off = api.exports.onProgress(({ done, total }) => {
    bar.classList.remove('hidden');
    bar.firstChild.style.width = Math.round((done / Math.max(1, total)) * 100) + '%';
  });
  return { bar, stop: () => { if (typeof off === 'function') off(); } };
}

function done(r, what) {
  const { toast } = X;
  if (r.canceled) return;
  if (!r.ok) { toast(r.message || 'Couldn’t make that download', true); return; }
  toast((r.locked ? 'Locked and saved: ' : 'Saved: ') + r.name + (r.bytes ? ' (' + fmtBytes(r.bytes) + ')' : '') + (what ? ' · ' + what : ''));
}

/* ── one meeting ── */
export async function meeting(id, title) {
  const { h, api } = X;
  const sz = await api.exports.sizes([id]).catch(() => ({ bytes: 0, media: 0 }));
  let fmt = 'pdf';
  const cards = FORMATS.map(([k, name, blurb]) => h('div.choice' + (k === fmt ? '.on' : ''), { 'data-k': k, tabindex: 0, role: 'radio', onclick: () => pick(k), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(k); } } },
    h('b', name), h('span.hint', k === 'zip' && sz.bytes ? blurb + ' About ' + fmtBytes(sz.bytes) + '.' : blurb)));
  const withTranscript = h('input', { type: 'checkbox' });
  const docOpts = h('label.mini-check', withTranscript, ' Add the transcript at the end');
  const media = h('input', { type: 'checkbox' });
  const mediaOpt = sz.media ? h('label.mini-check', media, ' Include the recording and audio (' + fmtBytes(sz.media) + ')') : null;
  const lock = lockFields(() => sync());
  const zipOpts = h('div.hidden', mediaOpt, lock.el);
  const prog = progress();
  const go = h('button.btn.primary', { onclick: run }, 'Download');
  function pick(k) { fmt = k; cards.forEach((c) => c.classList.toggle('on', c.dataset.k === k)); sync(); }
  function sync() {
    docOpts.classList.toggle('hidden', fmt === 'zip');
    zipOpts.classList.toggle('hidden', fmt !== 'zip');
    go.disabled = fmt === 'zip' && !lock.ok();
  }
  const close = sheet('Download this meeting', [
    title ? h('div.imp-file', h('b', title)) : null,
    h('div.exp-grid', cards), docOpts, zipOpts, prog.bar,
    h('p.hint', 'Made on this computer. Nothing is uploaded.')], go);
  sync();
  async function run() {
    go.disabled = true; go.textContent = 'Making it…';
    const r = fmt === 'zip'
      ? await api.exports.zip({ ids: [id], media: media.checked, password: lock.value() })
      : await api.exports.doc({ id, format: fmt, transcript: withTranscript.checked });
    lock.clear(); prog.stop();
    if (r.ok || r.canceled) close(); else { go.disabled = false; go.textContent = 'Download'; }
    done(r);
  }
}

/* ── every meeting ── */
export async function all() {
  const { h, api, toast } = X;
  const sz = await api.exports.sizes(null).catch(() => null);
  if (!sz || !sz.meetings) { toast('No meetings to download yet.'); return; }
  const media = h('input', { type: 'checkbox' });
  const lock = lockFields(() => { go.disabled = !lock.ok(); });
  const prog = progress();
  const go = h('button.btn.primary', { onclick: run }, 'Download all');
  const close = sheet('Download all your meetings', [
    h('div.imp-file', h('b', sz.meetings + (sz.meetings === 1 ? ' meeting' : ' meetings')), h('span.hint', '  ·  about ' + fmtBytes(Math.max(sz.bytes, 1)) + ' in one zip')),
    h('p.hint', 'Each meeting folder as it is on this computer: notes, transcript, your notes, topics and pictures, with a READ ME. Unzip it into your Cocoon Notes folder to put meetings back.'),
    sz.media ? h('label.mini-check', media, ' Include recordings and audio (' + fmtBytes(sz.media) + ' more)') : null,
    lock.el, prog.bar,
    h('p.hint', 'Made on this computer. Nothing is uploaded, and no settings, keys or voice prints go in it.')], go);
  async function run() {
    go.disabled = true; go.textContent = 'Making it…';
    const r = await api.exports.zip({ ids: null, media: media.checked, password: lock.value() });
    lock.clear(); prog.stop();
    if (r.ok || r.canceled) close(); else { go.disabled = false; go.textContent = 'Download all'; }
    done(r, r.ok ? r.meetings + (r.meetings === 1 ? ' meeting' : ' meetings') : '');
  }
}
