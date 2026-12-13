// A small PDF writer: pages of text in the standard Helvetica faces, lines, boxes and dots, in points from
// the top left. Everything is made on the phone; nothing is sent anywhere. Text is set in WinAnsi, so
// curly quotes, en dashes, the middle dot and accented letters print; anything else falls back to "?".
// Pure, tested in test/clinician.test.js.

// Advance widths (thousandths of the size) for characters 32 to 126, from Adobe's Helvetica metrics
const REGULAR = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
// The WinAnsi codes for the few characters outside Latin-1 that the summary uses, with their widths
const EXTRA = { '‘': [0x91, 222, 278], '’': [0x92, 222, 278], '“': [0x93, 333, 500], '”': [0x94, 333, 500], '•': [0x95, 350, 350], '–': [0x96, 556, 556], '—': [0x97, 1000, 1000], '…': [0x85, 1000, 1000], '×': [0xd7, 584, 584], '·': [0xb7, 278, 278], '−': [45, 333, 333], '\u00a0': [32, 278, 278] };

/** One character as its WinAnsi code and its width at size 1000. */
function glyph(ch, bold) {
  const c = ch.codePointAt(0);
  if (c >= 32 && c <= 126) return [c, (bold ? BOLD : REGULAR)[c - 32]];
  if (EXTRA[ch]) return [EXTRA[ch][0], EXTRA[ch][bold ? 2 : 1]];
  if (c >= 160 && c <= 255) return [c, 556];
  if (c === 10 || c === 9) return [32, 278];
  return [63, bold ? 611 : 556];
}

/** How wide a string sets, in points. */
export const measure = (s, size, bold = false) => [...String(s)].reduce((w, ch) => w + glyph(ch, bold)[1], 0) * size / 1000;

/** Words broken into lines no wider than width. A word longer than the line is broken where it must. */
export function wrap(s, width, size, bold = false) {
  const out = [];
  for (const para of String(s).split('\n')) {
    let line = '';
    for (const word of para.split(/ +/)) {
      const next = line ? `${line} ${word}` : word;
      if (measure(next, size, bold) <= width || !line) line = next;
      else { out.push(line); line = word; }
      while (measure(line, size, bold) > width && line.length > 1) {
        let k = line.length - 1;
        while (k > 1 && measure(line.slice(0, k), size, bold) > width) k--;
        out.push(line.slice(0, k)); line = line.slice(k);
      }
    }
    out.push(line);
  }
  return out;
}

const num = v => (Math.round(v * 100) / 100).toString();
const rgb = ([r, g, b]) => `${num(r)} ${num(g)} ${num(b)}`;
/** A string as a PDF literal, every byte printable ASCII. */
const literal = (s, bold) => `(${[...String(s)].map(ch => {
  const c = glyph(ch, bold)[0];
  return c === 40 || c === 41 || c === 92 ? `\\${String.fromCharCode(c)}` : c < 32 || c > 126 ? `\\${c.toString(8).padStart(3, '0')}` : String.fromCharCode(c);
}).join('')})`;

/** A new document. width and height in points (A4 is 595.28 × 841.89, Letter 612 × 792). */
export function pdfDoc({ width, height, title = '' }) {
  const pages = [];
  let ops = null;
  const Y = y => num(height - y);
  const doc = {
    width, height,
    get pageCount() { return pages.length; },
    addPage() { ops = []; pages.push(ops); return doc; },
    /** Draws on an earlier page (a footer, once the page count is known), then carries on where it was. */
    onPage(k, draw) { const was = ops; ops = pages[k]; draw(); ops = was; return doc; },
    text(x, y, s, { size = 9, bold = false, color = [0, 0, 0], align = 'left' } = {}) {
      const w = align === 'left' ? 0 : measure(s, size, bold);
      const x0 = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
      ops.push(`BT /${bold ? 'F2' : 'F1'} ${num(size)} Tf ${rgb(color)} rg ${num(x0)} ${Y(y)} Td ${literal(s, bold)} Tj ET`);
      return doc;
    },
    line(x1, y1, x2, y2, { width: lw = 0.5, color = [0, 0, 0], dash = null } = {}) {
      ops.push(`q ${num(lw)} w ${rgb(color)} RG ${dash ? `[${dash.map(num).join(' ')}] 0 d ` : ''}${num(x1)} ${Y(y1)} m ${num(x2)} ${Y(y2)} l S Q`);
      return doc;
    },
    polyline(points, { width: lw = 1, color = [0, 0, 0], dash = null } = {}) {
      if (points.length < 2) return doc;
      const path = points.map(([x, y], k) => `${num(x)} ${Y(y)} ${k ? 'l' : 'm'}`).join(' ');
      ops.push(`q ${num(lw)} w 1 J 1 j ${rgb(color)} RG ${dash ? `[${dash.map(num).join(' ')}] 0 d ` : ''}${path} S Q`);
      return doc;
    },
    rect(x, y, w, h, { fill = [0, 0, 0] } = {}) {
      ops.push(`q ${rgb(fill)} rg ${num(x)} ${Y(y + h)} ${num(w)} ${num(h)} re f Q`);
      return doc;
    },
    dot(x, y, r, { fill = [0, 0, 0] } = {}) {
      const k = 0.5523 * r, cy = height - y;
      ops.push(`q ${rgb(fill)} rg ${num(x + r)} ${num(cy)} m ${num(x + r)} ${num(cy + k)} ${num(x + k)} ${num(cy + r)} ${num(x)} ${num(cy + r)} c ${num(x - k)} ${num(cy + r)} ${num(x - r)} ${num(cy + k)} ${num(x - r)} ${num(cy)} c ${num(x - r)} ${num(cy - k)} ${num(x - k)} ${num(cy - r)} ${num(x)} ${num(cy - r)} c ${num(x + k)} ${num(cy - r)} ${num(x + r)} ${num(cy - k)} ${num(x + r)} ${num(cy)} c f Q`);
      return doc;
    },
    /** The finished file. */
    bytes() {
      const objects = [];
      const add = body => { objects.push(body); return objects.length; };
      const catalog = add(null), pagesId = add(null);
      const font = name => add(`<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`);
      const f1 = font('Helvetica'), f2 = font('Helvetica-Bold');
      const info = add(`<< /Title ${literal(title)} /Producer (Back Story) >>`);
      const kids = pages.map(p => {
        const stream = p.join('\n');
        const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
        return add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${num(width)} ${num(height)}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${content} 0 R >>`);
      });
      objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
      objects[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
      let out = '%PDF-1.4\n';
      const offsets = objects.map((body, i) => { const at = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
      const xref = out.length;
      out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
      out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
      // Every character is ASCII, so each is one byte
      return Uint8Array.from(out, ch => ch.charCodeAt(0));
    },
  };
  return doc;
}
