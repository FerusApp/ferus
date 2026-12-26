/** Makes Excel and Word files out of plain text, for workers that hand something in. */
import { strToU8, zipSync } from 'fflate';

const x = (s: string): string => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Comma separated text to rows, with quotes as spreadsheets write them. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inside = false;
  const s = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  const first = s.slice(0, s.indexOf('\n') < 0 ? s.length : s.indexOf('\n'));
  const cut = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0]!;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (inside) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else inside = false; } else cell += c; }
    else if (c === '"' && cell === '') inside = true;
    else if (c === cut) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (inside) throw new Error('A quote in this table is not closed.');
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}
/** A cell that starts like a formula is written as text, so opening the file never runs anything. */
export function fromRows(text: string): Uint8Array {
  const rows = parseCsv(text);
  const col = (n: number): string => (n < 26 ? '' : col(Math.floor(n / 26) - 1)) + String.fromCharCode(65 + (n % 26));
  const sheet = rows.map((r, i) => `<row r="${i + 1}">${r.map((c, k) => (/^-?\d{1,15}(\.\d+)?$/.test(c.trim()) ? `<c r="${col(k)}${i + 1}"><v>${c.trim()}</v></c>` : `<c r="${col(k)}${i + 1}" t="inlineStr"><is><t xml:space="preserve">${x(c)}</t></is></c>`)).join('')}</row>`).join('');
  return zipSync({
    '[Content_Types].xml': strToU8(`${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    '_rels/.rels': strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`${HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Result" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    'xl/worksheets/sheet1.xml': strToU8(`${HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheet}</sheetData></worksheet>`),
  });
}
export function toDocx(text: string): Uint8Array {
  const run = (s: string, big = 0): string => s.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((p) => { const b = /^\*\*[^*]+\*\*$/.test(p); return `<w:r><w:rPr>${b || big ? '<w:b/>' : ''}${big ? `<w:sz w:val="${big}"/>` : ''}</w:rPr><w:t xml:space="preserve">${x(b ? p.slice(2, -2) : p)}</w:t></w:r>`; }).join('');
  const body = text.replace(/\r\n?/g, '\n').split('\n').map((l) => { const h = /^(#{1,4})\s+(.*)$/.exec(l); return `<w:p>${h ? run(h[2]!, 40 - h[1]!.length * 5) : run(l)}</w:p>`; }).join('');
  return zipSync({
    '[Content_Types].xml': strToU8(`${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`),
    '_rels/.rels': strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`),
    'word/document.xml': strToU8(`${HEAD}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`),
  });
}
