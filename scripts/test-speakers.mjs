/* npm run test:speakers — replays a staged four-person room meeting
 * (real fingerprints from the app's voice engine, scripts/fixtures/room.json)
 * through the speaker tracker and checks it the way a person would:
 *   - the four voices are told apart and stay apart;
 *   - typing "Alex raining today" names the voice that said it;
 *   - "Priyangani, can you explain…?" names the voice that answers;
 *   - "Thanks, Priyangani" agrees and changes nothing;
 *   - the user's own names always win. */
import fs from 'node:fs';
import { Room, parsePeople } from '../src/renderer/speakers.js';

const fx = JSON.parse(fs.readFileSync(new URL('./fixtures/room.json', import.meta.url)));
let bad = 0;
const ok = (cond, msg) => { console.log((cond ? '✓ ' : '✗ ') + msg); if (!cond) bad++; };

const room = new Room({ mode: 'room', people: parsePeople('Alex Fernando, Sales lead\nPriyangani (Training)\nRuwani - Finance') });
ok(room.people.map((p) => p.name).join('|') === 'Alex Fernando|Priyangani|Ruwani', 'people list parsed: ' + room.people.map((p) => p.name + (p.role ? ' (' + p.role + ')' : '')).join(', '));

const lines = [];
const events = [];
for (const clip of fx.clips) {
  for (const piece of room.pieces('me', clip.turns, clip.seconds)) {
    const inside = clip.turns.filter((t) => t.start >= piece.from - 0.05 && t.end <= piece.to + 0.05 && t.end - t.start >= 1);
    const idx = [...new Set(inside.map((t) => t.line))];
    if (!idx.length) continue;
    const line = { voice: piece.voice, who: 'me', t: clip.t0 + piece.from, text: idx.map((i) => fx.script[i].text).join(' '), truth: [...new Set(inside.map((t) => t.truth))].join('+') };
    lines.push(line);
    room.get(line.voice).lines++;                 // as the panel does once a line is heard,
    room.label(line.voice);                       // and shows its label
    for (const a of room.hear(line)) { const r = room.act(a, lines); if (r) events.push(r); }
  }
}

/* 1. Voices told apart: each line has one true speaker, and each true speaker one voice. */
const byTruth = {};
for (const l of lines) (byTruth[l.truth] = byTruth[l.truth] || new Set()).add(room.resolve(l.voice));
ok(lines.every((l) => !l.truth.includes('+')), 'no line mixes two people: ' + lines.map((l) => l.truth).join(', '));
ok(Object.values(byTruth).every((s) => s.size === 1) && new Set(Object.values(byTruth).map((s) => [...s][0])).size === 4,
  'four voices, one each: ' + Object.entries(byTruth).map(([k, s]) => k + '→' + [...s].join('/')).join(' '));
const voiceOf = (who) => [...byTruth[who]][0];

/* 2. The hand-off named Tara's voice Priyangani, with the reason. */
const handoff = events.find((e) => e.done && e.done.name === 'Priyangani');
ok(handoff && room.resolve(handoff.done.voice) === voiceOf('Tara'), 'asked by name → the answering voice is Priyangani' + (handoff ? ' (' + handoff.done.was + ', ' + handoff.done.why + ')' : ''));
ok(room.summary().map((v) => v.label).join(',') === 'Speaker 1,Speaker 2,Speaker 3,Priyangani', 'labels in order of speaking: ' + room.summary().map((v) => v.label).join(', '));

/* 3. "Thanks, Priyangani" agreed, so nothing changed. */
ok(room.get(voiceOf('Tara')).name === 'Priyangani' && room.get(voiceOf('Karen')).name === '', 'thanks by name agrees, nothing renamed');

/* 4. "Ruwani, please share…" is an instruction, not a question: nothing named from it. */
ok(!room.get(voiceOf('Daniel')).name, '"Ruwani, please share…" names nobody on its own');

/* 5. Typed cue in My notes. */
const cue = room.noteCue('Alex raining today', lines, 60);
ok(cue && room.resolve(cue.line.voice) === voiceOf('Rishi'), 'note "Alex raining today" points at the voice that said it');
if (cue) room.name(cue.line.voice, cue.name, 'user');
ok(room.label(voiceOf('Rishi')) === 'Alex Fernando', 'that voice is now labelled ' + room.label(voiceOf('Rishi')));
ok(room.noteCue('Remember to book the hall', lines, 60) === null, 'an ordinary note is not read as a name');
ok((room.noteCue('Ruwani: twenty five thousand rupees', lines, 60) || {}).line?.truth === 'Karen', '"Ruwani: twenty five thousand rupees" finds Karen\'s line');
const at = room.noteCue('@Me', lines, 60);
if (at) room.name(at.line.voice, 'Me', 'user');
ok(room.label(voiceOf('Daniel')) === 'Me', '"@Me" names the last voice (Daniel) Me');

/* 6. Your names win over clues; naming two voices the same joins them. */
const r1 = room.act({ kind: 'name', voice: voiceOf('Rishi'), name: 'Priyangani', source: 'cue', strong: true, why: 'test' }, lines);
ok(r1 === null && room.get(voiceOf('Rishi')).name === 'Alex Fernando', 'a clue cannot rename a voice you named');
room.unname(voiceOf('Tara'));
const r2 = room.act({ kind: 'name', voice: voiceOf('Tara'), name: 'Priyangani', source: 'cue', strong: true, why: 'test' }, lines);
ok(r2 === null && !room.get(voiceOf('Tara')).name, 'a name you removed is not put back automatically');
const kept = room.name(voiceOf('Karen'), 'Me', 'user');
ok(room.resolve(voiceOf('Daniel')) === kept, 'naming a second voice "Me" by hand joins the two');

/* 7. On a call: one remote voice is "Them"; once a second speaks, they are
   numbered in the order they first spoke. */
const call = new Room({ mode: 'call' });
const a = call.match('them', fx.clips[0].turns[0].emb, 5); a.lines++;
ok(call.label(a.id) === 'Them', 'one voice on the call is labelled Them');
const b = call.match('them', fx.clips[0].turns[1].emb, 5); b.lines++;
ok(call.label(b.id) === 'Speaker 2' && call.label(a.id) === 'Speaker 1', 'a second voice: the first to speak is Speaker 1 (' + call.label(a.id) + ', ' + call.label(b.id) + ')');

/* 8. A remembered voice from an earlier meeting. */
const known = [{ name: 'Priyangani', emb: fx.clips[1].turns.find((t) => t.truth === 'Tara').emb }];
const next = new Room({ mode: 'room', known });
const p = next.pieces('me', fx.clips[2].turns, fx.clips[2].seconds);
ok(p.some((x) => next.label(x.voice) === 'Priyangani'), 'voice memory recognises Priyangani in a new meeting');

console.log(bad ? bad + ' failed' : 'all passed');
process.exit(bad ? 1 : 0);
