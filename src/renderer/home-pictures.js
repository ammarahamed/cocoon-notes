/* The Pictures tab of a meeting: sketches, photos and screenshots, each with
 * what the AI read in it (that text goes into the notes).
 *
 * Photos are opened here and saved again as a new JPEG, at most 2400 px on
 * the long side: the copy kept has no location, camera or other hidden data
 * from the original file. */
let X = null;
export function init(ctx) { X = ctx; }

const MAX_IN = 40 * 1024 * 1024;
const clock = (t) => t == null ? '' : String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');

/* A picture file → a clean JPEG (no EXIF/GPS), the right way up. */
export async function photoToJpeg(file) {
  if (!file || !/^image\//.test(file.type || '') && !/\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i.test(file.name || '')) throw new Error('That isn’t a picture.');
  if (file.size > MAX_IN) throw new Error('That picture is over 40 MB.');
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {
    if (/\.(heic|heif)$/i.test(file.name || '') || /heic|heif/.test(file.type || '')) throw new Error('This computer can’t open HEIC photos here. Share the photo as JPEG (on an iPhone: Settings › Camera › Formats › Most Compatible) and add it again.');
    throw new Error('That picture couldn’t be opened.');
  }
  const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);   // transparent PNGs on white
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close && bmp.close();
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height };
}
export async function addPhotos(id, files) {
  const { api, toast } = X;
  let n = 0;
  for (const f of [...files].slice(0, 20)) {
    try {
      const { jpeg, w, h } = await photoToJpeg(f);
      const r = await api.pictures.add({ id, kind: 'photo', jpeg, name: f.name || 'Pasted picture', w, h });
      if (!r.ok) throw new Error(r.message);
      n++;
    } catch (e) { toast((f.name ? f.name + ': ' : '') + (e.message || e), true); }
  }
  if (n) toast(n === 1 ? 'Photo added. The AI is reading it.' : n + ' photos added. The AI is reading them.');
  return n;
}

export function picturesPane(m) {
  const { h, api, go, toast } = X;
  const id = m.id;
  const box = h('div.pictures');
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, style: 'display:none', onchange: async (e) => { const fs = [...e.target.files]; e.target.value = ''; await addPhotos(id, fs); } });
  box.append(h('div.pic-bar',
    h('button.btn.sm.primary', { onclick: () => go('sketch', { id }) }, '✎ New sketch'),
    h('button.btn.sm', { onclick: () => file.click() }, '＋ Add photo'), file,
    h('span.hint', 'Drop or paste photos here too: a whiteboard, a page of notes, a plan or drawing. They’re read into the notes.')));
  const textOf = (e, kind, i) => {
    const wrap = h('div.pic-text');
    if (e.reading) wrap.append(h('span.hint', h('span.spin'), ' Reading it…'));
    else if (e.readError) wrap.append(h('span.err-text', 'Couldn’t read it: ' + e.readError + ' '), h('button.linkish', { onclick: () => api.pictures.read({ id, kind, index: i }) }, 'Try again'));
    else if (e.text) {
      const view = h('div.notes.small', { html: window.NotesKit.toHtml(e.text) });
      const edit = h('textarea.hidden', { rows: 6, value: e.text });
      const btn = h('button.linkish', { onclick: async () => {
        if (edit.classList.contains('hidden')) { edit.classList.remove('hidden'); view.classList.add('hidden'); btn.textContent = 'Done'; edit.focus(); return; }
        await api.pictures.update({ id, kind, index: i, patch: { text: edit.value } });
      } }, 'Edit text');
      wrap.append(h('div.eyebrow', 'What the AI read'), view, edit, h('div.row', { style: 'gap:10px' }, btn, h('button.linkish', { onclick: () => api.pictures.read({ id, kind, index: i }) }, 'Read again')));
    } else wrap.append(h('button.linkish', { onclick: () => api.pictures.read({ id, kind, index: i }) }, 'Read it into the notes'));
    return wrap;
  };
  const useBox = (e, kind, i) => h('label.mini-check', h('input', { type: 'checkbox', checked: e.use !== false, onchange: (ev) => api.pictures.update({ id, kind, index: i, patch: { use: ev.target.checked } }) }), ' Use in notes');
  const del = (kind, i, what) => h('button.linkish.danger', { onclick: async () => { if (confirm('Delete this ' + what + '? It goes to the Trash.')) await api.pictures.remove({ id, kind, index: i }); } }, 'Delete');
  const when = (e) => [e.t != null ? 'at ' + clock(e.t) : '', new Date(e.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })].filter(Boolean).join(' · ');

  const sk = m.sketches || [], ph = m.photos || [], sh = m.shots || [];
  if (sk.length) {
    const grid = h('div.pic-grid');
    sk.forEach((e, i) => grid.append(h('figure.pic-card',
      h('img', { src: e.url, loading: 'lazy', alt: e.title || 'Sketch', onclick: () => go('sketch', { id, index: i }) }),
      h('figcaption',
        h('input.pic-title', { value: e.title || '', placeholder: 'Sketch ' + (i + 1), onchange: (ev) => api.pictures.update({ id, kind: 'sketch', index: i, patch: { title: ev.target.value } }) }),
        h('div.hint', when(e)), textOf(e, 'sketch', i),
        h('div.row.pic-actions', h('button.linkish', { onclick: () => go('sketch', { id, index: i }) }, 'Edit sketch'), useBox(e, 'sketch', i), del('sketch', i, 'sketch'))))));
    box.append(h('h3.pic-h', 'Sketches'), grid);
  }
  if (ph.length) {
    const grid = h('div.pic-grid');
    ph.forEach((e, i) => grid.append(h('figure.pic-card',
      h('img', { src: e.url, loading: 'lazy', alt: e.title || e.name || 'Photo' }),
      h('figcaption',
        h('input.pic-title', { value: e.title || '', placeholder: e.name || 'Photo ' + (i + 1), onchange: (ev) => api.pictures.update({ id, kind: 'photo', index: i, patch: { title: ev.target.value } }) }),
        h('textarea.pic-caption', { rows: 2, value: e.caption || '', placeholder: 'What is it? (helps the AI: “the ground-floor plan, ignore the old wing”)', onchange: async (ev) => { await api.pictures.update({ id, kind: 'photo', index: i, patch: { caption: ev.target.value } }); if (ev.target.value.trim() && confirm('Read the photo again with your note?')) api.pictures.read({ id, kind: 'photo', index: i }); } }),
        h('div.hint', when(e)), textOf(e, 'photo', i),
        h('div.row.pic-actions', h('button.linkish', { onclick: () => go('sketch', { id, under: { kind: 'photo', file: e.file, url: e.url } }) }, 'Draw on it'), useBox(e, 'photo', i), del('photo', i, 'photo'))))));
    box.append(h('h3.pic-h', 'Photos'), grid);
  }
  if (sh.length) {
    const g = h('div.shots-grid');
    sh.forEach((s, i) => {
      const cb = h('input', { type: 'checkbox', checked: s.use !== false, onchange: (e) => api.meeting.shotUse({ id, index: i, use: e.target.checked }) });
      g.append(h('figure', h('img', { src: s.url, loading: 'lazy' }), h('figcaption', clock(s.t), h('label.row', { style: 'gap:4px' }, cb, 'Use in notes'),
        h('button.linkish', { onclick: () => go('sketch', { id, under: { kind: 'shot', file: s.file, url: s.url } }) }, 'Draw on it'))));
    });
    box.append(h('h3.pic-h', 'Screenshots'), g);
  }
  if (!sk.length && !ph.length && !sh.length) box.append(h('div.pic-empty', h('b', 'No pictures yet.'), h('p', 'Sketch an idea, or add a photo of the whiteboard, your paper notes or the plan you talked about. The AI reads them into the notes: words, arrows, highlights and colour codes.')));
  /* Drop and paste photos anywhere on the tab. */
  box.addEventListener('dragover', (e) => { if ([...(e.dataTransfer.types || [])].includes('Files')) { e.preventDefault(); box.classList.add('drop'); } });
  box.addEventListener('dragleave', (e) => { if (e.target === box) box.classList.remove('drop'); });
  box.addEventListener('drop', async (e) => { e.preventDefault(); box.classList.remove('drop'); const fs = [...e.dataTransfer.files].filter((f) => /^image\//.test(f.type) || /\.(heic|heif)$/i.test(f.name)); if (fs.length) await addPhotos(id, fs); else toast('Drop a picture here: JPEG, PNG, WebP…', true); });
  return box;
}
/* Paste a picture while a meeting page is open. */
export function pasteHandler(id, isOn) {
  const on = async (e) => {
    if (!isOn()) { document.removeEventListener('paste', on); return; }
    if (/^(INPUT|TEXTAREA)$/.test(document.activeElement && document.activeElement.tagName)) return;
    const fs = [...(e.clipboardData && e.clipboardData.files || [])].filter((f) => /^image\//.test(f.type));
    if (!fs.length) return;
    e.preventDefault();
    await addPhotos(id, fs);
  };
  document.addEventListener('paste', on);
}
