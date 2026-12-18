/* The message the panel copies for the meeting chat, telling people notes are
 * being taken. It has to be true for the engines in use, so there are two:
 * when the app both hears and writes on this computer, the audio never leaves
 * it; otherwise an AI service (Cocoon Cloud or the user's own key) gets what's
 * said. A message the user wrote themself is used as they wrote it. */

/* Recording (Settings › Meetings, two switches: Keep the sound after the
 * meeting, and Save a recording):
 *   off    the sound is held only while it's turned into words;
 *   brief  kept, locked, after the meeting so a line can be heard again, then
 *          deleted (the default);
 *   keep   also saved as a WAV in the meeting's folder when it ends.
 * How long the locked sound stays (`soundUntil`): 'minutes', 5 minutes after
 * the meeting (the default), or 'checked', until you press Done checking on
 * the meeting's page, 24 hours at most.
 * Every default message says which one is on. */
export const recordingMode = (s) => {
  const r = s && s.recording;
  return r === 'off' || r === 'keep' ? r : 'brief';
};
export const untilChecked = (s) => recordingMode(s) !== 'off' && !!s && s.soundUntil === 'checked';
/* Which wording: 'review' is brief, kept until checked. */
const wording = (s) => (recordingMode(s) === 'brief' && untilChecked(s) ? 'review' : recordingMode(s));

export const CONSENT_LOCAL = 'Quick heads-up: I’m taking notes with Cocoon Notes. No bot joins the call. It runs on my own computer, so the audio doesn’t leave it, and I don’t keep a recording. Is that OK with everyone?';

export const CONSENT_SERVICE = 'Quick heads-up: I’m taking notes with Cocoon Notes. No bot joins the call. An AI service turns what’s said into notes for me, and I don’t keep a recording. Is that OK with everyone?';

const CHAT = {
  local: {
    off: CONSENT_LOCAL,
    brief: 'Quick heads-up: I’m taking notes with Cocoon Notes. No bot joins the call. It runs on my own computer, so the audio doesn’t leave it, and it’s deleted a few minutes after the call. Is that OK with everyone?',
    review: 'Quick heads-up: I’m taking notes with Cocoon Notes. No bot joins the call. It runs on my own computer, so the audio doesn’t leave it, and it’s deleted once I’ve checked the notes, within a day. Is that OK with everyone?',
    keep: 'Quick heads-up: I’m taking notes with Cocoon Notes and recording the call. No bot joins it. It runs on my own computer, so the audio doesn’t leave it. Is that OK with everyone?',
  },
  service: {
    off: CONSENT_SERVICE,
    brief: 'Quick heads-up: I’m taking notes with Cocoon Notes. No bot joins the call. An AI service turns what’s said into notes for me, and the audio is deleted a few minutes after the call. Is that OK with everyone?',
    review: 'Quick heads-up: I’m taking notes with Cocoon Notes. No bot joins the call. An AI service turns what’s said into notes for me, and the audio is deleted once I’ve checked them, within a day. Is that OK with everyone?',
    keep: 'Quick heads-up: I’m taking notes with Cocoon Notes and recording the call. No bot joins it. An AI service turns what’s said into notes for me. Is that OK with everyone?',
  },
};

/* The default up to 1.1.8. It said nothing was shared, which isn't true with
 * Cocoon Cloud or a key, so a saved copy of it counts as not set. */
export const CONSENT_OLD = 'Quick heads-up: I take notes with Cocoon Notes on my own computer. No bot joins the call and nothing is shared unless I send it. Is that OK with everyone?';

export const allLocal = (s) => !!s && s.hear === 'local' && s.write === 'local';

export const consentDefault = (s) => CHAT[allLocal(s) ? 'local' : 'service'][wording(s)];
const CHAT_ALL = new Set([CONSENT_OLD, ...Object.values(CHAT.local), ...Object.values(CHAT.service)]);

/* What to copy: the user's own message, or the default for their engines. */
export function consentText(s) {
  const own = String((s && s.consentText) || '').trim();
  return !own || CHAT_ALL.has(own) ? consentDefault(s) : own;
}

/* What to save from the Settings box: nothing when it is a default, so it
 * keeps following the engines. */
export function consentToSave(s, typed) {
  const v = String(typed || '').trim();
  return !v || CHAT_ALL.has(v) ? '' : v;
}

/* ── Consent at the start (Settings › Meetings › Consent at the start) ──
 * remind: the panel opens with a card asking you to tell everyone;
 * speak: the app also says it out loud through the speakers;
 * off: nothing. Either way the panel then reads the replies for a minute
 * and keeps a record of it with the meeting. */

export const consentMode = (s) => {
  const m = s && s.consent && s.consent.mode;
  return m === 'off' || m === 'speak' ? m : 'remind';
};

/* Worded with no "no" or "not" in them: heard back through the speakers,
 * they must never read as someone objecting. */
export const SPOKEN_LOCAL = 'Cocoon Notes is taking notes of this meeting, on this computer only. The audio isn’t kept. If anyone minds, please say so now.';

export const SPOKEN_SERVICE = 'Cocoon Notes is taking notes of this meeting. An AI service turns what’s said into notes, and the audio isn’t kept. If anyone minds, please say so now.';

const SPOKEN = {
  local: {
    off: SPOKEN_LOCAL,
    brief: 'Cocoon Notes is taking notes of this meeting, on this computer only. The audio is deleted a few minutes after the meeting. If anyone minds, please say so now.',
    review: 'Cocoon Notes is taking notes of this meeting, on this computer only. The audio is deleted once the notes are checked, within a day. If anyone minds, please say so now.',
    keep: 'Cocoon Notes is taking notes of this meeting, on this computer only, and recording the audio. If anyone minds, please say so now.',
  },
  service: {
    off: SPOKEN_SERVICE,
    brief: 'Cocoon Notes is taking notes of this meeting. An AI service turns what’s said into notes, and the audio is deleted a few minutes after the meeting. If anyone minds, please say so now.',
    review: 'Cocoon Notes is taking notes of this meeting. An AI service turns what’s said into notes, and the audio is deleted once the notes are checked, within a day. If anyone minds, please say so now.',
    keep: 'Cocoon Notes is taking notes of this meeting and recording the audio. An AI service turns what’s said into notes. If anyone minds, please say so now.',
  },
};
const SPOKEN_ALL = new Set([...Object.values(SPOKEN.local), ...Object.values(SPOKEN.service)]);
export const spokenDefault = (s) => SPOKEN[allLocal(s) ? 'local' : 'service'][wording(s)];
/* Every default, for tests: none may read as someone saying no. */
export const ALL_DEFAULTS = { chat: [...CHAT_ALL], spoken: [...SPOKEN_ALL] };

/* The words to say: the user's own, or the default for their engines. */
export function spokenText(s) {
  const own = String((s && s.consent && s.consent.spoken) || '').trim();
  return own && !SPOKEN_ALL.has(own) ? own : spokenDefault(s);
}
export function spokenToSave(typed) {
  const v = String(typed || '').trim();
  return !v || SPOKEN_ALL.has(v) ? '' : v;
}

/* The voice to say it with: the system's own English voice, if it has one.
 * Renderer only (speechSynthesis). */
export function pickVoice() {
  return new Promise((done) => {
    const pick = () => {
      const all = speechSynthesis.getVoices();
      const en = all.filter((v) => /^en/i.test(v.lang));
      return en.find((v) => v.default) || en.find((v) => v.localService) || en[0] || all.find((v) => v.default) || null;
    };
    if (speechSynthesis.getVoices().length) return done(pick());
    const t = setTimeout(() => done(pick()), 1500);
    speechSynthesis.addEventListener('voiceschanged', () => { clearTimeout(t); done(pick()); }, { once: true });
  });
}

/* How long the replies are read for, in seconds of meeting time. */
export const REPLY_WINDOW = 60;

/* You telling people yourself: "I'm taking notes", "this is being recorded". */
export function soundsLikeAnnouncement(text) {
  const t = String(text || '').toLowerCase();
  return /\b(tak(e|ing)|tak(es|en)) (ai )?notes\b|\bnote ?taker\b|\bcocoon notes\b|\b(being )?record(ed|ing)\b|\btranscrib(e|ed|ing)\b|\bai notes\b/.test(t);
}

/* Replies to "is that OK?". Read loosely: a "no" only makes the panel ask
 * you, it never stops anything by itself. Phrases with a "no" in them that
 * mean yes are taken out first. Sinhala and Tamil are matched as text,
 * since \b only knows Latin letters. */
const BENIGN = [
  /\bno,?\s+(problem|problems|worries|issue|issues|objection|objections)\b/g,
  /\bnot a problem\b/g,
  /\bno,?\s+(no,?\s+)?(that'?s|it'?s|thats|its)\s+(fine|ok|okay|alright|all right|good)\b/g,
  /\bno,?\s+(please\s+)?go ahead\b/g,
  /\bno,?\s+(i\s+)?(don'?t|do not)\s+mind\b/g,
  /\b(i\s+)?(don'?t|do not)\s+mind\b/g,
  /\bkamak\s+na(ha|he|e)?\b/g, /\bprashnayak\s+na(ha|he|e)?\b/g, /\bparava(i)?l(l)?(a|ai|ae)\b/g,
];
const BENIGN_TEXT = ['කමක් නෑ', 'කමක් නැහැ', 'කමක් නැ', 'ප්‍රශ්නයක් නෑ', 'ප්‍රශ්නයක් නැහැ', 'පරවායිල්ල', 'பரவாயில்லை', 'பிரச்சனை இல்லை', 'பிரச்னை இல்லை'];
/* A bare "no" counts only in a short reply: "No, we didn't finish the
 * report" is the meeting going on, not an answer. */
const BARE_NO_LATIN = /\b(no|nope|nah|illa|illai)\b/;
const BARE_NO_TEXT = ['නැහැ', 'නෑ', 'இல்லை'];
const NO_LATIN = /\b(i'?d|i would) rather (not|you didn'?t|you did not)\b|\brather not\b|\bplease (don'?t|do not)\b|\b(don'?t|do not) (record|want|like|agree|consent)\b|\bnot (ok|okay|comfortable|happy|fine|alright|all right)\b|\bi (object|disagree)\b|\b(turn|switch|shut) (it|that|this) off\b|\bstop (recording|it|that|this|the notes|taking notes)\b|\boff the record\b|\bwithout (recording|notes)\b|\b(epa|epaa|kamathi na(ha|he)?|vendam|vendaam)\b/;
const NO_TEXT = ['එපා', 'කැමති නැ', 'වේණ්ඩාම්', 'வேண்டாம்', 'முடியாது', 'விருப்பமில்லை'];
const YES_LATIN = /\b(yes|yeah|yep|yup|sure|fine|ok|okay|alright|all right|go ahead|of course|no problem|no worries|all good|sounds good|absolutely|definitely|that'?s fine|no objections?|ow|hari|sari|aama|aam|kamak\s+na(ha|he|e)?|prashnayak\s+na(ha|he|e)?|parava(i)?l(l)?(a|ai|ae))\b|\b(i\s+)?(don'?t|do not)\s+mind\b/;
const YES_TEXT = ['ඔව්', 'හරි', 'සරි', 'කමක් නෑ', 'කමක් නැහැ', 'சரி', 'ஆமா', 'ஆம்', 'பரவாயில்லை', 'ஓகே', 'ඕකේ'];

export function readReply(text) {
  const raw = String(text || '').toLowerCase().replace(/[’‘]/g, "'");
  let t = raw;
  for (const re of BENIGN) t = t.replace(re, ' ');
  for (const b of BENIGN_TEXT) t = t.split(b).join(' ');
  const short = raw.split(/\s+/).filter(Boolean).length <= 8;
  if (NO_LATIN.test(t) || NO_TEXT.some((w) => t.includes(w))) return 'no';
  if (short && (BARE_NO_LATIN.test(t) || BARE_NO_TEXT.some((w) => t.includes(w)))) return 'no';
  if (YES_LATIN.test(raw) || YES_TEXT.some((w) => raw.includes(w))) return 'yes';
  return '';
}

/* A line that holds the app's own announcement, heard back through the
 * speakers, maybe with a person's words around it: take out every run of
 * three or more words that runs the same way in the announcement, so "if
 * you'd rather not" in it never reads as someone saying no. */
export const tokens = (x) => String(x || '').toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}\s']/gu, ' ').split(/\s+/).filter(Boolean);
export function stripAnnouncement(text, announcement) {
  const said = tokens(announcement);
  if (said.length < 3) return String(text || '');
  const tri = new Set();
  for (let i = 0; i + 2 < said.length; i++) tri.add(said[i] + ' ' + said[i + 1] + ' ' + said[i + 2]);
  const w = tokens(text), cut = new Array(w.length).fill(false);
  for (let i = 0; i + 2 < w.length; i++) if (tri.has(w[i] + ' ' + w[i + 1] + ' ' + w[i + 2])) cut[i] = cut[i + 1] = cut[i + 2] = true;
  if (!cut.some(Boolean)) return String(text || '');
  return w.filter((_, i) => !cut[i]).join(' ');
}

/* The replies in [from, to] seconds: lines are { who, text, t }, already
 * limited to other people (the panel leaves out your own voice in a call). */
export function readReplies(lines, { from, to }) {
  const replies = (lines || [])
    .filter((l) => l && l.text && l.t >= from - 1 && l.t <= to)
    .map((l) => ({ who: l.who, text: String(l.text).slice(0, 300), t: l.t, said: readReply(l.text) }));
  return { replies, objection: replies.find((r) => r.said === 'no') || null, agreed: replies.filter((r) => r.said === 'yes').length };
}
