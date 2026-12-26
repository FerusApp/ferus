/**
 * The keeper. A part of every paid use goes into the program's burn pot. Once in a while this turns it into $FERUS and burns it, in one
 * transaction: the program lends the USDC, a swap buys, and the program burns what arrived. If anything in between goes
 * wrong, nothing has happened. It only runs when the operator has set the token on Solana and given the keeper a wallet.
 */
import { buildMessageV0, computeBudget, fromBase64, makeTokenAccount, readTokenAccount, signTransaction, TOKEN, ASSOCIATED, tokenAddress, unsigned, type Instruction, type Signer } from 'ferus-sdk/chain';
import type { Till } from './chain/till.ts';
import { nowSec, toNumber, type Db } from './db.ts';
import { min } from './money.ts';

export interface Swap { instructions: Instruction[]; tables: Record<string, string[]>; least: bigint; signers?: Signer[] }
export type Swapper = (x: { wallet: string; usdc: string; token: string; tokenProgram: string; amount: bigint; to: string }) => Promise<Swap>;

/** Programs a swap may call. Anything else in an answer from outside is refused before it is signed. */
const ALLOWED = new Set(['JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', ASSOCIATED, TOKEN, 'ComputeBudget111111111111111111111111111111']);
interface ApiIx { programId: string; accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[]; data: string }
/** Reads the answer of the public router of Solana's exchanges. */
export function readSwap(d: any, wallet: string): Swap {
  const all = [...(d.setupInstructions ?? []), d.swapInstruction, ...(d.cleanupInstruction ? [d.cleanupInstruction] : [])] as ApiIx[];
  const instructions = all.map((i): Instruction => {
    if (!ALLOWED.has(i.programId)) throw new Error(`The swap wants to call ${i.programId}.`);
    if (i.accounts.some((a) => a.isSigner && a.pubkey !== wallet)) throw new Error('The swap wants somebody else to sign.');
    return { program: i.programId, accounts: i.accounts.map((a) => ({ address: a.pubkey, signer: a.isSigner, writable: a.isWritable })), data: fromBase64(i.data) };
  });
  const least = BigInt(d.otherAmountThreshold);
  if (least <= 0n) throw new Error('The swap promises nothing.');
  return { instructions, tables: d.addressesByLookupTableAddress ?? {}, least };
}
export const router = (url: string): Swapper => async (x) => {
  const q = new URLSearchParams({ inputMint: x.usdc, outputMint: x.token, amount: String(x.amount), taker: x.wallet, destinationTokenAccount: x.to, slippageBps: '300', maxBytes: '780' });
  const r = await fetch(`${url.replace(/\/$/, '')}/build?${q}`, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`The router of the exchanges answered ${r.status}.`);
  const d = (await r.json()) as any;
  if (d.inputMint !== x.usdc || d.outputMint !== x.token || String(d.inAmount) !== String(x.amount)) throw new Error('The swap is not the one that was asked for.');
  return readSwap(d, x.wallet);
};

export class Keeper {
  readonly db: Db; readonly till: Till; readonly wallet: Signer; readonly swap: Swapper;
  /** Below this it is not worth a transaction. */
  readonly least: bigint;
  constructor(db: Db, till: Till, wallet: Signer, swap: Swapper, least = 1_000_000n) { this.db = db; this.till = till; this.wallet = wallet; this.swap = swap; this.least = least; }

  /** Burns once when it is time. Says why when it did not. */
  async round(): Promise<{ tx: string; usdc: bigint; tokens: bigint } | string> {
    const { till, wallet } = this;
    const c = await till.config(0);
    if (!c.tokenSet) return 'The token is not set.';
    if (c.keeper !== wallet.address) return 'The keeper is switched off.';
    if (c.paused) return 'Paused.';
    const pots = await till.pots(0);
    if (BigInt(nowSec()) < pots.lastBurn + c.burnGap) return 'Too early.';
    const pot = await till.rpc.account(till.p.burnPot);
    const amount = min(pot?.data.length ? readTokenAccount(pot.data).amount : 0n, c.burnMax);
    if (amount < this.least) return 'Too little so far.';
    const box = till.p.burnBox(c.tokenMint);
    const s = await this.swap({ wallet: wallet.address, usdc: till.p.usdc, token: c.tokenMint, tokenProgram: c.tokenProgram, amount, to: box });
    const own = tokenAddress(wallet.address, till.p.usdc);
    const { blockhash, lastValidBlockHeight } = await till.rpc.latestBlockhash();
    const list = [...computeBudget(900_000, 20_000n), makeTokenAccount(wallet.address, wallet.address, till.p.usdc), till.p.openBurn(wallet.address, own, amount, s.least), ...s.instructions.filter((i) => i.program !== 'ComputeBudget111111111111111111111111111111'), till.p.closeBurn(wallet.address, c.tokenMint, c.tokenProgram)];
    const message = buildMessageV0(wallet.address, list, blockhash, s.tables);
    const tx = await signTransaction(unsigned(message), [wallet, ...(s.signers ?? [])]);
    if (tx.length > 1232) throw new Error(`The swap is too large for one transaction (${tx.length} bytes).`);
    const sig = await till.rpc.send(tx);
    await till.rpc.confirm(sig, lastValidBlockHeight);
    const after = await till.pots(0);
    const tokens = after.burnedTokens - pots.burnedTokens;
    this.db.prepare('INSERT OR IGNORE INTO burns (tx, usdc, tokens, at) VALUES (?,?,?,?)').run(sig, toNumber(amount), String(tokens), nowSec());
    return { tx: sig, usdc: amount, tokens };
  }
}
