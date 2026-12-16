/* Downloads: one meeting, or every meeting at once. All made on this
 * computer; nothing here goes online.
 *
 * What a download can hold is the meeting folder and nothing else: never
 * settings, API keys, the Cocoon Cloud code or voice prints (those live
 * elsewhere), and never a file a link points outside the folder.
 *
 * "Download all" is a backup: the zip holds each meeting folder as it is on
 * disk, so unzipping it into the meetings folder puts the meetings back.
 * Locked zips use WinZip AES-256 (AE-2), the standard 7-Zip, Keka and
 * The Unarchiver open; the password is used once and never kept.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, session } from 'electron';
import * as lib from './library.js';
import * as sync from './sync.js';
import { getSettings } from './store.js';
import '../shared/notetaker-kit.js';   // sets globalThis.NotesKit

const kit = globalThis.NotesKit;
const deflate = promisify(zlib.deflateRaw);
const pbkdf2 = promisify(crypto.pbkdf2);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const MEDIA = new Set(['recording']);   // an imported recording: big, only when asked for
const LIMIT = 0xffff0000;                        // a plain zip tops out near 4 GB
export const MIN_PASSWORD = 8;

/* ── what is in a meeting folder ── */
async function walk(dir, rel, media, out) {
  let items;
  try { items = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const it of items) {
    if (it.name.startsWith('.') || it.name.endsWith('.tmp')) continue;
    if (!rel && MEDIA.has(it.name) && !media) continue;
    const full = path.join(dir, it.name), r = rel ? rel + '/' + it.name : it.name;
    const st = await fsp.lstat(full).catch(() => null);
    if (!st || st.isSymbolicLink()) continue;            // never follow a link out of the folder
    if (st.isDirectory()) await walk(full, r, media, out);
    else if (st.isFile()) out.push({ full, rel: r, size: st.size });
  }
  return out;
}
const meetingIds = (ids) => (ids && ids.length ? ids : lib.list('').map((m) => m.id));
const folderOf = (id) => lib.get(id).dir;

/* Counts and sizes for the download sheet. */
export async function sizes(ids) {
  let files = 0, bytes = 0, media = 0;
  const list = meetingIds(ids);
  for (const id of list) {
    let d; try { d = folderOf(id); } catch { continue; }
    for (const f of await walk(d, '', true, [])) { files++; bytes += f.size; if (MEDIA.has(f.rel.split('/')[0])) media += f.size; }
  }
  return { meetings: list.length, files, bytes: bytes - media, media };
}

/* ── zip, written straight to disk a file at a time ── */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = zlib.crc32 ? (b) => zlib.crc32(b) >>> 0 : (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/* WinZip AES-256: PBKDF2-SHA1 (1000 rounds, the format's own), AES in CTR
   mode with a little-endian counter from 1, then a 10-byte HMAC-SHA1. */
async function aes(data, password) {
  const salt = crypto.randomBytes(16);
  const dk = await pbkdf2(Buffer.from(password, 'utf8'), salt, 1000, 66, 'sha1');
  const key = dk.subarray(0, 32), macKey = dk.subarray(32, 64), check = dk.subarray(64, 66);
  const out = Buffer.alloc(data.length);
  const ecb = crypto.createCipheriv('aes-256-ecb', key, null);
  ecb.setAutoPadding(false);
  const STEP = 1 << 16;
  for (let off = 0, block = 1; off < data.length; off += STEP) {
    const n = Math.min(STEP, data.length - off), blocks = Math.ceil(n / 16);
    const ctr = Buffer.alloc(blocks * 16);
    for (let i = 0; i < blocks; i++) ctr.writeBigUInt64LE(BigInt(block + i), i * 16);
    const ks = ecb.update(ctr);
    for (let i = 0; i < n; i++) out[off + i] = data[off + i] ^ ks[i];
    block += blocks;
  }
  const mac = crypto.createHmac('sha1', macKey).update(out).digest().subarray(0, 10);
  return Buffer.concat([salt, check, out, mac]);
}

function dosTime(d = new Date()) {
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}

export async function zipTo(file, password) {
  const fh = await fsp.open(file, 'w', 0o600);
  const central = [];
  let offset = 0, count = 0;
  const { time, date } = dosTime();
  const write = async (b) => { await fh.write(b); offset += b.length; };
  const entry = async (name, data, { dir = false, mode = 0o600 } = {}) => {
    const nameB = Buffer.from(name, 'utf8');
    let method = 0, body = data || Buffer.alloc(0), flags = 0x0800, need = 20, outMethod = 0, crc = dir ? 0 : crc32(body), extra = Buffer.alloc(0);
    if (!dir && body.length > 64) {
      const z = await deflate(body, { level: 6 });
      if (z.length < body.length) { method = 8; body = z; }
    }
    outMethod = method;
    if (!dir && password) {
      body = await aes(body, password);
      flags |= 1; need = 51; outMethod = 99; crc = 0;
      extra = Buffer.alloc(11);
      extra.writeUInt16LE(0x9901, 0); extra.writeUInt16LE(7, 2); extra.writeUInt16LE(2, 4);
      extra.write('AE', 6, 'latin1'); extra.writeUInt8(3, 8); extra.writeUInt16LE(method, 9);
    }
    const size = dir ? 0 : data.length;
    if (offset + 30 + nameB.length + extra.length + body.length > LIMIT || size > LIMIT) throw Object.assign(new Error('too_big'), { code: 'too_big' });
    const at = offset;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(need, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(outMethod, 8);
    lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(size, 22); lh.writeUInt16LE(nameB.length, 26); lh.writeUInt16LE(extra.length, 28);
    await write(lh); await write(nameB); if (extra.length) await write(extra); if (body.length) await write(body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE((3 << 8) | 63, 4); ch.writeUInt16LE(need, 6); ch.writeUInt16LE(flags, 8);
    ch.writeUInt16LE(outMethod, 10); ch.writeUInt16LE(time, 12); ch.writeUInt16LE(date, 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(size, 24); ch.writeUInt16LE(nameB.length, 28); ch.writeUInt16LE(extra.length, 30);
    /* Unix permissions: only you can read what comes out of the zip. */
    ch.writeUInt32LE((((dir ? 0o040700 : 0o100000 | mode) << 16) | (dir ? 0x10 : 0)) >>> 0, 38);
    ch.writeUInt32LE(at, 42);
    central.push(ch, nameB, extra);
    count++;
  };
  return {
    add: (name, data) => entry(name, Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8')),
    dir: (name) => entry(name.endsWith('/') ? name : name + '/', null, { dir: true }),
    async finish() {
      if (count > 0xfffe) throw Object.assign(new Error('too_many'), { code: 'too_many' });
      const start = offset;
      for (const c of central) if (c.length) await write(c);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(count, 8); eocd.writeUInt16LE(count, 10);
      eocd.writeUInt32LE(offset - start, 12); eocd.writeUInt32LE(start, 16);
      await write(eocd);
      await fh.close();
    },
    async abort() { try { await fh.close(); } catch { /* closed */ } await fsp.rm(file, { force: true }).catch(() => {}); },
  };
}

const README = (n, locked, media) => [
  'Cocoon Notes: your meetings',
  '============================',
  '',
  n + (n === 1 ? ' meeting' : ' meetings') + ', downloaded ' + new Date().toLocaleString('en-GB') + '.',
  '',
  'Each folder is one meeting, exactly as Cocoon Notes keeps it:',
  '  notes.md        the finished notes',
  '  transcript.md   who said what, with times',
  '  my-notes.md     what you typed during the meeting',
  '  insights.json   topics, people and talk time',
  '  meeting.json    title, date, language and the list of pictures',
  '  screenshots/, sketches/, photos/   pictures from the meeting',
  media ? '  recording/      the imported recording, where you kept a copy' : '  (imported recordings were left out of this download)',
  '',
  'The .md files open in any text editor, Word, Notion or Obsidian.',
  '',
  'To put meetings back into Cocoon Notes, unzip this and move the meeting',
  'folders into your Cocoon Notes folder (Settings shows where it is).',
  '',
  locked
    ? 'This zip is locked with the password you chose. Cocoon Notes does not keep it.\nOpen it with 7-Zip (Windows), Keka or The Unarchiver (Mac).'
    : 'This copy is not locked. Keep it somewhere only you can open,\nor download it again with a password.',
  '',
].join('\n');

const stamp = () => new Date().toISOString().slice(0, 10);
const fileSafe = (s) => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Meeting';

/* A zip of one meeting or many. onStep(done, total) reports progress. */
export async function writeZip(file, { ids, media = false, password = '' } = {}, onStep = () => {}) {
  if (password && String(password).length < MIN_PASSWORD) throw Object.assign(new Error('short_password'), { code: 'short_password' });
  const list = meetingIds(ids);
  const z = await zipTo(file, password || '');
  try {
    let done = 0;
    const plan = [];
    for (const id of list) {
      let d; try { d = folderOf(id); } catch { continue; }
      plan.push({ id: path.basename(d), files: await walk(d, '', media, []) });
    }
    const total = plan.reduce((n, p) => n + p.files.length, 0) || 1;
    await z.add('READ ME.txt', README(plan.length, !!password, media));
    for (const p of plan) {
      await z.dir(p.id);
      for (const f of p.files) {
        await z.add(p.id + '/' + f.rel, await fsp.readFile(f.full));
        onStep(++done, total);
      }
    }
    await z.finish();
    return { meetings: plan.length, files: done };
  } catch (e) { await z.abort(); throw e; }
}

/* ── one meeting as a document ── */
let fontCss = '';
function brandFont() {
  if (fontCss) return fontCss;
  try {
    const b64 = fs.readFileSync(path.join(HERE, '..', 'vendor', 'space-grotesk-latin.woff2')).toString('base64');
    fontCss = "@font-face{font-family:'Space Grotesk';src:url(data:font/woff2;base64," + b64 + ") format('woff2');font-weight:300 700}";
  } catch { fontCss = ' '; }
  return fontCss;
}
const PAGE_CSS = `
body{font:11pt/1.55 -apple-system,'Segoe UI','Nirmala UI','Sinhala MN','Tamil Sangam MN',sans-serif;color:#1b1b1b;margin:0}
h1,h2,h3,h4{font-family:'Space Grotesk',-apple-system,'Segoe UI',sans-serif;line-height:1.25;margin:1.2em 0 .4em}
h1{font-size:22pt;margin-top:0}h2{font-size:15pt;border-bottom:1px solid #e6e6e1;padding-bottom:4px}h3{font-size:12pt}
p,li{margin:.3em 0}ul,ol{padding-left:1.3em}blockquote{margin:.6em 0;padding:.4em .9em;border-left:3px solid #1ed660;background:#f4fbf6}
table{border-collapse:collapse;width:100%;margin:.6em 0;font-size:10pt}th,td{border:1px solid #e3e3de;padding:5px 8px;text-align:left}th{background:#eafbf0}
code{font-family:Menlo,Consolas,monospace;font-size:9.5pt;background:#f3f3f0;padding:0 3px;border-radius:3px}
li.todo{list-style:none;margin-left:-1.1em}li.todo::before{content:'☐  '}li.todo.done::before{content:'☑  '}
.foot{margin-top:2.4em;color:#8a8a8a;font-size:8.5pt}`;

export function pageHtml(md, title) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; font-src data:">' +
    '<title>' + esc(title || 'Meeting notes') + '</title><style>' + brandFont() + PAGE_CSS + '</style></head><body>' +
    kit.toHtml(md) + '<p class="foot">Written with Cocoon Notes · mycocoon.life</p></body></html>';
}

/* Printed in a sealed window: no scripts, no network, nothing kept. */
export async function toPdf(md, title) {
  const html = pageHtml(md, title);
  const ses = session.fromPartition('cocoon-print');
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(data|about|file):/.test(d.url) }));
  const w = new BrowserWindow({ show: false, webPreferences: { session: ses, javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, images: true } });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  let tmp = '';
  try {
    const url = 'data:text/html;charset=utf-8;base64,' + Buffer.from(html, 'utf8').toString('base64');
    if (url.length < 1_900_000) await w.loadURL(url);
    else {   // a very long transcript: a private temp file, gone straight after
      tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cocoon-print-')), 'notes.html');
      fs.writeFileSync(tmp, html, { mode: 0o600 });
      await w.loadFile(tmp);
    }
    return await w.webContents.printToPDF({
      pageSize: 'A4', printBackground: true, margins: { top: 0.7, bottom: 0.7, left: 0.75, right: 0.75 },
      displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: '<div style="font-size:7px;width:100%;text-align:center;color:#999"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    });
  } finally {
    w.destroy();
    if (tmp) fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  }
}

export async function asDocument(id, format, { transcript = false } = {}) {
  const { md, m } = sync.readableNote(id, { transcript });
  const base = fileSafe(m.title || 'Meeting notes') + ' ' + String(m.started || '').slice(0, 10);
  if (format === 'md') return { name: base.trim() + '.md', data: Buffer.from(md, 'utf8'), filter: { name: 'Markdown', extensions: ['md'] } };
  if (format === 'docx') {
    const blob = kit.toDocx(md, { footer: 'Written with Cocoon Notes · mycocoon.life' });
    return { name: base.trim() + '.docx', data: Buffer.from(await blob.arrayBuffer()), filter: { name: 'Word', extensions: ['docx'] } };
  }
  if (format === 'pdf') return { name: base.trim() + '.pdf', data: await toPdf(md, m.title), filter: { name: 'PDF', extensions: ['pdf'] } };
  throw new Error('bad_format');
}

export const zipName = (ids) => {
  if (ids && ids.length === 1) { try { const m = lib.get(ids[0]); return fileSafe(m.title || 'Meeting') + ' ' + String(m.started || '').slice(0, 10) + '.zip'; } catch { /* below */ } }
  return 'Cocoon Notes meetings ' + stamp() + '.zip';
};
export const meetingsRoot = () => getSettings().meetingsDir;
