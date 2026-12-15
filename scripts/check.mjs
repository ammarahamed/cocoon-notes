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
for (const name of ['hearPrompt', 'cleanHeard', 'notesSystem', 'notesUserText', 'cleanNotes', 'polishSystem', 'editSystem', 'editUserText', 'cleanPolished', 'askSystem', 'askUserText', 'insightsSystem', 'insightsUserText', 'parseInsights', 'isLankan', 'otherLang']) {
  if (typeof P[name] !== 'function') { bad++; console.error('✗ _notetaker_prompts.js is missing ' + name); }
}
if (!Array.isArray(T.NOTE_TEMPLATES) || T.NOTE_TEMPLATES.length !== 10) { bad++; console.error('✗ expected 10 built-in templates'); }
const sys = P.notesSystem({ id: 'general', custom: false, focus: 'a meeting', skeleton: T.NOTE_TEMPLATES[0].skeleton }, { notesLang: 'si', mixed: true, speakers: true, myNotes: 'x' });
if (!/Me:/.test(sys) || !/MY NOTES/.test(sys)) { bad++; console.error('✗ notesSystem lost the speaker or my-notes rules'); }
/* The menus and the prompts must offer the same languages. */
{
  const src = fs.readFileSync('src/renderer/langs.js', 'utf8');
  const ui = new Set([...src.matchAll(/\b([a-z]{2,3}): '/g)].map((m) => m[1]));
  const want = new Set(P.LANG_MODES);
  for (const c of want) if (!ui.has(c)) { bad++; console.error('✗ langs.js has no menu entry for ' + c); }
  for (const c of ui) if (!want.has(c)) { bad++; console.error('✗ langs.js offers ' + c + ', which the prompts do not know'); }
  for (const c of P.LANG_MODES) {
    const t = P.hearPrompt(c, 'native', '', '', 'meeting');
    if (c !== 'en' && c !== 'mix' && !P.isLankan(c) && !/meeting/.test(t)) { bad++; console.error('✗ hearPrompt has nothing for ' + c); }
  }
}
/* "Newest Gemini": the top kind of the highest version, never a preview,
   alias, Lite, speech or live model. (Same file on the website.) */
{
  const G = await import('../src/shared/_gemini_newest.js');
  const today = ['gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-4-live', 'gemini-flash-latest', 'gemini-3.1-pro-preview', 'gemini-transcribe-1'].map((n) => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] }));
  const cases = [[today, 'gemini-4-carbon'], [[...today, 'gemini-5-flash'], 'gemini-5-flash'], [[...today, 'gemini-5-flash-lite', 'gemini-5-live'], 'gemini-4-carbon'], [[], '']];
  for (const [list, want] of cases) { const got = G.pickNewest(list); if (got !== want) { bad++; console.error('✗ pickNewest gave ' + got + ', wanted ' + want); } }
  if (G.writingModels(today).some((m) => /live|latest|preview|transcribe/.test(m.id))) { bad++; console.error('✗ writingModels lists a model that does not write'); }
}
console.log(bad ? bad + ' problem(s)' : '✓ ' + files.length + ' files, prompts and templates OK');
process.exit(bad ? 1 : 0);
