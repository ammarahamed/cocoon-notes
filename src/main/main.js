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
  Tray, Menu, nativeImage, Notification, systemPreferences, globalShortcut } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getSettings, setSettings, setKey, keyStatus } from './store.js';
import * as engines from './engines.js';
import * as lib from './library.js';
import * as sys from './system.js';
import { setupHotkeys, stopHotkeys, cancel as cancelDictation, isRecording, defaultHoldKey, hookAvailable } from './hotkeys.js';
import { NOTE_TEMPLATES } from '../shared/_notetaker_templates.js';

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
    const body = fs.readFileSync(file);
    return new Response(body, { headers: { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', ...extraHeaders } });
  } catch { return new Response('Not found', { status: 404 }); }
}

function registerProtocol() {
  /* app://ui/…        the app's own files (src/)
     app://meetings/…  screenshots in the user's meetings folder
     app://brand/…     the user's own logo (Settings › Appearance) */
  protocol.handle('app', (req) => {
    const u = new URL(req.url);
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    if (u.host === 'meetings') return serve(getSettings().meetingsDir, rel);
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
  /* Keep the panel out of screen shares and recordings (and out of our own
     screenshots). The other side never sees it. */
  win.panel.setContentProtection(!!s.hideFromShare);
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
  win.pill.setContentProtection(true);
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

engines.setLocalHear(async (wavBuf, lang) => {
  const s = getSettings();
  return engineCall('hear', { model: s.whisperModel, wav: new Uint8Array(wavBuf), lang });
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
    { label: 'Quit Cocoon Notes', accelerator: 'CommandOrControl+Q', click: () => { quitting = true; app.quit(); } },
  ]));
}

/* ── meetings ── */
async function startMeeting({ title, lang, template }) {
  const s = getSettings();
  if (meeting) { createPanel(); return meeting; }
  /* Cocoon Cloud counts each meeting as one of the day's free sessions. */
  if (s.hear === 'cocoon' || s.write === 'cocoon') {
    try { await engines.cocoon('start', {}); } catch (e) {
      createHome();
      send(win.home, 'home:navigate', { view: 'models', message: e.message });
      throw e;
    }
  }
  const m = lib.create({ title: title || '', lang: lang || s.lang, template: template || s.template });
  meeting = { id: m.id, started: Date.now(), lang: m.lang, template: m.template, title: m.title, shots: 0, autoShot: null };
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
  meeting = null;
  broadcast('meeting:state', { active: false, id });
  updateTray();
  return { id, duration };
}

/* Screenshots of the call: the meeting app's window if one is open, else the
   screen the panel is on. They stay on this computer and only go to the
   notes model when "use screenshots in notes" is on. */
const MEETING_WINDOW = /zoom|meet|teams|webex|whereby|slack|huddle|facetime|skype|jitsi|around|gather|discord/i;
async function captureFrame(size) {
  const sources = await desktopCapturer.getSources({ types: ['window', 'screen'], thumbnailSize: size, fetchWindowIcons: false });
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
  const n = new Notification({ title: live + ' call started', body: 'Take notes with Cocoon Notes? Nothing joins the call.', silent: true });
  n.on('click', () => tryStart({ title: live + ' call' }));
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
ipcMain.handle('settings:get', () => ({ ...getSettings(), platform: process.platform, version: app.getVersion(), hookAvailable: hookAvailable() }));
ipcMain.handle('settings:set', (_, patch) => {
  const before = getSettings();
  const s = setSettings(patch);
  if (patch.dictation || patch.hotkeys) applyHotkeys();
  if ('hideFromShare' in patch && win.panel) win.panel.setContentProtection(!!s.hideFromShare);
  if ('hideFromShare' in patch && win.dock) win.dock.setContentProtection(!!s.hideFromShare);
  if (docked && win.dock && (patch.dock || 'panelSide' in patch)) { if (patch.dock && 'size' in patch.dock) dockSize = pillSize(); win.dock.setBounds(dockBounds(dockSize || pillSize())); }
  if ('panelPinned' in patch && win.panel) win.panel.setAlwaysOnTop(!!s.panelPinned, 'floating');
  if ('launchAtLogin' in patch) app.setLoginItemSettings({ openAtLogin: !!s.launchAtLogin, openAsHidden: true });
  if ('autoShots' in patch && meeting) (s.autoShots ? startAutoShots() : stopAutoShots());
  if (before.meetingsDir !== s.meetingsDir) broadcast('meetings:changed');
  broadcast('settings:changed', s);
  updateTray();
  return s;
});
ipcMain.handle('keys:status', () => keyStatus());
ipcMain.handle('keys:set', async (_, { name, value }) => { await setKey(name, value); return keyStatus(); });
ipcMain.handle('keys:test', (_, name) => engines.testKey(name));
ipcMain.handle('cocoon:signup', async (_, { email }) => {
  setSettings({ cocoonEmail: String(email || '').trim() });
  return engines.cocoon('signup', { email: String(email || '').trim(), source: 'desktop' });
});
ipcMain.handle('cocoon:verify', async (_, { email, code }) => {
  setSettings({ cocoonEmail: String(email || '').trim() });
  if (code) await setKey('cocoonCode', String(code).trim());
  try { return await engines.cocoon('verify', {}); } catch (e) { return { ok: false, error: e.code, message: e.message }; }
});
ipcMain.handle('templates:list', () => {
  const s = getSettings();
  return [...NOTE_TEMPLATES.map((t) => ({ id: t.id, name: t.name, blurb: t.blurb || '', skeleton: t.skeleton, builtIn: true })),
    ...(s.customTemplates || []).map((t) => ({ id: t.id, name: t.name, skeleton: t.text, builtIn: false }))];
});

/* ── IPC: meetings ── */
ipcMain.handle('meeting:start', (_, o) => startMeeting(o || {}).then((m) => ({ ok: true, ...m, autoShot: undefined }), (e) => ({ ok: false, error: e.code, message: e.message })));
ipcMain.handle('meeting:current', () => meeting && { id: meeting.id, started: meeting.started, lang: meeting.lang, template: meeting.template, title: meeting.title });
ipcMain.handle('meeting:hear', async (_, { wav, who, prev, lang, at }) => {
  /* Tests only: a scripted meeting stands in for the speech model
     (scripts/script-hear.mjs, which is not part of the installed app). */
  if (process.env.COCOON_NOTES_TEST === '1' && process.env.COCOON_NOTES_SCRIPT) return (await import('../../scripts/script-hear.mjs')).hear(process.env.COCOON_NOTES_SCRIPT, wav, at);
  try {
    const r = await engines.hear({ wav, lang: lang || (meeting && meeting.lang), prev, purpose: 'meeting' });
    return { ok: true, text: r.text, engine: r.engine, model: r.model };
  } catch (e) { return { ok: false, error: e.code, message: e.message }; }
});
ipcMain.handle('meeting:lines', (_, { id, lines }) => { lib.appendLines(id, lines); return true; });
ipcMain.handle('meeting:update', (_, { id, patch }) => lib.update(id, patch));
ipcMain.handle('meeting:myNotes', (_, { id, text }) => { lib.writeFile(id, 'my-notes.md', text); return true; });
ipcMain.handle('meeting:shot', () => takeShot('manual').then((r) => ({ ok: true, ...r }), (e) => ({ ok: false, message: e.message })));
ipcMain.handle('meeting:shotUse', (_, { id, index, use }) => { lib.setShotUse(id, index, use); return true; });
ipcMain.handle('meeting:end', () => endMeeting());
/* ── who is speaking ── */
const peopleText = (m) => (Array.isArray(m.people) ? m.people : []).map((p) => p.name + (p.role ? ' — ' + p.role : '')).join('\n');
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
      transcript: m.transcript, myNotes: m.myNotes, images: lib.shotsForModel(id, 6),
      title: m.title, date: (m.started || '').slice(0, 10), duration: Math.round((m.duration || 0) / 60),
      template: custom ? 'custom' : template, templateText: custom ? custom.text : templateText, lang: m.lang,
      people: peopleText(m), agenda: m.agenda || '',
    });
    lib.writeFile(id, 'notes.md', r.notes);
    lib.update(id, { template: template || m.template, engine: r.engine, notedAt: new Date().toISOString() });
    broadcast('meetings:changed');
    return { ok: true, notes: r.notes, engine: r.engine };
  } catch (e) { return { ok: false, error: e.code, message: e.message }; }
});
ipcMain.handle('meeting:ask', async (_, { id, question, transcript }) => {
  const m = lib.get(id);
  try {
    const answer = await engines.ask({ question, transcript: transcript || m.transcript, myNotes: m.myNotes, images: lib.shotsForModel(id, 3), lang: m.lang, people: peopleText(m) });
    return { ok: true, answer };
  } catch (e) { return { ok: false, error: e.code, message: e.message }; }
});
ipcMain.handle('meeting:saveNotes', (_, { id, text }) => { lib.writeFile(id, 'notes.md', text); broadcast('meetings:changed'); return true; });
ipcMain.handle('meetings:list', (_, q) => lib.list(q));
ipcMain.handle('meeting:get', (_, id) => {
  const m = lib.get(id);
  return { ...m, shots: m.shots.map((s) => ({ ...s, url: 'app://meetings/' + encodeURIComponent(id) + '/' + s.file })) };
});
ipcMain.handle('meeting:remove', async (_, id) => { await lib.remove(id); broadcast('meetings:changed'); return true; });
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
  broadcast('settings:changed', s);
  return { ok: true };
});
ipcMain.handle('look:logoClear', () => {
  fs.rmSync(brandDir(), { recursive: true, force: true });
  const s = setSettings({ look: { logo: '', logoV: Date.now() }, dock: getSettings().dock.logo === 'mine' ? { logo: 'cocoon' } : {} });
  broadcast('settings:changed', s);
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
ipcMain.handle('link:open', (_, url) => {
  if (/^https:\/\//.test(url) || /^x-apple\.systempreferences:/.test(url) || /^ms-settings:/.test(url)) shell.openExternal(url);
});
ipcMain.handle('perms:get', () => sys.permissions());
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
ipcMain.handle('whisper:download', async (_, model) => {
  try {
    await engineCall('load', { model });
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
app.on('will-quit', () => stopHotkeys());
app.on('window-all-closed', () => { /* stay in the tray */ });

app.whenReady().then(async () => {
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
    app.setAboutPanelOptions({ applicationName: 'Cocoon Notes', applicationVersion: app.getVersion(), copyright: '© 2026 Cocoon · mycocoon.life · MIT licence', website: 'https://mycocoon.life/notes-app' });
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' },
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
  const s = getSettings();
  if (!process.argv.includes('--hidden')) createHome();
  if (s.firstRun) setSettings({ firstRun: false, dictation: { holdKey: s.dictation.holdKey || defaultHoldKey } });
});
