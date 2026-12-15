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
/* "Newest GPT" and "Newest Claude". */
{
  const N = await import('../src/shared/_newest_models.js');
  const gpt = ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-6-cyber', 'gpt-live-1.1', 'gpt-transcribe', 'gpt-image-2.6-flare', 'gpt-6.2-sol-2026-11-17'].map((id) => ({ id }));
  const cl = ['claude-fable-5-2', 'claude-mythos-5-2', 'claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-haiku-4-5-20251001'].map((id) => ({ id }));
  const want = [
    [N.pickNewestGpt(gpt), 'gpt-6.3-astra'], [N.pickNewestGpt([...gpt, { id: 'gpt-7-luna' }]), 'gpt-7-luna'],
    [N.pickNewestGpt([...gpt, { id: 'gpt-7-cyber' }]), 'gpt-6.3-astra'], [N.pickNewestGpt([]), ''],
    [N.pickNewestClaude(cl), 'claude-opus-5-5'], [N.pickNewestClaude([...cl, { id: 'claude-opus-6' }, { id: 'claude-fable-6' }]), 'claude-opus-6'],
    [N.gptName('gpt-6.3-astra'), 'GPT-6.3 Astra'], [N.claudeName('claude-opus-5-5'), 'Claude Opus 5.5'],
    [N.gptModels(gpt).map((m) => m.id).join(), 'gpt-6.3-astra,gpt-6.2-astra,gpt-6.2-sol,gpt-6.1-terra,gpt-6-luna'],
    [N.claudeModels(cl).some((m) => /mythos|2025/.test(m.id)), false],
  ];
  for (const [got, w] of want) if (got !== w) { bad++; console.error('✗ newest models: got ' + got + ', wanted ' + w); }
}
console.log(bad ? bad + ' problem(s)' : '✓ ' + files.length + ' files, prompts and templates OK');
process.exit(bad ? 1 : 0);
