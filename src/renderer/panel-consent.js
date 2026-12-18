/* Consent at the start of a meeting (Settings › Meetings › Consent at the
 * start). When notes start, a card asks you to tell everyone, or says it for
 * you through the speakers, then reads the replies for a minute. A reply that
 * sounds like "no" makes it ask you what to do; nothing stops by itself.
 * What happened is kept with the meeting as `consent` in meeting.json:
 *
 *   { mode, at, announced: { how: spoken|said|chat|told, t, text },
 *     replies: [{ who, text, t, said: yes|no|'' }],
 *     outcome: not-announced|listening|agreed|no-objection|objected|kept-going|stopped|skipped,
 *     decidedBy?: 'you' }
 *
 * Cocoon Notes isn't in the call, so it can't ask the others directly: it
 * speaks through this computer's speakers, which the microphone (and so the
 * call) picks up, unless you wear headphones. */
import { consentMode, recordingMode, untilChecked, spokenText, consentText, soundsLikeAnnouncement, readReplies, stripAnnouncement, tokens, pickVoice, REPLY_WINDOW } from '../shared/consent.js';

const GRACE = 12;                 // seconds after the window for late lines to arrive
const UNDECIDED = new Set(['not-announced', 'listening']);

export function createConsent(ctx) {
  /* ctx: { el, h, api, toast, settings(), meeting(), elapsed(), lines(), said(line), whoOf(line),
            roomMode(), quietFor(), drop(line), discard() } */
  let rec = null;
  let stage = 'off';              // off | ask | speaking | listening | objection | done
  let spoken = '', sayFrom = -1, sayTo = -1, sayTimer = null;
  let from = 0, to = 0, asked = null, hideTimer = null, lastCount = -1, askAt = 0, heardAt = 0;
  let tucked = false;             // you closed the card while it listens: it listens on, out of sight
  let utter = null;               // the announcement being said, until it ends or you stop it
  /* h(sel, [attrs], ...kids): the panel's helper, with attrs optional */
  const h = (sel, ...rest) => {
    const a = rest[0] && typeof rest[0] === 'object' && !(rest[0] instanceof Node) && !Array.isArray(rest[0]) ? rest.shift() : null;
    return ctx.h(sel, a, ...rest);
  };
  const mmss = (s) => String(Math.floor(Math.max(0, s) / 60)).padStart(2, '0') + ':' + String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0');

  const save = () => {
    const M = ctx.meeting();
    if (!M || !rec) return Promise.resolve();
    return ctx.api.meeting.update({ id: M.id, patch: { consent: rec } }).catch(() => {});
  };

  async function start() {
    const s = ctx.settings(), M = ctx.meeting();
    const mode = consentMode(s);
    stopSaying(); clearTimeout(hideTimer); clearTimeout(sayTimer);
    rec = null; stage = 'off'; spoken = ''; sayFrom = sayTo = -1; asked = null; lastCount = -1; heardAt = 0; tucked = false; utter = null;
    render();
    if (mode === 'off' || !M) return;
    /* A reload mid-meeting: pick up where it was. */
    const old = await ctx.api.meeting.get(M.id).then((m) => m && m.consent, () => null);
    if (old && !UNDECIDED.has(old.outcome)) { rec = old; return; }
    if (old && old.announced) {
      rec = old;
      announced(old.announced.how, old.announced.t, old.announced.text, true);
      return;
    }
    rec = { mode, recording: recordingMode(s), until: untilChecked(s) ? 'checked' : 'minutes', at: new Date().toISOString(), announced: null, replies: [], outcome: 'not-announced' };
    save();
    stage = 'ask'; askAt = ctx.elapsed();
    render();
  }

  /* "Say it for me" waits for a moment it makes sense: on a call, until
     someone else has been heard (no point telling an empty call), then for
     a pause, so it doesn't talk over anyone. In a room, just for a pause. */
  function readyToSay() {
    const now = ctx.elapsed();
    if (now - askAt < 2) return false;
    if (ctx.roomMode() !== 'room') {
      if (!heardAt) {
        if (ctx.lines().some((l) => l.who === 'them' && !l.gone)) heardAt = now;
        else return false;
      }
      if (now - heardAt > 45) return true;        // nobody pauses: say it anyway
    }
    return ctx.quietFor() >= 1.5;
  }

  /* ── saying it out loud ── */
  async function say() {
    if (!('speechSynthesis' in window)) { ctx.toast('This computer has no voice to say it with. Tell everyone yourself.', true); return; }
    spoken = spokenText(ctx.settings());
    spokenWords = new Set(tokens(spoken));
    const u = new SpeechSynthesisUtterance(spoken);
    const v = await pickVoice();
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-US';
    u.rate = 1;
    stage = 'speaking';
    sayFrom = ctx.elapsed(); sayTo = -1;
    render();
    utter = u;
    const end = (ok) => {
      if (utter !== u) return;      // already ended, or you stopped it
      utter = null; clearTimeout(sayTimer);
      sayTo = ctx.elapsed();
      if (ok) announced('spoken', sayFrom, spoken);
      else { stage = 'ask'; render(); ctx.toast('It couldn’t be said out loud. Tell everyone yourself.', true); }
    };
    u.onend = () => end(true);
    u.onerror = () => end(false);
    /* Some systems never say they finished: give up waiting after 40 s. */
    sayTimer = setTimeout(() => end(true), 40_000);
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }

  /* You stopped it (or the meeting ended): no error, and it doesn't count
     as said. */
  function stopSaying() {
    if (!utter) return;
    utter = null; clearTimeout(sayTimer);
    if (sayFrom >= 0 && sayTo < 0) sayTo = ctx.elapsed();
    try { speechSynthesis.cancel(); } catch { /* nothing to stop */ }
  }

  /* ── it has been said; now read the replies ── */
  function announced(how, t, text, resumed) {
    if (stage === 'listening' || stage === 'objection' || stage === 'done') return;
    if (!resumed) rec.announced = { how, t: Math.round(t), text: String(text || '').slice(0, 400) };
    rec.outcome = 'listening';
    from = rec.announced.t; to = from + REPLY_WINDOW;
    stage = 'listening';
    save();
    render();
  }

  function copied() {
    if (!rec || stage === 'off' || stage === 'done') return;
    if (stage === 'ask') announced('chat', ctx.elapsed(), consentText(ctx.settings()));
  }

  /* The app's own voice comes back through the microphone and the
     computer's sound. A line heard while it was speaking that holds nothing
     but its words, or pieces of them, is the announcement, not a person, and
     leaves the transcript. A line with someone's own words in it stays:
     losing a person's reply is worse than a stray echo. Replies are read
     with the announcement's words taken out (stripAnnouncement). */
  let spokenWords = new Set();
  function isEcho(l) {
    if (sayFrom < 0 || l.t < sayFrom - 2) return false;
    const end = sayTo < 0 ? ctx.elapsed() : sayTo;
    const rest = tokens(stripAnnouncement(l.text, spoken));
    if (rest.length && !rest.every((x) => spokenWords.has(x))) return false;
    /* a short piece only while it was actually speaking, so a quick
       "no" right after it isn't taken for a piece of it */
    return l.t <= end + (tokens(l.text).length < 3 ? 0.5 : 2);
  }

  function replies() {
    const room = ctx.roomMode() === 'room';
    return ctx.lines()
      .filter((l) => ctx.said(l))
      .filter((l) => room || l.who !== 'me')
      .filter((l) => !(rec.announced && rec.announced.how === 'said' && Math.abs(l.t - rec.announced.t) < 1 && soundsLikeAnnouncement(l.text)))
      .map((l) => ({ who: ctx.whoOf(l), text: spoken ? stripAnnouncement(l.text, spoken) : l.text, t: l.t }))
      .filter((r) => r.text.trim());
  }

  function tick() {
    if (!rec || stage === 'off') return;
    const now = ctx.elapsed();
    /* drop the app's own voice from the transcript */
    if (sayFrom >= 0 && (sayTo < 0 || now < sayTo + 40)) for (const l of ctx.lines()) if (!l.gone && !l.pending && isEcho(l)) ctx.drop(l);
    if (stage === 'ask' && rec.mode === 'speak' && readyToSay()) { say(); return; }
    /* Reminder ignored for 3 minutes: put the card away. */
    if (stage === 'ask' && rec.mode === 'remind' && now - askAt > 180) { stage = 'off'; render(); return; }
    /* you said it yourself */
    if (stage === 'ask') {
      const room = ctx.roomMode() === 'room';
      const mine = ctx.lines().find((l) => ctx.said(l) && (room || l.who === 'me') && soundsLikeAnnouncement(l.text));
      if (mine) announced('said', mine.t, mine.text);
      return;
    }
    if (stage !== 'listening') return;
    const r = readReplies(replies(), { from, to });
    if (r.replies.length !== lastCount) {
      lastCount = r.replies.length;
      rec.replies = r.replies;
      save();
      render();
    }
    if (r.objection && !asked) {
      asked = r.objection;
      rec.outcome = 'objected';
      stage = 'objection'; tucked = false;
      save();
      render();
      return;
    }
    if (now > to + GRACE) finish(r.agreed ? 'agreed' : 'no-objection');
    else if (now > to) render();
    else updateClock();
  }

  function finish(outcome, byYou) {
    if (!rec) return;
    rec.outcome = outcome;
    if (byYou) rec.decidedBy = 'you';
    stage = tucked ? 'off' : 'done';
    save();
    render();
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (stage === 'done') { stage = 'off'; render(); } }, 8000);
  }

  /* The meeting is stopping: keep what was found so far. */
  async function onStop() {
    if (!rec) return;
    stopSaying();
    if (stage === 'listening') {
      const r = readReplies(replies(), { from, to });
      rec.replies = r.replies;
      rec.outcome = r.objection ? 'objected' : r.agreed ? 'agreed' : 'no-objection';
    }
    stage = 'off';
    render();
    await save();
  }

  /* ── the card ── */
  function updateClock() {
    const c = ctx.el.querySelector('.cs-left');
    if (c) c.textContent = Math.max(0, Math.ceil(to - ctx.elapsed())) + ' s left';
  }

  const btn = (label, cls, go) => h('button.btn.sm' + (cls ? '.' + cls : ''), { type: 'button', onclick: go }, label);

  function render() {
    const el = ctx.el;
    const put = (...kids) => el.append(...kids.filter(Boolean));
    el.innerHTML = '';
    el.className = 'consent' + (stage === 'objection' ? ' warn' : stage === 'done' ? ' ok' : '');
    const hide = stage === 'off' || (stage === 'listening' && tucked);
    el.classList.toggle('hidden', hide);
    if (hide) return;
    /* ×: before it's announced, skip the check; while it listens, put the
       card away and keep listening (it comes back if someone says no). */
    const listening = stage === 'listening';
    const close = h('button.cs-x', { type: 'button', title: listening ? 'Hide: it keeps listening' : stage === 'done' ? 'Close' : 'Skip the consent check', 'aria-label': listening ? 'Hide: it keeps listening' : stage === 'done' ? 'Close' : 'Skip the consent check',
      onclick: () => {
        if (listening) { tucked = true; render(); return; }
        stopSaying();
        if (rec && UNDECIDED.has(rec.outcome)) { rec.outcome = 'skipped'; save(); }
        stage = 'off'; render();
      } }, '×');

    if (stage === 'ask') {
      const auto = rec.mode === 'speak';
      put(h('div.cs-head', h('b', auto ? 'Cocoon Notes will tell everyone' : 'Tell everyone you’re taking notes'), close),
        h('p.cs-text', auto
          ? (ctx.roomMode() === 'room' ? 'It says it out loud at the next pause, then listens for a minute in case anyone minds.'
            : 'It says it out loud once others are on the call and there’s a pause, then listens for a minute in case anyone minds.')
          : 'Say it, paste it in the chat, or let Cocoon Notes say it out loud. It then listens for a minute in case anyone minds.'),
        h('div.cs-acts',
          btn(auto ? 'Say it now' : 'Say it for me', 'green', () => say()),
          btn('Copy for the chat', '', async () => { await navigator.clipboard.writeText(consentText(ctx.settings())); ctx.toast('Copied: paste it in the meeting chat'); copied(); }),
          btn('I told them', 'ghost', () => announced('told', ctx.elapsed(), ''))));
      return;
    }
    if (stage === 'speaking') {
      put(h('div.cs-head', h('b', 'Saying it out loud…'), close),
        h('p.cs-text', '“' + spoken + '”'),
        h('p.cs-hint', 'People hear it through your speakers. On headphones, only you do: tell them yourself.'),
        h('div.cs-acts', btn('Stop', 'ghost', () => { stopSaying(); stage = 'ask'; render(); })));
      return;
    }
    const list = (rec.replies || []).slice(-3).map((r) => h('li', h('span.cs-who', r.who + ': '), '“' + r.text + '”', r.said === 'no' ? h('span.cs-no', ' sounds like no') : null));
    if (stage === 'listening') {
      const waiting = ctx.elapsed() > to;
      put(h('div.cs-head', h('b', waiting ? 'Checking the last replies…' : 'Listening for replies'), h('span.cs-left', waiting ? '' : Math.max(0, Math.ceil(to - ctx.elapsed())) + ' s left'), close),
        list.length ? h('ul.cs-replies', list) : h('p.cs-hint', 'Nobody has answered yet.'),
        h('div.cs-acts',
          btn('Everyone agreed', 'green', () => finish('agreed', true)),
          btn('Someone said no', 'ghost', () => { asked = asked || { who: '', text: '' }; rec.outcome = 'objected'; stage = 'objection'; save(); render(); })));
      return;
    }
    if (stage === 'objection') {
      put(h('div.cs-head', h('b', asked && asked.text ? 'Someone may have said no' : 'Someone doesn’t want notes taken')),
        asked && asked.text ? h('p.cs-text', h('span.cs-who', asked.who + ': '), '“' + asked.text + '”') : null,
        h('p.cs-hint', ctx.recordingOn()
          ? 'Notes only deletes the sound kept so far and keeps no more; the notes go on. Stop and delete moves this meeting to the Trash. Keep going only if they’re fine with it after all.'
          : 'Stop and delete moves this meeting to the Trash. Keep going only if they’re fine with it after all.'),
        h('div.cs-acts',
          ctx.recordingOn() ? btn('Notes only, no recording', 'green', async () => {
            if (!(await ctx.noRecording())) { ctx.toast('Couldn’t stop keeping the sound. Try Stop and delete.', true); return; }
            ctx.toast('The sound is deleted and no more is kept. Notes go on.');
            finish('no-recording', true);
          }) : null,
          btn('Stop and delete', 'danger', async () => {
            if (!confirm('Stop taking notes and move this meeting to the Trash?')) return;
            rec.outcome = 'stopped'; rec.decidedBy = 'you'; await save();
            stage = 'off'; render();
            ctx.discard();
          }),
          btn('Keep going', 'ghost', () => finish('kept-going', true))));
      return;
    }
    if (stage === 'done') {
      const word = rec.outcome === 'agreed' ? (rec.decidedBy ? 'You noted that everyone agreed.' : 'People agreed.')
        : rec.outcome === 'kept-going' ? 'You kept going after checking.'
        : rec.outcome === 'no-recording' ? 'You stopped the recording; notes go on.' : 'Nobody objected in the first minute.';
      put(h('div.cs-head', h('b', 'Consent noted'), close), h('p.cs-text', word + ' It’s kept with this meeting.'));
    }
  }

  return { start, tick, onStop, copied, hush: stopSaying, record: () => rec };
}
