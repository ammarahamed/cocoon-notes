/* The message the panel copies for the meeting chat, telling people notes are
 * being taken. It has to be true for the engines in use, so there are two:
 * when the app both hears and writes on this computer, the audio never leaves
 * it; otherwise an AI service (Cocoon Cloud or the user's own key) gets what's
 * said. A message the user wrote themself is used as they wrote it. */

export const CONSENT_LOCAL = 'Quick heads-up: I’m taking notes with Cocoon Notes. No bot joins the call. It runs on my own computer, so the audio doesn’t leave it, and I don’t keep a recording. Is that OK with everyone?';

export const CONSENT_SERVICE = 'Quick heads-up: I’m taking notes with Cocoon Notes. No bot joins the call. An AI service turns what’s said into notes for me, and I don’t keep a recording. Is that OK with everyone?';

/* The default up to 1.1.8. It said nothing was shared, which isn't true with
 * Cocoon Cloud or a key, so a saved copy of it counts as not set. */
export const CONSENT_OLD = 'Quick heads-up: I take notes with Cocoon Notes on my own computer. No bot joins the call and nothing is shared unless I send it. Is that OK with everyone?';

export const allLocal = (s) => !!s && s.hear === 'local' && s.write === 'local';

export const consentDefault = (s) => (allLocal(s) ? CONSENT_LOCAL : CONSENT_SERVICE);

/* What to copy: the user's own message, or the default for their engines. */
export function consentText(s) {
  const own = String((s && s.consentText) || '').trim();
  const isDefault = !own || own === CONSENT_OLD || own === CONSENT_LOCAL || own === CONSENT_SERVICE;
  return isDefault ? consentDefault(s) : own;
}

/* What to save from the Settings box: nothing when it is a default, so it
 * keeps following the engines. */
export function consentToSave(s, typed) {
  const v = String(typed || '').trim();
  return !v || v === CONSENT_OLD || v === CONSENT_LOCAL || v === CONSENT_SERVICE ? '' : v;
}
