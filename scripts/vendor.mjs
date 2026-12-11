/* Copies the few third-party browser files the app ships into src/vendor:
 *  - transformers.js (Apache-2.0) and the ONNX Runtime wasm it loads
 *    (MIT), for running Whisper on this computer
 *  - Space Grotesk (SIL Open Font Licence 1.1), the Cocoon typeface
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
