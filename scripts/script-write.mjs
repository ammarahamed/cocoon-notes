/* Test stand-in for the writing model. With COCOON_NOTES_TEST=1 and
 * COCOON_NOTES_WRITE=<file.json> ({ notes, insights, speakers, ask }), each
 * call answers with the canned text for its kind, picked from the system
 * prompt. Used to test the notes → insights → people → save-elsewhere chain
 * without a model. Not packaged with the app. */
import fs from 'node:fs';

export function write(file, system) {
  const c = JSON.parse(fs.readFileSync(file, 'utf8'));
  const s = String(system || '');
  if (/Reply with JSON only.*"topics"/s.test(s)) return JSON.stringify(c.insights);
  if (/^You read a (quick sketch|photo)/.test(s)) return c.see || (s.includes('sketch') ? 'Workshop plan\n- **Important:** Budget Rs. 25,000 → Kandy workshop\n- Question: venue?' : 'Whiteboard\n- January workshops: 3 × 20 people');
  if (/who is speaking/i.test(s)) return JSON.stringify(c.speakers || []);
  if (/meeting notetaker/i.test(s)) return c.notes;
  if (/producer who feeds a commentator/.test(s)) return JSON.stringify(c.cue || { topic: 'Workshop venue', points: ['Ask about the cost per day'], facts: [], searches: ['Colombo venue prices 2026'], question: null, keywords: ['venue'] });
  if (s === 'research') return c.research || 'Mock web answer.\n• A fact (Example, 2026)';
  if (/Use only the numbered web results/.test(s)) return c.researchFromSources || 'From the results.\n• Day rates are Rs. 40,000 (Example Board, 2026) [1]';
  return c.ask || 'OK';
}
