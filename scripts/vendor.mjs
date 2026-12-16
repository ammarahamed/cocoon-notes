/* Copies the few third-party browser files the app ships into src/vendor:
 *  - transformers.js (Apache-2.0) and the ONNX Runtime wasm it loads
 *    (MIT), for running Whisper on this computer
 *  - Space Grotesk (SIL Open Font Licence 1.1), the Cocoon typeface
 * and writes src/vendor/THIRD-PARTY-NOTICES.txt: the licence of every
 * third-party part the app ships, in full, as those licences require.
 * Runs after npm install. src/vendor is not committed. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'src', 'vendor');
fs.mkdirSync(out, { recursive: true });
const nm = (p) => path.join(root, 'node_modules', p);
const files = [
  [nm('@huggingface/transformers/dist/transformers.min.js'), 'transformers.min.js'],
  [nm('onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs'), 'ort-wasm-simd-threaded.asyncify.mjs'],
  [nm('onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm'), 'ort-wasm-simd-threaded.asyncify.wasm'],
  [nm('@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2'), 'space-grotesk-latin.woff2'],
  [nm('@fontsource-variable/space-grotesk/files/space-grotesk-latin-ext-wght-normal.woff2'), 'space-grotesk-latin-ext.woff2'],
  [nm('@fontsource-variable/space-grotesk/LICENSE'), 'OFL-space-grotesk.txt'],
];
let missing = 0;
for (const [from, to] of files) {
  if (!fs.existsSync(from)) { console.warn('vendor: missing ' + from); missing++; continue; }
  fs.copyFileSync(from, path.join(out, to));
}
console.log('vendor: copied ' + (files.length - missing) + ' files to src/vendor');

/* Licences. transformers.min.js is one bundle that also contains ONNX Runtime
 * Web and the small libraries below; the ONNX Runtime wasm is compiled from
 * Microsoft's C++ code, whose own third-party notices are in
 * licenses/onnxruntime (its npm package publishes no licence file).
 * Electron's and Chromium's licences are added to the app by electron-builder. */
const parts = [
  ['@huggingface/transformers', 'speech recognition on this computer'],
  ['@huggingface/tokenizers', 'bundled in transformers.min.js'],
  ['@huggingface/jinja', 'bundled in transformers.min.js'],
  ['onnxruntime-web', 'runs the speech models (transformers.min.js and the ort-wasm files)', 'licenses/onnxruntime/LICENSE'],
  ['onnxruntime-common', 'bundled in transformers.min.js', 'licenses/onnxruntime/LICENSE'],
  ['flatbuffers', 'used by ONNX Runtime Web'],
  ['long', 'used by ONNX Runtime Web'],
  ['protobufjs', 'used by ONNX Runtime Web'],
  ['platform', 'used by ONNX Runtime Web'],
  ['guid-typescript', 'used by ONNX Runtime Web'],
  ['@fontsource-variable/space-grotesk', 'the Space Grotesk typeface'],
  ['uiohook-napi', 'the dictation keys'],
  ['@anthropic-ai/sdk', 'writing notes with Claude, on your own key'],
];
const ISC = (who) => 'ISC License\n\nCopyright (c) ' + who + '\n\nPermission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.\n\nTHE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.\n';
const rule = '\n' + '='.repeat(78) + '\n';
let notices = 'Cocoon Notes: third-party software\n\n'
  + 'Cocoon Notes is under the Apache License 2.0 (see LICENSE and NOTICE).\n'
  + 'It includes the third-party software below. Each part keeps its own\n'
  + 'licence, given here in full.\n';
let gaps = 0;
for (const [name, use, fallback] of parts) {
  const dir = nm(name);
  if (!fs.existsSync(path.join(dir, 'package.json'))) { console.warn('vendor: no ' + name + ' for the notices'); gaps++; continue; }
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const own = fs.readdirSync(dir).filter((f) => /^licen[cs]e/i.test(f)).sort();
  let text = own.map((f) => fs.readFileSync(path.join(dir, f), 'utf8').trim()).join('\n\n');
  if (!text && fallback) text = fs.readFileSync(path.join(root, fallback), 'utf8').trim();
  if (!text && pkg.license === 'ISC') text = ISC(typeof pkg.author === 'string' ? pkg.author : (pkg.author && pkg.author.name) || name + ' authors').trim();
  if (!text) { console.warn('vendor: no licence text for ' + name); gaps++; text = 'Licence: ' + (pkg.license || 'unknown'); }
  const repo = typeof pkg.repository === 'string' ? pkg.repository : (pkg.repository && pkg.repository.url) || pkg.homepage || '';
  notices += rule + name + ' ' + pkg.version + ' (' + (pkg.license || 'see below') + ')\n' + use + (repo ? '\n' + repo.replace(/^git\+/, '') : '') + '\n\n' + text + '\n';
}
notices += rule + 'ONNX Runtime: Microsoft\'s third-party notices for the code compiled into\nort-wasm-simd-threaded.asyncify.wasm\n\n'
  + fs.readFileSync(path.join(root, 'licenses', 'onnxruntime', 'ThirdPartyNotices.txt'), 'utf8').trim() + '\n';
fs.writeFileSync(path.join(out, 'THIRD-PARTY-NOTICES.txt'), notices);
console.log('vendor: wrote THIRD-PARTY-NOTICES.txt (' + parts.length + ' parts' + (gaps ? ', ' + gaps + ' missing' : '') + ')');
