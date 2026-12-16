/* Reads an iCalendar (.ics) feed: the private calendar link Google and
 * Outlook give you. Pure functions with no Electron, so the tests can run
 * them in plain Node.
 *
 *   parseIcs(text)                 -> { name, events: [VEVENT...] }
 *   occurrences(cal, from, to, me) -> meetings that overlap [from, to), in order
 *
 * Covers what calendar feeds really contain: folded lines, escaped text,
 * times in UTC, in a named zone (IANA, or Outlook's Windows names with a
 * VTIMEZONE), floating and all-day; repeating meetings (daily, weekly,
 * monthly, yearly, with INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY,
 * BYMONTH, BYSETPOS), EXDATE, RDATE, and single meetings that were moved
 * or cancelled (RECURRENCE-ID).
 */

/* ── reading the text ── */
const unfold = (text) => String(text || '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '');

export function unescapeText(v) {
  return String(v || '').replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));
}

/* "ATTENDEE;CN="Ruwani, P";PARTSTAT=ACCEPTED:mailto:r@x.com" */
function parseLine(line) {
  let i = 0, q = false;
  for (; i < line.length; i++) {
    const c = line[i];
    if (c === '"') q = !q;
    else if (c === ':' && !q) break;
  }
  const head = line.slice(0, i), value = line.slice(i + 1);
  const parts = [];
  let cur = '';
  q = false;
  for (const c of head) {
    if (c === '"') { q = !q; continue; }
    if (c === ';' && !q) { parts.push(cur); cur = ''; } else cur += c;
  }
  parts.push(cur);
  const name = parts.shift().toUpperCase();
  const params = {};
  for (const p of parts) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1);
  }
  return { name, params, value };
}

/* Components as nested objects: { type, props: [{name, params, value}], children } */
function tree(text) {
  const root = { type: 'ROOT', props: [], children: [] };
  const stack = [root];
  for (const raw of unfold(text).split('\n')) {
    if (!raw.trim()) continue;
    const l = parseLine(raw);
    if (l.name === 'BEGIN') {
      const c = { type: l.value.trim().toUpperCase(), props: [], children: [] };
      stack[stack.length - 1].children.push(c);
      stack.push(c);
    } else if (l.name === 'END') {
      if (stack.length > 1) stack.pop();
    } else stack[stack.length - 1].props.push(l);
  }
  return root;
}
const prop = (c, n) => c.props.find((p) => p.name === n) || null;
const props = (c, n) => c.props.filter((p) => p.name === n);

/* ── time zones ── */
/* Outlook writes Windows zone names. The common ones, as IANA names. */
const WINDOWS_TZ = {
  'Sri Lanka Standard Time': 'Asia/Colombo', 'India Standard Time': 'Asia/Kolkata', 'Singapore Standard Time': 'Asia/Singapore',
  'Malay Peninsula Standard Time': 'Asia/Kuala_Lumpur', 'SE Asia Standard Time': 'Asia/Bangkok', 'China Standard Time': 'Asia/Shanghai',
  'Taipei Standard Time': 'Asia/Taipei', 'Tokyo Standard Time': 'Asia/Tokyo', 'Korea Standard Time': 'Asia/Seoul',
  'Bangladesh Standard Time': 'Asia/Dhaka', 'Nepal Standard Time': 'Asia/Kathmandu', 'Pakistan Standard Time': 'Asia/Karachi',
  'Arabian Standard Time': 'Asia/Dubai', 'Arab Standard Time': 'Asia/Riyadh', 'Arabic Standard Time': 'Asia/Baghdad',
  'Iran Standard Time': 'Asia/Tehran', 'West Asia Standard Time': 'Asia/Tashkent', 'Myanmar Standard Time': 'Asia/Yangon',
  'Philippines Standard Time': 'Asia/Manila', 'North Asia East Standard Time': 'Asia/Irkutsk',
  'AUS Eastern Standard Time': 'Australia/Sydney', 'E. Australia Standard Time': 'Australia/Brisbane', 'AUS Central Standard Time': 'Australia/Darwin',
  'Cen. Australia Standard Time': 'Australia/Adelaide', 'W. Australia Standard Time': 'Australia/Perth', 'New Zealand Standard Time': 'Pacific/Auckland',
  'GMT Standard Time': 'Europe/London', 'Greenwich Standard Time': 'Atlantic/Reykjavik', 'W. Europe Standard Time': 'Europe/Berlin',
  'Romance Standard Time': 'Europe/Paris', 'Central Europe Standard Time': 'Europe/Budapest', 'Central European Standard Time': 'Europe/Warsaw',
  'E. Europe Standard Time': 'Europe/Chisinau', 'FLE Standard Time': 'Europe/Kiev', 'GTB Standard Time': 'Europe/Bucharest',
  'Turkey Standard Time': 'Europe/Istanbul', 'Russian Standard Time': 'Europe/Moscow', 'Egypt Standard Time': 'Africa/Cairo',
  'South Africa Standard Time': 'Africa/Johannesburg', 'E. Africa Standard Time': 'Africa/Nairobi', 'W. Central Africa Standard Time': 'Africa/Lagos',
  'Morocco Standard Time': 'Africa/Casablanca', 'Israel Standard Time': 'Asia/Jerusalem',
  'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver',
  'US Mountain Standard Time': 'America/Phoenix', 'Pacific Standard Time': 'America/Los_Angeles', 'Alaskan Standard Time': 'America/Anchorage',
  'Hawaiian Standard Time': 'Pacific/Honolulu', 'Atlantic Standard Time': 'America/Halifax', 'Canada Central Standard Time': 'America/Regina',
  'SA Pacific Standard Time': 'America/Bogota', 'E. South America Standard Time': 'America/Sao_Paulo', 'Argentina Standard Time': 'America/Argentina/Buenos_Aires',
  'Pacific SA Standard Time': 'America/Santiago', 'Central Standard Time (Mexico)': 'America/Mexico_City', 'Venezuela Standard Time': 'America/Caracas',
  UTC: 'UTC', 'Coordinated Universal Time': 'UTC',
};

const fmts = new Map();
function ianaOk(tz) {
  if (fmts.has(tz)) return !!fmts.get(tz);
  let f = null;
  try {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch { f = null; }
  fmts.set(tz, f);
  return !!f;
}
/* Minutes the zone is ahead of UTC at this instant. */
function ianaOffset(ms, tz) {
  const p = {};
  for (const x of fmts.get(tz).formatToParts(new Date(ms))) p[x.type] = x.value;
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000) / 60000;
}

const offMin = (s) => { const m = /^([+-])(\d\d)(\d\d)/.exec(String(s || '').trim()); return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : 0; };
const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/* A VTIMEZONE we can't name: its standard and daylight rules. */
function vtzRule(vtz) {
  const part = (type) => {
    const c = vtz.children.find((x) => x.type === type);
    if (!c) return null;
    const st = prop(c, 'DTSTART'), rr = prop(c, 'RRULE');
    const r = rr ? Object.fromEntries(rr.value.split(';').map((kv) => kv.split('='))) : {};
    const t = st ? /T(\d\d)(\d\d)/.exec(st.value) : null;
    return { to: offMin((prop(c, 'TZOFFSETTO') || {}).value), from: offMin((prop(c, 'TZOFFSETFROM') || {}).value),
      month: r.BYMONTH ? +r.BYMONTH : null, byday: r.BYDAY || '', minutes: t ? +t[1] * 60 + +t[2] : 120 };
  };
  return { std: part('STANDARD'), dst: part('DAYLIGHT') };
}
/* Day of month of "2SU" / "-1SU" in a month. */
function nthWeekday(y, m, byday) {
  const mm = /^([+-]?\d+)?([A-Z]{2})$/.exec(byday || '');
  if (!mm) return null;
  const n = mm[1] ? +mm[1] : 1, wd = WD.indexOf(mm[2]);
  if (wd < 0) return null;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (n > 0) { const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); const d = 1 + ((wd - first + 7) % 7) + (n - 1) * 7; return d <= days ? d : null; }
  const last = new Date(Date.UTC(y, m - 1, days)).getUTCDay();
  const d = days - ((last - wd + 7) % 7) + (n + 1) * 7;
  return d >= 1 ? d : null;
}
/* Offset (minutes) for a wall time under a VTIMEZONE's yearly rules. */
function vtzOffset(rule, wall) {
  const { std, dst } = rule;
  if (!std && !dst) return 0;
  if (!std || !dst || !std.month || !dst.month) return (std || dst).to;
  const y = new Date(wall).getUTCFullYear();
  const at = (p) => { const d = nthWeekday(y, p.month, p.byday); return d ? Date.UTC(y, p.month - 1, d) + p.minutes * 60000 : null; };
  const ds = at(dst), ss = at(std);
  if (ds == null || ss == null) return std.to;
  const inDst = ds < ss ? wall >= ds && wall < ss : wall >= ds || wall < ss;
  return inDst ? dst.to : std.to;
}

/* A zone resolver for this calendar: TZID -> (wall ms) -> UTC ms. */
function zones(root) {
  const vt = {};
  const walk = (c) => { for (const k of c.children) { if (k.type === 'VTIMEZONE') { const id = (prop(k, 'TZID') || {}).value; if (id) vt[id] = k; } walk(k); } };
  walk(root);
  const cache = {};
  return (tzid) => {
    if (!tzid) return null;
    const id = tzid.replace(/^\//, '').replace(/^"|"$/g, '');
    if (cache[id]) return cache[id];
    let iana = ianaOk(id) ? id : WINDOWS_TZ[id] || WINDOWS_TZ[id.replace(/ \(.*\)$/, '')];
    if (iana && !ianaOk(iana)) iana = null;
    let fn;
    if (iana) {
      fn = (wall) => {
        let t = wall - ianaOffset(wall, iana) * 60000;
        const o2 = ianaOffset(t, iana);
        t = wall - o2 * 60000;
        return t;
      };
    } else if (vt[id]) {
      const rule = vtzRule(vt[id]);
      fn = (wall) => wall - vtzOffset(rule, wall) * 60000;
    } else fn = null;
    cache[id] = fn;
    return fn;
  };
}

/* A DTSTART-like property -> { wall, utc, allDay, tz } where `wall` is the
   local clock time stored as if it were UTC (for date arithmetic). */
function readTime(p, zone) {
  if (!p) return null;
  const v = String(p.value || '').trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  if (!m[4] || (p.params.VALUE || '').toUpperCase() === 'DATE') {
    return { wall, allDay: true, toUtc: (w) => localWall(w) };
  }
  if (m[7]) return { wall, allDay: false, utcWall: true, toUtc: (w) => w };
  const fn = zone(p.params.TZID);
  return { wall, allDay: false, toUtc: fn || ((w) => localWall(w)) };
}
/* A floating time: this computer's own clock. */
function localWall(w) {
  const d = new Date(w);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()).getTime();
}

function duration(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v || '').trim());
  if (!m) return null;
  const ms = (((+m[2] || 0) * 7 + (+m[3] || 0)) * 86400 + (+m[4] || 0) * 3600 + (+m[5] || 0) * 60 + (+m[6] || 0)) * 1000;
  return m[1] === '-' ? -ms : ms;
}

/* ── people and links ── */
const MAIL = /^mailto:/i;
function person(p) {
  const email = String(p.value || '').replace(MAIL, '').trim().toLowerCase();
  let name = String(p.params.CN || '').trim();
  if (!name || name.toLowerCase() === email) name = '';
  return { name, email: /@/.test(email) ? email : '', status: String(p.params.PARTSTAT || '').toUpperCase(), kind: String(p.params.CUTYPE || 'INDIVIDUAL').toUpperCase(), role: String(p.params.ROLE || '').toUpperCase() };
}

const CALL_HOSTS = [
  [/(^|\.)meet\.google\.com$/, 'Google Meet'], [/(^|\.)zoom\.us$/, 'Zoom'], [/(^|\.)zoomgov\.com$/, 'Zoom'],
  [/(^|\.)teams\.microsoft\.com$/, 'Teams'], [/(^|\.)teams\.live\.com$/, 'Teams'], [/(^|\.)webex\.com$/, 'Webex'],
  [/(^|\.)whereby\.com$/, 'Whereby'], [/(^|\.)meet\.jit\.si$/, 'Jitsi'], [/(^|\.)chime\.aws$/, 'Chime'],
  [/(^|\.)gotomeeting\.com$/, 'GoTo'], [/(^|\.)meet\.goto\.com$/, 'GoTo'],
];
export function callApp(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return '';
    for (const [re, label] of CALL_HOSTS) if (re.test(u.hostname.toLowerCase())) return label;
  } catch { /* not a URL */ }
  return '';
}
function findCall(...texts) {
  for (const t of texts) {
    for (const m of String(t || '').matchAll(/https:\/\/[^\s<>"')\]]+/g)) {
      const url = m[0].replace(/[.,;]+$/, '');
      if (callApp(url)) return url;
    }
  }
  return '';
}

/* Plain text from a description that may be HTML. */
function plain(s) {
  let t = String(s || '');
  if (/<[a-z][^>]*>/i.test(t)) {
    t = t.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d)>/gi, '\n').replace(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, (_, h, x) => (x.includes('http') ? x : x + ' (' + h + ')'))
      .replace(/<[^>]+>/g, '');
  }
  return t.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");
}
/* The agenda: the description without the join-the-call boilerplate. */
export function agendaFrom(desc) {
  let t = plain(desc);
  t = t.replace(/-::~[:~]*::-[\s\S]*?-::~[:~]*::-/g, '');                    // Google Meet block
  t = t.replace(/\n?_{20,}[\s\S]*$/, '');                                     // Teams block
  t = t.replace(/\n?(Join Zoom Meeting|Join with Google Meet|Microsoft Teams meeting|Join Microsoft Teams Meeting)[\s\S]*$/i, '');
  t = t.split('\n').map((l) => l.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return t.slice(0, 2000);
}

/* ── the calendar ── */
export function parseIcs(text) {
  const root = tree(text);
  const cal = root.children.find((c) => c.type === 'VCALENDAR');
  if (!cal) return null;
  const zone = zones(root);
  const name = unescapeText((prop(cal, 'X-WR-CALNAME') || {}).value || '').trim();
  const events = [];
  for (const c of cal.children) {
    if (c.type !== 'VEVENT') continue;
    const start = readTime(prop(c, 'DTSTART'), zone);
    if (!start) continue;
    const endP = prop(c, 'DTEND');
    const end = endP ? readTime(endP, zone) : null;
    let len = end ? end.wall - start.wall : duration((prop(c, 'DURATION') || {}).value);
    if (len == null || len < 0) len = start.allDay ? 86400000 : 0;
    const txt = (n) => unescapeText((prop(c, n) || {}).value || '').trim();
    const rid = prop(c, 'RECURRENCE-ID');
    const ridT = rid ? readTime(rid, zone) : null;
    const list = (n) => props(c, n).flatMap((p) => String(p.value || '').split(',').map((v) => readTime({ ...p, value: v }, zone)).filter(Boolean));
    const title = txt('SUMMARY'), location = txt('LOCATION'), description = txt('DESCRIPTION');
    const xcall = ['X-GOOGLE-CONFERENCE', 'X-MICROSOFT-ONLINEMEETINGCONFLINK', 'X-MICROSOFT-SKYPETEAMSMEETINGURL', 'URL']
      .map((n) => (prop(c, n) || {}).value).find((u) => u && callApp(u));
    events.push({
      uid: txt('UID') || title + '@' + start.wall,
      title, location, description,
      status: txt('STATUS').toUpperCase(),
      start, len,
      rrule: (prop(c, 'RRULE') || {}).value || '',
      exdates: list('EXDATE'), rdates: list('RDATE'),
      recurrenceId: ridT,
      attendees: props(c, 'ATTENDEE').map(person),
      organizer: prop(c, 'ORGANIZER') ? person(prop(c, 'ORGANIZER')) : null,
      call: xcall || findCall(location, description),
      seq: +((prop(c, 'SEQUENCE') || {}).value || 0),
    });
  }
  return { name, events };
}

/* Repeats of a rule, as wall times, from `start` until past `toWall`. */
function* repeats(start, rule, toWall) {
  const r = Object.fromEntries(rule.split(';').filter(Boolean).map((kv) => { const i = kv.indexOf('='); return [kv.slice(0, i).toUpperCase(), kv.slice(i + 1)]; }));
  const freq = r.FREQ, iv = Math.max(1, +r.INTERVAL || 1);
  const count = r.COUNT ? +r.COUNT : Infinity;
  /* UNTIL in UTC (…Z) is compared with each repeat's UTC time; a date or a
     floating time, with its wall time. */
  let until = Infinity, untilUtc = false;
  if (r.UNTIL) {
    const u = readTime({ value: r.UNTIL, params: {} }, () => null);
    if (u) { untilUtc = !!u.utcWall; until = u.wall + (u.allDay ? 86399999 : 0); }
  }
  const s = new Date(start.wall);
  const hh = s.getUTCHours(), mi = s.getUTCMinutes(), ss = s.getUTCSeconds();
  const byday = r.BYDAY ? r.BYDAY.split(',') : [];
  const bymd = r.BYMONTHDAY ? r.BYMONTHDAY.split(',').map(Number) : [];
  const bymonth = r.BYMONTH ? r.BYMONTH.split(',').map(Number) : [];
  const setpos = r.BYSETPOS ? r.BYSETPOS.split(',').map(Number) : [];
  const wkst = WD.indexOf(r.WKST || 'MO');
  const at = (y, m, d) => Date.UTC(y, m, d, hh, mi, ss);
  const dim = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  let n = 0;
  /* UNTIL is compared with the UTC time; `toUtc` turns a wall time into it. */
  const past = (w) => {
    if (until === Infinity) return false;
    if (!untilUtc || start.utcWall) return w > until;
    if (w > until + 86400000) return true;
    if (w < until - 86400000) return false;
    return start.toUtc(w) > until;
  };
  const pick = (cands) => {
    let c = [...new Set(cands)].sort((a, b) => a - b);
    if (setpos.length) c = setpos.map((p) => (p > 0 ? c[p - 1] : c[c.length + p])).filter((x) => x != null).sort((a, b) => a - b);
    return c;
  };
  const days = (y, m) => {
    const out = [];
    const total = dim(y, m);
    if (bymd.length) for (const d of bymd) { const dd = d > 0 ? d : total + d + 1; if (dd >= 1 && dd <= total) out.push(at(y, m, dd)); }
    else if (byday.length) {
      for (const b of byday) {
        const mm = /^([+-]?\d+)?([A-Z]{2})$/.exec(b);
        if (!mm) continue;
        if (mm[1]) { const d = nthWeekday(y, m + 1, b); if (d) out.push(at(y, m, d)); }
        else { const wd = WD.indexOf(mm[2]); for (let d = 1; d <= total; d++) if (new Date(Date.UTC(y, m, d)).getUTCDay() === wd) out.push(at(y, m, d)); }
      }
    } else if (s.getUTCDate() <= total) out.push(at(y, m, s.getUTCDate()));
    return out;
  };
  for (let k = 0; k < 20000; k++) {
    let cands = [];
    if (freq === 'DAILY') {
      const d = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate() + k * iv, hh, mi, ss));
      const okDay = !byday.length || byday.some((b) => b.slice(-2) === WD[d.getUTCDay()]);
      const okMonth = !bymonth.length || bymonth.includes(d.getUTCMonth() + 1);
      if (okDay && okMonth) cands = [d.getTime()];
    } else if (freq === 'WEEKLY') {
      const back = (s.getUTCDay() - wkst + 7) % 7;
      const weekStart = Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate() - back + k * 7 * iv, hh, mi, ss);
      const wds = byday.length ? byday.map((b) => WD.indexOf(b.slice(-2))).filter((x) => x >= 0) : [s.getUTCDay()];
      cands = wds.map((wd) => weekStart + ((wd - wkst + 7) % 7) * 86400000);
    } else if (freq === 'MONTHLY') {
      const y = s.getUTCFullYear(), m = s.getUTCMonth() + k * iv;
      const yy = y + Math.floor(m / 12), mm = ((m % 12) + 12) % 12;
      if (Date.UTC(yy, mm, 1) > toWall) return;
      if (!bymonth.length || bymonth.includes(mm + 1)) cands = days(yy, mm);
    } else if (freq === 'YEARLY') {
      const y = s.getUTCFullYear() + k * iv;
      if (Date.UTC(y, 0, 1) > toWall) return;
      for (const m of bymonth.length ? bymonth.map((x) => x - 1) : [s.getUTCMonth()]) cands.push(...days(y, m));
    } else return;
    for (const w of pick(cands)) {
      if (w < start.wall) continue;
      if (n >= count || past(w)) return;
      n++;
      yield w;
    }
    const last = cands.length ? Math.min(...cands) : null;
    if (last != null && last > toWall) return;
    if (freq === 'DAILY' && !cands.length && Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate() + k * iv) > toWall) return;
  }
}

/* Meetings overlapping [from, to) (UTC ms). `me` is a list of the user's own
   emails: a meeting they declined is left out, and they are left out of the
   people. */
export function occurrences(cal, from, to, me = []) {
  if (!cal) return [];
  const mine = new Set(me.map((e) => String(e || '').toLowerCase()).filter(Boolean));
  if (/@/.test(cal.name || '')) mine.add(cal.name.toLowerCase());
  const out = [];
  const masters = new Map(), overrides = new Map();
  for (const e of cal.events) {
    if (e.recurrenceId) {
      const k = e.uid;
      if (!overrides.has(k)) overrides.set(k, new Map());
      overrides.get(k).set(e.recurrenceId.toUtc(e.recurrenceId.wall), e);
    } else {
      const prev = masters.get(e.uid);
      if (!prev || e.seq >= prev.seq) masters.set(e.uid, e);
    }
  }
  const push = (e, startUtc, original) => {
    if (e.status === 'CANCELLED') return;
    const end = e.start.allDay ? e.start.toUtc(e.start.wall + e.len) - e.start.toUtc(e.start.wall) + startUtc : startUtc + e.len;
    if (!(startUtc < to && Math.max(end, startUtc + 1) > from)) return;
    const meA = e.attendees.find((a) => mine.has(a.email));
    if (meA && meA.status === 'DECLINED') return;
    out.push({
      key: e.uid + '@' + new Date(original != null ? original : startUtc).toISOString(),
      uid: e.uid, title: e.title || '(No title)', start: startUtc, end, allDay: e.start.allDay,
      location: e.location, description: e.description, call: e.call, app: callApp(e.call),
      attendees: e.attendees.filter((a) => !mine.has(a.email) && a.kind !== 'ROOM' && a.kind !== 'RESOURCE'),
      organizer: e.organizer, recurring: !!(e.rrule || original != null),
    });
  };
  for (const e of masters.values()) {
    const over = overrides.get(e.uid) || new Map();
    const startUtc = e.start.toUtc(e.start.wall);
    if (!e.rrule && !e.rdates.length) {
      if (!over.has(startUtc)) push(e, startUtc);
      continue;
    }
    const ex = new Set(e.exdates.map((x) => x.toUtc(x.wall)));
    const fromWall = from - 2 * 86400000 - e.len, toWall = to + 2 * 86400000;
    const seen = new Set();
    const one = (u) => {
      if (seen.has(u) || ex.has(u) || over.has(u)) return;
      seen.add(u);
      push(e, u, u);
    };
    if (e.rrule) for (const w of repeats(e.start, e.rrule, toWall)) { if (w + e.len < fromWall) continue; one(e.start.toUtc(w)); }
    else one(startUtc);
    for (const r of e.rdates) one(r.toUtc(r.wall));
  }
  for (const [uid, m] of overrides) {
    const master = masters.get(uid);
    for (const [orig, e] of m) {
      const ev = master ? { ...master, ...e, title: e.title || master.title, location: e.location || master.location, description: e.description || master.description,
        attendees: e.attendees.length ? e.attendees : master.attendees, call: e.call || master.call, rrule: '' } : e;
      push(ev, e.start.toUtc(e.start.wall), orig);
    }
  }
  return out.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
}

/* A display name for someone invited: their name, else from the email. */
export function nameOf(a) {
  if (a.name) return a.name.replace(/\s*\(.*?\)\s*$/, '').trim();
  const local = (a.email || '').split('@')[0];
  if (!/^[a-z]+([._-][a-z]+)*$/i.test(local)) return '';
  return local.split(/[._-]/).map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}
