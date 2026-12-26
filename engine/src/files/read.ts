/** Text out of files people add. Every size is looked at before anything is unpacked. */
import { unzipSync } from 'fflate';

export interface ReadFile { kind: 'text' | 'picture'; text: string; pages: number; width?: number; height?: number; type?: string }
export const MOST_BYTES = 15_000_000;
export const MOST_TEXT = 1_200_000;
const NAMES = /\.(pdf|docx|xlsx|csv|txt|md|markdown|json|html?|js|ts|py|log|png|jpe?g|webp)$/i;
export const canRead = (name: string): boolean => NAMES.test(name);

export async function readFile(name: string, bytes: Uint8Array): Promise<ReadFile> {
  if (bytes.length === 0) throw new Error('This file is empty.');
  if (bytes.length > MOST_BYTES) throw new Error('This file is too large. 15 MB is the most.');
  const kind = NAMES.exec(name)?.[1]?.toLowerCase();
  if (!kind) throw new Error('This kind of file cannot be read. PDF, Word, Excel, CSV, text and pictures work.');
  const pic = picture(bytes);
  if (pic) return { kind: 'picture', text: '', pages: 1, ...pic };
  if (/^(png|jpe?g|webp)$/.test(kind)) throw new Error('This is not a picture.');
  let r: { text: string; pages: number };
  if (kind === 'pdf') r = await pdf(bytes);
  else if (kind === 'docx') r = { text: docx(bytes), pages: 1 };
  else if (kind === 'xlsx') r = { text: sheets(xlsx(bytes)), pages: 1 };
  else {
    if (bytes.subarray(0, 4000).includes(0)) throw new Error('This file does not hold text.');
    const t = new TextDecoder('utf-8').decode(bytes);
    r = { text: /^html?$/.test(kind) ? fromHtml(t) : t, pages: 1 };
  }
  const text = clean(r.text);
  if (!text) throw new Error('No text was found in this file. A scan without text cannot be read, a picture of it can.');
  return { kind: 'text', text: text.slice(0, MOST_TEXT), pages: r.pages };
}
/** Signs nobody can see are taken out, so a file cannot whisper to the model behind the reader's back. */
export const clean = (s: string): string => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\u{e0000}-\u{e007f}]/gu, '').replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();

async function pdf(bytes: Uint8Array): Promise<{ text: string; pages: number }> {
  if (!new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-')) throw new Error('This is not a PDF.');
  const { getDocumentProxy } = await import('unpdf');
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try { doc = await getDocumentProxy(new Uint8Array(bytes), { isEvalSupported: false, verbosity: 0 } as never); } catch { throw new Error('This PDF cannot be opened. It may be damaged or need a password.'); }
  let text = '';
  const pages = Math.min(doc.numPages, 1000);
  for (let i = 1; i <= pages && text.length < MOST_TEXT; i++) {
    const c = await (await doc.getPage(i)).getTextContent();
    let line = '';
    for (const it of c.items as { str?: string; hasEOL?: boolean }[]) { line += it.str ?? ''; if (it.hasEOL) line += '\n'; }
    text += `${line}\n\n`;
  }
  return { text, pages: doc.numPages };
}

/** Opens only the parts that are asked for, and only when they stay small. */
function parts(bytes: Uint8Array, want: RegExp): Record<string, string> {
  let all = 0;
  let out: Record<string, Uint8Array>;
  try {
    out = unzipSync(bytes, {
      filter: (f) => {
        if (!want.test(f.name)) return false;
        all += f.originalSize;
        if (all > 60_000_000 || f.originalSize > 40_000_000 || (f.size > 0 && f.originalSize / f.size > 400)) throw new Error('large');
        return true;
      },
    });
  } catch (e) { throw new Error((e as Error).message === 'large' ? 'This file unpacks to something far too large.' : 'This file is damaged.'); }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, new TextDecoder().decode(v)]));
}
const plain = (s: string): string => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_m, e: string) => {
  const n = ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()];
  if (n) return n;
  const c = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : '';
});
function docx(bytes: Uint8Array): string {
  const p = parts(bytes, /^word\/(document|footnotes|endnotes)\.xml$/);
  if (!p['word/document.xml']) throw new Error('This is not a Word file.');
  return Object.values(p).map((x) => plain(x.replace(/<w:del\b[\s\S]*?<\/w:del>/g, '').replace(/<w:tab\/>/g, '\t').replace(/<w:(br|cr)[^>]*\/>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<\/w:tc>/g, '\t').replace(/<w:instrText[\s\S]*?<\/w:instrText>/g, '').replace(/<[^>]+>/g, ''))).join('\n\n');
}
export type Rows = { name: string; rows: string[][] };
export function xlsx(bytes: Uint8Array): Rows[] {
  const p = parts(bytes, /^xl\/(workbook\.xml|sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/);
  if (!p['xl/workbook.xml']) throw new Error('This is not an Excel file.');
  const strings = [...(p['xl/sharedStrings.xml'] ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1]!.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => plain(t[1]!)).join(''));
  const names = [...p['xl/workbook.xml'].matchAll(/<sheet [^>]*name="([^"]*)"/g)].map((m) => plain(m[1]!));
  let cells = 0;
  return Object.keys(p).filter((k) => k.includes('/sheet')).sort((a, b) => parseInt(/\d+/.exec(a.split('/').pop()!)![0]) - parseInt(/\d+/.exec(b.split('/').pop()!)![0])).map((k, i) => ({
    name: names[i] ?? `Sheet ${i + 1}`,
    rows: [...p[k]!.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)].map((row) => {
      const out: string[] = [];
      for (const c of (row[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        if (++cells > 400_000) throw new Error('This table is too large.');
        const ref = /r="([A-Z]{1,3})\d+"/.exec(c[1]!)?.[1];
        const at = ref ? [...ref].reduce((a, l) => a * 26 + l.charCodeAt(0) - 64, 0) - 1 : out.length;
        if (at > 2000) continue;
        const kind = /t="(\w+)"/.exec(c[1]!)?.[1];
        const v = /<v>([\s\S]*?)<\/v>/.exec(c[2] ?? '')?.[1] ?? '';
        while (out.length < at) out.push('');
        out[at] = kind === 's' ? (strings[Number(v)] ?? '') : kind === 'inlineStr' ? plain([...(c[2] ?? '').matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')) : kind === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : plain(v);
      }
      return out;
    }),
  }));
}
const sheets = (s: Rows[]): string => s.map((x) => `Sheet: ${x.name}\n${x.rows.map((r) => r.join(' | ')).join('\n')}`).join('\n\n');
const fromHtml = (s: string): string => plain(s.replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' '));

/** Size of a picture out of its first bytes. */
export function picture(b: Uint8Array): { type: string; width: number; height: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50) return { type: 'image/png', width: v.getUint32(16), height: v.getUint32(20) };
  if (b.length > 30 && b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) {
    const k = String.fromCharCode(...b.subarray(12, 16));
    if (k === 'VP8X') return { type: 'image/webp', width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)) };
    if (k === 'VP8 ') return { type: 'image/webp', width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
    if (k === 'VP8L') { const n = v.getUint32(21, true); return { type: 'image/webp', width: (n & 0x3fff) + 1, height: ((n >> 14) & 0x3fff) + 1 }; }
    return null;
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1]!;
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: 'image/jpeg', height: v.getUint16(i + 5), width: v.getUint16(i + 7) };
      if (m === 0xff || (m >= 0xd0 && m <= 0xd9) || m === 1) { i += m === 0xff ? 1 : 2; continue; }
      i += 2 + v.getUint16(i + 2);
    }
  }
  return null;
}
