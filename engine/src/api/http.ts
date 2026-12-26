/** A small web server: routes, limits, streams and errors in one shape. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { ChainError } from 'ferus-sdk/chain';
import { NoAccess } from '../access.ts';
import { PriceChanged, BadQuestion, Fishing } from '../ask.ts';
import { BoxClosed } from '../boxes.ts';
import { BadConfig } from '../ais/shape.ts';
import { NeedMoney } from '../chain/till.ts';
import { HostError } from '../hosts/types.ts';
import { NoHost } from '../hosts/router.ts';
import { NotTested } from '../exam/exam.ts';
import { TooMuch } from '../pricing.ts';
import { Stopped } from '../safety.ts';
import { BadSpec } from '../jobs/checks.ts';

export interface Call {
  q: IncomingMessage; s: ServerResponse; url: URL; args: Record<string, string>; ip: string; origin: string | undefined; bearer: string | null;
  /** Ends when the person leaves. */
  gone: AbortSignal;
  json: <T = any>() => Promise<T>;
  raw: (most: number) => Promise<Uint8Array>;
}
export type Reply = unknown | { bytes: Uint8Array; type: string; name?: string; age?: number };
export interface Route { method: string; path: string; go: (c: Call) => Promise<Reply> | Reply; /** Calls per minute for one address. */ room?: number; cors?: 'site' | 'all' }
export const DONE = Symbol('answered');

export function problem(e: unknown): { status: number; code: string; message: string; more?: Record<string, unknown> } {
  if (e instanceof NoAccess) return { status: 401, code: 'access', message: e.message };
  if (e instanceof NeedMoney) return { status: 402, code: 'money', message: e.message, more: { why: e.why, short: String(e.short) } };
  if (e instanceof PriceChanged) return { status: 409, code: 'price', message: e.message, more: { shown: String(e.shown) } };
  if (e instanceof Stopped) return { status: 422, code: 'stopped', message: e.message, more: { stop: e.stop } };
  if (e instanceof Fishing) return { status: 422, code: 'stopped', message: e.message };
  if (e instanceof BadConfig) return { status: 400, code: 'field', message: e.message, more: { field: e.field } };
  if (e instanceof BoxClosed) return { status: 403, code: 'box', message: e.message };
  if (e instanceof NoHost) return { status: 503, code: 'hosts', message: e.message };
  if (e instanceof HostError || e instanceof NotTested) return { status: 503, code: 'hosts', message: e instanceof NotTested ? `${e.message} Nothing was charged. Please try again.` : 'The host did not understand this. Please try it another way.' };
  if (e instanceof ChainError) return { status: 503, code: 'solana', message: 'Solana did not take this right now. Please try again in a moment.' };
  if (e instanceof Refused) return { status: e.status, code: e.code, message: e.message };
  if (e instanceof BadQuestion || e instanceof BadSpec || e instanceof TooMuch || (e as Error)?.constructor === Error) return { status: 400, code: 'request', message: (e as Error).message };
  return { status: 500, code: 'fault', message: 'Something went wrong on our side. Nothing was charged.' };
}
export class Refused extends Error { readonly status: number; readonly code: string; constructor(status: number, code: string, m: string) { super(m); this.status = status; this.code = code; } }

/** Tokens in a bucket, one bucket for each address and route group. */
export class Rooms {
  readonly #b = new Map<string, { left: number; at: number }>();
  take(who: string, perMinute: number): void {
    const now = Date.now();
    if (this.#b.size > 50_000) for (const [k, v] of this.#b) if (now - v.at > 120_000) this.#b.delete(k);
    const b = this.#b.get(who) ?? { left: perMinute, at: now };
    b.left = Math.min(perMinute, b.left + ((now - b.at) / 60_000) * perMinute);
    b.at = now;
    this.#b.set(who, b);
    if (b.left < 1) throw new Refused(429, 'busy', 'That was a lot at once. Please wait a few seconds.');
    b.left--;
  }
}

/** Writes news one after the other as they happen. */
export function stream(c: Call, headers: Record<string, string> = {}): { send: (x: unknown) => void; raw: (x: string) => void; end: () => void } {
  c.s.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no', ...headers });
  c.s.flushHeaders();
  const beat = setInterval(() => c.s.write(': \n\n'), 15_000);
  c.s.on('close', () => clearInterval(beat));
  const raw = (x: string) => { if (!c.s.writableEnded && !c.s.destroyed) c.s.write(`data: ${x}\n\n`); };
  return { raw, send: (x) => raw(JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? String(v) : v))), end: () => { clearInterval(beat); c.s.end(); } };
}

export function serve(routes: Route[], o: { site: string; proxies: number; onFault: (path: string, e: unknown) => void }): Server {
  const table = routes.map((r) => ({ ...r, parts: r.path.split('/').filter(Boolean) }));
  const rooms = new Rooms();
  const find = (method: string, path: string) => {
    let parts: string[];
    try { parts = path.split('/').filter(Boolean).map(decodeURIComponent); } catch { return null; }
    let other = false;
    for (const r of table) {
      if (r.parts.length !== parts.length) continue;
      const args: Record<string, string> = {};
      if (!r.parts.every((p, i) => (p.startsWith(':') ? ((args[p.slice(1)] = parts[i]!), true) : p === parts[i]))) continue;
      if (r.method === method) return { r, args };
      other = true;
    }
    return other ? 'method' : null;
  };
  // The website in front keeps its connections and uses them again. If this side hung up after the usual five seconds, a call
  // could meet the closing line and be lost, so it waits longer than anything in front of it.
  return createServer({ keepAliveTimeout: 75_000, requestTimeout: 120_000, headersTimeout: 20_000, maxHeaderSize: 16_384 }, (q, s) => void (async () => {
    const url = new URL(q.url ?? '/', 'http://x');
    const origin = q.headers.origin;
    s.setHeader('x-content-type-options', 'nosniff');
    s.setHeader('referrer-policy', 'no-referrer');
    const open = /^\/(v1|box)\//.test(url.pathname);
    if (open) s.setHeader('access-control-allow-origin', '*');
    else if (origin === o.site) { s.setHeader('access-control-allow-origin', o.site); s.setHeader('vary', 'origin'); }
    s.setHeader('access-control-expose-headers', 'x-ferus-receipt, x-ferus-price, x-ferus-paid');
    if (q.method === 'OPTIONS') {
      s.setHeader('access-control-allow-methods', 'GET, POST, PUT, DELETE');
      s.setHeader('access-control-allow-headers', 'authorization, content-type, x-name, x-max-price');
      s.setHeader('access-control-max-age', '86400');
      return s.writeHead(204).end();
    }
    const chain = String(q.headers['x-forwarded-for'] ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const ip = (o.proxies > 0 ? chain[chain.length - o.proxies] : undefined) ?? q.socket.remoteAddress ?? '';
    try {
      const hit = find(q.method ?? 'GET', url.pathname);
      if (hit === 'method') throw new Refused(405, 'request', 'This address does not take that kind of call.');
      if (!hit) throw new Refused(404, 'missing', 'There is nothing at this address.');
      rooms.take(`${ip} ${hit.r.room ? hit.r.path : ''}`, hit.r.room ?? 600);
      const leave = new AbortController();
      s.on('close', () => { if (!s.writableFinished) leave.abort(); });
      const raw = async (most: number): Promise<Uint8Array> => {
        const parts: Buffer[] = [];
        let n = 0;
        if (Number(q.headers['content-length'] ?? 0) > most) throw new Refused(413, 'request', `This is too large. ${most >= 1e6 ? `${Math.round(most / 1e6)} MB` : `${Math.round(most / 1e3)} KB`} is the most.`);
        for await (const c of q) { n += (c as Buffer).length; if (n > most) throw new Refused(413, 'request', 'This is too large.'); parts.push(c as Buffer); }
        return new Uint8Array(Buffer.concat(parts));
      };
      const c: Call = {
        q, s, url, args: hit.args, ip, origin, bearer: /^Bearer\s+(\S{10,200})$/i.exec(q.headers.authorization ?? '')?.[1] ?? null, gone: leave.signal, raw,
        json: async () => { const t = Buffer.from(await raw(2_500_000)).toString('utf8'); try { const v = JSON.parse(t || '{}'); if (v && typeof v === 'object') return v; } catch { /* below */ } throw new Refused(400, 'request', 'This is not readable. Send JSON.'); },
      };
      const r = await hit.r.go(c);
      if (r === DONE || s.headersSent) return;
      if (r && typeof r === 'object' && 'bytes' in r) {
        const f = r as { bytes: Uint8Array; type: string; name?: string; age?: number };
        // Files that workers or people made are never opened as a page of this address.
        s.writeHead(200, { 'content-type': f.type, 'content-length': f.bytes.length, 'content-security-policy': "default-src 'none'; sandbox", 'cache-control': f.age ? `public, max-age=${f.age}` : 'no-store', ...(f.name ? { 'content-disposition': `attachment; filename="${f.name.replace(/[^\w.-]/g, '_')}"` } : {}) });
        return s.end(f.bytes);
      }
      s.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      s.end(JSON.stringify(r ?? { ok: true }, (_k, v) => (typeof v === 'bigint' ? String(v) : v)));
    } catch (e) {
      const p = problem(e);
      if (p.status === 500 || p.code === 'solana') o.onFault(url.pathname, e);
      if (s.headersSent) { if (!s.writableEnded) { s.write(`data: ${JSON.stringify({ type: 'problem', ...p, ...p.more })}\n\n`); s.end(); } return; }
      s.writeHead(p.status, { 'content-type': 'application/json; charset=utf-8', ...(p.status === 429 ? { 'retry-after': '5' } : {}) });
      s.end(JSON.stringify({ error: { message: p.message, type: p.code, code: p.code, ...p.more } }));
    }
  })().catch(() => s.destroy()));
}
