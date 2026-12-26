/** Keeps files, cuts them into pieces and finds the right ones for a question. */
import { newId, nowSec, sha, type Db } from '../db.ts';
import { readInThread } from '../tools/bench.ts';
import { canRead } from './read.ts';

export interface FileInfo { id: string; name: string; kind: 'text' | 'picture'; type: string | null; size: number; letters: number; pages: number; hash: string }
export interface Piece { file: string; name: string; text: string; place: number }
const PIECE = 1400;
/** Files for a single question are deleted after a day. Files of an AI stay as long as the AI does. */
export const SHORT = 24 * 3600;
export const cleanName = (n: string): string => (n.replace(/[\u0000-\u001f\u007f<>:"/\\|?*\u200b-\u200f\u202a-\u202e]/g, ' ').replace(/\s+/g, ' ').trim().slice(-120) || 'file');

export function cut(text: string): string[] {
  const out: string[] = [];
  let now = '';
  for (const p of text.split(/\n{2,}/)) {
    for (const s of p.length > PIECE ? p.match(new RegExp(`[\\s\\S]{1,${PIECE}}(?:\\s|$)|[\\s\\S]{1,${PIECE}}`, 'g'))! : [p]) {
      if (now && now.length + s.length > PIECE) { out.push(now); now = ''; }
      now += (now ? '\n\n' : '') + s.trim();
    }
  }
  if (now) out.push(now);
  return out;
}
export class Shelf {
  readonly db: Db;
  constructor(db: Db) { this.db = db; }

  async add(wallet: string, rawName: string, bytes: Uint8Array, keep: boolean): Promise<FileInfo> {
    const name = cleanName(rawName);
    if (!canRead(name)) throw new Error('This kind of file cannot be read. PDF, Word, Excel, CSV, text and pictures work.');
    const used = (this.db.prepare('SELECT COALESCE(SUM(size), 0) s, COUNT(*) c FROM files WHERE wallet = ?').get(wallet) as { s: number; c: number });
    if (used.s + bytes.length > 300_000_000 || used.c >= 500) throw new Error('This wallet already keeps a lot of files. Delete some first.');
    const r = await readInThread(name, bytes);
    if (r.kind === 'picture' && (Math.max(r.width!, r.height!) > 1600 || bytes.length > 4_000_000)) throw new Error('This picture is too large. 1600 pixels on the longer side is the most.');
    const f: FileInfo = { id: newId(), name, kind: r.kind, type: r.type ?? null, size: bytes.length, letters: r.text.length, pages: r.pages, hash: sha(bytes) };
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO files (id, wallet, name, kind, type, size, letters, pages, hash, made, until, bytes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(f.id, wallet, name, f.kind, f.type, f.size, f.letters, f.pages, f.hash, nowSec(), keep ? null : nowSec() + SHORT, r.kind === 'picture' ? Buffer.from(bytes) : null);
      const put = this.db.prepare('INSERT INTO pieces (text, file, place) VALUES (?,?,?)');
      cut(r.text).forEach((t, i) => put.run(t, f.id, i));
    })();
    return f;
  }
  get(id: string): (FileInfo & { wallet: string; bytes: Buffer | null; until: number | null }) | undefined {
    return this.db.prepare('SELECT * FROM files WHERE id = ? AND (until IS NULL OR until > ?)').get(id, nowSec()) as never;
  }
  /** Only files of this wallet. Anything else does not exist for the one who asks. */
  mine(wallet: string, ids: string[]): (FileInfo & { bytes: Buffer | null })[] {
    return ids.map((id) => { const f = this.get(id); if (!f || f.wallet !== wallet) throw new Error('This file is not there any more. Files for a question are kept for one day.'); return f; });
  }
  text = (id: string): string => (this.db.prepare('SELECT text FROM pieces WHERE file = ? ORDER BY CAST(place AS INTEGER)').all(id) as { text: string }[]).map((x) => x.text).join('\n\n');
  keep(ids: string[]): void { for (const id of ids) this.db.prepare('UPDATE files SET until = NULL WHERE id = ?').run(id); }
  remove(id: string): void { this.db.transaction(() => { this.db.prepare('DELETE FROM pieces WHERE file = ?').run(id); this.db.prepare('DELETE FROM files WHERE id = ?').run(id); })(); }
  /** Deletes what is over. */
  sweep(): number {
    const old = this.db.prepare('SELECT id FROM files WHERE until IS NOT NULL AND until <= ?').all(nowSec()) as { id: string }[];
    for (const o of old) this.remove(o.id);
    return old.length;
  }
  /** The pieces of these files that fit a question best. */
  find(ids: string[], question: string, most = 5): Piece[] {
    if (!ids.length) return [];
    const words = [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])].slice(0, 24);
    if (!words.length) return [];
    const rows = this.db.prepare(`SELECT p.text, p.file, p.place, f.name FROM pieces p JOIN files f ON f.id = p.file WHERE pieces MATCH ? AND p.file IN (${ids.map(() => '?').join(',')}) ORDER BY bm25(pieces) LIMIT ?`).all(words.map((w) => `"${w}"`).join(' OR '), ...ids, most) as Piece[];
    return rows.map((r) => ({ ...r, place: Number(r.place) }));
  }
}
