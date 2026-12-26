/** Looks at a transaction somebody else built before a wallet signs it. */
import { addressBytes, sameBytes } from './bytes.ts';
import type { FerusProgram } from './program.ts';
import { ASSOCIATED, COMPUTE, readMessage, readTransaction, tokenAddress, type Instruction } from './transaction.ts';

/** Kinds of instructions a person's wallet ever has to sign. */
const MINE = new Set([10, 13, 14, 15, 20, 21, 23, 24, 25, 27, 30, 33, 34, 36, 38, 40, 43, 44, 45]);
/** Where an instruction says who receives something. Payments are not here: the program itself knows their receivers. */
const PAYS_OUT: Record<number, number> = { 25: 5 };

/**
 * Throws unless a transaction only talks to the Ferus program, is paid by this wallet, and sends money nowhere but to the
 * wallet itself. Returns the Ferus instructions in it.
 */
export function onlyOurs(tx: Uint8Array, wallet: string, p: FerusProgram): Instruction[] {
  const m = readMessage(readTransaction(tx).message);
  const no = (): never => { throw new Error('This transaction does something else than it should. It was not signed.'); };
  if (m.signers[0] !== wallet || m.signers.length > 2) no();
  const out: Instruction[] = [];
  for (const i of m.instructions) {
    if (i.program === COMPUTE) {
      // A fee nobody would agree to: more than about 0.01 SOL.
      if (i.data[0] === 3 && new DataView(i.data.buffer, i.data.byteOffset).getBigUint64(1, true) > 50_000_000n) no();
      continue;
    }
    if (i.program === ASSOCIATED) { if (i.accounts[0]?.address !== wallet || i.accounts[2]?.address !== wallet) no(); continue; }
    if (i.program !== p.id || !MINE.has(i.data[0]!)) no();
    const to = PAYS_OUT[i.data[0]!];
    if (to !== undefined) {
      if (i.accounts[to]!.address !== tokenAddress(wallet, i.accounts[6]!.address, i.accounts[7]!.address)) no();
    }
    out.push(i);
  }
  return out;
}
/** Throws unless the only Ferus instruction in a transaction is exactly the one that was asked for. */
export function exactly(tx: Uint8Array, wallet: string, p: FerusProgram, want: Instruction): void {
  const got = onlyOurs(tx, wallet, p);
  const same = got.length === 1 && sameBytes(got[0]!.data, want.data) && got[0]!.accounts.length === want.accounts.length && got[0]!.accounts.every((a, i) => sameBytes(addressBytes(a.address), addressBytes(want.accounts[i]!.address)));
  if (!same) throw new Error('This transaction is not the one that was asked for. It was not signed.');
}
