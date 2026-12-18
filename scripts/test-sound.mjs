/* The meeting's kept sound (src/main/sound.js) on its own: it comes back
 * exactly from any moment, a stretch is never written twice, the file on
 * disk is locked, and it's deleted after the keep time. Kept until checked:
 * it outlives the 5 minutes, gets through a quit only with its key sealed,
 * comes back the same, and goes on Done checking or when its time is up.
 * Run: npm run test:sound */
import { register } from 'node:module';
/* sound.js asks Electron where the app's data lives: a stand-in answers. */
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { return s === 'electron' ? { url: 'data:text/javascript,export const app = { getPath: () => process.env.STUB_USERDATA };', shortCircuit: true } : n(s, c); }"));
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'snd-'));
process.env.COCOON_NOTES_SOUND_MS = '300'; process.env.COCOON_NOTES_REVIEW_MS = '2500'; process.env.COCOON_NOTES_TEST = '1';
process.env.STUB_USERDATA = tmp;
const sound = await import('../src/main/sound.js');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const RATE = 16000;
const tone = (secs, f) => Int16Array.from({ length: secs * RATE }, (_, i) => Math.round(8000 * Math.sin((2 * Math.PI * f * i) / RATE)));
const id = 'm1';
sound.begin(id);
const a = tone(20, 440);
for (let s = 0; s < 20; s++) sound.write(id, 'me', 2 + s, a.subarray(s * RATE, (s + 1) * RATE));
// overlap: rewrite 5-6 s with silence: must be ignored
ok(sound.write(id, 'me', 5, new Int16Array(RATE)), 'overlapping write accepted (and skipped)');
const r = sound.read(id, 'me', 12, 15.5);
ok(r.length === 3.5 * RATE, 'read 12→15.5 gives 3.5 s (' + (r.length / RATE) + ' s)');
const want = a.subarray(10 * RATE, 13.5 * RATE);
ok(r.every((x, i) => x === want[i]), 'the samples come back exactly');
const r0 = sound.read(id, 'me', 0, 3);
ok(r0.length === 3 * RATE && r0.subarray(0, 2 * RATE).every((x) => x === 0) && r0[2 * RATE + 100] === a[100], 'before the input started is silence, then the sound');
const ov = sound.read(id, 'me', 5, 6);
ok(ov.every((x, i) => x === a[3 * RATE + i]), 'the overlapping write left the old sound');
const files = fs.readdirSync(path.join(tmp, 'sound')).flatMap((d) => fs.readdirSync(path.join(tmp, 'sound', d)).map((f) => path.join(tmp, 'sound', d, f)));
const raw = fs.readFileSync(files[0]);
const plain = Buffer.from(a.buffer);
ok(!raw.subarray(0, 4000).equals(plain.subarray(0, 4000)), 'the file on disk isn’t the plain sound');
sound.end(id);
await new Promise((res) => setTimeout(res, 900));
ok(!sound.has(id) && fs.readdirSync(path.join(tmp, 'sound')).length === 0, 'deleted after the keep time');

/* ── kept until checked ── */
const dirs = () => { try { return fs.readdirSync(path.join(tmp, 'sound')); } catch { return []; } };
const wait = (ms) => new Promise((res) => setTimeout(res, ms));
let broken = false;
const SECRET = Buffer.from('stand-in for the keychain');
const xor = (b) => Buffer.from(b.map((x, i) => x ^ SECRET[i % SECRET.length]));
sound.setSealer({
  seal: async (t) => 'K' + xor(Buffer.from(t)).toString('base64'),
  unseal: async (b) => { if (broken) throw new Error('keychain says no'); return xor(Buffer.from(String(b).slice(1), 'base64')).toString(); },
});
const c1 = 'check1';
sound.begin(c1);
for (let s = 0; s < 20; s++) sound.write(c1, 'them', s, a.subarray(s * RATE, (s + 1) * RATE));
sound.setIndex(c1, [{ t: 3, dur: 4, src: 'them' }]);
await sound.end(c1, { untilChecked: true });
let st = sound.status(c1);
ok(st.untilChecked && st.sealed && st.left > 2000, 'kept until checked: sealed, about 2.5 s to go (' + st.left + ' ms)');
const meta = JSON.parse(fs.readFileSync(path.join(tmp, 'sound', dirs()[0], 'meta.json'), 'utf8'));
ok(meta.key.startsWith('K') && Buffer.from(xor(Buffer.from(meta.key.slice(1), 'base64')).toString(), 'base64').length === 32, 'meta.json holds the key only as the keychain sealed it');
await wait(500);
ok(sound.has(c1), 'still kept after the 5-minute keep time');
ok(sound.waiting().some((w) => w.id === c1), 'listed as waiting to be checked');
sound.quit();
ok(!sound.has(c1) && dirs().length === 1, 'a quit keeps the locked files, not the key in memory');
const back = await sound.restore();
ok(back.includes(c1) && sound.has(c1), 'the next start opens it again');
const r2 = sound.read(c1, 'them', 4, 9);
ok(r2.every((x, i) => x === a[4 * RATE + i]), 'it comes back exactly');
ok(sound.index(c1).length === 1 && sound.index(c1)[0].src === 'them', 'with its lines');
sound.done(c1);
ok(!sound.has(c1) && dirs().length === 0, 'Done checking deletes it');

const c2 = 'check2';
sound.begin(c2); sound.write(c2, 'me', 0, a.subarray(0, RATE));
await sound.end(c2, { untilChecked: true });
sound.quit();
broken = true;
await sound.restore();
ok(!sound.has(c2) && dirs().length === 0, 'if the keychain won’t open the key, it’s deleted');
broken = false;

const c3 = 'check3';
sound.begin(c3); sound.write(c3, 'me', 0, a.subarray(0, RATE));
await sound.end(c3, { untilChecked: true });
await wait(2900);
ok(!sound.has(c3) && dirs().length === 0, 'deleted when its time is up, unchecked');

const c4 = 'check4';
sound.setSealer(null);
sound.begin(c4); sound.write(c4, 'me', 0, a.subarray(0, RATE));
await sound.end(c4, { untilChecked: true });
ok(sound.has(c4) && !sound.status(c4).sealed, 'no keychain: kept while the app runs');
sound.quit();
ok(dirs().length === 0, 'and deleted on quit');
/* ── find what was missed ── */
const missed = await import('../src/main/missed.js');
const mid = 'gaps1';
sound.setSealer(null);
sound.begin(mid);
// 60 s of the other side: soft room noise, speech-like bursts at 5-9 s (has a line), 20-23 s (missed), 40-41.5 s (missed), 50-50.3 s (a click, too short)
const noise = () => Math.round((Math.random() - 0.5) * 120);
const track = Int16Array.from({ length: 60 * RATE }, (_, i) => {
  const t = i / RATE;
  const loud = (t >= 5 && t < 9) || (t >= 20 && t < 23) || (t >= 40 && t < 41.5) || (t >= 50 && t < 50.3);
  return noise() + (loud ? Math.round(6000 * Math.sin(2 * Math.PI * 220 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 3 * t))) : 0);
});
for (let s = 0; s < 60; s++) sound.write(mid, 'them', s, track.subarray(s * RATE, (s + 1) * RATE));
sound.setIndex(mid, [{ t: 5, from: 5, dur: 4, src: 'them' }]);
await sound.end(mid);
const L = await sound.loudness(mid, 'them');
const thr = missed.threshold(L.rms);
const runs = missed.missedRuns(L.rms, L.start, thr, missed.coverage(sound.index(mid), [5]));
ok(runs.length === 2 && Math.abs(runs[0].from - 19.8) < 0.3 && Math.abs(runs[1].from - 39.8) < 0.3, 'finds the two missed stretches, not the covered one or the click (' + runs.map((r) => r.from.toFixed(1) + '–' + r.to.toFixed(1)).join(', ') + ')');
ok(missed.pieces([{ from: 0, to: 60, src: 'me' }]).length === 3, 'a long stretch is heard in pieces');
ok(missed.isNothing('Thank you.') && missed.isNothing('[inaudible]') && missed.isNothing('um') && !missed.isNothing('Send the deck by Friday'), 'noise and phantom words aren’t lines');
ok(missed.isRepeat('we will send the deck friday', ['Okay, we will send the deck on Friday then']) && !missed.isRepeat('the budget is approved', ['we will send the deck']), 'a line already said close by is a repeat');
const tr = ['[00:05] Nimal: hello all', '[00:30] Me: next item', ''];
ok(missed.labelFor(tr, [{ t: 5, src: 'them' }, { t: 30, src: 'me' }], 'them', 20) === 'Nimal' && missed.labelFor(tr, [], 'me', 20) === 'Me', 'found lines take the nearest speaker from the same input');
const ins = missed.insertLines(tr, [{ t: 20.4, who: 'Nimal', text: 'the budget is approved' }, { t: 45, who: 'Me', text: 'thanks' }]);
ok(ins[1] === '[00:20] Nimal: the budget is approved' && ins[3] === '[00:45] Me: thanks' && ins.length === 5, 'found lines go in at their time');
sound.drop(mid);
console.log(fails ? fails + ' failed' : 'all passed');
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(fails ? 1 : 0);
