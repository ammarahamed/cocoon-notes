/* Settings and keys, both kept on this computer only.
 * Settings are plain JSON in the app's data folder. API keys and the Cocoon
 * access code are encrypted with the operating system's keychain
 * (Electron safeStorage) and never leave the main process: the windows only
 * ever see whether a key is set and its last four characters. */
import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULTS = {
  firstRun: true,
  // engines
  hear: 'cocoon',              // cocoon | gemini | elevenlabs | openai | custom | local
  geminiHear: 'auto',          // auto | gemini-transcribe-1 | gemini-4-hydrogen | gemini-3.5-flash-lite
  write: 'cocoon',             // cocoon | claude | gemini | openai | openrouter | roar | custom | local
  claudeModel: 'newest', // newest (the newest Opus, follows Anthropic's releases) | a Claude model id
  geminiWrite: 'newest',       // newest (follows Google's releases) | a Gemini model id
  openaiModel: 'gpt-6.2-sol', // newest (follows OpenAI's releases) | a GPT model id; Sol by default, since the newest Astra costs four times as much
  openaiHear: 'gpt-transcribe',
  localBase: 'http://localhost:11434/v1',
  localModel: 'qwen3.5:9b',
  /* OpenRouter (one key, many models) and any OpenAI-compatible service. */
  openrouterModel: '',
  roarModel: '',               // Roar AI, a Cocoon partner: one key, many models
  customBase: '',              // https://… ending in /v1 (http only for this computer)
  customModel: '',
  customHearModel: '',
  whisperModel: 'onnx-community/whisper-large-v3-turbo',
  offlineBackup: true,        // a downloaded offline model hears when the internet drops
  backupHear: '',             // which one (empty: the Models pick, else any downloaded)
  backupTipDone: false,       // the first-run 'download a backup' card was answered
  hfHear: [],           // hearing models added from Hugging Face (hf.js inspectHear)
  // language
  lang: 'mix',                 // mix | si | ta | en
  script: 'native',            // native | roman
  notesLang: 'en',             // en | si | ta
  vocab: '',                   // shared glossary: names and terms, comma separated
  // notes
  template: 'general',
  customTemplates: [],         // [{ id, name, text }]
  includeShots: true,
  // meetings
  meetingsDir: '',
  // updates: ask mycocoon.life once a day whether a newer version is out
  checkUpdates: true,
  updateCheckedAt: '',         // when the site was last asked
  updateLatest: '',            // the version it named
  updateSkip: '',              // a version the user said "Later" to
  updateNotified: '',          // a version already announced with a system notification
  autoShots: false,
  // telling speakers apart: voice fingerprints on this computer (33 MB model,
  // downloaded once). Remembering named voices between meetings is off until
  // the user turns it on: a voice print is personal data.
  speakers: { separate: true, remember: false },
  meetingMode: 'call',      // 'call' (Me + the call) or 'room' (several people at one microphone)
  liveWords: true,          // stream meetings for words as people speak (Cocoon Cloud or an ElevenLabs key)
  shotTarget: 'auto',          // auto | screen | <window source id>
  detectMeetings: true,
  hideFromShare: true,
  soundGranted: false,        // the computer-sound permission has worked on this Mac before
  typingGranted: false,       // so has Accessibility (dictation typing)
  permTipFor: '',             // the version whose 'permission went off' card was dismissed
  privacyFade: 80,            // the panel's opacity (%) while privacy mode is on; 100 = solid
  recording: 'brief',         // off | brief (kept, locked, until 5 min after) | keep (also a WAV in the meeting's folder): shared/consent.js
  meetingView: 'transcript',    // transcript | quiet (Just record: nothing to read until the meeting ends)
  panelSide: 'right',
  panelPinned: true,
  // how the app looks (Settings › Appearance)
  look: { theme: 'light', accent: '#1dda63', font: 'brand', size: 'regular', name: '', logo: '', logoV: 0 },
  // the small pill a meeting shrinks to at the edge of the screen
  dock: { logo: 'cocoon', colour: 'dark', size: 'regular', hover: true, lines: true, newVoice: true, named: true, startMin: false, y: 0.38 },
  consentText: '',             // '' = the default for the engines in use (shared/consent.js)
  // Consent at the start: remind (a card in the panel) | speak (also said out
  // loud through the speakers) | off. spoken: '' = the default for the engines.
  consent: { mode: 'remind', spoken: '' },
  // dictation
  dictation: {
    enabled: true,
    holdKey: 'RightAlt',       // hold-to-talk key (needs the key hook): a preset name or code:<keycode>
    holdLabel: '',             // what to call a code:<keycode> key
    toggleShortcut: 'CommandOrControl+Shift+Space',
    editShortcut: 'CommandOrControl+Shift+E',
    lang: 'auto',              // auto (= meeting language) | mix | si | ta | en
    script: 'native',          // native | roman | english
    style: 'auto',             // auto (by app) | clean | message | email | notes
    snippets: '',              // "my email => me@example.com" one per line
    history: true,
    muteWhileDictating: false,
  },
  hotkeys: {
    panel: 'CommandOrControl+Shift+N',
    screenshot: 'CommandOrControl+Shift+2',
  },
  launchAtLogin: false,
  cocoonEmail: '',
  /* After the notes: topics and talking points (AI), and personas of the
     people met. Talk time and turns are always counted, on the computer. */
  insights: { ai: true, personas: true, companies: true },
  /* During a meeting: live insights in the panel. engine '' = the writing
     engine; quick = the fast model of that family for the live cards;
     autoWeb = search the web once for each new topic; name = how people
     address you, so questions asked of you are noticed; search = auto |
     model | exa | tavily | firecrawl | duckduckgo (see engines.webPlan). */
  assist: { live: true, quick: true, autoWeb: false, engine: '', name: '', search: 'auto' },
  /* The user's own company: people there are their colleagues (People page). */
  myCompany: '',
  /* The sketch pad: what each colour means (the AI reads the sketch with it). */
  sketch: { bg: 'grid', legend: { black: 'notes', red: 'important or urgent', blue: 'ideas', green: 'decisions or done', orange: 'questions', purple: 'people and owners', 'yellow highlighter': 'key point' } },
  /* Up to five places meetings are also saved to (see sync.js). */
  destinations: [],
  syncLog: {},
  /* Gentle reminders, only while someone is at the computer. */
  wellbeing: { water: false, waterEvery: 45, stretch: false, stretchAfter: 90, quietInMeetings: false },
  wellbeingLog: { day: '', glasses: 0 },
  /* Read-only access for AI agents (Claude Code, Claude Desktop, Cursor…). */
  mcp: { enabled: false, contacts: false },
};

const KEY_NAMES = ['anthropic', 'gemini', 'openai', 'elevenlabs', 'local', 'cocoonCode', 'openrouter', 'roar', 'custom', 'exa', 'tavily', 'firecrawl'];

let cache = null;
const file = () => path.join(app.getPath('userData'), 'settings.json');
const keyFile = () => path.join(app.getPath('userData'), 'keys.json');

function merge(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])
      ? merge(base[k], v) : v;
  }
  return out;
}

export function getSettings() {
  if (cache) return cache;
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { /* first run */ }
  cache = merge(DEFAULTS, saved);
  if (!cache.meetingsDir) cache.meetingsDir = path.join(app.getPath('documents'), 'Cocoon Notes');
  return cache;
}

export function setSettings(patch) {
  cache = merge(getSettings(), patch || {});
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(cache, null, 2));
  return cache;
}

function readKeys() {
  try { return JSON.parse(fs.readFileSync(keyFile(), 'utf8')); } catch { return {}; }
}

/* Keys are encrypted with the operating system's keychain (Electron
   safeStorage, async API). A key is never sent to a window. */
export async function getKey(name) {
  const enc = readKeys()[name];
  if (!enc) return '';
  try {
    if (await safeStorage.isAsyncEncryptionAvailable()) {
      const r = await safeStorage.decryptStringAsync(Buffer.from(enc, 'base64'));
      if (r.shouldReEncrypt) await setKey(name, r.result);
      return r.result;
    }
    return Buffer.from(enc, 'base64').toString('utf8');
  } catch { return ''; }
}

export async function setKey(name, value) {
  if (!KEY_NAMES.includes(name)) throw new Error('unknown key ' + name);
  const keys = readKeys();
  const v = String(value || '').trim();
  if (!v) delete keys[name];
  else keys[name] = ((await safeStorage.isAsyncEncryptionAvailable())
    ? await safeStorage.encryptStringAsync(v)
    : Buffer.from(v, 'utf8')).toString('base64');
  fs.mkdirSync(path.dirname(keyFile()), { recursive: true });
  fs.writeFileSync(keyFile(), JSON.stringify(keys), { mode: 0o600 });
}

/* What the windows may know about keys: set or not, and the last 4 chars. */
export async function keyStatus() {
  const out = {};
  for (const n of KEY_NAMES) {
    const v = await getKey(n);
    out[n] = v ? '••••' + v.slice(-4) : '';
  }
  out.encrypted = await safeStorage.isAsyncEncryptionAvailable();
  return out;
}
