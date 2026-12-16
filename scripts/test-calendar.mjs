/* Tests for the calendar reader (src/shared/ics.js): npm run test:calendar.
   A sample feed with what Google and Outlook really write. */
import assert from 'node:assert/strict';
import { parseIcs, occurrences, nameOf, agendaFrom, callApp } from '../src/shared/ics.js';

const L = (...lines) => lines.join('\r\n');
const ICS = L(
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Google Inc//Google Calendar 70.9054//EN', 'X-WR-CALNAME:me@example.com',
  'BEGIN:VTIMEZONE', 'TZID:Sri Lanka Standard Time',
  'BEGIN:STANDARD', 'DTSTART:16010101T000000', 'TZOFFSETFROM:+0530', 'TZOFFSETTO:+0530', 'END:STANDARD', 'END:VTIMEZONE',
  'BEGIN:VTIMEZONE', 'TZID:Custom Zone',
  'BEGIN:STANDARD', 'DTSTART:16011104T020000', 'RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=11', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'END:STANDARD',
  'BEGIN:DAYLIGHT', 'DTSTART:16010311T020000', 'RRULE:FREQ=YEARLY;BYDAY=2SU;BYMONTH=3', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'END:DAYLIGHT', 'END:VTIMEZONE',
  // 1 weekday standup in Colombo, skipping 17 Dec, 18 Dec moved to 10:00
  'BEGIN:VEVENT', 'UID:standup', 'SUMMARY:Standup', 'DTSTART;TZID=Asia/Colombo:20260105T093000', 'DTEND;TZID=Asia/Colombo:20260105T094500',
  'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'EXDATE;TZID=Asia/Colombo:20261217T093000', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:standup', 'RECURRENCE-ID;TZID=Asia/Colombo:20261218T093000', 'SUMMARY:Standup (moved)',
  'DTSTART;TZID=Asia/Colombo:20261218T100000', 'DTEND;TZID=Asia/Colombo:20261218T101500', 'END:VEVENT',
  // 2 third Wednesday, with a Meet link, people and a Google Meet block
  'BEGIN:VEVENT', 'UID:board', 'SUMMARY:Board meeting', 'DTSTART;TZID=Asia/Colombo:20260121T100000', 'DTEND;TZID=Asia/Colombo:20260121T110000',
  'RRULE:FREQ=MONTHLY;BYDAY=3WE', 'X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij',
  'DESCRIPTION:1. Budget\\n2. Hiring\\n\\n-::~:~::~:~:~:~::~:~::-\\nJoin with Google Meet: https://meet.google.com/abc-defg-hij\\nPlease do not edit this section.\\n-::~:~::~:~:~:~::~:~::-',
  'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=me@example.com:mailto:me@example.com',
  'ATTENDEE;CN=Jeevan;PARTSTAT=ACCEPTED:mailto:jeevan@cocoon.lk',
  'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:sapna.perera@cocoon.lk',
  'ATTENDEE;CUTYPE=ROOM;CN=Room 1:mailto:room1@resource.example.com', 'END:VEVENT',
  // 3 Outlook: Windows zone name, Teams link in the description
  'BEGIN:VEVENT', 'UID:outlook-1', 'SUMMARY:Client review', 'DTSTART;TZID=Sri Lanka Standard Time:20261216T143000', 'DTEND;TZID=Sri Lanka Standard Time:20261216T150000',
  'DESCRIPTION:Go through the proposal.\\n________________________________________________________________________________\\nMicrosoft Teams meeting\\nJoin: https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc/0?context=x',
  'LOCATION:Microsoft Teams Meeting', 'END:VEVENT',
  // 4 a zone known only by its VTIMEZONE rules (winter and summer)
  'BEGIN:VEVENT', 'UID:custom-w', 'SUMMARY:Winter call', 'DTSTART;TZID=Custom Zone:20261216T090000', 'DURATION:PT30M', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:custom-s', 'SUMMARY:Summer call', 'DTSTART;TZID=Custom Zone:20260715T090000', 'DURATION:PT30M', 'END:VEVENT',
  // 5 declined by me, 6 cancelled
  'BEGIN:VEVENT', 'UID:declined', 'SUMMARY:Declined thing', 'DTSTART:20261216T060000Z', 'DTEND:20261216T070000Z',
  'ATTENDEE;PARTSTAT=DECLINED:mailto:me@example.com', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:cancelled', 'SUMMARY:Cancelled thing', 'STATUS:CANCELLED', 'DTSTART:20261216T061500Z', 'DTEND:20261216T070000Z', 'END:VEVENT',
  // 7 all day
  'BEGIN:VEVENT', 'UID:allday', 'SUMMARY:Holiday', 'DTSTART;VALUE=DATE:20261216', 'DTEND;VALUE=DATE:20261217', 'END:VEVENT',
  // 8 UTC, escaped text, a folded line
  'BEGIN:VEVENT', 'UID:lunch', 'SUMMARY:Lunch\\, with team\\; upstairs', 'DTSTART:20261216T120000Z', 'DTEND:20261216T130000Z',
  'DESCRIPTION:A long line that the calendar folded somewhere in the mid', ' dle of a word.', 'END:VEVENT',
  // 9 daily, three times
  'BEGIN:VEVENT', 'UID:daily3', 'SUMMARY:Sprint', 'DTSTART:20261215T080000Z', 'DTEND:20261215T081500Z', 'RRULE:FREQ=DAILY;COUNT=3', 'END:VEVENT',
  // 10 weekly that ended
  'BEGIN:VEVENT', 'UID:ended', 'SUMMARY:Old weekly', 'DTSTART:20261001T080000Z', 'DTEND:20261001T090000Z', 'RRULE:FREQ=WEEKLY;UNTIL=20261210T000000Z', 'END:VEVENT',
  // 11 floating (this computer's clock)
  'BEGIN:VEVENT', 'UID:floating', 'SUMMARY:Floating', 'DTSTART:20261216T150000', 'DTEND:20261216T153000', 'END:VEVENT',
  // 12 last day of the month, 13 last weekday of the month, 14 every other Wednesday
  'BEGIN:VEVENT', 'UID:lastday', 'SUMMARY:Month end', 'DTSTART:20260131T100000Z', 'DURATION:PT1H', 'RRULE:FREQ=MONTHLY;BYMONTHDAY=-1', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:lastweekday', 'SUMMARY:Payroll', 'DTSTART:20260130T090000Z', 'DURATION:PT1H', 'RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:fortnight', 'SUMMARY:Fortnightly', 'DTSTART:20261202T080000Z', 'DURATION:PT1H', 'RRULE:FREQ=WEEKLY;INTERVAL=2', 'END:VEVENT',
  'END:VCALENDAR', '');

const Z = (s) => Date.parse(s);
const cal = parseIcs(ICS);
let failed = 0;
function test(name, fn) {
  try { fn(); console.log('✓ ' + name); } catch (e) { failed++; console.log('✗ ' + name + '\n  ' + e.message); }
}
const win = (from, to) => occurrences(cal, Z(from), Z(to));
const titles = (list) => list.map((e) => e.title);
// 16 Dec 00:00 to 19 Dec 00:00, Colombo time
const week = win('2026-12-15T18:30:00Z', '2026-12-18T18:30:00Z');

test('reads the calendar and its name', () => { assert.equal(cal.name, 'me@example.com'); assert.equal(cal.events.length, 16); });
test('a weekday standup repeats, skips its EXDATE and follows a moved meeting', () => {
  const s = week.filter((e) => e.uid === 'standup');
  assert.deepEqual(s.map((e) => [e.title, new Date(e.start).toISOString()]), [
    ['Standup', '2026-12-16T04:00:00.000Z'], ['Standup (moved)', '2026-12-18T04:30:00.000Z']]);
  assert.equal(s[0].end - s[0].start, 15 * 60000);
});
test('third Wednesday of the month, in Colombo time', () => {
  const b = week.find((e) => e.uid === 'board');
  assert.equal(new Date(b.start).toISOString(), '2026-12-16T04:30:00.000Z');
  assert.equal(b.call, 'https://meet.google.com/abc-defg-hij');
  assert.equal(b.app, 'Google Meet');
});
test('people: me and the room are left out, names come from CN or the email', () => {
  const b = week.find((e) => e.uid === 'board');
  assert.deepEqual(b.attendees.map(nameOf), ['Jeevan', 'Sapna Perera']);
});
test('agenda drops the Google Meet block', () => {
  assert.equal(agendaFrom(week.find((e) => e.uid === 'board').description), '1. Budget\n2. Hiring');
});
test('Outlook’s Windows zone name and its Teams link', () => {
  const o = week.find((e) => e.uid === 'outlook-1');
  assert.equal(new Date(o.start).toISOString(), '2026-12-16T09:00:00.000Z');
  assert.equal(o.app, 'Teams');
  assert.equal(agendaFrom(o.description), 'Go through the proposal.');
});
test('a zone known only by its rules: winter and summer time', () => {
  assert.equal(new Date(week.find((e) => e.uid === 'custom-w').start).toISOString(), '2026-12-16T14:00:00.000Z');
  const july = win('2026-07-15T00:00:00Z', '2026-07-16T00:00:00Z').find((e) => e.uid === 'custom-s');
  assert.equal(new Date(july.start).toISOString(), '2026-07-15T13:00:00.000Z');
});
test('declined and cancelled meetings are left out', () => {
  assert.ok(!titles(week).includes('Declined thing'));
  assert.ok(!titles(week).includes('Cancelled thing'));
});
test('all-day is marked all-day', () => { assert.equal(week.find((e) => e.uid === 'allday').allDay, true); });
test('escaped text and folded lines', () => {
  const l = week.find((e) => e.uid === 'lunch');
  assert.equal(l.title, 'Lunch, with team; upstairs');
  assert.equal(l.description, 'A long line that the calendar folded somewhere in the middle of a word.');
});
test('COUNT stops a daily meeting', () => {
  assert.deepEqual(week.filter((e) => e.uid === 'daily3').map((e) => new Date(e.start).toISOString().slice(0, 10)), ['2026-12-16', '2026-12-17']);
});
test('UNTIL ends a weekly meeting', () => { assert.equal(week.filter((e) => e.uid === 'ended').length, 0); });
test('a floating time uses this computer’s clock', () => {
  assert.equal(week.find((e) => e.uid === 'floating').start, new Date(2026, 11, 16, 15, 0, 0).getTime());
});
test('last day, last weekday, every other week', () => {
  const end = win('2026-12-30T00:00:00Z', '2027-01-02T00:00:00Z');
  assert.equal(new Date(end.find((e) => e.uid === 'lastday').start).toISOString(), '2026-12-31T10:00:00.000Z');
  assert.equal(new Date(end.find((e) => e.uid === 'lastweekday').start).toISOString(), '2026-12-31T09:00:00.000Z');
  assert.deepEqual(week.filter((e) => e.uid === 'fortnight').map((e) => new Date(e.start).toISOString().slice(0, 10)), ['2026-12-16']);
  assert.equal(win('2026-12-22T00:00:00Z', '2026-12-26T00:00:00Z').filter((e) => e.uid === 'fortnight').length, 0);
});
test('a meeting key stays the same for the same instance', () => {
  const again = win('2026-12-15T18:30:00Z', '2026-12-18T18:30:00Z');
  assert.deepEqual(again.map((e) => e.key), week.map((e) => e.key));
  assert.equal(new Set(week.map((e) => e.key)).size, week.length);
});
test('only https call links count', () => {
  assert.equal(callApp('https://us02web.zoom.us/j/123'), 'Zoom');
  assert.equal(callApp('http://meet.google.com/x'), '');
  assert.equal(callApp('https://evil.com/meet.google.com'), '');
});
test('not a calendar', () => { assert.equal(parseIcs('<html>Sign in</html>'), null); });
test('a big feed stays quick', () => {
  const many = [];
  for (let i = 0; i < 400; i++) many.push('BEGIN:VEVENT', 'UID:r' + i, 'SUMMARY:R' + i, 'DTSTART;TZID=Asia/Colombo:20160104T0' + (i % 9) + '0000', 'DURATION:PT30M', 'RRULE:FREQ=DAILY', 'END:VEVENT');
  const big = parseIcs(L('BEGIN:VCALENDAR', ...many, 'END:VCALENDAR'));
  const t = Date.now();
  const out = occurrences(big, Z('2026-12-15T18:30:00Z'), Z('2026-12-22T18:30:00Z'));
  assert.equal(out.length, 400 * 7);
  assert.ok(Date.now() - t < 3000, 'took ' + (Date.now() - t) + ' ms');
});

if (failed) { console.log(failed + ' failed'); process.exit(1); }
console.log('all passed');
