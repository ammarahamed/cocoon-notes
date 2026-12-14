/* Live insights: a producer at your side during a meeting.
 *
 * Every half minute or so of new talk the panel sends the latest lines.
 * One quick model pass says what is being discussed, what you could say
 * next, what was said that matters, what is worth looking up and whether
 * someone just asked you something. Then this computer looks the keywords
 * up in your own past meetings, people and map (Find, which never leaves
 * the computer), leaving the meeting in progress out.
 *
 * A question asked of you gets a drafted reply from this meeting and your
 * past ones. The web is searched only when you ask for it, on the engine
 * chosen for Live insights, and every answer lists its sources.
 */
import * as engines from './engines.js';
import * as find from './find.js';
import { getSettings } from './store.js';

const clip = (s, n) => String(s || '').slice(-n);

/* What your own meetings, people and map say about a few words. */
export async function fromMap(id, words, max = 3) {
  const out = [];
  const seen = new Set();
  for (const w of (words || []).filter(Boolean).slice(0, 4)) {
    let r;
    try { r = await find.search(w, { limit: 3, exclude: id }); } catch { continue; }
    for (const g of r.groups || []) {
      for (const it of g.items.slice(0, 2)) {
        /* The same line can turn up under two words, or as a summary
           point and a decision: one entry per place and per wording. */
        const text = (it.parts || []).map((p) => p[0]).join('').toLowerCase().replace(/\W+/g, ' ').trim();
        const where = it.kind === 'person' || it.kind === 'company' ? it.kind + ':' + it.title : (it.meeting ? it.meeting.id : '') + ':' + (it.t != null ? it.t : it.kind);
        const said = (it.meeting ? it.meeting.id : it.kind) + '|' + text;
        if (seen.has(where) || (text && seen.has(said))) continue;
        seen.add(where); if (text) seen.add(said);
        out.push({ ...it, word: w });
      }
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, max);
}

/* One live card. */
export async function cue(o) {
  const s = getSettings();
  const c = await engines.cue({
    title: String(o.title || '').slice(0, 200), agenda: String(o.agenda || '').slice(0, 2000), people: String(o.people || '').slice(0, 2000),
    topics: (o.topics || []).slice(-6).join('; ').slice(0, 600), given: (o.given || []).slice(-10).join('\n').slice(0, 2000),
    transcript: clip(o.transcript, 7000), lang: o.lang || s.lang, me: (s.assist && s.assist.name) || '',
  });
  if (!c) return { ok: true, cue: null };
  const map = c.topic || c.keywords.length ? await fromMap(o.id, c.keywords.length ? c.keywords : [c.topic]) : [];
  return { ok: true, cue: { ...c, map, web: engines.canSearch() } };
}

const REPLY_HOW = (who, q) => 'HOW TO ANSWER: in this meeting, ' + (who || 'someone') + ' just asked the person taking the notes: "' + q + '". '
  + 'Draft what they could say: 2 to 4 short points to speak from, in their own voice, grounded in this meeting (give the time, mm:ss) and in the numbered excerpts below from their past meetings, notes and contacts (cite them as [n]). '
  + 'If neither has what they need, say so in one line and say what to look up. Never invent facts or numbers.';
const ASK_HOW = 'HOW TO ANSWER: answer from this meeting (give the time, mm:ss) and from the numbered excerpts below, found in the person\'s past meetings, notes and contacts (cite them as [n]). '
  + 'Say briefly which you used. If neither answers it, say so in one line: the app offers a web search next. Never guess.';

/* A drafted reply to a question someone asked you, or an answer to your own
   question, from this meeting and your past ones. */
export async function reply({ id, question, who, transcript, mode, lang }) {
  const q = String(question || '').trim().slice(0, 450);
  if (!q) return { ok: false, message: 'Type a question.' };
  let ex = { lines: [], sources: [] };
  try { ex = await find.excerpts(q, { exclude: id, max: 10, budget: 7000 }); } catch { /* the meeting alone still answers */ }
  const how = mode === 'reply' ? REPLY_HOW(who, q) : ASK_HOW;
  const notes = how + '\n\nEXCERPTS FROM THEIR PAST MEETINGS, NOTES AND CONTACTS:\n' + (ex.lines.length ? ex.lines.join('\n') : '(nothing found for this)');
  try {
    const answer = await engines.ask({ question: mode === 'reply' ? 'What could I say to: ' + q : q, transcript: clip(transcript, 40_000), myNotes: notes, images: [], lang, people: '', engine: engines.insightsEngine() });
    /* Only the excerpts the answer cites travel back. */
    const cited = new Set([...String(answer).matchAll(/\[(\d{1,2})\]/g)].map((m) => Number(m[1])));
    return { ok: true, answer, sources: ex.sources.filter((x) => cited.has(x.n)), web: engines.canSearch() };
  } catch (e) {
    return { ok: false, error: e.code, message: e.message };
  }
}

/* A quick web search, with its sources. */
export async function research({ question, context, lang, also }) {
  const q = String(question || '').trim();
  if (!q) return { ok: false, message: 'Type what to look up.' };
  try {
    return { ok: true, ...await engines.research({ question: q, context: clip(context, 1500), lang, also: clip(also, 200) }) };
  } catch (e) {
    return { ok: false, error: e.code, message: e.message };
  }
}
