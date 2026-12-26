import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { caption, channel, NotSent, Unclear } from '../channel.ts';
import type { Post } from '../page.ts';
import { updates, type Options } from '../server.ts';

const page = readFileSync(new URL('../../web/public/token.html', import.meta.url), 'utf8');
const T = Date.parse('2030-01-01T00:00:00Z');
const post = (over: object = {}) => ({ slug: 'first-post', at: '2030-01-01T02:00:00Z', title: 'A <b>title</b>', text: ['One & two.', 'Three.'], picture: { file: 'a.jpg', w: 1600, h: 900, alt: 'A picture' }, channel: true, ...over });
const open = async (t: TestContext, o: Partial<Options> = {}) => {
  const data = o.data ?? mkdtempSync(join(tmpdir(), 'ferus-updates-')); const clock = { at: T };
  const u = updates({ data, site: 'https://ferus.app', token: 'secret', page, now: () => clock.at, send: null, ...o });
  await new Promise<void>((ok) => u.server.listen(0, '127.0.0.1', ok)); t.after(() => { u.stop(); u.server.closeAllConnections(); });
  const base = `http://127.0.0.1:${(u.server.address() as AddressInfo).port}`;
  const call = (m: string, p: string, body?: string | Uint8Array, token = 'secret') => fetch(base + p, { method: m, headers: { authorization: `Bearer ${token}` }, ...(body === undefined ? {} : { body: body as BodyInit }) });
  const files = async () => { for (const f of ['a.jpg', 'a-small.jpg', 'film.mp4']) assert.equal((await call('PUT', `/updates/admin/files/${f}`, new Uint8Array(100).map((_, i) => i))).status, 200); };
  return { u, base, call, clock, data, files };
};

test('a post is nowhere to be seen before its time and is sent once when it has come', async (t) => {
  const sent: string[] = [];
  const s = await open(t, { send: async (p) => { sent.push(p.slug); return 7; } });
  await s.files();
  assert.equal((await s.call('POST', '/updates/admin/posts', JSON.stringify(post()))).status, 200);
  await s.u.tick();
  assert.equal(sent.length, 0);
  assert.doesNotMatch(await (await fetch(`${s.base}/updates`)).text(), /first-post/);
  for (const p of ['/updates/first-post', '/updates/a.jpg', '/updates/a-small.jpg']) assert.equal((await fetch(s.base + p)).status, 404, p);
  assert.equal(await (await fetch(`${s.base}/updates/latest.json`)).json(), null);
  s.clock.at = Date.parse('2030-01-01T02:00:00Z');
  await Promise.all([s.u.tick(), s.u.tick()]); await s.u.tick();
  assert.deepEqual(sent, ['first-post']);
  const all = await (await fetch(`${s.base}/updates`)).text();
  assert.match(all, /A &lt;b&gt;title&lt;\/b&gt;/); assert.match(all, /class="foot"/); assert.doesNotMatch(all, /aria-current|class="notice"/);
  assert.equal((await fetch(`${s.base}/updates/first-post`)).status, 200);
  assert.deepEqual(await (await fetch(`${s.base}/updates/latest.json`)).json(), { slug: 'first-post', title: 'A <b>title</b>', at: '2030-01-01T02:00:00.000Z', picture: '/updates/a-small.jpg' });
  // Changing the text later does not send it again, and neither does starting again.
  await s.call('POST', '/updates/admin/posts', JSON.stringify(post({ title: 'Better' }))); await s.u.tick();
  const again = await open(t, { data: s.data, send: async (p) => { sent.push(p.slug); return 8; }, now: () => s.clock.at }); await again.u.tick();
  assert.deepEqual(sent, ['first-post']);
});
test('only the operator changes anything, and nobody is told that there is something to change', async (t) => {
  const s = await open(t); await s.files();
  for (const [m, p] of [['GET', '/updates/admin/posts'], ['POST', '/updates/admin/posts'], ['PUT', '/updates/admin/files/b.jpg'], ['DELETE', '/updates/admin/posts/first-post']] as const) for (const k of ['wrong', '']) assert.equal((await s.call(m, p, m === 'GET' ? undefined : '{}', k)).status, 404);
  for (const f of ['..%2f..%2fposts.json', 'a.html', 'A.jpg', '.jpg']) assert.equal((await s.call('PUT', `/updates/admin/files/${f}`, 'x')).status, 400, f);
  for (const bad of [{ slug: '../x' }, { at: 'later' }, { at: '2030-01-01T02:00:00' }, { title: '' }, { picture: { file: 'none.jpg', w: 1, h: 1, alt: 'x' } }, { link: { to: 'javascript:alert(1)', says: 'x' } }, { link: { to: '//evil.example', says: 'x' } }, { video: 'none.mp4' }]) assert.equal((await s.call('POST', '/updates/admin/posts', JSON.stringify(post(bad)))).status, 400, JSON.stringify(bad));
  assert.equal((await s.call('POST', '/updates', '{}')).status, 405);
  assert.equal((await fetch(`${s.base}/updates/%E0%A4%A`)).status, 404);
  assert.equal((await s.call('DELETE', '/updates/admin/posts/nothing')).status, 200);
});
test('a film plays in parts', async (t) => {
  const s = await open(t); await s.files(); s.clock.at = T + 9e7;
  await s.call('POST', '/updates/admin/posts', JSON.stringify(post({ video: 'film.mp4' })));
  const r = await fetch(`${s.base}/updates/film.mp4`, { headers: { range: 'bytes=10-19' } });
  assert.equal(r.status, 206); assert.equal(r.headers.get('content-range'), 'bytes 10-19/100'); assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  assert.equal((await fetch(`${s.base}/updates/film.mp4`, { headers: { range: 'bytes=95-' } })).headers.get('content-length'), '5');
  assert.equal((await fetch(`${s.base}/updates/film.mp4`, { headers: { range: 'bytes=200-' } })).status, 416);
  assert.equal((await fetch(`${s.base}/updates/film.mp4`, { method: 'HEAD' })).headers.get('content-length'), '100');
});
test('a no is tried again later, an unclear answer never', async (t) => {
  let n = 0, answer: Error = new NotSent('Too many', 30);
  const s = await open(t, { send: async () => { n++; throw answer; } }); await s.files(); s.clock.at = T + 9e7;
  const state = async () => (await (await s.call('GET', '/updates/admin/posts')).json() as { channel: { state: string } }[])[0]!.channel.state;
  await s.call('POST', '/updates/admin/posts', JSON.stringify(post()));
  await s.u.tick(); await s.u.tick(); assert.equal(n, 1); assert.equal(await state(), 'waiting');
  s.clock.at += 31_000; answer = new Unclear('silence'); await s.u.tick(); s.clock.at += 1e7; await s.u.tick();
  assert.equal(n, 2); assert.equal(await state(), 'unclear');
  await s.call('POST', '/updates/admin/posts', JSON.stringify(post({ slug: 'no-channel', channel: false }))); await s.u.tick(); assert.equal(n, 2);
});
test('what the channel gets', async (t) => {
  const p = post() as unknown as Post;
  assert.equal(caption(p), '<b>A &lt;b&gt;title&lt;/b&gt;</b>\n\nOne &amp; two.\n\nThree.');
  assert.ok(!caption({ ...p, text: ['a'.repeat(600), 'b'.repeat(600)] }).includes('b'.repeat(600)));
  const dir = mkdtempSync(join(tmpdir(), 'ferus-updates-')); writeFileSync(join(dir, 'a.jpg'), 'picture'); writeFileSync(join(dir, 'film.mp4'), 'film');
  const got: { url: string; body: string }[] = []; let reply: [number, object] = [200, { ok: true, result: { message_id: 42 } }];
  const api = createServer((q, s) => { const b: Buffer[] = []; q.on('data', (c) => b.push(c)).on('end', () => { got.push({ url: q.url!, body: Buffer.concat(b).toString() }); s.writeHead(reply[0], { 'content-type': 'application/json' }).end(JSON.stringify(reply[1])); }); });
  await new Promise<void>((ok) => api.listen(0, '127.0.0.1', ok)); t.after(() => { api.close(); api.closeAllConnections(); });
  const send = channel({ token: 'T', to: '@c', site: 'https://ferus.app', api: `http://127.0.0.1:${(api.address() as AddressInfo).port}` }), file = (n: string) => join(dir, n);
  assert.equal(await send(p, file), 42);
  assert.equal(got[0]!.url, '/botT/sendPhoto'); assert.match(got[0]!.body, /ferus\.app\/updates\/first-post/); assert.match(got[0]!.body, /filename="a\.jpg"/);
  await send({ ...p, video: 'film.mp4' }, file); assert.equal(got[1]!.url, '/botT/sendVideo');
  reply = [429, { ok: false, description: 'Too Many Requests', parameters: { retry_after: 12 } }]; await assert.rejects(send(p, file), (e: NotSent) => e instanceof NotSent && e.wait === 12);
  reply = [502, {}]; await assert.rejects(send(p, file), Unclear);
  api.close(); api.closeAllConnections(); await assert.rejects(send(p, file), (e: Error) => e instanceof Unclear && !e.message.includes('botT'));
});
