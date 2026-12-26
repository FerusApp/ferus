'use client';
/**
 * The wallet. Ferus talks to any Solana wallet that speaks the common standard, Phantom among them, and never sees a secret.
 * Before anything is signed the browser reads the transaction itself and refuses what it did not ask for.
 */
import {
  ChainError, FerusProgram, REFUSALS, Rpc, fromBase64, onlyOurs, signerFromSecret, signTransaction, toBase64, type Instruction, type Signer,
} from 'ferus-sdk/chain';
import { info, post, setSession } from './api.ts';

export interface Pocket {
  name: string;
  icon: string | null;
  address: string;
  practice: boolean;
  signMessage: (bytes: Uint8Array) => Promise<Uint8Array>;
  signTransaction: (tx: Uint8Array) => Promise<Uint8Array>;
  cut?: () => Promise<void>;
}

// ---- Wallets that announce themselves to the page

interface StandardAccount { address: string; features: readonly string[] }
interface StandardWallet {
  name: string; icon: string; chains: readonly string[]; accounts: readonly StandardAccount[];
  features: Record<string, any>;
}
const WALLETS: StandardWallet[] = [];
let listening = false;
function listen(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  const add = (w: StandardWallet) => { if (w?.name && !WALLETS.some((x) => x.name === w.name)) WALLETS.push(w); };
  window.addEventListener('wallet-standard:register-wallet', (e: Event) => { (e as CustomEvent<(api: { register: (w: StandardWallet) => void }) => void>).detail({ register: add }); });
  window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: { register: add } }));
}
const usable = (w: StandardWallet) => w.chains.some((c) => c.startsWith('solana:')) && w.features['standard:connect'] && w.features['solana:signMessage'] && (w.features['solana:signTransaction'] || w.features['solana:signAndSendTransaction']);
export function wallets(): { name: string; icon: string }[] {
  listen();
  return WALLETS.filter(usable).map((w) => ({ name: w.name, icon: w.icon }));
}
/** A phone that has no wallet in the page gets the address of Phantom, which opens this page inside it. */
export const onPhone = (): boolean =>
  typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches && /iphone|ipod|android.*mobile|ipad|android/i.test(navigator.userAgent);
export const phoneLink = (): string => `https://phantom.app/ul/browse/${encodeURIComponent(location.href)}?ref=${encodeURIComponent(location.origin)}`;

async function pocketOf(w: StandardWallet): Promise<Pocket> {
  const got = (await w.features['standard:connect'].connect()) as { accounts: readonly StandardAccount[] };
  const account = (got?.accounts ?? w.accounts)[0];
  if (!account) throw new Error('This wallet has no account for Solana.');
  const chain = (w.chains.find((c) => c.startsWith('solana:')) ?? 'solana:mainnet') as string;
  return {
    name: w.name, icon: w.icon, address: account.address, practice: false,
    signMessage: async (bytes) => ((await w.features['solana:signMessage'].signMessage({ account, message: bytes })) as { signature: Uint8Array }[])[0]!.signature,
    signTransaction: async (tx) => {
      if (w.features['solana:signTransaction']) return ((await w.features['solana:signTransaction'].signTransaction({ account, transaction: tx, chain })) as { signedTransaction: Uint8Array }[])[0]!.signedTransaction;
      throw new Error('This wallet only sends by itself and shows no transaction first. Please use Phantom or another wallet that signs.');
    },
    cut: async () => { await w.features['standard:disconnect']?.disconnect?.(); },
  };
}

// ---- The practice wallet, only on a machine that runs Ferus locally

const PRACTICE = 'ferus-practice-wallet';
const DROP = 'http://127.0.0.1:8920';
function practiceSigner(): Signer {
  let secret = localStorage.getItem(PRACTICE);
  if (!secret) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    secret = toBase64(bytes);
    localStorage.setItem(PRACTICE, secret);
  }
  return signerFromSecret(fromBase64(secret));
}
export async function practice(): Promise<Pocket> {
  const s = practiceSigner();
  await fetch(`${DROP}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet: s.address }) }).catch(() => null);
  return { name: 'Practice wallet', icon: null, address: s.address, practice: true, signMessage: (b) => Promise.resolve(s.sign(b)), signTransaction: (tx) => signTransaction(tx, [s]) };
}
export const moreUsdc = (address: string): Promise<unknown> =>
  fetch(DROP, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet: address, more: true }) });

/** Connects: a named wallet, the only one there, or the practice wallet on this machine. */
export async function connect(name?: string): Promise<Pocket> {
  listen();
  if (name === 'Practice wallet') return practice();
  const list = WALLETS.filter(usable);
  const w = name ? list.find((x) => x.name === name) : list[0];
  if (!w) throw new Error('No wallet answered. Install Phantom, or open this page inside its browser.');
  return pocketOf(w);
}

/** Signs a short sentence, so the server knows the wallet without ever touching the money. */
export async function signIn(p: Pocket): Promise<string> {
  const ask = await post<{ id: string; text: string }>('/api/signin/ask', { wallet: p.address });
  const signature = await p.signMessage(new TextEncoder().encode(ask.text));
  const { session } = await post<{ session: string }>('/api/signin', { id: ask.id, signature: toBase64(signature) });
  setSession(session);
  return session;
}

// ---- Transactions

export const node = (): Rpc => new Rpc('/api/rpc');
export async function program(): Promise<FerusProgram> {
  const i = await info();
  return new FerusProgram(i.program, i.usdc);
}
/**
 * What was asked for, so the browser can compare before the wallet signs. Every instruction has to be one of `kinds`, and the
 * numbers it starts with have to be the ones in `says`: the most it may cost, the runs, the time.
 */
export interface Want { kinds: number[]; says?: Record<number, (bigint | null)[]>; about?: string }
const KIND = { open: 10, renew: 13, limit: 14, end: 15, job: 30, payJob: 33, plan: 36, endPlan: 38, prize: 40, payPrize: 43, cover: 45 };
export const WANT = {
  first: { kinds: [KIND.open] } as Want,
  limit: (limit: bigint): Want => ({ kinds: [KIND.open, KIND.limit], says: { [KIND.limit]: [limit] } }),
  renew: { kinds: [KIND.renew] } as Want,
  end: { kinds: [KIND.endPlan, KIND.end] } as Want,
  job: (most: bigint): Want => ({ kinds: [KIND.job], says: { [KIND.job]: [most] } }),
  payJob: (job: string): Want => ({ kinds: [KIND.payJob], about: job }),
  plan: (most: bigint, runs: number): Want => ({ kinds: [KIND.plan], says: { [KIND.plan]: [most, BigInt(runs)] } }),
  endPlan: (plan: string): Want => ({ kinds: [KIND.endPlan], about: plan }),
  prize: (prize: bigint): Want => ({ kinds: [KIND.prize], says: { [KIND.prize]: [prize] } }),
  payPrize: (bounty: string): Want => ({ kinds: [KIND.payPrize], about: bounty }),
  cover: (bounty: string): Want => ({ kinds: [KIND.renew, KIND.cover], about: bounty }),
  publish: { kinds: [20, 21, 23] } as Want,
  unlock: { kinds: [24, 25] } as Want,
  answer: { kinds: [27] } as Want,
};
function same(ix: Instruction[], want: Want): boolean {
  // Only the USDC account of this wallet is made, nothing of ours is in it.
  if (!ix.length) return want === WANT.first;
  for (const i of ix) {
    const kind = i.data[0]!;
    if (!want.kinds.includes(kind)) return false;
    const read = new DataView(i.data.buffer, i.data.byteOffset);
    for (const [n, v] of (want.says?.[kind] ?? []).entries()) if (v !== null && read.getBigUint64(1 + n * 8, true) !== v) return false;
  }
  // Every number that was asked for has to be there once, and the thing it is about has to be named.
  for (const kind of Object.keys(want.says ?? {})) if (ix.filter((i) => i.data[0] === Number(kind)).length !== 1) return false;
  return !want.about || ix.some((i) => i.accounts.some((a) => a.address === want.about));
}
/** Sends a transaction the server built. When it holds anything else than what was asked for, nothing is signed. */
export async function sendTheirs(p: Pocket, base64: string, want: Want): Promise<string> {
  const tx = fromBase64(base64);
  if (!same(onlyOurs(tx, p.address, await program()), want)) throw new Error('This transaction is not the one that was asked for. It was not signed.');
  const rpc = node();
  const { lastValidBlockHeight } = await rpc.latestBlockhash();
  return landed(rpc, await p.signTransaction(tx), lastValidBlockHeight);
}
/** Sends what was signed and waits for it. What a node says about a refusal is for programmers, so it is put in words. */
export async function landed(rpc: Rpc, signed: Uint8Array, lastValidBlockHeight: number): Promise<string> {
  try {
    const signature = await rpc.send(signed);
    await rpc.confirm(signature, lastValidBlockHeight);
    return signature;
  } catch (e) {
    if (!(e instanceof ChainError)) throw e;
    if (e.refusal !== null && REFUSALS[e.refusal]) throw new Error(REFUSALS[e.refusal]);
    if (/lamports|prior credit|insufficient funds for (fee|rent)/i.test(`${e.message} ${JSON.stringify(e.detail ?? '')}`)) throw new Error('There is not enough SOL in this wallet for the fee of Solana.');
    throw new Error(e.said ? 'Solana refused this transaction. Nothing has changed.' : /in time/.test(e.message) ? 'Solana did not take this in time. Nothing has changed, please try again.' : 'Solana does not answer right now. Please try again in a moment.');
  }
}
