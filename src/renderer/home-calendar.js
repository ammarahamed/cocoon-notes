/* Calendars on the main window: "Coming up" on the Meetings page, and
 * Settings › Calendar, where a calendar's private link is added.
 * The link itself never comes back to this window: main keeps it.
 */
let X = null;
export function init(ctx) { X = ctx; }

const IC = {
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/></svg>',
  video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6.5" width="12.5" height="11" rx="2.5"/><path d="m15.5 10.5 5-3v9l-5-3z"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/></svg>',
};
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
const hm = (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
function dayOf(t) {
  const d = new Date(t), now = new Date();
  const tm = new Date(now); tm.setDate(now.getDate() + 1);
  if (d.toDateString() === now.toDateString()) return 'Today';
  if (d.toDateString() === tm.toDateString()) return 'Tomorrow';
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}
function ago(t) {
  const s = (Date.now() - new Date(t)) / 1000;
  if (!(s >= 0)) return '';
  if (s < 90) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
/* "Jeevan, Sapna and 3 others" */
function peopleLine(e) {
  const n = e.peopleCount || 0;
  if (!n) return '';
  if (n <= 3) return n === 1 ? e.people[0] : e.people.slice(0, n - 1).join(', ') + ' and ' + e.people[n - 1];
  return e.people.slice(0, 2).join(', ') + ' and ' + (n - 2) + ' others';
}

/* ── Coming up, on the Meetings page ── */
export function comingUp() {
  const { h, api, go, toast } = X;
  const box = h('div.coming.hidden');
  let data = null, meetings = [], all = false, activeId = null;
  async function load() {
    data = await api.calendar.upcoming({ days: 7 }).catch(() => null);
    draw();
  }
  /* A meeting started or ended: which calendar meetings have notes, and
     which one is being taken now. */
  async function loadMeetings() {
    const [list, cur] = await Promise.all([api.meetings.list('').catch(() => meetings), api.meeting.current().catch(() => null)]);
    meetings = list || [];
    activeId = cur ? cur.id : null;
    draw();
  }
  async function start(e, join) {
    const r = await (join ? api.calendar.join(e.key) : api.calendar.start(e.key)).catch((err) => ({ ok: false, message: err.message }));
    if (r && r.ok === false && r.message) toast(r.message, true);
  }
  function draw() {
    box.innerHTML = '';
    const S = X.S();
    box.classList.add('hidden');
    if (S.comingUp === false || !data) return;
    if (!data.connected) {
      if (localStorage.getItem('comingUpLater')) return;
      box.classList.remove('hidden');
      box.classList.add('hello');
      box.append(h('div.ch-hello', h('span.ch-ic', { html: IC.cal }),
        h('div.grow', h('b', 'See what’s coming up'), h('span', 'Connect your Google or Outlook calendar. Each meeting then starts with its title, its people and its agenda.')),
        h('button.btn.sm.outline', { onclick: () => go('settings', { focus: 'calendar' }) }, 'Connect calendar'),
        h('button.ch-later', { onclick: () => { localStorage.setItem('comingUpLater', '1'); draw(); }, title: 'Hide this. You can connect a calendar any time in Settings.' }, 'Not now')));
      return;
    }
    box.classList.remove('hidden', 'hello');
    const now = Date.now();
    const evs = data.events.filter((e) => !e.allDay);
    const head = h('div.ch-head', h('b', 'Coming up'),
      data.errors && data.errors.length ? h('button.tag.amber', { onclick: () => go('settings', { focus: 'calendar' }), title: data.errors.map((x) => x.name + ': ' + x.error).join('\n') }, 'Calendar not syncing') : null,
      h('div.grow'),
      h('button.ch-link', { onclick: () => go('settings', { focus: 'calendar' }) }, 'Calendar settings'));
    box.append(head);
    if (!evs.length) { box.append(h('p.ch-none', 'Nothing on your calendar for the next 7 days.')); return; }
    const shown = all ? evs : evs.slice(0, 4);
    let day = null;
    for (const e of shown) {
      const d = dayOf(e.start);
      if (d !== day) { day = d; box.append(h('div.ch-day', d)); }
      const live = e.start <= now && now < Math.max(e.end, e.start + 30 * 60_000);
      const soon = !live && e.start - now < 15 * 60_000;
      const done = meetings.find((m) => m.calendar === e.key);
      const sub = [peopleLine(e), e.app || e.location].filter(Boolean).join(' · ');
      const when = live ? h('span.ch-now', 'Now') : soon ? h('span.ch-soon', 'In ' + Math.max(1, Math.round((e.start - now) / 60000)) + ' min') : null;
      const acts = done && done.id === activeId
        ? [h('span.ch-taking', h('i'), 'Taking notes')]
        : done
        ? [h('button.btn.sm.outline', { onclick: () => go('meeting', done.id) }, done.hasNotes ? 'Open notes' : 'Open')]
        : [h('button.btn.sm' + (live || soon ? (e.call ? '.outline' : '.green') : '.outline'), { onclick: () => start(e, false), title: 'Start taking notes: the title, people and agenda come from the calendar. Nothing joins the call.' }, 'Take notes'),
          e.call ? h('button.btn.sm' + (live || soon ? '.green' : '.outline'), { onclick: () => start(e, true), title: 'Open the ' + (e.app || 'call') + ' link and take notes' }, h('span.ic', { html: IC.video }), 'Join') : null];
      box.append(h('div.ch-row' + (live ? '.live' : soon ? '.soon' : ''),
        h('div.ch-time', h('b', hm(e.start)), e.end > e.start ? h('span', hm(e.end)) : null),
        h('i.ch-bar'),
        h('div.ch-main', h('div.ch-t', e.title, when), sub ? h('div.ch-s', e.app ? h('span.ic', { html: IC.video }) : e.location ? h('span.ic', { html: IC.pin }) : null, sub) : null),
        h('div.ch-acts', ...acts)));
    }
    if (evs.length > 4) box.append(h('button.ch-more', { onclick: () => { all = !all; draw(); } }, all ? 'Show less' : 'Show ' + plural(evs.length - 4, 'more meeting')));
  }
  load();
  api.meeting.current().then((cur) => { activeId = cur ? cur.id : null; draw(); }).catch(() => {});
  const off = api.calendar.onChange(() => { if (!box.isConnected) { off(); return; } load(); });
  const offState = api.meeting.onState(() => { if (!box.isConnected) { offState(); return; } loadMeetings(); });
  const t = setInterval(() => { if (!box.isConnected) { clearInterval(t); return; } draw(); }, 60_000);
  return { el: box, setMeetings: (list) => { meetings = list || []; draw(); } };
}

/* ── Settings › Calendar ── */
export function settings() {
  const { h, api, toast, setrow, toggle, save } = X;
  const S = X.S();
  const wrap = h('div');
  const list = h('div.cal-list');
  const msg = h('p.cal-msg.hidden');
  const input = h('input.cal-input', { type: 'text', placeholder: 'Paste the private link: https://…/basic.ics', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Calendar link' });
  const addBtn = h('button.btn.primary', { onclick: () => add() }, 'Connect');
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  const say = (text, bad) => { msg.textContent = text || ''; msg.classList.toggle('hidden', !text); msg.classList.toggle('bad', !!bad); };
  async function add() {
    if (!input.value.trim()) { input.focus(); return; }
    addBtn.disabled = true; addBtn.textContent = 'Reading…'; say('');
    const r = await api.calendar.add(input.value).catch(() => ({ ok: false, message: 'Couldn’t read the calendar.' }));
    addBtn.disabled = false; addBtn.textContent = 'Connect';
    if (!r.ok) { say(r.message, true); return; }
    input.value = '';
    toast('Connected ' + r.name + (r.soon ? ': ' + plural(r.soon, 'meeting') + ' this week' : ''));
    draw(r);
  }
  function draw(st) {
    list.innerHTML = '';
    for (const c of st.calendars) {
      const detail = c.error ? null : [c.service, c.soon ? plural(c.soon, 'meeting') + ' in the next 7 days' : 'nothing in the next 7 days', c.lastOk ? 'synced ' + ago(c.lastOk) : ''].filter(Boolean).join(' · ');
      list.append(h('div.cal-row',
        h('span.cal-ic' + (c.error ? '.bad' : ''), { html: IC.cal }),
        h('div.grow', h('b', c.name || c.service), detail ? h('span.hint', detail) : null, c.error ? h('span.cal-err', c.error) : null,
          c.encrypted ? null : h('span.cal-err', 'This computer’s keychain wasn’t available, so the link is stored without encryption.')),
        h('button.btn.sm.ghost', { onclick: async () => {
          if (!confirm('Disconnect ' + (c.name || 'this calendar') + '? To connect it again you’ll need its link.')) return;
          draw(await api.calendar.remove(c.id));
          toast('Calendar disconnected');
        } }, 'Disconnect')));
    }
    syncBtn.classList.toggle('hidden', !st.calendars.length);
  }
  const syncBtn = h('button.btn.sm.hidden', { onclick: async () => { syncBtn.disabled = true; syncBtn.textContent = 'Syncing…'; draw(await api.calendar.refresh()); syncBtn.disabled = false; syncBtn.textContent = 'Sync now'; } }, 'Sync now');
  const howto = h('details.cal-how',
    h('summary', 'Where do I find the private link?'),
    h('div.cal-how-body',
      h('div', h('b', 'Google Calendar'), h('ol',
        h('li', 'Open Google Calendar on the web, on a computer.'),
        h('li', 'Settings (the gear) › under “Settings for my calendars”, click your calendar.'),
        h('li', 'Scroll to “Integrate calendar” and copy “Secret address in iCal format”.'))),
      h('div', h('b', 'Outlook (work, school or Outlook.com)'), h('ol',
        h('li', 'Open Outlook on the web.'),
        h('li', 'Settings › Calendar › Shared calendars.'),
        h('li', 'Under “Publish a calendar”, pick your calendar and “Can view all details”, then Publish.'),
        h('li', 'Copy the ICS link.'))),
      h('p.hint', 'Any calendar that gives an iCal (.ics) link works. Some workplaces turn publishing off: if Outlook has no Publish option, ask your IT team.')));
  wrap.append(h('div.card#calendar',
    h('p.cal-lead', 'Connect your calendar to see what’s coming up on the Meetings page. A meeting started from it gets its title, the people invited and the agenda, and you get a nudge when it begins.'),
    list,
    h('div.cal-add', input, addBtn), msg,
    h('p.hint.cal-safe', 'Anyone with this link can see your calendar, so Cocoon Notes keeps it encrypted on this computer and uses it only to read your calendar, straight from Google, Microsoft or whoever hosts it. Your calendar never goes through Cocoon. It syncs every 10 minutes.'),
    howto,
    h('div.row', { style: 'justify-content:flex-end' }, syncBtn),
    setrow('Nudge me when a meeting starts', 'A notification when a calendar meeting begins. Click it to take notes. Nothing joins the call.', toggle(S.calendarNudge !== false, (v) => save({ calendarNudge: v }))),
    setrow('Show Coming up on Meetings', '', toggle(S.comingUp !== false, (v) => { if (v) localStorage.removeItem('comingUpLater'); save({ comingUp: v }); })),
    setrow('Your email addresses', 'So you aren’t listed among the people, and meetings you declined stay out. Separate with commas.',
      h('input.cal-me', { type: 'text', value: (S.myEmails || []).join(', '), placeholder: S.cocoonEmail || 'you@company.com', spellcheck: 'false',
        onchange: (e) => save({ myEmails: e.target.value.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter((x) => /@/.test(x)).slice(0, 6) }).then(() => api.calendar.refresh()) }))));
  api.calendar.status().then(draw);
  return wrap;
}
