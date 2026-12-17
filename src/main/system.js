/* Talking to the operating system: typing text into the app in front,
 * reading the selected text, knowing which app is in front, spotting a
 * meeting, and checking permissions. */
import { app, clipboard, systemPreferences, shell, desktopCapturer } from 'electron';
import { execFile } from 'node:child_process';

const mac = process.platform === 'darwin';
const win = process.platform === 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (cmd, args, timeout = 4000) => new Promise((resolve) => {
  execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout) => resolve(err ? null : String(stdout || '').trim()));
});

async function keystroke(letter) {
  if (mac) return run('osascript', ['-e', `tell application "System Events" to keystroke "${letter}" using command down`]);
  if (win) return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(New-Object -ComObject wscript.shell).SendKeys('^${letter}')`]);
  return run('xdotool', ['key', 'ctrl+' + letter]);
}

/* Put text where the cursor is: through the clipboard, the way every
   dictation app does it, then give the user their clipboard back. */
export async function pasteText(text) {
  const before = { text: clipboard.readText(), html: clipboard.readHTML() };
  clipboard.writeText(text);
  await sleep(30);
  await keystroke('v');
  setTimeout(() => {
    if (clipboard.readText() === text) {
      if (before.html) clipboard.write({ text: before.text, html: before.html });
      else clipboard.writeText(before.text);
    }
  }, 1200);
}

/* The selected text in the app in front, or '' when nothing is selected. */
export async function copySelection() {
  const before = clipboard.readText();
  const marker = '⁣cocoon-notes-' + Date.now();
  clipboard.writeText(marker);
  await keystroke('c');
  let got = '';
  for (let i = 0; i < 8; i++) {
    await sleep(60);
    got = clipboard.readText();
    if (got !== marker) break;
  }
  clipboard.writeText(before);
  return got === marker ? '' : got;
}

/* Name of the app in front, to pick a writing style ("Slack" → message). */
export async function frontApp() {
  if (mac) return (await run('osascript', ['-e', 'tell application "System Events" to get name of first application process whose frontmost is true'], 1500)) || '';
  return '';
}

export function styleForApp(name) {
  const n = String(name || '').toLowerCase();
  if (/mail|outlook|spark|superhuman|airmail|thunderbird/.test(n)) return 'email';
  if (/slack|whatsapp|teams|discord|telegram|messages|signal|messenger|wechat|viber/.test(n)) return 'message';
  if (/notes|obsidian|notion|bear|craft|onenote|logseq/.test(n)) return 'notes';
  return 'clean';
}

/* Meeting apps that run a separate process only while a call is live. */
export async function meetingRunning() {
  if (mac) {
    if (await run('pgrep', ['-x', 'CptHost'])) return 'Zoom';
    return '';
  }
  if (win) {
    const out = await run('tasklist.exe', ['/FI', 'IMAGENAME eq CptHost.exe', '/NH']);
    if (out && /CptHost/i.test(out)) return 'Zoom';
  }
  return '';
}

export function permissions() {
  if (!mac) return { mic: 'granted', screen: 'granted', accessibility: true };
  return {
    mic: systemPreferences.getMediaAccessStatus('microphone'),
    screen: systemPreferences.getMediaAccessStatus('screen'),
    accessibility: systemPreferences.isTrustedAccessibilityClient(false),
  };
}

/* Until the Mac app carries a Developer ID signature, macOS ties its Screen
   & System Audio and Accessibility switches to the exact build: after an
   update they still look on but belong to the old version. This clears
   Cocoon Notes' own entry (only its own, by its bundle ID; no password
   needed) and asks again, so the person just switches it on instead of
   removing it with − and adding it with +. It's only offered while the
   permission isn't working, so it never turns off one that is, and never
   runs in tests or a development copy. */
const BUNDLE = 'life.mycocoon.notes';
export async function renewPermission(kind) {
  if (!mac) return { ok: true };
  const service = { screen: 'ScreenCapture', accessibility: 'Accessibility' }[kind];
  if (!service) return { ok: false, message: 'Unknown permission' };
  if (kind === 'screen' ? systemPreferences.getMediaAccessStatus('screen') === 'granted' : systemPreferences.isTrustedAccessibilityClient(false)) return { ok: true, already: true };
  if (process.env.COCOON_NOTES_TEST === '1' || !app.isPackaged) return { ok: false, message: 'Only the installed app can renew its own permission.' };
  const reset = await new Promise((done) => execFile('/usr/bin/tccutil', ['reset', service, BUNDLE], { timeout: 8000 }, (e) => done(!e)));
  if (kind === 'accessibility') systemPreferences.isTrustedAccessibilityClient(true);   // the system's own request
  else {
    /* Asking for the screen puts Cocoon Notes back in the list, switched off. */
    try { await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }); } catch { /* not allowed yet */ }
    shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
  }
  return { ok: reset };
}

export async function askPermission(kind) {
  if (!mac) return true;
  if (kind === 'mic') return systemPreferences.askForMediaAccess('microphone');
  if (kind === 'accessibility') { systemPreferences.isTrustedAccessibilityClient(true); return false; }
  if (kind === 'screen') {
    shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
    return false;
  }
  return false;
}
