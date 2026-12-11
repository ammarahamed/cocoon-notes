/* The meeting side panel.
 *
 * Two inputs, kept apart so the notes know who said what:
 *   Me    the microphone
 *   Them  the computer's own sound (everyone else on the call), captured as
 *         system-audio loopback, so no bot ever joins the meeting.
 * Each is cut into clips at natural pauses and transcribed as it goes. Lines
 * are saved to the meeting folder about 20 s after they arrive, once the
 * other side has caught up, so a crash loses almost nothing. */
import { Track, Chunker, wav } from './audio.js';

const api = window.cocoon;
const $ = (id) => document.getElementById(id);
const fmt = (s) => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? h + ':' : '') + String(m).padStart(2, '0') + ':' + String(x).padStart(2, '0'); };
const mmss = (s) => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(Math.floor(s % 60)).padStart(2, '0');

let settings = null;
let M = null;                 // { id, started, lang, template, title }
let state = 'idle';           // idle | live | paused | ending | done
let tracks = {};              // me, them: { track, chunker, prev, lastSpeech }
let pausedMs = 0, pausedAt = 0;
let lines = [];               // { id, t, who, text, el, committed, rough }
let pending = [];             // clips waiting for text
let inFlight = 0, seq = 0;
let notesMd = '';
let follow = true;

function toast(msg, err) {
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : '');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), err ? 4200 : 2200);
}
const elapsed = () => {
  if (!M) return 0;
  const now = state === 'paused' ? pausedAt : Date.now();
  return (now - M.started - pausedMs) / 1000;
};

/* ── tabs ── */
function tab(name) {
  for (const b of $('tabs').children) b.classList.toggle('on', b.dataset.tab === name);
  for (const p of document.querySelectorAll('.tab')) p.classList.toggle('on', p.dataset.pane === name);
  if (name === 'ask') $('askInput').focus();
}
$('tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) tab(b.dataset.tab); });

/* ── start ── */
async function begin(meeting) {
  if (M && M.id === meeting.id) return;
  M = meeting;
  settings = await api.settings.get();
  $('title').value = M.title || '';
  $('miniTitle').textContent = M.title || 'Taking notes';
  $('lang').value = M.lang || settings.lang;
  $('autoShots').checked = !!settings.autoShots;
  await fillTemplates(M.template || settings.template);
  state = 'live';
  setStatus();
  await startMic();
  await startSystem();
  tick();
}

async function startMic() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    tracks.me = makeTrack('me', stream);
    await tracks.me.track.start();
    $('meMeter').parentElement.parentElement.classList.remove('off');
  } catch (e) {
    $('meMeter').parentElement.parentElement.classList.add('off');
    alertBox('Cocoon Notes can’t use your microphone, so your own voice won’t be in the notes.', settings.platform === 'darwin'
      ? { label: 'Open microphone settings', go: () => api.link.open('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone') } : null);
  }
}

async function startSystem() {
  try {
    /* The main process answers this with the computer's sound ("loopback");
       the screen video that comes with it is stopped at once. */
    const stream = await Promise.race([
      navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }),
      new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 10_000)),
    ]);
    stream.getVideoTracks().forEach((t) => t.stop());
    if (!stream.getAudioTracks().length) throw new Error('no audio');
    const audioOnly = new MediaStream(stream.getAudioTracks());
    tracks.them = makeTrack('them', audioOnly);
    await tracks.them.track.start();
    $('themMeter').parentElement.parentElement.classList.remove('off');
  } catch (e) {
    $('themMeter').parentElement.parentElement.classList.add('off');
    const mac = settings.platform === 'darwin';
    alertBox(mac
      ? 'To hear the other side of the call, allow Cocoon Notes in System Settings › Privacy & Security › Screen & System Audio Recording, then reopen the panel. Until then only your microphone is used.'
      : 'Cocoon Notes couldn’t capture the computer’s sound, so only your microphone is used.', mac
      ? { label: 'Open the setting', go: () => api.perms.ask('screen') } : { label: 'Try again', go: () => startSystem() });
  }
}

function makeTrack(who, stream) {
  const t = { who, prev: '', lastSpeech: Date.now(), level: 0 };
  t.chunker = new Chunker({ min: 8, max: 20, onChunk: (c) => queue(who, c) });
  t.track = new Track(stream, (pcm, rms) => {
    if (state !== 'live') return;
    const speaking = t.chunker.push(pcm, rms);
    if (speaking) t.lastSpeech = Date.now();
    t.level = Math.min(1, rms * 12);
    $(who + 'Meter').style.width = Math.round(t.level * 100) + '%';
  });
  /* Clip times count from the start of the meeting, not of the track. */
  t.chunker.t = elapsed();
  return t;
}

/* ── transcription queue ── */
function queue(who, clip) {
  const line = addLine({ who, t: clip.t0, text: 'listening…', pending: true });
  pending.push({ who, clip, line, n: ++seq });
  pump();
}
async function pump() {
  while (inFlight < 2 && pending.length) {
    const job = pending.shift();
    inFlight++;
    hear(job).finally(() => { inFlight--; pump(); });
  }
}
async function hear(job) {
  const t = tracks[job.who];
  const r = await api.meeting.hear({ wav: wav(job.clip.pcm), who: job.who, prev: t ? t.prev : '', lang: $('lang').value });
  const text = r.ok ? (r.text || '').trim() : '';
  if (!r.ok) {
    if (r.error === 'no_key' || r.error === 'bad_code' || r.error === 'bad_key') alertBox(r.message);
    job.line.text = '';
    job.line.el.querySelector('.txt').textContent = '[couldn’t transcribe this part]';
    job.line.failed = true;
  } else if (!text || /^\[?(inaudible|silence|no speech)\]?\.?$/i.test(text)) {
    removeLine(job.line);
  } else {
    job.line.text = text;
    job.line.pending = false;
    job.line.rough = r.engine === 'whisper' && $('lang').value !== 'en';
    job.line.el.classList.remove('pending');
    job.line.el.classList.toggle('rough', job.line.rough);
    job.line.el.querySelector('.txt').textContent = text;
    if (t) t.prev = text.slice(-300);
    dedupe(job.line);
  }
  scroll();
}

/* Without headphones the microphone also hears the call. When a "Me" line
   repeats a "Them" line from the same moment, it's the speakers: drop it. */
const words = (s) => new Set(String(s).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 1));
function similar(a, b) {
  const A = words(a), B = words(b);
  if (A.size < 3 || B.size < 3) return false;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return both / Math.min(A.size, B.size) >= 0.6;
}
function dedupe(line) {
  const near = lines.filter((l) => l !== line && !l.pending && !l.gone && l.who !== line.who && Math.abs(l.t - line.t) < 25);
  for (const other of near) {
    if (!similar(line.text, other.text)) continue;
    const me = line.who === 'me' ? line : other;
    me.gone = true;
    me.el.classList.add('gone');
    setTimeout(() => me.el.remove(), 900);
    return;
  }
}

function addLine({ who, t, text, pending: p }) {
  $('empty') && $('empty').remove();
  const el = document.createElement('div');
  el.className = 'line ' + who + (p ? ' pending' : '');
  const ts = document.createElement('span'); ts.className = 't'; ts.textContent = mmss(t);
  const body = document.createElement('div');
  const w = document.createElement('span'); w.className = 'who'; w.textContent = who === 'me' ? 'Me' : 'Them';
  const tx = document.createElement('span'); tx.className = 'txt'; tx.textContent = text;
  body.append(w, tx); el.append(ts, body);
  /* keep the list in time order */
  const after = [...lines].reverse().find((l) => l.t <= t && l.el.isConnected);
  const box = $('transcript');
  if (after && after.el.nextSibling) box.insertBefore(el, after.el.nextSibling);
  else if (!after && lines.length && lines[0].el.isConnected) box.insertBefore(el, box.firstChild);
  else box.appendChild(el);
  const line = { id: ++seq, who, t, text, pending: !!p, el, committed: false };
  lines.push(line);
  lines.sort((a, b) => a.t - b.t);
  scroll();
  return line;
}
function removeLine(line) { line.gone = true; line.el.remove(); lines = lines.filter((l) => l !== line); }

/* Save settled lines (20 s old, nothing earlier still waiting) in time order. */
async function commit(all) {
  if (!M) return;
  const cutoff = all ? Infinity : elapsed() - 20;
  const out = [];
  for (const l of lines) {
    if (l.t > cutoff) break;
    if (l.pending && !all) break;
    if (l.committed) continue;
    l.committed = true;
    if (!l.gone && !l.failed && !l.pending && l.text) out.push({ t: l.t, who: l.who === 'me' ? 'Me' : 'Them', text: l.text });
  }
  if (out.length) await api.meeting.lines({ id: M.id, lines: out });
}
const liveTranscript = () => lines.filter((l) => !l.gone && !l.pending && !l.failed && l.text)
  .map((l) => '[' + mmss(l.t) + '] ' + (l.who === 'me' ? 'Me' : 'Them') + ': ' + l.text).join('\n');

/* ── scrolling ── */
const box = $('transcript');
let autoScrollAt = 0;
box.addEventListener('scroll', () => {
  if (Date.now() - autoScrollAt < 150) return;      // our own scrolling, not the user's
  follow = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  $('jump').classList.toggle('hidden', follow);
});
$('jump').addEventListener('click', () => { follow = true; scroll(); $('jump').classList.add('hidden'); });
function scroll() { if (follow) { autoScrollAt = Date.now(); box.scrollTop = box.scrollHeight; } }

/* ── clock, alerts, saving ── */
let lastCommit = 0, warned = {};
function tick() {
  if (!M || state === 'done') return;
  const e = elapsed();
  $('clock').textContent = fmt(e);
  $('miniClock').textContent = fmt(e);
  if (state === 'live') {
    const now = Date.now();
    const me = tracks.me, them = tracks.them;
    /* The call's sound has been silent for 3 minutes while you talk:
       usually the call is on a phone or another computer. */
    if (them && me && now - them.lastSpeech > 180_000 && now - me.lastSpeech < 30_000 && !warned.them) {
      warned.them = true;
      alertBox('We haven’t heard the other side for 3 minutes. Is the call playing on this computer (not on a phone)?');
    }
    if (me && (!them || now - them.lastSpeech > 600_000) && now - me.lastSpeech > 600_000 && !warned.quiet) {
      warned.quiet = true;
      alertBox('Nothing heard for 10 minutes. Still recording; stop when you’re done.');
    }
    if (now - lastCommit > 5000) { lastCommit = now; commit(false); }
  }
  setTimeout(tick, 500);
}
function alertBox(msg, action) {
  const a = $('alert');
  a.innerHTML = '';
  a.append(msg);
  if (action) {
    const b = document.createElement('button');
    b.className = 'btn sm'; b.textContent = action.label; b.onclick = action.go;
    a.append(document.createElement('br'), b);
  }
  const x = document.createElement('button');
  x.className = 'btn ghost sm'; x.textContent = 'Dismiss'; x.onclick = () => a.classList.add('hidden');
  a.append(' ', x);
  a.classList.remove('hidden');
}
function setStatus() {
  const s = $('status');
  s.className = 'status' + (state === 'paused' ? ' paused' : state === 'done' || state === 'ending' ? ' done' : '');
  document.querySelectorAll('.mini .status').forEach((x) => { x.className = s.className; });
  $('pauseBtn').textContent = state === 'paused' ? 'Resume' : 'Pause';
  $('pauseBtn').disabled = state === 'done' || state === 'ending';
  $('stopBtn').classList.toggle('hidden', state === 'done');
  $('pauseBtn').classList.toggle('hidden', state === 'done');
  $('foot').classList.toggle('hidden', state === 'done');
}

/* ── controls ── */
$('pauseBtn').addEventListener('click', () => {
  if (state === 'live') {
    state = 'paused'; pausedAt = Date.now();
    for (const t of Object.values(tracks)) { t.track.pause(); t.chunker.flush(); }
  } else if (state === 'paused') {
    pausedMs += Date.now() - pausedAt; state = 'live';
    for (const t of Object.values(tracks)) { t.chunker.t = elapsed(); t.track.resume(); }
  }
  setStatus();
});
$('stopBtn').addEventListener('click', () => $('modal').classList.remove('hidden'));
$('keepBtn').addEventListener('click', () => $('modal').classList.add('hidden'));
$('stopNowBtn').addEventListener('click', () => { $('modal').classList.add('hidden'); stop(); });
api.panel.onConfirmClose(() => { if (state === 'live' || state === 'paused') $('modal').classList.remove('hidden'); else api.panel.close(); });
$('closeBtn').addEventListener('click', () => {
  if (state === 'live' || state === 'paused') $('modal').classList.remove('hidden');
  else api.panel.close();
});
$('homeBtn').addEventListener('click', () => api.panel.openHome(M ? { view: 'meeting', id: M.id } : null));
$('collapseBtn').addEventListener('click', () => { document.body.classList.add('collapsed'); api.panel.collapse(true); });
$('expandBtn').addEventListener('click', () => { document.body.classList.remove('collapsed'); api.panel.collapse(false); });
$('title').addEventListener('change', () => {
  if (!M) return;
  M.title = $('title').value.trim();
  $('miniTitle').textContent = M.title || 'Taking notes';
  api.meeting.update({ id: M.id, patch: { title: M.title } });
});
$('lang').addEventListener('change', () => M && api.meeting.update({ id: M.id, patch: { lang: $('lang').value } }));
$('consentBtn').addEventListener('click', async () => {
  await navigator.clipboard.writeText(settings.consentText);
  toast('Consent message copied: paste it in the meeting chat');
});

async function stop() {
  if (state === 'done' || state === 'ending') return;
  state = 'ending'; setStatus();
  for (const t of Object.values(tracks)) { t.chunker.flush(); t.track.stop(); }
  $('meMeter').style.width = '0'; $('themMeter').style.width = '0';
  /* wait for the last clips */
  const t0 = Date.now();
  while ((pending.length || inFlight) && Date.now() - t0 < 60_000) await new Promise((r) => setTimeout(r, 300));
  await commit(true);
  await api.meeting.end();
  state = 'done'; setStatus();
  $('clock').textContent = fmt(elapsed());
  tab('notes');
  write();
}

/* ── my notes ── */
let padTimer = null;
$('myNotes').addEventListener('input', () => {
  clearTimeout(padTimer);
  padTimer = setTimeout(() => M && api.meeting.myNotes({ id: M.id, text: $('myNotes').value }), 700);
});
function mark() {
  const ta = $('myNotes');
  const stamp = (ta.value && !ta.value.endsWith('\n') ? '\n' : '') + '[' + mmss(elapsed()) + '] ';
  ta.setRangeText(stamp, ta.selectionStart, ta.selectionEnd, 'end');
  ta.focus();
  ta.dispatchEvent(new Event('input'));
}
$('markBtn').addEventListener('click', mark);
$('myNotes').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); mark(); } });

/* ── screenshots ── */
$('shotBtn').addEventListener('click', async () => {
  const r = await api.meeting.shot();
  if (!r.ok) alertBox(r.message, settings.platform === 'darwin' && /permission/i.test(r.message) ? { label: 'Open the setting', go: () => api.perms.ask('screen') } : null);
});
api.meeting.onShot((s) => {
  const d = document.createElement('div');
  d.className = 'shot'; d.title = 'At ' + mmss(s.t) + (s.reason === 'auto' ? ' (auto)' : '') + '. Click to leave it out of the notes.';
  const img = document.createElement('img'); img.src = s.url; d.appendChild(img);
  d.onclick = () => { const off = !d.classList.toggle('off'); api.meeting.shotUse({ id: M.id, index: s.index, use: off }); };
  $('strip').appendChild(d);
  $('strip').scrollLeft = $('strip').scrollWidth;
  if (s.reason !== 'auto') toast('Screenshot saved');
});
$('autoShots').addEventListener('change', () => api.settings.set({ autoShots: $('autoShots').checked }));

/* ── ask ── */
async function ask(q) {
  if (!M || !q.trim()) return;
  const item = document.createElement('div');
  item.className = 'qa';
  const qq = document.createElement('div'); qq.className = 'q'; qq.textContent = q;
  const aa = document.createElement('div'); aa.className = 'a hint'; aa.innerHTML = '<span class="spin"></span>';
  item.append(qq, aa);
  $('answers').appendChild(item);
  $('answers').scrollTop = $('answers').scrollHeight;
  const r = await api.meeting.ask({ id: M.id, question: q, transcript: liveTranscript() });
  aa.classList.remove('hint');
  aa.textContent = r.ok ? r.answer : (r.message || 'Couldn’t answer that.');
  $('answers').scrollTop = $('answers').scrollHeight;
}
$('chips').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) ask(b.textContent); });
$('askForm').addEventListener('submit', (e) => { e.preventDefault(); const q = $('askInput').value; $('askInput').value = ''; ask(q); });

/* ── notes ── */
async function fillTemplates(selected) {
  const list = await api.templates.list();
  const sel = $('template');
  sel.innerHTML = '';
  const groups = [['Templates', list.filter((t) => t.builtIn)], ['My templates', list.filter((t) => !t.builtIn)]];
  for (const [label, items] of groups) {
    if (!items.length) continue;
    const g = document.createElement('optgroup'); g.label = label;
    for (const t of items) { const o = document.createElement('option'); o.value = t.id; o.textContent = t.name; g.appendChild(o); }
    sel.appendChild(g);
  }
  sel.value = list.some((t) => t.id === selected) ? selected : 'general';
}
async function write() {
  if (!M) return;
  if (state === 'live' || state === 'paused') await commit(true).catch(() => {});
  $('writeBtn').disabled = true;
  $('notesActions').classList.add('hidden');
  $('notesView').innerHTML = '<div class="writing"><span class="spin"></span>Writing your notes…</div>';
  $('notesView').classList.remove('hidden'); $('notesEdit').classList.add('hidden');
  const r = await api.meeting.notes({ id: M.id, template: $('template').value });
  $('writeBtn').disabled = false;
  if (!r.ok) {
    $('notesView').innerHTML = '';
    const p = document.createElement('p'); p.className = 'hint'; p.textContent = r.message || 'The notes could not be written. Try again.';
    $('notesView').appendChild(p);
    return;
  }
  notesMd = r.notes;
  showNotes();
  $('writeBtn').textContent = 'Rewrite';
  const b = $('tabs').querySelector('[data-tab=notes]');
  if (!b.classList.contains('on')) b.innerHTML = 'Notes<span class="badge"></span>';
}
function showNotes() {
  $('notesView').innerHTML = window.NotesKit.toHtml(notesMd);
  $('notesActions').classList.remove('hidden');
}
$('writeBtn').addEventListener('click', write);
$('tabs').querySelector('[data-tab=notes]').addEventListener('click', (e) => { e.currentTarget.textContent = 'Notes'; });
$('copyBtn').addEventListener('click', async () => {
  const html = window.NotesKit.toHtml(notesMd);
  await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([notesMd], { type: 'text/plain' }) })]);
  toast('Copied. Paste into Word, Notion, Gmail or WhatsApp');
});
const fileName = (ext) => ((M && M.title) || 'Meeting notes').replace(/[\\/:*?"<>|]+/g, ' ').trim() + ' ' + new Date().toISOString().slice(0, 10) + '.' + ext;
$('docxBtn').addEventListener('click', async () => {
  const blob = window.NotesKit.toDocx(notesMd, { footer: 'Written with Cocoon Notes · mycocoon.life' });
  await api.file.save({ name: fileName('docx'), data: new Uint8Array(await blob.arrayBuffer()), filters: [{ name: 'Word', extensions: ['docx'] }] });
});
$('mdBtn').addEventListener('click', () => api.file.save({ name: fileName('md'), data: notesMd, filters: [{ name: 'Markdown', extensions: ['md'] }] }));
$('folderBtn').addEventListener('click', () => M && api.meeting.reveal(M.id));
$('editBtn').addEventListener('click', async () => {
  const ed = $('notesEdit');
  if (ed.classList.contains('hidden')) {
    ed.value = notesMd; ed.classList.remove('hidden'); $('notesView').classList.add('hidden'); $('editBtn').textContent = 'Done'; ed.focus();
  } else {
    notesMd = ed.value; await api.meeting.saveNotes({ id: M.id, text: notesMd });
    ed.classList.add('hidden'); $('notesView').classList.remove('hidden'); $('editBtn').textContent = 'Edit'; showNotes();
  }
});

/* ── boot ── */
api.meeting.onBegin((m) => begin(m));
(async () => {
  const cur = await api.meeting.current();
  if (cur) begin(cur);
})();
window.addEventListener('beforeunload', () => { commit(true); });

/* Read-only state for automated tests (npm test drives the panel over the
   debugging port). */
window.__notes = {
  state: () => state,
  tracks: () => Object.keys(tracks),
  queue: () => ({ pending: pending.length, inFlight }),
  lines: () => lines.map((l) => ({ who: l.who, t: Math.round(l.t), text: l.text, pending: !!l.pending, gone: !!l.gone, failed: !!l.failed })),
};
