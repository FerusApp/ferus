/** The whole engine with its HTTP server, on the program in memory and the stand-in hosts. */
import { signTransaction, type Signer } from 'ferus-sdk/chain';
import { USDC, World } from '../../program/tests/world.ts';
import { SvmRpc } from '../dev/svm-rpc.ts';
import { nowSec, openDb } from '../src/db.ts';
import { Engine } from '../src/engine.ts';
import type { Swapper } from '../src/keeper.ts';
import type { Settings } from '../src/settings.ts';
import { IDS, stand, url } from './stand.ts';

export const SITE = 'http://localhost:3400';
export async function engine(over: Partial<Settings> = {}, swap?: Swapper) {
  for (const id of IDS) { stand[id].trouble = { kind: 'none', times: 0 }; stand[id].calls = []; }
  const w = new World();
  w.setTime(BigInt(nowSec()));
  await w.start({ burnPart: 1500n });
  const rpc = new SvmRpc(w);
  const settings: Settings = {
    port: 0, data: '', site: SITE, rpc: '', publicRpc: '', program: w.id, usdc: w.usdc, settlerSecret: new Uint8Array(32), margin: 2000n, perUse: 1500n, reserve: 500n, mostOpen: 100_000_000n, firstOpen: 100_000_000n,
    hosts: Object.fromEntries(IDS.map((id) => [id, { token: 'stand-in', url: url[id] }])), local: false, localServices: [], settleEvery: 600, examModels: false, keeper: null, perks: null, atOnce: 50, jobsAtOnce: 2, proxies: 0, priority: 0n, off: [], ...over,
  };
  const e = new Engine(settings, { rpc, db: openDb(':memory:'), ...(swap ? { swap } : {}) });
  // The settle account of the world in memory.
  Object.defineProperty(e.till, 'settler', { value: w.settler });
  const base = `http://127.0.0.1:${await e.listen(0)}`;
  const call = async (method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) => {
    const raw = body instanceof Uint8Array;
    const r = await fetch(base + path, { method, headers: { ...(body !== undefined && !raw ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, ...(body !== undefined ? { body: raw ? (body as BodyInit) : JSON.stringify(body) } : {}) });
    const text = await r.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* a stream */ }
    return { status: r.status, text, json, headers: r.headers, news: text.split('\n\n').filter((x) => x.startsWith('data: {')).map((x) => JSON.parse(x.slice(6))) };
  };
  const signIn = async (s: Signer) => {
    const a = (await call('POST', '/api/signin/ask', { wallet: s.address })).json;
    const r = await call('POST', '/api/signin', { id: a.id, signature: Buffer.from(await s.sign(new TextEncoder().encode(a.text))).toString('base64') });
    return r.json.session as string;
  };
  const person = async (n = 50n) => { const s = await w.person(n * USDC); if (n) await w.allow(s, n * USDC); const t = await signIn(s); await call('POST', '/api/agree', {}, t); return { s, t }; };
  const land = async (p: { s: Signer; t: string }, tx: string) => { const signature = await rpc.send(await signTransaction(new Uint8Array(Buffer.from(tx, 'base64')), [p.s])); await call('POST', '/api/landed', {}, p.t); return signature; };
  return { w, rpc, e, base, call, signIn, person, land, end: () => e.stop(false) };
}
