/**
 * The till. It never has any money. Before a use it looks at what the wallet holds and what it approved, and holds room for
 * the most the use can cost. When the use is over it is written down. In a steady rhythm receipts go under a root on Solana
 * and the uses are charged there, straight from the wallet to the makers. If the engine stops at any moment, it finds out
 * from Solana what has landed: charges are numbered, and the program takes every number once.
 */
import {
  buildMessage, ChainError, checkReceipt, computeBudget, FerusProgram, fromBase64, fromHex, makeTokenAccount, merkleProof, merkleRoot, readConfig, readMessage, readPaid, readPots, readTokenAccount, readTransaction, readUser, readVersion,
  receiptLeaf, REFUSALS, Rpc, signTransaction, toBase58, TOKEN, unsigned, usesLeft, type ConfigAccount, type Instruction, type PotsAccount, type ProofStep, type Receipt, type Signer, type UserAccount, type VersionAccount,
} from 'ferus-sdk/chain';
import { newId, nowSec, toNumber, type Db } from '../db.ts';
import { max, min } from '../money.ts';

/** Why a use cannot start. The app shows a button that fits. */
export const WHYS = {
  usdc: 'There is not enough USDC in your wallet for this.',
  limit: 'Set a limit first. Your USDC stays in your wallet.',
  time: 'Your limit has run out. Set a new one to go on.',
  low: 'Your limit is too low for this. You can raise it at any time.',
  approval: 'The approval on your wallet is gone. Renew it to go on.',
  aside: 'The rest of the USDC in your wallet is set aside for your jobs and prizes.',
  account: 'Your USDC account cannot send anything right now.',
  owes: 'Your last answers are not paid yet. Pay them to go on.',
  new: 'This is too large for a wallet that has not paid for much here yet. Start with something smaller.',
  big: 'This is more than one use may cost here.',
  many: 'Several of your answers are still open. Go on when one of them is finished.',
  slow: 'Your last answers are still being paid. Try again in a minute.',
  paused: 'New uses are paused. Your USDC is in your wallet, and cancelling works as always.',
} as const;
export type Why = keyof typeof WHYS;
export class NeedMoney extends Error {
  readonly why: Why;
  readonly short: bigint;
  constructor(why: Why, short = 0n) { super(WHYS[why]); this.name = 'NeedMoney'; this.why = why; this.short = short; }
}
/** What a wallet holds and what it approved, both read at the same moment. */
export interface Purse {
  user: UserAccount | null;
  /** USDC in the wallet. */
  amount: bigint;
  /** What the wallet lets our record take out of its USDC account right now. Nothing when another app took the approval over. */
  approved: bigint;
  /** False when the USDC account is missing, frozen or belongs to somebody else by now. */
  sound: boolean;
  exists: boolean;
}
export interface Room extends Purse {
  /** What can be used right now without signing anything. */
  free: bigint; left: bigint; open: boolean;
  /** Answered but not paid yet, and what is held for answers that are being written. */
  waiting: bigint; held: bigint; owes: Why | null;
}
export interface Hold { id: string; wallet: string; amount: bigint }
export interface NewUse {
  wallet: string; kind: string; ai: string | null; version: number | null; model: string; host: string; shown: bigint; running: bigint; makers: bigint; costPico: bigint;
  words: string; token?: string | null; box?: string | null; ms?: number; first?: number;
}
export interface UseRow {
  n: number; id: string; wallet: string; kind: string; ai: string | null; version: number | null; model: string; host: string; shown: number; paid: number; running: number; cost_pico: string;
  at: number; words: string; batch: number | null; charge: number | null; leaf: string; token: string | null; box: string | null;
  /** What really left the wallet. Lower than `paid` when the USDC account of a maker could not take its part. */
  taken: number | null;
}
export const receiptOf = (u: UseRow): Receipt => ({ id: u.id, wallet: u.wallet, kind: u.kind, ai: u.ai, version: u.version, model: u.model, host: u.host, shown: String(u.shown), paid: String(u.paid), at: new Date(u.at * 1000).toISOString(), words: u.words });

export interface TillOptions {
  settleEvery: number;
  /** The most that may be answered and not paid yet, for one wallet. The lower one counts until a wallet has paid that much. */
  mostOpen: bigint; firstOpen: bigint;
  settleTime?: bigint; priority?: bigint; onProblem?: (what: string, e: unknown) => void;
}
const LINE = 60;
/** More than this never fits into one transaction anyway. */
const MOST_ACCOUNTS = 48;
const FIXED = 9;
/** Payments of several people in one transaction. More of them and the log, which says who was paid, is cut off. */
const MOST_PAID = 24;
/** Instructions that pay somebody: a charge, a job, a prize. */
const PAYS = [16, 33, 43];
/** Refusals that come from the wallet: too little USDC, limit or approval gone, account frozen, closed or handed over. */
export const OF_WALLET: Record<number, Why> = { 1: 'usdc', 4: 'account', 17: 'account', 102: 'account', 109: 'account', 110: 'usdc', 111: 'low', 112: 'time', 113: 'approval' };
/** One instruction with this many receivers needs about this much. */
export const unitsFor = (ix: Instruction[]): number => Math.min(1_400_000, ix.reduce((s, i) => s + 45_000 + i.accounts.length * 11_000, 20_000));

export class Till {
  readonly db: Db;
  readonly rpc: Rpc;
  readonly p: FerusProgram;
  readonly settler: Signer;
  readonly #o: TillOptions;
  readonly #seen = new Map<string, { at: number; purse: Purse }>();
  readonly #holds = new Map<string, Hold>();
  /** Goes up whenever a charge of a wallet has landed, so nothing read before that is believed after it. */
  readonly #turn = new Map<string, number>();
  readonly #versions = new Map<string, VersionAccount>();
  #config?: { at: number; value: ConfigAccount };
  #pots?: { at: number; value: PotsAccount };
  #busy: Promise<void> | null = null;
  readonly #early = new Set<string>();

  constructor(db: Db, rpc: Rpc, p: FerusProgram, settler: Signer, o: TillOptions) {
    this.db = db; this.rpc = rpc; this.p = p; this.settler = settler; this.#o = o;
  }

  async config(maxAge = 60_000): Promise<ConfigAccount> {
    if (!this.#config || Date.now() - this.#config.at > maxAge) {
      const a = await this.rpc.account(this.p.config);
      if (!a || a.owner !== this.p.id) throw new Error('The program has no settings yet.');
      this.#config = { at: Date.now(), value: readConfig(a.data) };
    }
    return this.#config.value;
  }
  async pots(maxAge = 10_000): Promise<PotsAccount> {
    if (!this.#pots || Date.now() - this.#pots.at > maxAge) this.#pots = { at: Date.now(), value: readPots((await this.rpc.account(this.p.pots))!.data) };
    return this.#pots.value;
  }
  /** Reads the record of a wallet and its USDC account together. */
  async purse(wallet: string, maxAge = 0): Promise<Purse> {
    const s = this.#seen.get(wallet);
    if (s && maxAge && Date.now() - s.at <= maxAge) return s.purse;
    for (let i = 0; ; i++) {
      const turn = this.#turn.get(wallet) ?? 0;
      const [a, t] = await this.rpc.accounts([this.p.user(wallet), this.p.source(wallet)]);
      const user = a && a.owner === this.p.id && a.data.length ? readUser(a.data) : null;
      // A node that is behind still shows a charge as open that we know has landed.
      const last = (this.db.prepare("SELECT MAX(number) n FROM charges WHERE wallet = ? AND state = 'done'").get(wallet) as { n: number | null }).n;
      if (i < 5 && ((this.#turn.get(wallet) ?? 0) !== turn || (user && last !== null && user.charges <= BigInt(last)))) { await new Promise((r) => setTimeout(r, i * 150)); continue; }
      const token = t && t.owner === TOKEN && t.data.length >= 165 ? readTokenAccount(t.data) : null;
      const sound = !!token && token.owner === wallet && token.mint === this.p.usdc && !token.frozen;
      const purse: Purse = { user, exists: !!token, sound, amount: sound ? token!.amount : 0n, approved: sound && token!.delegate === this.p.user(wallet) ? token!.delegated : 0n };
      if (this.#seen.size > 20_000) this.#seen.clear();
      this.#seen.set(wallet, { at: Date.now(), purse });
      return purse;
    }
  }
  user = async (wallet: string, maxAge = 0): Promise<UserAccount | null> => (await this.purse(wallet, maxAge)).user;
  forget = (wallet: string): void => void this.#seen.delete(wallet);
  async version(address: string): Promise<VersionAccount> {
    let v = this.#versions.get(address);
    if (!v) { const a = await this.rpc.account(address); if (!a || a.owner !== this.p.id) throw new Error('This version is not on Solana.'); v = readVersion(a.data); if (v.status === 'open') this.#versions.set(address, v); }
    return v;
  }

  /** Paid uses that Solana does not know about yet. */
  waiting = (wallet: string): bigint => BigInt((this.db.prepare('SELECT COALESCE(SUM(u.paid), 0) s FROM uses u LEFT JOIN charges c ON c.id = u.charge WHERE u.wallet = ? AND (u.charge IS NULL OR c.state = \'sent\')').get(wallet) as { s: number }).s);
  held = (wallet: string): bigint => { let s = 0n; for (const h of this.#holds.values()) if (h.wallet === wallet) s += h.amount; return s; };

  /** Why the last charge of this wallet failed, as long as it is not paid. */
  owes = (wallet: string): Why | null => ((this.db.prepare('SELECT why FROM owing WHERE wallet = ?').get(wallet) as { why: Why } | undefined)?.why ?? null);
  /** How much of this wallet may be answered and not paid at the same time. */
  ceiling(wallet: string): bigint {
    const { firstOpen, mostOpen } = this.#o;
    const paid = (this.db.prepare("SELECT COALESCE((SELECT SUM(total) FROM charges WHERE wallet = @w AND state = 'done'), 0) + COALESCE((SELECT SUM(paid) FROM uses WHERE wallet = @w AND charge = 0), 0) s").get({ w: wallet }) as { s: number }).s;
    return BigInt(paid) >= firstOpen ? mostOpen : firstOpen;
  }

  /** What a person can use right now without signing anything. */
  async room(wallet: string, maxAge?: number): Promise<Room> {
    return this.#room(wallet, await this.purse(wallet, maxAge));
  }
  #room(wallet: string, p: Purse): Room {
    const waiting = this.waiting(wallet), held = this.held(wallet), owes = this.owes(wallet);
    const now = BigInt(nowSec());
    const u = p.user;
    const open = !!u && u.limit > 0n && u.until > now + BigInt(LINE);
    const w = waiting + held;
    const left = u && open ? max(0n, usesLeft(u, now, this.#o.settleTime) - w) : 0n;
    const aside = u ? u.jobs + u.bounties : 0n;
    const free = owes ? 0n : max(0n, min(left, min(p.amount, p.approved) - aside - w));
    return { ...p, free, left, open, waiting, held, owes };
  }
  #why(wallet: string, r: Room, amount: bigint): NeedMoney | null {
    const u = r.user;
    const w = r.waiting + r.held;
    if (r.owes) return new NeedMoney('owes', r.waiting);
    if (r.exists && !r.sound) return new NeedMoney('account');
    if (r.amount < w + amount) return new NeedMoney('usdc', w + amount - r.amount);
    if (!u || (u.limit === 0n && u.until === 0n)) return new NeedMoney('limit', amount);
    if (!r.open) return new NeedMoney('time', amount);
    if (r.left < amount) return new NeedMoney('low', amount - r.left);
    const aside = u.jobs + u.bounties;
    if (r.approved < aside + w + amount) return new NeedMoney('approval', aside + w + amount - r.approved);
    if (r.amount < aside + w + amount) return new NeedMoney('aside', aside + w + amount - r.amount);
    const most = this.ceiling(wallet);
    if (amount > most) return new NeedMoney(most < this.#o.mostOpen ? 'new' : 'big');
    if (w + amount > most) return new NeedMoney(r.waiting + amount > most ? 'slow' : 'many');
    return null;
  }

  /** Keeps room for one use. Nothing that costs anything may start before this. */
  async hold(wallet: string, amount: bigint): Promise<Hold> {
    this.patience(wallet);
    if ((await this.config()).paused) throw new NeedMoney('paused');
    for (let again = false; ;) {
      const turn = this.#turn.get(wallet);
      const p = await this.purse(wallet);
      if (this.#turn.get(wallet) !== turn) continue;
      // Nothing waits between these numbers and the hold, so two uses at the same moment cannot take the same money.
      const r = this.#room(wallet, p);
      const no = this.#why(wallet, r, amount);
      if (!no) {
        const h = { id: newId(), wallet, amount };
        this.#holds.set(h.id, h);
        return h;
      }
      // Too much is open: what is answered is charged now and not at the next turn.
      if (again || no.why !== 'slow') throw no;
      again = true;
      await this.settle([wallet]);
    }
  }
  /**
   * Whether the wallet can still pay for all that is open: jobs, prizes and answers. `era` is the one in which the work was
   * approved, and `more` is what would start now. Null means yes.
   */
  async cover(wallet: string, era: bigint, more = 0n): Promise<'cancelled' | 'approval' | 'usdc' | 'account' | null> {
    const r = await this.room(wallet);
    if (!r.user || r.user.era !== era) return 'cancelled';
    if (!r.sound) return 'account';
    const need = r.user.jobs + r.user.bounties + r.waiting + more;
    if (r.approved < need) return 'approval';
    return r.amount < need ? 'usdc' : null;
  }
  release = (h: Hold): void => void this.#holds.delete(h.id);

  /** Writes a use down and lets go of the money that was held for it. */
  finish(h: Hold, u: NewUse): UseRow {
    if (!this.#holds.has(h.id)) throw new Error('This use was not held.');
    const paid = u.running + u.makers;
    if (paid > u.shown || paid > h.amount || u.wallet !== h.wallet) throw new Error('A use may never cost more than was shown.');
    const id = newId();
    const at = nowSec();
    const row = { id, wallet: u.wallet, kind: u.kind, ai: u.ai, version: u.version, model: u.model, host: u.host, shown: toNumber(u.shown), paid: toNumber(paid), running: toNumber(u.running), cost_pico: String(u.costPico), at, words: u.words, token: u.token ?? null, box: u.box ?? null } as UseRow;
    row.leaf = receiptLeaf(receiptOf(row));
    const r = this.db.prepare('INSERT INTO uses (id, wallet, kind, ai, version, model, host, shown, paid, running, cost_pico, at, words, token, box, leaf, ms, first) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, u.wallet, u.kind, u.ai, u.version, u.model, u.host, row.shown, row.paid, row.running, row.cost_pico, at, u.words, row.token, row.box, row.leaf, u.ms ?? null, u.first ?? null);
    this.release(h);
    // Half of what may stay open is reached: charged now, so that the next question does not have to wait.
    if (this.waiting(u.wallet) * 2n >= this.ceiling(u.wallet)) this.#early.add(u.wallet);
    return { ...row, n: Number(r.lastInsertRowid), batch: null, charge: null, taken: null };
  }
  /** A payment the program has already made by itself, for example for a job. It gets a receipt like every use. */
  wrote(u: NewUse): UseRow {
    const id = newId();
    const at = nowSec();
    const paid = u.running + u.makers;
    if (paid > u.shown) throw new Error('A use may never cost more than was shown.');
    const row = { id, wallet: u.wallet, kind: u.kind, ai: u.ai, version: u.version, model: u.model, host: u.host, shown: toNumber(u.shown), paid: toNumber(paid), running: toNumber(u.running), cost_pico: String(u.costPico), at, words: u.words, token: u.token ?? null, box: null } as UseRow;
    row.leaf = receiptLeaf(receiptOf(row));
    const r = this.db.prepare('INSERT INTO uses (id, wallet, kind, ai, version, model, host, shown, paid, running, cost_pico, at, words, token, leaf, ms, charge, taken) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?)')
      .run(id, u.wallet, u.kind, u.ai, u.version, u.model, u.host, row.shown, row.paid, row.running, row.cost_pico, at, u.words, row.token, row.leaf, u.ms ?? null, row.paid);
    return { ...row, n: Number(r.lastInsertRowid), batch: null, charge: 0, taken: row.paid };
  }
  /**
   * Work that failed costs the hosts something and nobody paid for it. A wallet that causes a lot of it has to wait until
   * enough of it has worn off. Half is forgotten every hour, and paying for uses gives more room.
   */
  patience(wallet: string): void {
    const now = nowSec();
    const rows = this.db.prepare('SELECT cost_pico, at FROM unpaid WHERE wallet = ? AND at > ? ORDER BY at DESC LIMIT 2000').all(wallet, now - 43_200) as { cost_pico: string; at: number }[];
    const open = rows.reduce((s, r) => s + (Number(r.cost_pico) / 1e12) * 0.5 ** ((now - r.at) / 3600), 0);
    if (open < 0.1) return;
    const room = 0.1 + ((this.db.prepare('SELECT COALESCE(SUM(running), 0) s FROM uses WHERE wallet = ? AND at > ?').get(wallet, now - 2_592_000) as { s: number }).s / 1e6) * 0.1;
    if (open >= room) throw new Error(`Much of what this wallet started did not end in anything that is paid. Please go on in about ${Math.max(1, Math.ceil(Math.log2(open / room) * 60) + 1)} minutes.`);
  }
  unpaid(wallet: string, kind: string, why: string, costPico: bigint): void {
    if (costPico > 0n) this.db.prepare('INSERT INTO unpaid (wallet, kind, why, cost_pico, at) VALUES (?,?,?,?,?)').run(wallet, kind, why.slice(0, 200), String(costPico), nowSec());
  }

  /** Proof that a receipt is under a root. Null while its batch is still to come. */
  proof(id: string): { receipt: Receipt; batch: number | null; root: string | null; proof: ProofStep[]; tx: string | null } | null {
    const u = this.db.prepare('SELECT * FROM uses WHERE id = ?').get(id) as UseRow | undefined;
    if (!u) return null;
    if (u.batch === null) return { receipt: receiptOf(u), batch: null, root: null, proof: [], tx: null };
    const b = this.db.prepare('SELECT root, tx, state FROM batches WHERE number = ?').get(u.batch) as { root: string; tx: string | null; state: string };
    if (b.state !== 'done') return { receipt: receiptOf(u), batch: null, root: null, proof: [], tx: null };
    const leaves = this.db.prepare('SELECT id, leaf FROM uses WHERE batch = ? ORDER BY n').all(u.batch) as { id: string; leaf: string }[];
    const proof = merkleProof(leaves.map((l) => l.leaf), leaves.findIndex((l) => l.id === id));
    if (!checkReceipt(receiptOf(u), proof, b.root)) throw new Error('This receipt does not fit its batch.');
    return { receipt: receiptOf(u), batch: u.batch, root: b.root, proof, tx: b.tx };
  }

  /** A transaction only the person signs. */
  async letter(wallet: string, ix: Instruction[]): Promise<Uint8Array> {
    const { blockhash } = await this.rpc.latestBlockhash();
    return unsigned(buildMessage(wallet, [...computeBudget(unitsFor(ix), this.#o.priority ?? 10_000n), ...ix], blockhash));
  }
  /** What a wallet has to sign once before it can approve something: its USDC account and its record. Empty when both are there. */
  async first(wallet: string): Promise<Instruction[]> {
    const p = await this.purse(wallet);
    return [...(p.exists ? [] : [makeTokenAccount(wallet, wallet, this.p.usdc)]), ...(p.user ? [] : [this.p.openUser(wallet, wallet)])];
  }
  /** Looks whether a wallet can approve this much more next to everything that is open. Gives back its record. */
  async may(wallet: string, amount: bigint): Promise<UserAccount> {
    if ((await this.config(0)).paused) throw new NeedMoney('paused');
    const r = await this.room(wallet);
    if (r.owes) throw new NeedMoney('owes', r.waiting);
    if (r.exists && !r.sound) throw new NeedMoney('account');
    if (r.amount < amount) throw new NeedMoney('usdc', amount - r.amount);
    if (!r.user) throw new NeedMoney('limit');
    const need = r.user.jobs + r.user.bounties + r.waiting + r.held + amount;
    if (r.amount < need) throw new NeedMoney('aside', need - r.amount);
    return r.user;
  }

  /** One transaction signed by the settle account. Returns when it counts. */
  async send(ix: Instruction[], units = unitsFor(ix), before?: (tx: string) => void): Promise<string> {
    const { blockhash, lastValidBlockHeight } = await this.rpc.latestBlockhash();
    const tx = await signTransaction(unsigned(buildMessage(this.settler.address, [...computeBudget(units, this.#o.priority ?? 10_000n), ...ix], blockhash)), [this.settler]);
    before?.(toBase58(readTransaction(tx).signatures[0]!));
    const s = await this.rpc.send(tx);
    await this.rpc.confirm(s, lastValidBlockHeight);
    return s;
  }

  /** Resolves when no settling is going on. */
  async quiet(): Promise<void> { while (this.#busy) await this.#busy; }
  /** Settles what is due. `now` settles everything of these wallets (or of all with "all"). Only one run at a time. */
  async settle(now: string[] | 'all' = []): Promise<void> {
    while (this.#busy) await this.#busy;
    let done!: () => void;
    this.#busy = new Promise((ok) => (done = ok));
    try { await this.#settle(now); } finally { this.#busy = null; done(); }
  }
  async #settle(now: string[] | 'all'): Promise<void> {
    if ((await this.config(0)).paused) return;
    await this.#recover();
    const at = nowSec();
    const early = new Set(this.#early);
    this.#early.clear();
    const due = (this.db.prepare('SELECT u.wallet, MIN(u.at) oldest, o.tried FROM uses u LEFT JOIN owing o ON o.wallet = u.wallet WHERE u.charge IS NULL GROUP BY u.wallet').all() as { wallet: string; oldest: number; tried: number | null }[]).filter((d) => {
      if (now === 'all' || now.includes(d.wallet)) return true;
      // Tried again now and then, in case the wallet is in order by itself. A wallet that signs something is tried at once.
      if (d.tried !== null) return at - d.tried >= Math.max(60, this.#o.settleEvery);
      if (early.has(d.wallet) || at - d.oldest >= this.#o.settleEvery) return true;
      const u = this.#seen.get(d.wallet)?.purse.user;
      return !u || Number(u.until) - at < 1200;
    });
    // The receipts of whoever pays now go under a root first. Without it nothing is charged, and the next round tries again.
    const bare = this.db.prepare('SELECT 1 FROM uses WHERE wallet = ? AND charge IS NULL AND batch IS NULL LIMIT 1');
    await this.#root(now === 'all' || due.some((d) => bare.get(d.wallet)));
    const pots = await this.pots(0);
    if (pots.batches === 0n) return;
    // Several people share a transaction as long as it fits.
    let ready: { ix: Instruction; row: number; wallet: string }[] = [];
    const flush = async () => {
      const group = ready;
      ready = [];
      if (group.length) await this.#charge(group);
    };
    for (const d of due) {
      for (const c of await this.#prepare(d.wallet, pots.batches - 1n)) {
        // The same person twice in one transaction is fine, the numbers are in order.
        const all = [...ready.map((r) => r.ix), c.ix];
        if (!this.fits(all) || (ready.length && all.reduce((s, i) => s + i.accounts.length - FIXED + 2, 0) > MOST_PAID)) await flush();
        ready.push(c);
      }
    }
    await flush();
    await this.#details();
  }
  fits(ix: Instruction[]): boolean {
    try { return buildMessage(this.settler.address, [...computeBudget(1, 1n), ...ix], '11111111111111111111111111111111').length <= 1232 - 65 && ix.length <= 12; } catch { return false; }
  }
  /** Turns the open uses of a wallet into numbered charges. */
  async #prepare(wallet: string, batch: bigint): Promise<{ ix: Instruction; row: number; wallet: string }[]> {
    const user = await this.user(wallet);
    if (!user) { this.#fell(wallet, 'limit'); return []; }
    const { serviceUsdc } = await this.config();
    let number = user.charges + BigInt((this.db.prepare("SELECT COUNT(*) c FROM charges WHERE wallet = ? AND state = 'sent' AND number >= ?").get(wallet, toNumber(user.charges)) as { c: number }).c);
    const uses = this.db.prepare("SELECT u.* FROM uses u JOIN batches b ON b.number = u.batch AND b.state = 'done' WHERE u.wallet = ? AND u.charge IS NULL AND u.batch <= ? ORDER BY u.n LIMIT 2000").all(wallet, toNumber(batch)) as UseRow[];
    const out: { ix: Instruction; row: number; wallet: string }[] = [];
    let part: UseRow[] = [];
    let groups = new Map<string, { version: string; uses: number; line: string[] }>();
    const build = (n: bigint, g = groups, l = part): Instruction =>
      this.p.charge(this.settler.address, { wallet, number: n, batch, plainUses: l.filter((u) => !u.ai).length, running: l.reduce((s, u) => s + BigInt(u.running), 0n), groups: [...g.values()], serviceUsdc });
    const close = () => {
      if (!part.length) return;
      const ix = build(number);
      const list = part;
      const row = this.db.transaction(() => {
        const r = this.db.prepare("INSERT INTO charges (wallet, number, batch, total, at, state) VALUES (?,?,?,?,?,'sent')").run(wallet, toNumber(number), toNumber(batch), list.reduce((s, u) => s + u.paid, 0), nowSec());
        const set = this.db.prepare('UPDATE uses SET charge = ? WHERE n = ?');
        for (const u of list) set.run(r.lastInsertRowid, u.n);
        return Number(r.lastInsertRowid);
      })();
      out.push({ ix, row, wallet });
      number++;
      part = [];
      groups = new Map();
    };
    for (const u of uses) {
      const next = new Map([...groups].map(([k, v]) => [k, { ...v }]));
      if (u.ai) {
        const address = this.p.version(this.p.ai(u.ai), u.version!);
        const v = await this.version(address);
        const g = next.get(address) ?? { version: address, uses: 0, line: v.line.map((l) => l.account) };
        g.uses++;
        next.set(address, g);
      }
      if (part.length && (!this.fits([build(number, next, [...part, u])]) || FIXED + [...next.values()].reduce((s, g) => s + 1 + g.line.length, 0) > MOST_ACCOUNTS)) { close(); next.clear(); if (u.ai) { const address = this.p.version(this.p.ai(u.ai), u.version!); next.set(address, { version: address, uses: 1, line: (await this.version(address)).line.map((l) => l.account) }); } }
      groups = next;
      part.push(u);
    }
    close();
    return out;
  }
  async #charge(group: { ix: Instruction; row: number; wallet: string }[]): Promise<void> {
    // A charge before this one may have failed, and then the numbers behind it are taken back as well.
    group = group.filter((g) => this.db.prepare("SELECT 1 FROM charges WHERE id = ? AND state = 'sent'").get(g.row));
    if (!group.length) return;
    const rows = group.map((g) => g.row);
    const ix = group.map((g) => g.ix);
    try {
      // The signature is written down before anything is sent. Whatever happens then, it can be looked up.
      const tx = await this.send(ix, undefined, (signature) => this.db.transaction(() => { for (const r of rows) this.db.prepare('UPDATE charges SET tx = ? WHERE id = ?').run(signature, r); })());
      this.#landed(rows, tx);
    } catch (e) {
      const refusal = e instanceof ChainError ? e.refusal : null;
      if (!(e instanceof ChainError && e.said)) {
        // Without a clear no nobody knows yet whether it landed. The next run looks it up by its number.
        this.#o.onProblem?.(`charge ${rows.join(',')}`, e);
        return;
      }
      if (group.length > 1) { for (const g of group) await this.#charge([g]); return; }
      const wallet = group[0]!.wallet;
      // A closed version can never be charged any more. Nobody pays for these uses.
      if (refusal === 117) { this.#o.onProblem?.(`charge ${rows[0]}`, e); this.db.prepare("UPDATE charges SET state = 'lost', why = ? WHERE id = ?").run(REFUSALS[117]!, rows[0]); return; }
      // The whole charge failed and nothing has changed. It is made again later with the same number, and so are later ones.
      this.db.transaction(() => { for (const c of this.db.prepare("SELECT id FROM charges WHERE wallet = ? AND state = 'sent' AND id >= ?").all(wallet, rows[0]) as { id: number }[]) this.#undo([c.id]); })();
      const why = refusal === null ? undefined : OF_WALLET[refusal];
      if (why) this.#fell(wallet, why);
      else this.#o.onProblem?.(`charge ${rows[0]}`, e);
    }
  }
  /** A wallet that did not pay gets no more answers until it has. */
  #fell(wallet: string, why: Why): void {
    this.forget(wallet);
    this.db.prepare('INSERT INTO owing (wallet, why, at, tried) VALUES (?,?,?,?) ON CONFLICT (wallet) DO UPDATE SET why = excluded.why, tried = excluded.tried').run(wallet, why, nowSec(), nowSec());
  }
  #landed(rows: number[], tx: string | null): void {
    this.db.transaction(() => {
      for (const r of rows) {
        this.db.prepare("UPDATE charges SET state = 'done', tx = COALESCE(?, tx) WHERE id = ?").run(tx, r);
        const { wallet } = this.db.prepare('SELECT wallet FROM charges WHERE id = ?').get(r) as { wallet: string };
        this.#turn.set(wallet, (this.#turn.get(wallet) ?? 0) + 1);
        this.forget(wallet);
        this.db.prepare('DELETE FROM owing WHERE wallet = ?').run(wallet);
      }
    })();
  }

  /** What our program did in a transaction that paid somebody, and what it said at the end of it. Null while it cannot be read. */
  async deeds(signature: string): Promise<{ kind: number; accounts: string[]; data: Uint8Array; paid: ReturnType<typeof readPaid> }[] | null> {
    try {
      const t = await this.rpc.call<{ transaction: [string, string]; meta: { err: unknown; logMessages: string[] | null; returnData?: { programId: string; data: [string, string] } | null } | null } | null>('getTransaction', [signature, { encoding: 'base64', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }]);
      if (!t?.meta?.logMessages || t.meta.err) return null;
      const head = `Program return: ${this.p.id} `;
      const said = t.meta.logMessages.filter((l) => l.startsWith(head)).map((l) => fromBase64(l.slice(head.length)));
      const did = readMessage(readTransaction(fromBase64(t.transaction[0])).message).instructions.filter((i) => i.program === this.p.id && PAYS.includes(i.data[0]!));
      // Solana cuts long logs. What the last instruction said stands there a second time, without the zeros at its end.
      const last = t.meta.returnData;
      if (did.length === 1 && last?.programId === this.p.id) { const d = new Uint8Array(16); d.set(fromBase64(last.data[0]).subarray(0, 16)); said.splice(0, said.length, d); }
      if (said.length !== did.length) return null;
      return did.map((i, n) => ({ kind: i.data[0]!, accounts: i.accounts.map((x) => x.address), data: i.data, paid: readPaid(said[n]!) }));
    } catch { return null; }
  }
  /** Transactions in which an account was used, the newest first. */
  history = async (address: string): Promise<string[]> => (await this.rpc.call<{ signature: string; err: unknown }[]>('getSignaturesForAddress', [address, { limit: 30, commitment: 'confirmed' }])).filter((x) => !x.err).map((x) => x.signature);
  /** Reads from the transactions which makers were paid, and writes it down for them. */
  async #details(): Promise<void> {
    const open = this.db.prepare("SELECT id, wallet, tx, at FROM charges WHERE state = 'done' AND seen = 0 AND tx IS NOT NULL ORDER BY id LIMIT 60").all() as { id: number; wallet: string; tx: string; at: number }[];
    const by = new Map<string, typeof open>();
    for (const c of open) by.set(c.tx, [...(by.get(c.tx) ?? []), c]);
    for (const [tx] of by) {
      const all = this.db.prepare('SELECT id, wallet, tx, at FROM charges WHERE tx = ? ORDER BY id').all(tx) as typeof open;
      const said = await this.deeds(tx);
      if (!said || said.length !== all.length) {
        // A node keeps old transactions only for a while. After a day it is left open what was passed over.
        if (nowSec() - all[0]!.at > 86_400) for (const c of all) this.db.prepare('UPDATE charges SET seen = 2 WHERE id = ?').run(c.id);
        continue;
      }
      this.db.transaction(() => all.forEach((c, i) => {
        const { paid } = said[i]!.paid;
        const uses = this.db.prepare('SELECT * FROM uses WHERE charge = ? ORDER BY n').all(c.id) as UseRow[];
        const groups = new Map<string, UseRow[]>();
        for (const u of uses) if (u.ai) { const k = `${u.ai}@${u.version}`; groups.set(k, [...(groups.get(k) ?? []), u]); }
        const taken = new Map(uses.map((u) => [u.n, u.running]));
        let at = 0;
        for (const g of groups.values()) for (const step of this.steps(g[0]!.ai!, g[0]!.version!)) {
          const got = paid(at++);
          if (step.maker === c.wallet) continue;
          this.pay({ tx, at: c.at, payer: c.wallet, maker: step.maker, ai: step.ai, through: g[0]!.ai!, uses: g.length, amount: BigInt(step.amount) * BigInt(g.length), paid: got, kind: 'use' });
          if (got) for (const u of g) taken.set(u.n, taken.get(u.n)! + Number(step.amount));
        }
        for (const [n, x] of taken) this.db.prepare('UPDATE uses SET taken = ? WHERE n = ?').run(x, n);
        this.db.prepare('UPDATE charges SET seen = 1 WHERE id = ?').run(c.id);
      }))();
    }
  }
  /** The family line of a version with the maker and the amount of every step, oldest first. */
  steps(ai: string, version: number): { ai: string; maker: string; amount: string }[] {
    const v = this.db.prepare('SELECT line FROM versions WHERE ai = ? AND number = ?').get(ai, version) as { line: string } | undefined;
    return v ? (JSON.parse(v.line) as { ai: string; maker: string; amount: string }[]).map((l) => ({ ...l, ai: l.ai || ai })) : [];
  }
  /** One payment to a maker, as it stands on Solana. `paid` is false when the maker's account could not take it. */
  pay(x: { tx: string; at: number; payer: string; maker: string; ai: string; through: string; uses: number; amount: bigint; paid: boolean; kind: 'use' | 'job' | 'prize' }): void {
    if (x.amount > 0n) this.db.prepare('INSERT INTO payments (tx, at, payer, maker, ai, through, uses, amount, paid, kind) VALUES (?,?,?,?,?,?,?,?,?,?)').run(x.tx, x.at, x.payer, x.maker, x.ai, x.through, x.uses, toNumber(x.amount), x.paid ? 1 : 0, x.kind);
  }
  #undo(rows: number[]): void {
    this.db.transaction(() => { for (const r of rows) { this.db.prepare('UPDATE uses SET charge = NULL WHERE charge = ?').run(r); this.db.prepare('DELETE FROM charges WHERE id = ?').run(r); } })();
  }
  /** Charges whose end is not known: the number on Solana says whether they landed. */
  async #recover(): Promise<void> {
    const open = this.db.prepare("SELECT id, wallet, number, at, tx FROM charges WHERE state = 'sent' ORDER BY id").all() as { id: number; wallet: string; number: number; at: number; tx: string | null }[];
    if (open.length) {
      // A transaction can land until its time is over. Before that nothing is sent a second time.
      const young = open.filter((o) => nowSec() - o.at < 100);
      if (young.length) await new Promise((r) => setTimeout(r, Math.min(2000, 1000 * (100 - (nowSec() - young[0]!.at)))));
      for (const o of open) {
        // The number says it, and when the record is closed by now, the transaction itself.
        const u = await this.user(o.wallet);
        const landed = u ? u.charges > BigInt(o.number) && (!o.tx || u.charges >> 16n === BigInt(o.number) >> 16n || (await this.counts(o.tx))) : !!o.tx && (await this.counts(o.tx));
        if (landed) this.#landed([o.id], null);
        else if (nowSec() - o.at >= 100) this.#undo([o.id]);
      }
    }
    const b = this.db.prepare("SELECT number, at FROM batches WHERE state = 'sent'").get() as { number: number; at: number } | undefined;
    if (b) {
      if ((await this.pots(0)).batches > BigInt(b.number)) this.db.prepare("UPDATE batches SET state = 'done' WHERE number = ?").run(b.number);
      else if (nowSec() - b.at >= 100) this.#dropBatch(b.number);
    }
  }
  /** Whether a transaction is on Solana and went through. */
  async counts(signature: string): Promise<boolean> {
    const r = await this.rpc.call<{ value: ({ err: unknown; confirmationStatus: string } | null)[] }>('getSignatureStatuses', [[signature], { searchTransactionHistory: true }]);
    const s = r.value[0];
    return !!s && !s.err && s.confirmationStatus !== 'processed';
  }
  #dropBatch(n: number): void {
    this.db.transaction(() => { this.db.prepare('UPDATE uses SET batch = NULL WHERE batch = ?').run(n); this.db.prepare('DELETE FROM batches WHERE number = ?').run(n); })();
  }
  /** Puts new receipts under a root: before anything of them is charged, and otherwise when it pays off or once a day. */
  async #root(force: boolean): Promise<void> {
    if (this.db.prepare("SELECT 1 FROM batches WHERE state = 'sent'").get()) return;
    const w = this.db.prepare('SELECT COUNT(*) c, MIN(at) oldest FROM uses WHERE batch IS NULL').get() as { c: number; oldest: number | null };
    if (!w.c) return;
    const number = (await this.pots(0)).batches;
    if (!force && number > 0n && w.c < 40 && nowSec() - w.oldest! < 86_400) return;
    const n = toNumber(number);
    const list = this.db.prepare('SELECT n, leaf FROM uses WHERE batch IS NULL ORDER BY n LIMIT 20000').all() as { n: number; leaf: string }[];
    const root = merkleRoot(list.map((l) => l.leaf));
    this.db.transaction(() => {
      this.db.prepare("INSERT OR REPLACE INTO batches (number, root, count, at, state) VALUES (?,?,?,?,'sent')").run(n, root, list.length, nowSec());
      this.db.prepare('UPDATE uses SET batch = ? WHERE batch IS NULL AND n <= ?').run(n, list.at(-1)!.n);
    })();
    try {
      const tx = await this.send([this.p.postRoot(this.settler.address, number, fromHex(root), list.length)], 60_000);
      this.db.prepare("UPDATE batches SET state = 'done', tx = ? WHERE number = ?").run(tx, n);
      this.#pots = undefined;
    } catch (e) {
      this.#o.onProblem?.('root', e);
      if (e instanceof ChainError && e.said) this.#dropBatch(n);
    }
  }

  /** The person signed something. What failed before is charged again at once. */
  async signed(wallet: string): Promise<void> {
    this.forget(wallet);
    if (this.owes(wallet) || (this.waiting(wallet) > 0n && this.waiting(wallet) * 2n >= this.ceiling(wallet))) await this.settle([wallet]);
  }
}
