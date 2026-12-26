/**
 * The desk for whole jobs. The person approves the most a job may cost, and the USDC stays in their wallet while the work is
 * done. The test runs, and only when it passes the program pays the workers straight from that wallet. The files are handed
 * over once that is through. After a restart everything is read again from Solana, so a job is neither paid twice nor forgotten.
 */
import { ChainError, fromHex, readJob, readPlan, SYSTEM, type Instruction, type JobAccount } from 'ferus-sdk/chain';
import type { Shop } from '../ask.ts';
import type { Library, Ready } from '../ais/library.ts';
import { nowSec, sha, toNumber, type Db } from '../db.ts';
import { modelById } from '../hosts/catalog.ts';
import { NoHost, Purse } from '../hosts/router.ts';
import { max } from '../money.ts';
import { OF_WALLET, type Why } from '../chain/till.ts';
import { costWithin, running } from '../pricing.ts';
import { byRule, Stopped } from '../safety.ts';
import { readSpec, sayCheck, specHash, type JobSpec, type Result } from './checks.ts';
import { jobCeiling, runJob, Uncovered, type JobNote } from './worker.ts';

export interface JobRow {
  address: string; wallet: string; nonce: number; spec: string; hash: string; ai: string | null; version: number | null; /** The most it may cost, as the wallet approved it. */ amount: number; era: number; deadline: number;
  /** `waiting` passed its test and is not paid yet. `ended` was stopped or ran out of time. */
  state: 'open' | 'working' | 'waiting' | 'passed' | 'failed' | 'ended'; steps: string; result: string | null; paid: number | null; why: Why | null; plan: string | null; made: number; ended: number | null; tx: string | null;
}
interface Bill { running: string; cost: string; model: string; makers: string; hired: { ai: string; version: number; makers: string }[] }
export interface JobEnd { pass: boolean; results: Result[]; why: string; words: string; bill?: Bill }
export interface PlanRow { address: string; wallet: string; nonce: number; spec: string; hash: string; ai: string | null; version: number | null; amount: number; era: number; gap: number; runs: number; next: number; state: 'on' | 'over' | 'ended'; note: string | null; made: number }
const HOUR = 3600;
/** One failed job for every four paid ones is carried by the price. */
const carried = (pico: bigint): bigint => pico + pico / 4n;
const WAITS = {
  usdc: 'Your wallet does not hold enough USDC for the next run. It starts as soon as there is enough.', approval: 'The approval on your wallet is gone or too small. Renew it and the next run starts.',
  account: 'Your USDC account cannot send anything right now. The next run starts when it can.', owes: 'Your last answers are not paid yet. The next run starts after that.',
} as const;
const TIMES = 3;
/** Work that passed and is never paid for is kept this long. */
const KEEP = 14 * 24 * HOUR;
const LOST = {
  cancelled: 'You stopped this job. Nothing was taken from your wallet.', approval: 'The approval on the wallet was taken back or is too small by now. The work stopped, and nothing was taken.',
  usdc: 'The wallet does not hold enough USDC for this job any more. The work stopped, and nothing was taken.', account: 'The USDC account of the wallet cannot send anything. The work stopped, and nothing was taken.',
} as const;

export class Desk {
  readonly db: Db; readonly shop: Shop; readonly lib: Library;
  readonly #busy = new Map<string, AbortController>();
  readonly #tries = new Map<string, number>();
  readonly most: number;
  onProblem: (what: string, e: unknown) => void = () => {};
  constructor(db: Db, shop: Shop, lib: Library, most = 4) { this.db = db; this.shop = shop; this.lib = lib; this.most = most; }

  /** Reads a job and says what it costs at most. Nothing is started and nothing is paid here. */
  async price(wallet: string, x: unknown): Promise<{ spec: JobSpec; hash: string; amount: bigint; makers: bigint; hires: bigint; version: string; checks: string[] }> {
    const spec = readSpec(x);
    this.shop.shelf.mine(wallet, spec.files);
    const s = byRule(`${spec.title}\n${spec.task}\n${spec.checks.map(sayCheck).join('\n')}`);
    if (s) throw new Stopped(s);
    const ai = this.#lead(spec);
    const team = spec.hires ? this.#team(ai) : [];
    if (spec.hires && !team.length) throw new Error('This worker has nobody it could hire.');
    const hires = max(0n, ...team.map((t) => t.makers)) * BigInt(spec.hires);
    const amount = running(carried(jobCeiling(this.shop, spec, ai, team)), await this.shop.rates()) + (ai?.makers ?? 0n) + hires;
    const hash = specHash(spec);
    this.db.prepare("INSERT OR IGNORE INTO specs (hash, wallet, spec, kind, made) VALUES (?,?,?,'job',?)").run(hash, wallet, JSON.stringify(spec), nowSec());
    this.shop.shelf.keep(spec.files);
    return { spec, hash, amount, makers: ai?.makers ?? 0n, hires, version: this.#versionOf(spec), checks: spec.checks.map(sayCheck) };
  }
  #lead = (spec: JobSpec): Ready | null => (spec.worker ? this.lib.find(spec.worker.ai, spec.worker.version) : null);
  /** Everybody who could end up working on it, two levels deep. */
  #team(ai: Ready | null): Ready[] {
    const get = (names: string[]): Ready[] => names.flatMap((n) => { try { return [this.lib.find(n)]; } catch { return []; } });
    const one = get(ai?.team ?? []);
    return [...one, ...one.flatMap((o) => get(o.team))];
  }
  #versionOf = (spec: JobSpec): string => (spec.worker ? this.shop.till.p.version(this.shop.till.p.ai(spec.worker.ai), spec.worker.version) : SYSTEM);
  spec(hash: string): JobSpec | null { const r = this.db.prepare("SELECT spec FROM specs WHERE hash = ? AND kind = 'job'").get(hash) as { spec: string } | undefined; return r ? (JSON.parse(r.spec) as JobSpec) : null; }

  /** The approval for one job, for the person to sign. The USDC stays in their wallet. */
  async order(wallet: string, x: unknown, agreed: bigint, hours: number): Promise<{ address: string; tx: Uint8Array; amount: bigint; deadline: bigint; hash: string; nonce: bigint }> {
    const { till } = this.shop;
    till.patience(wallet);
    if (this.unpaid(wallet)) throw new Error('A job of yours has passed and waits for its payment. Pay it first, then the next one can start.');
    const p = await this.price(wallet, x);
    if (p.amount > agreed) throw new Error('The price has changed. Please look at it again.');
    const deadline = BigInt(nowSec() + Math.min(Math.max(Math.round(hours * HOUR), 1200), 30 * 24 * HOUR));
    const { nonce } = await till.may(wallet, p.amount);
    const tx = await till.letter(wallet, [till.p.postJob(wallet, { nonce, version: p.version, most: p.amount, deadline, hires: p.spec.hires, spec: fromHex(p.hash) })]);
    return { address: till.p.job(wallet, nonce), tx, amount: p.amount, deadline, hash: p.hash, nonce };
  }
  /** A job of this wallet that passed and is not paid. */
  unpaid = (wallet: string): JobRow | undefined => this.db.prepare("SELECT * FROM jobs WHERE wallet = ? AND state = 'waiting' ORDER BY made LIMIT 1").get(wallet) as JobRow | undefined;
  /** Writes a job down that is on Solana. */
  async adopt(address: string, plan: string | null = null): Promise<JobRow | null> {
    const have = this.get(address);
    if (have) return have;
    const a = await this.shop.till.rpc.account(address);
    if (!a || a.owner !== this.shop.till.p.id || !a.data.length) return null;
    return this.#write(address, readJob(a.data), plan);
  }
  #write(address: string, j: JobAccount, plan: string | null): JobRow | null {
    const spec = this.spec(j.spec);
    // Somebody may put a job on Solana that was never written here. Nothing works on it and it costs nothing.
    if (!spec || (j.parts[0]?.version ?? SYSTEM) !== this.#versionOf(spec)) return null;
    this.db.prepare("INSERT OR IGNORE INTO jobs (address, wallet, nonce, spec, hash, ai, version, amount, era, deadline, state, plan, made) VALUES (?,?,?,?,?,?,?,?,?,?,'open',?,?)")
      .run(address, j.wallet, toNumber(j.nonce), JSON.stringify(spec), j.spec, spec.worker?.ai ?? null, spec.worker?.version ?? null, toNumber(j.most), toNumber(j.era), toNumber(j.deadline), plan, nowSec());
    return this.get(address)!;
  }
  get = (address: string): JobRow | undefined => this.db.prepare('SELECT * FROM jobs WHERE address = ?').get(address) as JobRow | undefined;
  mine = (wallet: string): JobRow[] => this.db.prepare('SELECT * FROM jobs WHERE wallet = ? ORDER BY made DESC, rowid DESC LIMIT 200').all(wallet) as JobRow[];
  words = (j: { spec: string }): string[] => (JSON.parse(j.spec) as JobSpec).checks.map(sayCheck);
  files = (address: string): { name: string; type: string; size: number }[] => this.db.prepare('SELECT name, type, LENGTH(bytes) size FROM job_files WHERE job = ? ORDER BY name').all(address) as never;
  file = (address: string, name: string): { type: string; bytes: Buffer } | undefined => this.db.prepare('SELECT type, bytes FROM job_files WHERE job = ? AND name = ?').get(address, name) as never;

  /** Looks for work: jobs that are approved and not begun, jobs that broke off, jobs whose person closed the page. */
  async round(look = true): Promise<void> {
    if (look) await this.look();
    for (const j of this.db.prepare("SELECT address FROM jobs WHERE state IN ('open', 'working') ORDER BY made LIMIT 100").all() as { address: string }[]) if (this.#busy.size < this.most) this.start(j.address);
    for (const j of this.db.prepare("SELECT address FROM jobs WHERE state = 'passed' AND tx IS NULL").all() as { address: string }[]) await this.#over(j.address).catch((e) => this.onProblem('job', e));
  }
  /** Tries again to have finished work paid. `wallet` only its own, right after it signed something. */
  async payRound(wallet?: string): Promise<void> {
    for (const j of this.db.prepare(`SELECT * FROM jobs WHERE state = 'waiting' ${wallet ? 'AND wallet = ?' : ''} ORDER BY made LIMIT 100`).all(...(wallet ? [wallet] : [])) as JobRow[]) {
      if (this.#busy.has(j.address)) continue;
      try {
        if (nowSec() > (j.ended ?? j.made) + KEEP) {
          await this.#end(j.address);
          this.db.transaction(() => { this.db.prepare('DELETE FROM job_files WHERE job = ?').run(j.address); this.db.prepare("UPDATE jobs SET state = 'ended', why = NULL, paid = 0 WHERE address = ?").run(j.address); })();
          this.#note(j.address, 'The work was not paid within 14 days and is deleted');
        } else await this.#payOut(j.address);
      } catch (e) { this.onProblem('payment of a job', e); }
    }
  }
  async look(): Promise<void> {
    for (const a of await this.shop.till.rpc.programAccounts(this.shop.till.p.id, 6)) if (!this.get(a.address)) this.#write(a.address, readJob(a.data), null);
  }
  /** Begins a job in the background. */
  start(address: string): Promise<void> | null {
    if (this.#busy.has(address)) return null;
    const c = new AbortController();
    this.#busy.set(address, c);
    return this.#work(address, c.signal).catch((e) => this.onProblem(`job ${address}`, e)).finally(() => this.#busy.delete(address));
  }
  get starting(): number { return this.#busy.size; }
  working = (address: string): boolean => this.#busy.has(address);
  /** The person changed their mind. Counts at once, and nothing is taken. */
  async cancel(wallet: string, address: string): Promise<void> {
    const j = this.get(address);
    if (!j || j.wallet !== wallet) throw new Error('This job is not there.');
    if (j.state !== 'open' && j.state !== 'working') throw new Error('This job is already over.');
    this.#busy.get(address)?.abort();
    for (let i = 0; i < 100 && this.#busy.has(address); i++) await new Promise((r) => setTimeout(r, 50));
    if (this.#busy.has(address)) throw new Error('This job is being finished right now.');
    const now = this.get(address)!;
    if (now.state !== 'open' && now.state !== 'working') throw new Error('This job was finished a moment before.');
    await this.#stop(now, LOST.cancelled);
  }

  #note(address: string, text: string): void {
    const s = JSON.parse(this.get(address)!.steps) as JobNote[];
    if (s.length < 200) s.push({ at: nowSec(), text });
    this.db.prepare('UPDATE jobs SET steps = ? WHERE address = ?').run(JSON.stringify(s), address);
  }
  async #chain(address: string): Promise<JobAccount | null> { const a = await this.shop.till.rpc.account(address); return a && a.owner === this.shop.till.p.id && a.data.length ? readJob(a.data) : null; }

  async #work(address: string, signal: AbortSignal): Promise<void> {
    const j = this.get(address);
    if (!j || (j.state !== 'open' && j.state !== 'working')) return;
    const now = await this.#chain(address);
    if (!now) return this.#stop(j, LOST.cancelled);
    if (now.status === 'passed') { this.db.prepare("UPDATE jobs SET state = 'waiting', ended = COALESCE(ended, ?) WHERE address = ?").run(nowSec(), address); return void (await this.#payOut(address)); }
    // Too late is too late, and nothing is spent on it any more.
    if (nowSec() > j.deadline - 60) return this.#stop(j, 'The time ran out before the work was done. Nothing was taken from your wallet.');
    const no = await this.#covered(j);
    if (no) return this.#stop(j, LOST[no]);
    const spec = JSON.parse(j.spec) as JobSpec;
    let ai: Ready | null;
    try { ai = this.#lead(spec); } catch (e) { return this.#fail(j, { pass: false, results: [], why: (e as Error).message, words: '' }); }
    const again = (this.#tries.get(address) ?? 0) + 1;
    this.#tries.set(address, again);
    this.db.prepare("UPDATE jobs SET state = 'working' WHERE address = ?").run(address);
    this.#note(address, again > 1 || j.state === 'working' ? 'Starting again' : `${ai?.title ?? modelById(spec.model)?.name ?? 'The worker'} starts`);
    const rates = await this.shop.rates();
    // Workers that were hired before a restart are on Solana already and stay in the bill.
    let parts = now.parts.reduce((s, p) => s + p.sum, 0n);
    const team = this.#team(ai);
    const hireRoom = now.hiresLeft > 0 ? max(0n, ...team.map((t) => t.makers)) * BigInt(now.hiresLeft) : 0n;
    const budget = costWithin(max(0n, now.most - parts - hireRoom), rates);
    const purse = new Purse((budget * 4n) / 5n);
    const made: { ai: string; version: number; makers: bigint }[] = [];
    try {
      const done = await runJob(this.shop, this.lib, spec, ai, j.wallet, purse, {
        left: now.hiresLeft,
        sure: async () => { const no = await this.#covered(j); if (no) throw new Uncovered(LOST[no]); },
        hire: async (o) => {
          if (running(carried(purse.most), rates) + parts + o.makers > now.most) throw new Error('The most this job may cost is too low to hire this one.');
          await this.shop.till.send([this.shop.till.p.addPart(this.shop.till.settler.address, address, this.shop.till.p.version(this.shop.till.p.ai(o.name!), o.version!))]);
          parts += o.makers;
          made.push({ ai: o.name!, version: o.version!, makers: o.makers });
        },
      }, (t) => this.#note(address, t), signal);
      if (signal.aborted) return;
      const end: JobEnd = { pass: done.pass, results: done.results, why: '', words: done.words.slice(0, 2000) };
      if (!done.pass) { this.shop.till.unpaid(j.wallet, 'job', 'not passed', purse.spent); return await this.#fail(j, end); }
      const run = running(carried(purse.spent), rates);
      end.bill = { running: String(run), cost: String(purse.spent), model: modelById(ai?.config.model ?? spec.model)!.name, makers: String(ai?.makers ?? 0n), hired: made.map((m) => ({ ...m, makers: String(m.makers) })) };
      this.db.transaction(() => {
        for (const f of done.files) this.db.prepare('INSERT OR REPLACE INTO job_files (job, name, type, bytes) VALUES (?,?,?,?)').run(address, f.name, f.type, Buffer.from(f.bytes));
        this.db.prepare('UPDATE jobs SET result = ?, paid = ? WHERE address = ?').run(JSON.stringify(end), toNumber(run + parts), address);
      })();
      const no = await this.#pass(address, run, sha(JSON.stringify([end.results, done.files.map((f) => [f.name, sha(f.bytes)])])));
      if (no) {
        this.shop.till.unpaid(j.wallet, 'job', no, purse.spent);
        this.db.transaction(() => { this.db.prepare('DELETE FROM job_files WHERE job = ?').run(address); this.db.prepare('UPDATE jobs SET paid = NULL WHERE address = ?').run(address); })();
        return this.#stop(j, no === 'late' ? 'The work was finished after the deadline. Nothing was taken from your wallet.' : LOST[no]);
      }
      this.db.prepare("UPDATE jobs SET state = 'waiting', ended = ? WHERE address = ?").run(nowSec(), address);
      await this.#payOut(address);
    } catch (e) {
      this.shop.till.unpaid(j.wallet, 'job', (e as Error).name, purse.spent);
      if (e instanceof Stopped) return this.#fail(j, { pass: false, results: [], why: e.message, words: '' });
      if (e instanceof Uncovered) return this.#stop(j, e.message);
      if (signal.aborted) return;
      if (e instanceof NoHost && again < TIMES) { this.#note(address, 'No host answered. It is tried again soon'); return; }
      if (e instanceof NoHost) return this.#fail(j, { pass: false, results: [], why: 'No host that runs this model could be reached.', words: '' });
      if (again >= TIMES) return this.#fail(j, { pass: false, results: [], why: 'Something went wrong on our side.', words: '' });
      throw e;
    }
  }
  /** Whether the wallet can still pay for everything it has open, this job included. Waits when Solana cannot be reached. */
  async #covered(j: JobRow): Promise<keyof typeof LOST | null> {
    for (let i = 0; ; i++) {
      try { return await this.shop.till.cover(j.wallet, BigInt(j.era)); } catch (e) {
        if (i >= 10 || !(e instanceof ChainError)) throw e;
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  }
  /** Pays as many open parts as fit into one transaction, together with `before`. */
  async #bill(who: string, address: string, c: JobAccount, before: Instruction[] = []): Promise<Instruction[]> {
    const { till } = this.shop;
    const { serviceUsdc } = await till.config();
    const open = await Promise.all(c.parts.flatMap((p, index) => (p.paid ? [] : [{ p, index }])).map(async ({ p, index }) => ({ index, version: p.version, line: (await till.version(p.version)).line.map((l) => l.account) })));
    for (let n = open.length; n >= 0; n--) {
      if (n === 0 && c.runningPaid) break;
      const ix = [...before, till.p.payJob(who, { job: address, wallet: c.wallet, payer: c.payer, running: !c.runningPaid, parts: open.slice(0, n), serviceUsdc })];
      if (till.fits(ix)) return ix;
    }
    throw new Error(`The parts of job ${address} do not fit into a transaction.`);
  }
  /** Writes the pass on Solana, and pays in the same transaction when that works. Says why when the job was cancelled before. */
  async #pass(address: string, run: bigint, result: string): Promise<'cancelled' | 'approval' | 'late' | null> {
    const { till } = this.shop;
    let sent = '';
    for (let i = 0, alone = false; ; i++) {
      const c = await this.#chain(address);
      // Gone after we sent it means paid, gone without that means cancelled.
      if (!c) return sent && (await till.counts(sent)) ? null : 'cancelled';
      if (c.status === 'passed') return null;
      const pass = till.p.passJob(till.settler.address, { job: address, wallet: c.wallet, running: run, result: fromHex(result) });
      try {
        await till.send(alone ? [pass] : await this.#bill(till.settler.address, address, c, [pass]), undefined, (s) => { sent = s; });
        return null;
      } catch (e) {
        if (!(e instanceof ChainError)) throw e;
        if (e.said) {
          if (e.refusal === 137) return 'cancelled';
          if (e.refusal === 126) return 'late';
          // The payment did not go through. The pass is written alone, and the work waits for its payment.
          if (!alone) { alone = true; continue; }
          if (e.refusal === 113) return 'approval';
        }
        if (i >= 4) throw e;
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  }
  async #end(address: string): Promise<void> {
    const { till } = this.shop;
    for (let i = 0; ; i++) {
      const c = await this.#chain(address);
      if (!c) break;
      try { await till.send([till.p.endJob(till.settler.address, { job: address, wallet: c.wallet, payer: c.payer })]); break; } catch (e) {
        if (i >= 2 || (e instanceof ChainError && e.said)) throw e;
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    till.forget(this.get(address)!.wallet);
  }
  async #fail(j: JobRow, end: JobEnd): Promise<void> {
    await this.#end(j.address);
    this.db.prepare("UPDATE jobs SET state = 'failed', result = ?, paid = 0, ended = ? WHERE address = ?").run(JSON.stringify(end), nowSec(), j.address);
    this.#note(j.address, 'Not passed. Nothing was taken from your wallet');
  }
  async #stop(j: JobRow, why: string): Promise<void> {
    await this.#end(j.address);
    this.db.prepare("UPDATE jobs SET state = 'ended', result = ?, paid = 0, ended = ? WHERE address = ?").run(JSON.stringify({ pass: false, results: [], why, words: '' } satisfies JobEnd), nowSec(), j.address);
    this.#note(j.address, 'Stopped');
  }
  /** Has a passed job paid by the approval. When that does not work it stays where it is, with the reason. Can be called again at any point. */
  async #payOut(address: string): Promise<void> {
    const { till } = this.shop;
    for (let i = 0; ; i++) {
      const c = await this.#chain(address);
      if (!c) break;
      const wait = (why: Why) => {
        if (this.get(address)!.why !== why) this.#note(address, 'Passed. The work waits for its payment');
        this.db.prepare('UPDATE jobs SET why = ? WHERE address = ?').run(why, address);
      };
      const p = await till.purse(c.wallet);
      if (!p.user || p.user.era !== c.era) return wait('approval');
      if (!p.sound) return wait('account');
      const need = c.most + p.user.bounties;
      if (p.approved < need) return wait('approval');
      if (p.amount < need) return wait('usdc');
      try { await till.send(await this.#bill(till.settler.address, address, c)); } catch (e) {
        if (e instanceof ChainError && e.said) { const why = OF_WALLET[e.refusal ?? 0]; if (why) return wait(why); throw e; }
        if (i >= 8) throw e;
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    this.db.prepare("UPDATE jobs SET state = 'passed', why = NULL WHERE address = ?").run(address);
    this.#note(address, 'Passed and paid');
    await this.#over(address);
  }
  /** The person pays finished work with their own signature. Works whatever became of the approval. */
  async payment(wallet: string, address: string): Promise<Uint8Array | null> {
    const j = this.get(address);
    if (!j || j.wallet !== wallet) throw new Error('This job is not there.');
    if (j.state !== 'waiting') throw new Error('This job does not wait for a payment.');
    const c = await this.#chain(address);
    if (!c) { await this.#payOut(address); return null; }
    return this.shop.till.letter(wallet, await this.#bill(wallet, address, c));
  }
  readonly #looked = new Map<string, number>();
  /** Reads from Solana who was paid for a job, and writes the receipts. */
  async #over(address: string): Promise<void> {
    const { till } = this.shop;
    const j = this.get(address)!;
    const bill = (JSON.parse(j.result ?? '{}') as Partial<JobEnd>).bill;
    const workers = [...(j.ai ? [{ ai: j.ai, version: j.version!, kind: 'job' }] : []), ...(bill?.hired ?? []).map((h) => ({ ai: h.ai, version: h.version, kind: 'hired' }))];
    const got = new Map<string, bigint>();
    const payments: Parameters<typeof till.pay>[0][] = [];
    let tx = '', total = 0n;
    for (const s of await till.history(address).catch(() => [])) for (const d of (await till.deeds(s)) ?? []) {
      if (d.kind !== 33 || d.accounts[9] !== address) continue;
      tx ||= s;
      total += d.paid.total;
      let seat = 0;
      for (let at = 11; at < d.accounts.length;) {
        const w = workers.find((x) => till.p.version(till.p.ai(x.ai), x.version) === d.accounts[at]);
        if (!w) break;
        const line = till.steps(w.ai, w.version);
        for (const step of line) {
          const paid = d.paid.paid(seat++);
          if (step.maker === j.wallet) continue;
          payments.push({ tx: s, at: nowSec(), payer: j.wallet, maker: step.maker, ai: step.ai, through: w.ai, uses: 1, amount: BigInt(step.amount), paid, kind: 'job' });
          if (paid) got.set(`${w.ai}@${w.version}`, (got.get(`${w.ai}@${w.version}`) ?? 0n) + BigInt(step.amount));
        }
        at += 1 + line.length;
      }
    }
    const tries = (this.#looked.get(address) ?? 0) + 1;
    this.#looked.set(address, tries);
    // A node may need a moment until it can show a transaction.
    if (!tx && tries < 30) return;
    this.#looked.delete(address);
    // Its hash stands in the receipt, so nothing is written down twice.
    const words = sha(address);
    this.db.transaction(() => {
      if (bill && !this.db.prepare('SELECT 1 FROM uses WHERE wallet = ? AND words = ?').get(j.wallet, words)) {
        const base = { wallet: j.wallet, model: bill.model, host: 'several companies', words };
        till.wrote({ ...base, kind: 'job', ai: j.ai, version: j.version, shown: BigInt(j.amount), running: BigInt(bill.running), makers: j.ai ? (got.get(`${j.ai}@${j.version}`) ?? 0n) : 0n, costPico: BigInt(bill.cost) });
        for (const m of bill.hired) till.wrote({ ...base, kind: 'hired', ai: m.ai, version: m.version, shown: BigInt(m.makers), running: 0n, makers: got.get(`${m.ai}@${m.version}`) ?? 0n, costPico: 0n });
        for (const p of payments) till.pay(p);
      }
      this.db.prepare("UPDATE jobs SET tx = ?, paid = CASE WHEN ? > 0 THEN ? ELSE paid END WHERE address = ? AND state = 'passed'").run(tx || 'done', toNumber(total), toNumber(total), address);
    })();
  }
  /** Work that was handed in is kept for thirty days. */
  sweep(): void { this.db.prepare('DELETE FROM job_files WHERE job IN (SELECT address FROM jobs WHERE ended < ?)').run(nowSec() - 30 * 24 * HOUR); }

  // ---- The same job again and again
  /** The approval for a whole plan: the most per run, times the runs. The person signs it once. */
  async planOrder(wallet: string, x: { job: unknown; agreed: bigint; runs: number; gap: number; first: number }): Promise<{ address: string; tx: Uint8Array; amount: bigint }> {
    const { till } = this.shop;
    if (!Number.isInteger(x.runs) || x.runs < 1 || x.runs > 1000) throw new Error('Between 1 and 1000 runs.');
    if (!Number.isInteger(x.gap) || x.gap < (this.short ? 5 : HOUR) || x.gap > 92 * 24 * HOUR) throw new Error('The time between two runs goes from one hour to three months.');
    if (this.unpaid(wallet)) throw new Error('A job of yours has passed and waits for its payment. Pay it first, then a plan can start.');
    const p = await this.price(wallet, x.job);
    if (p.amount > x.agreed) throw new Error('The price has changed. Please look at it again.');
    // The first run has to be in the wallet now. For the later ones it is looked at when they are due.
    const { nonce } = await till.may(wallet, p.amount);
    const ix = till.p.postPlan(wallet, { nonce, version: p.version, most: p.amount, runs: BigInt(x.runs), gap: BigInt(x.gap), first: BigInt(x.first), runTime: BigInt(6 * HOUR), hires: p.spec.hires, spec: fromHex(p.hash) });
    return { address: till.p.plan(wallet, nonce), tx: await till.letter(wallet, [ix]), amount: p.amount };
  }
  /** Shorter times between runs, only on this machine. */
  short = false;
  async adoptPlan(address: string): Promise<PlanRow | null> {
    const a = await this.shop.till.rpc.account(address);
    const have = this.plan(address);
    if (!a || a.owner !== this.shop.till.p.id || !a.data.length) {
      if (have?.state === 'on') this.db.prepare("UPDATE plans SET state = 'ended' WHERE address = ?").run(address);
      return this.plan(address) ?? null;
    }
    const c = readPlan(a.data);
    const spec = this.spec(c.spec);
    if (!spec || c.version !== this.#versionOf(spec)) return null;
    this.db.prepare(`INSERT INTO plans (address, wallet, nonce, spec, hash, ai, version, amount, era, gap, runs, next, state, made) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'on',?)
      ON CONFLICT (address) DO UPDATE SET runs = excluded.runs, next = excluded.next, state = CASE WHEN excluded.runs = 0 THEN 'over' ELSE state END`)
      .run(address, c.wallet, toNumber(c.nonce), JSON.stringify(spec), c.spec, spec.worker?.ai ?? null, spec.worker?.version ?? null, toNumber(c.most), toNumber(c.era), toNumber(c.gap), toNumber(c.runsLeft), toNumber(c.nextAt), nowSec());
    return this.plan(address)!;
  }
  plan = (address: string): PlanRow | undefined => this.db.prepare('SELECT * FROM plans WHERE address = ?').get(address) as PlanRow | undefined;
  plans = (wallet: string): PlanRow[] => this.db.prepare('SELECT * FROM plans WHERE wallet = ? ORDER BY made DESC, rowid DESC LIMIT 100').all(wallet) as PlanRow[];
  /** Starts the runs that are due. */
  async planRound(): Promise<void> {
    for (const a of await this.shop.till.rpc.programAccounts(this.shop.till.p.id, 7)) if (!this.plan(a.address)) await this.adoptPlan(a.address);
    const { till } = this.shop;
    for (const due of this.db.prepare("SELECT address FROM plans WHERE state = 'on' AND next <= ? ORDER BY next LIMIT 50").all(nowSec()) as { address: string }[]) {
      const p = await this.adoptPlan(due.address);
      if (!p || p.state !== 'on' || p.next > nowSec()) continue;
      const say = (note: string | null) => this.db.prepare('UPDATE plans SET note = ? WHERE address = ?').run(note, p.address);
      try {
        const spec = JSON.parse(p.spec) as JobSpec;
        if (this.unpaid(p.wallet)) { say('The last run has passed and waits for its payment. The next one starts after that.'); continue; }
        const no = till.owes(p.wallet) ? 'owes' : await till.cover(p.wallet, BigInt(p.era), BigInt(p.amount));
        if (no === 'cancelled') { this.db.prepare("UPDATE plans SET state = 'ended', note = NULL WHERE address = ?").run(p.address); continue; }
        if (no) { say(WAITS[no]); continue; }
        const { nonce } = (await till.user(p.wallet))!;
        const job = till.p.job(p.wallet, nonce);
        await till.send([till.p.runPlan(till.settler.address, { plan: p.address, wallet: p.wallet, jobNonce: nonce, version: this.#versionOf(spec) })]);
        till.forget(p.wallet);
        say(null);
        await this.adopt(job, p.address);
        // After the last run the record is closed and its rent goes back to the wallet.
        if ((await this.adoptPlan(p.address))?.state === 'over') await till.send([till.p.endPlan(till.settler.address, p.address, p.wallet)]).catch((e) => this.onProblem('end of a plan', e));
      } catch (e) {
        if (e instanceof ChainError && e.refusal === 117) this.db.prepare("UPDATE plans SET state = 'ended', note = 'The worker is not available any more.' WHERE address = ?").run(p.address);
        else { say('This run could not start yet. It is tried again.'); this.onProblem('plan', e); }
      }
    }
  }
}
