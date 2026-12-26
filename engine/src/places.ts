/** Before a model at a host is offered it has to answer right, at a fair speed, as the model it claims to be. Checked again every week. */
import type { Db } from './db.ts';
import { nowSec } from './db.ts';
import { generalQuestions, randomFrom } from './exam/questions.ts';
import { MODELS, type Home, type Model } from './hosts/catalog.ts';
import { Purse, Router } from './hosts/router.ts';

export interface PlaceResult { right: number; of: number; first: number; why: string }
const WEEK = 7 * 86_400;
export class Places {
  readonly db: Db; readonly router: Router;
  constructor(db: Db, router: Router) {
    this.db = db;
    this.router = router;
    for (const { m, h } of this.#all()) { const p = this.get(h); if (p?.state !== 'good') router.closed.add(`${h.host} ${h.model}`); void m; }
  }
  #all = (): { m: Model; h: Home }[] => MODELS.flatMap((m) => m.homes.filter((h) => this.router.hosts.has(h.host)).map((h) => ({ m, h })));
  get = (h: Home): { state: string; result: string; at: number } | undefined => this.db.prepare('SELECT * FROM places WHERE place = ?').get(`${h.host} ${h.model}`) as never;

  /** Takes about a tenth of a cent for all places together. */
  async round(force = false): Promise<void> {
    const due = this.#all().filter(({ h }) => { const p = this.get(h); return force || !p || nowSec() - p.at > (p.state === 'good' ? WEEK : 3600); });
    await Promise.all(due.map(({ m, h }) => this.test(m, h)));
  }
  async test(m: Model, h: Home, purse?: Purse): Promise<PlaceResult> {
    const k = `${h.host} ${h.model}`;
    // A router of its own with only this one place in it, so nobody else can answer for it.
    const host = this.router.hosts.get(h.host)!;
    const alone = new Router([host]);
    const only: Model = { ...m, homes: [{ ...h, price: this.router.price(h) }] };
    const r: PlaceResult = { right: 0, of: 5, first: 0, why: '' };
    for (const q of generalQuestions(randomFrom(`${k} ${nowSec()}`), 5)) {
      try {
        const g = alone.ask({ model: only, messages: [{ role: 'system', content: 'Answer exactly what is asked and nothing else.' }, { role: 'user', content: q.ask }], maxTokens: 700, purse: purse ?? new Purse(10n ** 11n), temperature: 0 });
        let x = await g.next();
        while (!x.done) x = await g.next();
        if (q.right(x.value.text)) r.right++;
        r.first = Math.max(r.first, x.value.first);
      } catch (e) { r.why = (e as Error).message.slice(0, 200); }
    }
    const good = r.right >= 4 && r.first < 30_000;
    this.db.prepare('INSERT INTO places (place, state, result, at) VALUES (?,?,?,?) ON CONFLICT (place) DO UPDATE SET state = excluded.state, result = excluded.result, at = excluded.at').run(k, good ? 'good' : 'bad', JSON.stringify(r), nowSec());
    if (good) this.router.closed.delete(k); else this.router.closed.add(k);
    return r;
  }
}
