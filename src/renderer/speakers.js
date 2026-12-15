/* Who is speaking.
 *
 * The engine gives every turn of speech a voice fingerprint (256 numbers,
 * see engine.js). This module groups fingerprints into voices and puts
 * names on them, the way a person in the room would:
 *
 *   - you tap a voice and pick a name, or type "Alex: raining today" in
 *     your notes and the voice that said it becomes Alex;
 *   - someone says "I'm Alex" or "this is Alex";
 *   - someone asks "Priyangani, can you explain that?" and a new voice
 *     answers: that voice is Priyangani;
 *   - someone says "Thanks, Priyangani" right after a voice spoke;
 *   - the writing model reads the conversation with the list of people,
 *     their roles and the agenda (meeting:speakers), for the cases rules
 *     can't see.
 *
 * Names you set are never overruled. Everything else says why it was given,
 * so a wrong guess is one tap to undo. Plain logic with no DOM, so it can be
 * tested with Node (scripts/test-speakers.mjs).
 */

export const MATCH = 0.45;     // this close or closer: the same voice
export const NEW = 0.3;        // a turn this far from every voice is someone new
export const MERGE = 0.62;     // two voices this close are one person heard twice
export const KNOWN = 0.5;      // a remembered voice from an earlier meeting
export const SURE = 0.08;      // the best match must beat the next person by this much
export const SHORT = 12;       // a voice with less speech than this (seconds) is still rough
export const ANCHOR = 20;      // a voice with this much speech, or a name, is well learned

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const norm = (v) => { const n = Math.hypot(...v) || 1; return v.map((x) => x / n); };
export const similarity = (a, b) => (a && b ? dot(norm(a), norm(b)) : 0);

const RANK = { user: 4, memory: 3, cue: 2, ai: 1 };

export class Room {
  constructor({ mode = 'call', people = [], known = [] } = {}) {
    this.mode = mode;
    this.people = [];
    this.setPeople(people);
    this.known = known.filter((k) => k && k.name && Array.isArray(k.emb));   // [{ name, emb }]
    this.voices = new Map();      // id → voice
    this.alias = new Map();       // merged id → surviving id
    this.next = 1;
    this.shown = 0;               // "Speaker N" numbers handed out, in order of appearance
    this.handoff = null;          // { name, by, t, strong }
  }

  /* ── people ── */
  setPeople(list) {
    this.people = uniquePeople(list);
  }
  addPerson(name) {
    if (name && !this.people.some((p) => p.name.toLowerCase() === name.toLowerCase()) && name !== 'Me') this.people.push({ name, role: '' });
  }

  /* ── voices ── */
  resolve(id) { while (this.alias.has(id)) id = this.alias.get(id); return id; }
  get(id) { return this.voices.get(this.resolve(id)); }
  list(track) { return [...this.voices.values()].filter((v) => !track || v.track === track); }
  create(track, emb, seconds, extra = {}) {
    const v = { id: 'v' + this.next, num: 0, track, sum: emb ? emb.slice() : null, n: emb ? 1 : 0, seconds: seconds || 0, lines: 0, name: '', source: '', why: '', ...extra };
    this.next++;
    this.voices.set(v.id, v);
    return v;
  }
  centroid(v) { return v.sum ? norm(v.sum) : null; }

  /* The voice a fingerprint belongs to, made if it's new. Short turns never
     start a new voice on their own: their fingerprint is too rough. */
  match(track, emb, seconds) {
    const mine = this.list(track).filter((v) => v.sum);
    let best = null, bestS = -1;
    for (const v of mine) { const s = dot(this.centroid(v), emb); if (s > bestS) { bestS = s; best = v; } }
    let v = null;
    if (best && bestS >= MATCH) v = best;
    else {
      const k = this.recall(emb, track);
      if (k) v = k.voice || this.create(track, null, 0, { name: k.name, source: 'memory', why: 'recognised from an earlier meeting' });
      /* A turn under two seconds is too short to tell a new person by. */
      else if (best && (seconds < 2 || bestS >= NEW)) v = best;
      else v = this.create(track, null, 0);
    }
    /* Learn the voice, giving long turns more weight, so it adapts to the room. */
    const w = Math.min(3, Math.max(0.5, seconds / 3));
    if (!v.sum) v.sum = emb.map((x) => x * w); else for (let i = 0; i < emb.length; i++) v.sum[i] += emb[i] * w;
    v.n++; v.seconds += seconds;
    return v;
  }
  /* A remembered voice (voice memory on): only a confident match counts,
     clearly closer than any other remembered person, and its name goes on
     the voice it matches. On a call, your own voice coming back through the
     speakers is never taken for you. */
  recall(emb, track) {
    const byName = new Map();
    for (const k of this.known) {
      if (this.mode === 'call' && track === 'them' && /^me$/i.test(k.name)) continue;
      const s = dot(norm(k.emb), emb), key = k.name.toLowerCase();
      if (!byName.has(key) || s > byName.get(key).s) byName.set(key, { k, s });
    }
    const [first, second] = [...byName.values()].sort((a, b) => b.s - a.s);
    if (!first || first.s < KNOWN || (second && first.s - second.s < SURE)) return null;
    const best = first.k;
    const holder = this.list().find((v) => v.name.toLowerCase() === best.name.toLowerCase());
    return { name: best.name, voice: holder || null };
  }

  /* ── does a short voice fit someone already heard? ──
     Short or noisy bits of speech (a quick "yes", a laugh, two people at
     once) can split off as a voice of their own. These helpers say which
     well-learned voice such a bit sounds most like, and whether joining
     them fits: the target must be the closest well-learned voice, or nearly. */
  short(v) { v = typeof v === 'string' ? this.get(v) : v; return !!v && !v.fallback && v.seconds < SHORT; }
  anchor(v) { return !!v && !!v.sum && !v.fallback && (!!v.name || v.seconds >= ANCHOR); }
  fits(id) {
    const v = this.get(id);
    if (!v || !v.sum) return [];
    const c = this.centroid(v);
    return this.list(v.track).filter((x) => x !== v && this.anchor(x)).map((x) => ({ voice: x, sim: dot(c, this.centroid(x)) })).sort((a, b) => b.sim - a.sim);
  }
  canJoin(id, into) {
    const v = this.get(id), t = this.get(into);
    if (!v || !t || v === t || !this.short(v) || !this.anchor(t) || v.track !== t.track) return false;
    if (v.name && v.source === 'user') return false;
    const f = this.fits(v.id);
    if (!f.length || !v.sum) return true;            /* no fingerprint to go against */
    const mine = f.find((x) => x.voice === t);
    return !!mine && f[0].sim - mine.sim < SURE;
  }
  /* At the end: a short voice nobody named joins the voice it clearly sounds
     like. Returns the joins made, as { from, into, name }. */
  settle() {
    const done = [];
    for (const v of this.list()) {
      if (!this.short(v) || v.name || !v.sum || !v.lines) continue;
      const f = this.fits(v.id);
      if (!f.length || f[0].sim < NEW || (f[1] && f[0].sim - f[1].sim < 2 * SURE)) continue;
      const into = f[0].voice;
      const name = this.label(into.id);
      this.merge(v.id, into.id);
      done.push({ from: v.id, into: into.id, name });
    }
    return done;
  }

  /* Engine turns for one clip → pieces to transcribe, each with its voice.
     Turns without a fingerprint join the voice next to them; neighbouring
     turns of the same voice join up; pieces under a second fold into the
     longer neighbour. Piece edges sit halfway between turns. */
  pieces(track, turns, seconds) {
    const t = turns.map((x) => ({ ...x }));
    for (const x of t) if (x.emb) x.voice = this.match(track, x.emb, x.end - x.start).id;
    for (let i = 0; i < t.length; i++) if (!t[i].voice) t[i].voice = (t[i - 1] && t[i - 1].voice) || (t.slice(i + 1).find((y) => y.voice) || {}).voice || null;
    const runs = [];
    for (const x of t) {
      if (!x.voice) continue;
      const last = runs[runs.length - 1];
      if (last && last.voice === x.voice) last.end = x.end; else runs.push({ voice: x.voice, start: x.start, end: x.end });
    }
    for (let i = 0; i < runs.length && runs.length > 1;) {
      if (runs[i].end - runs[i].start >= 1.0) { i++; continue; }
      const a = runs[i - 1], b = runs[i + 1];
      const into = !a ? b : !b ? a : (a.end - a.start >= b.end - b.start ? a : b);
      into.start = Math.min(into.start, runs[i].start); into.end = Math.max(into.end, runs[i].end);
      runs.splice(i, 1);
      for (let j = runs.length - 1; j > 0; j--) if (runs[j].voice === runs[j - 1].voice) { runs[j - 1].end = runs[j].end; runs.splice(j, 1); }
      i = 0;
    }
    if (!runs.length) return [];
    const out = runs.map((r, i) => ({
      voice: r.voice,
      from: i === 0 ? 0 : (runs[i - 1].end + r.start) / 2,
      to: i === runs.length - 1 ? seconds : (r.end + runs[i + 1].start) / 2,
    }));
    return out;
  }

  /* What a voice is called: its name; on a call, Me for the microphone and
     Them while only one voice has come through the call; otherwise
     Speaker 1, 2 … in the order people first spoke. A "fallback" voice
     stands for a whole input when fingerprints aren't available. */
  label(id) {
    const v = this.get(id);
    if (!v) return 'Them';
    if (v.name) return v.name;
    if (v.fallback) return v.track === 'me' ? (this.mode === 'call' ? 'Me' : 'Room') : 'Them';
    if (v.track === 'me' && this.mode === 'call') return 'Me';
    if (this.mode === 'call' && v.track === 'them') {
      const heard = this.list('them').filter((x) => !x.fallback && (x.lines > 0 || x === v));
      if (heard.length <= 1) return 'Them';
    }
    if (!v.num) {
      if (!v.lines) return '…';                       // numbered once they have said something,
      const order = (x) => parseInt(x.id.slice(1), 10); // and in the order people first spoke
      for (const x of this.list()) if (!x.num && x.lines && !x.name && !x.fallback && order(x) < order(v)) x.num = ++this.shown;
      v.num = ++this.shown;
    }
    return 'Speaker ' + v.num;
  }
  /* For the writing model: a stable short key per voice. */
  key(id) { return 'V' + this.resolve(id).slice(1); }
  byKey(k) { return /^V\d+$/.test(k) ? this.get('v' + k.slice(1)) : null; }

  /* Put a name on a voice. A name already on another voice means they are
     one person: the two merge. A lower-ranked source never replaces a
     higher one (your own names always win). Returns the surviving id. */
  name(id, name, source = 'user', why = '') {
    let v = this.get(id);
    if (!v) return null;
    name = String(name || '').trim();
    if (!name) return this.unname(id, source);
    const auto = source !== 'user';
    /* Automatic names only fill a voice nobody named (a cue may replace an
       AI guess), and never bring back a name you took off that voice. */
    if (auto && v.name && !(RANK[source] > RANK[v.source])) return v.id;
    if (auto && v.no && v.no.has(name.toLowerCase())) return v.id;
    const other = this.list().find((x) => x !== v && x.name && x.name.toLowerCase() === name.toLowerCase());
    if (other) {
      /* The name is on another voice already. You saying so joins them. A
         clue or the AI joins them only when this voice is a short bit that
         fits that person's voice (tidy() joins voices that really match). */
      if (auto) {
        if (!this.canJoin(v.id, other.id)) return v.id;
        return this.merge(v.id, other.id).id;
      }
      v = this.merge(v.id, other.id);
    }
    v.name = name; v.source = source; v.why = why;
    this.addPerson(name);
    return v.id;
  }
  unname(id) {
    const v = this.get(id);
    if (v && v.name) { (v.no = v.no || new Set()).add(v.name.toLowerCase()); v.name = ''; v.source = ''; v.why = ''; }
    return v && v.id;
  }
  merge(from, into) {
    const a = this.get(from), b = this.get(into);
    if (!a || !b || a === b) return b || a;
    if (a.sum && b.sum) for (let i = 0; i < a.sum.length; i++) b.sum[i] += a.sum[i]; else if (a.sum) b.sum = a.sum;
    b.n += a.n; b.seconds += a.seconds; b.lines += a.lines;
    if (!b.name && a.name) { b.name = a.name; b.source = a.source; b.why = a.why; }
    if (a.no) b.no = new Set([...(b.no || []), ...a.no]);
    this.voices.delete(a.id);
    this.alias.set(a.id, b.id);
    return b;
  }
  /* One person split into two voices (a cold, a different distance from the
     microphone): join voices that have grown close, unless both carry
     different names. Returns the merges made, as [from, into]. */
  tidy() {
    const done = [];
    for (const track of ['me', 'them']) {
      let again = true;
      while (again) {
        again = false;
        const vs = this.list(track).filter((v) => v.sum);
        outer: for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) {
          const a = vs[i], b = vs[j];
          if (a.name && b.name && a.name.toLowerCase() !== b.name.toLowerCase()) continue;
          const sim = dot(this.centroid(a), this.centroid(b));
          /* A short bit joins a well-learned voice at the bar a single turn
             would (MATCH); two grown voices need to be much closer (MERGE). */
          const bit = (this.short(a) && !a.name && this.anchor(b)) || (this.short(b) && !b.name && this.anchor(a));
          if (sim < (bit ? MATCH : MERGE)) continue;
          const keep = (a.name && !b.name) || (!(b.name && !a.name) && a.seconds >= b.seconds) ? a : b;
          const drop = keep === a ? b : a;
          this.merge(drop.id, keep.id); done.push([drop.id, keep.id]); again = true; break outer;
        }
      }
    }
    return done;
  }

  /* ── what people say ── */

  /* Names from the people list in a line of text, with where they sit.
     Spelling may differ a little from the list ("Priyangini"). */
  names(text) {
    const out = [];
    const words = [...String(text).matchAll(/[\p{L}][\p{L}'’-]*/gu)];
    for (const p of this.people) {
      const parts = p.name.split(/\s+/).filter((x) => x.length > 1);
      for (const w of words) {
        const W = w[0].replace(/['’]s$/i, '');
        if (parts.some((x) => close(x, W))) { out.push({ name: p.name, index: w.index, end: w.index + w[0].length }); }
      }
    }
    return out.sort((a, b) => a.index - b.index);
  }

  /* A finished line → what it tells us. Returns a list of actions:
       { kind: 'name', voice, name, source, why, strong } */
  hear(line) {
    const acts = [];
    const v = this.get(line.voice);
    if (!v || !line.text) return acts;
    const text = line.text.trim();
    const t = line.t || 0;
    /* 1. The voice answering a question put to someone by name. */
    /* An answer comes after the question and isn't the question itself
       heard again through a speaker (an echo on the other input). */
    if (this.handoff && this.handoff.by !== v.id && t - this.handoff.t < 30 && t - this.handoff.t >= 1.5 && !echo(text, this.handoff.text)) {
      const h = this.handoff;
      this.handoff = null;
      acts.push({ kind: 'name', voice: v.id, name: h.name, source: 'cue', strong: h.strong, why: 'answered when ' + h.name + ' was asked by name at ' + clock(h.t) });
    } else if (this.handoff && t - this.handoff.t >= 30) this.handoff = null;
    /* 2. Introducing themselves. */
    const intro = text.match(/\b(?:i'?m|i am|my name is|this is|it'?s|මම|நான்)\s+([\p{L}][\p{L}'’-]+)/iu);
    if (intro) {
      const p = this.people.find((x) => x.name.split(/\s+/).some((y) => close(y, intro[1])));
      const strong = /my name is/i.test(intro[0]) || (p && /^(?:i'?m|i am|this is)/i.test(intro[0]) && intro.index < 40);
      if (p && strong) acts.push({ kind: 'name', voice: v.id, name: p.name, source: 'cue', strong: true, why: 'introduced themselves at ' + clock(t) });
      else if (!p && /my name is/i.test(intro[0]) && /^\p{Lu}/u.test(intro[1])) acts.push({ kind: 'name', voice: v.id, name: intro[1], source: 'cue', strong: true, why: 'introduced themselves at ' + clock(t) });
    }
    /* 3. Speaking to someone by name. */
    for (const n of this.names(text)) {
      const before = text.slice(Math.max(0, n.index - 24), n.index).toLowerCase();
      const after = text.slice(n.end, n.end + 40);
      if (/\b(thanks|thank you|good point|well said|great point|agree with|as)\s*,?\s*$/.test(before)) {
        acts.push({ kind: 'thanked', name: n.name, by: v.id, t, text });
        continue;
      }
      if (v.name && v.name.toLowerCase() === n.name.toLowerCase()) continue;   // talking about themselves
      const addressed = /^\s*[,?!]|^\s*$/.test(after) || /\bover to you,?\s*$|\b(?:what about you|how about you|and you|what do you think|your thoughts|go ahead)\s*,?\s*$/i.test(before);
      if (!addressed) continue;
      const question = /\?/.test(after + text.slice(n.end)) || /^\s*,?\s*(can|could|would|will|do|did|what|how|why|when|where|is|are|any|have|please explain|tell us|walk us|go ahead)\b/i.test(after);
      this.handoff = { name: n.name, by: v.id, t, strong: question, text };
    }
    return acts;
  }

  /* "Thanks, Priyangani" → the voice that spoke just before. */
  thanked(act, lines) {
    const prev = [...lines].reverse().find((l) => l.voice && this.resolve(l.voice) !== this.resolve(act.by) && l.t < act.t - 0.5 && act.t - l.t < 40 && !l.gone && !l.pending && !l.failed && l.text && !echo(l.text, act.text || ''));
    return prev ? { kind: 'name', voice: this.resolve(prev.voice), name: act.name, source: 'cue', strong: true, why: 'thanked by name right after speaking, at ' + clock(act.t) } : null;
  }

  /* Carry out what hear() found. Strong clues name the voice at once (with
     the reason shown, one tap to undo); weaker ones come back as a
     suggestion to confirm. → { done: {voice, name, why} } | { ask: {...} } | null */
  act(a, lines) {
    if (a.kind === 'thanked') a = this.thanked(a, lines);
    if (!a || a.kind !== 'name') return null;
    const v = this.get(a.voice);
    if (!v || (v.name && v.name.toLowerCase() === a.name.toLowerCase())) return null;
    if (v.name || (v.no && v.no.has(a.name.toLowerCase()))) return null;
    if (this.mode === 'call' && v.track === 'me') return null;
    if (!a.strong) return { ask: { voice: v.id, name: a.name, why: a.why } };
    const was = this.label(v.id);
    const id = this.name(v.id, a.name, a.source, a.why);
    const after = this.get(id);
    return after && after.name.toLowerCase() === a.name.toLowerCase() ? { done: { voice: id, from: a.voice, name: after.name, why: a.why, was } } : null;
  }

  /* A line in My notes that names a voice:
       Alex: raining today     @Alex raining today     Alex raining today
       @Alex (alone: the voice that spoke last)
     The bare form needs a name from the people list, so ordinary notes are
     never read as names. → { name, line } or null */
  noteCue(note, lines, now) {
    const s = String(note).replace(/^\s*(?:[-*•]\s*)?(?:\[\d{1,2}:\d{2}\]\s*)?/, '').trim();
    let m = s.match(/^@([\p{L}][\p{L}'’.-]*(?:\s[\p{Lu}][\p{L}'’.-]*)?)\s*[:,-]?\s*(.*)$/u)
         || s.match(/^([\p{Lu}][\p{L}'’.-]*(?:\s[\p{Lu}][\p{L}'’.-]*)?)\s*:\s*(.+)$/u);
    let name = m && m[1], rest = m && m[2];
    if (!m) {
      const first = s.match(/^([\p{Lu}][\p{L}'’.-]*)\s+(.{3,})$/u);
      if (!first) return null;
      const p = this.people.find((x) => x.name.split(/\s+/).some((y) => close(y, first[1])));
      if (!p) return null;
      name = p.name; rest = first[2];
    } else {
      const p = this.people.find((x) => x.name.toLowerCase() === name.toLowerCase() || x.name.split(/\s+/)[0].toLowerCase() === name.toLowerCase());
      if (p) name = p.name;
      if (/^me$/i.test(name)) name = 'Me';
    }
    const recent = lines.filter((l) => l.voice && l.text && !l.gone && !l.pending && !l.failed && now - l.t < 300);
    if (!rest || !rest.trim()) {
      const last = [...recent].reverse().find((l) => !(this.mode === 'call' && l.who === 'me'));
      return last ? { name, line: last } : null;
    }
    const want = keyWords(rest);
    if (!want.size) return null;
    let best = null, bestScore = 0;
    for (const l of recent) {
      const have = keyWords(l.text);
      let both = 0;
      for (const w of want) if (have.has(w) || [...have].some((h) => h.length > 4 && w.length > 4 && (h.startsWith(w.slice(0, 5)) || w.startsWith(h.slice(0, 5))))) both++;
      const score = both / want.size;
      if (both && score >= bestScore) { best = l; bestScore = score; }
    }
    return best && bestScore >= 0.5 ? { name, line: best } : null;
  }

  /* What the meeting folder keeps: names, never fingerprints. */
  summary() {
    return this.list().filter((v) => v.lines > 0).map((v) => ({ id: v.id, label: this.label(v.id), name: v.name, source: v.source, why: v.why, track: v.track, seconds: Math.round(v.seconds), lines: v.lines }));
  }
  /* Voices to remember, when voice memory is on: { name, emb }. Only names
     that are sure (set by you, recognised from before, or a direct clue,
     never an AI guess) and voices heard long enough to be well learned. On
     a call, the main voice on your microphone is you. */
  prints() {
    const out = this.list().filter((v) => v.name && v.sum && v.seconds >= ANCHOR && v.source !== 'ai' && !/^speaker \d+$/i.test(v.name))
      .map((v) => ({ name: v.name, emb: this.centroid(v) }));
    if (this.mode === 'call' && !out.some((p) => /^me$/i.test(p.name))) {
      const mine = this.list('me').filter((v) => !v.name && v.sum && !v.fallback && v.seconds >= ANCHOR).sort((a, b) => b.seconds - a.seconds)[0];
      if (mine) out.push({ name: 'Me', emb: this.centroid(mine) });
    }
    return out;
  }
}

/* The same words heard twice (a speaker into the microphone). */
function echo(a, b) {
  const A = keyWords(a), B = keyWords(b);
  if (A.size < 3 || B.size < 3) return false;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return both / Math.min(A.size, B.size) >= 0.6;
}
const STOP = new Set('a an the and or but so to of in on at for with from by is are was were be been it its this that these those i you he she we they me my your our their them us do did does have has had not no yes ok okay can could would will shall should may might must just also very really then there here what when where which who how why about as if into over than too up out all any some more most such only own same other s t'.split(' '));
function keyWords(s) {
  return new Set(String(s).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)));
}
function close(a, b) {
  a = a.toLowerCase(); b = b.toLowerCase();
  if (a === b) return true;
  if (a.length < 5 || b.length < 5) return false;
  const d = lev(a, b);
  return d <= (Math.min(a.length, b.length) >= 8 ? 2 : 1);
}
function lev(a, b) {
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
const clock = (s) => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(Math.floor(s % 60)).padStart(2, '0');

/* "Alex Perera, Finance lead" / "Alex (Finance)" / "Alex - Finance" /
   "Alex Perera <alex@x.com>" / a calendar invite's ATTENDEE;CN=… lines →
   [{ name, role }]. */
/* Two people with one name both stay: each gets a label of its own, "Priya
   (Finance)" from the role or "Priya 2", so the transcript can tell them
   apart. `base` keeps the name as typed. Labels already given are kept, so
   names never shift. */
export function uniquePeople(list) {
  const rows = [];
  for (const x of list || []) {
    const p = typeof x === 'string' ? { name: x } : x || {};
    const base = String(p.base || p.name || '').trim();
    const role = String(p.role || '').trim();
    if (!base) continue;
    rows.push({ base, role, label: p.base && p.name !== p.base ? String(p.name).trim() : '' });
  }
  const groups = new Map();
  for (const r of rows) { const k = r.base.toLowerCase(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  const used = new Set();
  for (const g of groups.values()) {
    if (g.length === 1) { g[0].name = g[0].base; used.add(g[0].name.toLowerCase()); continue; }
    for (const r of g) if (r.label && !used.has(r.label.toLowerCase())) { r.name = r.label; used.add(r.label.toLowerCase()); }
    let n = 1;
    for (const r of g) {
      if (r.name) continue;
      const short = r.role.split(/[,;]/)[0].trim().slice(0, 28);
      let name = short ? r.base + ' (' + short + ')' : '';
      if (!name || used.has(name.toLowerCase())) {
        do { name = n === 1 ? r.base : r.base + ' ' + n; n++; } while (used.has(name.toLowerCase()));
      }
      r.name = name; used.add(name.toLowerCase());
    }
  }
  return rows.map((r) => (r.name === r.base ? { name: r.name, role: r.role } : { name: r.name, base: r.base, role: r.role }));
}

export function parsePeople(text) {
  const out = [];
  const src = String(text || '');
  for (const m of src.matchAll(/ATTENDEE[^:\n]*?CN="?([^";:\n]+)"?/g)) out.push({ name: m[1].trim(), role: '' });
  if (out.length) return out;
  for (let line of src.split(/\r?\n|;/)) {
    line = line.replace(/^\s*(?:[-*•\d.)]+\s+)?/, '').replace(/<[^>]*>/g, '').trim();
    if (!line || line.length > 120) continue;
    const m = line.match(/^([^,(\-–—:|\t]+?)\s*(?:[,(\-–—:|\t]\s*(.*?)\)?)?$/);
    if (!m) continue;
    const name = m[1].replace(/\S+@\S+/g, '').trim();
    if (!name || name.split(/\s+/).length > 4 || /^(name|names|attendees?|people|agenda)$/i.test(name)) continue;
    out.push({ name, role: (m[2] || '').trim() });
  }
  return out;
}
