/**
 * A Solana of our own on this machine: the program, a stand-in for USDC with six decimals and a stand-in for the token on
 * the newer token program. All wallets are made up on the spot and kept outside the repository.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addressBytes, buildMessage, computeBudget, concat, FerusProgram, makeTokenAccount, Rpc, signerFromSecret, signTransaction, SYSTEM, text, TOKEN, TOKEN_2022, toBase58, toBase64,
  tokenAddress, u32, u64, u8, unsigned, type Instruction, type Signer,
} from 'ferus-sdk/chain';

export const LOCAL_DIR = process.env.FERUS_LOCAL ?? join(homedir(), '.ferus-local');
const TOOLS = process.env.SOLANA_BIN ?? join(homedir(), '.local/share/solana/install/active_release/bin');
export const SHORT_PROGRAM = new URL('../../program/target/short/ferus_program.so', import.meta.url).pathname;

export interface LocalState { program: string; usdc: string; ferus: string; secrets: Record<'owner' | 'settler' | 'service' | 'keeper' | 'program' | 'usdc' | 'ferus', number[]> }

/** A mint written straight into the first block. `coin` adds the two extensions that new coins usually carry. */
export function mintData(address: string, authority: string, coin?: { name: string; symbol: string }): Uint8Array {
  const base = new Uint8Array(82);
  base.set(u32(1), 0);
  base.set(addressBytes(authority), 4);
  base.set(u64(coin ? 1_000_000_000_000_000n : 0n), 36);
  base[44] = 6;
  base[45] = 1;
  if (!coin) return base;
  const tlv = (kind: number, body: Uint8Array) => concat(Uint8Array.of(kind, 0, body.length & 255, body.length >> 8), body);
  const str = (s: string) => concat(u32(s.length), text(s));
  return concat(
    base, new Uint8Array(83), Uint8Array.of(1),
    tlv(18, concat(new Uint8Array(32), addressBytes(address))),
    tlv(19, concat(new Uint8Array(32), addressBytes(address), str(coin.name), str(coin.symbol), str('https://localhost/token.json'), u32(0))),
  );
}
const secret = (): number[] => { const s = new Uint8Array(randomBytes(32)); return [...s, ...addressBytes(signerFromSecret(s).address)]; };
export const signer = (s: number[]): Signer => signerFromSecret(new Uint8Array(s));

export class LocalChain {
  readonly dir: string;
  readonly port: number;
  readonly rpc: Rpc;
  state!: LocalState;
  p!: FerusProgram;
  #child?: ChildProcess;
  constructor(dir = LOCAL_DIR, port = 8901) {
    this.dir = dir;
    this.port = port;
    this.rpc = new Rpc(`http://127.0.0.1:${port}`);
  }
  get w() { return Object.fromEntries(Object.entries(this.state.secrets).map(([k, v]) => [k, signer(v)])) as Record<keyof LocalState['secrets'], Signer>; }

  /** Starts it. With `fresh` everything from before is gone. */
  async start(o: { fresh?: boolean; program?: string } = {}): Promise<this> {
    mkdirSync(this.dir, { recursive: true });
    const file = join(this.dir, 'wallets.json');
    if (o.fresh || !existsSync(file)) {
      const secrets = Object.fromEntries((['owner', 'settler', 'service', 'keeper', 'program', 'usdc', 'ferus'] as const).map((k) => [k, secret()])) as LocalState['secrets'];
      writeFileSync(file, JSON.stringify({ program: signer(secrets.program).address, usdc: signer(secrets.usdc).address, ferus: signer(secrets.ferus).address, secrets }), { mode: 0o600 });
    }
    this.state = JSON.parse(readFileSync(file, 'utf8')) as LocalState;
    const { program, usdc, ferus } = this.state;
    this.p = new FerusProgram(program, usdc);
    const ledger = join(this.dir, 'ledger');
    const old = existsSync(join(ledger, 'genesis.bin')) && !o.fresh;
    if (!old) rmSync(ledger, { recursive: true, force: true });
    const account = (address: string, data: Uint8Array, owner: string) => {
      const f = join(this.dir, `${address}.json`);
      writeFileSync(f, JSON.stringify({ pubkey: address, account: { lamports: 1_000_000_000, data: [toBase64(data), 'base64'], owner, executable: false, rentEpoch: 0, space: data.length } }));
      return ['--account', address, f];
    };
    const q = this.port;
    this.#child = spawn('nice', ['-n', '10', join(TOOLS, 'solana-test-validator'), '--ledger', ledger, '--quiet', '--bind-address', '127.0.0.1', '--rpc-port', String(q), '--faucet-port', String(q + 2), '--gossip-port', String(q + 3), '--dynamic-port-range', `${q + 19}-${q + 49}`, '--limit-ledger-size', '2000000',
      ...(old ? [] : ['--upgradeable-program', program, o.program ?? SHORT_PROGRAM, this.w.owner.address, ...account(usdc, mintData(usdc, this.w.owner.address), TOKEN), ...account(ferus, mintData(ferus, this.w.owner.address, { name: 'Ferus', symbol: 'FERUS' }), TOKEN_2022)]),
    ], { stdio: 'ignore', env: { ...process.env, COPYFILE_DISABLE: '1' }, cwd: tmpdir() });
    for (let i = 0; ; i++) {
      try { if ((await fetch(`http://127.0.0.1:${q}/health`)).ok && (await this.rpc.call<number>('getBlockHeight')) > 2) break; } catch { /* not yet */ }
      if (i > 240 || this.#child.exitCode !== null) throw new Error('The local chain did not start.');
      await new Promise((r) => setTimeout(r, 250));
    }
    return this;
  }
  async stop(): Promise<void> {
    const c = this.#child;
    if (!c || c.exitCode !== null) return;
    const end = new Promise<void>((ok) => c.once('exit', () => ok()));
    c.kill('SIGINT');
    const t = setTimeout(() => c.kill('SIGKILL'), 8000);
    await end;
    clearTimeout(t);
  }

  async send(instructions: Instruction[], signers: Signer[], units = 400_000): Promise<string> {
    const { blockhash, lastValidBlockHeight } = await this.rpc.latestBlockhash();
    const m = buildMessage(signers[0]!.address, [...computeBudget(units, 1000n), ...instructions], blockhash);
    const sig = await this.rpc.send(await signTransaction(unsigned(m), signers));
    await this.rpc.confirm(sig, lastValidBlockHeight);
    return sig;
  }
  async sol(address: string, amount = 100): Promise<void> {
    const { lastValidBlockHeight } = await this.rpc.latestBlockhash();
    await this.rpc.confirm(await this.rpc.call<string>('requestAirdrop', [address, amount * 1e9]), lastValidBlockHeight);
  }
  mintTo = (mint: string, wallet: string, amount: bigint, program = TOKEN): Instruction[] => [
    makeTokenAccount(this.w.owner.address, wallet, mint, program),
    { program, accounts: [{ address: mint, writable: true }, { address: tokenAddress(wallet, mint, program), writable: true }, { address: this.w.owner.address, signer: true }], data: concat(u8(7), u64(amount)) },
  ];
  giveUsdc = (wallet: string, amount: bigint) => this.send(this.mintTo(this.state.usdc, wallet, amount), [this.w.owner]);
  giveFerus = (wallet: string, amount: bigint) => this.send(this.mintTo(this.state.ferus, wallet, amount, TOKEN_2022), [this.w.owner]);
  /** SOL and USDC from nowhere, for one made up wallet. */
  async drop(wallet: string, usdc: bigint): Promise<void> {
    await this.send([{ program: SYSTEM, accounts: [{ address: this.w.owner.address, signer: true, writable: true }, { address: wallet, writable: true }], data: concat(u32(2), u64(5_000_000_000n)) }, ...this.mintTo(this.state.usdc, wallet, usdc)], [this.w.owner]);
  }
  /** Settings of the program. The burn part has no default anywhere, so it is drawn here. */
  async init(o: { burnPart?: bigint; caseWait?: bigint; unlockWait?: bigint; bountyWait?: bigint } = {}): Promise<void> {
    const { owner, settler, service, keeper } = this.w;
    for (const x of [owner, settler, keeper]) await this.sol(x.address, 500);
    if (await this.rpc.account(this.p.config)) return;
    await this.send([makeTokenAccount(owner.address, service.address, this.state.usdc), this.p.init(owner.address, {
      settler: settler.address, service: service.address, burnPart: o.burnPart ?? BigInt(500 + Math.floor(Math.random() * 3500)), maxRunning: 3_000_000n, hourLimit: 1_000_000_000n,
      caseWait: o.caseWait ?? 20n, unlockWait: o.unlockWait ?? 20n, bountyWait: o.bountyWait ?? 5n,
    })], [owner]);
  }
}
export { toBase58 };
