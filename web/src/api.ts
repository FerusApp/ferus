'use client';
/** Everything the app asks the server, and the one place where the session lives. */

/** What a receipt is for, in words. */
export const FOR: Record<string, string> = { chat: 'Chat', picture: 'A picture', voice: 'Voice', build: 'Written by a model', test: 'The four tests', try: 'A trial run', entry: 'A try at a bounty', job: 'A job', check: 'A look at a picture' };
export class Trouble extends Error {
  readonly code: string;
  readonly status: number;
  readonly why: string | undefined;
  readonly shown: string | undefined;
  constructor(message: string, code: string, status: number, why?: string, shown?: string) {
    super(message);
    this.name = 'Trouble';
    this.code = code;
    this.status = status;
    this.why = why;
    this.shown = shown;
  }
}

const KEY = 'ferus-session';
let session: string | null = null;
const watchers = new Set<(s: string | null) => void>();
export const getSession = (): string | null => (session ??= typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY));
export function setSession(s: string | null): void {
  session = s;
  try { if (s) localStorage.setItem(KEY, s); else localStorage.removeItem(KEY); } catch { /* a browser that keeps nothing */ }
  for (const w of watchers) w(s);
}
export const onSession = (w: (s: string | null) => void): (() => void) => { watchers.add(w); return () => watchers.delete(w); };

const head = (body?: unknown): HeadersInit => ({
  ...(getSession() ? { authorization: `Bearer ${getSession()}` } : {}),
  ...(body === undefined || body instanceof Uint8Array ? {} : { 'content-type': 'application/json' }),
});
async function mine(r: Response): Promise<never> {
  const e = ((await r.json().catch(() => null)) as { error?: { message?: string; code?: string; why?: string; shown?: string } } | null)?.error;
  if (e?.code === 'access' && getSession()) setSession(null);
  throw new Trouble(e?.message ?? `The server answered ${r.status}.`, e?.code ?? 'unknown', r.status, e?.why, e?.shown);
}
export async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const go = () => fetch(path, { method, headers: head(body), ...(body === undefined ? {} : { body: body instanceof Uint8Array ? (body as BodyInit) : JSON.stringify(body) }), ...(signal ? { signal } : {}) });
  let r = await go();
  // An answer in plain text with 500 comes from the way in between, not from Ferus. Reading again is harmless, sending is not.
  if (method === 'GET' && r.status >= 500 && !r.headers.get('content-type')?.includes('json')) { await new Promise((ok) => setTimeout(ok, 400)); r = await go(); }
  if (!r.ok) await mine(r);
  return (r.headers.get('content-type')?.includes('json') ? r.json() : r.text()) as Promise<T>;
}
export const get = <T,>(path: string, signal?: AbortSignal): Promise<T> => call<T>('GET', path, undefined, signal);
export const post = <T,>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> => call<T>('POST', path, body, signal);
export const put = <T,>(path: string, body?: unknown): Promise<T> => call<T>('PUT', path, body);
export const del = <T,>(path: string): Promise<T> => call<T>('DELETE', path);
export async function raw(path: string, bytes: Uint8Array, headers: Record<string, string> = {}): Promise<Response> {
  const r = await fetch(path, { method: 'POST', headers: { ...head(bytes), ...headers }, body: bytes as BodyInit });
  if (!r.ok) await mine(r);
  return r;
}

/** Fetches a file that only this session may read and hands it to the browser. */
export async function saveFile(path: string, name: string): Promise<void> {
  const r = await fetch(path, { headers: head() });
  if (!r.ok) await mine(r);
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 20_000);
}

/** Reads a stream of news. Gives back a function that stops it. */
export async function news<T>(path: string, body: unknown, onNews: (n: T) => void, signal?: AbortSignal): Promise<void> {
  const r = await fetch(path, { method: 'POST', headers: head(body), body: JSON.stringify(body), ...(signal ? { signal } : {}) });
  if (!r.ok) await mine(r);
  if (!r.body) throw new Trouble('The answer did not start.', 'hosts', 503);
  const reader = r.body.getReader();
  const read = new TextDecoder();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    rest += read.decode(value, { stream: true });
    const parts = rest.split('\n\n');
    rest = parts.pop()!;
    for (const p of parts) {
      if (!p.startsWith('data: ')) continue;
      const n = JSON.parse(p.slice(6)) as T & { type: string; message?: string; code?: string; status?: number; why?: string; shown?: string };
      if (n.type === 'problem') throw new Trouble(n.message ?? 'The answer broke off.', n.code ?? 'unknown', n.status ?? 500, n.why, n.shown);
      onNews(n);
    }
  }
}

// ---- What the pages work with

export interface Info {
  site: string; program: string; usdc: string; paused: boolean; local: boolean; model: string; settler: string;
  models: { id: string; name: string; from: string; about: string; weights: string; sees: boolean; hosts: number; up: boolean; api: boolean; price: string | null }[];
  pictures: { id: string; name: string; from: string; about: string }[];
  voices: { id: string; name: string }[];
  categories: Record<string, string>;
  tools: { id: string; says: string }[];
  starters: { id: string; kind: 'expert' | 'character'; title: string; about: string; category: string; instructions: string; questions: string[]; tools: string[] }[];
  waits: { bounty: number; case: number; unlock: number };
  token: null | { mint: string; program: string; lock: string; decimals: number; burned: string; cheatBurned: string; locked: string; perks: null | { front: string; side: string; room: string }; burns: { tx: string; tokens: number; at: number }[] };
}
/** One thing the approval of a wallet is for, besides uses. */
export interface Part { kind: 'job' | 'plan' | 'bounty'; address: string; title: string; amount: string; state: string; why: string | null; runs?: number; each?: string; next?: number }
export interface Me {
  wallet: string; agreed: boolean;
  /** The wallet has approved something here before. */
  record: boolean;
  usdc: { exists: boolean; sound: boolean; amount: string };
  limit: string; used: string; left: string; until: number; open: boolean;
  /** What the next use may cost without signing anything. */
  free: string; waiting: string;
  /** What the USDC account allows right now, and what all open parts together need. */
  approved: string; needed: string; jobs: string; plans: string; bounties: string; parts: Part[];
  owes: null | { why: string; says: string; amount: string };
  /** The approval in the wallet is lower than what is open here, for example after another app was approved. */
  gone: boolean;
  spentTotal: string; perks: { front: boolean; side: number; room: number };
}
export interface Use {
  id: string; kind: string; taken: string | null; ai: string | null; title: string | null; version: number | null; model: string; host: string; shown: string; paid: string; at: number; settled: boolean; batch: number | null;
}
export interface Card {
  name: string; title: string; about: string; category: string; maker: string; picture: boolean; model: string; tools: string[]; version: number; price: string; makers: string;
  uses: number; people: number; good: number; reviews: number; answers: number; straight: number; first: number; base: { name: string; title: string } | null; children: number; opened: number;
}

let infoAt = 0;
let infoOnce: Promise<Info> | null = null;
export function info(fresh = false): Promise<Info> {
  if (fresh || !infoOnce || Date.now() - infoAt > 120_000) { infoAt = Date.now(); infoOnce = get<Info>('/api/info'); }
  return infoOnce;
}
export const usdc = (micro: string | bigint | number, places = 2): string => {
  const n = BigInt(micro);
  const whole = n / 1_000_000n;
  const rest = (n % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  const dec = rest.slice(0, Math.max(places, rest.length <= 4 ? rest.length : 4)).padEnd(places, '0');
  return `${whole.toLocaleString('en-US')}${dec ? `.${dec}` : ''}`;
};
export const readUsdc = (s: string): bigint | null => {
  const m = /^\s*(\d{1,12})(?:[.,](\d{1,6}))?\s*$/.exec(s);
  return m ? BigInt(m[1]!) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0')) : null;
};
export const tokens = (amount: string | bigint, decimals: number): string => {
  const n = BigInt(amount);
  const d = BigInt(10) ** BigInt(decimals);
  const whole = n / d;
  return whole >= 1_000_000n ? `${(Number(whole) / 1e6).toFixed(2)} million` : whole.toLocaleString('en-US');
};
export const shortly = (address: string): string => `${address.slice(0, 4)}...${address.slice(-4)}`;
/** One of a thing or many: "1 use", "3 uses". */
export const some = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;
export const when = (seconds: number): string => new Date(seconds * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const day = (seconds: number): string => new Date(seconds * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
