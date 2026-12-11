/* The sketch pad: draw during or after a meeting with a pen, a finger, a
 * trackpad or a mouse. Pen pressure makes lines thicker; a resting palm is
 * ignored while a pen is in use. Colours carry meanings (red = important…)
 * that the AI is told when it reads the sketch into text for the notes.
 *
 * A sketch is a list of items in a 1600 × 1000 space: strokes, arrows,
 * boxes and text. It is saved as a picture (what the AI reads and the notes
 * show) and as the items themselves, so it can be opened and changed. It can
 * be drawn over a photo or screenshot of the meeting. */
let X = null;
export function init(ctx) { X = ctx; }

const W = 1600, H = 1000;
export const COLOURS = [['black', '#1b1b1b'], ['red', '#e5484d'], ['blue', '#2f6fe4'], ['green', '#1f9d55'], ['orange', '#ef8a17'], ['purple', '#7c5cff']];
export const MARKS = [['yellow highlighter', '#ffd84d'], ['green highlighter', '#7ee8a6'], ['pink highlighter', '#ff9ecf'], ['blue highlighter', '#8fd3ff']];
const SIZES = { pen: [2.5, 4.5, 8], marker: [9, 14, 22], highlighter: [20, 30, 44], arrow: [3, 5, 9], box: [3, 5, 9], text: [24, 34, 52], eraser: [14, 28, 54] };
const TOOLS = [['pen', 'Pen', 'P', '✎'], ['marker', 'Bold marker', 'M', '▍'], ['highlighter', 'Highlighter', 'H', '▬'], ['arrow', 'Arrow', 'A', '↗'], ['box', 'Box', 'B', '▢'], ['text', 'Text', 'T', 'T'], ['eraser', 'Eraser', 'E', '⌫']];
const hex = (name) => (COLOURS.find((c) => c[0] === name) || MARKS.find((c) => c[0] === name) || [0, '#1b1b1b'])[1];
const draftKey = (id) => 'cocoon-sketch-draft:' + id;

/* ── drawing (shared by the screen and the saved picture) ── */
function drawBg(g, bg, img) {
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  if (img) {
    const s = Math.min(W / img.width, H / img.height), w = img.width * s, h = img.height * s;
    g.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    return;
  }
  if (bg === 'grid' || bg === 'dots') {
    g.save();
    g.fillStyle = g.strokeStyle = 'rgba(30,40,60,0.13)'; g.lineWidth = 1;
    for (let x = 40; x < W; x += 40) for (let y = 40; y < H; y += 40) {
      if (bg === 'dots') { g.beginPath(); g.arc(x, y, 1.6, 0, 7); g.fill(); }
    }
    if (bg === 'grid') {
      g.beginPath();
      for (let x = 40; x < W; x += 40) { g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, H); }
      for (let y = 40; y < H; y += 40) { g.moveTo(0, y + 0.5); g.lineTo(W, y + 0.5); }
      g.stroke();
    }
    g.restore();
  }
}
function drawItem(g, it) {
  g.save();
  g.lineCap = 'round'; g.lineJoin = 'round';
  const c = hex(it.colour);
  if (it.t === 'stroke') {
    const p = it.pts;
    if (it.tool === 'highlighter') {
      g.globalAlpha = 0.55; g.globalCompositeOperation = 'multiply'; g.strokeStyle = c; g.lineWidth = it.size; g.lineCap = 'square';
      g.beginPath(); g.moveTo(p[0][0], p[0][1]);
      for (let i = 1; i < p.length; i++) g.lineTo(p[i][0], p[i][1]);
      if (p.length === 1) g.lineTo(p[0][0] + 0.1, p[0][1]);
      g.stroke();
    } else {
      g.strokeStyle = g.fillStyle = c;
      if (p.length < 3) {
        const w = it.size * (0.4 + 0.8 * p[0][2]);
        g.beginPath(); g.arc(p[0][0], p[0][1], w / 2, 0, 7); g.fill();
        if (p.length === 2) { g.lineWidth = w; g.beginPath(); g.moveTo(p[0][0], p[0][1]); g.lineTo(p[1][0], p[1][1]); g.stroke(); }
      } else {
        /* Smooth curves through the midpoints; width follows the pressure. */
        for (let i = 1; i < p.length - 1; i++) {
          const a = p[i - 1], b = p[i], n = p[i + 1];
          g.lineWidth = it.size * (0.4 + 0.8 * b[2]);
          g.beginPath();
          g.moveTo(i === 1 ? a[0] : (a[0] + b[0]) / 2, i === 1 ? a[1] : (a[1] + b[1]) / 2);
          g.quadraticCurveTo(b[0], b[1], i === p.length - 2 ? n[0] : (b[0] + n[0]) / 2, i === p.length - 2 ? n[1] : (b[1] + n[1]) / 2);
          g.stroke();
        }
      }
    }
  } else if (it.t === 'arrow') {
    const [x1, y1] = it.a, [x2, y2] = it.b, ang = Math.atan2(y2 - y1, x2 - x1), head = 14 + it.size * 3;
    g.strokeStyle = c; g.lineWidth = it.size;
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2);
    g.moveTo(x2, y2); g.lineTo(x2 - head * Math.cos(ang - 0.45), y2 - head * Math.sin(ang - 0.45));
    g.moveTo(x2, y2); g.lineTo(x2 - head * Math.cos(ang + 0.45), y2 - head * Math.sin(ang + 0.45));
    g.stroke();
  } else if (it.t === 'box') {
    const x = Math.min(it.a[0], it.b[0]), y = Math.min(it.a[1], it.b[1]), w = Math.abs(it.b[0] - it.a[0]), h = Math.abs(it.b[1] - it.a[1]);
    g.strokeStyle = c; g.lineWidth = it.size;
    g.beginPath(); g.roundRect(x, y, w, h, Math.min(16, w / 4, h / 4)); g.stroke();
  } else if (it.t === 'text') {
    g.fillStyle = c; g.font = '600 ' + it.size + 'px "Space Grotesk", system-ui, sans-serif'; g.textBaseline = 'top';
    String(it.text).split('\n').forEach((line, i) => g.fillText(line, it.x, it.y + i * it.size * 1.25));
  }
  g.restore();
}
function textBox(it) {
  const lines = String(it.text).split('\n');
  const w = Math.max(...lines.map((l) => l.length)) * it.size * 0.58;
  return [it.x, it.y, w, lines.length * it.size * 1.25];
}
/* Distance from a point to a segment. */
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function hits(it, x, y, r) {
  if (it.t === 'stroke') {
    const p = it.pts, pad = r + it.size / 2;
    if (p.length === 1) return Math.hypot(x - p[0][0], y - p[0][1]) < pad;
    for (let i = 1; i < p.length; i++) if (segDist(x, y, p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]) < pad) return true;
    return false;
  }
  if (it.t === 'arrow') return segDist(x, y, it.a[0], it.a[1], it.b[0], it.b[1]) < r + it.size;
  if (it.t === 'box') {
    const [x1, y1] = it.a, [x2, y2] = it.b, pad = r + it.size;
    return [[x1, y1, x2, y1], [x2, y1, x2, y2], [x2, y2, x1, y2], [x1, y2, x1, y1]].some(([a, b, c, d]) => segDist(x, y, a, b, c, d) < pad);
  }
  if (it.t === 'text') { const [bx, by, bw, bh] = textBox(it); return x > bx - r && x < bx + bw + r && y > by - r && y < by + bh + r; }
  return false;
}
async function loadImage(url) {
  if (!url) return null;
  return new Promise((res) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = url; });
}
/* The finished sketch as a JPEG, for the notes and the AI. */
export async function render(doc, img) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  drawBg(g, doc.bg, img);
  for (const it of doc.items) drawItem(g, it);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
  return new Uint8Array(await blob.arrayBuffer());
}

/* ── the page ── arg: { id, index (edit a sketch), under: { url, kind, file } (draw on a picture) } */
export async function sketchView(arg) {
  const { h, api, go, toast, content, S, save } = X;
  const id = arg && arg.id;
  const m = id ? await api.meeting.get(id).catch(() => null) : null;
  if (!m) { go('meetings'); return; }
  const editing = Number.isInteger(arg.index) ? arg.index : null;
  let doc = { v: 1, w: W, h: H, bg: (S().sketch && S().sketch.bg) || 'grid', under: arg.under || null, items: [] };
  if (editing != null) {
    const r = await api.pictures.strokes({ id, index: editing });
    if (r.ok && r.strokes && Array.isArray(r.strokes.items)) doc = { ...doc, ...r.strokes };
  }
  let restored = false;
  if (editing == null && !arg.under) {
    try { const d = JSON.parse(localStorage.getItem(draftKey(id)) || 'null'); if (d && d.items && d.items.length) { doc = d; restored = true; } } catch { /* no draft */ }
  }
  let underImg = doc.under ? await loadImage(doc.under.url) : null;
  const sk = (m.sketches || [])[editing];
  let past = [], future = [], dirty = false;
  let tool = 'pen', colour = 'black', mark = 'yellow highlighter', sizeI = 1;
  let penSeen = 0;

  const page = h('div.page.sketch-page');
  const title = h('input.sk-title', { value: (sk && sk.title) || '', placeholder: 'Name this sketch (optional)', maxLength: 120 });
  const undoB = h('button.btn.ghost.sm', { title: 'Undo (⌘Z)', onclick: () => undo() }, '↶ Undo');
  const redoB = h('button.btn.ghost.sm', { title: 'Redo (⇧⌘Z)', onclick: () => redo() }, '↷ Redo');
  const saveB = h('button.btn.primary.sm', { onclick: () => finish() }, editing != null ? 'Save changes' : 'Save sketch');
  const back = () => {
    if (dirty && doc.items.length && !confirm('Leave without saving? Your sketch is kept as a draft for this meeting.')) return;
    go('meeting', { id, tab: 'pictures' });
  };
  page.append(h('div.detail-head', h('button.btn.ghost.sm', { onclick: back }, '← ' + (m.title || 'Meeting')), title, h('div.grow'), undoB, redoB,
    h('button.btn.ghost.sm', { onclick: () => { if (doc.items.length && confirm('Clear the whole sketch?')) commit([]); } }, 'Clear'), saveB));

  /* Tools, colours, sizes, background. */
  const bar = h('div.sk-bar');
  const drawBar = () => {
    bar.innerHTML = '';
    const tools = h('div.sk-group', TOOLS.map(([k, label, key, icon]) => h('button.sk-tool' + (tool === k ? '.on' : ''), { title: label + ' (' + key + ')', 'aria-label': label, onclick: () => { tool = k; drawBar(); } }, h('b', icon), h('span', label))));
    const legend = (S().sketch && S().sketch.legend) || {};
    const swatches = tool === 'highlighter'
      ? MARKS.map(([k, c]) => h('button.sk-sw' + (mark === k ? '.on' : ''), { title: k + (legend[k] ? ': ' + legend[k] : ''), style: 'background:' + c, onclick: () => { mark = k; drawBar(); } }))
      : tool === 'eraser' ? [h('span.hint', 'Touch a line to remove it')]
        : COLOURS.map(([k, c]) => h('button.sk-sw' + (colour === k ? '.on' : ''), { title: k + (legend[k] ? ': ' + legend[k] : ''), style: 'background:' + c, onclick: () => { colour = k; drawBar(); } }));
    const sizes = h('div.sk-group', ['S', 'M', 'L'].map((l, i) => h('button.sk-size' + (sizeI === i ? '.on' : ''), { title: ['Thin', 'Medium', 'Thick'][i], onclick: () => { sizeI = i; drawBar(); } }, h('i', { style: 'width:' + (6 + i * 5) + 'px;height:' + (6 + i * 5) + 'px' }))));
    const bgSel = doc.under ? h('button.btn.ghost.sm', { onclick: () => { if (confirm('Take the picture out from under the sketch?')) { doc.under = null; underImg = null; dirty = true; paintAll(); drawBar(); } } }, 'Remove picture')
      : h('select.sk-bg', { onchange: (e) => { doc.bg = e.target.value; save({ sketch: { bg: doc.bg } }); paintAll(); dirty = true; } },
        [['blank', 'Blank'], ['grid', 'Grid'], ['dots', 'Dots']].map(([v, l]) => h('option', { value: v, selected: doc.bg === v }, l)));
    bar.append(tools, h('div.sk-group.sk-colours', swatches), sizes, h('div.grow'), bgSel);
  };
  drawBar();

  /* The canvas: the drawing so far is kept as a picture; the line being
     drawn is painted on top each frame. */
  const wrap = h('div.sk-wrap');
  const cv = h('canvas.sk-canvas', { 'aria-label': 'Sketch area' });
  const base = document.createElement('canvas'); base.width = W; base.height = H;
  const bg = base.getContext('2d');
  wrap.append(cv);
  const legendLine = h('div.sk-legend');
  const drawLegend = () => {
    const L = (S().sketch && S().sketch.legend) || {};
    legendLine.innerHTML = '';
    legendLine.append(h('span.hint', 'Colours tell the AI what things are: '),
      ...[...COLOURS, ...MARKS.slice(0, 1)].filter(([k]) => L[k]).map(([k, c]) => h('span.sk-key', h('i', { style: 'background:' + c }), L[k])),
      h('button.linkish', { onclick: editLegend }, 'Change'));
  };
  function editLegend() {
    const L = { ...((S().sketch && S().sketch.legend) || {}) };
    const box = h('div.sk-legend-edit', [...COLOURS, ...MARKS.slice(0, 1)].map(([k, c]) => h('label', h('i', { style: 'background:' + c }), h('span', k),
      h('input', { value: L[k] || '', placeholder: 'means…', maxLength: 60, oninput: (e) => { L[k] = e.target.value; } }))),
    h('div.row', { style: 'gap:8px;margin-top:6px' }, h('button.btn.sm.primary', { onclick: async () => { await save({ sketch: { legend: L } }); box.remove(); drawLegend(); drawBar(); } }, 'Save meanings'), h('button.btn.sm.ghost', { onclick: () => box.remove() }, 'Cancel')));
    legendLine.after(box);
  }
  drawLegend();
  page.append(bar, wrap, legendLine,
    h('p.hint', 'Pen, finger, trackpad or mouse. A pen draws thicker when you press harder, and your palm is ignored while you use it. ⌘Z undoes. Saved with the meeting; the AI reads it into the notes.'));
  content.append(page);
  if (restored) toast('Your unsaved sketch is back. Clear it to start fresh.');

  let scale = 1;
  const g = cv.getContext('2d');
  function fit() {
    if (!page.isConnected) { window.removeEventListener('resize', fit); window.removeEventListener('keydown', onKey); ro.disconnect(); return; }
    /* As wide as the page allows, but short enough to see the colour key. */
    const top = wrap.getBoundingClientRect().top + content.scrollTop - content.getBoundingClientRect().top;
    const room = Math.max(260, content.clientHeight - top - 90);
    const w = Math.max(320, Math.min(page.clientWidth, room * W / H)), hh = w * H / W, dpr = window.devicePixelRatio || 1;
    wrap.style.width = w + 'px';
    cv.style.width = w + 'px'; cv.style.height = hh + 'px';
    cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr);
    scale = cv.width / W;
    frame();
  }
  function paintAll() {
    drawBg(bg, doc.bg, underImg);
    for (const it of doc.items) drawItem(bg, it);
    frame();
  }
  let live = null;
  function frame() {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(base, 0, 0, cv.width, cv.height);
    if (live) { g.setTransform(scale, 0, 0, scale, 0, 0); drawItem(g, live); }
  }
  let raf = 0;
  const later = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; frame(); }); };
  const ro = new ResizeObserver(fit);
  ro.observe(page);
  window.addEventListener('resize', fit);

  /* Changes go through commit(), so undo and the draft follow. */
  let draftT = 0;
  function commit(items) {
    past.push(doc.items); if (past.length > 200) past.shift();
    future = []; doc.items = items; dirty = true;
    paintAll(); buttons();
    clearTimeout(draftT);
    draftT = setTimeout(() => { if (editing == null && !doc.under && !saving && page.isConnected) try { localStorage.setItem(draftKey(id), JSON.stringify(doc)); } catch { /* full */ } }, 600);
  }
  function undo() { if (!past.length) return; future.push(doc.items); doc.items = past.pop(); dirty = true; paintAll(); buttons(); }
  function redo() { if (!future.length) return; past.push(doc.items); doc.items = future.pop(); dirty = true; paintAll(); buttons(); }
  function buttons() { undoB.disabled = !past.length; redoB.disabled = !future.length; }
  buttons();

  const at = (e) => { const r = cv.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H]; };
  const pressure = (e) => (e.pointerType === 'pen' ? Math.max(0.05, e.pressure || 0.5) : 0.55);
  const touches = new Set();
  let erased = null;
  cv.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    if (e.pointerType === 'pen') penSeen = Date.now();
    if (e.pointerType === 'touch') {
      touches.add(e.pointerId);
      /* A palm (a big contact, or any touch while a pen is in use) or a second finger. */
      if (Date.now() - penSeen < 3000 || e.width > 40 || touches.size > 1) { live = null; later(); return; }
    }
    if (live) return;
    e.preventDefault();
    try { cv.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ }
    const [x, y] = at(e), size = SIZES[tool][sizeI];
    if (tool === 'text') { placeText(x, y); return; }
    if (tool === 'eraser') { erased = doc.items.slice(); eraseAt(x, y, size); live = { t: 'eraser', id: e.pointerId }; return; }
    if (tool === 'arrow' || tool === 'box') live = { t: tool, colour, size, a: [x, y], b: [x, y], id: e.pointerId };
    else live = { t: 'stroke', tool, colour: tool === 'highlighter' ? mark : colour, size, pts: [[x, y, pressure(e)]], id: e.pointerId };
    later();
  });
  cv.addEventListener('pointermove', (e) => {
    if (!live || live.id !== e.pointerId) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of evs.length ? evs : [e]) {
      const [x, y] = at(ev);
      if (live.t === 'eraser') eraseAt(x, y, SIZES.eraser[sizeI]);
      else if (live.t === 'stroke') {
        const last = live.pts[live.pts.length - 1];
        if (Math.hypot(x - last[0], y - last[1]) >= 1.2) live.pts.push([x, y, pressure(ev)]);
      } else live.b = [x, y];
    }
    later();
  });
  const end = (e) => {
    if (e.pointerType === 'touch') touches.delete(e.pointerId);
    if (!live || live.id !== e.pointerId) return;
    const it = live; live = null;
    if (it.t === 'eraser') { if (erased && erased.length !== doc.items.length) { const now = doc.items; doc.items = erased; commit(now); } erased = null; frame(); return; }
    if ((it.t === 'arrow' || it.t === 'box') && Math.hypot(it.b[0] - it.a[0], it.b[1] - it.a[1]) < 8) { frame(); return; }
    delete it.id;
    if (it.t === 'stroke') it.pts = it.pts.map(([x, y, p]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(p * 100) / 100]);
    commit([...doc.items, it]);
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', (e) => { if (e.pointerType === 'touch') touches.delete(e.pointerId); if (live && live.id === e.pointerId) { live = null; frame(); } });
  function eraseAt(x, y, r) {
    const keep = doc.items.filter((it) => !hits(it, x, y, r / 2));
    if (keep.length !== doc.items.length) { doc.items = keep; paintAll(); }
  }
  function placeText(x, y) {
    const size = SIZES.text[sizeI];
    const r = cv.getBoundingClientRect(), k = r.width / W;
    const ta = h('textarea.sk-text', { rows: 1, placeholder: 'Type…', style: 'left:' + (x * k) + 'px;top:' + (y * k) + 'px;font-size:' + (size * k) + 'px;color:' + hex(colour) });
    let done = false;
    const put = () => {
      if (done) return; done = true;
      const text = ta.value.replace(/\s+$/, '').slice(0, 500);
      ta.remove();
      if (text) commit([...doc.items, { t: 'text', colour, size, x, y, text }]);
    };
    ta.addEventListener('blur', put);
    ta.addEventListener('keydown', (e) => { if (e.key === 'Escape') { ta.value = ''; put(); } if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) put(); e.stopPropagation(); });
    ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; });
    wrap.append(ta);
    setTimeout(() => ta.focus(), 0);
  }

  const onKey = (e) => {
    if (!page.isConnected) { window.removeEventListener('keydown', onKey); ro.disconnect(); return; }
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); finish(); return; }
    if (mod || e.altKey) return;
    const t = TOOLS.find((x) => x[2].toLowerCase() === e.key.toLowerCase());
    if (t) { tool = t[0]; drawBar(); return; }
    const n = Number(e.key);
    if (n >= 1 && n <= COLOURS.length) { colour = COLOURS[n - 1][0]; if (tool === 'eraser' || tool === 'highlighter') tool = 'pen'; drawBar(); }
  };
  window.addEventListener('keydown', onKey);

  let saving = false;
  async function finish() {
    if (saving) return;
    if (!doc.items.length) { toast('Draw something first', true); return; }
    saving = true; saveB.disabled = true; saveB.textContent = 'Saving…';
    try {
      const jpeg = await render(doc, underImg);
      const strokes = { ...doc, under: doc.under ? { kind: doc.under.kind, file: doc.under.file, url: doc.under.url } : null };
      const r = editing != null
        ? await api.pictures.replaceSketch({ id, index: editing, jpeg, strokes })
        : await api.pictures.add({ id, kind: 'sketch', jpeg, strokes, title: title.value.trim(), w: W, h: H });
      if (!r.ok) throw new Error(r.message);
      if (editing != null && title.value.trim() !== ((sk && sk.title) || '')) await api.pictures.update({ id, kind: 'sketch', index: editing, patch: { title: title.value.trim() } });
      clearTimeout(draftT);
      if (editing == null && !doc.under) localStorage.removeItem(draftKey(id));
      dirty = false;
      toast('Sketch saved. The AI is reading it into the notes.');
      go('meeting', { id, tab: 'pictures' });
    } catch (e) {
      toast(e.message || 'Couldn’t save the sketch', true);
      saving = false; saveB.disabled = false; saveB.textContent = editing != null ? 'Save changes' : 'Save sketch';
    }
  }
  fit();
  paintAll();
  /* Test hook: draw a line from a to b in sketch space. */
  cv.testStroke = (pts, opts = {}) => { commit([...doc.items, { t: 'stroke', tool: opts.tool || 'pen', colour: opts.colour || 'black', size: opts.size || 4.5, pts: pts.map(([x, y]) => [x, y, 0.55]) }]); };
  cv.doc = () => doc;
}
