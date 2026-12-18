/* The meeting side panel.
 *
 * Two inputs, kept apart so the notes know who said what:
 *   Me    the microphone
 *   Them  the computer's own sound (everyone else on the call), captured as
 *         system-audio loopback, so no bot ever joins the meeting.
 * With Cocoon Cloud or an ElevenLabs key each input is streamed (live.js):
 * words appear while people are speaking and settle into a line when they
 * pause. Otherwise, or if streaming fails, each input is cut into clips at
 * natural pauses and transcribed as it goes. Lines are saved to the meeting
 * folder about 20 s after they arrive, once the other side has caught up, so
 * a crash loses almost nothing.
 *
 * Who is speaking: each clip's turns get a voice fingerprint on this
 * computer (engine.js), the tracker in speakers.js groups them into voices,
 * and a clip that holds two people is cut where the voice changes, so each
 * line has one speaker. "On a call" the microphone is you and only the call
 * is told apart; "In the room" everyone shares the microphone and is told
 * apart by voice. Names come from you (tap a name, or type "Alex: what
 * they said" in My notes), from the conversation, and from the AI. */
import { fillLangSelect, shortName, LANG_NAMES } from './langs.js';
import { Track, Chunker, wav, RATE } from './audio.js';
import { LiveStream } from './live.js';
import { Room, parsePeople, uniquePeople, NEW, SURE } from './speakers.js';
import { followLook, brandEl } from './look.js';
import { consentText, recordingMode } from '../shared/consent.js';
import { createConsent } from './panel-consent.js';
import { offScript, offLanguage, englishInLocalLetters } from '../shared/script-check.js';
const misheardText = (text, lang) => offScript(text, lang) || englishInLocalLetters(text, lang);

const api = window.cocoon;
const $ = (id) => document.getElementById(id);
fillLangSelect($('lang'), { short: true });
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
let room = new Room();          // voices and names (speakers.js)
let voiceOn = false;            // Settings › Speakers › Tell speakers apart
let voiceReady = false, voiceBroken = false, slowVoice = 0;
let standIns = {};              // track → the voice that stands for it without fingerprints
let baseTranscript = '';        // lines saved before this panel opened (a reload mid-meeting)
let liveOn = false;             // words as people speak (live.js); clips otherwise
let liveBusy = 0;               // live lines still waiting to know who said them
let refineQ = [], refining = 0, refineOff = false;   // second hearing of live lines
let view = 'transcript';         // 'quiet': Just record, nothing to read until the meeting ends
let audioIsOff = false;          // the computer's sound could not be captured

/* tiny element helper: h('button.btn.sm', { onclick }, 'Text', child) */
function h(sel, attrs, ...kids) {
  const [tag, ...cls] = sel.split('.');
  const e = document.createElement(tag || 'div');
  if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
}

function toast(msg, err) {
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : '');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), err ? 4200 : 2200);
}

/* Consent at the start (panel-consent.js): tell everyone, listen for a no,
   keep a record with the meeting. */
const consent = createConsent({
  el: $('consent'), h, api, toast,
  settings: () => settings, meeting: () => M, elapsed: () => elapsed(),
  lines: () => lines, said: (l) => said(l), whoOf: (l) => whoOf(l),
  roomMode: () => room.mode,
  quietFor: () => (Date.now() - Math.max(0, ...Object.values(tracks).map((t) => t.lastSpeech || 0))) / 1000,
  /* The app's own voice, heard back through the speakers: not a person. */
  drop: (l) => {
    if (l.gone) return;
    l.gone = true;
    endSwitch(l);
    if (l.counted) { const v = room.get(l.voice); if (v) v.lines--; l.counted = false; relabel(); }
    l.el.classList.add('gone');
    setTimeout(() => l.el.remove(), 900);
  },
  /* Someone minded the recording: delete the meeting's kept sound now and
     keep no more of it. The notes go on. */
  recordingOn: () => soundOn(),
  noRecording: async () => {
    if (!M) return false;
    const r = await api.sound.forget(M.id).catch(() => ({ ok: false }));
    if (!r.ok) return false;
    M.soundMode = 'off';
    for (const t of Object.values(tracks)) { t.sbuf = null; t.sn = 0; }
    for (const l of lines) { const te = l.el && l.el.querySelector('.t'); if (te) te.removeAttribute('title'); }
    return true;
  },
  /* Someone said no and you chose Stop and delete. */
  discard: async () => {
    const id = M && M.id;
    state = 'ending'; setStatus();
    await saving.catch(() => {});
    for (const t of Object.values(tracks)) { try { t.track.stop(); if (t.live && !t.live.failed) t.live.finish(); } catch { /* already stopped */ } }
    pending = []; refineQ = [];
    await api.meeting.end().catch(() => {});
    const gone = !!id && await api.meeting.remove(id).then(() => true, () => false);
    state = 'done'; setStatus();
    $('transcript').innerHTML = '';
    lines = [];
    if (gone) { toast('Stopped. The meeting is in the Trash.'); setTimeout(() => api.panel.close().catch(() => {}), 1600); }
    else toast('Stopped, but the meeting couldn’t be moved to the Trash. Delete it from Meetings.', true);
  },
});
const elapsed = () => {
  if (!M) return 0;
  const now = state === 'paused' ? pausedAt : Date.now();
  return (now - M.started - pausedMs) / 1000;
};

/* ── tabs ── */
function tab(name) {
  if (name === 'ask' && quietNow()) return;
  for (const b of $('tabs').children) b.classList.toggle('on', b.dataset.tab === name);
  for (const p of document.querySelectorAll('.tab')) p.classList.toggle('on', p.dataset.pane === name);
  if (name === 'ask') { $('askInput').focus(); ins.unseen = 0; showUnseen(); }
}
$('tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) tab(b.dataset.tab); });

/* ── start ── */
async function begin(meeting) {
  if (M && M.id === meeting.id) return;
  M = meeting;
  settings = await api.settings.get();
  view = settings.meetingView === 'quiet' ? 'quiet' : 'transcript';
  insReset();
  $('title').value = M.title || '';
  $('lang').value = M.lang || settings.lang;
  $('autoShots').checked = !!settings.autoShots;
  await fillTemplates(M.template || settings.template);
  await setupSpeakers();
  liveOn = await api.live.available().catch(() => false);
  state = 'live';
  setStatus();
  await startMic();
  await startSystem();
  tick();
  consent.start();
}

async function startMic() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    tracks.me = makeTrack('me', stream);
    await tracks.me.track.start();
  } catch (e) {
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
    audioOff(false);
  } catch (e) {
    audioOff(true);
  }
}

/* The computer's sound could not be captured: a small note under the title,
   and the steps behind "How to enable". Until the Mac app has a lasting
   signature, macOS ties this permission to the exact build: after an update
   the switch still looks on but belongs to the old version, so the steps
   say how to renew it. */
function audioOff(off) {
  audioIsOff = off;
  $('audioPill').classList.toggle('hidden', !off);
  if (!off) { $('audioHow').classList.add('hidden'); $('audioHowBtn').setAttribute('aria-expanded', 'false'); return; }
  $('audioPillText').textContent = room.mode === 'room' ? 'Mic only · Computer sound off' : 'Mic only · Call audio off';
  const mac = settings && settings.platform === 'darwin';
  const box = $('audioHow');
  box.innerHTML = '';
  box.append(h('button.x', { type: 'button', title: 'Close', 'aria-label': 'Close', onclick: () => { box.classList.add('hidden'); $('audioHowBtn').setAttribute('aria-expanded', 'false'); } }, '×'));
  if (mac) {
    box.append(
      h('p', {}, room.mode === 'room' ? 'Only your microphone is used. To also hear sound played on this computer (a video, someone on a call):' : 'Only your microphone is used, so the other side of the call is missing. To hear it:'),
      h('ol', {},
        h('li', {}, 'Open System Settings › Privacy & Security › Screen & System Audio Recording.'),
        h('li', {}, 'Turn on Cocoon Notes.'),
        h('li', {}, 'Already on? After an update macOS keeps the switch for the old version. Fix it for me clears that, so you only switch it on again.'),
        h('li', {}, 'If macOS asks to Quit & Reopen, pick Later and press Try again. Still mic only? It works from your next meeting once you reopen the app.')),
      h('div.row', {}, h('button.btn.green.sm', { onclick: async (e) => {
        const b = e.currentTarget; b.disabled = true;
        const r = await api.perms.renew('screen').catch(() => ({ ok: false }));
        b.disabled = false;
        if (r.already) { startSystem(); return; }
        toast(r.ok ? 'Now switch on Cocoon Notes in the window that opened, then press Try again.' : (r.message || 'Couldn’t clear it: remove Cocoon Notes with − and add it again with +.'), !r.ok);
        if (!r.ok) api.perms.ask('screen');
      } }, 'Fix it for me'), h('button.btn.sm', { onclick: () => api.perms.ask('screen') }, 'Open the setting'), h('button.btn.ghost.sm', { onclick: () => startSystem() }, 'Try again')));
  } else {
    box.append(h('p', {}, 'Cocoon Notes couldn’t capture the computer’s sound, so only your microphone is used. Check that the call plays through this computer’s speakers or headphones, then try again.'),
      h('div.row', {}, h('button.btn.sm', { onclick: () => startSystem() }, 'Try again')));
  }
}
$('audioHowBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  const open = $('audioHow').classList.toggle('hidden') === false;
  $('audioHowBtn').setAttribute('aria-expanded', String(open));
});
/* The floating card closes on a click elsewhere or Escape. */
document.addEventListener('click', (e) => {
  const box = $('audioHow');
  if (!box.classList.contains('hidden') && !box.contains(e.target)) { box.classList.add('hidden'); $('audioHowBtn').setAttribute('aria-expanded', 'false'); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('audioHow').classList.contains('hidden')) { $('audioHow').classList.add('hidden'); $('audioHowBtn').setAttribute('aria-expanded', 'false'); } });

function makeTrack(who, stream) {
  const t = { who, prev: '', lastSpeech: Date.now(), level: 0 };
  /* In the room people take shorter turns: shorter clips name them sooner. */
  t.chunker = new Chunker({ min: room.mode === 'room' ? 6 : 8, max: 20, onChunk: (c) => queue(who, c) });
  if (liveOn) {
    t.live = new LiveStream({
      lang: $('lang').value,
      onPartial: (text, at) => livePartial(who, text, at),
      onFinal: (seg) => liveFinal(who, seg),
      onFail: (why, frames) => liveFailed(who, why, frames),
    });
  }
  t.track = new Track(stream, (pcm, rms) => {
    if (state !== 'live') return;
    if (soundOn()) keepFrame(t, pcm);
    let speaking;
    if (t.live && !t.live.failed) { speaking = t.live.push(pcm, rms, t.clock); t.clock += 0.1; }
    else speaking = t.chunker.push(pcm, rms);
    if (speaking) t.lastSpeech = Date.now();
    t.level = Math.min(1, rms * 12);
  });
  /* Clip times count from the start of the meeting, not of the track. */
  t.chunker.t = t.from = t.clock = elapsed();
  if (t.live) t.live.start(t.clock);
  return t;
}

/* The meeting's sound, a second at a time, to the main process (sound.js),
   which keeps it locked until 5 minutes after the meeting so any line can
   be heard again. Each input keeps its own clock in meeting time. */
/* Off, until 5 minutes after, or kept as a recording: as the meeting began
   (Settings › Meetings: Keep the sound / Save a recording), or off once you chose notes only. */
const soundOn = () => !!(M && settings && (M.soundMode || recordingMode(settings)) !== 'off');
const soundKept = () => soundOn() && (state === 'live' || state === 'paused');
function keepFrame(t, pcm) {
  if (t.sclock == null) t.sclock = t.from;
  if (!t.sbuf) { t.sbuf = []; t.sn = 0; t.sat = t.sclock; }
  const i16 = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) i16[i] = Math.max(-1, Math.min(1, pcm[i])) * 0x7fff;
  t.sbuf.push(i16); t.sn += i16.length;
  t.sclock += pcm.length / RATE;
  if (t.sn >= RATE) flushSound(t);
}
function flushSound(t) {
  if (!t.sbuf || !t.sn || !M) { t.sbuf = null; t.sn = 0; return; }
  const out = new Int16Array(t.sn);
  let o = 0;
  for (const f of t.sbuf) { out.set(f, o); o += f.length; }
  api.sound.write({ id: M.id, who: t.who, at: t.sat, pcm: out });
  t.sbuf = null; t.sn = 0;
}
/* A line's own sound back from the kept recording, as the panel hears it. */
const lineFrom = (l) => (l.sFrom != null ? l.sFrom : l.t);
const canKeep = (l) => soundKept() && !l.gone && (l.dur || 0) >= 0.4;
async function soundOf(l) {
  const p = await api.sound.read({ id: M.id, who: l.who, from: lineFrom(l), to: lineFrom(l) + l.dur }).catch(() => null);
  return p && p.length ? Float32Array.from(p, (x) => x / 0x7fff) : null;
}

/* ── live words ── */
const NOISE = /^[[(]?(inaudible|silence|no speech|music|noise|background noise)[\])]?\.?$/i;
const tidyText = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/* The words being said now, in one line per input that keeps changing. */
function livePartial(who, text, at) {
  const t = tracks[who];
  if (!t) return;
  text = tidyText(text);
  if (!text) { if (t.liveLine) { removeLine(t.liveLine); t.liveLine = null; } return; }
  if (!t.liveLine || t.liveLine.gone) {
    t.liveLine = addLine({ who, t: at, text, pending: true });
    t.liveLine.el.classList.add('live');
    t.liveLine.liveTag.textContent = liveWhere(who);
    t.liveLine.el.querySelector('.ident span').textContent = useVoice(who) ? 'Identifying speakers…' : 'Still speaking…';
  } else t.liveLine.el.querySelector('.txt').textContent = text;
  t.liveLine.text = text;
  scroll();
}

/* A finished stretch of speech. It shows at once; who said it follows from
   its voice (in the room, or on a call with several people), and a stretch
   that holds two people is cut where the voice changes. */
async function liveFinal(who, seg) {
  const t = tracks[who];
  if (t && t.liveLine) { removeLine(t.liveLine); t.liveLine = null; }
  const text = tidyText(seg.text);
  if (!text || NOISE.test(text)) return;
  const seconds = seg.pcm.length / RATE;
  const line = addLine({ who, t: seg.t0, text });
  const lang = $('lang').value;
  if (wantRefine() && (misheardText(text, lang) || offLanguage(seg.language, lang))) markMisheard(line, true);
  line.voice = useVoice(who) && t && t.lastVoice && room.get(t.lastVoice) ? t.lastVoice : standIn(who);
  line.prevText = t ? t.prev : '';
  if (t) t.prev = text.slice(-300);
  paint(line);
  offerSwitch(line, seg.pcm);
  scroll();
  let parts = null;
  if (useVoice(who) && seconds >= 0.6) {
    line.unsure = true; liveBusy++;
    try {
      const r = await Promise.race([
        api.voice.analyse({ pcm: seg.pcm }),
        new Promise((done) => setTimeout(() => done({ ok: false, slow: true }), 8000)),
      ]).catch((e) => ({ ok: false, message: String(e.message || e) }));
      if (r.ok) { slowVoice = 0; parts = room.pieces(who, r.turns || [], seconds); }
      else if (r.slow) { if (++slowVoice >= 3) voiceFailed('this computer is too busy right now'); }
      else voiceFailed(r.message);
    } finally { liveBusy--; line.unsure = false; }
  }
  const all = [line];
  if (parts && parts.length) {
    const texts = splitWords(text, seg, parts);
    let first = true;
    parts.forEach((p, i) => {
      if (!texts[i]) return;
      if (first) {
        first = false;
        line.voice = p.voice; line.part = p;
        if (texts[i] !== text) { line.text = texts[i]; line.el.querySelector('.txt').textContent = texts[i]; }
      } else {
        const more = addLine({ who, t: seg.t0 + p.from, text: texts[i] });
        more.voice = p.voice; more.part = p; more.prevText = line.prevText;
        if (line.misheard && misheardText(texts[i], $('lang').value)) markMisheard(more, true);
        all.push(more);
      }
    });
    if (first) line.voice = parts[0].voice;
  }
  for (const l of all) {
    paint(l);
    dedupe(l);
    if (l.gone) { endSwitch(l); continue; }
    settle(l);
    const p = all.length > 1 && l.part;
    const pcm = p ? seg.pcm.subarray(Math.floor(p.from * RATE), Math.min(seg.pcm.length, Math.ceil(p.to * RATE))) : seg.pcm;
    l.sFrom = seg.t0 + (p ? p.from : 0); l.dur = pcm.length / RATE;
    /* Each piece hears only its own voice, in the time the line has left. */
    offerSwitch(l, pcm, line.switchUntil);
    if (wantRefine()) refineLater(l, pcm);
  }
  scroll();
}

/* Share a stretch's words among the voices in it, by each word's time;
   without word times the whole of it goes to the longest voice. */
function splitWords(text, seg, parts) {
  if (parts.length === 1) return [text];
  if (!seg.words || !seg.words.length) {
    const longest = parts.reduce((a, p, i) => (p.to - p.from > parts[a].to - parts[a].from ? i : a), 0);
    return parts.map((_, i) => (i === longest ? text : ''));
  }
  const spaced = seg.words.some((w) => /\s/.test(w.text));
  const out = parts.map(() => []);
  for (const w of seg.words) {
    const at = w.at - seg.t0;
    let i = parts.findIndex((p) => at < p.to);
    if (i < 0) i = parts.length - 1;
    out[i].push(w.text);
  }
  return out.map((ws) => tidyText(ws.join(spaced ? '' : ' ')));
}

/* Sinhala and the Sri Lankan mix: the live model is quick but rougher
   there, so each live line is heard again more carefully (Gemini, through
   Cocoon Cloud) and its text replaced a few seconds later. Short lines too:
   "ow", "hari" and an English word written in Tamil letters are the ones
   it gets wrong most. A line in the wrong script goes first. */
const REFINE_LANGS = new Set(['si', 'ta', 'mix']);
const REFINE_MIN = 0.5, MISHEARD_MIN = 0.25;   // seconds of sound
const wantRefine = () => !refineOff && settings.hear === 'cocoon' && REFINE_LANGS.has($('lang').value);
function refineLater(line, pcm) {
  if (pcm.length < RATE * (line.misheard ? MISHEARD_MIN : REFINE_MIN)) { if (line.misheard) markMisheard(line, false); return; }
  line.refining = true; line.retryPending = false;
  if (line.misheard) refineQ.unshift({ line, pcm }); else refineQ.push({ line, pcm });
  clearTimeout(line.refineCap);
  line.refineCap = setTimeout(() => { line.refining = line.retryPending = false; if (line.misheard) markMisheard(line, false); }, 30_000);
  pumpRefine();
}
/* Heard in a script nobody in this meeting writes in: shown faded, with a
   note, until the careful pass has it. */
function markMisheard(line, on) {
  line.misheard = on;
  line.el.classList.toggle('misheard', on);
  line.el.title = on ? 'Heard in the wrong language. Hearing it again…' : '';
}
function pumpRefine() {
  while (refining < 2 && refineQ.length) {
    const job = refineQ.shift();
    refining++;
    refineOne(job).catch(() => {}).finally(() => { refining--; if (!job.line.retryPending) job.line.refining = false; pumpRefine(); });
  }
}
async function refineOne({ line, pcm }) {
  if (line.gone || refineOff) return;
  const lang = $('lang').value;
  const r = await api.meeting.hear({ wav: wav(pcm), who: line.who, prev: line.prevText || '', lang, at: line.t, purpose: 'refine' });
  /* Stop for the rest of the meeting only when it can't work today (used
     up, no access, no key). One failed try is just one. */
  const stop = r && (['quota', 'bad_code', 'not_approved', 'keys_locked'].includes(r.error) || (r.engine === 'none' && /daily ceiling|no key/.test(r.note || '')));
  if (stop) { refineOff = true; markMisheard(line, false); return; }
  /* Failed (a weak connection loses many): every line gets a second go, a
     misheard one a third, while the line can still change. */
  if (!r || !r.ok || r.engine !== 'gemini') {
    line.tries = (line.tries || 0) + 1;
    if (!line.gone && !line.committed && line.tries < (line.misheard ? 3 : 2)) {
      line.retryPending = true;   // still busy: not saved before the next try
      setTimeout(() => refineLater(line, pcm), 2000 * line.tries);
    }
    else markMisheard(line, false);
    return;
  }
  const text = tidyText(r.text);
  markMisheard(line, false);   // heard again: better or not, it's settled
  if (!text || NOISE.test(text) || line.gone || line.committed || line.langSet) return;
  if (offScript(text, lang)) return;   // no better: keep what live words had
  line.text = text;
  line.el.querySelector('.txt').textContent = text;
  const v = room.get(line.voice);
  if (v && line.counted) v.last = text;
  dockPush();
}

/* ── another language for one line ──
   The model can mishear the language of one person or one stretch. For 20
   seconds after a line appears, clicking it hears that line's own audio
   again in the language picked. Then its audio is let go and the line is
   saved as it is: after that there is no going back. */
const SWITCH_MS = 20_000;
const QUICK_LANGS = ['mix', 'si', 'ta', 'en', 'any'];
const langLabel = (c) => (c === 'mix' ? 'Mixed (Sinhala, Tamil, English)' : c === 'any' ? 'Any (it works it out)' : LANG_NAMES[c] || c);
let rehearN = 0;                // lines being heard again right now
function offerSwitch(line, pcm, until) {
  if (!line || line.gone || (state !== 'live' && state !== 'paused')) return;
  if (!pcm || pcm.length < RATE * 0.4) { if (line.switchable) endSwitch(line); return; }
  line.pcm = pcm;
  if (line.switchUntil) return;
  line.lang = line.lang || $('lang').value;
  line.switchUntil = until && until > Date.now() ? until : Date.now() + SWITCH_MS;
  line.switchable = true;
  line.el.classList.add('can-switch');
  line.chip = h('button.lang', { type: 'button', title: 'Heard as ' + langLabel(line.lang) + '. Click to hear this line in another language (for 20 seconds).',
    onclick: (e) => { e.stopPropagation(); langPop(line, line.chip); } }, shortName(line.lang));
  line.el.querySelector('.lh').append(line.chip);
  line.switchTimer = setTimeout(() => endSwitch(line), line.switchUntil - Date.now());
}
function endSwitch(line) {
  clearTimeout(line.switchTimer);
  if (!line.switchable) return;
  line.switchable = false;
  line.el.classList.remove('can-switch');
  if (line.chip && !line.rehearing) { line.chip.remove(); line.chip = null; }
  if (popFor === line) closePop();
  if (!line.rehearing) line.pcm = null;
}
function langPop(line, anchor) {
  const pop = $('namePop');
  if (!(line.switchable || canKeep(line)) || line.gone) return;
  if (popFor === line && pop.dataset.kind === 'lang' && !pop.classList.contains('hidden')) { closePop(); return; }
  popFor = line; pop.dataset.kind = 'lang';
  pop.innerHTML = '';
  line.lang = line.lang || $('lang').value;
  pop.append(h('div.h', {}, line.rehearing ? 'Hearing it again in ' + shortName(line.lang) + '…' : 'Heard as ' + shortName(line.lang) + '. Hear this line in:'));
  /* Only the last 20 seconds' sound is held when the meeting's isn't kept. */
  if (line.switchable && !canKeep(line)) {
    const left = Math.max(0, line.switchUntil - Date.now());
    const bar = h('div.tbar');
    bar.style.setProperty('--from', String(left / SWITCH_MS));
    bar.style.animationDuration = left + 'ms';
    pop.append(bar);
  }
  const quick = QUICK_LANGS.includes($('lang').value) ? QUICK_LANGS : [$('lang').value, ...QUICK_LANGS];
  let all = null, after = null;
  const go = (c) => {
    const rest = all && all.checked, more = after && after.checked;
    closePop();
    if (rest && $('lang').value !== c) { $('lang').value = c; $('lang').dispatchEvent(new Event('change')); }
    if (more) rehearFrom(line, c); else rehear(line, c);
  };
  for (const c of quick) {
    const now = c === line.lang;
    pop.append(h('button.opt', { type: 'button', disabled: now || !!line.rehearing, onclick: () => go(c) }, langLabel(c), h('small', {}, now ? '✓ now' : '')));
  }
  const more = fillLangSelect(h('select', { 'aria-label': 'Another language' }), { skip: quick, first: { '': 'Another language…' } });
  more.value = '';
  more.disabled = !!line.rehearing;
  more.addEventListener('change', () => { if (more.value) go(more.value); });
  pop.append(more);
  if (canKeep(line)) {
    after = h('input', { type: 'checkbox' });
    pop.append(h('label', {}, after, 'And every line after this one'));
  }
  all = h('input', { type: 'checkbox' });
  pop.append(h('label', {}, all, 'Also for the rest of the meeting'));
  pop.classList.remove('hidden');
  const r = anchor.getBoundingClientRect();
  pop.style.top = Math.max(8, Math.min(r.bottom + 4, window.innerHeight - pop.offsetHeight - 8)) + 'px';
  pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8)) + 'px';
  (pop.querySelector('button.opt:not([disabled])') || more).focus();
}
async function rehear(line, lang, quiet) {
  if (line.gone || line.rehearing) return false;
  if (!line.pcm && canKeep(line)) line.pcm = await soundOf(line);
  if (!line.pcm || line.gone || line.rehearing) return false;
  const was = { lang: line.lang, langSet: line.langSet };
  line.rehearing = true; rehearN++;
  line.lang = lang; line.langSet = true;          // a second hearing in the old language no longer applies
  line.el.classList.add('rehearing');
  if (line.chip) line.chip.textContent = shortName(lang) + '…';
  let r;
  try {
    r = await api.meeting.hear({ wav: wav(line.pcm), who: line.who, prev: line.prevText || '', lang, at: line.t, purpose: quiet ? 'refine' : undefined });
    if (r && r.ok && r.engine === 'none') r = { ok: false, message: r.note || 'no answer' };
  } catch (e) { r = { ok: false, message: String(e.message || e) }; }
  line.rehearing = false; rehearN--;
  line.el.classList.remove('rehearing');
  const text = r && r.ok ? tidyText(r.text) : '';
  if (line.gone) { /* removed meanwhile */ }
  else if (text && !NOISE.test(text)) {
    line.text = text;
    line.el.querySelector('.txt').textContent = text;
    if (line.misheard) markMisheard(line, false);
    line.rough = r.engine === 'whisper' && lang !== 'en';
    line.el.classList.toggle('rough', line.rough);
    const v = room.get(line.voice);
    if (v && line.counted) v.last = text;
    dockPush();
  } else {
    line.lang = was.lang; line.langSet = was.langSet;
    if (!quiet) toast(r && !r.ok ? 'Couldn’t hear that line again: ' + (r.message || r.error || 'no answer') : 'Nothing came back in ' + shortName(lang) + ', so the line stays as it was.', true);
  }
  if (line.switchable) { if (line.chip) line.chip.textContent = shortName(line.lang); }
  else { if (line.chip) { line.chip.remove(); line.chip = null; } line.pcm = null; }
  const heardOk = !!(text && !NOISE.test(text) && !line.gone);
  if (heardOk && line.committed) commit();
  return heardOk;
}
/* Every line from this one on, heard again from the kept sound: for when
   the language was wrong for a while. Two at a time. */
let rehearRun = null;
async function rehearFrom(first, lang) {
  if (rehearRun) { toast('Still hearing the earlier lines again', true); return; }
  const todo = lines.filter((l) => l.t >= first.t && !l.gone && !l.pending && l.text && !l.el.classList.contains('live') && canKeep(l));
  if (!todo.length) { rehear(first, lang); return; }
  rehearRun = { n: 0, ok: 0 };
  toast('Hearing ' + todo.length + (todo.length === 1 ? ' line' : ' lines') + ' again in ' + shortName(lang) + '…');
  let i = 0;
  const worker = async () => { while (i < todo.length && M) { const l = todo[i++]; if (await rehear(l, lang, true)) rehearRun.ok++; rehearRun.n++; } };
  try { await Promise.all([worker(), worker()]); }
  finally {
    toast(rehearRun.ok + ' of ' + todo.length + ' lines heard again in ' + shortName(lang) + (rehearRun.ok < todo.length ? '. The rest stay as they were.' : '.'), rehearRun.ok < todo.length);
    rehearRun = null;
    commit();
  }
}
/* With the meeting's sound kept, any line's time opens the language choice. */
$('transcript').addEventListener('click', (e) => {
  const tEl = e.target.closest('.line .t');
  if (!tEl || !soundKept()) return;
  const line = lines.find((l) => l.el === tEl.closest('.line'));
  if (line && canKeep(line)) { e.stopPropagation(); langPop(line, tEl); }
});

/* No live words for this input after all: the clip path picks up from the
   first audio that wasn't final. */
function liveFailed(who, why, frames) {
  const t = tracks[who];
  if (!t) return;
  if (t.liveLine) { removeLine(t.liveLine); t.liveLine = null; }
  t.chunker.t = frames.length ? frames[0].t : t.clock;
  for (const f of frames) t.chunker.push(f.pcm, f.rms);
  if (!warned.live) { warned.live = true; toast('Live words are off for this meeting (' + why + '). Lines will arrive a few seconds behind.', true); }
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
  const { who, clip } = job;
  /* Who spoke, and where it changes hands inside this clip. */
  let parts = null;
  if (useVoice(who)) {
    /* Usually well under a second. A computer short of memory can stall it:
       the transcript never waits on it for long. */
    const r = await Promise.race([
      api.voice.analyse({ pcm: clip.pcm }),
      new Promise((done) => setTimeout(() => done({ ok: false, slow: true }), 8000)),
    ]).catch((e) => ({ ok: false, message: String(e.message || e) }));
    if (r.ok) { slowVoice = 0; parts = room.pieces(who, r.turns || [], clip.seconds); }
    else if (r.slow) { parts = []; if (++slowVoice >= 3) voiceFailed('this computer is too busy right now'); }
    else voiceFailed(r.message);
  }
  if (!parts || !parts.length) parts = [{ voice: (parts && tracks[who] && tracks[who].lastVoice) || standIn(who), from: 0, to: clip.seconds }];
  const jobs = parts.map((p, i) => {
    const line = i === 0 ? job.line : addLine({ who, t: clip.t0 + p.from, text: 'listening…', pending: true });
    line.voice = p.voice;
    paint(line);
    const pcm = parts.length === 1 ? clip.pcm : clip.pcm.subarray(Math.floor(p.from * RATE), Math.min(clip.pcm.length, Math.ceil(p.to * RATE)));
    line.sFrom = clip.t0 + (parts.length === 1 ? 0 : p.from); line.dur = pcm.length / RATE;
    return { line, pcm };
  });
  /* In order, so each piece is heard with the one before it as context. */
  for (const j of jobs) await transcribe(who, j.line, j.pcm);
}
async function transcribe(who, line, pcm) {
  const t = tracks[who];
  line.prevText = t ? t.prev : '';
  const r = await api.meeting.hear({ wav: wav(pcm), who, prev: t ? t.prev : '', lang: $('lang').value, at: t ? line.t - t.from : line.t });
  const text = r.ok ? (r.text || '').trim() : '';
  if (!r.ok) {
    if (['no_key', 'bad_code', 'bad_key', 'keys_locked'].includes(r.error)) alertBox(r.message);
    line.text = '';
    line.pending = false;              // a failed line never holds up the lines after it
    line.el.classList.remove('pending');
    line.failed = true;
    /* The connection dropped and nothing on this computer could hear it:
       the line waits, with its sound, and is heard once you're back. */
    if (r.error === 'offline' || /^http_5/.test(r.error || '')) {
      line.waitNet = true;
      line.el.classList.add('offline', 'wait-net');
      line.el.querySelector('.txt').textContent = 'No connection. Heard once you’re back online.';
      holdOffline(line, pcm);
      if (warned.offline !== 'waiting') {
        warned.offline = 'waiting';
        toast('The internet dropped. Lines keep their sound and are heard once you’re back online.' + (hasBackup() ? '' : ' Tip: an offline model in Models keeps hearing meanwhile.'), true);
      }
    } else line.el.querySelector('.txt').textContent = '[couldn’t transcribe this part]';
  } else if (!text || /^\[?(inaudible|silence|no speech)\]?\.?$/i.test(text)) {
    removeLine(line);
  } else {
    line.text = text;
    line.pending = false;
    line.rough = r.engine === 'whisper' && $('lang').value !== 'en';
    line.el.classList.remove('pending');
    line.el.classList.toggle('rough', line.rough);
    /* No internet: the backup offline model heard it. Once the connection
       is back, the usual model hears those lines again. */
    line.offline = !!r.backup;
    line.el.classList.toggle('offline', line.offline);
    if (r.backup) {
      if (r.why !== 'quota') holdOffline(line, pcm);
      if (warned.offline !== r.why) { warned.offline = r.why; toast(OFFLINE_SAY[r.why] ? OFFLINE_SAY[r.why](r.backup) : OFFLINE_SAY.offline(r.backup)); }
    } else {
      if (warned.offline && warned.offline !== 'quota') toast(warned.offline === 'waiting' ? 'Back online. The lines that waited are being heard now.' : 'Back online. The lines heard offline are being heard again.');
      warned.offline = false;
      catchUp();
    }
    line.el.querySelector('.txt').textContent = text;
    if (t) t.prev = text.slice(-300);
    dedupe(line);
    if (!line.gone) { settle(line); offerSwitch(line, pcm); }
  }
  scroll();
}
/* The backup offline model (engines.js) hears while the internet is down.
   Its lines keep their sound, up to 45 minutes of it, and are heard again
   by the usual model once a clip gets through. */
const OFFLINE_SAY = {
  offline: (name) => 'The internet dropped, so ' + name + ' is hearing on this computer. Those lines are heard again once you’re back online.',
  server: (name) => 'Cocoon Cloud isn’t answering, so ' + name + ' is hearing on this computer for now.',
  quota: (name) => 'That’s today’s Cocoon Cloud use, so ' + name + ' is hearing on this computer for the rest of the meeting.',
};
const offlineLines = [];
let catchingUp = false;
/* With the meeting's sound kept, a held line reads its sound back from it
   (no limit); without, up to 45 minutes stay in memory. */
const fromKept = (l) => soundOn() && (l.dur || 0) >= 0.4;
const hasBackup = () => !!(settings && settings.offlineBackup !== false && settings.hear !== 'local' && (settings.whisperDownloaded || []).length);
function holdOffline(line, pcm) {
  if (offlineLines.some((x) => x.line === line)) return;
  if (fromKept(line)) { offlineLines.push({ line, pcm: null }); return; }
  let held = offlineLines.reduce((n, x) => n + (x.pcm ? x.pcm.length : 0), 0);
  while (held + pcm.length > 45 * 60 * RATE) {
    const i = offlineLines.findIndex((x) => x.pcm);
    if (i < 0) break;
    held -= offlineLines[i].pcm.length;
    letGo(offlineLines.splice(i, 1)[0].line);
  }
  offlineLines.push({ line, pcm });
}
/* A line whose sound is gone: what the offline model heard stays; a line
   nobody heard says so. */
function letGo(line) {
  if (!line.waitNet) return;
  line.waitNet = false;
  line.el.classList.remove('wait-net', 'offline');
  line.el.querySelector('.txt').textContent = '[couldn’t transcribe this part]';
}
let lastCatchUp = 0;
async function catchUp() {
  if (catchingUp) return;
  catchingUp = true;
  try {
    while (offlineLines.length && M) {
      lastCatchUp = Date.now();
      const { line } = offlineLines[0];
      if (line.gone || !line.el.isConnected) { offlineLines.shift(); continue; }
      const pcm = offlineLines[0].pcm || (fromKept(line) ? await soundOf(line) : null);
      if (!pcm) { offlineLines.shift(); letGo(line); continue; }   // the sound was deleted (notes only)
      /* The careful pass: it never falls back to the offline model, so a
         failure just means still offline. */
      const r = await api.meeting.hear({ wav: wav(pcm), who: line.who, prev: line.prevText || '', lang: $('lang').value, at: line.t, purpose: 'refine' }).catch(() => ({ ok: false }));
      if (!r.ok || r.backup || r.engine === 'none') break;   // still offline: try again later
      offlineLines.shift();
      const text = tidyText(r.text);
      if (text && !NOISE.test(text)) {
        line.text = text; line.el.querySelector('.txt').textContent = text;
        if (line.waitNet) {
          line.failed = false; line.waitNet = false;
          if (!line.voice) line.voice = standIn(line.who);
          const v = room.get(line.voice);
          if (v && !line.counted) { v.lines++; line.counted = true; v.last = text; }
          paint(line);
          dockPush();
        }
      } else if (line.waitNet) { line.waitNet = false; removeLine(line); continue; }
      line.offline = false;
      line.el.classList.remove('offline', 'wait-net');
    }
    commit();
  } finally { catchingUp = false; }
}

/* When both inputs are hearing speech, a line may be about to turn out to
   be an echo (the microphone hearing the call). Its voice is only counted,
   numbered and read for clues once that has had a few seconds to show. */
const waiting = new Set();
const echoRisk = () => tracks.me && tracks.them && Date.now() - tracks.me.lastSpeech < 10_000 && Date.now() - tracks.them.lastSpeech < 10_000;
function settle(line) {
  if (!echoRisk()) { heard(line); return; }
  line.waiting = true;
  waiting.add(line);
  setTimeout(() => settleNow(line), 6000);
}
function settleNow(line) {
  if (!waiting.delete(line)) return;
  line.waiting = false;
  if (!line.gone) heard(line);
}

/* Without headphones the microphone also hears the call. When a "Me" line
   repeats a "Them" line from the same moment, it's the speakers: drop it. */
/* Vowel signs (\p{M}) stay: without them Sinhala and Tamil words fall apart. */
const words = (s) => new Set(String(s).toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 1));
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
    endSwitch(me);
    if (me.counted) { const v = room.get(me.voice); if (v) v.lines--; me.counted = false; relabel(); }
    me.el.classList.add('gone');
    setTimeout(() => me.el.remove(), 900);
    return;
  }
}

function addLine({ who, t, text, pending: p }) {
  $('empty') && $('empty').remove();
  const el = h('div.line.' + who + (p ? '.pending' : ''));
  const av = h('span.av', { 'aria-hidden': 'true' });
  const w = h('button.who', { type: 'button' }, who === 'me' ? (room.mode === 'room' ? 'Room' : 'You') : 'Them');
  const liveTag = h('span.live-tag');
  const head = h('div.lh', {}, w, liveTag, h('span.t', soundOn() ? { title: 'Hear this line again, in any language' } : {}, mmss(t)));
  const tx = h('div.txt', {}, text);
  el.append(av, h('div.lb', {}, head, tx, h('div.ident', {}, h('i'), h('span'))));
  plainAvatar(av, who);
  /* keep the list in time order */
  const after = [...lines].reverse().find((l) => l.t <= t && l.el.isConnected);
  const box = $('transcript');
  if (after && after.el.nextSibling) box.insertBefore(el, after.el.nextSibling);
  else if (!after && lines.length && lines[0].el.isConnected) box.insertBefore(el, box.firstChild);
  else box.appendChild(el);
  const line = { id: ++seq, who, t, text, pending: !!p, el, committed: false, voice: null, liveTag };
  w.addEventListener('click', (e) => { e.stopPropagation(); namePop(line, w); });
  tx.addEventListener('click', (e) => {
    if (!line.switchable || String(window.getSelection() || '').trim()) return;
    e.stopPropagation(); langPop(line, tx);
  });
  lines.push(line);
  lines.sort((a, b) => a.t - b.t);
  scroll();
  return line;
}
function removeLine(line) { line.gone = true; endSwitch(line); line.el.remove(); lines = lines.filter((l) => l !== line); }

/* Save settled lines (20 s old, nothing earlier still waiting) in time order.
   When a name has changed since lines were saved, the file is written again
   whole, so it always carries the latest names. One save at a time. */
let saving = Promise.resolve();
const said = (l) => !l.gone && !l.pending && !l.failed && l.text;
const whoOf = (l) => (l.voice ? room.label(l.voice) : l.who === 'me' ? 'Me' : 'Them');
const fileLine = (l) => '[' + mmss(l.t) + '] ' + whoOf(l) + ': ' + l.text.replace(/\n+/g, ' ') + '\n';
function commit(all) { saving = saving.then(() => saveLines(all)).catch(() => {}); return saving; }
async function saveLines(all) {
  if (!M) return;
  const cutoff = all ? Infinity : elapsed() - 20;
  const out = [];
  for (const l of lines) {
    if (l.t > cutoff) break;
    if ((l.pending || l.waiting || l.refining || l.unsure || ((l.switchable || l.rehearing) && !l.gone)) && !all) break;
    if (l.committed) continue;
    l.committed = true;
    if (said(l)) { l.written = true; l.savedAs = whoOf(l); l.savedText = l.text; out.push({ t: l.t, who: l.savedAs, text: l.text }); }
  }
  /* A line heard late (it waited for the connection) goes in its place. */
  const late = lines.filter((l) => l.committed && !l.written && said(l));
  for (const l of late) l.written = true;
  /* A saved line that changed since (renamed, or heard again) rewrites the file. */
  const renamed = late.length > 0 || lines.some((l) => l.written && (l.savedAs !== whoOf(l) || l.savedText !== l.text) && !out.some((o) => o.t === l.t && o.text === l.text));
  if (renamed) {
    const text = (baseTranscript ? baseTranscript + '\n' : '') + lines.filter((l) => l.written && !l.gone).map((l) => { l.savedAs = whoOf(l); l.savedText = l.text; return fileLine(l); }).join('');
    await api.meeting.transcript({ id: M.id, text });
  } else if (out.length) await api.meeting.lines({ id: M.id, lines: out });
  /* Which input each saved line came from, so it can be heard again after the meeting. */
  if ((renamed || out.length) && soundOn()) api.sound.index({ id: M.id, lines: lines.filter((l) => l.written && !l.gone).map((l) => ({ t: l.t, from: lineFrom(l), dur: l.dur || 0, src: l.who })) });
}
const liveTranscript = () => lines.filter(said).map((l) => '[' + mmss(l.t) + '] ' + whoOf(l) + ': ' + l.text).join('\n');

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
let lastCommit = 0, lastTidy = 0, lastAI = 0, warned = {};
function tick() {
  if (!M || state === 'done') return;
  const e = elapsed();
  $('clock').textContent = fmt(e);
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
    /* Lines waiting for the connection: try again every 30 seconds. */
    if (offlineLines.length && !catchingUp && now - lastCatchUp > 30_000 && navigator.onLine !== false) { lastCatchUp = now; catchUp(); }
    if (now - lastTidy > 30_000) { lastTidy = now; if (room.tidy().length) relabel(); }
    if (now - lastAI > 60_000) { lastAI = now; aiPass(false); }
  }
  consent.tick();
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
  $('statusWord').textContent = state === 'paused' ? 'Paused' : state === 'ending' ? 'Finishing' : state === 'done' ? 'Done' : 'Recording';
  $('eq').classList.toggle('hidden', state === 'done' || state === 'ending');
  $('pauseBtn').textContent = state === 'paused' ? 'Resume' : 'Pause';
  $('pauseBtn').disabled = state === 'done' || state === 'ending';
  $('stopBtn').classList.toggle('hidden', state === 'done');
  $('pauseBtn').classList.toggle('hidden', state === 'done');
  $('foot').classList.toggle('hidden', state === 'done');
  showView();
  dockPush();
}

/* ── Transcript or Just record ──
   Just record hides the lines, the speaker questions and the live cards
   while the meeting runs: it keeps hearing and naming voices as usual,
   and everything shows once the meeting ends. */
const quietNow = () => view === 'quiet' && state !== 'done' && state !== 'ending';
function showView() {
  const q = quietNow();
  document.body.classList.toggle('quiet', q);
  document.body.classList.toggle('q-paused', state === 'paused');
  for (const b of $('viewSeg').children) { const on = b.dataset.v === view; b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); }
  $('viewSeg').parentElement.classList.toggle('hidden', state === 'done' || state === 'ending');
  if (q && $('tabs').querySelector('[data-tab=ask]').classList.contains('on')) tab('live');
  quietCount();
}
function quietCount() {
  if (!quietNow()) return;
  const n = lines.filter(said).length;
  $('quietHead').textContent = state === 'paused' ? 'Paused' : 'Recording';
  $('quietCount').textContent = n ? n + (n === 1 ? ' line' : ' lines') + ' heard so far' : 'Listening…';
}
setInterval(quietCount, 2000);
$('viewSeg').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b || b.dataset.v === view) return;
  view = b.dataset.v;
  showView();
  dockPush();
  if (view === 'transcript') { follow = true; scroll(); }
  settings.meetingView = view;
  await api.settings.set({ meetingView: view });
  toast(view === 'quiet' ? 'Just recording. Everything shows when you stop.' : 'Showing the transcript');
});

/* ── controls ── */
$('pauseBtn').addEventListener('click', () => {
  if (state === 'live') {
    state = 'paused'; pausedAt = Date.now();
    for (const t of Object.values(tracks)) { t.track.pause(); t.chunker.flush(); flushSound(t); if (t.live && !t.live.failed) t.live.finish(); }
  } else if (state === 'paused') {
    pausedMs += Date.now() - pausedAt; state = 'live';
    for (const t of Object.values(tracks)) {
      t.chunker.t = t.clock = t.sclock = elapsed();
      t.track.resume();
      if (t.live && !t.live.failed) t.live.start(t.clock);
    }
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
$('collapseBtn').addEventListener('click', () => api.panel.collapse(true));
$('title').addEventListener('change', () => {
  if (!M) return;
  M.title = $('title').value.trim();
  dockPush();
  api.meeting.update({ id: M.id, patch: { title: M.title } });
});
$('lang').addEventListener('change', () => {
  if (!M) return;
  api.meeting.update({ id: M.id, patch: { lang: $('lang').value } });
  for (const t of Object.values(tracks)) if (t.live) t.live.setLang($('lang').value);
});
$('consentBtn').addEventListener('click', async () => {
  await navigator.clipboard.writeText(consentText(settings));
  toast('Consent message copied: paste it in the meeting chat');
  consent.copied();
});

async function stop() {
  if (state === 'done' || state === 'ending') return;
  state = 'ending'; setStatus();
  consent.hush();
  for (const t of Object.values(tracks)) { t.chunker.flush(); t.track.stop(); flushSound(t); }
  for (const t of Object.values(tracks)) t.level = 0;
  /* the last live words, then the last clips */
  await Promise.all(Object.values(tracks).map((t) => (t.live && !t.live.failed ? t.live.finish() : null)));
  for (const t of Object.values(tracks)) {
    const rest = t.live && !t.live.failed ? t.live.leftover() : [];
    if (!rest.length) continue;
    t.chunker.t = rest[0].t;
    for (const f of rest) t.chunker.push(f.pcm, f.rms);
    t.chunker.flush();
  }
  const t0 = Date.now();
  while ((pending.length || inFlight || liveBusy) && Date.now() - t0 < 60_000) await new Promise((r) => setTimeout(r, 300));
  while ((refining || refineQ.length) && Date.now() - t0 < 15_000) await new Promise((r) => setTimeout(r, 300));
  while (rehearN && Date.now() - t0 < 30_000) await new Promise((r) => setTimeout(r, 300));
  /* Lines that waited for the connection get one more try before the notes. */
  if (offlineLines.length) await Promise.race([catchUp(), new Promise((r) => setTimeout(r, 90_000))]);
  for (const l of lines) endSwitch(l);
  /* One last look at who is who before the notes are written. */
  for (const l of [...waiting]) settleNow(l);
  if (room.tidy().length) relabel();
  await Promise.race([aiPass(true), new Promise((r) => setTimeout(r, 25_000))]).catch(() => {});
  /* Short bits nobody named join the voice they clearly sound like. */
  if (room.settle().length) relabel();
  await consent.onStop();
  await commit(true);
  await saveMeta();
  if (voiceOn && settings.speakers && settings.speakers.remember) await api.voice.save(room.prints()).catch(() => {});
  await api.meeting.end();
  state = 'done'; setStatus();
  $('clock').textContent = fmt(elapsed());
  if (soundOn()) setTimeout(() => toast((M && M.soundMode === 'keep' ? 'The recording is saved in the meeting’s folder. ' : settings && settings.soundUntil === 'checked' ? 'The sound is kept, locked, until you’ve checked the meeting. ' : 'The sound is kept for 5 minutes, then deleted. ') + (settings && settings.soundUntil === 'checked' ? 'Open it in Cocoon Notes to hear any line again, then press Done checking.' : 'Wrong language somewhere? Open the meeting in Cocoon Notes to hear it again from any line.')), 2500);
  tab('notes');
  write();
}

/* ── my notes ── */
/* My notes folds away to give the transcript more room; the panel remembers. */
function foldPad(folded) {
  $('pad').classList.toggle('folded', folded);
  $('padToggle').setAttribute('aria-expanded', String(!folded));
  try { localStorage.setItem('padFolded', folded ? '1' : ''); } catch { /* fine */ }
}
$('padToggle').addEventListener('click', () => foldPad(!$('pad').classList.contains('folded')));
try { if (localStorage.getItem('padFolded')) foldPad(true); } catch { /* fine */ }

/* The little level bars beside the clock: the louder of the two inputs. */
const eqBars = [...$('eq').children], eqShape = [0.55, 1, 0.75, 0.9];
setInterval(() => {
  if (document.hidden) return;
  const lv = state === 'live' ? Math.max(tracks.me ? tracks.me.level : 0, tracks.them ? tracks.them.level : 0) : 0;
  eqBars.forEach((b, i) => { b.style.transform = 'scaleY(' + Math.max(0.2, Math.min(1, lv * eqShape[i] * (0.8 + Math.random() * 0.4))).toFixed(2) + ')'; });
}, 120);

let padTimer = null;
$('myNotes').addEventListener('input', () => {
  clearTimeout(padTimer);
  padTimer = setTimeout(() => { if (M) api.meeting.myNotes({ id: M.id, text: $('myNotes').value }); readCues(false); }, 1200);
});
$('myNotes').addEventListener('blur', () => readCues(true));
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
/* Sketches and photos: drawn in the main window, added from here. */
$('sketchBtn').addEventListener('click', () => {
  if (!M) { toast('Start the notes first', true); return; }
  api.panel.openHome({ view: 'sketch', id: M.id });
});
async function addPhotos(files) {
  if (!M) { toast('Start the notes first', true); return; }
  const { photoToJpeg } = await import('./home-pictures.js');
  let n = 0;
  for (const f of [...files].slice(0, 20)) {
    try {
      const { jpeg, w, h } = await photoToJpeg(f);
      const r = await api.pictures.add({ id: M.id, kind: 'photo', jpeg, name: f.name || 'Pasted picture', w, h });
      if (!r.ok) throw new Error(r.message);
      n++;
    } catch (e) { toast(e.message || String(e), true); }
  }
  if (n) toast(n === 1 ? 'Photo added: the AI is reading it into the notes' : n + ' photos added');
}
$('photoBtn').addEventListener('click', () => $('photoFile').click());
$('photoFile').addEventListener('change', (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) addPhotos(fs); });
/* A picture pasted anywhere in the panel (even in My notes, which only takes text). */
document.addEventListener('paste', (e) => {
  const fs = [...((e.clipboardData && e.clipboardData.files) || [])].filter((f) => /^image\//.test(f.type));
  if (!fs.length) return;
  e.preventDefault();
  addPhotos(fs);
});

$('shotBtn').addEventListener('click', async () => {
  const r = await api.meeting.shot();
  if (!r.ok) alertBox(r.message, settings.platform === 'darwin' && /permission/i.test(r.message) ? { label: 'Open the setting', go: () => api.perms.ask('screen') } : null);
});
api.meeting.onShot((s) => {
  const img = h('img', { src: s.url, alt: '' });
  const x = h('button.x', { type: 'button', title: 'Leave it out of the notes' }, '×');
  const d = h('div.shot', { title: 'Taken at ' + mmss(s.t) + (s.reason === 'auto' ? ' (auto)' : '') + '. × leaves it out of the notes.' },
    img, h('span', {}, 'Screenshot · ' + mmss(s.t)), x);
  x.onclick = (e) => {
    e.stopPropagation();
    const use = d.classList.toggle('off') === false;
    x.title = use ? 'Leave it out of the notes' : 'Put it back in the notes';
    x.textContent = use ? '×' : '↺';
    api.meeting.shotUse({ id: M.id, index: s.index, use });
  };
  $('strip').appendChild(d);
  $('strip').scrollLeft = $('strip').scrollWidth;
  if (s.reason !== 'auto') toast('Screenshot saved');
});
$('autoShots').addEventListener('change', () => api.settings.set({ autoShots: $('autoShots').checked }));

/* ── Insights: live cards, questions asked of you, your past meetings, the web ──
   Every half minute or so of new talk (sooner when someone ends a line with
   a question), the latest lines go to the main process (assist.js). Cards
   arrive newest on top; older ones fold to their topic. */
const CHIPS = [...document.querySelectorAll('#chips button')].map((b) => b.textContent);
const ins = { busy: false, at: 0, n: 0, lastQ: '', lastQAt: 0, topics: [], given: [], unseen: 0, backoff: 0, lastTopic: '', lastSearch: '' };
const insOn = () => !settings || !settings.assist || settings.assist.live !== false;
const insNorm = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const dayOf = (d) => { if (!d) return ''; const x = new Date(d + 'T12:00:00'); return isNaN(x) ? d : x.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); };
const partsSpan = (parts) => h('span', null, (parts || []).map(([t, hit]) => (hit ? h('mark', null, t) : t)));
const recentText = (n) => lines.filter(said).slice(-12).map((l) => whoOf(l) + ': ' + l.text).join('\n').slice(-n);

function insReset() {
  Object.assign(ins, { busy: false, at: 0, n: 0, lastQ: '', lastQAt: 0, topics: [], given: [], unseen: 0, backoff: 0, lastTopic: '', lastSearch: '' });
  for (const c of $('feed').querySelectorAll('.card-i')) c.remove();
  $('feedEmpty').classList.remove('hidden');
  $('insLive').checked = insOn();
  $('insWeb').checked = !!(settings && settings.assist && settings.assist.autoWeb);
  setInsState(insOn() ? 'Insights appear as the conversation gets going.' : 'Live insights are off. Questions below still work.');
  showUnseen();
}
function setInsState(text, err) { const e = $('insState'); e.textContent = text; e.classList.toggle('err', !!err); e.title = text; }
function showUnseen() {
  const b = $('tabs').querySelector('[data-tab=ask]');
  b.textContent = 'Insights';
  if (ins.unseen) b.append(h('span.count', null, String(Math.min(ins.unseen, 9))));
}
function feedAdd(card) {
  $('feedEmpty').classList.add('hidden');
  const feed = $('feed');
  feed.prepend(card);
  feed.scrollTop = 0;
  const all = feed.querySelectorAll('.card-i');
  for (let i = 40; i < all.length; i++) all[i].remove();
  if (!$('tabs').querySelector('[data-tab=ask]').classList.contains('on')) { ins.unseen++; showUnseen(); }
  setTimeout(() => card.classList.remove('fresh'), 6000);
}

/* What your past meetings, people and map say. Opens in the main window. */
function mapWhere(r) {
  if (r.kind === 'person') return 'Person · ' + r.title;
  if (r.kind === 'company') return 'Company · ' + r.title;
  if (r.kind === 'mapnote') return 'Your note on the map';
  return [r.meeting && r.meeting.title, r.meeting && dayOf(r.meeting.date), r.time].filter(Boolean).join(' · ');
}
function mapList(items) {
  return h('div.ci-map', null, items.map((r) => h('button', { type: 'button', title: 'Open it in Cocoon Notes', onclick: () => api.panel.openHome({ view: 'find-open', item: r }) },
    h('span.where', null, (r.n ? '[' + r.n + '] ' : '') + mapWhere(r)), r.who ? h('b', null, r.who + ': ') : null, partsSpan(r.parts))));
}

function cueCard(c, t) {
  const card = h('div.card-i.fresh.cue', null, h('div.ci-head', null, h('b', null, c.topic || 'In the conversation'), h('span.ci-time', null, mmss(t))));
  if (c.points.length) card.append(h('div', null, h('div.ci-sec', null, 'You could say'), h('ul', null, c.points.map((p) => h('li', null, p)))));
  if (c.facts.length) card.append(h('div', null, h('div.ci-sec', null, 'Said here'), h('ul', null, c.facts.map((f) => h('li.ci-fact', null, f.text, f.at ? h('i', null, ' · ' + f.at) : null)))));
  if (c.map && c.map.length) card.append(h('div', null, h('div.ci-sec', null, 'From your meetings'), mapList(c.map)));
  if (c.searches.length) {
    card.append(h('div', null, h('div.ci-sec', null, 'Look it up'),
      h('div.ci-looks', null, c.searches.map((q) => h('button', { type: 'button', title: 'Search the web for this, with sources', onclick: (e) => { e.stopPropagation(); webInto(card, q); } }, q)))));
  }
  card.addEventListener('click', (e) => { if (card.classList.contains('small') && !e.target.closest('button,a')) { card.classList.remove('small'); card.classList.add('kept'); } });
  return card;
}

/* A web search, answered under the card it came from. */
async function webInto(card, q, context, also) {
  const box = h('div.ci-web', null, h('div.ci-sec', null, 'Web · ' + q), h('div.ci-answer.hint', null, h('span.spin'), ' Searching the web…'));
  card.classList.remove('small');
  card.append(box);
  const r = await api.assist.research({ question: q, context: context != null ? context : recentText(1200), lang: settings.notesLang, also: also || '' });
  const a = box.querySelector('.ci-answer');
  a.classList.remove('hint');
  a.textContent = r.ok ? (r.answer || 'No answer came back. Try other words.') : (r.message || 'The search didn’t work.');
  if (r.ok && r.sources && r.sources.length) {
    /* Gemini's sources are Google redirect links titled with the site, so
       the address is shown only when it says something the title doesn't. */
    const site = (x) => { const host = hostOf(x.url); return !host || host === x.title || /(^|\.)(vertexaisearch\.cloud\.google\.com|googleusercontent\.com)$/.test(host) ? '' : host; };
    box.append(h('div.ci-src', null, r.sources.map((x, i) => h('a', { title: site(x) ? x.url : x.title, onclick: () => api.link.open(x.url) }, (i + 1) + '. ' + x.title + ' ', h('span', null, site(x))))));
  }
  if (r.ok && r.searched && r.searched.length) box.append(h('div.ci-searched', null, 'Searched for ' + r.searched.map((x) => '“' + x + '”').join(', ')));
}

/* An answer from this meeting and your past ones, with Research it below. */
function fillAnswer(card, r, q, web = true, also = '') {
  const a = card.querySelector('.ci-answer');
  a.classList.remove('hint');
  a.textContent = r.ok ? (r.answer || 'No answer came back.') : (r.message || 'Couldn’t answer that.');
  if (r.ok && r.sources && r.sources.length) card.append(h('div', null, h('div.ci-sec', null, 'From your meetings'), mapList(r.sources.slice(0, 4))));
  if (!web) return;
  const can = r.web !== false;
  card.append(h('div.ci-acts', null, h('button.btn.sm', {
    type: 'button', disabled: can ? null : true,
    title: can ? 'Search the web for this, with sources' : 'Web search needs Cocoon Cloud, Claude, Gemini, OpenAI or OpenRouter for Live insights (Settings)',
    onclick: (e) => { e.currentTarget.parentElement.remove(); webInto(card, q, undefined, also); },
  }, '⌕ Research it on the web')));
}

/* Someone asked you something: draft what you could say. */
async function questionCard(q) {
  const who = q.who && !/^(them|someone|unknown)$/i.test(q.who) ? q.who : 'Someone';
  const card = h('div.card-i.fresh.mine-q', null, h('div.ci-head', null, h('b', null, who + ' asked you'), h('span.ci-time', null, q.at || mmss(elapsed()))),
    h('div.ci-q', null, '“' + q.text + '”'), h('div.ci-answer.hint', null, h('span.spin'), ' Drafting an answer from this meeting and your past ones…'));
  feedAdd(card);
  const also = ins.lastSearch;   // the topic's own search runs beside the question
  const r = await api.assist.reply({ id: M.id, question: q.text, who, transcript: liveTranscript(), mode: 'reply' });
  fillAnswer(card, r, q.text, true, also);
}

/* Your own question, from the bar or a chip. Chips ask this meeting only. */
async function ask(q) {
  q = String(q || '').trim();
  if (!M || !q) return;
  const chip = CHIPS.includes(q);
  const card = h('div.card-i.fresh.ask', null, h('div.ci-head', null, h('b.ci-q', null, q), h('span.ci-time', null, mmss(elapsed()))),
    h('div.ci-answer.hint', null, h('span.spin'), chip ? ' Reading the meeting…' : ' Looking in this meeting and your past ones…'));
  feedAdd(card);
  const r = chip
    ? await api.meeting.ask({ id: M.id, question: q, transcript: liveTranscript() })
    : await api.assist.reply({ id: M.id, question: q, transcript: liveTranscript(), mode: 'ask' });
  fillAnswer(card, r, q, !chip);
}
$('chips').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) ask(b.textContent); });
$('askForm').addEventListener('submit', (e) => { e.preventDefault(); const q = $('askInput').value; $('askInput').value = ''; ask(q); });

/* When to look again: three new lines and 25 s, a question from someone
   else after 8 s, or any new line after 90 s. */
function insTick() {
  if (!M || state !== 'live' || !insOn() || quietNow() || ins.busy || Date.now() < ins.backoff) return;
  const heard = lines.filter(said);
  const n = heard.length;
  if (!n || heard.reduce((a, l) => a + l.text.length, 0) < 160) return;
  const fresh = n - ins.n;
  if (fresh <= 0) return;
  const last = heard[n - 1];
  const asked = whoOf(last) !== 'Me' && /[?？]\s*$/.test(last.text);
  const since = Date.now() - ins.at;
  if ((fresh >= 3 && since >= 25_000) || (asked && since >= 8_000) || since >= 90_000) runCue(n);
}
async function runCue(n) {
  ins.busy = true; ins.at = Date.now(); ins.n = n;
  const transcript = lines.filter(said).slice(-40).map((l) => '[' + mmss(l.t) + '] ' + whoOf(l) + ': ' + l.text).join('\n');
  let r;
  try { r = await api.assist.cue({ id: M.id, transcript, topics: ins.topics, given: ins.given }); } catch (e) { r = { ok: false, message: e.message }; }
  ins.busy = false;
  if (!M) return;
  if (!r || !r.ok) {
    const long = r && ['quota', 'no_key', 'not_approved', 'request_access', 'bad_code', 'no_model', 'bad_key', 'keys_locked'].includes(r.error);
    ins.backoff = Date.now() + (long ? 10 * 60_000 : 60_000);
    setInsState((r && r.message) || 'Live insights paused for a minute.', true);
    return;
  }
  const c = r.cue;
  if (!c || (!c.topic && !c.points.length && !c.question)) { setInsState('Listening for a topic…'); return; }
  setInsState(c.topic ? 'Now: ' + c.topic : 'Listening…');
  if (c.topic || c.points.length) {
    const same = c.topic && insNorm(c.topic) === insNorm(ins.lastTopic);
    const card = cueCard(c, elapsed());
    [...$('feed').querySelectorAll('.card-i.cue')].slice(same ? 0 : 1).forEach((x) => { if (!x.classList.contains('kept')) x.classList.add('small'); });
    feedAdd(card);
    const isNew = c.topic && !ins.topics.some((x) => insNorm(x) === insNorm(c.topic));
    if (isNew) ins.topics.push(c.topic);
    if (isNew && settings.assist && settings.assist.autoWeb && c.web && c.searches[0]) webInto(card, c.searches[0]);
    if (c.topic) ins.lastTopic = c.topic;
    if (c.searches[0]) ins.lastSearch = c.searches[0];
    for (const p of c.points) if (!ins.given.includes(p)) ins.given.push(p);
    ins.given = ins.given.slice(-12); ins.topics = ins.topics.slice(-12);
  }
  if (c.question && insNorm(c.question.text) !== insNorm(ins.lastQ) && Date.now() - ins.lastQAt > 15_000) {
    ins.lastQ = c.question.text; ins.lastQAt = Date.now();
    questionCard(c.question);
  }
}
setInterval(insTick, 3000);
$('insLive').addEventListener('change', async () => {
  const live = $('insLive').checked;
  settings.assist = { ...(settings.assist || {}), live };
  await api.settings.set({ assist: { live } });
  ins.backoff = 0;
  setInsState(live ? 'Listening for a topic…' : 'Live insights are off. Questions below still work.');
});
$('insWeb').addEventListener('change', async () => {
  const autoWeb = $('insWeb').checked;
  settings.assist = { ...(settings.assist || {}), autoWeb };
  await api.settings.set({ assist: { autoWeb } });
  toast(autoWeb ? 'Each new topic gets a quick web search' : 'Web searches only when you ask');
});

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

/* ── who is speaking ── */
async function setupSpeakers() {
  const full = await api.meeting.get(M.id).catch(() => null);
  baseTranscript = String((full && full.transcript) || '').trim();
  const mode = (full && full.mode) || settings.meetingMode || 'call';
  voiceOn = !settings.speakers || settings.speakers.separate !== false;
  const known = voiceOn ? await api.voice.known().catch(() => []) : [];
  room = new Room({ mode, people: (full && full.people) || [], known });
  standIns = {};
  $('mode').value = mode;
  $('agendaIn').value = (full && full.agenda) || '';
  showPeople();
  applyMode();
  if (voiceOn) loadVoice();
  else $('voiceState').textContent = 'Telling voices apart is off in Settings';
}
async function loadVoice() {
  $('voiceState').textContent = 'Getting voice matching ready…';
  const files = {};
  const off = api.models.onProgress((p) => {
    if (p.model !== 'voice' || voiceReady || !p.file) return;
    files[p.file] = [p.status === 'done' ? (files[p.file] || [0, p.total])[1] : p.loaded, p.total || (files[p.file] || [0, 0])[1]];
    let a = 0, b = 0;
    for (const [x, y] of Object.values(files)) { a += x; b += y; }
    if (b > 2e6) $('voiceState').textContent = 'Downloading voice matching, once (33 MB)… ' + Math.min(100, Math.round((a / 33.5e6) * 100)) + '%';
  });
  const r = await api.voice.load().catch((e) => ({ ok: false, message: String(e.message || e) }));
  if (typeof off === 'function') off();
  if (r.ok) { voiceReady = true; $('voiceState').textContent = 'Voice matching on, on this computer'; }
  else voiceFailed(r.message);
}
function voiceFailed(msg) {
  if (voiceBroken) return;
  voiceBroken = true;
  $('voiceState').textContent = 'Voice matching unavailable: lines are labelled by input' + (msg ? ' (' + String(msg).slice(0, 80) + ')' : '');
}
/* Fingerprints are only used once the model is loaded (the first download
   must not hold up the transcript) and where they add something: on a call
   the microphone is always you. */
const useVoice = (who) => voiceOn && voiceReady && !voiceBroken && (room.mode === 'room' || who === 'them');
function standIn(who) {
  if (!standIns[who] || !room.get(standIns[who])) standIns[who] = room.create(who, null, 0, { fallback: true }).id;
  return standIns[who];
}
function applyMode() {
  if (audioIsOff) audioOff(true);
  for (const l of lines) if (l.liveTag) l.liveTag.textContent = liveWhere(l.who);
  relabel();
}
$('mode').addEventListener('change', () => {
  room.mode = $('mode').value;
  api.settings.set({ meetingMode: room.mode });
  applyMode();
  saveMeta();
});

const colour = (id) => 'c' + ((parseInt(String(room.resolve(id)).slice(1), 10) - 1) % 8 + 1);
/* What a voice is called on screen: your own voice reads "You". */
const shown = (label) => (label === 'Me' ? 'You' : label);
/* The round picture beside a line: an initial, or the speaker's number. */
function initial(label) {
  const n = /^speaker (\d+)$/i.exec(label);
  if (n) return n[1];
  const ch = [...String(label).trim()][0] || '?';
  return ch.toUpperCase();
}
function plainAvatar(av, who) {
  const label = who === 'me' ? (room.mode === 'room' ? 'Room' : 'You') : 'Them';
  av.textContent = initial(label);
  av.className = 'av ' + (who === 'me' && room.mode !== 'room' ? 'me' : who === 'me' ? 'room' : 'them');
}
function avatarFor(av, id) {
  const label = room.label(id);
  av.textContent = initial(shown(label));
  av.className = 'av ' + (label === 'Me' ? 'me' : label === 'Them' ? 'them' : label === 'Room' ? 'room' : colour(id));
}
/* Where live words come from, while nobody knows who said them yet. */
const liveWhere = (who) => (room.mode === 'room' ? 'In the room' : who === 'me' ? 'You' : 'On the call');
function paint(line) {
  const b = line.el.querySelector('.who');
  if (!b || !line.voice) return;
  const v = room.get(line.voice);
  const label = room.label(line.voice);
  b.textContent = shown(label);
  const plain = label === 'Me' || label === 'Them' || label === 'Room';
  b.className = 'who' + (plain ? '' : ' ' + colour(line.voice)) + (v && !v.name && !plain ? ' unnamed' : '') + (v && v.name && v.source !== 'user' ? ' ai' : '');
  b.title = v && v.name && v.source !== 'user' ? 'Named automatically: ' + v.why + '. Click to change.' : 'Who is this? Click to name this voice.';
  avatarFor(line.el.querySelector('.av'), line.voice);
}
let voicesTimer = null;
function relabel() {
  for (const l of lines) if (l.voice) paint(l);
  dockPush();
  clearTimeout(voicesTimer);
  voicesTimer = setTimeout(showVoices, 250);
}
function setName(id, name, source, why) {
  const before = room.list().length;
  const kept = room.name(id, name, source, why || (source === 'user' ? 'named by you' : ''));
  if (room.list().length < before && source === 'user') toast('Joined: those lines were the same person');
  relabel();
  showPeople();
  saveMeta();
  return kept;
}

/* A line has been heard: count it for its voice and look for clues in it. */
function heard(line) {
  const v = room.get(line.voice);
  if (v) { v.lines++; v.last = line.text; line.counted = true; }
  paint(line);
  if (tracks[line.who]) tracks[line.who].lastVoice = room.resolve(line.voice);
  for (const a of room.hear(line)) {
    const r = room.act(a, lines);
    if (r && r.done) { relabel(); showPeople(); saveMeta(); bar({ kind: 'done', ...r.done }); }
    else if (r && r.ask) bar({ kind: 'ask', ...r.ask });
  }
  askAboutNewVoice();
  clearTimeout(voicesTimer);
  voicesTimer = setTimeout(showVoices, 400);
  dockPush();
}

/* ── the bar under the transcript: one question or notice at a time ── */
let barNow = null, barQueue = [], barTimer = null;
const asked = new Set();
function bar(item) {
  if (item.kind === 'done' && barNow && barNow.voice === item.voice) barNow = null;
  if (barQueue.some((b) => b.kind === item.kind && b.voice === item.voice)) return;
  barQueue.push(item);
  if (!barNow) nextBar();
}
function nextBar() {
  clearTimeout(barTimer);
  const el = $('whoBar');
  barNow = null;
  while (barQueue.length) {
    const b = barQueue.shift();
    const v = room.get(b.voice);
    if (!v) continue;
    if (b.kind !== 'done' && v.name) continue;          // named meanwhile
    barNow = b; break;
  }
  el.innerHTML = '';
  el.className = 'whobar' + (barNow ? (barNow.kind === 'done' ? ' done' : barNow.kind === 'who' ? ' newvoice' : '') : ' hidden');
  dockPush();
  if (!barNow) return;
  const b = barNow, label = room.label(b.voice);
  const close = h('button.x', { title: 'Close', onclick: () => { asked.add(room.resolve(b.voice)); nextBar(); } }, '✕');
  if (b.kind === 'done') {
    el.append(h('span.q', {}, h('b', {}, b.was || 'A voice'), ' is now ', h('b', {}, b.name), h('i', {}, ' · ' + b.why)),
      h('button', { onclick: () => { undoName(b.voice, b.name); nextBar(); } }, 'Undo'), close);
    barTimer = setTimeout(nextBar, 12_000);
  } else if (b.kind === 'ask') {
    el.append(h('span.q', {}, 'Is ', h('b', {}, label), ' ', h('b', {}, b.name), '?', h('i', {}, ' · ' + b.why)),
      h('button.yes', { onclick: () => { setName(b.voice, b.name, 'user', 'confirmed by you'); nextBar(); } }, 'Yes'),
      h('button', { onclick: () => { const v = room.get(b.voice); if (v) (v.no = v.no || new Set()).add(b.name.toLowerCase()); nextBar(); } }, 'No'), close);
  } else {
    const v = room.get(b.voice);
    const like = soundsLike(b.voice);
    const av = h('span.av');
    avatarFor(av, b.voice);
    const choices = nameChoices(b.voice).slice(0, 4);
    const input = h('input.hidden', { type: 'text', placeholder: 'Their name', onkeydown: (e) => {
      if (e.key === 'Enter' && input.value.trim()) { setName(b.voice, input.value.trim(), 'user'); nextBar(); }
      if (e.key === 'Escape') { input.classList.add('hidden'); nameBtn.classList.remove('hidden'); }
    } });
    const nameBtn = h('button.ghosty', { onclick: () => { nameBtn.classList.add('hidden'); input.classList.remove('hidden'); input.focus(); } }, choices.length ? 'Someone else' : 'Name');
    el.append(h('div.nv-head', {}, av, h('div.nv-t', {}, h('b', {}, 'New voice'), h('span', {}, ' · ' + label)), close),
      v && v.last || like ? h('div.nv-say', {}, v && v.last ? '“' + v.last.slice(0, 80) + (v.last.length > 80 ? '…' : '') + '”' : '', like ? h('i', {}, (v && v.last ? ' · ' : '') + 'sounds like ' + like) : '') : null,
      h('div.nv-acts', {}, choices.map((name) => h('button', { onclick: () => { setName(b.voice, name, 'user'); nextBar(); } }, name)), nameBtn, input));
  }
}
/* Names a voice could be. A short bit of speech is most likely someone
   already heard: the voices it fits come first, closest first (picking one
   joins them). Then people not yet matched to a voice, then Me, then
   everyone else already heard. */
function nameChoices(id) {
  const v = room.get(id);
  const no = (n) => v && v.no && v.no.has(n.toLowerCase());
  const heard = room.list().filter((x) => x.name && room.resolve(id) !== x.id);
  const taken = new Set(heard.map((x) => x.name.toLowerCase()));
  const fitting = room.short(v) ? room.fits(id).filter((f) => f.voice.name && room.canJoin(id, f.voice.id)).map((f) => f.voice.name) : [];
  const out = [...fitting];
  const add = (n) => { if (n && !no(n) && !out.some((x) => x.toLowerCase() === n.toLowerCase())) out.push(n); };
  for (const p of room.people) if (!taken.has(p.name.toLowerCase())) add(p.name);
  if (room.mode === 'room' && !taken.has('me')) add('Me');
  for (const x of heard.sort((a, b) => b.seconds - a.seconds)) add(x.name);
  return out;
}
/* For a short bit: the named voice it clearly sounds like, or ''. */
function soundsLike(id) {
  if (!room.short(id)) return '';
  const f = room.fits(id);
  return f[0] && f[0].voice.name && f[0].sim >= NEW && (!f[1] || f[0].sim - f[1].sim >= 2 * SURE) ? f[0].voice.name : '';
}
function askAboutNewVoice() {
  if (!M || barNow) return;
  const several = room.mode === 'room' || room.list('them').filter((v) => !v.fallback && v.lines > 0).length > 1 || room.people.length;
  if (!several) return;
  const v = room.list().find((x) => !x.name && !x.fallback && x.lines >= 2 && x.seconds >= 5 && !asked.has(x.id) && !(room.mode === 'call' && x.track === 'me'));
  if (!v) return;
  asked.add(v.id);
  bar({ kind: 'who', voice: v.id });
}
function undoName(id, name) {
  const v = room.get(id);
  if (!v || !v.name || v.name.toLowerCase() !== String(name).toLowerCase()) return;
  room.unname(id);
  relabel(); saveMeta();
  toast('Undone. That name won’t be suggested for this voice again');
}

/* ── naming menu on a speaker label ── */
let popFor = null;
function namePop(line, anchor) {
  const pop = $('namePop');
  if (!line.voice) return;
  if (popFor === line && pop.dataset.kind === 'name' && !pop.classList.contains('hidden')) { closePop(); return; }
  popFor = line; pop.dataset.kind = 'name';
  const v = room.get(line.voice);
  const many = v && v.lines > 1;
  let only = null;
  const pick = (name) => {
    closePop();
    if (only && only.checked) moveLine(line, name);
    else setName(line.voice, name, 'user');
  };
  const holder = (n) => room.list().find((x) => x.name && x.name.toLowerCase() === n.toLowerCase() && x.id !== room.resolve(line.voice));
  pop.innerHTML = '';
  pop.append(h('div.h', {}, (v && v.name ? v.name : room.label(line.voice)) + (v ? ' · ' + v.lines + (v.lines === 1 ? ' line' : ' lines') : '') + (v && v.name && v.source !== 'user' ? ' · ' + v.why : '')));
  const names = room.people.map((p) => p.name);
  if (room.mode === 'room' || line.who === 'me') names.push('Me');
  for (const n of names) {
    const p = room.people.find((x) => x.name === n);
    const other = holder(n);
    const current = v && v.name && v.name.toLowerCase() === n.toLowerCase();
    pop.append(h('button.opt', { onclick: () => pick(n) }, n, h('small', {}, current ? '✓ this voice' : other ? 'joins their lines' : (p && p.role) || '')));
  }
  const input = h('input', { type: 'text', placeholder: names.length ? 'Someone else…' : 'Their name', onkeydown: (e) => { if (e.key === 'Enter' && input.value.trim()) pick(input.value.trim()); if (e.key === 'Escape') closePop(); } });
  pop.append(input);
  if (v && v.name) pop.append(h('button.opt', { onclick: () => { closePop(); room.unname(line.voice); relabel(); saveMeta(); } }, 'Remove the name'));
  if (many) { only = h('input', { type: 'checkbox' }); pop.append(h('label', {}, only, 'Only this line (a different person)')); }
  pop.classList.remove('hidden');
  const r = anchor.getBoundingClientRect();
  const top = Math.min(r.bottom + 4, window.innerHeight - pop.offsetHeight - 8);
  pop.style.top = Math.max(8, top) + 'px';
  pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8)) + 'px';
  (pop.querySelector('button.opt') || input).focus();
}
function closePop() { $('namePop').classList.add('hidden'); popFor = null; }
document.addEventListener('click', (e) => { if (!e.target.closest('#namePop')) closePop(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePop(); });
/* One line said by someone else: it moves to that person's voice. */
function moveLine(line, name) {
  const from = room.get(line.voice);
  let to = room.list(line.who).find((x) => x.name && x.name.toLowerCase() === name.toLowerCase());
  if (!to) to = room.create(line.who, null, 0, { name, source: 'user', why: 'named by you' });
  if (from) from.lines--;
  to.lines++;
  line.voice = to.id;
  if (name !== 'Me') room.addPerson(name);
  relabel(); showPeople(); saveMeta();
}

/* ── names typed in My notes: "Alex: raining today", "@Alex" ── */
const cuesRead = new Set();
function readCues(all) {
  const ta = $('myNotes');
  const caretLine = all ? -1 : ta.value.slice(0, ta.selectionStart).split('\n').length - 1;
  ta.value.split('\n').forEach((raw, i) => {
    const s = raw.trim();
    if (!s || i === caretLine || cuesRead.has(s)) return;
    cuesRead.add(s);
    const c = room.noteCue(s, lines, elapsed());
    if (!c || !c.line.voice) return;
    const id = room.resolve(c.line.voice);
    const v = room.get(id);
    if (v && v.name && v.name.toLowerCase() === c.name.toLowerCase()) return;
    const was = room.label(id);
    const kept = setName(id, c.name, 'user', 'from your note');
    bar({ kind: 'done', voice: kept, from: id, name: c.name, why: 'from your note “' + s.slice(0, 40) + (s.length > 40 ? '…' : '') + '”', was });
  });
}

/* ── the AI reads the conversation about once a minute ── */
let aiBusy = false, aiSeen = 0;
async function aiPass(final) {
  if (!M || aiBusy || !voiceOn) return;
  const spoken = lines.filter((l) => said(l) && l.voice);
  const used = new Set(spoken.map((l) => room.resolve(l.voice)));
  const open = room.list().filter((v) => used.has(v.id) && !v.name && !v.fallback && v.lines >= (final ? 1 : 2) && !(room.mode === 'call' && v.track === 'me'));
  if (!open.length || spoken.length < 3 || (!final && spoken.length === aiSeen)) return;
  aiSeen = spoken.length;
  aiBusy = true;
  try {
    const voices = room.list().filter((v) => used.has(v.id)).map((v) => room.key(v.id) + ': ' + (v.name
      ? (v.name === 'Me' ? 'Me, the person taking the notes' : v.name) + (v.source === 'user' ? ' (set by the user)' : ' (named from the conversation)')
      : room.label(v.id) === 'Me' ? 'Me, the person taking the notes (set by the user)' : 'not named yet') +
      (!v.name && room.short(v) ? ' (short: ' + Math.max(1, Math.round(v.seconds)) + ' s of speech)' : '')).join('\n');
    const transcript = spoken.slice(-150).map((l) => '[' + mmss(l.t) + '] ' + room.key(l.voice) + ': ' + l.text).join('\n');
    const r = await api.meeting.speakers({ id: M.id, transcript, voices });
    if (!r.ok) { aiSeen = 0; return; }                 // try again next minute
    const given = new Set();
    for (const a of r.assign || []) {
      const v = room.byKey(a.voice);
      if (!v || v.name || v.fallback || (v.no && v.no.has(a.name.toLowerCase()))) continue;
      /* A name already on a voice: only a short bit that fits that voice
         may join it (a quick reply split off by the voice system). */
      const holder = room.list().find((x) => x.name && x.name.toLowerCase() === a.name.toLowerCase());
      if (holder ? !room.canJoin(v.id, holder.id) : given.has(a.name.toLowerCase())) continue;
      if (!holder) given.add(a.name.toLowerCase());
      if (a.confidence >= 0.8) {
        const was = room.label(v.id);
        const kept = room.name(v.id, a.name, 'ai', a.why || 'from the conversation');
        relabel(); showPeople(); saveMeta();
        bar({ kind: 'done', voice: kept || v.id, name: a.name, why: (holder ? 'joined: ' : '') + (a.why || 'from the conversation'), was });
      } else if (a.confidence >= 0.55) bar({ kind: 'ask', voice: v.id, name: a.name, why: a.why || 'from the conversation' });
    }
  } catch { aiSeen = 0; } finally { aiBusy = false; }
}

/* ── People tab ── */
let metaTimer = null;
function saveMeta() {
  if (!M) return Promise.resolve();
  clearTimeout(metaTimer);
  return new Promise((done) => {
    metaTimer = setTimeout(async () => {
      await api.meeting.update({ id: M.id, patch: { mode: room.mode, people: room.people, agenda: $('agendaIn').value.trim(), speakers: room.summary() } }).catch(() => {});
      done();
    }, 300);
  });
}
function showPeople() {
  if (document.activeElement === $('peopleIn')) return;
  $('peopleIn').value = room.people.map((p) => (p.base || p.name) + (p.role ? ', ' + p.role : '')).join('\n');
  if (barNow && barNow.kind === 'who') { const b = barNow; barQueue.unshift(b); nextBar(); }
}
let peopleTimer = null;
$('peopleIn').addEventListener('input', () => {
  clearTimeout(peopleTimer);
  peopleTimer = setTimeout(() => {
    const named = room.list().filter((v) => v.name && v.name !== 'Me').map((v) => ({ name: v.name, role: '' }));
    /* Labels come out the same each time, so a voice named "Priya (Finance)" still matches. */
    const listed = uniquePeople(parsePeople($('peopleIn').value));
    room.setPeople([...listed, ...named.filter((n) => !listed.some((p) => p.name.toLowerCase() === n.name.toLowerCase()))]);
    saveMeta();
    showVoices();
  }, 500);
});
$('agendaIn').addEventListener('input', () => saveMeta());
let fileFor = 'people';
$('peopleFileBtn').addEventListener('click', () => { fileFor = 'people'; $('pplFile').click(); });
$('agendaFileBtn').addEventListener('click', () => { fileFor = 'agenda'; $('pplFile').click(); });
$('pplFile').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const text = await window.NotesKit.readTemplate(f);
    if (fileFor === 'agenda') { $('agendaIn').value = text.slice(0, 4000); saveMeta(); toast('Agenda added'); return; }
    const found = parsePeople(text);
    if (!found.length) { toast('No names found in that file', true); return; }
    const have = parsePeople($('peopleIn').value);
    for (const p of found) if (!have.some((x) => x.name.toLowerCase() === p.name.toLowerCase())) have.push(p);
    $('peopleIn').value = have.map((p) => (p.base || p.name) + (p.role ? ', ' + p.role : '')).join('\n');
    $('peopleIn').dispatchEvent(new Event('input'));
    toast(found.length + (found.length === 1 ? ' person' : ' people') + ' added');
  } catch (err) { toast(err.message || 'Couldn’t read that file', true); }
});
function showVoices() {
  const box = $('voiceList');
  const vs = room.list().filter((v) => v.lines > 0).sort((a, b) => (a.num || 0) - (b.num || 0) || a.id.localeCompare(b.id));
  box.innerHTML = '';
  $('peopleCount').textContent = vs.length ? ' · ' + vs.length : '';
  if (!vs.length) { box.append(h('p.hint', {}, 'Voices appear here as people speak.')); return; }
  for (const v of vs) {
    const label = room.label(v.id);
    const where = v.track === 'them' ? (room.mode === 'call' ? 'on the call' : 'through the computer') : room.mode === 'room' ? 'in the room' : 'your microphone';
    const join = h('select.mini-select', { title: 'Same person as another voice', onchange: (e) => {
      if (!e.target.value) return;
      room.merge(v.id, e.target.value); relabel(); saveMeta(); toast('Joined into one voice');
    } }, h('option', { value: '' }, 'Same as…'), vs.filter((x) => x !== v && x.track === v.track).map((x) => h('option', { value: x.id }, room.label(x.id))));
    const nameBtn = h('button.btn.ghost.sm', {}, v.name ? 'Rename' : 'Name');
    nameBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const line = [...lines].reverse().find((l) => l.voice && room.resolve(l.voice) === v.id && said(l));
      if (line) namePop(line, nameBtn);
    });
    box.append(h('div.v', {},
      h('div.vtop', {}, (() => { const av = h('span.av'); avatarFor(av, v.id); return av; })(), h('b', { class: label === 'Me' || label === 'Them' || label === 'Room' ? '' : 'who ' + colour(v.id) }, label), h('div.grow'), nameBtn, vs.length > 1 ? join : null),
      h('div.vmeta', {}, where + ' · ' + v.lines + (v.lines === 1 ? ' line' : ' lines') + (v.name && v.source !== 'user' && v.why ? ' · named automatically: ' + v.why : '')),
      v.last ? h('div.say', {}, '“' + v.last.slice(0, 90) + (v.last.length > 90 ? '…' : '') + '”') : null));
  }
}

/* ── the minimised pill ──
   The panel hides and a pill at the edge of the screen keeps the meeting in
   view (dock.js). The panel keeps doing the work and tells the pill what to
   show: the latest lines, the sound, and the question about a voice, if any.
   The pill's buttons come back here and do what the panel's own buttons do. */
let docked = false, dockTimer = null, levelTimer = null;
function dockState() {
  const recent = lines.filter(said).slice(-3);
  const last = recent[recent.length - 1];
  const b = barNow, v = b && room.get(b.voice);
  let prompt = null;
  if (b && v) {
    prompt = { kind: b.kind, voice: room.resolve(b.voice), label: room.label(b.voice), name: b.name || '', was: b.was || '', why: b.why || '' };
    if (b.kind === 'who') { prompt.quote = v.last ? v.last.slice(0, 90) + (v.last.length > 90 ? '…' : '') : ''; prompt.choices = nameChoices(b.voice).slice(0, 6); }
  }
  if (quietNow()) return { title: (M && M.title) || $('title').value.trim() || '', state, elapsed: elapsed(), at: Date.now(), lines: [], prompt: null, quiet: true };
  return {
    title: (M && M.title) || $('title').value.trim() || '', state, elapsed: elapsed(), at: Date.now(),
    lines: recent.map((l) => ({ who: whoOf(l), c: l.voice && !['Me', 'Them', 'Room'].includes(whoOf(l)) ? colour(l.voice) : '', text: l.text.length > 160 ? l.text.slice(0, 160) + '…' : l.text, now: l === last && elapsed() - l.t < 25 })),
    prompt,
  };
}
function dockPush() {
  if (!docked) return;
  clearTimeout(dockTimer);
  dockTimer = setTimeout(() => api.dock.state(dockState()), 60);
}
function setDocked(on) {
  docked = !!on;
  clearInterval(levelTimer);
  if (!docked) return;
  dockPush();
  levelTimer = setInterval(() => api.dock.level({ me: state === 'live' && tracks.me ? tracks.me.level : 0, them: state === 'live' && tracks.them ? tracks.them.level : 0 }), 110);
}
api.dock.onOn((on) => setDocked(on));
api.dock.onAct((a) => {
  const v = a.voice && room.get(a.voice);
  if (a.kind === 'name' && v && a.name) { setName(a.voice, a.name, 'user'); nextBar(); }
  else if (a.kind === 'yes' && v) { setName(a.voice, a.name, 'user', 'confirmed by you'); nextBar(); }
  else if (a.kind === 'no' && v) { (v.no = v.no || new Set()).add(String(a.name).toLowerCase()); nextBar(); }
  else if (a.kind === 'undo' && v) { undoName(a.voice, a.name); nextBar(); }
  else if (a.kind === 'skip') { if (a.voice) asked.add(room.resolve(a.voice)); nextBar(); }
  else if (a.kind === 'pause') $('pauseBtn').click();
  else if (a.kind === 'stop' && (state === 'live' || state === 'paused')) $('modal').classList.remove('hidden');
  dockPush();
});

/* Your own name and logo at the top, or Cocoon's wordmark. */
function showBrand(look) { const b = $('brand'); b.innerHTML = ''; b.append(brandEl(look)); }

/* Privacy mode: the eye says whether the panel shows in screen shares. */
const EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c5.5 0 9 5 10 7a17 17 0 0 1-3.1 4M6.3 6.3C3.8 7.9 2.4 10.4 2 12c1 2 4.5 7 10 7a9.6 9.6 0 0 0 5.7-1.8"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
const EYE_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12c1-2 4.5-7 10-7s9 5 10 7c-1 2-4.5 7-10 7S3 14 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
let privateNow = true;
function showPrivacy(on) {
  privateNow = on !== false;
  const b = $('privacyBtn');
  b.innerHTML = privateNow ? EYE_OFF : EYE_ON;
  b.classList.toggle('showing', !privateNow);
  b.title = privateNow ? 'Privacy mode is on: this panel is hidden from screen shares, recordings and screenshots. Click to show it.' : 'Privacy mode is off: this panel shows in screen shares, recordings and screenshots. Click to hide it.';
  b.setAttribute('aria-pressed', String(privateNow));
}
/* See-through in privacy mode (main.js): solid while the mouse is over it. */
document.documentElement.addEventListener('mouseenter', () => api.panel.hover(true));
document.documentElement.addEventListener('mouseleave', () => api.panel.hover(false));
$('privacyBtn').addEventListener('click', async () => {
  const on = !privateNow;
  showPrivacy(on);
  await api.settings.set({ hideFromShare: on });
  toast(on ? 'Hidden from screen shares and screenshots' : 'Now showing in screen shares and screenshots');
});

/* ── boot ── */
api.meeting.onBegin((m) => begin(m));
(async () => {
  const s = await api.settings.get();
  followLook(api, s.look);
  showBrand(s.look);
  showPrivacy(s.hideFromShare);
  api.settings.onChange((x) => { showBrand(x.look); showPrivacy(x.hideFromShare); if (settings && M && x.meetingView && x.meetingView !== view) { settings.meetingView = view = x.meetingView === 'quiet' ? 'quiet' : 'transcript'; showView(); dockPush(); } if (settings) { settings.assist = x.assist; $('insLive').checked = insOn(); $('insWeb').checked = !!(x.assist && x.assist.autoWeb); } });
  setDocked(await api.dock.status());
  const cur = await api.meeting.current();
  if (cur) begin(cur);
})();
window.addEventListener('beforeunload', () => { commit(true); });

/* Read-only state for automated tests (npm test drives the panel over the
   debugging port). */
window.__notes = {
  state: () => state,
  tracks: () => Object.keys(tracks),
  trackFrom: () => Object.fromEntries(Object.entries(tracks).map(([k, t]) => [k, t.from])),
  queue: () => ({ pending: pending.length, inFlight, liveBusy, refining, refineQ: refineQ.length }),
  consent: () => ({ record: consent.record(), card: $('consent').classList.contains('hidden') ? '' : $('consent').innerText }),
  live: () => ({ on: liveOn, tracks: Object.fromEntries(Object.entries(tracks).map(([k, t]) => [k, t.live ? t.live.status() : null])),
    partial: Object.fromEntries(Object.entries(tracks).map(([k, t]) => [k, t.liveLine && !t.liveLine.gone ? t.liveLine.text : ''])) }),
  lines: () => lines.map((l) => ({ who: l.who, label: whoOf(l), voice: l.voice, t: Math.round(l.t), text: l.text, pending: !!l.pending, gone: !!l.gone, failed: !!l.failed, lang: l.lang || '', switchable: !!l.switchable, rehearing: !!l.rehearing, committed: !!l.committed })),
  speakers: () => ({ mode: room.mode, voiceOn, voiceReady, voiceBroken, people: room.people, voices: room.summary(), bar: barNow && { kind: barNow.kind, text: $('whoBar').textContent } }),
  nameLine: (i, name) => { const l = lines.filter(said)[i]; if (l) setName(l.voice, name, 'user'); return l && whoOf(l); },
  ai: () => aiPass(true),
  audioOff: (on) => audioOff(on !== false),
  askVoice: (i) => { const l = lines.filter(said)[i]; if (l && l.voice) bar({ kind: 'who', voice: l.voice }); return !!l; },
  dock: () => dockState(),
  insights: () => ({ busy: ins.busy, n: ins.n, topics: ins.topics, unseen: ins.unseen, state: $('insState').textContent,
    cards: [...$('feed').querySelectorAll('.card-i')].map((c) => ({ kind: [...c.classList].filter((k) => !['card-i', 'fresh'].includes(k)).join(' '), text: c.innerText.slice(0, 600) })) }),
  cueNow: () => runCue(lines.filter(said).length),
  view: () => ({ view, quiet: document.body.classList.contains('quiet'), count: $('quietCount').textContent, dock: dockState() }),
};
