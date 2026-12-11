/* The dictation overlay: listens while the key is held (or hands-free),
   then sends the clip to the main process, which types the result. */
import { Track, Voice, join, wav, splitLong } from './audio.js';
import { followLook } from './look.js';

const $ = (id) => document.getElementById(id);
const pill = $('pill'), label = $('label'), bars = [...$('bars').children];
let track = null, frames = [], voice = null, speech = 0, state = 'idle', mode = 'dictate', started = 0, maxTimer = null;

function show(text, sub, cls) {
  label.innerHTML = '';
  label.append(text);
  if (sub) { const s = document.createElement('small'); s.textContent = sub; label.append(s); }
  pill.className = 'pill on' + (cls ? ' ' + cls : '');
  $('spin').classList.toggle('hidden', cls !== 'busy');
}
function hide() { pill.className = 'pill'; }

async function start(m) {
  if (state === 'recording') return;
  mode = m || 'dictate';
  state = 'recording'; frames = []; speech = 0; voice = new Voice(); started = performance.now();
  show(mode === 'edit' ? 'Say how to change it' : 'Listening', '');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (state !== 'recording') { stream.getTracks().forEach((t) => t.stop()); return; }
    track = await new Track(stream, (pcm, rms) => {
      frames.push(pcm);
      if (voice.isSpeech(rms)) speech++;
      const lvl = Math.min(1, rms * 14);
      bars.forEach((b, i) => { b.style.height = (4 + Math.max(0, lvl - Math.abs(i - 3) * 0.12) * 18) + 'px'; });
    }).start();
    clearTimeout(maxTimer);
    maxTimer = setTimeout(() => stop(), 6 * 60 * 1000);   // six minutes at most
  } catch (e) {
    state = 'idle';
    show('Microphone blocked', 'allow it in Settings', 'err');
    setTimeout(hide, 2200);
    window.cocoon.dict.cancelled();
  }
}

async function stop() {
  if (state !== 'recording') return;
  state = 'busy';
  clearTimeout(maxTimer);
  if (track) { track.stop(); track = null; }
  const seconds = frames.length * 0.1;
  if (speech < 3) { state = 'idle'; show('Didn’t catch that', '', 'err'); setTimeout(hide, 900); return; }
  show(mode === 'edit' ? 'Editing' : 'Writing', '', 'busy');
  const pcm = join(frames);
  frames = [];
  const wavs = splitLong(pcm).map((p) => wav(p));
  const r = await window.cocoon.dict.audio({ wavs, seconds });
  state = 'idle';
  if (r.ok) { show('Done', '', 'busy'); $('spin').classList.add('hidden'); setTimeout(hide, 350); }
  else {
    const msg = { nothing_heard: 'Didn’t catch that', too_short: 'Too short', no_key: 'Add a key in Settings', offline: 'No internet', bad_code: 'Check your Cocoon code', not_approved: 'Cocoon Cloud needs approval' }[r.error] || 'Couldn’t write that';
    show(msg, '', 'err');
    setTimeout(hide, 2000);
  }
}

function cancel() {
  clearTimeout(maxTimer);
  if (track) { track.stop(); track = null; }
  frames = []; state = 'idle'; hide();
}

window.cocoon.dict.onStart(({ mode: m }) => start(m));
window.cocoon.dict.onStop(() => stop());
window.cocoon.dict.onCancel(() => cancel());
window.cocoon.dict.onHandsFree(() => { if (state === 'recording') show('Listening', 'hands-free · tap to finish'); });
$('x').addEventListener('click', () => { cancel(); window.cocoon.dict.cancelled(); });

/* Your colour from Settings › Appearance for the sound bars. */
window.cocoon.settings.get().then((s) => followLook(window.cocoon, s.look, { zoom: false }));
