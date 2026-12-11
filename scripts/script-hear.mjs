/* Test stand-in for the speech model. With COCOON_NOTES_TEST=1 and
 * COCOON_NOTES_SCRIPT=<file.json> ([{ start, end, text }], seconds into the
 * fake microphone's audio), each clip is "heard" as the script lines it
 * covers. Used to test speaker matching end to end without a speech model
 * or a cloud allowance. Not packaged with the app. */
import fs from 'node:fs';

let script = null;
export function hear(file, wav, at) {
  script = script || JSON.parse(fs.readFileSync(file, 'utf8'));
  const bytes = wav && (wav.byteLength ?? wav.length) || 44;
  const a = at || 0, b = a + (bytes - 44) / 32000;       // 16-bit mono at 16 kHz
  const text = script
    .filter((l) => { const o = Math.min(b, l.end) - Math.max(a, l.start); return o > 0.5 * (l.end - l.start); })
    .map((l) => l.text).join(' ');
  return { ok: true, text, engine: 'script', model: 'script' };
}
