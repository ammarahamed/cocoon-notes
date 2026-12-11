/* How every window looks: colour, light or dark, font, text size, and the
 * name and logo at the top. Settings › Appearance changes it and every window
 * applies the same settings, live. */

export const DEFAULT_LOOK = { theme: 'light', accent: '#1dda63', font: 'brand', size: 'regular', name: '', logo: '', logoV: 0 };
export const DEFAULT_DOCK = { logo: 'cocoon', colour: 'dark', size: 'regular', hover: true, lines: true, newVoice: true, named: true, startMin: false, y: 0.38 };

export const ACCENTS = [
  ['#1dda63', 'Cocoon green'], ['#2f80ed', 'Ocean'], ['#7c5cff', 'Violet'], ['#ff5a4e', 'Coral'], ['#ff8a00', 'Sunset'],
  ['#e2b000', 'Gold'], ['#ec4899', 'Rose'], ['#12b5a6', 'Teal'], ['#5b5b57', 'Graphite'],
];
export const THEMES = { light: 'Light', dark: 'Dark', auto: 'Match this computer' };
export const FONTS = { brand: 'Space Grotesk (Cocoon)', system: 'System', rounded: 'Rounded', serif: 'Serif', mono: 'Typewriter' };
export const SIZES = { small: 'Small', regular: 'Regular', large: 'Large' };
const ZOOM = { small: 0.92, regular: 1, large: 1.12 };

/* Sinhala and Tamil always fall back to fonts that have those letters. */
const SCRIPTS = "'Noto Sans Sinhala', 'Iskoola Pota', 'Noto Sans Tamil', 'Latha', sans-serif";
const STACKS = {
  brand: "'Space Grotesk', -apple-system, BlinkMacSystemFont, 'Segoe UI'",
  system: "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui",
  rounded: "ui-rounded, 'SF Pro Rounded', -apple-system, 'Segoe UI Variable Display', 'Segoe UI'",
  serif: "ui-serif, 'New York', Georgia, 'Cambria', 'Times New Roman'",
  mono: "ui-monospace, 'SF Mono', Menlo, Consolas",
};

const rgb = (c) => { const n = parseInt(c.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const hex = (a) => '#' + a.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
/* t of the way from colour a to colour b */
export const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
const lum = (c) => { const [r, g, b] = rgb(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const validColour = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
/* Black or white text, whichever reads better on this colour. */
export const onColour = (c) => (lum(c) > 0.36 ? '#0a0a0a' : '#ffffff');

const dark = (L) => L.theme === 'dark' || (L.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);

/* Apply a look to this window. `zoom: false` for the fixed-size pill windows. */
export function applyLook(look, { zoom = true } = {}) {
  const L = { ...DEFAULT_LOOK, ...(look || {}) };
  const a = validColour(L.accent) ? L.accent.toLowerCase() : DEFAULT_LOOK.accent;
  const d = dark(L);
  const root = document.documentElement;
  root.dataset.theme = d ? 'dark' : 'light';
  const set = (k, v) => root.style.setProperty(k, v);
  set('--green', a);
  set('--green-dark', mix(a, '#000000', 0.14));
  set('--green-soft', d ? mix(a, '#151515', 0.8) : mix(a, '#ffffff', 0.88));
  set('--green-line', d ? mix(a, '#151515', 0.55) : mix(a, '#ffffff', 0.68));
  set('--green-ink', d ? mix(a, '#ffffff', 0.4) : mix(a, '#000000', 0.42));
  set('--on-green', onColour(a));
  set('--font', (STACKS[L.font] || STACKS.brand) + ', ' + SCRIPTS);
  if (zoom && document.body) {
    const z = ZOOM[L.size] || 1;
    document.body.style.zoom = z;
    /* Zoom scales 100vh too, so full-height layouts divide by it. */
    root.style.setProperty('--zoom', String(z));
  }
  return L;
}

/* Keep a window's look in step with the settings, including the computer
   switching between light and dark. */
export function followLook(api, first, opts) {
  let L = first;
  applyLook(L, opts);
  api.settings.onChange((s) => { L = s.look; applyLook(L, opts); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyLook(L, opts));
}

export const logoUrl = (L) => (L && L.logo ? 'app://brand/' + encodeURIComponent(L.logo) + '?v=' + (L.logoV || 0) : '');

/* The name at the top of a window: the Cocoon wordmark, or your own logo
   and name. Your own name is plain text: the "name." with a green dot is
   Cocoon's wordmark. */
export function brandEl(look) {
  const L = { ...DEFAULT_LOOK, ...(look || {}) };
  const el = document.createElement('div');
  if (!L.name && !L.logo) {
    el.className = 'wordmark';
    const dot = document.createElement('span'); dot.className = 'dot'; dot.textContent = '.';
    const prod = document.createElement('span'); prod.className = 'prod'; prod.textContent = 'notes';
    el.append('cocoon', dot, prod);
    return el;
  }
  el.className = 'brand';
  if (L.logo) { const img = document.createElement('img'); img.src = logoUrl(L); img.alt = ''; img.className = 'brand-logo'; el.append(img); }
  if (L.name) { const n = document.createElement('span'); n.className = 'brand-name'; n.textContent = L.name; el.append(n); }
  return el;
}

/* The Cocoon mark, drawn in pixels like the app icon: a cocoon hanging from
   a bar. The bar takes the text colour so it shows on dark and light. */
export function cocoonMark() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 28 19');
  svg.setAttribute('class', 'mark');
  svg.setAttribute('shape-rendering', 'crispEdges');
  const R = [
    [0, 0, 28, 3, 'bar'],
    [10, 3, 8, 2, 'hi'], [8, 5, 12, 2, 'hi'], [7, 7, 14, 4, 'lo'], [7, 11, 14, 2, 'hi'], [8, 13, 12, 2, 'hi'], [10, 15, 8, 2, 'lo'], [12, 17, 4, 2, 'hi'],
    [11, 5, 3, 2, 'shine'], [10, 7, 2, 2, 'shine'],
  ];
  for (const [x, y, w, hh, c] of R) {
    const r = document.createElementNS(ns, 'rect');
    r.setAttribute('x', x); r.setAttribute('y', y); r.setAttribute('width', w); r.setAttribute('height', hh); r.setAttribute('class', c);
    svg.append(r);
  }
  return svg;
}
