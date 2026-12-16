/* Check for updates: is a newer Cocoon Notes on the download page?
 * The app asks mycocoon.life once a day (Settings can turn that off) and
 * whenever you choose "Check for Updates…". It sends nothing but its own
 * version number. A newer version is offered with a Download button that
 * opens mycocoon.life/notes-app in the browser, where the installer is
 * signed for your computer; nothing is downloaded or installed by itself. */
import { netMessage, isNetError } from './neterr.js';
import { app } from 'electron';
import { getSettings, setSettings } from './store.js';

/* Tests may point at a local copy of the endpoint; a normal run never can. */
const API = (process.env.COCOON_NOTES_TEST === '1' && process.env.COCOON_NOTES_API) || 'https://mycocoon.life/api/notetaker';
export const PAGE = 'https://mycocoon.life/notes-app';
const DAY = 24 * 3600_000;

/** Is version a newer than version b? (1.2.0 > 1.1.10 > 1.1.9) */
export function isNewer(a, b) {
  const x = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const y = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

let last = null;
export const lastCheck = () => last;

/** Ask the site. → { ok, current, latest, newer, page } or { ok:false, current, message } */
export async function check() {
  const current = app.getVersion();
  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cocoon-Client': 'notes-desktop/' + current },
      body: JSON.stringify({ op: 'version' }),
      signal: AbortSignal.timeout(15_000),
    });
    const d = await res.json().catch(() => ({}));
    const latest = String((d && d.version) || '');
    if (!res.ok || !d.ok || !/^\d+\.\d+\.\d+$/.test(latest)) throw new Error('bad answer');
    last = { ok: true, current, latest, newer: isNewer(latest, current), page: PAGE, at: Date.now() };
    setSettings({ updateCheckedAt: new Date().toISOString(), updateLatest: latest });
  } catch (e) {
    last = { ok: false, current, message: isNetError(e) ? 'Couldn’t check for updates. ' + netMessage(e, 'mycocoon.life') : 'Couldn’t reach mycocoon.life to check. Check your internet connection and try again.', at: Date.now() };
  }
  return last;
}

/* Once a day, quietly. `onNewer(r, first)` hears about a newer version
   unless the user said "Later" to it; `first` is true the first time this
   version is seen, for a one-off system notification. The answer is kept, so
   a restart within the day still knows. Looks a minute after the app opens,
   then every few hours. */
export function startAutoCheck(onNewer) {
  const tick = async () => {
    const s = getSettings();
    if (s.checkUpdates === false) return;
    const fresh = Date.now() - (Date.parse(s.updateCheckedAt || '') || 0) < DAY;
    let latest = s.updateLatest || '';
    if (!fresh) {
      const r = await check();
      if (!r.ok) return;
      latest = r.latest;
      setSettings({ updateLatest: latest });
    }
    const current = app.getVersion();
    if (!latest || !isNewer(latest, current) || getSettings().updateSkip === latest) return;
    const first = getSettings().updateNotified !== latest;
    if (first) setSettings({ updateNotified: latest });
    onNewer({ ok: true, current, latest, newer: true, page: PAGE }, first);
  };
  setTimeout(tick, process.env.COCOON_NOTES_TEST === '1' ? 3_000 : 60_000);
  setInterval(tick, 4 * 3600_000).unref?.();
}
