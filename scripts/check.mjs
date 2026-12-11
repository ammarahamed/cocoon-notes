/* npm run check: syntax-check every source file, and make sure the shared
 * prompt and template files still export what the app uses. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const files = [];
const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) { if (f !== 'vendor') walk(p); } else if (/\.(c?js|mjs)$/.test(f)) files.push(p); } };
walk('src');
let bad = 0;
for (const f of files) {
  try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); } catch (e) { bad++; console.error('✗ ' + f + '\n' + String(e.stderr)); }
}
const P = await import('../src/shared/_notetaker_prompts.js');
const T = await import('../src/shared/_notetaker_templates.js');
for (const name of ['hearPrompt', 'cleanHeard', 'notesSystem', 'notesUserText', 'cleanNotes', 'polishSystem', 'editSystem', 'editUserText', 'cleanPolished', 'askSystem', 'askUserText']) {
  if (typeof P[name] !== 'function') { bad++; console.error('✗ _notetaker_prompts.js is missing ' + name); }
}
if (!Array.isArray(T.NOTE_TEMPLATES) || T.NOTE_TEMPLATES.length !== 10) { bad++; console.error('✗ expected 10 built-in templates'); }
const sys = P.notesSystem({ id: 'general', custom: false, focus: 'a meeting', skeleton: T.NOTE_TEMPLATES[0].skeleton }, { notesLang: 'si', mixed: true, speakers: true, myNotes: 'x' });
if (!/Me:/.test(sys) || !/MY NOTES/.test(sys)) { bad++; console.error('✗ notesSystem lost the speaker or my-notes rules'); }
console.log(bad ? bad + ' problem(s)' : '✓ ' + files.length + ' files, prompts and templates OK');
process.exit(bad ? 1 : 0);
