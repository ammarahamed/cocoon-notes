/* The minimised pill. The panel keeps the meeting running, hidden, and sends
 * this window what to show: the sound, the latest lines, and any question
 * about a voice. The pill opens into a card when the mouse is over it or a
 * voice needs a name, and a click brings the whole panel back. */
import { followLook, logoUrl, cocoonMark, DEFAULT_DOCK } from './look.js';

const api = window.cocoon;
const $ = (id) => document.getElementById(id);
const dock = $('dock'), card = $('card'), rail = $('rail');

function h(tag, attrs, ...kids) {
  const m = tag.match(/^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i);
  const el = document.createElement(m[1] || 'div');
  for (const part of (m[2] || '').match(/[.#][\w-]+/g) || []) part[0] === '.' ? el.classList.add(part.slice(1)) : (el.id = part.slice(1));
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = v; else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k instanceof Node ? k : String(k));
  return el;
}
const mmss = (s) => { s = Math.max(0, Math.floor(s)); const hh = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (hh ? hh + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };

let S = null, D = { ...DEFAULT_DOCK }, st = null, hover = false, popKey = '', popUntil = 0, holding = false, wasOpen = false, sized = '';

/* ── look ── */
function applyDock() {
  D = { ...DEFAULT_DOCK, ...(S.dock || {}) };
  document.body.classList.toggle('left', S.panelSide === 'left');
  dock.classList.remove('small', 'large', 'light', 'accent');
  if (D.size !== 'regular') dock.classList.add(D.size);
  if (D.colour !== 'dark') dock.classList.add(D.colour);
  const logo = $('logo');
  logo.innerHTML = '';
  logo.className = 'logo';
  const L = S.look || {};
  if (D.logo === 'mine' && L.logo) logo.append(h('img', { src: logoUrl(L), alt: '' }));
  else if (D.logo === 'none') logo.classList.add('none');
  else logo.append(cocoonMark());
  render();
}

/* ── what to show ── */
const promptKey = (p) => (p ? p.kind + ':' + p.voice + ':' + (p.name || '') : '');
function wantsPop(p) {
  if (!p) return false;
  return p.kind === 'done' ? D.named !== false : D.newVoice !== false;
}
function isOpen() {
  const p = st && st.prompt;
  return !!st && !!((hover && D.hover !== false) || holding || (p && Date.now() < popUntil));
}

function render() {
  if (!S) return;
  const p = st && st.prompt;
  const open = isOpen();
  $('badge').classList.toggle('hidden', !(p && !open && p.kind !== 'done'));
  dock.classList.toggle('paused', !!st && st.state === 'paused');
  if (holding && card.contains(document.activeElement)) { resize(open); return; }   // don't redraw under the cursor while typing
  card.innerHTML = '';
  if (open) {
    const clock = h('span.clock' + (st.state === 'paused' ? '.paused' : ''), h('i'), h('b#clk', mmss(elapsedNow())));
    card.append(h('div.head', { title: 'Open the meeting panel', onclick: () => api.dock.act({ kind: 'open' }) }, h('span.t', st.title || 'Taking notes'), clock));
    if (p) card.append(promptEl(p));
    if (hover && D.lines !== false) card.append(linesEl());
    if (hover) card.append(h('div.actions',
      h('button.main', { onclick: () => api.dock.act({ kind: 'open' }) }, 'Open notes'),
      h('button', { onclick: () => api.dock.act({ kind: 'pause' }) }, st.state === 'paused' ? 'Resume' : 'Pause'),
      h('span.grow'),
      h('button', { title: 'Stop and write the notes', onclick: () => api.dock.act({ kind: 'stop' }) }, 'Stop')));
  }
  resize(open);
}

function promptEl(p) {
  const done = (a) => { popUntil = 0; holding = false; api.dock.act({ ...a, voice: p.voice, name: a.name || p.name }); };
  if (p.kind === 'done') {
    return h('div.prompt', h('div.eye', 'Named'),
      h('div.q', h('b', p.was || 'A voice'), ' is now ', h('b', p.name), h('span.why', p.why || '')),
      h('div.chips', h('button', { onclick: () => done({ kind: 'undo' }) }, 'Undo'), h('button.later', { onclick: () => done({ kind: 'skip' }) }, 'OK')));
  }
  if (p.kind === 'ask') {
    return h('div.prompt', h('div.eye', 'Is this right?'),
      h('div.q', 'Is ', h('b', p.label), ' ', h('b', p.name), '?', h('span.why', p.why || '')),
      h('div.chips', h('button.yes', { onclick: () => done({ kind: 'yes' }) }, 'Yes'), h('button', { onclick: () => done({ kind: 'no' }) }, 'No')));
  }
  const chips = h('div.chips');
  for (const n of (p.choices || []).slice(0, 6)) chips.append(h('button', { onclick: () => done({ kind: 'name', name: n }) }, n));
  const input = h('input', {
    type: 'text', placeholder: (p.choices || []).length ? 'Someone else' : 'Their name', spellcheck: false,
    onfocus: () => { holding = true; }, onblur: () => { holding = false; setTimeout(render, 200); },
    onkeydown: (e) => {
      if (e.key === 'Enter' && input.value.trim()) done({ kind: 'name', name: input.value.trim() });
      if (e.key === 'Escape') { input.blur(); }
    },
  });
  chips.append(input, h('button.later', { onclick: () => done({ kind: 'skip' }) }, 'Not now'));
  return h('div.prompt', h('div.eye', 'New voice'),
    h('div.q', h('b', p.label), ' is speaking. Who is it?', p.quote ? h('span.quote', '“' + p.quote + '”') : null), chips);
}

function linesEl() {
  const box = h('div.lines');
  const ls = (st.lines || []).slice(-3);
  if (!ls.length) box.append(h('div.empty', st.state === 'paused' ? 'Paused' : st.quiet ? 'Recording. The transcript and notes come when you stop.' : 'Listening…'));
  ls.forEach((l, i) => box.append(h('div.l' + (i < ls.length - 1 ? '.old' : '') + (l.now ? '.now' : ''), h('b', { class: 'who ' + (l.c || '') }, l.who), l.text)));
  return box;
}

/* Grow or shrink the window to what is shown. The pill stays where it is on
   the edge; the card opens inwards from it. */
async function resize(open) {
  dock.classList.toggle('open', open);
  const r = dock.getBoundingClientRect();
  const key = Math.ceil(r.width) + 'x' + Math.ceil(r.height);
  if (key === sized) return;
  const switching = open !== wasOpen;
  wasOpen = open;
  if (switching) dock.classList.add('fading');
  sized = key;
  await api.dock.size({ w: Math.ceil(r.width), h: Math.ceil(r.height) });
  if (switching) requestAnimationFrame(() => dock.classList.remove('fading'));
}

const elapsedNow = () => (st ? st.elapsed + (st.state === 'live' ? (Date.now() - st.at) / 1000 : 0) : 0);

/* ── messages from the panel ── */
api.dock.onState((data) => {
  const before = promptKey(st && st.prompt);
  st = data;
  const p = st.prompt, k = promptKey(p);
  if (k && k !== before && k !== popKey && wantsPop(p)) { popKey = k; popUntil = Date.now() + (p.kind === 'done' ? 9000 : 20000); }
  if (!k) popUntil = 0;
  render();
});
api.dock.onHover((on) => { hover = on; render(); });

/* The sound bars follow the meeting's loudest side. */
const bars = [...$('bars').children];
let level = 0, shown = [0, 0, 0];
api.dock.onLevel((l) => { level = Math.max(l.me || 0, l.them || 0); });
const SHAPE = [0.65, 1, 0.8];
function frame() {
  const H = $('bars').clientHeight || 18;
  const live = st && st.state === 'live';
  bars.forEach((b, i) => {
    const target = live ? Math.min(1, level * SHAPE[i] * (0.75 + Math.random() * 0.5)) : 0;
    shown[i] += (target - shown[i]) * (target > shown[i] ? 0.55 : 0.2);
    b.style.height = Math.round(4 + shown[i] * (H - 4)) + 'px';
  });
  const c = document.getElementById('clk');
  if (c) c.textContent = mmss(elapsedNow());
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
setInterval(() => { if (st && st.prompt && popUntil && Date.now() > popUntil) { popUntil = 0; render(); } }, 500);

/* ── click to open, drag to move up and down the edge ── */
let down = null;
rail.addEventListener('pointerdown', (e) => { down = { y: e.screenY, moved: false }; try { rail.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ } });
rail.addEventListener('pointermove', (e) => {
  if (!down) return;
  const dy = e.screenY - down.y;
  if (!down.moved && Math.abs(dy) > 4) { down.moved = true; api.dock.drag({ phase: 'start' }); }
  if (down.moved) api.dock.drag({ phase: 'move', dy });
});
rail.addEventListener('pointerup', (e) => {
  if (!down) return;
  const d = down; down = null;
  if (d.moved) api.dock.drag({ phase: 'end', dy: e.screenY - d.y });
  else api.dock.act({ kind: 'open' });
});

/* test hook */
window.__dock = { state: () => ({ st, hover, open: isOpen(), popUntil }), hover: (on) => { hover = on; render(); } };

(async () => {
  S = await api.settings.get();
  followLook(api, S.look, { zoom: false });
  api.settings.onChange((s) => { S = s; applyDock(); });
  applyDock();
})();
