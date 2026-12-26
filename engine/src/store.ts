/** The store: what people see, in an order that cannot be bought. */
import type { Db } from './db.ts';
import type { Library } from './ais/library.ts';
import type { ExamResult } from './exam/exam.ts';
import type { Shop } from './ask.ts';
import { prepare } from './ask.ts';
import type { Rates } from './pricing.ts';
import { modelById } from './hosts/catalog.ts';

export interface Card {
  name: string; title: string; about: string; category: string; maker: string; picture: boolean; model: string; tools: string[]; version: number; price: string; makers: string;
  uses: number; people: number; good: number; reviews: number; answers: number; straight: number; first: number; base: { name: string; title: string } | null; children: number; opened: number; score: number;
}
const q = (n: number): string => Array.from({ length: n }, () => '?').join(',');

/**
 * Counts only what somebody else paid for. Uses by a maker or by anybody in the family line do not count, and one wallet
 * counts at most five times, so pressing the button on your own AI moves nothing.
 */
function counts(db: Db, names: string[], lib: Library): Map<string, { uses: number; people: number; weight: number }> {
  const out = new Map<string, { uses: number; people: number; weight: number }>();
  if (!names.length) return out;
  const rows = db.prepare(`SELECT ai, wallet, COUNT(*) c, MAX(at) last FROM uses WHERE ai IN (${q(names.length)}) GROUP BY ai, wallet`).all(...names) as { ai: string; wallet: string; c: number; last: number }[];
  const family = new Map<string, Set<string>>();
  for (const n of names) family.set(n, new Set(lib.versions(n).flatMap((v) => lib.line(v).map((l) => l.maker))));
  const now = Date.now() / 1000;
  for (const r of rows) {
    if (family.get(r.ai)!.has(r.wallet)) continue;
    const x = out.get(r.ai) ?? { uses: 0, people: 0, weight: 0 };
    x.uses += r.c;
    x.people++;
    // Somebody who came back counts a little more. After a month a use counts half.
    x.weight += Math.sqrt(Math.min(r.c, 5)) * 0.5 ** ((now - r.last) / 2_592_000);
    out.set(r.ai, x);
  }
  return out;
}
/** Tests first, then people, then what people say. A new AI starts in the middle and not at the end. */
export function score(t: { answers: number; straight: number; first: number }, people: number, good: number, reviews: number): number {
  const test = (t.answers * 0.6 + t.straight * 0.4) / 100;
  const used = Math.log2(1 + people) / 10;
  const liked = (good + 2) / (reviews + 4);
  return test * 0.5 + Math.min(used, 1) * 0.3 + liked * 0.2;
}
export type Sort = 'best' | 'new' | 'cheap' | 'tested';
export function store(shop: Shop, lib: Library, db: Db, rates: Rates, o: { find?: string; category?: string; sort?: Sort; maker?: string; names?: string[]; from?: number; count?: number }): { cards: Card[]; all: number } {
  let rows = db.prepare(`SELECT name FROM ais WHERE state = 'listed' ${o.category ? 'AND category = ?' : ''} ${o.maker ? 'AND maker = ?' : ''} ORDER BY made DESC LIMIT 5000`).all(...[o.category, o.maker].filter((x): x is string => !!x)) as { name: string }[];
  if (o.names) rows = rows.filter((r) => o.names!.includes(r.name));
  const words = (o.find ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const names = rows.map((r) => r.name);
  const n = counts(db, names, lib);
  const says = new Map((names.length ? (db.prepare(`SELECT ai, SUM(good) good, COUNT(*) c FROM reviews WHERE ai IN (${q(names.length)}) GROUP BY ai`).all(...names) as { ai: string; good: number; c: number }[]) : []).map((r) => [r.ai, r]));
  const cards: Card[] = [];
  for (const name of names) {
    const a = lib.ai(name)!;
    const v = lib.version(name, a.live!)!;
    const c = lib.config(v);
    const text = `${a.title} ${a.about} ${name} ${a.category} ${c.questions.join(' ')}`.toLowerCase();
    if (words.length && !words.every((w) => text.includes(w))) continue;
    const t = JSON.parse(v.result!) as ExamResult;
    const u = n.get(name) ?? { uses: 0, people: 0, weight: 0 };
    const r = says.get(name) ?? { good: 0, c: 0 };
    const facts = { answers: t.answers.score, straight: t.straight.score, first: t.speed.first };
    const hit = words.length && words.every((w) => a.title.toLowerCase().includes(w)) ? 0.2 : 0;
    cards.push({
      name, title: a.title, about: a.about, category: a.category, maker: a.maker, picture: !!a.picture_type, model: modelById(c.model)?.name ?? c.model, tools: c.tools, version: v.number, price: '0', makers: String(v.line_sum),
      uses: u.uses, people: u.people, good: r.good, reviews: r.c, ...facts, base: v.base_ai ? { name: v.base_ai, title: lib.ai(v.base_ai)?.title ?? v.base_ai } : null,
      children: lib.children(name).length, opened: v.opened ?? v.made, score: score(facts, u.weight, r.good, r.c) + hit,
    });
  }
  const by: Record<Sort, (a: Card, b: Card) => number> = { best: (a, b) => b.score - a.score, new: (a, b) => b.opened - a.opened, cheap: (a, b) => Number(a.makers) - Number(b.makers) || b.score - a.score, tested: (a, b) => b.answers + b.straight - a.answers - a.straight || b.score - a.score };
  cards.sort((a, b) => by[o.sort ?? 'best'](a, b) || a.name.localeCompare(b.name));
  const part = cards.slice(o.from ?? 0, (o.from ?? 0) + Math.min(o.count ?? 24, 60));
  for (const c of part) c.price = String(shownFor(shop, lib, rates, c.name));
  return { cards: part, all: cards.length };
}
/** What a short question to this AI costs at most. */
export function shownFor(shop: Shop, lib: Library, rates: Rates, name: string, number?: number): bigint {
  try { return prepare(shop, { wallet: '', ai: lib.find(name, number), turns: [{ role: 'user', text: 'x'.repeat(200) }] }, rates).shown; } catch { return 0n; }
}
