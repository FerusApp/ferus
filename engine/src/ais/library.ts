/** All AIs: drafts, versions, the family line and what a page may show. */
import { nowSec, sha, type Db } from '../db.ts';
import { sum } from '../money.ts';
import type { Shelf } from '../files/shelf.ts';
import { contentHash, type AiConfig, type ToolId } from './shape.ts';

export interface AiRow { name: string; maker: string; title: string; about: string; category: string; state: 'waiting' | 'listed' | 'away' | 'burned' | 'stopped'; made: number; live: number | null; picture_type: string | null }
export interface VersionRow {
  ai: string; number: number; config: string; content: string; amount: number; base_ai: string | null; base_number: number | null; line: string; line_sum: number;
  state: 'waiting' | 'live' | 'closed'; address: string | null; result: string | null; tx: string | null; made: number; opened: number | null; note: string;
}
export interface LineStep { ai: string; version: number; title: string; maker: string; amount: bigint }
/** An AI with everything it was built on, ready to answer. */
export interface Ready {
  name: string | null; version: number | null; title: string; maker: string; config: AiConfig;
  /** Oldest first. The last one is the AI itself. */
  layers: { title: string; instructions: string }[];
  tools: ToolId[]; files: string[]; services: { url: string; says: string; from: string }[]; team: string[];
  line: LineStep[]; makers: bigint;
}
export const DEPTH = 6;
/** What the makers of an AI get from this wallet. Nobody pays themselves, and the program does not take it either. */
export const makersFor = (line: LineStep[], wallet: string): bigint => sum(line.filter((l) => l.maker !== wallet).map((l) => l.amount));

export class Library {
  readonly db: Db;
  readonly shelf: Shelf;
  constructor(db: Db, shelf: Shelf) { this.db = db; this.shelf = shelf; }

  ai = (name: string): AiRow | undefined => this.db.prepare('SELECT name, maker, title, about, category, state, made, live, picture_type FROM ais WHERE name = ?').get(name) as AiRow | undefined;
  version = (ai: string, n: number): VersionRow | undefined => this.db.prepare('SELECT * FROM versions WHERE ai = ? AND number = ?').get(ai, n) as VersionRow | undefined;
  versions = (ai: string): VersionRow[] => this.db.prepare('SELECT * FROM versions WHERE ai = ? ORDER BY number DESC').all(ai) as VersionRow[];
  config = (v: VersionRow): AiConfig => JSON.parse(v.config) as AiConfig;
  line = (v: VersionRow): LineStep[] => (JSON.parse(v.line) as (Omit<LineStep, 'amount'> & { amount: string })[]).map((l) => ({ ...l, amount: BigInt(l.amount) }));
  hash = (c: AiConfig, wallet: string): string => contentHash(c, this.shelf.mine(wallet, c.files).map((f) => f.hash));

  /** The live version, or an exact older one that is still open. */
  find(name: string, number?: number): Ready {
    const a = this.ai(name);
    const n = number ?? a?.live;
    const v = a && n ? this.version(name, n) : undefined;
    if (!a || !v || v.state !== 'live' || a.state === 'burned' || a.state === 'stopped') throw new Error('This AI is not available.');
    return this.assemble(this.config(v), a.maker, BigInt(v.amount), { name, version: v.number });
  }
  /** Puts a definition and its bases together. Works for drafts too. */
  assemble(c: AiConfig, maker: string, amount: bigint, at: { name: string; version: number } | null): Ready {
    const base = c.base ? this.find(c.base.ai, c.base.version) : null;
    const line = [...(base?.line ?? []), { ai: at?.name ?? '', version: at?.version ?? 0, title: c.title, maker, amount }];
    if (line.length > DEPTH) throw new Error(`This family line is too long to build on. ${DEPTH} AIs in a row is the most.`);
    const all = <T,>(a: T[], b: T[]): T[] => [...new Set([...a, ...b])];
    return {
      name: at?.name ?? null, version: at?.version ?? null, title: c.title, maker, config: c,
      layers: [...(base?.layers ?? []), { title: c.title, instructions: c.instructions }],
      tools: all(base?.tools ?? [], c.tools), files: all(base?.files ?? [], c.files),
      services: [...(base?.services ?? []), ...(c.service ? [{ ...c.service, from: c.title }] : [])], team: all(base?.team ?? [], c.team),
      line, makers: sum(line.map((l) => l.amount)),
    };
  }

  /** Writes a version down before its transaction is signed. It counts once Solana has it, and Solana gives the number. */
  prepare(name: string, maker: string, c: AiConfig, amount: bigint, address: string, note: string, number: number): VersionRow {
    const old = this.ai(name);
    if (old && old.maker !== maker) throw new Error('This short name belongs to somebody else.');
    const r = this.assemble(c, maker, amount, { name, version: number });
    const content = this.hash(c, maker);
    this.db.transaction(() => {
      if (!old) this.db.prepare("INSERT INTO ais (name, maker, title, about, category, state, made) VALUES (?,?,?,?,?,'waiting',?)").run(name, maker, c.title, c.about, c.category, nowSec());
      this.db.prepare("DELETE FROM versions WHERE ai = ? AND number = ? AND state = 'waiting'").run(name, number);
      this.db.prepare("INSERT INTO versions (ai, number, config, content, amount, base_ai, base_number, line, line_sum, state, address, made, note) VALUES (?,?,?,?,?,?,?,?,?,'waiting',?,?,?)")
        .run(name, number, JSON.stringify(c), content, Number(amount), c.base?.ai ?? null, c.base?.version ?? null, JSON.stringify(r.line.map((l) => ({ ...l, amount: String(l.amount) }))), Number(r.makers), address, nowSec(), note.slice(0, 200));
      this.shelf.keep(c.files);
    })();
    return this.version(name, number)!;
  }
  /** Names that were asked for and never paid for become free again. */
  sweep(): void {
    const old = nowSec() - 3600;
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM versions WHERE state = 'waiting' AND made < ?").run(old);
      this.db.prepare("DELETE FROM ais WHERE state = 'waiting' AND made < ? AND NOT EXISTS (SELECT 1 FROM versions v WHERE v.ai = ais.name)").run(old);
    })();
  }
  opened(name: string, number: number, tx: string, result: string): void {
    const v = this.version(name, number)!;
    const c = this.config(v);
    this.db.transaction(() => {
      this.db.prepare("UPDATE versions SET state = 'live', tx = ?, result = ?, opened = ? WHERE ai = ? AND number = ?").run(tx, result, nowSec(), name, number);
      this.db.prepare("UPDATE ais SET state = CASE WHEN state IN ('stopped', 'burned') THEN state ELSE 'listed' END, live = ?, title = ?, about = ?, category = ? WHERE name = ?").run(number, c.title, c.about, c.category, name);
    })();
  }
  /** Goes back to an older version, or forward again. Nothing on Solana changes, every open version stays open. */
  setLive(name: string, number: number): void {
    const v = this.version(name, number);
    if (!v || v.state !== 'live') throw new Error('This version is not open.');
    const c = this.config(v);
    this.db.prepare('UPDATE ais SET live = ?, title = ?, about = ?, category = ? WHERE name = ?').run(number, c.title, c.about, c.category, name);
  }
  children = (name: string): { name: string; title: string; maker: string; version: number; base_number: number }[] =>
    this.db.prepare("SELECT a.name, a.title, a.maker, v.number version, v.base_number FROM versions v JOIN ais a ON a.name = v.ai AND a.live = v.number WHERE v.base_ai = ? AND v.state = 'live' AND a.state = 'listed' ORDER BY a.made").all(name) as never;
  draftHash = (c: AiConfig): string => sha(JSON.stringify(c));
}
