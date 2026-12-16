/* Cocoon Notes kit: markdown → HTML, markdown → Word (.docx), and Word / text
 * template → markdown. No dependencies; runs in any modern browser and in the
 * Cocoon Notes desktop app (which ships the same file, Apache 2.0 licensed).
 *
 *   NotesKit.toHtml(md)            safe HTML for display or rich copy
 *   NotesKit.toDocx(md, opts)      Blob of a .docx (opts.footer optional)
 *   NotesKit.readTemplate(file)    Promise<markdown> from .docx/.dotx/.md/.txt
 */
(function (root) {
  'use strict';

  /* ── markdown → blocks ─────────────────────────────────────────────── */
  function parse(md) {
    const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
    const blocks = [];
    let list = null, table = null;
    const end = () => { list = null; table = null; };
    for (const raw of lines) {
      const line = raw.replace(/\s+$/, '');
      const t = line.trim();
      if (!t) { end(); continue; }
      let m;
      if ((m = t.match(/^(#{1,6})\s+(.*)$/))) { end(); blocks.push({ type: 'h', level: m[1].length, text: m[2].replace(/\s+#+$/, '') }); continue; }
      if (/^\|.*\|$/.test(t)) {
        if (/^\|[\s:|-]+\|$/.test(t) && /-{2,}/.test(t)) continue; // separator row
        const cells = t.slice(1, -1).split('|').map((c) => c.trim());
        if (!table) { list = null; table = { type: 'table', rows: [] }; blocks.push(table); }
        table.rows.push(cells);
        continue;
      }
      if ((m = t.match(/^[-*+]\s+\[([ xX])\]\s*(.*)$/))) {
        if (!list || list.type !== 'ul') { table = null; list = { type: 'ul', items: [] }; blocks.push(list); }
        list.items.push({ text: m[2], todo: true, done: m[1] !== ' ' });
        continue;
      }
      if ((m = t.match(/^[-*+•]\s+(.*)$/))) {
        if (!list || list.type !== 'ul') { table = null; list = { type: 'ul', items: [] }; blocks.push(list); }
        list.items.push({ text: m[1] });
        continue;
      }
      if ((m = t.match(/^(\d+)[.)]\s+(.*)$/))) {
        if (!list || list.type !== 'ol') { table = null; list = { type: 'ol', start: +m[1], items: [] }; blocks.push(list); }
        list.items.push({ text: m[2] });
        continue;
      }
      if ((m = t.match(/^>\s?(.*)$/))) { end(); blocks.push({ type: 'quote', text: m[1] }); continue; }
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { end(); blocks.push({ type: 'hr' }); continue; }
      end();
      blocks.push({ type: 'p', text: t });
    }
    return blocks;
  }

  /* inline: **bold**, *italic* / _italic_, `code` → [{text, b, i, code}] */
  function inline(text) {
    const out = [];
    const re = /(\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*)\*|(?:^|(?<=\s))_([^_]+)_(?=\s|$|[.,;:!?])|`([^`]+)`)/g;
    let last = 0, m;
    const s = String(text || '');
    while ((m = re.exec(s))) {
      if (m.index > last) out.push({ text: s.slice(last, m.index) });
      if (m[2] != null || m[3] != null) out.push({ text: m[2] ?? m[3], b: true });
      else if (m[4] != null || m[5] != null) out.push({ text: m[4] ?? m[5], i: true });
      else out.push({ text: m[6], code: true });
      last = m.index + m[0].length;
    }
    if (last < s.length) out.push({ text: s.slice(last) });
    return out;
  }

  /* ── HTML ──────────────────────────────────────────────────────────── */
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const inlineHtml = (t) => inline(t).map((r) =>
    r.b ? '<strong>' + esc(r.text) + '</strong>' : r.i ? '<em>' + esc(r.text) + '</em>' : r.code ? '<code>' + esc(r.text) + '</code>' : esc(r.text)).join('');

  function toHtml(md) {
    return parse(md).map((b) => {
      if (b.type === 'h') { const l = Math.min(b.level, 4); return '<h' + l + '>' + inlineHtml(b.text) + '</h' + l + '>'; }
      if (b.type === 'p') return '<p>' + inlineHtml(b.text) + '</p>';
      if (b.type === 'quote') return '<blockquote>' + inlineHtml(b.text) + '</blockquote>';
      if (b.type === 'hr') return '<hr>';
      if (b.type === 'ul') return '<ul>' + b.items.map((it) => it.todo
        ? '<li class="todo' + (it.done ? ' done' : '') + '">' + inlineHtml(it.text) + '</li>'
        : '<li>' + inlineHtml(it.text) + '</li>').join('') + '</ul>';
      if (b.type === 'ol') return '<ol' + (b.start > 1 ? ' start="' + b.start + '"' : '') + '>' + b.items.map((it) => '<li>' + inlineHtml(it.text) + '</li>').join('') + '</ol>';
      if (b.type === 'table') {
        const [head, ...rows] = b.rows;
        return '<table><thead><tr>' + head.map((c) => '<th>' + inlineHtml(c) + '</th>').join('') + '</tr></thead><tbody>' +
          rows.map((r) => '<tr>' + head.map((_, i) => '<td>' + inlineHtml(r[i] || '') + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
      }
      return '';
    }).join('\n');
  }

  /* ── .docx writer ──────────────────────────────────────────────────── */
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const xesc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  const runs = (t, extra) => inline(t).map((r) =>
    '<w:r><w:rPr>' + (r.b || (extra && extra.b) ? '<w:b/><w:bCs/>' : '') + (r.i || (extra && extra.i) ? '<w:i/><w:iCs/>' : '') +
    (r.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' : '') + (extra && extra.color ? '<w:color w:val="' + extra.color + '"/>' : '') +
    (extra && extra.sz ? '<w:sz w:val="' + extra.sz + '"/><w:szCs w:val="' + extra.sz + '"/>' : '') +
    '</w:rPr><w:t xml:space="preserve">' + xesc(r.text) + '</w:t></w:r>').join('');
  const para = (inner, ppr) => '<w:p>' + (ppr ? '<w:pPr>' + ppr + '</w:pPr>' : '') + inner + '</w:p>';

  function docXml(md, opts) {
    const body = [];
    for (const b of parse(md)) {
      if (b.type === 'h') body.push(para(runs(b.text), '<w:pStyle w:val="' + (b.level === 1 ? 'Title' : 'Heading' + Math.min(b.level - 1, 3)) + '"/>'));
      else if (b.type === 'p') body.push(para(runs(b.text)));
      else if (b.type === 'quote') body.push(para(runs(b.text), '<w:pStyle w:val="Quote"/>'));
      else if (b.type === 'hr') body.push(para('', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D4D4D8"/></w:pBdr>'));
      else if (b.type === 'ul' || b.type === 'ol') {
        b.items.forEach((it, i) => {
          const mark = b.type === 'ol' ? (b.start + i) + '.' : it.todo ? (it.done ? '☑' : '☐') : '•';
          body.push(para('<w:r><w:t xml:space="preserve">' + mark + '\t</w:t></w:r>' + runs(it.text),
            '<w:pStyle w:val="ListParagraph"/><w:tabs><w:tab w:val="left" w:pos="360"/></w:tabs><w:ind w:left="360" w:hanging="360"/>'));
        });
      } else if (b.type === 'table') {
        const cols = b.rows[0].length;
        const cw = Math.floor(9638 / cols);
        let x = '<w:tbl><w:tblPr><w:tblStyle w:val="NotesTable"/><w:tblW w:w="5000" w:type="pct"/><w:tblLook w:firstRow="1"/></w:tblPr><w:tblGrid>' +
          Array.from({ length: cols }, () => '<w:gridCol w:w="' + cw + '"/>').join('') + '</w:tblGrid>';
        b.rows.forEach((r, ri) => {
          x += '<w:tr>' + (ri === 0 ? '<w:trPr><w:tblHeader/></w:trPr>' : '') + b.rows[0].map((_, ci) =>
            '<w:tc><w:tcPr><w:tcW w:w="' + cw + '" w:type="dxa"/>' + (ri === 0 ? '<w:shd w:val="clear" w:color="auto" w:fill="EAFBF0"/>' : '') + '</w:tcPr>' +
            para(runs(r[ci] || '', ri === 0 ? { b: true } : null), '<w:spacing w:before="40" w:after="40"/>') + '</w:tc>').join('') + '</w:tr>';
        });
        body.push(x + '</w:tbl>', para(''));
      }
    }
    if (opts && opts.footer) body.push(para(runs(opts.footer, { color: '8A8A8A', sz: 16 }), '<w:spacing w:before="360"/>'));
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="' + W + '"><w:body>' + body.join('') +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>';
  }

  const STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="' + W + '">' +
    '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Nirmala UI"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault>' +
    '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:after="200"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="0A0A0A"/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="320" w:after="100"/><w:pBdr><w:bottom w:val="single" w:sz="12" w:space="2" w:color="1DDA63"/></w:pBdr><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="0A0A0A"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="15B850"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="3"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="60"/></w:pPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="360"/><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="1DDA63"/></w:pBdr></w:pPr><w:rPr><w:i/><w:iCs/><w:color w:val="3F3F46"/></w:rPr></w:style>' +
    '<w:style w:type="table" w:styleId="NotesTable"><w:name w:val="Notes Table"/><w:tblPr><w:tblBorders>' +
    ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => '<w:' + s + ' w:val="single" w:sz="4" w:space="0" w:color="D4D4D8"/>').join('') +
    '</w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
    '</w:styles>';

  const CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>';
  const RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>';
  const DOC_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>';
  const core = (title) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    '<dc:title>' + xesc(title || 'Meeting notes') + '</dc:title><dc:creator>Cocoon Notes</dc:creator>' +
    '<dcterms:created xsi:type="dcterms:W3CDTF">' + new Date().toISOString().replace(/\.\d+Z$/, 'Z') + '</dcterms:created></cp:coreProperties>';

  /* A stored (uncompressed) zip is all a .docx needs. */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (u8) => { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function zip(files) {
    const enc = new TextEncoder();
    const d = new Date();
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const chunks = [], central = [];
    let offset = 0;
    for (const [name, content] of files) {
      const nameB = enc.encode(name), data = typeof content === 'string' ? enc.encode(content) : content;
      const crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
      lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, nameB.length, true); lh.setUint16(28, 0, true);
      chunks.push(new Uint8Array(lh.buffer), nameB, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
      ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
      ch.setUint16(28, nameB.length, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), nameB);
      offset += 30 + nameB.length + data.length;
    }
    const cdSize = central.reduce((n, c) => n + c.length, 0);
    const eocd = new DataView(new ArrayBuffer(22));
    eocd.setUint32(0, 0x06054b50, true); eocd.setUint16(8, files.length, true); eocd.setUint16(10, files.length, true);
    eocd.setUint32(12, cdSize, true); eocd.setUint32(16, offset, true);
    return new Blob([...chunks, ...central, new Uint8Array(eocd.buffer)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  }

  function toDocx(md, opts) {
    const title = ((parse(md).find((b) => b.type === 'h') || {}).text || 'Meeting notes').replace(/\*\*/g, '');
    return zip([
      ['[Content_Types].xml', CONTENT_TYPES], ['_rels/.rels', RELS], ['docProps/core.xml', core(title)],
      ['word/document.xml', docXml(md, opts)], ['word/styles.xml', STYLES], ['word/_rels/document.xml.rels', DOC_RELS],
    ]);
  }

  /* ── template reader: .docx/.dotx (unzipped in the browser), .md, .txt ── */
  async function unzipEntry(buf, wanted) {
    const v = new DataView(buf);
    let e = buf.byteLength - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('This file is not a Word document.');
    let p = v.getUint32(e + 16, true);
    const count = v.getUint16(e + 10, true);
    const dec = new TextDecoder();
    for (let i = 0; i < count; i++) {
      const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true);
      const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
      const local = v.getUint32(p + 42, true);
      const name = dec.decode(new Uint8Array(buf, p + 46, nlen));
      if (name === wanted) {
        const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
        const data = new Uint8Array(buf, start, csize);
        if (method === 0) return dec.decode(data);
        if (method !== 8 || typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open that Word file. Paste the template text instead.');
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return await new Response(stream).text();
      }
      p += 46 + nlen + xlen + clen;
    }
    throw new Error('No document text found in that file.');
  }

  function docxXmlToMarkdown(xml) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const body = doc.getElementsByTagNameNS(W, 'body')[0];
    if (!body) throw new Error('No document text found in that file.');
    const val = (el, tag) => { const x = el && el.getElementsByTagNameNS(W, tag)[0]; return x ? (x.getAttributeNS(W, 'val') || x.getAttribute('w:val') || '') : null; };
    const on = (rPr, tag) => { const v = val(rPr, tag); return v !== null && !/^(0|false|none)$/i.test(v); };
    const paraText = (p) => {
      let out = '';
      for (const r of p.getElementsByTagNameNS(W, 'r')) {
        let t = '';
        for (const n of r.childNodes) {
          if (n.localName === 't') t += n.textContent;
          else if (n.localName === 'tab') t += ' ';
          else if (n.localName === 'br' || n.localName === 'cr') t += ' ';
        }
        if (!t) continue;
        const rPr = r.getElementsByTagNameNS(W, 'rPr')[0];
        out += rPr && on(rPr, 'b') && t.trim() ? t.replace(/^(\s*)(.*?)(\s*)$/, '$1**$2**$3') : t;
      }
      return out.replace(/\*\*\*\*/g, '').replace(/\s+/g, ' ').trim();
    };
    /* First pass: what each block is. Many real templates never use heading
       styles, they just make a line bold and bigger, so size counts too. */
    const sizeOf = (p) => {
      let max = 0;
      for (const sz of p.getElementsByTagNameNS(W, 'sz')) max = Math.max(max, +(sz.getAttributeNS(W, 'val') || sz.getAttribute('w:val') || 0));
      return max;
    };
    const allBold = (p) => {
      let any = false;
      for (const r of p.getElementsByTagNameNS(W, 'r')) {
        const txt = [...r.getElementsByTagNameNS(W, 't')].map((t) => t.textContent).join('');
        if (!txt.trim()) continue;
        any = true;
        const rPr = r.getElementsByTagNameNS(W, 'rPr')[0];
        if (!(rPr && on(rPr, 'b'))) return false;
      }
      return any;
    };
    const items = [];
    for (const el of body.children) {
      if (el.localName === 'p') {
        const pPr = el.getElementsByTagNameNS(W, 'pPr')[0];
        const style = (val(pPr, 'pStyle') || '').toLowerCase();
        const outline = val(pPr, 'outlineLvl');
        const text = paraText(el);
        let level = 0, m;
        if (style === 'title') level = 1;
        else if ((m = style.match(/(?:heading|berschrift|titre|kop)\s*(\d)/))) level = Math.min(+m[1] + 1, 6);
        else if (outline !== null && /^\d$/.test(outline)) level = Math.min(+outline + 2, 6);
        items.push({ kind: 'p', el, pPr, text, level, size: sizeOf(el), bold: allBold(el) });
      } else if (el.localName === 'tbl') items.push({ kind: 'tbl', el });
    }
    const sizes = {};
    items.forEach((it) => { if (it.kind === 'p' && it.text && it.size) sizes[it.size] = (sizes[it.size] || 0) + it.text.length; });
    const bodySize = +(Object.entries(sizes).sort((x, y) => y[1] - x[1])[0] || [22])[0];
    const big = [...new Set(items.filter((it) => it.kind === 'p' && !it.level && it.text && it.text.length < 90 && it.size >= bodySize + 4 && (it.bold || it.size >= bodySize + 8)).map((it) => it.size))].sort((x, y) => y - x);
    const hasTitle = items.some((it) => it.level === 1);

    const lines = [];
    const gap = () => { if (lines.length && lines[lines.length - 1] !== '') lines.push(''); };
    for (const it of items) {
      if (it.kind === 'p') {
        let text = it.text;
        if (!text) { gap(); continue; }
        let level = it.level;
        if (!level && big.includes(it.size) && text.length < 90 && (it.bold || it.size >= bodySize + 8)) level = Math.min(big.indexOf(it.size) + (hasTitle ? 2 : 1), 6);
        if (level) { gap(); lines.push('#'.repeat(level) + ' ' + text.replace(/\*\*/g, '')); continue; }
        if (/^[☐☑□■✓✔]\s*/.test(text)) lines.push('- [ ] ' + text.replace(/^[☐☑□■✓✔]\s*/, ''));
        else if (it.pPr && it.pPr.getElementsByTagNameNS(W, 'numPr').length) lines.push('- ' + text);
        else if (/^[•·▪◦-]\s+/.test(text)) lines.push('- ' + text.replace(/^[•·▪◦-]\s+/, ''));
        else lines.push(text);
      } else {
        const el = it.el;
        const rows = [];
        for (const tr of el.getElementsByTagNameNS(W, 'tr')) {
          if (tr.parentNode !== el) continue;
          rows.push([...tr.getElementsByTagNameNS(W, 'tc')].filter((tc) => tc.parentNode === tr)
            .map((tc) => [...tc.getElementsByTagNameNS(W, 'p')].map(paraText).filter(Boolean).join(' ').replace(/\|/g, '/').replace(/\*\*/g, '') || ' '));
        }
        if (!rows.length) continue;
        const cols = Math.max(...rows.map((r) => r.length));
        const fmt = (r) => '| ' + Array.from({ length: cols }, (_, i) => r[i] || ' ').join(' | ') + ' |';
        gap();
        lines.push(fmt(rows[0]), '|' + ' --- |'.repeat(cols), ...rows.slice(1).map(fmt), '');
      }
    }
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  async function readTemplate(file) {
    const name = (file && file.name || '').toLowerCase();
    if (/\.(docx|dotx|docm)$/.test(name)) return docxXmlToMarkdown(await unzipEntry(await file.arrayBuffer(), 'word/document.xml'));
    if (/\.doc$/.test(name)) throw new Error('Old .doc files cannot be read. Save it as .docx in Word, or paste the text.');
    if (/\.(pdf|pages)$/.test(name)) throw new Error('Use a .docx, .md or .txt file, or paste the template text.');
    return String(await file.text()).replace(/\r\n?/g, '\n').trim();
  }

  const api = { parse, inline, toHtml, toDocx, readTemplate, docxXmlToMarkdown };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.NotesKit = api;
})(typeof window !== 'undefined' ? window : globalThis);
