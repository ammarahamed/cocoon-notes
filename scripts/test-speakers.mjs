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

/* 9. Short bits that split off (a quick yes, a laugh, two people at once)
   join the person they fit, and only them. Two people in a room: Rishi's
   voice is named Antonio, Karen's is Me. */
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const unit = (v) => { const n = Math.hypot(...v) || 1; return v.map((x) => x / n); };
const noise = () => unit(Array.from({ length: 256 }, rnd));
const mix = (v, a) => { const r = noise(); return unit(v.map((x, i) => a * x + r[i])); };
const turnsOf = (who) => fx.clips.flatMap((c) => c.turns).filter((t) => t.truth === who && t.emb);
const two = new Room({ mode: 'room', people: parsePeople('Antonio\nAyyash') });
for (const t of turnsOf('Rishi')) two.match('me', t.emb, t.end - t.start);
for (const t of turnsOf('Karen')) two.match('me', t.emb, t.end - t.start);
const [ant, me] = two.list('me');
ant.seconds = me.seconds = 300;  /* as after a long meeting */
two.name(ant.id, 'Antonio', 'user'); two.name(me.id, 'Me', 'user');
const rishi = two.centroid(ant);
const karenC = two.centroid(me);
const bit = two.match('me', unit(mix(rishi, 0.2).map((x, i) => x - 0.12 * karenC[i])), 2.5); bit.lines = 1;
ok(bit !== ant && bit !== me, 'a rough 2.5 s bit splits off as a voice of its own (' + two.label(bit.id) + ')');
ok(two.fits(bit.id)[0].voice === ant, 'it sounds most like Antonio (' + two.fits(bit.id).map((f) => two.label(f.voice.id) + ' ' + f.sim.toFixed(2)).join(', ') + ')');
two.name(bit.id, 'Me', 'ai', 'test');
ok(two.resolve(bit.id) === bit.id && !bit.name, 'the AI cannot put it on Me: it sounds like Antonio, not Me');
two.name(bit.id, 'Antonio', 'ai', 'answered when asked');
ok(two.resolve(bit.id) === ant.id, 'the AI can put it on Antonio: it fits his voice, so it joins him');
const close2 = two.match('me', mix(rishi, 0.29), 3); close2.lines = 1;
const far = two.create('me', null, 0); far.sum = noise(); far.n = 1; far.seconds = 4; far.lines = 2;
const near = two.create('me', null, 0); near.sum = mix(rishi, 0.5); near.n = 1; near.seconds = 3; near.lines = 1;
const settled = two.settle();
ok(two.resolve(near.id) === ant.id, 'at the end, a short voice that clearly sounds like Antonio joins him');
ok(two.resolve(far.id) === far.id, 'a short voice that sounds like nobody stays on its own (' + two.label(far.id) + ')');
ok(settled.every((d) => d.name === 'Antonio'), 'every join at the end went to the voice it fits: ' + settled.map((d) => d.name).join(', '));
const grown = two.create('me', null, 0); grown.sum = mix(rishi, 0.25); grown.n = 5; grown.seconds = 40; grown.lines = 9;
two.name(grown.id, 'Antonio', 'ai', 'test');
ok(two.resolve(grown.id) === grown.id, 'a long voice is never joined to someone on a guess');

/* 10. Remembering voices only when it fits. */
const twins = new Room({ mode: 'room', known: [{ name: 'Kasun', emb: rishi }, { name: 'Nimal', emb: mix(rishi, 3) }] });
ok(!twins.recall(rishi, 'me'), 'two remembered voices too alike: neither is guessed');
const one = new Room({ mode: 'room', known: [{ name: 'Kasun', emb: rishi }, { name: 'Nimal', emb: noise() }] });
ok((one.recall(rishi, 'me') || {}).name === 'Kasun', 'one clear match is recognised');
const echoCall = new Room({ mode: 'call', known: [{ name: 'Me', emb: rishi }] });
ok(!echoCall.recall(rishi, 'them'), 'on a call, your own voice from the speakers is never taken for you');
const learnt = two.prints().map((p) => p.name);
ok(learnt.includes('Antonio') && learnt.includes('Me') && !learnt.includes('Speaker 3'), 'learned: ' + learnt.join(', '));
const guessed = new Room({ mode: 'room' });
const g = guessed.match('me', rishi, 30); guessed.name(g.id, 'Ayyash', 'ai', 'test');
ok(!guessed.prints().length, 'an AI guess is never learned as someone’s voice');
const callRoom = new Room({ mode: 'call' });
const mic = callRoom.match('me', rishi, 30);
ok(callRoom.prints().some((p) => p.name === 'Me'), 'on a call, the main voice on your microphone is learned as Me');

console.log(bad ? bad + ' failed' : 'all passed');
process.exit(bad ? 1 : 0);
