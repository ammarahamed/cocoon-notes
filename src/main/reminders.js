/* Water and stretch reminders. Off until turned on in Settings › Wellbeing.
 * They only come while someone is at the computer (it has been used in the
 * last five minutes), so nobody comes back to a pile of them.
 */
import { Notification, powerMonitor } from 'electron';
import { getSettings, setSettings } from './store.js';

/* Tests can shrink a minute (COCOON_NOTES_MINUTE ms) so reminders fire in seconds. */
const TEST = process.env.COCOON_NOTES_TEST === '1';
const MIN = (TEST && Number(process.env.COCOON_NOTES_MINUTE)) || 60_000;
let timer = null, lastWater = Date.now(), lastStretch = Date.now(), meetingSince = 0;
let hooks = { isLive: () => false, onClick: () => {} };

const today = () => new Date().toISOString().slice(0, 10);
export function glasses() {
  const l = getSettings().wellbeingLog || {};
  return l.day === today() ? l.glasses || 0 : 0;
}
export function addGlass(n = 1) {
  const g = Math.max(0, glasses() + n);
  setSettings({ wellbeingLog: { day: today(), glasses: g } });
  lastWater = Date.now();
  return g;
}

function notify(title, body, onClick) {
  if (TEST) console.log('[reminder] ' + title + ' | ' + body);
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: true });
  if (onClick) n.on('click', onClick);
  n.show();
}

function tick() {
  const w = getSettings().wellbeing || {};
  const now = Date.now();
  const away = powerMonitor.getSystemIdleTime() > 300;
  const live = hooks.isLive();
  if (live && !meetingSince) meetingSince = now;
  if (!live && meetingSince) { meetingSince = 0; }
  if (away) { lastWater = Math.max(lastWater, now - (w.waterEvery || 45) * MIN / 2); return; }
  if (w.water && now - lastWater >= Math.max(10, w.waterEvery || 45) * MIN && !(live && w.quietInMeetings)) {
    lastWater = now;
    const g = glasses();
    notify('Time for some water', (g ? g + (g === 1 ? ' glass' : ' glasses') + ' so far today. ' : '') + 'Click here when you’ve had one.', () => hooks.onClick('water'));
  }
  /* Stretch: after a long run of meeting time, once, then again after the same again. */
  if (w.stretch && live && meetingSince && now - Math.max(meetingSince, lastStretch) >= Math.max(20, w.stretchAfter || 90) * MIN) {
    lastStretch = now;
    notify('Time to stretch', 'You’ve been in meetings for ' + Math.round((now - meetingSince) / MIN) + ' minutes. Stand up and stretch when there’s a pause.');
  }
}

export function start(h) {
  hooks = { ...hooks, ...h };
  if (!timer) timer = setInterval(tick, MIN);
}
export function stop() { clearInterval(timer); timer = null; }
