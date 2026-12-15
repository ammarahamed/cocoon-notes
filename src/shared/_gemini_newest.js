/* The newest Gemini for writing, picked from Google's own list of models, so
 * Cocoon Notes and Cocoon Cloud move to a new Gemini on the day Google
 * releases it, with no update to the app or the website.
 * The same file lives in the app (src/shared/_gemini_newest.js) and on the
 * website (functions/api/_gemini_newest.js): change both together.
 *
 * The rule: the highest version wins (Gemini 5 beats Gemini 4), and inside
 * one version the most capable kind (Carbon, then Pro, Neon, Hydrogen,
 * Flash; a kind we don't know yet sits between Pro and Neon). Only plain
 * names like gemini-4-carbon count: previews, "-latest" aliases, dated
 * copies, Lite models and models for speech, pictures, live calls or robots
 * are never picked. */

/* Google's top model on 15 Dec 2026: used when the list can't be read. */
export const GEMINI_NEWEST_NOW = 'gemini-4-carbon';

const RANK = ['carbon', 'argon', 'ultra', 'pro', 'neon', 'hydrogen', 'flash'];
const PLAIN = /^gemini-(\d+(?:\.\d+)?)-([a-z]+)$/;
const NOT_WRITING = /^(live|image|images|tts|audio|embedding|robotics|transcribe|omni|computer|translate|vision|lite|nano)$/;
/* For the Models screen: plain names plus Lite, still no speech or pictures. */
const LISTABLE = /^gemini-\d+(?:\.\d+)?-[a-z]+(?:-lite)?$/;

const idOf = (m) => (typeof m === 'string' ? m : String((m && m.name) || '')).replace(/^models\//, '');
const writes = (m) => typeof m === 'string' || !Array.isArray(m && m.supportedGenerationMethods) || m.supportedGenerationMethods.includes('generateContent');

/** Google's model list (or plain ids) → the newest writing model, or ''. */
export function pickNewest(models) {
  let best = null;
  for (const m of models || []) {
    if (!writes(m)) continue;
    const id = idOf(m);
    const p = PLAIN.exec(id);
    if (!p || NOT_WRITING.test(p[2])) continue;
    const version = parseFloat(p[1]);
    const r = RANK.indexOf(p[2]);
    const rank = r < 0 ? RANK.indexOf('pro') + 0.5 : r;
    if (!best || version > best.version || (version === best.version && rank < best.rank)) best = { id, version, rank };
  }
  return best ? best.id : '';
}

/** Google's model list → the Gemini writing models worth offering, newest first. */
export function writingModels(models) {
  const out = [];
  for (const m of models || []) {
    if (!writes(m)) continue;
    const id = idOf(m);
    if (!LISTABLE.test(id)) continue;
    const kind = id.replace(/^gemini-\d+(?:\.\d+)?-/, '');
    if (NOT_WRITING.test(kind.replace(/-lite$/, ''))) continue;
    /* Retired: Google answers these with another model (Argon → Carbon,
       2.5 → 3.8 Flash), so offering them would only mislead. */
    if (id === 'gemini-4-argon' || parseFloat(id.slice(7)) < 3.5) continue;
    const name = String((m && m.displayName) || id).replace(/[\u0000-\u001f]+/g, ' ').slice(0, 80);
    out.push({ id, name, version: parseFloat(id.slice(7)) || 0 });
  }
  const seen = new Set();
  return out.filter((m) => !seen.has(m.id) && seen.add(m.id))
    .sort((a, b) => b.version - a.version || a.id.localeCompare(b.id))
    .map(({ id, name }) => ({ id, name }));
}
