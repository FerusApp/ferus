/**
 * Chat boxes for other websites. The owner of the site pays, so the owner sets who may use it: which addresses, how many
 * questions a visitor has in a day and how much it may cost in a day.
 */
import { createHash, randomBytes } from 'node:crypto';
import { newId, nowSec, toNumber, type Db } from './db.ts';
import { USDC } from './money.ts';

export interface BoxRow { id: string; wallet: string; ai: string; title: string; sites: string; per_visitor: number; most_day: number; state: 'on' | 'off'; made: number }
export class BoxClosed extends Error { constructor(m: string) { super(m); this.name = 'BoxClosed'; } }

export function cleanSite(x: unknown): string {
  let u: URL;
  try { u = new URL(/^https?:\/\//.test(String(x)) ? String(x) : `https://${x}`); } catch { throw new Error(`"${String(x).slice(0, 60)}" is not the address of a website.`); }
  if (u.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) throw new Error('The website has to start with https.');
  return u.origin;
}
export class Boxes {
  readonly db: Db;
  /** Changes when the engine starts and every day, so visitors cannot be followed. */
  #salt = { day: 0, value: randomBytes(16) };
  readonly #held = new Map<string, bigint>();
  constructor(db: Db) { this.db = db; }
  mine = (wallet: string): BoxRow[] => this.db.prepare('SELECT * FROM boxes WHERE wallet = ? ORDER BY made DESC, rowid DESC').all(wallet) as BoxRow[];
  get = (id: string): BoxRow | undefined => this.db.prepare('SELECT * FROM boxes WHERE id = ?').get(id) as BoxRow | undefined;
  save(wallet: string, id: string | null, x: any): BoxRow {
    const sites = [...new Set((Array.isArray(x.sites) ? x.sites : []).slice(0, 20).map(cleanSite))];
    if (!sites.length) throw new Error('Add the address of the website the box is for.');
    const per = Number(x.perVisitor), most = BigInt(/^\d{1,12}$/.test(String(x.mostDay)) ? x.mostDay : 0);
    if (!Number.isInteger(per) || per < 1 || per > 500) throw new Error('A visitor can have between 1 and 500 questions a day.');
    if (most < 10_000n || most > 10_000n * USDC) throw new Error('The limit for a day goes from 0.01 to 10000 USDC.');
    const title = String(x.title ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 40) || 'Ask us';
    if (id) {
      if (this.get(id)?.wallet !== wallet) throw new Error('This chat box is not there.');
      this.db.prepare('UPDATE boxes SET ai = ?, title = ?, sites = ?, per_visitor = ?, most_day = ?, state = ? WHERE id = ?').run(x.ai, title, JSON.stringify(sites), per, toNumber(most), x.state === 'off' ? 'off' : 'on', id);
      return this.get(id)!;
    }
    if (this.mine(wallet).length >= 100) throw new Error('100 chat boxes for one wallet is the most.');
    const n = newId();
    this.db.prepare("INSERT INTO boxes (id, wallet, ai, title, sites, per_visitor, most_day, state, made) VALUES (?,?,?,?,?,?,?,'on',?)").run(n, wallet, x.ai, title, JSON.stringify(sites), per, toNumber(most), nowSec());
    return this.get(n)!;
  }
  remove(wallet: string, id: string): void { if (this.get(id)?.wallet !== wallet) throw new Error('This chat box is not there.'); this.db.prepare('DELETE FROM boxes WHERE id = ?').run(id); }
  /** The box, when this website may show it. */
  open(id: string, origin: string | undefined): BoxRow {
    const b = this.get(id);
    if (!b || b.state !== 'on') throw new BoxClosed('This chat box is not there.');
    if (!origin || !(JSON.parse(b.sites) as string[]).includes(origin)) throw new BoxClosed('This chat box does not belong to this website.');
    return b;
  }
  today = (id: string): { spent: bigint; questions: number } => { const r = this.db.prepare("SELECT COALESCE(SUM(spent), 0) s, COALESCE(SUM(count), 0) c FROM box_days WHERE box = ? AND day = ?").get(id, Math.floor(nowSec() / 86_400)) as { s: number; c: number }; return { spent: BigInt(r.s), questions: r.c }; };
  /** Runs one question under the owner's limits. The visitor's address is only kept as a hash nobody can turn back. */
  async within<T extends { paid: number }>(b: BoxRow, ip: string, shown: bigint, go: () => Promise<T>): Promise<T> {
    const day = Math.floor(nowSec() / 86_400);
    if (this.#salt.day !== day) this.#salt = { day, value: randomBytes(16) };
    const visitor = createHash('sha256').update(this.#salt.value).update(ip).digest('hex').slice(0, 20);
    const held = this.#held.get(b.id) ?? 0n;
    if (this.today(b.id).spent + held + shown > BigInt(b.most_day)) throw new BoxClosed('This chat box has done its work for today. Please come back tomorrow.');
    const mine = (this.db.prepare('SELECT count FROM box_days WHERE box = ? AND visitor = ? AND day = ?').get(b.id, visitor, day) as { count: number } | undefined)?.count ?? 0;
    if (mine >= b.per_visitor) throw new BoxClosed('That were all questions for today. Please come back tomorrow.');
    this.#held.set(b.id, held + shown);
    const put = this.db.prepare('INSERT INTO box_days (box, visitor, day, count, spent) VALUES (?,?,?,?,?) ON CONFLICT (box, visitor, day) DO UPDATE SET count = count + excluded.count, spent = spent + excluded.spent');
    // Counted at the start, so many at once are counted too. A question that failed is given back.
    put.run(b.id, visitor, day, 1, 0);
    try { const r = await go(); put.run(b.id, visitor, day, 0, r.paid); return r; } catch (e) { put.run(b.id, visitor, day, -1, 0); throw e; } finally { this.#held.set(b.id, (this.#held.get(b.id) ?? shown) - shown); }
  }
  sweep = (): void => void this.db.prepare('DELETE FROM box_days WHERE day < ?').run(Math.floor(nowSec() / 86_400) - 31);
}
