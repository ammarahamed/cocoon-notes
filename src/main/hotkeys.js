/* Dictation keys, Wispr Flow style.
 *
 *   Hold the talk key (Right Option on Mac, Right Ctrl on Windows) and speak;
 *   let go and the text is typed where your cursor is.
 *   Double-tap it to keep listening hands-free; tap once more to finish.
 *   Esc cancels. A normal shortcut (Cmd/Ctrl+Shift+Space) toggles too, and
 *   Cmd/Ctrl+Shift+E edits the selected text with a spoken instruction.
 *
 * Holding and releasing a key needs a system-wide key hook (uiohook-napi),
 * because Electron's shortcuts only see presses. On a Mac the hook needs the
 * Accessibility permission; without it the shortcuts still work. */
import { globalShortcut } from 'electron';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let hook = null;
try { hook = require('uiohook-napi'); } catch { hook = null; }

const HOLD_KEYS = () => hook ? {
  RightAlt: hook.UiohookKey.AltRight,
  RightCtrl: hook.UiohookKey.CtrlRight,
  RightCmd: hook.UiohookKey.MetaRight,
  RightShift: hook.UiohookKey.ShiftRight,
  LeftAlt: hook.UiohookKey.Alt,
  LeftCtrl: hook.UiohookKey.Ctrl,
  CapsLock: hook.UiohookKey.CapsLock,
  F13: hook.UiohookKey.F13,
} : {};
/* A key the person pressed in "Press a key" is stored as code:<keycode>. */
const codeFor = (key) => {
  if (!hook || !key) return 0;
  if (key.startsWith('code:')) return Number(key.slice(5)) || 0;
  return HOLD_KEYS()[key] || 0;
};
/* Keys people type with would start dictation mid-word: refuse them. */
const TYPING = () => {
  if (!hook) return new Set();
  const K = hook.UiohookKey, out = new Set();
  for (const [name, code] of Object.entries(K)) {
    if (/^([A-Z]|[0-9]|Numpad\d|Space|Enter|Backspace|Tab|Escape|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Semicolon|Equal|Comma|Minus|Period|Slash|Backquote|BracketLeft|Backslash|BracketRight|Quote|Delete)$/.test(name)) out.add(code);
  }
  return out;
};
let recorder = null;
/* Wait for the next key press and report it, for Settings › Talk key. */
export function recordKey() {
  if (!hook) return Promise.resolve({ error: 'Hold-to-talk isn’t available on this computer.' });
  if (!startHook()) return Promise.resolve({ error: 'Cocoon Notes can’t hear the keyboard yet. Allow Accessibility access, then try again.' });
  if (recorder) recorder.done({ cancelled: true });
  return new Promise((resolve) => {
    const t = setTimeout(() => finishRec({ cancelled: true }), 10000);
    function finishRec(r) { clearTimeout(t); recorder = null; resolve(r); }
    recorder = { done: finishRec };
  });
}
function recorded(e) {
  const K = hook.UiohookKey;
  if (e.keycode === K.Escape) return recorder.done({ cancelled: true });
  if (TYPING().has(e.keycode)) return recorder.done({ error: 'That key is used for typing. Pick one you don’t type with, such as Right Option, Caps Lock or F13.' });
  const name = Object.keys(K).find((n) => K[n] === e.keycode) || 'Key ' + e.keycode;
  const preset = Object.entries(HOLD_KEYS()).find(([, c]) => c === e.keycode);
  recorder.done({ key: preset ? preset[0] : 'code:' + e.keycode, name });
}

export const defaultHoldKey = process.platform === 'win32' ? 'RightCtrl' : 'RightAlt';

let state = 'idle';           // idle | recording
let mode = 'dictate';         // dictate | edit
let handsFree = false;
let pressAt = 0;
let keyDown = false;
let tapTimer = null;
let handlers = null;
let current = { holdKey: '', toggle: '', edit: '' };
let hookStarted = false;

function begin(m, free) {
  state = 'recording'; mode = m; handsFree = free;
  try { globalShortcut.register('Escape', () => cancel()); } catch { /* taken */ }
  handlers.onStart(m);
}
function finish() {
  if (state !== 'recording') return;
  state = 'idle'; handsFree = false;
  globalShortcut.unregister('Escape');
  handlers.onStop(mode);
}
export function cancel() {
  if (state !== 'recording') return;
  state = 'idle'; handsFree = false;
  if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; }
  globalShortcut.unregister('Escape');
  handlers.onCancel(mode);
}
export const isRecording = () => state === 'recording';

function onKeyDown(e) {
  if (recorder) { recorded(e); return; }
  const code = codeFor(current.holdKey);
  if (!code) return;
  if (e.keycode !== code) {
    /* The talk key used as a modifier (AltGr on many keyboards): stand down. */
    if (keyDown && state === 'recording' && !handsFree && Date.now() - pressAt < 1500) cancel();
    return;
  }
  if (keyDown) return;           // auto-repeat
  keyDown = true;
  if (state === 'recording' && handsFree) { finish(); return; }
  if (tapTimer) {                // second tap soon after a short first one
    clearTimeout(tapTimer); tapTimer = null;
    handsFree = true;
    handlers.onHandsFree && handlers.onHandsFree();
    return;
  }
  if (state === 'idle') { pressAt = Date.now(); begin('dictate', false); }
}
function onKeyUp(e) {
  if (recorder) return;
  const code = codeFor(current.holdKey);
  if (!code || e.keycode !== code) return;
  keyDown = false;
  if (state !== 'recording' || handsFree) return;
  if (Date.now() - pressAt < 280) {
    tapTimer = setTimeout(() => { tapTimer = null; if (!handsFree) cancel(); }, 360);
    return;
  }
  finish();
}

export function setupHotkeys(opts, h) {
  handlers = h || handlers;
  for (const acc of [current.toggle, current.edit]) if (acc) { try { globalShortcut.unregister(acc); } catch { /* ignore */ } }
  current = { holdKey: opts.holdKey || '', toggle: opts.toggleShortcut || '', edit: opts.editShortcut || '' };
  const result = { hold: false, toggle: false, edit: false };
  if (opts.enabled === false) return result;
  if (current.toggle) {
    result.toggle = globalShortcut.register(current.toggle, () => {
      if (state === 'idle') begin('dictate', true); else finish();
    });
  }
  if (current.edit) {
    result.edit = globalShortcut.register(current.edit, () => {
      if (state === 'idle') begin('edit', true); else finish();
    });
  }
  if (hook && codeFor(current.holdKey)) result.hold = startHook();
  return result;
}
let listening = false;
function startHook() {
  if (hookStarted) return true;
  try {
    if (!listening) { hook.uIOhook.on('keydown', onKeyDown); hook.uIOhook.on('keyup', onKeyUp); listening = true; }
    hook.uIOhook.start();
    hookStarted = true;
  } catch { hookStarted = false; }
  return hookStarted;
}

export function stopHotkeys() {
  globalShortcut.unregisterAll();
  if (hook && hookStarted) { try { hook.uIOhook.stop(); } catch { /* ignore */ } hookStarted = false; }
}
export const hookAvailable = () => !!hook;
