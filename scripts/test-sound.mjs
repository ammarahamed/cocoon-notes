/* The meeting's kept sound (src/main/sound.js) on its own: it comes back
 * exactly from any moment, a stretch is never written twice, the file on
 * disk is locked, and it's deleted after the keep time.
 * Run: npm run test:sound */
import { register } from 'node:module';
/* sound.js asks Electron where the app's data lives: a stand-in answers. */
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { return s === 'electron' ? { url: 'data:text/javascript,export const app = { getPath: () => process.env.STUB_USERDATA };', shortCircuit: true } : n(s, c); }"));
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'snd-'));
process.env.COCOON_NOTES_SOUND_MS = '300'; process.env.COCOON_NOTES_TEST = '1';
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
console.log(fails ? fails + ' failed' : 'all passed');
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(fails ? 1 : 0);
