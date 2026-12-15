/* The newest GPT and Claude for writing, picked from OpenAI's and Anthropic's
 * own lists of the models a key can use, so "Newest GPT" and "Newest Claude"
 * move up on the day a new model appears, with no app update. (Gemini has
 * its own file, _gemini_newest.js, shared with the website.)
 *
 * GPT: the highest version wins (GPT-7 beats GPT-6.3), and inside one
 * version the most capable kind (Astra, then Sol, Terra, Luna; a kind we
 * don't know yet sits between Sol and Terra). Only plain names like
 * gpt-6.3-astra count: dated copies and models for security research,
 * speech, pictures or live calls are never picked.
 *
 * Claude: the newest Opus, Anthropic's everyday best. Fable is offered in
 * the list but not picked by itself: it costs twice as much, takes longer
 * on each request, and some organisations' data settings refuse it. */

/* The picks on 15 Dec 2026: used when a list can't be read. */
export const GPT_NEWEST_NOW = 'gpt-6.3-astra';
export const CLAUDE_NEWEST_NOW = 'claude-opus-5-5';

const GPT_RANK = ['astra', 'sol', 'terra', 'luna'];
const GPT_PLAIN = /^gpt-(\d+(?:\.\d+)?)-([a-z]+)$/;
const GPT_NOT_WRITING = /^(cyber|rosalind|research|live|realtime|transcribe|whisper|tts|audio|image|images|search|embedding|translate|codex|computer|oss|moderation)$/;

const CLAUDE_RANK = ['fable', 'opus', 'sonnet', 'haiku'];
/* claude-opus-5-5, claude-opus-5, claude-fable-5-2; never dated copies. */
const CLAUDE_PLAIN = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?$/;

const idOf = (m) => (typeof m === 'string' ? m : String((m && m.id) || ''));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const clean = (s) => String(s).replace(/[\u0000-\u001f]+/g, ' ').slice(0, 80);

function gptParse(id) {
  const p = GPT_PLAIN.exec(id);
  if (!p || GPT_NOT_WRITING.test(p[2])) return null;
  const r = GPT_RANK.indexOf(p[2]);
  return { id, version: parseFloat(p[1]), rank: r < 0 ? 1.5 : r, kind: p[2], v: p[1] };
}
function claudeParse(id) {
  const p = CLAUDE_PLAIN.exec(id);
  if (!p) return null;
  const r = CLAUDE_RANK.indexOf(p[1]);
  if (r < 0) return null; /* Mythos and other invitation-only lines */
  return { id, family: p[1], rank: r, version: Number(p[2]) + (p[3] ? Number(p[3]) / 10 : 0), v: p[2] + (p[3] ? '.' + p[3] : '') };
}

export const gptName = (id) => { const p = gptParse(id); return p ? 'GPT-' + p.v + ' ' + cap(p.kind) : id; };
export const claudeName = (id) => { const p = claudeParse(id); return p ? 'Claude ' + cap(p.family) + ' ' + p.v : id; };

/** OpenAI's model list (or plain ids) → the newest writing GPT, or ''. */
export function pickNewestGpt(models) {
  let best = null;
  for (const m of models || []) {
    const p = gptParse(idOf(m));
    if (p && (!best || p.version > best.version || (p.version === best.version && p.rank < best.rank))) best = p;
  }
  return best ? best.id : '';
}

/** Anthropic's model list (or plain ids) → the newest Opus, or ''. */
export function pickNewestClaude(models) {
  let best = null;
  for (const m of models || []) {
    const p = claudeParse(idOf(m));
    if (p && p.family === 'opus' && (!best || p.version > best.version)) best = p;
  }
  return best ? best.id : '';
}

/** OpenAI's model list → the GPT writing models worth offering, newest first. */
export function gptModels(models) {
  const seen = new Set();
  return (models || []).map((m) => gptParse(idOf(m))).filter((p) => p && !seen.has(p.id) && seen.add(p.id))
    .sort((a, b) => b.version - a.version || a.rank - b.rank)
    .map((p) => ({ id: p.id, name: gptName(p.id) }));
}

/** Anthropic's model list → the Claude models worth offering, best and newest first. */
export function claudeModels(models) {
  const seen = new Set();
  return (models || []).map((m) => ({ p: claudeParse(idOf(m)), name: m && m.display_name })).filter(({ p }) => p && !seen.has(p.id) && seen.add(p.id))
    .sort((a, b) => b.p.version - a.p.version || a.p.rank - b.p.rank)
    .map(({ p, name }) => ({ id: p.id, name: clean(name || claudeName(p.id)) }));
}
