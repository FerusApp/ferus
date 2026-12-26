/** Every instruction and account of the Ferus program. The order of accounts is the order in the program's comments. */
import { addressBytes, concat, readU32, readU64, text, toBase58, toHex, u32, u64, u8 } from './bytes.ts';
import { derive, INSTRUCTIONS, LOADER, sha256, SYSTEM, TOKEN, tokenAddress, type AccountRef, type Instruction } from './transaction.ts';

const w = (address: string): AccountRef => ({ address, writable: true });
const s = (address: string): AccountRef => ({ address, signer: true });
const sw = (address: string): AccountRef => ({ address, signer: true, writable: true });
const r = (address: string): AccountRef => ({ address });

export const NO_ADDRESS = SYSTEM;
export const MAX_LINE = 6;
export const MAX_PARTS = 6;
export const ROOTS_PER_PAGE = 200;

/** The name of an AI on Solana is the hash of its short name. */
export const nameHash = (name: string): Uint8Array => sha256(text(name));

export interface InitSettings {
  settler: string;
  service: string;
  burnPart: bigint;
  maxRunning: bigint;
  hourLimit: bigint;
  caseWait: bigint;
  unlockWait: bigint;
  bountyWait: bigint;
}

export const SETTING = {
  authority: 0,
  settler: 1,
  keeper: 2,
  service: 3,
  paused: 10,
  lockAmount: 11,
  burnPart: 12,
  maxRunning: 13,
  hourLimit: 14,
  caseWait: 15,
  unlockWait: 16,
  bountyWait: 17,
  burnMax: 18,
  burnGap: 19,
} as const;
export type Setting = keyof typeof SETTING;

export interface UseGroup {
  version: string;
  uses: number;
  /** USDC accounts of the family line, oldest first, exactly as the version says. */
  line: string[];
}
/** What a charge or the payment of a job needs to know besides the wallet. */
export interface Receivers {
  /** The service's USDC account, as written in the settings. */
  serviceUsdc: string;
}

/** Knows the addresses of one deployment and builds its instructions. */
export class FerusProgram {
  readonly id: string;
  readonly usdc: string;
  readonly config: string;
  readonly pots: string;
  /** The program's own USDC, which buys and burns $FERUS. No money of any person is ever in it. */
  readonly burnPot: string;
  readonly #users = new Map<string, string>();
  readonly #sources = new Map<string, string>();

  constructor(id: string, usdc: string) {
    this.id = id;
    this.usdc = usdc;
    this.config = derive(id, text('config'));
    this.pots = derive(id, text('pots'));
    this.burnPot = derive(id, text('burnpot'));
  }

  /** The record of what a wallet approved. It is also the delegate on that wallet's USDC account. */
  user = (wallet: string): string => this.#kept(this.#users, wallet, () => derive(this.id, text('user'), addressBytes(wallet)));
  /** The USDC account of a wallet. */
  source = (wallet: string): string => this.#kept(this.#sources, wallet, () => tokenAddress(wallet, this.usdc));
  #kept(map: Map<string, string>, wallet: string, make: () => string): string {
    let a = map.get(wallet);
    if (!a) {
      a = make();
      if (map.size > 5000) map.clear();
      map.set(wallet, a);
    }
    return a;
  }
  ai = (name: string): string => derive(this.id, text('ai'), nameHash(name));
  version = (ai: string, number: number): string => derive(this.id, text('version'), addressBytes(ai), u32(number));
  job = (wallet: string, nonce: bigint): string => derive(this.id, text('job'), addressBytes(wallet), u64(nonce));
  plan = (wallet: string, nonce: bigint): string => derive(this.id, text('plan'), addressBytes(wallet), u64(nonce));
  bounty = (wallet: string, nonce: bigint): string => derive(this.id, text('bounty'), addressBytes(wallet), u64(nonce));
  rootsPage = (batch: bigint): string => derive(this.id, text('roots'), u32(Number(batch / BigInt(ROOTS_PER_PAGE))));
  lockBox = (mint: string): string => derive(this.id, text('lock'), addressBytes(mint));
  burnBox = (mint: string): string => derive(this.id, text('burn'), addressBytes(mint));
  programData = (): string => derive(LOADER, addressBytes(this.id));

  #ix(kind: number, accounts: AccountRef[], ...data: Uint8Array[]): Instruction {
    return { program: this.id, accounts, data: concat(u8(kind), ...data) };
  }

  init(owner: string, x: InitSettings): Instruction {
    return this.#ix(
      0,
      [sw(owner), r(this.programData()), w(this.config), w(this.pots), w(this.burnPot), r(this.usdc), r(TOKEN), r(SYSTEM)],
      addressBytes(x.settler),
      addressBytes(x.service),
      u64(x.burnPart),
      u64(x.maxRunning),
      u64(x.hourLimit),
      u64(x.caseWait),
      u64(x.unlockWait),
      u64(x.bountyWait),
    );
  }
  set(authority: string, what: Setting, value: string | bigint): Instruction {
    const v = typeof value === 'string' ? addressBytes(value) : concat(u64(value), new Uint8Array(24));
    return this.#ix(1, [s(authority), w(this.config)], u8(SETTING[what]), v);
  }
  acceptAuthority = (next: string): Instruction => this.#ix(2, [s(next), w(this.config)]);
  setToken(authority: string, mint: string, tokenProgram: string, lockAmount: bigint): Instruction {
    return this.#ix(
      3,
      [sw(authority), w(this.config), w(this.pots), r(mint), w(this.lockBox(mint)), w(this.burnBox(mint)), r(tokenProgram), r(SYSTEM)],
      u64(lockAmount),
    );
  }
  postRoot(settler: string, batch: bigint, root: Uint8Array, count: number): Instruction {
    return this.#ix(4, [sw(settler), r(this.config), w(this.pots), w(this.rootsPage(batch)), r(SYSTEM)], u64(batch), root, u32(count));
  }

  /** Accounts of everything that changes an approval, in this order. */
  #mine = (wallet: string): AccountRef[] => [r(this.config), w(this.user(wallet)), w(this.source(wallet)), r(this.usdc), r(TOKEN)];

  openUser = (payer: string, wallet: string): Instruction =>
    this.#ix(10, [sw(payer), r(wallet), w(this.user(wallet)), r(this.config), r(SYSTEM)]);
  /** Approves again exactly what is written in the record. */
  renew = (wallet: string): Instruction => this.#ix(13, [s(wallet), ...this.#mine(wallet)]);
  /** Sets the limit for uses. What was used starts again from zero. */
  allow = (wallet: string, limit: bigint, until: bigint): Instruction => this.#ix(14, [s(wallet), ...this.#mine(wallet)], u64(limit), u64(until));
  /** Ends everything this wallet approved, in one step. */
  endAll = (wallet: string): Instruction => this.#ix(15, [sw(wallet), w(this.user(wallet)), w(this.source(wallet)), r(TOKEN)]);
  charge(
    settler: string,
    x: { wallet: string; number: bigint; batch: bigint; plainUses: number; running: bigint; groups: UseGroup[] } & Receivers,
  ): Instruction {
    return this.#ix(
      16,
      [
        s(settler), r(this.config), w(this.pots), w(this.user(x.wallet)), w(this.source(x.wallet)), r(this.usdc), r(TOKEN), w(x.serviceUsdc), w(this.burnPot),
        ...x.groups.flatMap((g) => [r(g.version), ...g.line.map(w)]),
      ],
      u64(x.number), u64(x.batch), u32(x.plainUses), u64(x.running), u8(x.groups.length),
      ...x.groups.map((g) => u32(g.uses)),
    );
  }

  createAi = (maker: string, name: string): Instruction => this.#ix(20, [sw(maker), w(this.ai(name)), r(SYSTEM)], nameHash(name));
  publish(maker: string, x: { name: string; number: number; amount: bigint; content: Uint8Array; parent?: string }): Instruction {
    const ai = this.ai(x.name);
    return this.#ix(
      21,
      [sw(maker), w(ai), r(this.config), r(this.source(maker)), w(this.version(ai, x.number)), r(SYSTEM), ...(x.parent ? [r(x.parent)] : [])],
      u64(x.amount),
      x.content,
    );
  }
  setVersion = (settler: string, name: string, version: string, open: boolean, result: Uint8Array): Instruction =>
    this.#ix(22, [s(settler), r(this.config), w(this.ai(name)), w(version)], u8(open ? 1 : 2), result);
  lock = (maker: string, name: string, from: string, mint: string, tokenProgram: string, amount: bigint): Instruction =>
    this.#ix(23, [s(maker), r(this.config), w(this.pots), w(this.ai(name)), w(from), w(this.lockBox(mint)), r(mint), r(tokenProgram)], u64(amount));
  startUnlock = (maker: string, name: string): Instruction => this.#ix(24, [s(maker), r(this.config), w(this.ai(name))]);
  finishUnlock = (maker: string, name: string, to: string, mint: string, tokenProgram: string): Instruction =>
    this.#ix(25, [s(maker), r(this.config), w(this.pots), w(this.ai(name)), w(this.lockBox(mint)), w(to), r(mint), r(tokenProgram)]);
  openCase = (by: string, name: string, evidence: Uint8Array): Instruction => this.#ix(26, [s(by), r(this.config), w(this.ai(name))], evidence);
  answerCase = (maker: string, name: string, answer: Uint8Array): Instruction => this.#ix(27, [s(maker), w(this.ai(name))], answer);
  closeCase = (by: string, name: string, burn: boolean, mint: string, tokenProgram: string): Instruction =>
    this.#ix(28, [s(by), r(this.config), w(this.pots), w(this.ai(name)), w(this.lockBox(mint)), w(mint), r(tokenProgram)], u8(burn ? 1 : 0));

  postJob(wallet: string, x: { nonce: bigint; version: string; most: bigint; deadline: bigint; hires: number; spec: Uint8Array }): Instruction {
    return this.#ix(
      30,
      [sw(wallet), ...this.#mine(wallet), w(this.job(wallet, x.nonce)), r(x.version), r(SYSTEM)],
      u64(x.most), u64(x.deadline), u8(x.hires), x.spec,
    );
  }
  addPart = (settler: string, job: string, version: string): Instruction => this.#ix(31, [s(settler), r(this.config), w(job), r(version)]);
  passJob = (settler: string, x: { job: string; wallet: string; running: bigint; result: Uint8Array }): Instruction =>
    this.#ix(32, [s(settler), r(this.config), w(this.user(x.wallet)), r(this.source(x.wallet)), w(x.job)], u64(x.running), x.result);
  /** Pays parts of a passed job. `who` is the service, or the wallet itself. */
  payJob(
    who: string,
    x: { job: string; wallet: string; payer: string; running: boolean; parts: { index: number; version: string; line: string[] }[] } & Receivers,
  ): Instruction {
    return this.#ix(
      33,
      [
        s(who), r(this.config), w(this.pots), w(this.user(x.wallet)), w(this.source(x.wallet)), r(this.usdc), r(TOKEN), w(x.serviceUsdc), w(this.burnPot),
        w(x.job), w(x.payer), ...x.parts.flatMap((p) => [r(p.version), ...p.line.map(w)]),
      ],
      u8(who === x.wallet ? 1 : 0), u8(x.running ? 1 : 0), u8(x.parts.length), ...x.parts.map((p) => u8(p.index)),
    );
  }
  endJob = (who: string, x: { job: string; wallet: string; payer: string }): Instruction =>
    this.#ix(34, [s(who), ...this.#mine(x.wallet), w(x.job), w(x.payer)]);

  postPlan(
    wallet: string,
    x: { nonce: bigint; version: string; most: bigint; runs: bigint; gap: bigint; first: bigint; runTime: bigint; hires: number; spec: Uint8Array },
  ): Instruction {
    return this.#ix(
      36,
      [sw(wallet), ...this.#mine(wallet), w(this.plan(wallet, x.nonce)), r(x.version), r(SYSTEM)],
      u64(x.most), u64(x.runs), u64(x.gap), u64(x.first), u64(x.runTime), u8(x.hires), x.spec,
    );
  }
  runPlan = (settler: string, x: { plan: string; wallet: string; jobNonce: bigint; version: string }): Instruction =>
    this.#ix(37, [sw(settler), r(this.config), w(this.user(x.wallet)), w(x.plan), w(this.job(x.wallet, x.jobNonce)), r(x.version), r(SYSTEM)]);
  endPlan = (who: string, plan: string, wallet = who): Instruction => this.#ix(38, [s(who), ...this.#mine(wallet), w(plan), w(wallet)]);

  postBounty(wallet: string, x: { nonce: bigint; prize: bigint; deadline: bigint; spec: Uint8Array }): Instruction {
    return this.#ix(
      40,
      [sw(wallet), ...this.#mine(wallet), w(this.bounty(wallet, x.nonce)), r(SYSTEM)],
      u64(x.prize), u64(x.deadline), x.spec,
    );
  }
  nameWinner = (settler: string, bounty: string, name: string, result: Uint8Array): Instruction =>
    this.#ix(41, [s(settler), r(this.config), w(bounty), r(this.ai(name))], result);
  dropWinner = (authority: string, bounty: string, wallet: string): Instruction =>
    this.#ix(42, [s(authority), r(this.config), w(bounty), w(this.user(wallet))]);
  /** Pays the winner by the approval, or by the signature of the wallet that set the bounty. */
  payBounty = (bounty: string, winner: string, wallet: string, byWallet = false): Instruction =>
    this.#ix(
      43,
      [r(this.config), w(bounty), w(this.user(wallet)), w(this.source(wallet)), r(this.usdc), r(TOKEN), w(this.source(winner)), byWallet ? sw(wallet) : w(wallet)],
      u8(byWallet ? 1 : 0),
    );
  endBounty = (who: string, bounty: string, wallet = who): Instruction => this.#ix(44, [s(who), ...this.#mine(wallet), w(bounty), w(wallet)]);
  coverBounty = (wallet: string, bounty: string): Instruction => this.#ix(45, [s(wallet), ...this.#mine(wallet), w(bounty)]);

  openBurn = (keeper: string, to: string, amount: bigint, floor: bigint): Instruction =>
    this.#ix(50, [s(keeper), r(this.config), w(this.pots), w(this.burnPot), w(to), r(this.usdc), r(TOKEN), r(INSTRUCTIONS)], u64(amount), u64(floor));
  closeBurn = (keeper: string, mint: string, tokenProgram: string): Instruction =>
    this.#ix(51, [s(keeper), r(this.config), w(this.pots), w(this.burnBox(mint)), w(mint), r(tokenProgram)]);
}

const key = (b: Uint8Array, at: number) => toBase58(b.subarray(at, at + 32));
const hash = (b: Uint8Array, at: number) => toHex(b.subarray(at, at + 32));
function open(b: Uint8Array, tag: number, size: number): void {
  if (b[0] !== tag || b.length < size) throw new Error('This account is not what it should be.');
}

export interface ConfigAccount {
  paused: boolean; tokenSet: boolean; authority: string; nextAuthority: string; settler: string; keeper: string; service: string;
  serviceUsdc: string; burnPot: string; usdc: string; tokenMint: string; tokenProgram: string; lockAmount: bigint; burnPart: bigint; maxRunning: bigint; hourLimit: bigint;
  caseWait: bigint; unlockWait: bigint; bountyWait: bigint; burnMax: bigint; burnGap: bigint;
}
export function readConfig(b: Uint8Array): ConfigAccount {
  open(b, 1, 396);
  const n = (i: number) => readU64(b, 324 + i * 8);
  return {
    paused: b[2] === 1, tokenSet: b[3] === 1,
    authority: key(b, 4), nextAuthority: key(b, 36), settler: key(b, 68), keeper: key(b, 100), service: key(b, 132),
    serviceUsdc: key(b, 164), burnPot: key(b, 196), usdc: key(b, 228), tokenMint: key(b, 260), tokenProgram: key(b, 292),
    lockAmount: n(0), burnPart: n(1), maxRunning: n(2), hourLimit: n(3), caseWait: n(4), unlockWait: n(5), bountyWait: n(6), burnMax: n(7), burnGap: n(8),
  };
}

export interface PotsAccount {
  tokenDecimals: number; hourStart: bigint; hourCharged: bigint; batches: bigint; locked: bigint;
  burning: bigint; burnFloor: bigint; lastBurn: bigint; burnedUsdc: bigint; burnedTokens: bigint; cheatBurned: bigint;
}
export function readPots(b: Uint8Array): PotsAccount {
  open(b, 2, 88);
  const n = (i: number) => readU64(b, 8 + i * 8);
  return {
    tokenDecimals: b[2]!, hourStart: n(0), hourCharged: n(1), batches: n(2), locked: n(3), burning: n(4),
    burnFloor: n(5), lastBurn: n(6), burnedUsdc: n(7), burnedTokens: n(8), cheatBurned: n(9),
  };
}

/** How long after the end of a limit its last uses may still be charged. */
export const SETTLE_TIME = 3600n;

export interface UserAccount {
  wallet: string; source: string;
  /** Changes when the wallet ends everything. What was set up in an older era can take nothing. */
  era: bigint; charges: bigint; nonce: bigint;
  limit: bigint; used: bigint; until: bigint;
  /** Set aside inside the approval, each on its own. */
  jobs: bigint; plans: bigint; bounties: bigint;
  spentTotal: bigint; bountiesOpen: number; unpaid: number;
}
export function readUser(b: Uint8Array): UserAccount {
  open(b, 3, 168);
  const n = (i: number) => readU64(b, 72 + i * 8);
  return {
    wallet: key(b, 8), source: key(b, 40), era: n(0), charges: n(1), nonce: n(2), limit: n(4), used: n(5), until: n(6),
    jobs: n(7), plans: n(8), bounties: n(9), spentTotal: n(10), bountiesOpen: readU32(b, 160), unpaid: readU32(b, 164),
  };
}
/** What is left of the limit for uses. */
export const usesLeft = (u: UserAccount, now: bigint, settleTime = SETTLE_TIME): bigint =>
  now > u.until + settleTime || u.used > u.limit ? 0n : u.limit - u.used;
/** Everything a wallet approved together. The approval on its USDC account is set to this whenever the wallet signs. */
export const approvedSum = (u: UserAccount, now: bigint, settleTime = SETTLE_TIME): bigint => usesLeft(u, now, settleTime) + u.jobs + u.plans + u.bounties;

export interface AiAccount {
  status: 'draft' | 'listed' | 'leaving' | 'burned'; caseState: 'none' | 'open' | 'answered'; versions: number; maker: string; nameHash: string;
  locked: bigint; unlockAt: bigint; caseAt: bigint; caseBy: string; evidence: string; answer: string;
}
export function readAi(b: Uint8Array): AiAccount {
  open(b, 4, 192);
  return {
    status: (['draft', 'listed', 'leaving', 'burned'] as const)[b[2]!]!, caseState: (['none', 'open', 'answered'] as const)[b[3]!]!,
    versions: readU32(b, 4), maker: key(b, 8), nameHash: hash(b, 40), locked: readU64(b, 72), unlockAt: readU64(b, 80), caseAt: readU64(b, 88),
    caseBy: key(b, 96), evidence: hash(b, 128), answer: hash(b, 160),
  };
}

export interface VersionAccount {
  status: 'waiting' | 'open' | 'closed'; number: number; ai: string; parent: string | null; content: string; result: string; lineSum: bigint;
  line: { wallet: string; account: string; amount: bigint }[];
}
export function readVersion(b: Uint8Array): VersionAccount {
  open(b, 5, 144);
  const parent = key(b, 40);
  return {
    status: (['waiting', 'open', 'closed'] as const)[b[2]!]!, number: readU32(b, 4), ai: key(b, 8), parent: parent === NO_ADDRESS ? null : parent,
    content: hash(b, 72), result: hash(b, 104), lineSum: readU64(b, 136),
    line: Array.from({ length: b[3]! }, (_, i) => ({ wallet: key(b, 144 + i * 72), account: key(b, 176 + i * 72), amount: readU64(b, 208 + i * 72) })),
  };
}

export interface JobAccount {
  status: 'open' | 'passed'; hiresLeft: number; runningPaid: boolean; wallet: string; payer: string; nonce: bigint; era: bigint;
  /** While open the most it may cost. After the pass what is still to be paid. */
  most: bigint;
  running: bigint; deadline: bigint; spec: string; result: string; parts: { version: string; sum: bigint; paid: boolean }[];
}
export function readJob(b: Uint8Array): JobAccount {
  open(b, 6, 176 + 6 * 41);
  return {
    status: b[2] === 2 ? 'passed' : 'open', hiresLeft: b[4]!, runningPaid: b[5] === 1, wallet: key(b, 8), payer: key(b, 40), nonce: readU64(b, 72),
    era: readU64(b, 80), most: readU64(b, 88), running: readU64(b, 96), deadline: readU64(b, 104), spec: hash(b, 112), result: hash(b, 144),
    parts: Array.from({ length: b[3]! }, (_, i) => ({ version: key(b, 176 + i * 41), sum: readU64(b, 208 + i * 41), paid: b[216 + i * 41] === 1 })),
  };
}

export interface PlanAccount {
  hires: number; wallet: string; nonce: bigint; era: bigint; version: string; spec: string; most: bigint; runsLeft: bigint; gap: bigint; nextAt: bigint;
  runTime: bigint;
}
export function readPlan(b: Uint8Array): PlanAccount {
  open(b, 7, 160);
  return {
    hires: b[2]!, wallet: key(b, 8), nonce: readU64(b, 40), era: readU64(b, 48), version: key(b, 56), spec: hash(b, 88), most: readU64(b, 120),
    runsLeft: readU64(b, 128), gap: readU64(b, 136), nextAt: readU64(b, 144), runTime: readU64(b, 152),
  };
}

export interface BountyAccount {
  status: 'open' | 'won'; unpaid: boolean; wallet: string; nonce: bigint; era: bigint; prize: bigint; deadline: bigint; spec: string;
  winner: string; winnerUsdc: string; result: string; wonAt: bigint;
}
export function readBounty(b: Uint8Array): BountyAccount {
  open(b, 8, 208);
  return {
    status: b[2] === 2 ? 'won' : 'open', unpaid: b[3] === 1, wallet: key(b, 8), nonce: readU64(b, 40), era: readU64(b, 48), prize: readU64(b, 56),
    deadline: readU64(b, 64), spec: hash(b, 72), winner: key(b, 104), winnerUsdc: key(b, 136), result: hash(b, 168), wonAt: readU64(b, 200),
  };
}

export function readRoot(page: Uint8Array, batch: bigint): { root: string; at: bigint; count: number } | null {
  open(page, 9, 8);
  const at = 8 + Number(batch % BigInt(ROOTS_PER_PAGE)) * 48;
  const time = readU64(page, at + 32);
  return time === 0n ? null : { root: hash(page, at), at: time, count: readU32(page, at + 40) };
}

export interface TokenAccountState {
  mint: string; owner: string; amount: bigint; frozen: boolean;
  /** The one other address that may move money out of it, and how much. */
  delegate: string | null; delegated: bigint;
}
export function readTokenAccount(b: Uint8Array): TokenAccountState {
  if (b.length < 165) throw new Error('This is not a token account.');
  const has = b[72] === 1;
  return {
    mint: key(b, 0), owner: key(b, 32), amount: readU64(b, 64), frozen: b[108] === 2,
    delegate: has ? key(b, 76) : null, delegated: has ? readU64(b, 121) : 0n,
  };
}
/** What a charge says it really paid: the sum, and which makers in the order of the instruction. */
export function readPaid(b: Uint8Array): { total: bigint; paid: (i: number) => boolean } {
  const mask = b.length >= 16 ? readU64(b, 8) : 0n;
  return { total: readU64(b, 0), paid: (i) => i < 64 && ((mask >> BigInt(i)) & 1n) === 1n };
}
export const readSupply = (mint: Uint8Array): bigint => readU64(mint, 36);

/** What the program says when it refuses, in plain words. */
export const REFUSALS: Record<number, string> = {
  100: 'The request does not fit the program.', 101: 'A signature is missing.', 102: 'This account belongs to another program.',
  103: 'This is the wrong kind of account.', 104: 'This is not the right address.', 105: 'This wallet may not do that.', 106: 'The number is too large.',
  107: 'Charges are paused at the moment. Cancelling still works.', 108: 'This is the wrong token.', 109: 'This is not the right token account.',
  110: 'There is not enough USDC in the wallet for this.', 111: 'The limit is used up.', 112: 'The limit has run out.',
  113: 'The approval on this wallet is gone or too small.', 114: 'Something else was settled first. Try again.', 115: 'The running cost is too high.',
  116: 'The hourly ceiling is reached. Settling goes on in the next hour.', 117: 'This version is not open.', 118: 'This family line is too long to build on.',
  119: 'This is not the right receiver.', 120: 'That is more than the amount allows.', 121: 'This AI is not listed.', 122: 'The $FERUS lock is missing.',
  123: 'There is an open case about this AI.', 124: 'There is no open case.', 125: 'It is too early for that.', 126: 'The deadline has passed.',
  127: 'This job is not in the right state.', 128: 'No more workers can be hired for this job.', 129: 'There is nothing to do.',
  130: 'The token is not set yet.', 131: 'The token is in use.', 132: 'This token can change its own transfers.', 133: 'The burn is not complete.',
  134: 'Too little would burn.', 135: 'The locked $FERUS does not add up.', 136: 'This waiting time is too short.',
  137: 'The wallet cancelled this.', 138: 'This wallet still owes a prize. It can set a new bounty after paying it.',
};
