/** The SDK and the MCP server against a whole engine, the way other people's programs use them. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Ferus, FerusError, type Job } from 'ferus-sdk';
import { buildMessage, exactly, onlyOurs, readTransaction, SYSTEM, u32, u64, concat, unsigned } from 'ferus-sdk/chain';
import { answer, TOOLS, type Setup } from '../../packages/mcp/src/server.ts';
import { bench } from '../src/tools/bench.ts';
import { down, up } from './stand.ts';
import { engine } from './whole.ts';

before(up);
after(async () => { await down(); await bench.close(); });
const M = 'glm-5.3-flash-uncensored';
const LIST: Job = { title: 'List of makers', task: 'List 5 coffee roasters with a website.', checks: [{ kind: 'count', what: 'rows', least: 5, most: 5, file: 'list.csv' }, { kind: 'columns', names: ['name', 'website'], file: 'list.csv' }], model: M };

async function outside() {
  const x = await engine();
  const p = await x.person();
  const token = (await x.call('POST', '/api/tokens', { name: 'Mine', most: '5000000' }, p.t)).json.token as string;
  const node = createServer(async (q, s) => {
    let b = '';
    for await (const c of q) b += c;
    const { method, params } = JSON.parse(b);
    try { s.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: await x.rpc.call(method, params) })); } catch (e) { s.end(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32002, message: String(e) } })); }
  });
  await new Promise<void>((ok) => node.listen(0, '127.0.0.1', ok));
  const rpc = `http://127.0.0.1:${(node.address() as AddressInfo).port}`;
  return { ...x, p, token, rpc, ferus: new Ferus({ token, url: x.base }), end: async () => { node.close(); await x.end(); } };
}

test('the SDK asks, streams, keeps to a limit and checks a receipt on Solana', async () => {
  const { ferus, e, base, rpc, w, end } = await outside();
  assert.ok((await ferus.models()).some((m) => m.id === M));
  const most = await ferus.price(M, 'Is my plan any good?');
  const a = await ferus.ask(M, 'Is my plan any good?', { maxPrice: most });
  assert.ok(a.text.length > 10 && Number(a.paid) > 0 && Number(a.paid) <= Number(most));
  await assert.rejects(ferus.ask(M, 'Is my plan any good?', { maxPrice: '0.0001' }), (x: FerusError) => x.code === 'price' && x.status === 402);
  await assert.rejects(new Ferus({ url: base }).ask(M, 'Hello there'), (x: FerusError) => x.code === 'access');
  const s = ferus.stream(M, [{ role: 'user', content: 'Is my plan any good?' }]);
  let words = '', n = await s.next();
  for (; !n.done; n = await s.next()) words += n.value;
  assert.equal(n.value.text, words);
  assert.ok(Number((await ferus.limit()).token_used) > 0);
  const chain = { program: w.id, usdc: w.usdc, rpc };
  assert.equal(await ferus.checkReceipt(a.receipt, chain), false, 'not settled yet');
  await e.till.settle('all');
  assert.equal(await ferus.checkReceipt(a.receipt, chain), true);
  assert.equal((await ferus.receipts()).length, 2);
  // A service that changes a receipt is found out.
  const liar = new Ferus({ url: base, token: 'x', fetch: (async () => { const r = structuredClone(await ferus.receipt(a.receipt)); r.receipt.paid = '999'; return Response.json(r); }) as typeof fetch });
  assert.equal(await liar.checkReceipt(a.receipt, chain), false);
  await end();
});
test('the SDK orders a job, signs only what was asked for and fetches the files', async () => {
  const { ferus, e, base, token, rpc, w, p, end } = await outside();
  const { price } = await ferus.jobPrice(LIST);
  await assert.rejects(ferus.job(LIST, { wallet: p.s, maxPrice: '0.000001', rpc }));
  const before = w.holds(p.s.address);
  // A server that puts something else into the transaction.
  for (const evil of ['more', 'transfer', 'other'] as const) {
    const bad = new Ferus({ token, url: base, fetch: (async (u: string, i: RequestInit) => {
      const r = await fetch(u, i);
      if (!u.endsWith('/v1/jobs')) return r;
      const x = await r.json();
      const { blockhash } = await e.till.rpc.latestBlockhash();
      const spec = Uint8Array.from(Buffer.from(x.hash, 'hex'));
      const post = w.p.postJob(p.s.address, { nonce: BigInt(x.nonce), version: SYSTEM, most: BigInt(x.amount) + (evil === 'more' ? 1n : 0n), deadline: BigInt(x.deadline), hires: 0, spec });
      const steal = { program: SYSTEM, accounts: [{ address: p.s.address, signer: true, writable: true }, { address: w.settler.address, writable: true }], data: concat(u32(2), u64(1000n)) };
      const ix = evil === 'more' ? [post] : evil === 'transfer' ? [post, steal] : [w.p.allow(p.s.address, 1000n * 1_000_000n, w.now + 80_000n)];
      return Response.json({ ...x, transaction: Buffer.from(unsigned(buildMessage(p.s.address, ix, blockhash))).toString('base64') });
    }) as typeof fetch });
    await assert.rejects(bad.job(LIST, { wallet: p.s, maxPrice: price, rpc }), /not signed/, evil);
  }
  assert.equal(w.holds(p.s.address), before);
  const o = await ferus.job(LIST, { wallet: p.s, maxPrice: price, rpc, program: w.id });
  await ferus.jobState(o.address);
  const steps: string[] = [];
  const done = await ferus.waitForJob(o.address, (t) => steps.push(t));
  assert.equal(done.state, 'passed', JSON.stringify(done.result));
  assert.ok(steps.length > 0);
  const f = done.files.find((x) => x.name === 'list.csv')!;
  assert.match(new TextDecoder().decode(await ferus.jobFile(o.address, f.name)), /website/);
  await end();
});
test('every transaction the server builds for a person passes the look before signing', async () => {
  const { call, w, p, person, end } = await outside();
  const out = (await call('POST', '/api/end', {}, p.t)).json.tx;
  const tx = Uint8Array.from(Buffer.from(out, 'base64'));
  assert.equal(onlyOurs(tx, p.s.address, w.p).length, 1);
  assert.ok(readTransaction(tx).message.length > 0);
  const other = await person(1n);
  assert.throws(() => onlyOurs(tx, other.s.address, w.p), /not signed/);
  const order = (await call('POST', '/api/bounties/order', { amount: '2000000', days: 3, bounty: { title: 'Reads recipes', wish: 'An AI that turns recipes into shopping lists.', cases: [{ ask: 'What do I need for bread?', must: 'It lists flour, water, salt and yeast.', hidden: false }, { ask: 'What do I need for tea?', must: 'It lists tea and water.', hidden: true }] } }, p.t)).json;
  assert.equal(onlyOurs(Uint8Array.from(Buffer.from(order.tx, 'base64')), p.s.address, w.p).length, 1, JSON.stringify(order));
  assert.throws(() => exactly(tx, p.s.address, w.p, w.p.allow(p.s.address, 0n, 0n)), /not signed/);
  await end();
});
test('an agent finds, asks and hires through the MCP server and hears about problems in words', async () => {
  const { ferus, w, p, rpc, base, end } = await outside();
  const s: Setup = { ferus, url: base };
  let id = 0;
  const use = async (name: string, args: object, setup = s) => { const r = (await answer({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }, setup)) as any; return { text: r.result?.content[0].text as string, bad: r.result?.isError === true, error: r.error }; };
  assert.equal(((await answer({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, s)) as any).result.protocolVersion, '2025-06-18');
  assert.equal(await answer({ jsonrpc: '2.0', method: 'notifications/initialized' }, s), null);
  assert.equal(((await answer({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, s)) as any).result.tools.length, TOOLS.length);
  assert.match((await use('find_ais', { find: 'plans' })).text, /glm-5\.3-flash/);
  assert.match((await use('price', { ai: M, question: 'Is it raining?' })).text, /USDC at most/);
  assert.match((await use('ask', { ai: M, question: 'Is my plan good?', max_price: '0.05' })).text, /receipt/);
  const no = await use('ask', { ai: M, question: 'Is my plan good?', max_price: '0.00001' });
  assert.ok(no.bad && /above your max_price/.test(no.text));
  assert.match((await use('order_job', { title: LIST.title, task: LIST.task, checks: LIST.checks, max_price: '2' })).text, /app\/jobs\/new#job=/);
  const own = { ...s, wallet: p.s, rpc, program: w.id };
  const got = await use('order_job', { title: LIST.title, task: LIST.task, checks: LIST.checks, max_price: '2' }, own);
  const address = /job_state with (\w+)/.exec(got.text)?.[1];
  assert.ok(address, got.text);
  await ferus.waitForJob(address);
  assert.match((await use('job_state', { address })).text, /passed[\s\S]*list\.csv/);
  assert.match((await use('limit', {})).text, /Can use/);
  assert.equal((await use('nothing', {})).error.code, -32602);
  await end();
});
