/** Puts all parts together and keeps the rhythm: settling, jobs, plans, bounties, prices, burning and cleaning up. */
import { FerusProgram, Rpc, signerFromSecret } from 'ferus-sdk/chain';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { Access } from './access.ts';
import { Library } from './ais/library.ts';
import { apiRoutes } from './api/app.ts';
import { serve } from './api/http.ts';
import { openRoutes } from './api/open.ts';
import type { Shop } from './ask.ts';
import { Boxes } from './boxes.ts';
import { Till } from './chain/till.ts';
import { openDb, type Db } from './db.ts';
import { Shelf } from './files/shelf.ts';
import { COMPANIES } from './hosts/companies.ts';
import { Router } from './hosts/router.ts';
import type { HostId } from './hosts/types.ts';
import { Board } from './jobs/board.ts';
import { Desk } from './jobs/desk.ts';
import { Keeper, router as swapRouter, type Swapper } from './keeper.ts';
import { Line } from './line.ts';
import { PerkDesk } from './perks.ts';
import { Places } from './places.ts';
import type { Settings } from './settings.ts';
import { Studio } from './studio.ts';

export class Engine {
  readonly settings: Settings; readonly db: Db; readonly till: Till; readonly shelf: Shelf; readonly router: Router; readonly shop: Shop; readonly lib: Library; readonly studio: Studio;
  readonly desk: Desk; readonly board: Board; readonly access: Access; readonly boxes: Boxes; readonly line: Line; readonly perks: PerkDesk; readonly places: Places | null; readonly keeper: Keeper | null;
  readonly started = Date.now();
  readonly troubles: { at: number; what: string; text: string }[] = [];
  readonly #timers: NodeJS.Timeout[] = [];
  #server?: Server;

  constructor(settings: Settings, o: { rpc?: Rpc; db?: Db; swap?: Swapper } = {}) {
    this.settings = settings;
    if (!o.db) mkdirSync(settings.data, { recursive: true });
    this.db = o.db ?? openDb(join(settings.data, 'ferus.db'));
    const rpc = o.rpc ?? new Rpc(settings.rpc);
    this.till = new Till(this.db, rpc, new FerusProgram(settings.program, settings.usdc), signerFromSecret(settings.settlerSecret), { settleEvery: settings.settleEvery, mostOpen: settings.mostOpen, firstOpen: settings.firstOpen, priority: settings.priority, onProblem: this.trouble });
    this.shelf = new Shelf(this.db);
    this.router = new Router((Object.entries(settings.hosts) as [HostId, { token: string; url?: string }][]).map(([id, h]) => new COMPANIES[id].make({ token: h.token, url: h.url ?? COMPANIES[id].url })));
    this.shop = {
      router: this.router, till: this.till, shelf: this.shelf, localServices: settings.localServices,
      rates: async () => { const c = await this.till.config(); return { burnPart: c.burnPart, margin: settings.margin, perUse: settings.perUse, reserve: settings.reserve, mostRunning: c.maxRunning }; },
    };
    this.lib = new Library(this.db, this.shelf);
    this.studio = new Studio(this.db, this.shop, this.lib);
    this.desk = new Desk(this.db, this.shop, this.lib, settings.jobsAtOnce);
    this.board = new Board(this.db, this.shop, this.lib);
    this.desk.onProblem = this.board.onProblem = this.trouble;
    this.desk.short = settings.local;
    this.access = new Access(this.db, settings.site);
    this.boxes = new Boxes(this.db);
    this.line = new Line(settings.atOnce);
    this.perks = new PerkDesk(this.till, settings.perks);
    this.places = settings.examModels ? new Places(this.db, this.router) : null;
    this.keeper = settings.keeper ? new Keeper(this.db, this.till, signerFromSecret(settings.keeper.secret), o.swap ?? swapRouter(settings.keeper.swap), { table: settings.keeper.table }) : null;
  }
  /** What went wrong lately, for the log and the status page. Never holds what people asked. */
  trouble = (what: string, e: unknown): void => {
    const text = (e instanceof Error ? `${e.name}: ${e.message}` : String(e)).slice(0, 300);
    this.troubles.push({ at: Date.now(), what, text });
    if (this.troubles.length > 200) this.troubles.shift();
    console.error(new Date().toISOString(), what, text);
  };

  /** Looks at the settings on Solana before anybody is served. */
  async check(): Promise<void> {
    const c = await this.till.config(0);
    if (c.settler !== this.till.settler.address) throw new Error('SETTLER_WALLET is not the settle account the program knows.');
    if (c.usdc !== this.settings.usdc) throw new Error('USDC is not the token the program works with.');
  }
  #every(seconds: number, what: string, go: () => Promise<unknown> | unknown, now = true): void {
    let busy = false;
    const run = async () => { if (busy) return; busy = true; try { await go(); } catch (e) { this.trouble(what, e); } finally { busy = false; } };
    if (now) void run();
    this.#timers.push(setInterval(run, seconds * 1000));
  }
  async start(): Promise<number> {
    await this.check();
    const quick = this.settings.local;
    for (const name of this.settings.off) this.studio.stop(name);
    await this.router.refresh();
    this.#every(3600, 'prices', () => this.router.refresh(), false);
    if (this.places) { const p = this.places; await p.round(); this.#every(600, 'places', () => p.round()); }
    this.#every(quick ? 5 : 30, 'settle', () => this.till.settle());
    this.#every(quick ? 3 : 10, 'versions', () => this.studio.watch());
    this.#every(quick ? 2 : 4, 'jobs', () => this.desk.round(false));
    this.#every(quick ? 15 : 120, 'lost jobs', () => this.desk.look());
    this.#every(quick ? 5 : 60, 'finished jobs', () => this.desk.payRound());
    this.#every(quick ? 5 : 45, 'plans', () => this.desk.planRound());
    this.#every(quick ? 5 : 45, 'bounties', () => this.board.round());
    this.#every(quick ? 5 : 120, 'cases', async () => { await this.studio.caseRound(); await this.studio.listRound(); });
    if (this.keeper) { const k = this.keeper; this.#every(quick ? 20 : 600, 'keeper', () => k.round()); }
    this.#every(1800, 'cleaning', () => { this.shelf.sweep(); this.desk.sweep(); this.boxes.sweep(); });
    return this.listen(this.settings.port);
  }
  listen(port: number): Promise<number> {
    this.#server = serve([...openRoutes(this), ...apiRoutes(this)], { site: this.settings.site, proxies: this.settings.proxies, onFault: this.trouble });
    return new Promise((ok) => this.#server!.listen(port, () => ok((this.#server!.address() as { port: number }).port)));
  }
  /** Stops taking questions, settles what is open and closes. */
  async stop(settle = true): Promise<void> {
    for (const t of this.#timers) clearInterval(t);
    await new Promise<void>((ok) => { if (!this.#server) return ok(); this.#server.close(() => ok()); setTimeout(() => this.#server!.closeAllConnections(), 3000).unref(); this.#server.closeIdleConnections(); });
    if (settle) await this.till.settle().catch((e) => this.trouble('last settling', e));
    await this.till.quiet();
    this.db.close();
  }
}
