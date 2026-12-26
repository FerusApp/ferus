/** Solana transactions, only what Ferus needs: legacy messages, signatures, derived addresses. */
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { addressBytes, concat, fromBase58, text, toBase58, u32, u64, u8 } from './bytes.ts';

export interface AccountRef {
  address: string;
  signer?: boolean;
  writable?: boolean;
}
export interface Instruction {
  program: string;
  accounts: AccountRef[];
  data: Uint8Array;
}
export interface Signer {
  address: string;
  sign(message: Uint8Array): Uint8Array | Promise<Uint8Array>;
}

const compact = (n: number): Uint8Array => {
  const out: number[] = [];
  for (;;) {
    if (n < 128) return Uint8Array.from([...out, n]);
    out.push((n & 127) | 128);
    n >>= 7;
  }
};
const readCompact = (b: Uint8Array, at: number): [number, number] => {
  let n = 0;
  for (let shift = 0; shift < 21; shift += 7) {
    const x = b[at++];
    if (x === undefined) break;
    n |= (x & 127) << shift;
    if (x < 128) return [n, at];
  }
  throw new Error('This transaction cannot be read.');
};

/** Builds the bytes that are signed. The first account always pays the network fee. */
export function buildMessage(payer: string, instructions: Instruction[], blockhash: string): Uint8Array {
  const seen = new Map<string, { signer: boolean; writable: boolean }>([[payer, { signer: true, writable: true }]]);
  for (const ix of instructions) {
    for (const a of ix.accounts) {
      const s = seen.get(a.address) ?? { signer: false, writable: false };
      s.signer ||= a.signer === true;
      s.writable ||= a.writable === true;
      seen.set(a.address, s);
    }
    if (!seen.has(ix.program)) seen.set(ix.program, { signer: false, writable: false });
  }
  const rank = (s: { signer: boolean; writable: boolean }) => (s.signer ? 0 : 2) + (s.writable ? 0 : 1);
  const list = [...seen].sort(([a, x], [b, y]) => (a === payer ? -1 : b === payer ? 1 : rank(x) - rank(y)));
  if (list.length > 256) throw new Error('Too many accounts for one transaction.');
  const index = new Map(list.map(([a], i) => [a, i]));
  const count = (f: (s: { signer: boolean; writable: boolean }) => boolean) => list.filter(([, s]) => f(s)).length;
  return concat(
    u8(count((s) => s.signer)),
    u8(count((s) => s.signer && !s.writable)),
    u8(count((s) => !s.signer && !s.writable)),
    compact(list.length),
    ...list.map(([a]) => addressBytes(a)),
    addressBytes(blockhash),
    compact(instructions.length),
    ...instructions.flatMap((ix) => [
      u8(index.get(ix.program)!),
      compact(ix.accounts.length),
      Uint8Array.from(ix.accounts, (a) => index.get(a.address)!),
      compact(ix.data.length),
      ix.data,
    ]),
  );
}

/**
 * The newer kind of message, which may take accounts from public tables to stay small. Only the burn uses it, because a swap
 * can touch more accounts than fit otherwise. `tables` holds the addresses of every table in their order.
 */
export function buildMessageV0(payer: string, instructions: Instruction[], blockhash: string, tables: Record<string, string[]>): Uint8Array {
  const seen = new Map<string, { signer: boolean; writable: boolean; program: boolean }>([[payer, { signer: true, writable: true, program: false }]]);
  const see = (address: string, signer: boolean, writable: boolean, program: boolean) => {
    const s = seen.get(address) ?? { signer: false, writable: false, program: false };
    seen.set(address, { signer: s.signer || signer, writable: s.writable || writable, program: s.program || program });
  };
  for (const ix of instructions) {
    see(ix.program, false, false, true);
    for (const a of ix.accounts) see(a.address, a.signer === true, a.writable === true, false);
  }
  const used = Object.entries(tables).map(([table, list]) => ({ table, list, writable: [] as string[], readonly: [] as string[] }));
  const fixed: string[] = [];
  for (const [address, s] of seen) {
    const t = s.signer || s.program ? undefined : used.find((u) => u.list.slice(0, 256).includes(address));
    if (!t) fixed.push(address);
    else (s.writable ? t.writable : t.readonly).push(address);
  }
  const rank = (a: string) => { const s = seen.get(a)!; return (s.signer ? 0 : 2) + (s.writable ? 0 : 1); };
  fixed.sort((a, b) => (a === payer ? -1 : b === payer ? 1 : rank(a) - rank(b)));
  const real = used.filter((u) => u.writable.length + u.readonly.length > 0);
  const order = [...fixed, ...real.flatMap((u) => u.writable), ...real.flatMap((u) => u.readonly)];
  if (order.length > 256) throw new Error('Too many accounts for one transaction.');
  const index = new Map(order.map((a, i) => [a, i]));
  const count = (f: (s: { signer: boolean; writable: boolean }) => boolean) => fixed.filter((a) => f(seen.get(a)!)).length;
  return concat(
    u8(128), u8(count((s) => s.signer)), u8(count((s) => s.signer && !s.writable)), u8(count((s) => !s.signer && !s.writable)),
    compact(fixed.length), ...fixed.map(addressBytes), addressBytes(blockhash), compact(instructions.length),
    ...instructions.flatMap((ix) => [u8(index.get(ix.program)!), compact(ix.accounts.length), Uint8Array.from(ix.accounts, (a) => index.get(a.address)!), compact(ix.data.length), ix.data]),
    compact(real.length),
    ...real.flatMap((u) => [addressBytes(u.table), compact(u.writable.length), Uint8Array.from(u.writable, (a) => u.list.indexOf(a)), compact(u.readonly.length), Uint8Array.from(u.readonly, (a) => u.list.indexOf(a))]),
  );
}

export interface ReadMessage {
  signers: string[];
  blockhash: string;
  instructions: Instruction[];
}

/** Reads a legacy message back into instructions. Refuses everything it does not fully understand. */
export function readMessage(m: Uint8Array): ReadMessage {
  const [signed, readSigned, readOnly] = [m[0]!, m[1]!, m[2]!];
  if (m[0] === undefined || m[0] & 128) throw new Error('This transaction cannot be read.');
  let at = 3;
  let n: number;
  [n, at] = readCompact(m, at);
  const key = () => {
    const b = m.subarray(at, at + 32);
    if (b.length !== 32) throw new Error('This transaction cannot be read.');
    at += 32;
    return toBase58(b);
  };
  const keys = Array.from({ length: n }, key);
  const blockhash = key();
  const ref = (i: number): AccountRef => {
    const address = keys[i];
    if (address === undefined) throw new Error('This transaction cannot be read.');
    return { address, signer: i < signed, writable: i < signed ? i < signed - readSigned : i < keys.length - readOnly };
  };
  [n, at] = readCompact(m, at);
  const instructions: Instruction[] = [];
  for (let k = 0; k < n; k++) {
    const program = ref(m[at++]!).address;
    let len: number;
    [len, at] = readCompact(m, at);
    const accounts = [...m.subarray(at, at + len)].map(ref);
    at += len;
    [len, at] = readCompact(m, at);
    if (at + len > m.length) throw new Error('This transaction cannot be read.');
    instructions.push({ program, accounts, data: m.slice(at, at + len) });
    at += len;
  }
  if (at !== m.length || keys.length < signed) throw new Error('This transaction cannot be read.');
  return { signers: keys.slice(0, signed), blockhash, instructions };
}

export interface ReadTransaction {
  signatures: Uint8Array[];
  message: Uint8Array;
}
export function readTransaction(tx: Uint8Array): ReadTransaction {
  let [n, at] = readCompact(tx, 0);
  if (n > 16) throw new Error('This transaction cannot be read.');
  const signatures: Uint8Array[] = [];
  while (n-- > 0) {
    signatures.push(tx.slice(at, at + 64));
    at += 64;
  }
  return { signatures, message: tx.slice(at) };
}
export const writeTransaction = (signatures: Uint8Array[], message: Uint8Array): Uint8Array =>
  concat(compact(signatures.length), ...signatures, message);

/** A transaction with empty places for signatures, ready to hand to a wallet. */
export const unsigned = (message: Uint8Array): Uint8Array =>
  writeTransaction(Array.from({ length: message[message[0]! & 128 ? 1 : 0]! }, () => new Uint8Array(64)), message);

/** Who has to sign a message, old or new kind. */
export function signersOf(m: Uint8Array): string[] {
  if (!(m[0]! & 128)) return readMessage(m).signers;
  const [n, at] = readCompact(m, 4);
  if (m[0] !== 128 || m[1]! > n) throw new Error('This transaction cannot be read.');
  return Array.from({ length: m[1]! }, (_, i) => toBase58(m.subarray(at + i * 32, at + i * 32 + 32)));
}

/** Adds signatures. Places of other signers stay as they are. */
export async function signTransaction(tx: Uint8Array, signers: Signer[]): Promise<Uint8Array> {
  const { signatures, message } = readTransaction(tx);
  const names = signersOf(message);
  for (const s of signers) {
    const i = names.indexOf(s.address);
    if (i < 0) throw new Error('This wallet is not asked to sign here.');
    signatures[i] = await s.sign(message);
  }
  return writeTransaction(signatures, message);
}

export const verifySignature = (address: string, message: Uint8Array, signature: Uint8Array): boolean => {
  try {
    return signature.length === 64 && ed25519.verify(signature, message, addressBytes(address), { zip215: false });
  } catch {
    return false;
  }
};

/** A signer from the 64 bytes that Solana tools write to a file, or from a 32 byte seed. */
export function signerFromSecret(secret: Uint8Array): Signer {
  if (secret.length !== 64 && secret.length !== 32) throw new Error('A wallet file has 64 numbers.');
  const seed = secret.slice(0, 32);
  const address = toBase58(ed25519.getPublicKey(seed));
  if (secret.length === 64 && toBase58(secret.slice(32)) !== address) throw new Error('This wallet file is damaged.');
  return { address, sign: (message) => ed25519.sign(message, seed) };
}

const MARK = text('ProgramDerivedAddress');
function onCurve(b: Uint8Array): boolean {
  try {
    ed25519.Point.fromBytes(b);
    return true;
  } catch {
    return false;
  }
}
/** The address a program owns for these seeds. */
export function derive(program: string, ...seeds: Uint8Array[]): string {
  const p = addressBytes(program);
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(concat(...seeds, u8(bump), p, MARK));
    if (!onCurve(h)) return toBase58(h);
  }
  throw new Error('No address for these seeds.');
}

export const SYSTEM = '11111111111111111111111111111111';
export const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const ASSOCIATED = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const COMPUTE = 'ComputeBudget111111111111111111111111111111';
export const LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111';
export const INSTRUCTIONS = 'Sysvar1nstructions1111111111111111111111111';

/** The usual token account of a wallet. */
export const tokenAddress = (wallet: string, mint: string, tokenProgram = TOKEN): string =>
  derive(ASSOCIATED, addressBytes(wallet), addressBytes(tokenProgram), addressBytes(mint));

/** Makes that token account if it is not there yet. */
export const makeTokenAccount = (payer: string, wallet: string, mint: string, tokenProgram = TOKEN): Instruction => ({
  program: ASSOCIATED,
  accounts: [
    { address: payer, signer: true, writable: true },
    { address: tokenAddress(wallet, mint, tokenProgram), writable: true },
    { address: wallet },
    { address: mint },
    { address: SYSTEM },
    { address: tokenProgram },
  ],
  data: u8(1),
});

/** Takes an approval on a token account back, like every wallet app does it. */
export const revoke = (owner: string, account: string, tokenProgram = TOKEN): Instruction => ({
  program: tokenProgram, accounts: [{ address: account, writable: true }, { address: owner, signer: true }], data: u8(5),
});

/** Sets the compute limit and what is paid on top so the network takes the transaction soon. */
export const computeBudget = (units: number, microLamports: bigint): Instruction[] => [
  { program: COMPUTE, accounts: [], data: concat(u8(2), u32(units)) },
  { program: COMPUTE, accounts: [], data: concat(u8(3), u64(microLamports)) },
];

export { fromBase58, sha256, toBase58 };
