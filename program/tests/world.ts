/** A small Solana in memory with the real program in it, for tests. */
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import {
  addressBytes, approvedSum, buildMessage, concat, derive, FerusProgram, LOADER, readAi, readBounty, readConfig, readJob, readPlan, readPots, readTokenAccount, readUser,
  readVersion, signerFromSecret, signTransaction, SYSTEM, text, toBase58, TOKEN, TOKEN_2022, tokenAddress, u32, u64, unsigned, type Instruction, type Signer,
} from 'ferus-sdk/chain';

const require = createRequire(import.meta.url);
const { LiteSvm, Account, FailedTransactionMetadata, Clock } = require('litesvm/dist/internal.js');

export const PROGRAM_FILE = new URL('../target/deploy/ferus_program.so', import.meta.url).pathname;
export const wallet = (): Signer => signerFromSecret(new Uint8Array(randomBytes(32)));
export const anyHash = (): Uint8Array => new Uint8Array(randomBytes(32));
export const USDC = 1_000_000n;
export const DAY = 86_400n;

/** The numbers below exist only in tests. */
export const TEST_SETTINGS = { burnPart: 1234n, maxRunning: 2n * USDC, hourLimit: 1_000_000n * USDC, caseWait: 3n * DAY, unlockWait: 7n * DAY, bountyWait: DAY };

export class World {
  svm: any;
  id = wallet().address;
  owner = wallet();
  settler = wallet();
  service = wallet();
  usdc = wallet().address;
  ferus = wallet().address;
  ferusProgram = TOKEN_2022;
  p: FerusProgram;
  now = 1_800_000_000n;
  lastLogs: string[] = [];
  lastUnits = 0n;
  lastReturn: Uint8Array = new Uint8Array(0);

  constructor(file = PROGRAM_FILE) {
    this.svm = new LiteSvm();
    this.svm.setSysvars();
    this.svm.setBuiltins();
    this.svm.setLamports(1_000_000_000_000_000n);
    this.svm.setDefaultPrograms();
    this.svm.setSigverify(true);
    this.svm.setBlockhashCheck(false);
    this.svm.addProgramFromFile(addressBytes(this.id), file);
    this.p = new FerusProgram(this.id, this.usdc);
    this.programData(this.owner.address);
    this.mint(this.usdc, 6, TOKEN);
    this.mint(this.ferus, 6, TOKEN_2022, true);
    for (const s of [this.owner, this.settler]) this.fund(s.address);
    this.setTime(this.now);
  }

  /** Every step in time is a new slot, like on the real chain. */
  slot = 1000n;
  setTime(t: bigint) {
    this.now = t;
    this.slot++;
    const c = this.svm.getClock();
    this.svm.setClock(new Clock(this.slot, c.epochStartTimestamp, c.epoch, c.leaderScheduleEpoch, t));
  }
  pass = (seconds: bigint) => this.setTime(this.now + seconds);

  put(address: string, data: Uint8Array, owner: string, lamports = 10_000_000_000n) {
    this.svm.setAccount(addressBytes(address), new Account(lamports, data, addressBytes(owner), false, 0n));
  }
  data(address: string): Uint8Array | null {
    const a = this.svm.getAccount(addressBytes(address));
    if (!a) return null;
    return new Uint8Array(a.data());
  }
  ownerOf = (address: string): string => toBase58(this.svm.getAccount(addressBytes(address)).owner());
  lamports = (address: string): bigint => this.svm.getAccount(addressBytes(address))?.lamports() ?? 0n;
  fund = (address: string, lamports = 100_000_000_000n) => this.put(address, new Uint8Array(0), SYSTEM, lamports);

  programData(authority: string | null) {
    const d = concat(u32(3), u64(1n), Uint8Array.of(authority ? 1 : 0), authority ? addressBytes(authority) : new Uint8Array(32), new Uint8Array(64));
    this.put(derive(LOADER, addressBytes(this.id)), d, LOADER);
  }

  /** Writes a mint straight into the ledger. `named` adds the same extensions many newer coins have. */
  mint(address: string, decimals: number, program: string, named = false, extra?: { kind: number; size: number }) {
    const base = new Uint8Array(82);
    base.set(u32(1), 0);
    base.set(addressBytes(this.owner.address), 4);
    base.set(u64(1_000_000_000n * 10n ** BigInt(decimals)), 36);
    base[44] = decimals;
    base[45] = 1;
    let d: Uint8Array = base;
    if (named || extra) {
      const tlv = (kind: number, body: Uint8Array) => concat(Uint8Array.of(kind, 0, body.length & 255, body.length >> 8), body);
      const str = (s: string) => concat(u32(s.length), text(s));
      const meta = concat(new Uint8Array(32), addressBytes(address), str('Test'), str('TEST'), str('https://localhost/x.json'), u32(0));
      d = concat(
        base, new Uint8Array(83), Uint8Array.of(1),
        ...(named ? [tlv(18, concat(new Uint8Array(32), addressBytes(address))), tlv(19, meta)] : []),
        ...(extra ? [tlv(extra.kind, new Uint8Array(extra.size))] : []),
      );
    }
    this.put(address, d, program);
  }
  supply = (mint: string): bigint => new DataView(this.data(mint)!.buffer).getBigUint64(36, true);

  /** Writes a token account by hand. `over` can break it in every way a token account can be broken. */
  tokens(address: string, mint: string, owner: string, amount: bigint, program = TOKEN, over: { frozen?: boolean; delegate?: string; delegated?: bigint } = {}) {
    const d = new Uint8Array(165);
    d.set(addressBytes(mint), 0);
    d.set(addressBytes(owner), 32);
    d.set(u64(amount), 64);
    d[108] = over.frozen ? 2 : 1;
    if (over.delegate) {
      d[72] = 1;
      d.set(addressBytes(over.delegate), 76);
      d.set(u64(over.delegated ?? 0n), 121);
    }
    this.put(address, d, program);
  }
  usdcOf = (wallet: string): string => tokenAddress(wallet, this.usdc);
  ferusOf = (wallet: string): string => tokenAddress(wallet, this.ferus, this.ferusProgram);
  /** The USDC account of a wallet as it is right now. */
  purse = (wallet: string) => readTokenAccount(this.data(this.usdcOf(wallet))!);
  holds = (wallet: string): bigint => this.tokenAmount(this.usdcOf(wallet));
  tokenAmount = (address: string): bigint => {
    const d = this.data(address);
    return d && d.length >= 165 ? readTokenAccount(d).amount : 0n;
  };

  /** Sends a transaction. Returns null when it worked, or the number of the refusal, or the text of another error. */
  async send(instructions: Instruction[], signers: Signer[], payer: Signer = signers[0]!): Promise<null | number | string> {
    this.svm.expireBlockhash();
    const m = buildMessage(payer.address, instructions, this.svm.latestBlockhash());
    const all = [...new Map([payer, ...signers].map((s) => [s.address, s])).values()];
    const tx = await signTransaction(unsigned(m), all);
    const res = this.svm.sendLegacyTransaction(tx);
    const failed = res instanceof FailedTransactionMetadata;
    const meta = failed ? res.meta() : res;
    this.lastLogs = meta.logs();
    this.lastUnits = meta.computeUnitsConsumed();
    this.lastReturn = new Uint8Array(meta.returnData().data());
    if (!failed) return null;
    const custom = /custom program error: 0x([0-9a-f]+)/.exec(this.lastLogs.join('\n'));
    return custom ? parseInt(custom[1]!, 16) : String(res.toString()).slice(0, 300) + this.lastLogs.slice(-3).join('|');
  }
  async ok(instructions: Instruction[], signers: Signer[], payer?: Signer) {
    const r = await this.send(instructions, signers, payer);
    if (r !== null) throw new Error(`Refused with ${r}\n${this.lastLogs.join('\n')}`);
  }

  config = () => readConfig(this.data(this.p.config)!);
  pots = () => readPots(this.data(this.p.pots)!);
  user = (w: string) => readUser(this.data(this.p.user(w))!);
  ai = (name: string) => readAi(this.data(this.p.ai(name))!);
  versionOf = (address: string) => readVersion(this.data(address)!);
  job = (a: string) => readJob(this.data(a)!);
  plan = (a: string) => readPlan(this.data(a)!);
  bounty = (a: string) => readBounty(this.data(a)!);
  gone = (a: string) => (this.data(a)?.length ?? 0) === 0;

  async start(settings: Partial<typeof TEST_SETTINGS> = {}) {
    const x = { ...TEST_SETTINGS, ...settings };
    await this.ok([this.p.init(this.owner.address, { settler: this.settler.address, service: this.service.address, ...x })], [this.owner]);
    this.tokens(this.usdcOf(this.service.address), this.usdc, this.service.address, 0n);
    return this;
  }
  async setToken(lockAmount: bigint) {
    await this.ok([this.p.setToken(this.owner.address, this.ferus, this.ferusProgram, lockAmount)], [this.owner]);
  }
  /** A wallet with SOL, USDC of its own and a record that allows nothing yet. */
  async person(usdc = 1000n * USDC): Promise<Signer> {
    const s = wallet();
    this.fund(s.address);
    this.tokens(this.usdcOf(s.address), this.usdc, s.address, usdc);
    await this.ok([this.p.openUser(s.address, s.address)], [s]);
    return s;
  }
  allow = (s: Signer, most: bigint, until = this.now + DAY) => this.ok([...(this.gone(this.p.user(s.address)) ? [this.p.openUser(s.address, s.address)] : []), this.p.allow(s.address, most, until)], [s]);
  /** Publishes and opens a version. Returns its address. */
  async makeAi(maker: Signer, name: string, amount: bigint, parent?: string, open = true): Promise<string> {
    const ai = this.p.ai(name);
    const fresh = this.gone(ai);
    const number = fresh ? 1 : this.ai(name).versions + 1;
    await this.ok(
      [...(fresh ? [this.p.createAi(maker.address, name)] : []), this.p.publish(maker.address, { name, number, amount, content: anyHash(), ...(parent ? { parent } : {}) })],
      [maker],
    );
    const v = this.p.version(ai, number);
    if (open) await this.open(name, v);
    return v;
  }
  open = (name: string, version: string) => this.ok([this.p.setVersion(this.settler.address, name, version, true, anyHash())], [this.settler]);
  async root(): Promise<bigint> {
    const n = this.pots().batches;
    await this.ok([this.p.postRoot(this.settler.address, n, anyHash(), 1)], [this.settler]);
    return n;
  }
  /** One charge for uses of versions and plain models. */
  async charge(who: string, running: bigint, groups: { version: string; uses: number }[] = [], plainUses = groups.length ? 0 : 1, over: Partial<{ number: bigint; batch: bigint; settler: Signer }> = {}) {
    const settler = over.settler ?? this.settler;
    return this.send(
      [
        this.p.charge(settler.address, {
          wallet: who, number: over.number ?? this.user(who).charges, batch: over.batch ?? this.pots().batches - 1n, plainUses, running,
          serviceUsdc: this.config().serviceUsdc, groups: groups.map((g) => ({ ...g, line: this.versionOf(g.version).line.map((l) => l.account) })),
        }),
      ],
      [settler],
    );
  }
  /**
   * Adds up every record of the program and compares: what a wallet set aside is exactly what its live jobs, plans and
   * bounties say, and the approval on its USDC account covers that sum, never less.
   */
  check(loose: string[] = []) {
    const all: Uint8Array[] = this.svm.getProgramAccounts(addressBytes(this.id)).map((x: any) => new Uint8Array(x.account().data()));
    const users = new Map(all.filter((d) => d[0] === 3).map((d) => { const u = readUser(d); return [u.wallet, u]; }));
    const sums = new Map([...users.keys()].map((k) => [k, { jobs: 0n, plans: 0n, bounties: 0n, open: 0, unpaid: 0 }]));
    let locked = 0n;
    for (const d of all) {
      if (d[0] === 4) locked += readAi(d).locked;
      if (d[0] === 6) { const j = readJob(d); if (users.get(j.wallet)?.era === j.era) sums.get(j.wallet)!.jobs += j.most; }
      if (d[0] === 7) { const p = readPlan(d); if (users.get(p.wallet)?.era === p.era) sums.get(p.wallet)!.plans += p.most * p.runsLeft; }
      if (d[0] === 8) {
        const b = readBounty(d), x = sums.get(b.wallet);
        if (!x) throw new Error('A bounty without the record of its wallet');
        x.open++;
        if (b.unpaid) x.unpaid++;
        if (users.get(b.wallet)!.era === b.era) x.bounties += b.prize;
      }
    }
    for (const [k, u] of users) {
      const x = sums.get(k)!;
      if (x.jobs !== u.jobs || x.plans !== u.plans || x.bounties !== u.bounties || x.open !== u.bountiesOpen || x.unpaid !== u.unpaid)
        throw new Error(`The record of ${k} says ${u.jobs} ${u.plans} ${u.bounties} ${u.bountiesOpen} ${u.unpaid}, the parts say ${x.jobs} ${x.plans} ${x.bounties} ${x.open} ${x.unpaid}`);
      const sum = approvedSum(u, this.now);
      if (loose.includes(k) || sum === 0n) continue;
      const t = this.purse(k);
      if (t.delegate !== this.p.user(k) || t.delegated < sum) throw new Error(`The approval of ${k} is ${t.delegated}, the record says ${sum}`);
    }
    const p = this.pots();
    if (locked !== p.locked) throw new Error(`Locks add up to ${locked}, the counters say ${p.locked}`);
    if (p.burning !== 0n) throw new Error('A burn was left open');
  }
}
