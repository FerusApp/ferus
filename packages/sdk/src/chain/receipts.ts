/** Receipts and the tree that ties a batch of them to one root on Solana. The same code runs in the engine and in the browser. */
import { concat, fromHex, text, toHex, u8 } from './bytes.ts';
import { sha256 } from './transaction.ts';

/** What a receipt says. All amounts are millionths of a USDC, as text, so nothing is rounded on the way. */
export interface Receipt {
  id: string;
  /** Wallet that paid. */
  wallet: string;
  /** chat, picture, voice, job, test, build */
  kind: string;
  /** Short name of the AI, or null for a plain open model. */
  ai: string | null;
  /** Number of the version that answered. */
  version: number | null;
  model: string;
  host: string;
  /** The price that was shown before. */
  shown: string;
  /** What was charged. Never more than shown. */
  paid: string;
  at: string;
  /** Hash of the question and answer. The words themselves are not in the receipt. */
  words: string;
}

const FIELDS: (keyof Receipt)[] = ['id', 'wallet', 'kind', 'ai', 'version', 'model', 'host', 'shown', 'paid', 'at', 'words'];

/** One fixed way to write a receipt down, so that everybody gets the same hash. */
export const receiptText = (r: Receipt): string => JSON.stringify(FIELDS.map((f) => r[f] ?? null));

/** Leaves start with 0 and branches with 1, so a branch can never pass for a receipt. */
export const receiptLeaf = (r: Receipt): string => toHex(sha256(concat(u8(0), text(receiptText(r)))));
const branch = (a: string, b: string): string => toHex(sha256(concat(u8(1), fromHex(a), fromHex(b))));

export interface ProofStep {
  side: 'left' | 'right';
  hash: string;
}

/** Root of a list of leaves, in their order. A leaf without a partner moves up as it is. */
export function merkleRoot(leaves: string[]): string {
  if (leaves.length === 0) throw new Error('A batch needs at least one receipt.');
  let row = leaves;
  while (row.length > 1) row = row.flatMap((h, i) => (i % 2 ? [] : i + 1 < row.length ? [branch(h, row[i + 1]!)] : [h]));
  return row[0]!;
}

export function merkleProof(leaves: string[], index: number): ProofStep[] {
  if (!(index >= 0 && index < leaves.length)) throw new RangeError('No such receipt.');
  const steps: ProofStep[] = [];
  let row = leaves;
  let i = index;
  while (row.length > 1) {
    const other = i % 2 ? i - 1 : i + 1;
    if (other < row.length) steps.push({ side: i % 2 ? 'left' : 'right', hash: row[other]! });
    row = row.flatMap((h, k) => (k % 2 ? [] : k + 1 < row.length ? [branch(h, row[k + 1]!)] : [h]));
    i >>= 1;
  }
  return steps;
}

/** True when this receipt is part of the batch with this root. */
export function checkReceipt(r: Receipt, proof: ProofStep[], root: string): boolean {
  let h = receiptLeaf(r);
  for (const p of proof) {
    if (!/^[0-9a-f]{64}$/.test(p.hash)) return false;
    h = p.side === 'left' ? branch(p.hash, h) : branch(h, p.hash);
  }
  return h === root;
}
