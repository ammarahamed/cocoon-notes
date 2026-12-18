/* Cocoon Notes: the main process.
 *
 * Four windows:
 *   home    meetings library, dictation, templates, models, settings
 *   panel   the side panel that sits next to a call: live transcript, your
 *           notes, screenshots, questions. No bot joins the meeting: it hears
 *           your microphone and the computer's own sound.
 *   pill    the small dictation overlay at the bottom of the screen
 *   dock    the small pill a meeting shrinks to at the edge of the screen
 *   engine  hidden; runs Whisper on this computer when a local model is used
 */
import { app, BrowserWindow, ipcMain, protocol, net, session, desktopCapturer, screen, shell, dialog,
  Tray, Menu, nativeImage, Notification, systemPreferences, globalShortcut, clipboard, safeStorage } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getSettings, setSettings, setKey, keyStatus } from './store.js';
import * as engines from './engines.js';
import * as updates from './updates.js';
import * as lib from './library.js';
import * as sys from './system.js';
import * as sound from './sound.js';
import { setupHotkeys, stopHotkeys, cancel as cancelDictation, isRecording, defaultHoldKey, hookAvailable, recordKey } from './hotkeys.js';
import { NOTE_TEMPLATES } from '../shared/_notetaker_templates.js';
import { recordingMode, untilChecked } from '../shared/consent.js';
import * as missed from './missed.js';
import * as people from './people.js';
import * as insights from './insights.js';
import * as sync from './sync.js';
import * as reminders from './reminders.js';
import * as mapedits from './mapedits.js';
import * as recordings from './recordings.js';
import * as live from './live.js';
import * as hf from './hf.js';
import * as find from './find.js';
import * as assist from './assist.js';
import * as exporter from './exporter.js';
import * as calendar from './calendar.js';
const readJsonSafe = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isMac = process.platform === 'darwin';

/* ── before ready: system-audio capture, the app:// scheme, one instance ── */
{
  /* Chromium can hand a screen-share request the whole computer's sound
     ("loopback") on Mac and Linux behind these flags; Windows does it as is.
     Same switches as the electron-audio-loopback package (MIT). */
  const key = 'enable-features';
  const other = (app.commandLine.getSwitchValue(key) || '').split(',').filter(Boolean);
  if (app.commandLine.hasSwitch(key)) app.commandLine.removeSwitch(key);
  app.commandLine.appendSwitch(key, ['PulseaudioLoopbackForScreenShare', 'MacLoopbackAudioForScreenShare',
    'MacSckSystemAudioLoopbackOverride', ...other].join(','));
}
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
/* COCOON_NOTES_DATA points tests (or a second profile) at another folder. */
if (process.env.COCOON_NOTES_DATA) app.setPath('userData', process.env.COCOON_NOTES_DATA);
if (!app.requestSingleInstanceLock()) app.quit();
app.setName('Cocoon Notes');
/* Tests never touch the login keychain: a test build that creates or opens
   "Cocoon Notes Safe Storage" locks the installed app out of its own keys. */
if (process.env.COCOON_NOTES_TEST === '1') app.commandLine.appendSwitch('use-mock-keychain');

/* ── state ── */
const win = { home: null, panel: null, pill: null, dock: null, engine: null };
let tray = null;
let meeting = null;            // { id, started, lang, template, title }
let dictation = { mode: 'dictate', selected: '', app: '', startedAt: 0 };
let meetingAskedFor = '';      // the call we already offered to take notes for
let quitting = false;

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };

function serve(rootDir, rel, extraHeaders = {}) {
  const file = path.resolve(rootDir, '.' + path.sep + rel);
  if (!file.startsWith(path.resolve(rootDir) + path.sep)) return new Response('Not found', { status: 404 });
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return new Response('Not found', { status: 404 });
    const headers = { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'content-length': String(st.size), ...extraHeaders };
    /* Big files (a kept recording) are streamed, not read into memory whole. */
    if (st.size > 8 * 1024 * 1024) return new Response(Readable.toWeb(fs.createReadStream(file)), { headers });
    return new Response(fs.readFileSync(file), { headers });
  } catch { return new Response('Not found', { status: 404 }); }
}

function registerProtocol() {
  /* app://ui/…        the app's own files (src/)
     app://meetings/…  pictures and kept recordings in the user's meetings folder
     app://brand/…     the user's own logo (Settings › Appearance) */
  protocol.handle('app', (req) => {
    const u = new URL(req.url);
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    if (u.host === 'meetings') {
      /* Only a meeting's pictures and its kept recording are served this way;
         notes, transcripts and meeting.json are read through the app itself. */
      const parts = rel.split('/');
      const media = parts.length === 3 && (
        (/^(screenshots|sketches|photos)$/.test(parts[1]) && /^[\w-]+\.(jpe?g|png|webp)$/i.test(parts[2])) ||
        (parts[1] === 'recording' && !parts[2].startsWith('.')));
      if (!media) return new Response('Not found', { status: 404 });
      /* The app's own screens may draw a picture into a sketch (a canvas). */
      const cors = req.headers.get('origin') === 'app://ui' ? { 'Access-Control-Allow-Origin': 'app://ui', Vary: 'Origin' } : {};
      return serve(getSettings().meetingsDir, rel, cors);
    }
    if (u.host === 'brand') return serve(brandDir(), rel);
    if (u.host === 'ui') {
      /* The engine page needs cross-origin isolation for multi-threaded wasm,
         and so do the runtime files it starts its worker threads from: a
         worker served without these headers is blocked, and the thread pool
         then waits for it forever. */
      const iso = /(^|\/)engine\.html$|^vendor\//.test(rel)
        ? { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin' } : {};
      return serve(SRC, rel, iso);
    }
    return new Response('Not found', { status: 404 });
  });
}
const ui = (page) => 'app://ui/renderer/' + page;

function send(w, channel, data) { if (w && !w.isDestroyed()) w.webContents.send(channel, data); }
function broadcast(channel, data) { for (const w of [win.home, win.panel, win.pill, win.dock]) send(w, channel, data); }
const brandDir = () => path.join(app.getPath('userData'), 'brand');

function baseWebPrefs(extra = {}) {
  return { preload: path.join(SRC, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true, ...extra };
}

/* ── windows ── */
function createHome() {
  if (win.home && !win.home.isDestroyed()) { win.home.show(); win.home.focus(); return win.home; }
  win.home = new BrowserWindow({
    width: 1120, height: 760, minWidth: 860, minHeight: 560, show: false, title: 'Cocoon Notes',
    backgroundColor: '#f8f8f6', titleBarStyle: isMac ? 'hiddenInset' : 'default', trafficLightPosition: { x: 16, y: 18 },
    icon: path.join(SRC, '..', 'build', 'icon.png'), webPreferences: baseWebPrefs(),
  });
  win.home.loadURL(ui('home.html'));
  win.home.once('ready-to-show', () => win.home.show());
  win.home.on('close', (e) => {
    /* Closing the window keeps the app in the menu bar / tray, where the
       dictation keys and meeting detection keep working. */
    if (!quitting) { e.preventDefault(); win.home.hide(); }
  });
  return win.home;
}

function panelBounds(collapsed) {
  const s = getSettings();
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const w = collapsed ? 248 : 400;
  const h = collapsed ? 52 : Math.min(d.height - 24, 980);
  const x = s.panelSide === 'left' ? d.x + 12 : d.x + d.width - w - 12;
  const y = collapsed ? d.y + Math.round(d.height * 0.18) : d.y + 12;
  return { x, y, width: w, height: h };
}

function createPanel({ minimised = false } = {}) {
  if (win.panel && !win.panel.isDestroyed()) { if (docked) setDocked(false); else win.panel.show(); return win.panel; }
  const s = getSettings();
  win.panel = new BrowserWindow({
    ...panelBounds(false), minWidth: 320, minHeight: 360, frame: false, show: false, title: 'Cocoon Notes · Meeting',
    transparent: false, backgroundColor: '#ffffff', resizable: true, maximizable: false, fullscreenable: false,
    alwaysOnTop: !!s.panelPinned, skipTaskbar: false, roundedCorners: true, hasShadow: true,
    webPreferences: baseWebPrefs({ backgroundThrottling: false }),
  });
  if (s.panelPinned) win.panel.setAlwaysOnTop(true, 'floating');
  win.panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  /* Privacy mode (on by default): the panel stays out of screen shares,
     recordings and screenshots. Off, it shows like any other window. */
  win.panel.setContentProtection(!!s.hideFromShare);
  panelHover = panelFocus = false;
  applyFade();
  win.panel.on('focus', () => { panelFocus = true; applyFade(); });
  win.panel.on('blur', () => { panelFocus = false; applyFade(); });
  win.panel.loadURL(ui('panel.html'));
  win.panel.once('ready-to-show', () => (minimised ? setDocked(true) : win.panel.showInactive()));
  win.panel.on('close', (e) => {
    if (meeting && !quitting) { e.preventDefault(); send(win.panel, 'panel:confirm-close'); }
  });
  win.panel.on('closed', () => { win.panel = null; if (docked) { docked = false; stopDockPoll(); if (win.dock) win.dock.hide(); } });
  return win.panel;
}

/* ── the minimised pill ──
   During a meeting the panel can shrink to a small pill at the edge of the
   screen. The panel keeps running, hidden: it holds the meeting. The pill
   shows the sound, opens into a card when the mouse is over it or a new
   voice needs a name, and brings the whole panel back when clicked. */
let docked = false, dockHover = false, dockPoll = null, dockSize = null, dockArea = null, dockDrag = null, dockLast = null;
const DOCK_PAD = 10;                       // room for the shadow around the pill
const PILL_SIZE = { small: [34, 64], regular: [40, 76], large: [48, 92] };
const pillSize = () => PILL_SIZE[(getSettings().dock || {}).size] || PILL_SIZE.regular;
function dockBounds([w, h]) {
  const s = getSettings();
  const d = dockArea || screen.getPrimaryDisplay().workArea;
  const W = w + DOCK_PAD * 2, H = h + DOCK_PAD * 2;
  const x = s.panelSide === 'left' ? d.x + 2 : d.x + d.width - W - 2;
  const f = Math.max(0, Math.min(1, Number((s.dock || {}).y ?? 0.38)));
  let y = Math.round(d.y + (d.height - pillSize()[1]) * f) - DOCK_PAD;
  y = Math.max(d.y - DOCK_PAD, Math.min(y, d.y + d.height - H + DOCK_PAD));
  return { x, y, width: W, height: H };
}
function createDock() {
  if (win.dock && !win.dock.isDestroyed()) return win.dock;
  const s = getSettings();
  win.dock = new BrowserWindow({
    ...dockBounds(pillSize()), frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, show: false,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
    focusable: true, acceptFirstMouse: true, alwaysOnTop: true, title: 'Cocoon Notes · Pill',
    webPreferences: baseWebPrefs({ backgroundThrottling: false, spellcheck: false }),
  });
  win.dock.setAlwaysOnTop(true, 'floating');
  win.dock.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.dock.setContentProtection(!!s.hideFromShare);
  win.dock.loadURL(ui('dock.html'));
  win.dock.webContents.on('did-finish-load', () => { if (dockLast) send(win.dock, 'dock:state', dockLast); });
  win.dock.on('closed', () => { win.dock = null; });
  return win.dock;
}
function setDocked(on) {
  if (!win.panel || win.panel.isDestroyed()) on = false;
  if (on === docked) { if (on && win.dock) win.dock.showInactive(); return; }
  docked = on;
  if (on) {
    dockArea = screen.getDisplayMatching(win.panel.getBounds()).workArea;
    const d = createDock();
    dockSize = pillSize();
    d.setBounds(dockBounds(dockSize));
    const show = () => { if (docked) { d.showInactive(); startDockPoll(); } };
    d.webContents.isLoading() ? d.webContents.once('did-finish-load', show) : show();
    win.panel.hide();
  } else {
    stopDockPoll();
    dockHover = false;
    if (win.dock && !win.dock.isDestroyed()) { send(win.dock, 'dock:hover', false); win.dock.hide(); }
    if (win.panel && !win.panel.isDestroyed()) { win.panel.setBounds(panelBounds(false)); win.panel.show(); }
  }
  send(win.panel, 'dock:on', docked);
}
/* Hover is worked out here from the cursor position, so it works the same
   whether or not the pill's window is the active one. A card that pops
   open under a resting cursor is not a hover: the mouse has to be over the
   pill itself, or move after the card changed size. */
let dockMoved = false, dockCursor = null;
function startDockPoll() {
  stopDockPoll();
  let inSince = 0, outSince = 0;
  dockPoll = setInterval(() => {
    if (!win.dock || win.dock.isDestroyed() || !win.dock.isVisible() || dockDrag) return;
    const p = screen.getCursorScreenPoint(), b = win.dock.getBounds(), m = DOCK_PAD - 3;
    if (dockCursor && (p.x !== dockCursor.x || p.y !== dockCursor.y)) dockMoved = true;
    dockCursor = p;
    const [pw, ph] = pillSize();
    const railX = getSettings().panelSide === 'left' ? b.x + DOCK_PAD : b.x + b.width - DOCK_PAD - pw;
    const onPill = p.x >= railX - 3 && p.x <= railX + pw + 3 && p.y >= b.y + m && p.y <= b.y + DOCK_PAD + ph + 3;
    const within = p.x >= b.x + m && p.x <= b.x + b.width - m && p.y >= b.y + m && p.y <= b.y + b.height - m;
    const inside = dockHover ? within : within && (onPill || dockMoved);
    const now = Date.now();
    if (inside) { outSince = 0; inSince = inSince || now; if (!dockHover && now - inSince >= 140) { dockHover = true; send(win.dock, 'dock:hover', true); } }
    else { inSince = 0; outSince = outSince || now; if (dockHover && now - outSince >= 450) { dockHover = false; send(win.dock, 'dock:hover', false); } }
  }, 90);
}
function stopDockPoll() { clearInterval(dockPoll); dockPoll = null; }

function createPill() {
  if (win.pill && !win.pill.isDestroyed()) return win.pill;
  win.pill = new BrowserWindow({
    width: 260, height: 64, frame: false, transparent: true, resizable: false, movable: false, show: false,
    focusable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, fullscreenable: false,
    webPreferences: baseWebPrefs({ backgroundThrottling: false }),
  });
  win.pill.setAlwaysOnTop(true, 'screen-saver');
  win.pill.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.pill.setContentProtection(!!getSettings().hideFromShare);
  win.pill.loadURL(ui('pill.html'));
  win.pill.on('closed', () => { win.pill = null; });
  return win.pill;
}
function placePill() {
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  win.pill.setBounds({ x: Math.round(d.x + d.width / 2 - 130), y: d.y + d.height - 64 - 28, width: 260, height: 64 });
}

/* Local Whisper runs in a hidden window (WebGPU when there is one, else wasm). */
let engineReady = null;
const enginePending = new Map();
let engineSeq = 0;
function engineWindow() {
  if (win.engine && !win.engine.isDestroyed()) return engineReady;
  win.engine = new BrowserWindow({ show: false, webPreferences: baseWebPrefs({ backgroundThrottling: false }) });
  engineReady = new Promise((resolve) => ipcMain.once('engine:ready', () => resolve()));
  win.engine.loadURL(ui('engine.html'));
  win.engine.on('closed', () => { win.engine = null; for (const p of enginePending.values()) p.reject(new Error('engine closed')); enginePending.clear(); });
  return engineReady;
}
function engineCall(type, payload, transfer) {
  return new Promise(async (resolve, reject) => {
    await engineWindow();
    const id = ++engineSeq;
    enginePending.set(id, { resolve, reject });
    win.engine.webContents.send('engine:call', { id, type, ...payload });
  });
}
ipcMain.on('engine:reply', (_, { id, ok, result, error }) => {
  const p = enginePending.get(id);
  if (!p) return;
  enginePending.delete(id);
  ok ? p.resolve(result) : p.reject(new Error(error || 'engine error'));
});
ipcMain.on('engine:progress', (_, data) => broadcast('models:progress', { kind: 'whisper', ...data }));

/* Voice fingerprints for telling speakers apart (see engine.js). */
ipcMain.handle('voice:analyse', async (_, { pcm }) => {
  try { return { ok: true, ...(await engineCall('voice', { pcm })) }; } catch (e) { return { ok: false, message: String(e.message || e) }; }
});
ipcMain.handle('voice:load', async () => {
  try { await engineCall('voiceLoad', {}); return { ok: true }; } catch (e) { return { ok: false, message: String(e.message || e) }; }
});

engines.setLocalHear(async (wavBuf, lang, model) => {
  /* Tests only: a stand-in for the offline model, so a test needs no download. */
  if (process.env.COCOON_NOTES_TEST === '1' && process.env.COCOON_NOTES_FAKE_LOCAL) return 'Heard offline, ' + (wavBuf.length / 32000).toFixed(1) + ' s.';
  const id = model || getSettings().whisperModel;
  return engineCall('hear', { model: id, info: hfHear(id), wav: new Uint8Array(wavBuf), lang });
});

/* ── tray ── */
function trayIcon() {
  const file = path.join(SRC, '..', 'build', isMac ? 'trayTemplate.png' : 'tray.png');
  const img = fs.existsSync(file) ? nativeImage.createFromPath(file) : nativeImage.createEmpty();
  if (isMac) img.setTemplateImage(true);
  return img;
}
function updateTray() {
  if (!tray) return;
  const s = getSettings();
  tray.setToolTip(meeting ? 'Cocoon Notes: taking notes' : 'Cocoon Notes');
  tray.setContextMenu(Menu.buildFromTemplate([
    meeting
      ? { label: 'Show meeting panel', click: () => createPanel() }
      : { label: 'Start meeting notes', accelerator: s.hotkeys.panel, click: () => tryStart({}) },
    { label: 'Open Cocoon Notes', click: () => createHome() },
    { type: 'separator' },
    { label: 'Dictation', type: 'checkbox', checked: s.dictation.enabled, click: (m) => { setSettings({ dictation: { enabled: m.checked } }); applyHotkeys(); } },
    { type: 'separator' },
    updateInfo ? { label: 'Download Cocoon Notes ' + updateInfo.latest + '…', click: () => shell.openExternal(updates.PAGE) } : null,
    { label: 'Check for Updates…', click: () => checkForUpdates() },
    { type: 'separator' },
    { label: 'Quit Cocoon Notes', accelerator: 'CommandOrControl+Q', click: () => { quitting = true; app.quit(); } },
  ].filter(Boolean)));
}

/* ── updates ── */
/* A newer version on mycocoon.life: the tray, the home window and (the first
   time only) a system notification say so. Downloading is the user's click. */
let updateInfo = null;
function announceUpdate(r, first) {
  updateInfo = r;
  broadcast('update:available', r);
  updateTray();
  if (first && process.env.COCOON_NOTES_TEST !== '1' && Notification.isSupported()) {
    const n = new Notification({ title: 'Cocoon Notes ' + r.latest + ' is ready', body: 'You have ' + r.current + '. Click to open the download page.' });
    n.on('click', () => shell.openExternal(updates.PAGE));
    n.show();
  }
}
/* "Check for Updates…" in the menus: always answers, even when up to date. */
async function checkForUpdates() {
  const r = await updates.check();
  if (r.ok && r.newer) announceUpdate(r, false);
  const parent = win.home && !win.home.isDestroyed() ? win.home : undefined;
  const box = r.ok && r.newer
    ? { type: 'info', message: 'Cocoon Notes ' + r.latest + ' is ready', detail: 'You have ' + r.current + '. Download it from mycocoon.life and open the installer: your meetings, people and settings stay as they are.', buttons: ['Download', 'Later'], defaultId: 0, cancelId: 1 }
    : r.ok
      ? { type: 'info', message: 'You have the newest version', detail: 'Cocoon Notes ' + r.current + ' is the newest version.', buttons: ['OK'] }
      : { type: 'warning', message: 'Couldn’t check for updates', detail: r.message, buttons: ['OK'] };
  if (process.env.COCOON_NOTES_TEST === '1') { console.log('[updates] ' + box.message); return r; }
  const { response } = parent ? await dialog.showMessageBox(parent, box) : await dialog.showMessageBox(box);
  if (r.ok && r.newer && response === 0) shell.openExternal(updates.PAGE);
  return r;
}
ipcMain.handle('updates:check', async () => { const r = await updates.check(); if (r.ok && r.newer) announceUpdate(r, false); return r; });
ipcMain.handle('updates:status', () => updateInfo);
ipcMain.handle('updates:open', () => { shell.openExternal(updates.PAGE); return true; });
ipcMain.handle('updates:later', () => {
  if (updateInfo) setSettings({ updateSkip: updateInfo.latest });
  updateInfo = null; broadcast('update:available', null); updateTray();
  return true;
});

/* ── meetings ── */
/* Who's here, the agenda, call or room, and the calendar event, when a
   meeting starts from the calendar. Checked here: a window sends them. */
function startExtras({ people: ppl, agenda, mode, calendar: cal } = {}) {
  const x = {};
  if (Array.isArray(ppl)) x.people = ppl.slice(0, 40).map((p) => ({ name: String((p && p.name) || '').slice(0, 80), role: String((p && p.role) || '').slice(0, 80) })).filter((p) => p.name);
  if (agenda) x.agenda = String(agenda).slice(0, 4000);
  if (mode === 'call' || mode === 'room') x.mode = mode;
  if (cal && typeof cal === 'object' && cal.key) x.calendar = { key: String(cal.key).slice(0, 400), title: String(cal.title || '').slice(0, 200), start: String(cal.start || '').slice(0, 40), end: String(cal.end || '').slice(0, 40), app: String(cal.app || '').slice(0, 40) };
  return x;
}

async function startMeeting({ title, lang, template, ...more }) {
  const s = getSettings();
  if (meeting) { createPanel(); return meeting; }
  /* Cocoon Cloud counts each meeting as one of the day's free sessions. */
  if (s.hear === 'cocoon' || s.write === 'cocoon') {
    try { await engines.cocoon('start', {}); } catch (e) {
      createHome();
      /* Locked keys are unlocked from Settings (Reopen), not fixed in Models. */
      send(win.home, 'home:navigate', { view: e.code === 'keys_locked' ? 'settings' : 'models', message: e.code === 'keys_locked' ? 'Cocoon Cloud can’t start: your saved code is locked. See Cocoon Cloud below.' : e.message });
      throw e;
    }
  }
  const m = lib.create({ title: title || '', lang: lang || s.lang, template: template || s.template });
  const extras = startExtras(more);
  if (Object.keys(extras).length) lib.update(m.id, extras);
  if (extras.calendar) calendar.markNudged(extras.calendar.key);
  /* Recording, as chosen in Settings, noted on the meeting (it's what the
     consent message said): the sound is kept, locked, unless it's off. */
  const soundMode = recordingMode(s);
  lib.update(m.id, { soundMode, soundUntil: untilChecked(s) ? 'checked' : 'minutes' });
  meeting = { id: m.id, started: Date.now(), lang: m.lang, template: m.template, title: m.title, shots: 0, autoShot: null, soundMode };
  if (soundMode !== 'off') { try { sound.begin(m.id); } catch (e) { console.error('[cocoon-notes] sound not kept:', e.message); } }
  const startMin = !!(s.dock && s.dock.startMin), existed = !!(win.panel && !win.panel.isDestroyed());
  createPanel({ minimised: startMin });
  send(win.panel, 'meeting:begin', meeting);
  if (startMin && existed) setDocked(true);
  broadcast('meeting:state', { active: true, id: meeting.id });
  if (s.autoShots) startAutoShots();
  updateTray();
  return meeting;
}

const tryStart = (o) => startMeeting(o).catch(() => {});

async function endMeeting() {
  if (!meeting) return null;
  const id = meeting.id;
  stopAutoShots();
  const duration = Math.round((Date.now() - meeting.started) / 1000);
  lib.update(id, { ended: new Date().toISOString(), duration });
  sound.end(id, { untilChecked: lib.get(id).soundUntil === 'checked' }).catch(() => {});
  /* "Keep a recording": the WAV is written once the stop has gone through. */
  if (sound.has(id) && lib.get(id).soundMode === 'keep') setTimeout(() => { try { keepRecording(id); } catch (e) { console.error('[cocoon-notes] recording not saved:', e.message); } }, 50);
  meeting = null;
  broadcast('meeting:state', { active: false, id });
  updateTray();
  return { id, duration };
}

/* Screenshots of the call: the meeting app's window if one is open, else the
   screen the panel is on. They stay on this computer and only go to the
   notes model when "use screenshots in notes" is on. */
const MEETING_WINDOW = /zoom|meet|teams|webex|whereby|slack|huddle|facetime|skype|jitsi|around|gather|discord/i;
/* The app's own windows, for privacy mode. */
const ownWindows = () => [win.panel, win.dock, win.pill].filter((w) => w && !w.isDestroyed());
function applyPrivacy(on) { for (const w of ownWindows()) w.setContentProtection(!!on); applyFade(); }
/* See-through in privacy mode: the panel fades so the call behind it shows,
   and turns solid while you point at it or type in it. */
let panelHover = false, panelFocus = false;
function applyFade() {
  if (!win.panel || win.panel.isDestroyed()) return;
  const s = getSettings();
  const pct = s.hideFromShare && !panelHover && !panelFocus ? Math.min(100, Math.max(40, Number(s.privacyFade) || 100)) : 100;
  win.panel.setOpacity(pct / 100);
}
ipcMain.on('panel:hover', (_, on) => { panelHover = !!on; applyFade(); });
async function captureFrame(size) {
  /* Privacy mode off: the panel shows in shares, but never in our own
     screenshots of the call. Hide it for the moment of the capture. */
  const showing = !getSettings().hideFromShare;
  if (showing) { applyPrivacy(true); await new Promise((r) => setTimeout(r, 60)); }
  let sources;
  try { sources = await desktopCapturer.getSources({ types: ['window', 'screen'], thumbnailSize: size, fetchWindowIcons: false }); }
  finally { if (showing && !getSettings().hideFromShare) applyPrivacy(false); }
  const mine = /cocoon notes/i;
  const s = getSettings();
  let pick = null;
  if (s.shotTarget && s.shotTarget !== 'auto' && s.shotTarget !== 'screen') pick = sources.find((x) => x.id === s.shotTarget);
  if (!pick && s.shotTarget !== 'screen') pick = sources.find((x) => x.id.startsWith('window:') && MEETING_WINDOW.test(x.name) && !mine.test(x.name) && !x.thumbnail.isEmpty());
  if (!pick) {
    const display = win.panel ? screen.getDisplayMatching(win.panel.getBounds()) : screen.getPrimaryDisplay();
    pick = sources.find((x) => x.id.startsWith('screen:') && String(x.display_id) === String(display.id)) || sources.find((x) => x.id.startsWith('screen:'));
  }
  if (!pick || pick.thumbnail.isEmpty()) throw new Error(isMac && systemPreferences.getMediaAccessStatus('screen') !== 'granted'
    ? 'Screenshots need the Screen Recording permission (System Settings › Privacy & Security).' : 'Nothing to capture.');
  return { image: pick.thumbnail, name: pick.name };
}

async function takeShot(reason = 'manual') {
  if (!meeting) throw new Error('No meeting running.');
  const { image, name } = await captureFrame({ width: 1600, height: 1000 });
  const t = Math.round((Date.now() - meeting.started) / 1000);
  const shot = lib.addShot(meeting.id, image.toJPEG(72), t, { source: name, reason });
  meeting.shots++;
  const out = { ...shot, url: 'app://meetings/' + encodeURIComponent(meeting.id) + '/' + shot.file };
  send(win.panel, 'meeting:shot', out);
  return out;
}

/* Auto-capture: a tiny frame every 8 s; when the picture changes enough (a
   new slide, a shared screen), keep a full one. At most one per 20 s. */
function signature(img) {
  const bmp = img.resize({ width: 48, height: 30, quality: 'good' }).toBitmap();
  const g = new Uint8Array(48 * 30);
  for (let i = 0; i < g.length; i++) g[i] = (bmp[i * 4] + bmp[i * 4 + 1] + bmp[i * 4 + 2]) / 3;
  return g;
}
function startAutoShots() {
  stopAutoShots();
  let last = null, lastKept = 0;
  meeting.autoShot = setInterval(async () => {
    if (!meeting || meeting.shots >= 80) return;
    try {
      const { image } = await captureFrame({ width: 320, height: 200 });
      const sig = signature(image);
      if (last) {
        let diff = 0;
        for (let i = 0; i < sig.length; i++) diff += Math.abs(sig[i] - last[i]);
        diff /= sig.length;
        if (diff > 9 && Date.now() - lastKept > 20_000) { lastKept = Date.now(); await takeShot('auto'); }
      }
      last = sig;
    } catch { /* permission missing or nothing to capture: try again later */ }
  }, 8000);
}
function stopAutoShots() { if (meeting && meeting.autoShot) { clearInterval(meeting.autoShot); meeting.autoShot = null; } }

/* Offer to take notes when a Zoom call starts. */
setInterval(async () => {
  const s = getSettings();
  if (!s.detectMeetings || meeting || !app.isReady()) return;
  const live = await sys.meetingRunning();
  if (!live) { meetingAskedFor = ''; return; }
  if (meetingAskedFor === live) return;
  meetingAskedFor = live;
  if (!Notification.isSupported()) return;
  /* A meeting on the calendar right now names the call, and brings its people. */
  const ev = calendar.now();
  if (ev) calendar.markNudged(ev.key);
  const n = new Notification({ title: ev ? ev.title : live + ' call started', body: (ev ? live + ' call started. ' : '') + 'Take notes with Cocoon Notes? Nothing joins the call.', silent: true });
  n.on('click', () => (ev ? startFromCalendar(ev.key) : tryStart({ title: live + ' call' })));
  n.show();
}, 5000);

/* ── dictation ── */
async function dictationStart(mode) {
  const s = getSettings();
  if (!s.dictation.enabled) return;
  dictation = { mode, selected: '', app: '', startedAt: Date.now() };
  createPill();
  placePill();
  win.pill.showInactive();
  send(win.pill, 'dict:start', { mode });
  /* What app we're typing into (for the writing style), and in edit mode the
     selected text, read before anything else takes the focus. */
  sys.frontApp().then((n) => { dictation.app = n; });
  if (mode === 'edit') dictation.selected = await sys.copySelection();
}
function dictationStop() { send(win.pill, 'dict:stop'); }
function dictationCancel() { send(win.pill, 'dict:cancel'); setTimeout(() => win.pill && win.pill.hide(), 250); }

function applySnippets(text, snippets) {
  let out = text;
  for (const line of String(snippets || '').split('\n')) {
    const m = line.split(/\s*=>\s*/);
    if (m.length !== 2 || !m[0].trim()) continue;
    const re = new RegExp('\\b' + m[0].trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b[.!]?', 'gi');
    out = out.replace(re, m[1].trim());
  }
  return out;
}

ipcMain.handle('dict:audio', async (_, { wavs, seconds }) => {
  const s = getSettings();
  const d = s.dictation;
  const lang = d.lang === 'auto' ? s.lang : d.lang;
  const editing = dictation.mode === 'edit' && dictation.selected.trim();
  const style = d.style === 'auto' ? sys.styleForApp(dictation.app) : d.style;
  const t0 = Date.now();
  try {
    if (seconds < 0.4) return { ok: false, error: 'too_short' };
    /* English dictation can be tidied in the same call by Gemini Transcribe 1
       (smart mode), and a spoken edit applied to the selection. */
    const parts = Array.isArray(wavs) ? wavs.slice(0, 8) : [];
    const smartable = lang === 'en' && parts.length === 1 && (s.hear === 'cocoon' || s.hear === 'gemini');
    let heard = { text: '', smart: false };
    for (const [i, wav] of parts.entries()) {
      const r = await engines.hear({
        wav, lang, script: d.script === 'roman' ? 'roman' : 'native', purpose: 'dictation', prev: heard.text.slice(-300),
        smart: smartable && !editing && (style === 'clean' || style === 'message'),
        sourceText: smartable && editing ? dictation.selected : '',
      });
      heard = { text: (heard.text + (i ? ' ' : '') + (r.text || '')).trim(), smart: !!r.smart };
    }
    let text = heard.text;
    if (!text) return { ok: false, error: 'nothing_heard' };
    if (heard.smart) text = applySnippets(text, d.snippets);
    else if (editing) text = await engines.polish({ text, mode: 'edit', selected: dictation.selected, style, script: d.script, appName: dictation.app });
    else text = await engines.polish({ text, style, script: d.script, appName: dictation.app });
    if (!text.trim()) return { ok: false, error: 'nothing_heard' };
    if (process.env.COCOON_NOTES_TEST !== '1') await sys.pasteText(text);
    if (d.history) {
      const h = (s.dictHistory || []).slice(0, 199);
      h.unshift({ at: new Date().toISOString(), text, app: dictation.app, mode: editing ? 'edit' : 'dictate', ms: Date.now() - t0 });
      setSettings({ dictHistory: h });
      broadcast('dict:history', h);
    }
    return { ok: true, text, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, error: e.code || 'failed', message: e.message };
  } finally {
    setTimeout(() => win.pill && !isRecording() && win.pill.hide(), 900);
  }
});
ipcMain.handle('dict:recordKey', () => recordKey());
ipcMain.on('dict:cancelled', () => { cancelDictation(); win.pill && win.pill.hide(); });

function applyHotkeys() {
  const s = getSettings();
  const r = setupHotkeys({ ...s.dictation, holdKey: s.dictation.holdKey || defaultHoldKey }, {
    onStart: (mode) => dictationStart(mode),
    onStop: () => dictationStop(),
    onCancel: () => dictationCancel(),
    onHandsFree: () => send(win.pill, 'dict:handsfree'),
  });
  /* App shortcuts: start or show the meeting panel, take a screenshot. */
  for (const acc of appShortcuts) { try { globalShortcut.unregister(acc); } catch { /* ignore */ } }
  appShortcuts = [];
  const add = (acc, fn) => { try { if (acc && globalShortcut.register(acc, fn)) appShortcuts.push(acc); } catch { /* taken */ } };
  add(s.hotkeys.panel, () => (meeting ? createPanel() : tryStart({})));
  add(s.hotkeys.screenshot, () => meeting && takeShot('hotkey').catch(() => {}));
  return { ...r, hookAvailable: hookAvailable() };
}
let appShortcuts = [];

/* ── IPC: settings and keys ── */
/* Settings as the windows see them: with the platform and version. */
const fullSettings = () => ({ ...getSettings(), platform: process.platform, version: app.getVersion(), hookAvailable: hookAvailable() });
ipcMain.handle('settings:get', () => fullSettings());
ipcMain.handle('settings:set', (_, patch) => {
  const before = getSettings();
  const s = setSettings(patch);
  if (patch.dictation || patch.hotkeys) applyHotkeys();
  if ('hideFromShare' in patch) applyPrivacy(s.hideFromShare);
  else if ('privacyFade' in patch) applyFade();
  if (docked && win.dock && (patch.dock || 'panelSide' in patch)) { if (patch.dock && 'size' in patch.dock) dockSize = pillSize(); win.dock.setBounds(dockBounds(dockSize || pillSize())); }
  if ('panelPinned' in patch && win.panel) win.panel.setAlwaysOnTop(!!s.panelPinned, 'floating');
  if ('launchAtLogin' in patch) app.setLoginItemSettings({ openAtLogin: !!s.launchAtLogin, openAsHidden: true });
  if ('autoShots' in patch && meeting) (s.autoShots ? startAutoShots() : stopAutoShots());
  if (before.meetingsDir !== s.meetingsDir) broadcast('meetings:changed');
  if (patch.mcp && patch.mcp.enabled) { try { installMcp(); } catch { /* shown in Settings */ } }
  broadcast('settings:changed', fullSettings());
  updateTray();
  return fullSettings();
});
/* ── IPC: calendars by private link ── */
function startFromCalendar(key) {
  const o = calendar.meetingFor(key);
  return o ? tryStart(o) : tryStart({});
}
ipcMain.handle('calendar:status', () => calendar.status());
ipcMain.handle('calendar:upcoming', (_, o) => calendar.upcoming(o || {}));
ipcMain.handle('calendar:add', (_, url) => calendar.add(url));
ipcMain.handle('calendar:remove', (_, id) => calendar.remove(id));
ipcMain.handle('calendar:rename', (_, { id, name } = {}) => calendar.rename(id, name));
ipcMain.handle('calendar:refresh', () => calendar.refresh());
ipcMain.handle('calendar:start', (_, key) => {
  const o = calendar.meetingFor(key);
  if (!o) return { ok: false, message: 'That meeting is no longer on the calendar.' };
  return startMeeting(o).then((m) => ({ ok: true, id: m.id }), (e) => ({ ok: false, error: e.code, message: e.message }));
});
/* Opens the call link (https, a known call app) and starts notes. */
ipcMain.handle('calendar:join', async (_, key) => {
  const url = calendar.callLink(key);
  if (url && process.env.COCOON_NOTES_TEST === '1') console.log('[calendar] join: opens ' + new URL(url).hostname);
  else if (url) shell.openExternal(url).catch(() => {});
  const o = calendar.meetingFor(key);
  if (!o) return { ok: false, message: 'That meeting is no longer on the calendar.' };
  return startMeeting(o).then((m) => ({ ok: true, id: m.id }), (e) => ({ ok: false, error: e.code, message: e.message }));
});

ipcMain.handle('keys:status', () => keyStatus());
/* Saved keys locked after an update (see KeyLockedError in store.js): a fresh
   start makes macOS ask again, and Always Allow unlocks them. Never while a
   meeting is on, since quitting ends it. */
ipcMain.handle('keys:reopen', () => {
  if (meeting) return { ok: false, message: 'Stop the meeting first: reopening Cocoon Notes ends it.' };
  if (process.env.COCOON_NOTES_TEST === '1') { console.log('[keys] reopen'); return { ok: true, test: true }; }
  app.relaunch(); app.quit();
  return { ok: true };
});
ipcMain.handle('keys:set', async (_, { name, value }) => {
  const saved = await saveKey(name, value);
  if (saved !== true) return { ...(await keyStatus()), error: KEYCHAIN_HELP };
  return keyStatus();
});
ipcMain.handle('keys:test', (_, name) => engines.testKey(name));
ipcMain.handle('gemini:models', async () => { try { return await engines.geminiModels(); } catch (e) { return { ok: false, message: e.message, models: [] }; } });
ipcMain.handle('openai:models', async () => { try { return await engines.openaiModels(); } catch (e) { return { ok: false, message: e.message, models: [] }; } });
ipcMain.handle('claude:models', async () => { try { return await engines.claudeModelList(); } catch (e) { return { ok: false, message: e.message, models: [] }; } });
ipcMain.handle('openrouter:models', async () => { try { return { ok: true, models: await engines.openrouterModels() }; } catch (e) { return { ok: false, message: e.message }; } });
ipcMain.handle('roar:models', async () => { try { return { ok: true, models: await engines.roarModels() }; } catch (e) { return { ok: false, message: e.message }; } });
ipcMain.handle('cocoon:signup', async (_, { email }) => {
  setSettings({ cocoonEmail: String(email || '').trim() });
  try { return await engines.cocoon('signup', { email: String(email || '').trim(), source: 'desktop' }); } catch (e) { return { ok: false, error: e.code, message: e.message }; }
});
/* Cocoon Cloud in the app is by request: this asks; Cocoon emails a code once approved. */
ipcMain.handle('cocoon:request', async (_, { email, name, org, reason }) => {
  const clean = (v, n) => String(v || '').trim().slice(0, n);
  setSettings({ cocoonEmail: clean(email, 200) });
  try { return await engines.cocoon('request', { email: clean(email, 200), name: clean(name, 120), org: clean(org, 160), reason: clean(reason, 1000) }); } catch (e) { return { ok: false, error: e.code, message: e.message }; }
});
ipcMain.handle('cocoon:disconnect', async () => { await setKey('cocoonCode', ''); return keyStatus(); });
/* The keychain can refuse, or stall without a word (an entry another copy
   of the app made): give up after a while and say so, rather than leave a
   button that does nothing. */
const KEYCHAIN_HELP = 'Cocoon Notes couldn’t use this computer’s keychain to save it. Quit Cocoon Notes, reopen it and try again; if it happens again, see mycocoon.life/notes-app.';
function saveKey(name, value) {
  return Promise.race([
    setKey(name, value).then(() => true, (e) => e),
    new Promise((done) => setTimeout(() => done(new Error('timed out')), 15_000)),
  ]);
}
ipcMain.handle('cocoon:verify', async (_, { email, code }) => {
  setSettings({ cocoonEmail: String(email || '').trim() });
  const typed = String(code || '').trim();
  if (typed) {
    const saved = await saveKey('cocoonCode', typed);
    if (saved !== true) return { ok: false, error: 'keychain', message: 'Your code is fine, but ' + KEYCHAIN_HELP.charAt(0).toLowerCase() + KEYCHAIN_HELP.slice(1) };
  }
  /* The code just typed goes as typed, not read back from the keychain. */
  try { return await engines.cocoon('verify', typed ? { code: typed } : {}); } catch (e) {
    /* A code that was just typed and refused isn't kept: Settings would call it connected. */
    if (code && e.code !== 'offline') await setKey('cocoonCode', '');
    return { ok: false, error: e.code, message: e.message };
  }
});
ipcMain.handle('templates:list', () => {
  const s = getSettings();
  return [...NOTE_TEMPLATES.map((t) => ({ id: t.id, name: t.name, blurb: t.blurb || '', skeleton: t.skeleton, builtIn: true })),
    ...(s.customTemplates || []).map((t) => ({ id: t.id, name: t.name, skeleton: t.text, builtIn: false }))];
});

/* ── IPC: meetings ── */
ipcMain.handle('meeting:start', (_, o) => startMeeting(o || {}).then((m) => ({ ok: true, ...m, autoShot: undefined }), (e) => ({ ok: false, error: e.code, message: e.message })));
ipcMain.handle('meeting:current', () => meeting && { id: meeting.id, started: meeting.started, lang: meeting.lang, template: meeting.template, title: meeting.title, soundMode: meeting.soundMode });
ipcMain.handle('meeting:hear', async (_, { wav, who, prev, lang, at, names, purpose }) => {
  /* Tests only: a scripted meeting stands in for the speech model
     (scripts/script-hear.mjs, which is not part of the installed app). */
  if (process.env.COCOON_NOTES_TEST === '1' && process.env.COCOON_NOTES_SCRIPT) return (await import('../../scripts/script-hear.mjs')).hear(process.env.COCOON_NOTES_SCRIPT, wav, at);
  try {
    const r = await engines.hear({ wav, lang: lang || (meeting && meeting.lang), prev, purpose: purpose === 'refine' ? 'refine' : 'meeting', names });
    return { ok: true, text: r.text, engine: r.engine, model: r.model, note: r.note, backup: r.backup, why: r.why };
  } catch (e) { return { ok: false, error: e.code, message: e.message }; }
});

/* The meeting's sound, kept for a short while (sound.js) so lines can be
   heard again. Only the meeting that's running can be written to. */
ipcMain.on('sound:write', (_, { id, who, at, pcm }) => {
  if (!meeting || meeting.id !== id) return;
  try { sound.write(id, who, at, pcm); } catch (e) { console.error('[cocoon-notes] sound write:', e.message); }
});
ipcMain.on('sound:index', (_, { id, lines }) => sound.setIndex(id, lines));
ipcMain.handle('sound:status', (_, id) => sound.status(id));
ipcMain.handle('sound:waiting', () => sound.waiting());
/* Done checking: the transcript is right (changed or not), so the sound
   kept until checked goes now. */
ipcMain.handle('sound:done', (_, id) => {
  if (meeting && meeting.id === id) return { ok: false, message: 'Stop the meeting first.' };
  if (!sound.has(id)) return { ok: true, gone: true };
  sound.done(id);
  try { lib.update(id, { soundChecked: new Date().toISOString() }); } catch { /* meeting deleted */ }
  return { ok: true };
});
ipcMain.handle('sound:read', (_, { id, who, from, to }) => (sound.has(id) ? sound.read(id, who, from, to) : null));
/* Both inputs mixed into recording/Recording.wav in the meeting's folder,
   which the meeting's page can play. */
function keepRecording(id) {
  const m = lib.get(id);
  const dir = path.join(m.dir, 'recording');
  fs.mkdirSync(dir, { recursive: true });
  let file = path.join(dir, 'Recording.wav');
  for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, 'Recording ' + n + '.wav');
  sound.saveCopy(id, file);
  const rel = 'recording/' + path.basename(file);
  lib.update(id, { recordingFile: rel });
  return { ok: true, file, name: path.basename(file), rel };
}
ipcMain.handle('sound:save', (_, id) => {
  try { return keepRecording(id); } catch (e) { return { ok: false, message: e.message }; }
});
/* "Notes only, no recording": someone minded, so this meeting's sound is
   deleted now and no more is kept. The notes go on. */
ipcMain.handle('sound:forget', (_, id) => {
  if (!meeting || meeting.id !== id) return { ok: false, message: 'Only the meeting that’s running.' };
  sound.drop(id);
  meeting.soundMode = 'off';
  lib.update(id, { soundMode: 'off', soundDropped: new Date().toISOString() });
  return { ok: true };
});
/* After the meeting: every saved line from a moment on, heard again (in
   another language, say), straight into transcript.md. */
const SOUND_NOISE = /^[[(]?(inaudible|silence|no speech|music|noise|background noise)[\])]?\.?$/i;
const soundJobs = new Map();
ipcMain.handle('sound:stop', (_, id) => { const j = soundJobs.get(id); if (j) j.stop = true; return true; });
ipcMain.handle('sound:rehear', async (_, { id, from, lang }) => {
  if (!sound.has(id)) return { ok: false, message: 'The sound of this meeting isn’t kept any more.' };
  if (soundJobs.has(id)) return { ok: false, message: 'Already hearing it again.' };
  const raw = String(lib.get(id).transcript || '').split('\n');
  const idx = sound.index(id).slice().sort((a, b) => a.t - b.t);
  const used = new Set();
  const jobs = [];
  raw.forEach((line, i) => {
    const p = line.match(/^\[(\d{1,3}):(\d{2})\]\s+([^:\n]{1,80}?):\s?(.*)$/);
    if (!p) return;
    const t = Number(p[1]) * 60 + Number(p[2]);
    if (t < Math.floor(Number(from) || 0)) return;
    const k = idx.findIndex((x, n) => !used.has(n) && Math.floor(x.t) === t);
    if (k < 0) return;
    used.add(k);
    if (idx[k].dur >= 0.4) jobs.push({ i, head: line.slice(0, line.length - p[4].length), at: idx[k] });
  });
  const job = { stop: false };
  soundJobs.set(id, job);
  let done = 0, changed = 0, failed = 0, why = '';
  const next = async () => {
    while (jobs.length && !job.stop && sound.has(id)) {
      const j = jobs.shift();
      try {
        const r = await engines.hear({ wav: sound.toWav(sound.read(id, j.at.src, j.at.from, j.at.from + j.at.dur)), lang, purpose: 'refine' });
        const text = String(r.text || '').replace(/\s+/g, ' ').trim();
        if (r.engine === 'none') { failed++; why = why || r.note || ''; }
        else if (text && !SOUND_NOISE.test(text)) { raw[j.i] = j.head + text; changed++; }
      } catch (e) { failed++; why = why || e.message; if (['quota', 'bad_code', 'not_approved', 'no_key', 'keys_locked', 'offline'].includes(e.code)) job.stop = true; }
      done++;
      broadcast('sound:progress', { id, done, total: done + jobs.length });
    }
  };
  const total = jobs.length;
  try { await Promise.all([next(), next()]); }
  finally {
    soundJobs.delete(id);
    if (changed) lib.writeFile(id, 'transcript.md', raw.join('\n'));
  }
  return { ok: true, total, changed, failed, stopped: job.stop, why };
});

/* Find what was missed (missed.js): speech in the kept sound that no saved
   line covers. Finding it is local; only those stretches are heard again. */
async function findGaps(id) {
  const raw = String(lib.get(id).transcript || '').split('\n');
  const covered = missed.coverage(sound.index(id), raw.map(missed.timeOf).filter((t) => t != null));
  const out = [];
  for (const src of ['them', 'me']) {
    const L = await sound.loudness(id, src);
    if (!L) continue;
    const thr = missed.threshold(L.rms);
    if (!Number.isFinite(thr)) continue;
    for (const r of missed.missedRuns(L.rms, L.start, thr, covered)) out.push({ ...r, src });
  }
  return out.sort((a, b) => a.from - b.from);
}
ipcMain.handle('sound:gaps', async (_, id) => {
  if (!sound.has(id) || (meeting && meeting.id === id)) return { ok: false, gaps: [] };
  try {
    const gaps = await findGaps(id);
    return { ok: true, gaps: gaps.map((g) => ({ from: +g.from.toFixed(2), to: +g.to.toFixed(2), voiced: g.voiced, src: g.src })) };
  } catch (e) { return { ok: false, gaps: [], message: e.message }; }
});
ipcMain.handle('sound:missed', async (_, { id, lang }) => {
  if (!sound.has(id)) return { ok: false, message: 'The sound of this meeting isn’t kept any more.' };
  if (meeting && meeting.id === id) return { ok: false, message: 'Stop the meeting first.' };
  if (soundJobs.has(id)) return { ok: false, message: 'Already hearing it again.' };
  const job = { stop: false };
  soundJobs.set(id, job);
  try {
    const queue = missed.pieces(await findGaps(id)).slice(0, 60);
    const total = queue.length;
    const m0 = lib.get(id);
    const raw = String(m0.transcript || '').split('\n');
    const idx = sound.index(id);
    const found = [];
    let done = 0, failed = 0, why = '';
    const next = async () => {
      while (queue.length && !job.stop && sound.has(id)) {
        const g = queue.shift();
        try {
          const r = await engines.hear({ wav: sound.toWav(sound.read(id, g.src, g.from, g.to)), lang: lang || m0.lang, purpose: 'refine' });
          const text = String(r.text || '').replace(/\s+/g, ' ').trim();
          if (r.engine === 'none') { failed++; why = why || r.note || ''; }
          else if (!missed.isNothing(text)) {
            const near = raw.filter((x) => { const t = missed.timeOf(x); return t != null && Math.abs(t - g.from) <= 8; }).map(missed.textOf)
              .concat(found.filter((f) => Math.abs(f.t - g.from) <= 8).map((f) => f.text));
            if (!missed.isRepeat(text, near)) found.push({ t: g.from, from: g.from, dur: g.to - g.from, src: g.src, who: missed.labelFor(raw, idx, g.src, g.from), text });
          }
        } catch (e) { failed++; why = why || e.message; if (['quota', 'bad_code', 'not_approved', 'no_key', 'keys_locked', 'offline'].includes(e.code)) job.stop = true; }
        done++;
        broadcast('sound:progress', { id, done, total: done + queue.length });
      }
    };
    await Promise.all([next(), next()]);
    if (found.length) {
      lib.writeFile(id, 'transcript.md', missed.insertLines(raw, found).join('\n'));
      sound.addIndex(id, found);
      lib.update(id, { soundFound: (lib.get(id).soundFound || []).concat(found.map((f) => ({ t: Math.floor(f.t), src: f.src }))) });
    }
    return { ok: true, total, found: found.sort((a, b) => a.t - b.t).map((f) => ({ t: Math.floor(f.t), who: f.who, text: f.text })), failed, why, stopped: job.stop };
  } catch (e) { return { ok: false, message: e.message }; }
  finally { soundJobs.delete(id); }
});

/* Live words (live.js): the panel streams each input and gets words back
   as people speak. */
const liveSenders = new WeakSet();
ipcMain.handle('live:available', () => engines.liveAvailable() && getSettings().liveWords !== false);
ipcMain.handle('live:open', (e, { lang, plain, loose } = {}) => {
  if (!liveSenders.has(e.sender)) {
    liveSenders.add(e.sender);
    e.sender.on('destroyed', () => live.closeFor(e.sender));
    e.sender.on('did-start-navigation', (_ev, _url, inPlace, mainFrame) => { if (mainFrame && !inPlace) live.closeFor(e.sender); });
  }
  return live.open(e.sender, { lang, plain, loose });
});
ipcMain.on('live:audio', (_, m) => live.audio(m || {}));
ipcMain.handle('live:commit', (_, m) => live.commit(m || {}));
ipcMain.handle('live:close', (_, m) => live.close(m || {}));
ipcMain.handle('meeting:lines', (_, { id, lines }) => { lib.appendLines(id, lines); return true; });
ipcMain.handle('meeting:update', (_, { id, patch }) => lib.update(id, patch));
ipcMain.handle('meeting:myNotes', (_, { id, text }) => { lib.writeFile(id, 'my-notes.md', text); return true; });
ipcMain.handle('meeting:shot', () => takeShot('manual').then((r) => ({ ok: true, ...r }), (e) => ({ ok: false, message: e.message })));
ipcMain.handle('meeting:shotUse', (_, { id, index, use }) => { lib.setShotUse(id, index, use); return true; });
ipcMain.handle('meeting:end', () => endMeeting());
/* ── who is speaking ── */
/* The meeting's people list, filled in from People: role and company when
   the list has none, and other spellings of the name. Never contact details. */
const peopleText = (m) => (Array.isArray(m.people) ? m.people : []).map((p) => {
  const k = people.isRealName(p.name) ? insights.personIn(m, p.name) : null;
  const role = p.role || (k ? [k.role, k.company].filter(Boolean).join(', ') : '');
  const aka = k && k.aka.length ? ' (also ' + k.aka.join(', ') + ')' : '';
  return p.name + aka + (role ? ' — ' + role : '');
}).join('\n');
ipcMain.handle('meeting:speakers', async (_, { id, transcript, voices }) => {
  const m = lib.get(id);
  try {
    const assign = await engines.speakers({ transcript, voices, people: peopleText(m), agenda: m.agenda || '', lang: m.lang });
    return { ok: true, assign };
  } catch (e) { return { ok: false, error: e.code, message: e.message }; }
});
/* The transcript is rewritten whole when a voice gets a name, so the file
   always shows the latest names. */
ipcMain.handle('meeting:transcript', (_, { id, text }) => { lib.writeFile(id, 'transcript.md', text); return true; });

/* Voice memory: named voice prints (256 numbers each, never audio) kept in
   this app's data folder when Settings › Speakers › Remember voices is on. */
const voicesFile = () => path.join(app.getPath('userData'), 'voices.json');
const readVoices = () => { try { return JSON.parse(fs.readFileSync(voicesFile(), 'utf8')); } catch { return []; } };
const writeVoices = (list) => fs.writeFileSync(voicesFile(), JSON.stringify(list));
ipcMain.handle('voices:known', () => (getSettings().speakers.remember ? readVoices().map((v) => ({ name: v.name, emb: v.emb })) : []));
ipcMain.handle('voices:list', () => readVoices().map((v) => ({ name: v.name, updated: v.updated, meetings: v.meetings || 1 })));
ipcMain.handle('voices:save', (_, prints) => {
  if (!getSettings().speakers.remember || !Array.isArray(prints)) return false;
  const list = readVoices();
  for (const p of prints) {
    if (!p || !p.name || !Array.isArray(p.emb) || p.emb.length !== 256 || /^speaker \d+$/i.test(p.name)) continue;
    const old = list.find((v) => v.name.toLowerCase() === p.name.toLowerCase());
    if (old) {
      /* Only a voice that fits the one remembered is blended in. One that
         doesn't was most likely put on the wrong person in this meeting:
         learning it would spoil the print, so it is left out. */
      const n0 = Math.hypot(...old.emb) || 1, n1 = Math.hypot(...p.emb) || 1;
      if (old.emb.reduce((a, x, i) => a + x * p.emb[i], 0) / (n0 * n1) < 0.4) { old.skipped = (old.skipped || 0) + 1; continue; }
      /* Blend in the new meeting, so the print follows the voice over time. */
      const w = Math.min(old.meetings || 1, 4);
      old.emb = old.emb.map((x, i) => (x * w + p.emb[i]) / (w + 1));
      const n = Math.hypot(...old.emb) || 1; old.emb = old.emb.map((x) => x / n);
      old.meetings = (old.meetings || 1) + 1; old.updated = new Date().toISOString();
    } else list.push({ name: p.name, emb: p.emb, meetings: 1, updated: new Date().toISOString() });
  }
  writeVoices(list);
  return true;
});
ipcMain.handle('voices:forget', (_, name) => {
  writeVoices(name ? readVoices().filter((v) => v.name.toLowerCase() !== String(name).toLowerCase()) : []);
  return true;
});

ipcMain.handle('meeting:notes', async (_, { id, template, templateText }) => {
  const m = lib.get(id);
  const s = getSettings();
  const custom = (s.customTemplates || []).find((t) => t.id === template);
  try {
    const r = await engines.notes({
      transcript: m.transcript, myNotes: await withPictures(id, m), images: lib.picturesForModel(id, 6).map(fitForModel),
      title: m.title, date: (m.started || '').slice(0, 10), duration: Math.round((m.duration || 0) / 60),
      template: custom ? 'custom' : template, templateText: custom ? custom.text : templateText, lang: m.lang,
      people: peopleText(m), agenda: m.agenda || '',
    });
    lib.writeFile(id, 'notes.md', r.notes);
    lib.update(id, { template: template || m.template, engine: r.engine, notedAt: new Date().toISOString() });
    broadcast('meetings:changed');
    afterNotes(id);
    return { ok: true, notes: r.notes, engine: r.engine };
  } catch (e) { return { ok: false, error: e.code, message: e.message }; }
});
ipcMain.handle('meeting:ask', async (_, { id, question, transcript }) => {
  const m = lib.get(id);
  try {
    const answer = await engines.ask({ question, transcript: transcript || m.transcript, myNotes: [m.myNotes, lib.picturesText(m)].filter(Boolean).join('\n\n'), images: lib.picturesForModel(id, 3).map(fitForModel), lang: m.lang, people: peopleText(m) });
    return { ok: true, answer };
  } catch (e) { return { ok: false, error: e.code, message: e.message }; }
});
ipcMain.handle('meeting:saveNotes', (_, { id, text }) => { lib.writeFile(id, 'notes.md', text); broadcast('meetings:changed'); return true; });
ipcMain.handle('meetings:list', (_, q) => lib.list(q));
ipcMain.handle('meeting:get', (_, id) => {
  const m = lib.get(id);
  const url = (f, v) => 'app://meetings/' + encodeURIComponent(id) + '/' + f + (v ? '?v=' + encodeURIComponent(v) : '');
  return { ...m, shots: m.shots.map((s) => ({ ...s, url: url(s.file) })),
    sketches: (m.sketches || []).map((e) => ({ ...e, url: url(e.file, e.edited || e.at), reading: reading.has(id + '|' + e.file) })),
    photos: (m.photos || []).map((e) => ({ ...e, url: url(e.file), reading: reading.has(id + '|' + e.file) })) };
});

/* ── Sketches and photos: kept in the meeting folder, read into text ── */
const reading = new Map();   // id|file → the read in progress
const LIST = { sketch: 'sketches', photo: 'photos' };
function readPicture(id, kind, file) {
  const key = id + '|' + file;
  if (reading.has(key)) return reading.get(key);
  const job = (async () => {
    const at = () => (lib.get(id)[LIST[kind]] || []).findIndex((e) => e.file === file);
    try {
      const i = at();
      if (i < 0) return;
      const { data, entry } = lib.pictureBase64(id, kind, i);
      const m = lib.get(id), s = getSettings();
      const text = await engines.see({ image: fitForModel(data), kind, legend: sketchLegend(s), title: entry.title, caption: entry.caption, meeting: m.title });
      const j = at();
      if (j >= 0) lib.updatePicture(id, kind, j, { text, readAt: new Date().toISOString(), readError: null });
    } catch (e) {
      const j = (() => { try { return at(); } catch { return -1; } })();
      if (j >= 0) lib.updatePicture(id, kind, j, { readError: e.message || String(e) });
    } finally { reading.delete(key); broadcast('pictures:changed', { id }); }
  })();
  reading.set(key, job);
  broadcast('pictures:changed', { id });
  return job;
}
function sketchLegend(s) {
  const l = (s.sketch && s.sketch.legend) || {};
  const parts = Object.entries(l).filter(([, v]) => String(v || '').trim()).map(([k, v]) => k + ': ' + String(v).trim().slice(0, 60));
  return parts.length ? parts.join('; ') : '';
}
/* The notes wait (a little) for pictures still being read. */
async function withPictures(id, m) {
  const mine = [...reading.entries()].filter(([k]) => k.startsWith(id + '|')).map(([, p]) => p);
  if (mine.length) { await Promise.race([Promise.allSettled(mine), new Promise((r) => setTimeout(r, 45_000))]); m = lib.get(id); }
  return [m.myNotes, lib.picturesText(m)].filter(Boolean).join('\n\n');
}
const tryP = (fn) => async (_, o) => { try { return { ok: true, ...(await fn(o || {})) }; } catch (e) { return { ok: false, message: e.message || String(e) }; } };
const liveT = (id) => (meeting && meeting.id === id ? Math.round((Date.now() - meeting.started) / 1000) : null);
ipcMain.handle('pictures:add', tryP(async ({ id, kind, jpeg, strokes, title, caption, name, w, h }) => {
  if (!LIST[kind]) throw new Error('Unknown picture kind.');
  const r = lib.addPicture(id, kind, jpeg, { t: liveT(id), strokes, title, caption, name, w, h });
  if (kind === 'photo' || (strokes && strokes.items && strokes.items.length)) readPicture(id, kind, r.entry.file);
  broadcast('pictures:changed', { id });
  return { index: r.index };
}));
ipcMain.handle('pictures:replaceSketch', tryP(async ({ id, index, jpeg, strokes }) => {
  const r = lib.replaceSketch(id, index, jpeg, strokes);
  readPicture(id, 'sketch', r.entry.file);
  return { index };
}));
ipcMain.handle('pictures:update', tryP(async ({ id, kind, index, patch }) => {
  const e = lib.updatePicture(id, kind, index, patch || {});
  if (patch && 'caption' in patch && e.text && kind === 'photo') { /* the note helps the next read; the text stays as is */ }
  broadcast('pictures:changed', { id });
  return {};
}));
ipcMain.handle('pictures:remove', tryP(async ({ id, kind, index }) => { await lib.removePicture(id, kind, index); broadcast('pictures:changed', { id }); return {}; }));
ipcMain.handle('pictures:read', tryP(async ({ id, kind, index }) => {
  const e = (lib.get(id)[LIST[kind]] || [])[index];
  if (!e) throw new Error('That picture is gone.');
  await readPicture(id, kind, e.file);
  return {};
}));
ipcMain.handle('pictures:strokes', tryP(async ({ id, index }) => ({ strokes: lib.sketchStrokes(id, index) })));
ipcMain.handle('meeting:remove', async (_, id) => { await lib.remove(id); people.unlinkMeeting(id); broadcast('meetings:changed'); broadcast('people:changed'); return true; });

/* A picture as the models want it: no longer than 1568 px (the size Claude
   reads at; bigger only costs more) and small enough for every service's
   limit, Cocoon Cloud's included. The saved picture stays full size. */
function fitForModel(b64) {
  if (!b64 || b64.length < 380_000) return b64;
  try {
    const img = nativeImage.createFromBuffer(Buffer.from(b64, 'base64'));
    if (img.isEmpty()) return b64;
    const { width, height } = img.getSize();
    for (const [max, q] of [[1568, 82], [1568, 70], [1280, 70], [1024, 65]]) {
      const scale = Math.min(1, max / Math.max(width, height));
      const out = (scale < 1 ? img.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'good' }) : img).toJPEG(q).toString('base64');
      if (out.length < 500_000) return out;
    }
  } catch { /* send it as it is */ }
  return b64;
}

/* ── After the notes: insights, personas, then the other places ── */
async function afterNotes(id, { force = false } = {}) {
  try { await insights.run(id, { force }); } catch { /* the notes are what matter */ }
  broadcast('insights:changed', id);
  broadcast('people:changed');
  try { const r = await sync.exportMeeting(id); if (r.length) broadcast('sync:done', r); } catch { /* shown in Settings */ }
}
ipcMain.handle('insights:get', (_, id) => insights.read(id));
ipcMain.handle('insights:run', async (_, id) => { await afterNotes(id, { force: true }); return insights.read(id); });
ipcMain.handle('stats:dashboard', () => ({ ...insights.dashboard(), glasses: reminders.glasses() }));
/* ── Recordings brought in from a file (renderer/importer.js does the listening) ── */
const tryR = (fn) => async (_, o) => { try { return await fn(o || {}); } catch (e) { return { ok: false, message: e.message }; } };
ipcMain.handle('recording:create', tryR(async (o) => {
  const s = getSettings();
  const r = await recordings.create({ ...o, lang: o.lang || s.lang, template: o.template || s.template });
  if (r.ok) broadcast('meetings:changed');
  return r;
}));
ipcMain.handle('recording:update', tryR(({ id, patch }) => { recordings.update(id, patch); broadcast('meetings:changed'); return { ok: true }; }));
ipcMain.handle('recording:saveWho', tryR(({ id, data }) => ({ ok: recordings.saveWho(id, data) })));
ipcMain.handle('recording:readWho', tryR(({ id }) => ({ ok: true, data: recordings.readWho(id) })));
ipcMain.handle('recording:dropWho', tryR(({ id }) => { recordings.dropWho(id); return { ok: true }; }));
ipcMain.handle('recording:reveal', tryR(({ id }) => { const f = recordings.copyPath(id); if (f) shell.showItemInFolder(f); else lib.reveal(id); return { ok: true }; }));
ipcMain.handle('recording:types', () => ({ types: recordings.TYPES, max: recordings.MAX_BYTES }));
ipcMain.handle('graph:get', (_, o) => mapedits.overlay(insights.graph(o || {}), o || {}));
/* Find: searched on this computer; only answer() asks the writing model. */
ipcMain.handle('find:search', async (_, o) => { try { return { ok: true, ...await find.search(String((o && o.q) || ''), { limit: Number(o && o.limit) || 6 }) }; } catch (e) { return { ok: false, message: e.message }; } });
ipcMain.handle('find:answer', (_, o) => find.answer(String((o && o.q) || ''), o && o.question ? String(o.question) : ''));
/* ── Live insights (assist.js) ── */
ipcMain.handle('assist:cue', async (_, o) => {
  if (!o || !o.id) return { ok: false };
  const m = lib.get(o.id);
  try { return await assist.cue({ ...o, title: m.title, agenda: m.agenda || '', people: peopleText(m), lang: m.lang }); }
  catch (e) { return { ok: false, error: e.code, message: e.message }; }
});
ipcMain.handle('assist:reply', (_, o) => assist.reply({ ...(o || {}), lang: o && o.id ? lib.get(o.id).lang : undefined }));
ipcMain.handle('assist:research', (_, o) => assist.research(o || {}));
ipcMain.handle('graph:edit', (_, o) => { try { return mapedits.apply(o || {}); } catch (e) { return { ok: false, message: e.message }; } });

/* ── People ── */
ipcMain.handle('people:list', () => people.list());
ipcMain.handle('people:get', (_, id) => {
  const p = people.get(id);
  if (!p) return null;
  const titles = new Map(lib.list('').map((m) => [m.id, m]));
  return { ...p, meetingList: p.meetings.map((mid) => titles.get(mid)).filter(Boolean).sort((a, b) => String(b.started).localeCompare(String(a.started))) };
});
ipcMain.handle('people:save', (_, p) => { try { const r = people.save(p || {}); broadcast('people:changed'); return { ok: true, person: r }; } catch (e) { return { ok: false, message: e.message }; } });
ipcMain.handle('people:remove', (_, id) => { people.remove(id); broadcast('people:changed'); return true; });
/* Same names: say who a label in a meeting was, take a meeting off the
   wrong person, or fold two entries that are one person together. */
ipcMain.handle('people:assign', (_, { meetingId, label, personId }) => {
  try {
    const m = lib.get(meetingId);
    const p = people.assign(meetingId, label, personId);
    const links = { ...(m.links || {}), [label]: p.id };
    const unsure = { ...(m.unsure || {}) }; delete unsure[label];
    lib.update(meetingId, { links, unsure });
    const ins = readJsonSafe(path.join(m.dir, 'insights.json'));
    const theirs = ins && ins.ai ? ins.ai.people.filter((x) => x.name === label) : [];
    if (theirs.length && !(getSettings().insights && getSettings().insights.personas === false)) people.applyInsights(meetingId, theirs, links);
    broadcast('people:changed'); broadcast('insights:changed', meetingId);
    return { ok: true, person: people.get(p.id) };
  } catch (e) { return { ok: false, message: e.message }; }
});
ipcMain.handle('people:unassign', (_, { meetingId, personId }) => {
  try {
    const m = lib.get(meetingId);
    people.unassign(meetingId, personId);
    const links = { ...(m.links || {}) }, unsure = { ...(m.unsure || {}) };
    for (const [label, pid] of Object.entries(links)) {
      if (pid !== personId) continue;
      delete links[label];
      unsure[label] = people.candidates(people.splitLabel(label).base).map((p) => p.id).filter((id) => id !== personId);
    }
    lib.update(meetingId, { links, unsure });
    broadcast('people:changed'); broadcast('insights:changed', meetingId);
    return { ok: true };
  } catch (e) { return { ok: false, message: e.message }; }
});
ipcMain.handle('people:merge', (_, { keepId, dropId }) => {
  try {
    const keep = people.merge(keepId, dropId);
    for (const item of lib.list('')) {
      let m; try { m = lib.get(item.id); } catch { continue; }
      const links = m.links || {};
      if (!Object.values(links).includes(dropId)) continue;
      lib.update(item.id, { links: Object.fromEntries(Object.entries(links).map(([k, v]) => [k, v === dropId ? keepId : v])) });
    }
    broadcast('people:changed');
    return { ok: true, person: people.get(keep.id) };
  } catch (e) { return { ok: false, message: e.message }; }
});
/* Meeting people lists pick from here. */
ipcMain.handle('people:names', () => people.list().map((p) => ({ name: p.name, display: p.display, role: [p.role, p.company].filter(Boolean).join(', ') })));

/* ── Saving to other places ── */
ipcMain.handle('sync:list', () => ({ dests: sync.list(), kinds: sync.KINDS, max: sync.MAX, log: getSettings().syncLog || {} }));
ipcMain.handle('sync:suggest', (_, kind) => ({ path: sync.suggest(kind), vaults: kind === 'obsidian' ? sync.vaults() : [] }));
ipcMain.handle('sync:choose', async (_, kind) => {
  const r = await dialog.showOpenDialog(win.home && !win.home.isDestroyed() ? win.home : undefined, {
    title: kind === 'obsidian' ? 'Choose your Obsidian vault' : 'Choose a folder', properties: ['openDirectory', 'createDirectory'], defaultPath: sync.suggest(kind) || os.homedir(),
  });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('sync:save', async (_, d) => {
  try {
    const isNew = !sync.list().some((x) => x.id === d.id);
    const saved = sync.save(d || {});
    broadcast('settings:changed', fullSettings());
    if (isNew && saved.kind !== 'webhook') sync.exportAll(saved.id).then((r) => broadcast('sync:done', r)).catch(() => {});
    return { ok: true, dest: saved };
  } catch (e) { return { ok: false, message: e.message }; }
});
ipcMain.handle('sync:remove', (_, id) => { sync.remove(id); broadcast('settings:changed', fullSettings()); return true; });
ipcMain.handle('sync:runAll', async (_, only) => sync.exportAll(only));

/* ── Wellbeing ── */
ipcMain.handle('wellbeing:glass', (_, n) => reminders.addGlass(Number(n) || 1));

/* ── AI agents (MCP) ──
   The server file is copied out of the app into its data folder, so the
   command agents run stays the same across updates. */
const mcpScript = () => path.join(app.getPath('userData'), 'mcp', 'cocoon-notes-mcp.cjs');
function installMcp() {
  const src = path.join(SRC, 'mcp', 'server.cjs');
  fs.mkdirSync(path.dirname(mcpScript()), { recursive: true });
  fs.writeFileSync(mcpScript(), fs.readFileSync(src));
}
ipcMain.handle('mcp:info', () => {
  const s = getSettings();
  if (s.mcp && s.mcp.enabled) { try { installMcp(); } catch { /* shown below */ } }
  const exe = process.execPath, script = mcpScript();
  const json = { mcpServers: { 'cocoon-notes': { command: exe, args: [script], env: { ELECTRON_RUN_AS_NODE: '1' } } } };
  return {
    enabled: !!(s.mcp && s.mcp.enabled), contacts: !!(s.mcp && s.mcp.contacts), installed: fs.existsSync(script), exe, script,
    claudeCode: 'claude mcp add cocoon-notes --scope user -e ELECTRON_RUN_AS_NODE=1 -- "' + exe + '" "' + script + '"',
    json: JSON.stringify(json, null, 2),
    node: 'node "' + script + '"',
  };
});
ipcMain.handle('mcp:copy', (_, text) => { clipboard.writeText(String(text || '')); return true; });
ipcMain.handle('meeting:reveal', (_, id) => lib.reveal(id));
ipcMain.handle('meetings:openFolder', () => lib.openRoot());
ipcMain.handle('meetings:chooseFolder', async () => {
  const r = await dialog.showOpenDialog(win.home, { properties: ['openDirectory', 'createDirectory'], defaultPath: getSettings().meetingsDir });
  if (r.canceled || !r.filePaths[0]) return null;
  setSettings({ meetingsDir: r.filePaths[0] });
  broadcast('meetings:changed');
  return r.filePaths[0];
});

/* ── IPC: panel window ── */
ipcMain.handle('panel:collapse', (_, collapsed) => { setDocked(!!collapsed); return true; });

/* ── IPC: the minimised pill ── */
ipcMain.handle('dock:status', () => docked);
ipcMain.on('dock:state', (_, data) => { dockLast = data; send(win.dock, 'dock:state', data); });
ipcMain.on('dock:level', (_, data) => send(win.dock, 'dock:level', data));
ipcMain.on('dock:act', (_, a) => {
  if (!a || typeof a.kind !== 'string') return;
  if (a.kind === 'open') return setDocked(false);
  if (a.kind === 'stop') { setDocked(false); return send(win.panel, 'dock:act', a); }
  send(win.panel, 'dock:act', a);
});
/* The pill asks for the size its content needs; it grows from the pill's
   place on the edge, inwards. */
ipcMain.handle('dock:size', (_, sz) => {
  if (!docked || !win.dock || win.dock.isDestroyed() || !sz) return false;
  const w = Math.max(24, Math.min(420, Math.round(sz.w))), h = Math.max(40, Math.min(560, Math.round(sz.h)));
  const before = win.dock.getBounds(), next = dockBounds([w, h]);
  dockSize = [w, h];
  if (next.width !== before.width || next.height !== before.height || next.y !== before.y) dockMoved = false;
  win.dock.setBounds(next);
  return true;
});
/* Drag the pill up or down its edge; where it is left is remembered. */
ipcMain.on('dock:drag', (_, d) => {
  if (!docked || !win.dock || win.dock.isDestroyed() || !d) return;
  const area = dockArea || screen.getPrimaryDisplay().workArea, ph = pillSize()[1];
  if (d.phase === 'start') { dockDrag = { top: win.dock.getBounds().y + DOCK_PAD }; return; }
  if (!dockDrag) return;
  const top = Math.max(area.y, Math.min(dockDrag.top + Math.round(d.dy || 0), area.y + area.height - ph));
  const f = Math.round(((top - area.y) / Math.max(1, area.height - ph)) * 1000) / 1000;
  if (d.phase === 'end') { dockDrag = null; setSettings({ dock: { y: f } }); }
  else { const b = win.dock.getBounds(); win.dock.setBounds({ ...b, y: top - DOCK_PAD }); }
});

/* ── IPC: your own logo (Settings › Appearance) ── */
ipcMain.handle('look:logo', async () => {
  const r = await dialog.showOpenDialog(win.home && !win.home.isDestroyed() ? win.home : undefined, {
    title: 'Choose your logo', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'svg', 'webp'] }],
  });
  if (r.canceled || !r.filePaths[0]) return { ok: false };
  const src = r.filePaths[0], ext = path.extname(src).toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.svg', '.webp'].includes(ext)) return { ok: false, message: 'Choose a PNG, JPG, SVG or WebP image.' };
  if (fs.statSync(src).size > 2 * 1024 * 1024) return { ok: false, message: 'That image is over 2 MB. Choose a smaller one.' };
  fs.rmSync(brandDir(), { recursive: true, force: true });
  fs.mkdirSync(brandDir(), { recursive: true });
  fs.copyFileSync(src, path.join(brandDir(), 'logo' + ext));
  const s = setSettings({ look: { logo: 'logo' + ext, logoV: Date.now() } });
  broadcast('settings:changed', fullSettings());
  return { ok: true };
});
ipcMain.handle('look:logoClear', () => {
  fs.rmSync(brandDir(), { recursive: true, force: true });
  const s = setSettings({ look: { logo: '', logoV: Date.now() }, dock: getSettings().dock.logo === 'mine' ? { logo: 'cocoon' } : {} });
  broadcast('settings:changed', fullSettings());
  return { ok: true };
});
ipcMain.handle('panel:close', () => { if (win.panel) { win.panel.destroy(); win.panel = null; } return true; });
ipcMain.handle('panel:openHome', (_, view) => { createHome(); send(win.home, 'home:navigate', view); return true; });

/* ── IPC: files, links, permissions ── */
ipcMain.handle('file:save', async (e, { name, data, filters }) => {
  const parent = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showSaveDialog(parent, { defaultPath: path.join(app.getPath('downloads'), name), filters });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, typeof data === 'string' ? data : Buffer.from(data));
  shell.showItemInFolder(r.filePath);
  return r.filePath;
});
/* ── IPC: downloads (one meeting, or all of them) ── */
const TESTING = process.env.COCOON_NOTES_TEST === '1';
async function askWhere(e, name, filters) {
  if (TESTING && process.env.COCOON_NOTES_SAVE_DIR) return path.join(process.env.COCOON_NOTES_SAVE_DIR, name);
  const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), { defaultPath: path.join(app.getPath('downloads'), name), filters });
  return r.canceled || !r.filePath ? '' : r.filePath;
}
/* Never inside the meetings folder: a download there would copy itself. */
const inMeetings = (f) => (path.resolve(f) + path.sep).startsWith(path.resolve(getSettings().meetingsDir) + path.sep);
const idList = (ids) => (Array.isArray(ids) ? ids.map(String).filter(Boolean).slice(0, 5000) : null);
let exporting = false;
ipcMain.handle('export:sizes', (_, ids) => exporter.sizes(idList(ids)));
ipcMain.handle('export:doc', async (e, { id, format, transcript } = {}) => {
  try {
    if (!['pdf', 'docx', 'md'].includes(format)) throw new Error('bad_format');
    const d = await exporter.asDocument(String(id), format, { transcript: !!transcript });
    const to = await askWhere(e, d.name, [d.filter]);
    if (!to) return { ok: false, canceled: true };
    if (inMeetings(to)) return { ok: false, message: 'Save it somewhere outside your meetings folder.' };
    fs.writeFileSync(to, d.data, { mode: 0o600 });
    if (!TESTING) shell.showItemInFolder(to);
    return { ok: true, path: to, name: path.basename(to) };
  } catch (err) { return { ok: false, message: 'Couldn’t make that download. ' + (err.message === 'Meeting not found' ? 'The meeting has gone.' : String(err.message || err)) }; }
});
ipcMain.handle('export:zip', async (e, { ids, media, password } = {}) => {
  if (exporting) return { ok: false, message: 'A download is already being made. Wait for it to finish.' };
  const list = idList(ids);
  const pass = String(password || '');
  if (pass && pass.length < exporter.MIN_PASSWORD) return { ok: false, message: 'Use a password of at least ' + exporter.MIN_PASSWORD + ' characters.' };
  const to = await askWhere(e, exporter.zipName(list), [{ name: 'Zip', extensions: ['zip'] }]);
  if (!to) return { ok: false, canceled: true };
  if (inMeetings(to)) return { ok: false, message: 'Save the download somewhere outside your meetings folder.' };
  exporting = true;
  let last = 0;
  try {
    const r = await exporter.writeZip(to, { ids: list, media: !!media, password: pass }, (done, total) => {
      const now = Date.now();
      if (now - last > 150 || done === total) { last = now; if (!e.sender.isDestroyed()) e.sender.send('export:progress', { done, total }); }
    });
    if (!TESTING) shell.showItemInFolder(to);
    return { ok: true, path: to, name: path.basename(to), bytes: fs.statSync(to).size, locked: !!pass, ...r };
  } catch (err) {
    const why = err.code === 'too_big' ? 'That’s more than one zip can hold (about 4 GB). Leave out recordings and audio, or download fewer meetings.'
      : err.code === 'too_many' ? 'That’s too many files for one zip. Download fewer meetings at a time.'
      : 'Couldn’t make the download. ' + String(err.message || err);
    return { ok: false, message: why };
  } finally { exporting = false; }
});
ipcMain.handle('link:open', (_, url) => {
  if (/^https:\/\//.test(url) || /^x-apple\.systempreferences:/.test(url) || /^ms-settings:/.test(url)) shell.openExternal(url);
});
/* Remember that a permission once worked, so its going off after an update
   (an unsigned build) can be told apart from never having been given. */
function notePerms() {
  const p = sys.permissions(), s = getSettings();
  const patch = {};
  if (p.screen === 'granted' && !s.soundGranted) patch.soundGranted = true;
  if (p.accessibility && !s.typingGranted) patch.typingGranted = true;
  if (Object.keys(patch).length) setSettings(patch);
  return p;
}
ipcMain.handle('perms:get', () => notePerms());
ipcMain.handle('perms:renew', (_, kind) => sys.renewPermission(kind));
ipcMain.handle('perms:ask', (_, kind) => sys.askPermission(kind));
ipcMain.handle('hotkeys:apply', () => applyHotkeys());

/* ── IPC: local models ── */
const OLLAMA = () => getSettings().localBase.replace(/\/v1\/?$/, '');
ipcMain.handle('ollama:status', async () => {
  try {
    const r = await fetch(OLLAMA() + '/api/tags', { signal: AbortSignal.timeout(2500) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    return { running: true, models: (data.models || []).map((m) => ({ name: m.name, size: m.size })) };
  } catch { return { running: false, models: [] }; }
});
/* What the Models screen needs to say which models fit: memory, free disk
   space where models are kept, and the chip. */
ipcMain.handle('sys:info', () => {
  let freeDisk = 0;
  try { const st = fs.statfsSync(app.getPath('userData')); freeDisk = st.bavail * st.bsize; } catch { /* unknown */ }
  const cpu = (os.cpus()[0] || {}).model || '';
  return { totalMem: os.totalmem(), freeDisk, arch: process.arch, platform: process.platform, cpu, appleSilicon: isMac && process.arch === 'arm64' };
});
const pulls = new Map();   // model -> AbortController, so a long download can be cancelled
ipcMain.handle('ollama:cancel', (_, model) => { const c = pulls.get(model); if (c) c.abort(); return !!c; });
ipcMain.handle('ollama:delete', async (_, model) => {
  try {
    const r = await fetch(OLLAMA() + '/api/delete', { method: 'DELETE', body: JSON.stringify({ model }), signal: AbortSignal.timeout(15000) });
    if (!r.ok && r.status !== 404) throw new Error('Ollama said ' + r.status);
    return { ok: true };
  } catch (e) { return { ok: false, message: /fetch failed|ECONNREFUSED/i.test(e.message) ? 'Ollama is not running.' : e.message }; }
});
ipcMain.handle('ollama:pull', async (_, model) => {
  model = String(model || '').trim();
  if (!/^[\w.\-/:]+$/.test(model)) return { ok: false, message: 'That doesn’t look like a model name. Try something like qwen3.5:9b.' };
  if (pulls.has(model)) return { ok: false, message: 'Already downloading.' };
  const ctl = new AbortController();
  pulls.set(model, ctl);
  try {
    const res = await fetch(OLLAMA() + '/api/pull', { method: 'POST', body: JSON.stringify({ model, stream: true }), signal: ctl.signal });
    if (!res.ok || !res.body) throw new Error('Ollama said ' + res.status);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        try {
          const j = JSON.parse(line);
          if (j.error) throw new Error(j.error);
          broadcast('models:progress', { kind: 'ollama', model, status: j.status, loaded: j.completed || 0, total: j.total || 0 });
        } catch (e) { if (e.message && !/JSON/.test(e.message)) throw e; }
      }
    }
    broadcast('models:progress', { kind: 'ollama', model, status: 'success', done: true });
    return { ok: true };
  } catch (e) {
    const cancelled = ctl.signal.aborted;
    broadcast('models:progress', { kind: 'ollama', model, status: cancelled ? 'cancelled' : 'error', error: cancelled ? '' : e.message, done: true });
    if (cancelled) return { ok: false, cancelled: true, message: 'Download stopped. Ollama keeps what it fetched, so it resumes next time.' };
    return { ok: false, message: /fetch failed|ECONNREFUSED/i.test(e.message) ? 'Ollama is not running. Install it from ollama.com and open it.' : /file does not exist|not found/i.test(e.message) ? 'Ollama has no model called “' + model + '”. Check the name on ollama.com/library.' : e.message };
  } finally { pulls.delete(model); }
});
/* Hearing models added from Hugging Face: what the engine needs to load
   them (which files, whether they take a language), kept in settings. */
const hfHear = (model) => (getSettings().hfHear || []).find((m) => m.id === model) || null;
ipcMain.handle('hf:search', async (_, { kind, q }) => {
  try { return { ok: true, models: await hf.search(kind === 'hear' ? 'hear' : 'write', q) }; } catch (e) { return { ok: false, message: e.message }; }
});
ipcMain.handle('hf:inspect', async (_, { kind, id }) => {
  try { return { ok: true, model: kind === 'hear' ? await hf.inspectHear(id) : await hf.inspectWrite(id) }; } catch (e) { return { ok: false, message: e.message }; }
});
/* Checked again here, never taken from the window as it is. */
ipcMain.handle('hf:addHear', async (_, id) => {
  try {
    const m = await hf.inspectHear(id);
    setSettings({ hfHear: [...(getSettings().hfHear || []).filter((x) => x.id !== m.id), m] });
    return { ok: true, model: m };
  } catch (e) { return { ok: false, message: e.message }; }
});
ipcMain.handle('hf:forgetHear', (_, id) => { setSettings({ hfHear: (getSettings().hfHear || []).filter((x) => x.id !== id) }); return true; });
ipcMain.handle('hf:ollamaName', (_, { id, quant }) => { try { return { ok: true, name: hf.ollamaName(id, quant) }; } catch (e) { return { ok: false, message: e.message }; } });
ipcMain.handle('whisper:download', async (_, model) => {
  try {
    await engineCall('load', { model, info: hfHear(model) });
    const s = getSettings();
    const have = new Set(s.whisperDownloaded || []);
    have.add(model);
    setSettings({ whisperDownloaded: [...have] });
    broadcast('models:progress', { kind: 'whisper', model, status: 'ready', done: true });
    return { ok: true };
  } catch (e) {
    broadcast('models:progress', { kind: 'whisper', model, status: 'error', error: e.message, done: true });
    return { ok: false, message: e.message };
  }
});
ipcMain.handle('whisper:remove', async (_, model) => {
  try { await engineCall('remove', { model }); } catch { /* ignore */ }
  const s = getSettings();
  setSettings({ whisperDownloaded: (s.whisperDownloaded || []).filter((m) => m !== model) });
  return true;
});

/* ── app lifecycle ── */
app.on('second-instance', () => createHome());
app.on('activate', () => createHome());
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => {
  stopHotkeys();
  const stays = sound.quit();
  if (process.env.COCOON_NOTES_TEST === '1') console.log('[cocoon-notes] quit: ' + stays + ' sound(s) kept until checked');
});
app.on('window-all-closed', () => { /* stay in the tray */ });

app.whenReady().then(async () => {
  try { notePerms(); } catch { /* not a Mac, or no answer */ }
  /* No meeting runs yet. A sound kept until checked comes back if its key
     opens; anything else a crash left behind goes (its key is gone). */
  sound.setSealer({
    seal: async (text) => ((await safeStorage.isAsyncEncryptionAvailable()) ? (await safeStorage.encryptStringAsync(text)).toString('base64') : ''),
    unseal: async (b64) => (await safeStorage.decryptStringAsync(Buffer.from(b64, 'base64'))).result,
  });
  try { await sound.restore(); } catch { sound.clearAll(); }
  sound.whenGone((id) => broadcast('sound:gone', { id }));
  try { recordings.markStopped(); } catch { /* no meetings folder yet */ }
  try { lib.tighten(); } catch { /* no meetings folder yet */ }
  registerProtocol();
  if (isMac) app.dock && app.dock.setIcon && fs.existsSync(path.join(SRC, '..', 'build', 'icon.png')) && app.dock.setIcon(path.join(SRC, '..', 'build', 'icon.png'));

  /* Microphone for our own pages only. */
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) => {
    const own = /^app:\/\/ui\//.test(details.requestingUrl || wc.getURL());
    cb(own && ['media', 'clipboard-sanitized-write', 'clipboard-read', 'notifications'].includes(perm));
  });
  session.defaultSession.setPermissionCheckHandler((wc, perm, origin) => /^app:\/\/ui/.test(origin || '') && ['media', 'clipboard-sanitized-write', 'clipboard-read'].includes(perm));

  /* The panel's getDisplayMedia() gets the computer's sound ("loopback"); the
     video track that comes with it is dropped straight away. */
  session.defaultSession.setDisplayMediaRequestHandler(async (_, callback) => {
    /* Automated tests run with a fake microphone and no screen access. */
    if (process.env.COCOON_NOTES_TEST === '1') { callback({}); return; }
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      callback({ video: sources[0], audio: 'loopback' });
    } catch { callback({}); }
  });

  /* Keep every window on our own pages; links open in the browser. */
  app.on('web-contents-created', (_, wc) => {
    wc.on('render-process-gone', (_e, d) => console.error('[cocoon-notes] window process ended:', wc.getURL(), d.reason, d.exitCode));
    if (process.env.COCOON_NOTES_TEST === '1') wc.on('console-message', (e) => console.log('[page]', e.level, e.message, e.sourceId ? e.sourceId.split('/').pop() + ':' + e.lineNumber : ''));
    wc.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
    wc.on('will-navigate', (e, url) => { if (!/^app:\/\/ui\//.test(url)) { e.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); } });
  });

  tray = new Tray(trayIcon());
  if (!isMac) tray.on('click', () => createHome());
  updateTray();

  if (isMac) {
    app.setAboutPanelOptions({ applicationName: 'Cocoon Notes', applicationVersion: app.getVersion(), copyright: '© 2026 Cocoon · mycocoon.life · Apache License 2.0', website: 'https://mycocoon.life/notes-app' });
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: app.name, submenu: [
        { role: 'about' },
        { label: 'Check for Updates…', click: () => checkForUpdates() },
        { type: 'separator' }, { role: 'services' },
        { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' }, { role: 'quit' },
      ] },
      { label: 'File', submenu: [
        { label: 'Start meeting notes', accelerator: 'CommandOrControl+Shift+N', click: () => tryStart({}) },
        { label: 'Open meetings folder', click: () => lib.openRoot() },
        { type: 'separator' }, { role: 'close' },
      ] },
      { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
      { role: 'help', submenu: [{ label: 'Cocoon Notes on the web', click: () => shell.openExternal('https://mycocoon.life/notes-app') }] },
    ]));
  }

  createPill();
  applyHotkeys();
  calendar.init({ changed: () => broadcast('calendar:changed'), isLive: () => !!meeting, start: (key) => startFromCalendar(key) });
  reminders.start({ isLive: () => !!meeting, onClick: (k) => { if (k === 'water') { reminders.addGlass(); broadcast('stats:changed'); } } });
  const s = getSettings();
  if (s.mcp && s.mcp.enabled) { try { installMcp(); } catch { /* Settings shows it */ } }
  if (!process.argv.includes('--hidden')) createHome();
  updates.startAutoCheck(announceUpdate);
  if (s.firstRun) setSettings({ firstRun: false, dictation: { holdKey: s.dictation.holdKey || defaultHoldKey } });
});
