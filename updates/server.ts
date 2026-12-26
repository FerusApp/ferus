/**
 * The updates page. Posts and their pictures live in one folder. A post is seen when its time has come, not before, and is
 * then sent to the channel once. New posts come in with the operator's token, without building the site again.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { channel, NotSent } from './channel.ts';
import { pages, smallOf, type Post } from './page.ts';

type Sent = { state: 'no' | 'waiting' | 'sending' | 'sent' | 'unclear' | 'failed'; tries: number; next?: number; id?: number; why?: string };
type Row = Post & { channel: Sent };
export interface Options { data: string; site: string; token: string; page: string; send?: ((p: Post, file: (name: string) => string) => Promise<number>) | null; now?: () => number }

const TYPES: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', mp4: 'video/mp4' };
const FILE = /^[a-z0-9][a-z0-9-]{0,80}\.(jpg|png|mp4)$/;
const SLUG = /^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$/;
const MOST_FILE = 49_000_000; // the channel takes 50 MB
const TRIES = 6;
class No extends Error { status: number; constructor(status: number, why: string) { super(why); this.status = status; } }

export function updates(o: Options): { server: Server; tick: () => Promise<void>; stop: () => void } {
  const now = o.now ?? Date.now, dir = join(o.data, 'media'), book = join(o.data, 'posts.json');
  mkdirSync(dir, { recursive: true });
  let rows: Row[] = existsSync(book) ? JSON.parse(readFileSync(book, 'utf8')) as Row[] : [];
  const save = (): void => { rows.sort((a, b) => b.at.localeCompare(a.at)); writeFileSync(`${book}.new`, JSON.stringify(rows, null, 1)); renameSync(`${book}.new`, book); };
  // It was stopped while a post was on its way. Nobody knows if it arrived.
  for (const r of rows) if (r.channel.state === 'sending') r.channel = { ...r.channel, state: 'unclear', why: 'Stopped while sending.' };
  save();
  const look = pages(o.page, o.site);
  const live = (): Row[] => rows.filter((r) => Date.parse(r.at) <= now());
  const path = (name: string): string => join(dir, name);
  const filesOf = (p: Post): string[] => [p.picture.file, smallOf(p.picture.file), ...(p.video ? [p.video] : [])];
  const digest = (s: string): Buffer => createHash('sha256').update(s).digest();
  const mine = (q: IncomingMessage): void => { const t = /^Bearer (.+)$/.exec(q.headers.authorization ?? '')?.[1] ?? ''; if (!o.token || !timingSafeEqual(digest(t), digest(o.token))) throw new No(404, 'Not found'); };
  const text = (x: unknown, most: number, what: string): string => { if (typeof x !== 'string' || !x.trim() || x.length > most) throw new No(400, `${what} is missing or too long.`); return x.trim(); };

  const read = (x: any): Row => {
    const slug = text(x?.slug, 80, 'The address');
    if (!SLUG.test(slug)) throw new No(400, 'The address has small letters, digits and dashes.');
    if (typeof x.at !== 'string' || Number.isNaN(Date.parse(x.at)) || !/Z$/.test(x.at)) throw new No(400, 'The time has to end in Z.');
    const list = Array.isArray(x.text) ? x.text.slice(0, 12).map((t: unknown) => text(t, 2000, 'A paragraph')) : [];
    const p = x.picture ?? {};
    if (!FILE.test(String(p.file)) || (x.video !== undefined && !/\.mp4$/.test(String(x.video)))) throw new No(400, 'The name of a file is not right.');
    if (!(p.w > 0 && p.h > 0)) throw new No(400, 'The picture needs its size.');
    if (x.link !== undefined && !/^(https:\/\/|\/(?!\/))/.test(String(x.link?.to))) throw new No(400, 'The link is not right.');
    const post: Post = { slug, at: new Date(x.at).toISOString(), title: text(x.title, 120, 'The title'), text: list, picture: { file: p.file, w: Math.round(p.w), h: Math.round(p.h), alt: text(p.alt, 400, 'What the picture shows') }, ...(x.link ? { link: { to: String(x.link.to), says: text(x.link.says, 60, 'The words of the link') } } : {}), ...(x.video ? { video: String(x.video) } : {}) };
    for (const f of filesOf(post)) if (!existsSync(path(f))) throw new No(400, `${f} is missing.`);
    // A post that is on its way or was sent is never sent again, also when its text is changed.
    const old = rows.find((r) => r.slug === slug)?.channel;
    const kept = old && ['sending', 'sent', 'unclear'].includes(old.state);
    return { ...post, channel: kept ? old : { state: x.channel === true ? 'waiting' : 'no', tries: 0 } };
  };

  const file = (q: IncomingMessage, s: ServerResponse, name: string): void => {
    const p = path(name), size = statSync(p).size, type = TYPES[name.split('.').pop()!]!;
    const head: Record<string, string | number> = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'public, max-age=3600' };
    const m = /^bytes=(\d*)-(\d*)$/.exec(q.headers.range ?? '');
    let from = 0, to = size - 1, status = 200;
    if (m && (m[1] || m[2])) {
      if (m[1]) { from = Number(m[1]); if (m[2]) to = Math.min(to, Number(m[2])); } else from = Math.max(0, size - Number(m[2]));
      if (from > to) { s.writeHead(416, { 'content-range': `bytes */${size}` }).end(); return; }
      status = 206; head['content-range'] = `bytes ${from}-${to}/${size}`;
    }
    s.writeHead(status, { ...head, 'content-length': to - from + 1 });
    if (q.method === 'HEAD') { s.end(); return; }
    pipeline(createReadStream(p, { start: from, end: to }), s).catch(() => s.destroy());
  };
  const send = (q: IncomingMessage, s: ServerResponse, status: number, type: string, body: string): void => { s.writeHead(status, { 'content-type': type, 'cache-control': 'no-cache', 'content-length': Buffer.byteLength(body) }); s.end(q.method === 'HEAD' ? undefined : body); };
  const json = (q: IncomingMessage, s: ServerResponse, x: unknown, status = 200): void => send(q, s, status, 'application/json; charset=utf-8', JSON.stringify(x));

  const admin = async (q: IncomingMessage, s: ServerResponse, what: string): Promise<void> => {
    mine(q);
    if (q.method === 'GET' && what === 'posts') return json(q, s, rows);
    if (q.method === 'POST' && what === 'posts') {
      let b = ''; for await (const c of q) { b += c; if (b.length > 100_000) throw new No(413, 'Too large.'); }
      let x: unknown; try { x = JSON.parse(b); } catch { throw new No(400, 'This is not JSON.'); }
      const r = read(x); rows = [...rows.filter((y) => y.slug !== r.slug), r]; save(); return json(q, s, r);
    }
    const name = /^files\/(.+)$/.exec(what)?.[1];
    if (q.method === 'PUT' && name) {
      if (!FILE.test(name)) throw new No(400, 'The name of the file is not right.');
      const half = `${path(name)}.half`; let n = 0;
      try { await pipeline(q, async function* (src) { for await (const c of src) { n += (c as Buffer).length; if (n > MOST_FILE) throw new No(413, 'Too large.'); yield c; } }, createWriteStream(half)); renameSync(half, path(name)); } catch (e) { rmSync(half, { force: true }); throw e; }
      return json(q, s, { file: name, bytes: n });
    }
    const slug = /^posts\/(.+)$/.exec(what)?.[1];
    if (q.method === 'DELETE' && slug) { const had = rows.length; rows = rows.filter((r) => r.slug !== slug); save(); return json(q, s, { gone: had - rows.length }); }
    throw new No(404, 'Not found');
  };

  const server = createServer((q, s) => { void (async () => {
    try {
      const p = decodeURIComponent((q.url ?? '/').split('?')[0]!).replace(/\/+$/, '') || '/';
      if (p === '/health') return json(q, s, { ok: true });
      if (p.startsWith('/updates/admin/')) return await admin(q, s, p.slice(15));
      if (q.method !== 'GET' && q.method !== 'HEAD') throw new No(405, 'Only reading.');
      const l = live();
      if (p === '/updates') return send(q, s, 200, 'text/html; charset=utf-8', look.all(l));
      if (p === '/updates/latest.json') { const x = l[0]; return json(q, s, x ? { slug: x.slug, title: x.title, at: x.at, picture: `/updates/${smallOf(x.picture.file)}` } : null); }
      const last = /^\/updates\/([^/]+)$/.exec(p)?.[1] ?? '';
      if (FILE.test(last) && l.some((r) => filesOf(r).includes(last)) && existsSync(path(last))) return file(q, s, last);
      const one = l.find((r) => r.slug === last);
      if (one) return send(q, s, 200, 'text/html; charset=utf-8', look.one(one));
      throw new No(404, 'Not found');
    } catch (e) {
      if (s.headersSent) return void s.destroy();
      if (e instanceof No) return e.status === 404 && !(q.url ?? '').includes('/admin/') ? send(q, s, 404, 'text/html; charset=utf-8', '<!doctype html><meta charset="utf-8"><title>Not found. Ferus</title><p>There is no post here. <a href="/updates">All updates</a></p>') : json(q, s, { error: e.message }, e.status);
      if (e instanceof URIError) return json(q, s, { error: 'Not found' }, 404);
      console.error('fault', (e as Error).message); json(q, s, { error: 'Something broke.' }, 500);
    }
  })(); });

  let busy = false;
  const tick = async (): Promise<void> => {
    if (busy || !o.send) return;
    busy = true;
    try {
      // The oldest first, so the channel has them in order.
      for (const slug of live().filter((r) => r.channel.state === 'waiting' && (r.channel.next ?? 0) <= now()).map((r) => r.slug).reverse()) {
        const set = (c: Sent): void => { const r = rows.find((x) => x.slug === slug); if (r) { r.channel = c; save(); } };
        const r = rows.find((x) => x.slug === slug); if (!r) continue;
        const tries = r.channel.tries + 1;
        set({ state: 'sending', tries });
        try { set({ state: 'sent', tries, id: await o.send(r, path) }); console.log('sent', slug); } catch (e) {
          const why = (e as Error).message;
          set(e instanceof NotSent ? (tries >= TRIES ? { state: 'failed', tries, why } : { state: 'waiting', tries, why, next: now() + e.wait * 1000 }) : { state: 'unclear', tries, why });
          console.log('not sent', slug, why);
        }
      }
    } finally { busy = false; }
  };
  const t = setInterval(() => void tick(), 10_000); t.unref();
  return { server, tick, stop: () => { clearInterval(t); server.close(); } };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const env = (k: string): string => { const v = process.env[k]?.trim(); if (!v) throw new Error(`${k} is not set.`); return v; };
  const site = env('SITE').replace(/\/+$/, ''), bot = process.env.TELEGRAM_BOT_TOKEN?.trim(), to = process.env.TELEGRAM_CHANNEL?.trim();
  const u = updates({ data: env('DATA_DIR'), site, token: env('UPDATES_TOKEN'), page: readFileSync(new URL('../web/public/token.html', import.meta.url), 'utf8'), send: bot && to ? channel({ token: bot, to, site }) : null });
  u.server.listen(Number(process.env.PORT ?? 8930), '::', () => console.log(`Ferus updates, channel ${bot && to ? 'on' : 'off'}`));
  for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, () => { u.stop(); setTimeout(() => process.exit(0), 3000).unref(); });
}
