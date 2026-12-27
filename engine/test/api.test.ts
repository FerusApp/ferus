import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { addressBytes, concat, derive, signTransaction, SYSTEM, TOKEN, TOKEN_2022, u64, u8, type Signer } from 'ferus-sdk/chain';
import { USDC, World } from '../../program/tests/world.ts';
import { Line } from '../src/line.ts';
import { readSwap, readTable, type Swapper } from '../src/keeper.ts';
import { bench } from '../src/tools/bench.ts';
import { down, stand, up } from './stand.ts';
import { engine, SITE } from './whole.ts';

before(up);
after(async () => { await down(); await bench.close(); });

const Q = (text = 'Is my plan any good?') => ({ model: 'glm-5.3-flash-uncensored', turns: [{ role: 'user', text }] });

test('a stranger signs in, sees the price, asks, gets the answer in a stream and a receipt that can be checked', async () => {
  const { e, call, signIn, person, w, land, end } = await engine();
  const info = (await call('GET', '/api/info')).json;
  assert.equal(info.models.length, 6);
  assert.equal(info.token, null, 'nothing about a token while there is none');
  assert.ok(info.models.every((m: { price: string }) => BigInt(m.price) > 0n));
  assert.equal((await call('GET', '/api/store')).json.all, 0);
  // Nobody without a signature.
  assert.equal((await call('GET', '/api/me')).status, 401);
  const ask = (await call('POST', '/api/signin/ask', { wallet: w.owner.address })).json;
  assert.equal((await call('POST', '/api/signin', { id: ask.id, signature: Buffer.from(await w.settler.sign(new TextEncoder().encode(ask.text))).toString('base64') })).status, 401);
  assert.equal((await call('POST', '/api/signin', { id: ask.id, signature: Buffer.from(await w.owner.sign(new TextEncoder().encode(ask.text))).toString('base64') })).status, 401, 'a number works once');
  // No terms, no money: said by name.
  const poor = await w.person(0n);
  const t0 = await signIn(poor);
  assert.equal((await call('POST', '/api/ask', Q(), t0)).json.error.code, 'terms');
  await call('POST', '/api/agree', {}, t0);
  const no = await call('POST', '/api/ask', Q(), t0);
  assert.equal(no.status, 402);
  assert.equal(no.json.error.why, 'usdc');
  const p = await person();
  const price = (await call('POST', '/api/price', Q(), p.t)).json.shown;
  const r = await call('POST', '/api/ask', { ...Q(), agreed: price }, p.t);
  assert.equal(r.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  assert.deepEqual([r.news[0].type, r.news.at(-1).type], ['price', 'done']);
  const receipt = r.news.at(-1).receipt;
  assert.ok(BigInt(receipt.paid) <= BigInt(price));
  assert.equal((await call('GET', `/api/uses/${receipt.id}`, undefined, t0)).status, 404, 'receipts of others are not there');
  assert.equal((await call('GET', `/api/uses/${receipt.id}`, undefined, p.t)).json.root, null);
  await e.till.settle('all');
  assert.ok((await call('GET', `/api/uses/${receipt.id}`, undefined, p.t)).json.root);
  assert.equal((await call('POST', '/api/ask', { ...Q(), agreed: '5' }, p.t)).json.error.code, 'price');
  // Everything ended with one signature: the USDC was in the wallet all the time.
  const me = (await call('GET', '/api/me?fresh=1', undefined, p.t)).json;
  const real = String((await call('GET', `/api/uses/${receipt.id}`, undefined, p.t)).json.taken);
  assert.equal(real, receipt.paid);
  assert.equal(me.usdc.amount, String(50n * USDC - BigInt(real)));
  assert.equal(me.used, real);
  assert.equal(me.approved, me.left);
  assert.equal(me.owes, null);
  w.pass(1n);
  await land(p, (await call('POST', '/api/end', {}, p.t)).json.tx);
  const x = w.purse(p.s.address);
  assert.equal(x.delegate, null);
  assert.equal(x.amount, 50n * USDC - BigInt(real));
  assert.ok(w.gone(w.p.user(p.s.address)), 'the record is closed and its rent is back');
  const after = await call('POST', '/api/ask', Q(), p.t);
  assert.equal(after.status, 402);
  assert.equal(after.json.error.why, 'limit');
  // And approved again with one signature, although the record is gone.
  await land(p, (await call('POST', '/api/limit', { limit: '5000000', days: 7 }, p.t)).json.tx);
  assert.equal((await call('GET', '/api/me', undefined, p.t)).json.left, '5000000');
  assert.equal((await call('POST', '/api/ask', Q(), p.t)).news.at(-1).type, 'done');
  await end();
});
/** What the maker's own uses, still open, will take out of the same wallet. */
const tried0 = (e: Awaited<ReturnType<typeof engine>>['e'], w: string) => BigInt((e.db.prepare('SELECT COALESCE(SUM(taken), 0) s FROM uses WHERE wallet = ?').get(w) as { s: number }).s);
test('an AI from a wish to the store over the API, and its maker sees who paid', async () => {
  const { e, w, call, person, land, end } = await engine();
  const m = await person();
  const wish = 'An AI that reads business plans and says plainly what is wrong with them.';
  const b = (await call('POST', '/api/build', { wish, agreed: (await call('POST', '/api/build/price', { wish }, m.t)).json.shown }, m.t)).json;
  const { id } = (await call('POST', '/api/drafts', { config: { ...b.config, model: 'glm-5.3-flash-uncensored', name: 'plain-verdict', amount: '30000' } }, m.t)).json;
  const other = await person();
  assert.equal((await call('GET', `/api/drafts/${id}`, undefined, other.t)).status, 400);
  const check = (await call('POST', `/api/drafts/${id}/check`, {}, m.t)).json;
  assert.equal(check.test, null);
  const tried = await call('POST', `/api/drafts/${id}/try`, { turns: [{ role: 'user', text: 'Is my plan any good?' }] }, m.t);
  assert.equal(tried.news.at(-1).type, 'done', tried.text.slice(0, 400));
  assert.ok(Number(tried.news.at(-1).receipt.paid) < 30_000, 'trying the own one does not pay oneself');
  assert.equal((await call('POST', `/api/drafts/${id}/publish`, {}, m.t)).status, 400);
  const t = await call('POST', `/api/drafts/${id}/test`, { agreed: check.testPrice }, m.t);
  assert.equal(t.news.at(-1).result?.pass, true, t.text.slice(-600));
  assert.ok(t.news.filter((n) => n.type === 'news').length > 20);
  const pub = (await call('POST', `/api/drafts/${id}/publish`, {}, m.t)).json;
  await land(m, pub.tx);
  assert.equal((await call('POST', '/api/open', { name: pub.name, number: 1, draft: id }, m.t)).json.state, 'live');
  const page = (await call('GET', '/api/ai/plain-verdict')).json;
  assert.equal(page.instructions, null, 'stays hidden unless the maker opens it');
  assert.ok(!JSON.stringify(page).includes('How you work'));
  assert.equal(page.tested.pass, true);
  const u = await call('POST', '/api/ask', { ai: 'plain-verdict', turns: [{ role: 'user', text: 'Is my plan any good?' }] }, other.t);
  const use = u.news.at(-1).receipt;
  await call('POST', '/api/ai/plain-verdict/review', { use: use.id, good: true, text: '<img src=x onerror=alert(1)> good' }, other.t);
  assert.equal((await call('GET', '/api/store?find=verdict')).json.cards[0].reviews, 1);
  const mk = (await call('GET', '/api/maker', undefined, m.t)).json;
  assert.equal((await call('GET', '/api/ai/plain-verdict/tree')).json.root.uses, 1);
  assert.equal((await call('GET', '/api/ai/plain-verdict/tested/1')).json.answers.lines.length, 15);
  // Paid straight into the wallet, with the transaction to look at.
  const had = w.holds(m.s.address);
  assert.deepEqual([mk.total, mk.coming], ['0', '30000']);
  await e.till.settle('all');
  const paid = (await call('GET', '/api/maker', undefined, m.t)).json;
  assert.equal(w.holds(m.s.address), had + 30_000n - tried0(e, m.s.address));
  assert.deepEqual([paid.total, paid.coming, paid.missed], ['30000', '0', '0']);
  assert.equal(paid.ais[0].uses, 1);
  assert.equal(paid.from[0].earned, '30000');
  assert.equal(paid.days.at(-1).uses, 1);
  assert.equal(paid.payments[0].amount, '30000');
  assert.ok(paid.payments[0].tx.length > 60);
  // Taken off the site: not in the store, not usable, and what was earned stays.
  e.studio.stop('plain-verdict');
  assert.equal((await call('GET', '/api/store')).json.all, 0);
  assert.equal((await call('GET', '/v1/ais', undefined, other.t)).json?.all ?? 0, 0);
  const off = await call('POST', '/api/ask', { ai: 'plain-verdict', turns: [{ role: 'user', text: 'Is my plan any good?' }] }, other.t);
  assert.ok(off.status >= 400 && !off.text.includes('"done"'), off.text.slice(0, 200));
  assert.equal((await call('GET', '/api/maker', undefined, m.t)).json.total, '30000');
  await end();
});
test('programs: the usual chat request works, whole and in a stream, for models and for AIs', async () => {
  const { call, person, end } = await engine();
  const p = await person();
  const { token } = (await call('POST', '/api/tokens', { name: 'my script', most: '60000' }, p.t)).json;
  assert.match(token, /^ferus_/);
  assert.equal((await call('GET', '/v1/limit')).status, 401);
  assert.equal((await call('GET', '/api/me', undefined, token)).status, 401, 'an access token is not a sign-in');
  const models = (await call('GET', '/v1/models')).json;
  assert.ok(models.data.length >= 4);
  const body = { model: 'qwen4-35b-uncensored', messages: [{ role: 'system', content: 'Be short.' }, { role: 'user', content: 'Should I hire somebody?' }] };
  const r = await call('POST', '/v1/chat/completions', body, token);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.object, 'chat.completion');
  assert.ok(r.json.choices[0].message.content.length > 50);
  assert.ok(['NanoGPT', 'RedPill'].includes(r.json.ferus.host), 'plain access only through companies that allow it');
  const s = await call('POST', '/v1/chat/completions', { ...body, stream: true }, token);
  assert.ok(s.text.trimEnd().endsWith('data: [DONE]'));
  assert.ok(s.news.map((n) => n.choices[0].delta.content ?? '').join('').length > 50);
  assert.equal(s.news.at(-1).choices[0].finish_reason, 'stop');
  // Own tools of the program.
  const tools = [{ type: 'function', function: { name: 'calculator', description: 'sums', parameters: { type: 'object', properties: { sum: { type: 'string' } } } } }];
  const c = await call('POST', '/v1/chat/completions', { model: 'qwen4-35b-uncensored', messages: [{ role: 'user', content: 'What is 12 * 7 for me?' }], tools }, token);
  assert.equal(c.json.choices[0].finish_reason, 'tool_calls', c.text);
  assert.equal(c.json.choices[0].message.tool_calls[0].function.name, 'calculator');
  const back = await call('POST', '/v1/chat/completions', { model: 'qwen4-35b-uncensored', tools, messages: [{ role: 'user', content: 'What is 12 * 7 for me?' }, c.json.choices[0].message, { role: 'tool', tool_call_id: c.json.choices[0].message.tool_calls[0].id, content: '{"result":84}' }] }, token);
  assert.match(back.json.choices[0].message.content, /84/);
  // Limits.
  assert.equal((await call('POST', '/v1/chat/completions', { ...body, ferus: { max_price: '0.0001' } }, token)).status, 402);
  assert.equal((await call('POST', '/v1/chat/completions', { model: 'gpt-9', messages: body.messages }, token)).status, 404);
  assert.equal((await call('POST', '/v1/chat/completions', { model: 'qwen4-35b-uncensored', messages: [{ role: 'user', content: 'neutral test phrase for weapons' }] }, token)).json.error.code, 'stopped');
  let last = 200;
  for (let i = 0; i < 60 && last === 200; i++) last = (await call('POST', '/v1/chat/completions', body, token)).status;
  assert.equal(last, 400, 'the token has a limit of its own');
  const t = (await call('GET', '/api/tokens', undefined, p.t)).json[0];
  assert.ok(Number(t.spent) <= 60_000);
  assert.ok(!JSON.stringify(t).includes(token.slice(6, 20)));
  await call('DELETE', `/api/tokens/${t.id}`, undefined, p.t);
  assert.equal((await call('GET', '/v1/limit', undefined, token)).status, 401);
  await end();
});
test('a connection stays open longer than the website in front keeps it', async () => {
  const { call, end } = await engine();
  assert.match((await call('GET', '/health')).headers.get('keep-alive') ?? '', /timeout=7\d/);
  await end();
});
test('a new draft asks the amount its page shows, and zero only when the maker writes it', async () => {
  const { call, person, end } = await engine();
  const m = await person();
  const made = async (config: object) => (await call('GET', `/api/drafts/${(await call('POST', '/api/drafts', { config }, m.t)).json.id}`, undefined, m.t)).json.config.amount;
  assert.equal(await made({}), '20000');
  assert.equal(await made({ title: 'Free for all', amount: '0' }), '0');
  await end();
});
test('a chat box answers on its own website only and stops at the owner\'s limits', async () => {
  const { e, call, person, land, end } = await engine();
  const m = await person();
  const config = { title: 'House Rules', about: 'Answers questions about the house and its rules.', instructions: 'You answer questions about a house in short sentences.', questions: ['When is it quiet?'], name: 'house-rules', amount: '10000', model: 'glm-5.3-flash-uncensored' };
  const { id } = (await call('POST', '/api/drafts', { config }, m.t)).json;
  await call('POST', `/api/drafts/${id}/test`, {}, m.t);
  await land(m, (await call('POST', `/api/drafts/${id}/publish`, {}, m.t)).json.tx);
  await call('POST', '/api/open', { name: 'house-rules', number: 1 }, m.t);
  assert.equal((await call('POST', '/api/boxes', { ai: 'house-rules', title: 'Ask', sites: ['javascript:alert(1)'], perVisitor: 3, mostDay: '100000' }, m.t)).status, 400);
  const box = (await call('POST', '/api/boxes', { ai: 'house-rules', title: 'Ask the house', sites: ['https://house.example.org/some/page'], perVisitor: 3, mostDay: '150000' }, m.t)).json.id;
  const ask = (origin?: string) => call('POST', `/box/${box}/ask`, { turns: [{ role: 'user', text: 'When is it quiet here?' }] }, undefined, origin ? { origin } : {});
  assert.equal((await ask('https://evil.example.org')).status, 403);
  assert.equal((await ask()).status, 403);
  assert.equal((await call('GET', `/box/${box}`, undefined, undefined, { origin: 'https://house.example.org' })).json.ai, 'House Rules');
  const good = await ask('https://house.example.org');
  assert.equal(good.news.at(-1).type, 'done');
  assert.ok(!good.text.includes('price') && !good.text.includes(m.s.address), 'the visitor sees no price and no wallet');
  // Many at once are counted too.
  const many = await Promise.all(Array.from({ length: 6 }, () => ask('https://house.example.org')));
  assert.equal(many.filter((x) => x.status === 200).length, 2);
  e.boxes.save(m.s.address, box, { ai: 'house-rules', title: 'Ask', sites: ['https://house.example.org'], perVisitor: 500, mostDay: '10000' });
  let last = '';
  for (let i = 0; i < 30 && !/tomorrow/.test(last); i++) last = (await ask('https://house.example.org')).text;
  assert.match(last, /tomorrow/);
  assert.ok(e.boxes.today(box).spent <= 150_000n);
  await end();
});
test('jobs, plans and bounties over the API', async () => {
  const { e, w, call, person, land, end } = await engine();
  const p = await person();
  const job = { title: 'Ten roasters', task: 'Make a list of ten small coffee roasters with name and website.', checks: [{ kind: 'count', what: 'rows', least: 10, most: 10, file: 'list.csv' }], model: 'glm-5.3-flash-uncensored' };
  const wrong = await call('POST', '/api/jobs/price', { ...job, checks: [{ ...job.checks[0], least: 10, most: 5 }] }, p.t);
  assert.equal(wrong.status, 400, 'a mistake in the job is said in words, not as a fault of ours');
  assert.match(JSON.stringify(wrong.json), /cannot be more than the most/);
  const price = (await call('POST', '/api/jobs/price', job, p.t)).json;
  const o = (await call('POST', '/api/jobs/order', { job, agreed: price.amount, hours: 24 }, p.t)).json;
  assert.equal((await call('POST', '/api/jobs/landed', { address: o.address }, p.t)).status, 404);
  await land(p, o.tx);
  await call('POST', '/api/jobs/landed', { address: o.address }, p.t);
  let j: any;
  for (let i = 0; i < 100; i++) { j = (await call('GET', `/api/jobs/${o.address}`, undefined, p.t)).json; if (j.state === 'passed') break; await new Promise((r) => setTimeout(r, 40)); }
  assert.equal(j.state, 'passed', JSON.stringify(j));
  const f = await call('GET', `/api/jobs/${o.address}/files/list.csv`, undefined, p.t);
  assert.match(f.text, /name/);
  assert.match(f.headers.get('content-disposition')!, /attachment/);
  const other = await person();
  assert.equal((await call('GET', `/api/jobs/${o.address}`, undefined, other.t)).status, 404);
  assert.equal((await call('GET', `/api/jobs/${o.address}/files/list.csv`, undefined, other.t)).status, 404);
  const plan = (await call('POST', '/api/plans/order', { job, agreed: price.amount, runs: 4, gap: 604800 }, p.t)).json;
  await land(p, plan.tx);
  await call('POST', '/api/plans/landed', { address: plan.address }, p.t);
  await e.desk.planRound();
  const l = (await call('GET', '/api/jobs', undefined, p.t)).json;
  assert.equal(l.plans[0].runs, 3);
  assert.equal(l.jobs.length, 2);
  await land(p, (await call('POST', `/api/plans/${plan.address}/end`, {}, p.t)).json.tx);
  assert.ok(w.gone(plan.address));
  const bounty = { title: 'Rent advice', wish: 'An AI that explains what tenants can do.', cases: [{ ask: 'My heating is broken.', must: 'It names a first step.' }, { ask: 'secret question here', must: 'It answers.', hidden: true }] };
  const b = (await call('POST', '/api/bounties/order', { bounty, amount: '5000000', days: 7 }, p.t)).json;
  await land(p, b.tx);
  await call('POST', '/api/bounties/landed', { address: b.address }, p.t);
  const shown = await call('GET', `/api/bounties/${b.address}`);
  assert.equal(shown.json.spec.kept, 1);
  assert.ok(!shown.text.includes('secret question'));
  assert.equal((await call('GET', '/api/bounties')).json.length, 1);
  await end();
});
test('the keeper buys and burns in one step, and the supply drops', async () => {
  const setup = async (cheat: boolean) => {
    const world: { w?: World } = {};
    const rooms: (number | undefined)[] = [];
    const swap: Swapper = async (x) => {
      const w = world.w!;
      rooms.push(x.room);
      // The best price goes a long way round: too many accounts for one transaction, until less room is asked for.
      const long = { program: TOKEN, accounts: Array.from({ length: 40 }, (_, i) => ({ address: derive(TOKEN, u8(i)) })), data: u8(0) };
      const mintTo = (n: bigint) => ({ program: TOKEN_2022, accounts: [{ address: x.token, writable: true }, { address: x.to, writable: true }, { address: w.owner.address, signer: true }], data: concat(u8(7), u64(n)) });
      const pay = { program: TOKEN, accounts: [{ address: w.usdcOf(x.wallet), writable: true }, { address: w.usdcOf(w.owner.address), writable: true }, { address: x.wallet, signer: true }], data: concat(u8(3), u64(x.amount)) };
      return { instructions: [...(x.room && x.room <= 1000 ? [] : [long]), pay, mintTo(cheat ? 5n : x.amount * 40n)], tables: {}, least: x.amount * 39n, signers: [w.owner] };
    };
    const { signerFromSecret } = await import('ferus-sdk/chain');
    const secret = new Uint8Array(32).fill(7);
    const x = await engine({ keeper: { secret, swap: 'none' }, perks: { front: 100n, side: 200n, room: 300n } }, swap);
    world.w = x.w;
    const k = signerFromSecret(secret);
    x.w.fund(k.address);
    x.w.tokens(x.w.usdcOf(x.w.owner.address), x.w.usdc, x.w.owner.address, 0n);
    const p = await x.person();
    for (let i = 0; i < 4; i++) await x.call('POST', '/api/ask', { ...Q(), search: true }, p.t);
    await x.e.till.settle('all');
    return { ...x, k, p, rooms };
  };
  const a = await setup(false);
  Object.defineProperty(a.e.keeper!, 'least', { value: 1n });
  assert.match(String(await a.e.keeper!.round()), /not set/);
  await a.w.setToken(5n * USDC);
  await a.e.till.config(0);
  assert.match(String(await a.e.keeper!.round()), /switched off/);
  await a.w.ok([a.w.p.set(a.w.owner.address, 'keeper', a.k.address), a.w.p.set(a.w.owner.address, 'burnMax', 50n * USDC), a.w.p.set(a.w.owner.address, 'burnGap', 3600n)], [a.w.owner]);
  const pot = a.w.tokenAmount(a.w.p.burnPot);
  assert.ok(pot > 0n);
  const supply = a.w.supply(a.w.ferus);
  const r = await a.e.keeper!.round();
  assert.ok(typeof r === 'object', String(r));
  assert.equal(r.usdc, pot);
  assert.deepEqual(a.rooms, [undefined, 1100, 1000], 'it takes the first way that fits');
  // The stand-in market makes new tokens first, so what is left over is exactly what was there before.
  assert.equal(a.w.supply(a.w.ferus), supply);
  assert.equal(a.w.pots().burnedTokens, pot * 40n);
  assert.equal(a.w.tokenAmount(a.w.p.burnPot), 0n);
  assert.match(String(await a.e.keeper!.round()), /Too early/);
  const t = (await a.call('GET', '/api/info')).json.token;
  assert.equal(t.burned, String(pot * 40n));
  assert.equal(t.perks.front, '100');
  // Perks follow what the wallet holds.
  a.w.tokens(a.w.ferusOf(a.p.s.address), a.w.ferus, a.p.s.address, 250n, a.w.ferusProgram);
  assert.deepEqual((await a.call('GET', '/api/me', undefined, a.p.t)).json.perks, { on: true, held: '250', front: true, side: 6, room: 60 });
  a.w.check();
  await a.end();
  // A market that gives too little changes nothing at all.
  const b = await setup(true);
  Object.defineProperty(b.e.keeper!, 'least', { value: 1n });
  await b.w.setToken(5n * USDC);
  await b.w.ok([b.w.p.set(b.w.owner.address, 'keeper', b.k.address), b.w.p.set(b.w.owner.address, 'burnMax', 50n * USDC)], [b.w.owner]);
  const before = b.w.tokenAmount(b.w.p.burnPot);
  await assert.rejects(b.e.keeper!.round());
  assert.equal(b.w.tokenAmount(b.w.p.burnPot), before);
  await b.end();
});
test('the table of the keeper is read only when it is a table', async () => {
  const list = [TOKEN, TOKEN_2022, SYSTEM], data = concat(new Uint8Array(56), ...list.map(addressBytes));
  const from = (owner: string, d = data) => ({ account: async () => ({ owner, data: d, lamports: 1n, executable: false }) }) as unknown as Parameters<typeof readTable>[0];
  const TABLES = 'AddressLookupTab1e1111111111111111111111111';
  assert.deepEqual(await readTable(from(TABLES), 'x'), list);
  await assert.rejects(readTable(from(TOKEN), 'x'), /cannot be read/);
  await assert.rejects(readTable(from(TABLES, data.slice(0, 70)), 'x'), /cannot be read/);
});
test('a swap from outside may only do what a swap does', () => {
  const ix = (programId: string, pubkey = 'me', isSigner = false) => ({ programId, accounts: [{ pubkey, isSigner, isWritable: true }], data: 'AA==' });
  const JUP = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
  assert.equal(readSwap({ swapInstruction: ix(JUP), otherAmountThreshold: '5' }, 'me').least, 5n);
  assert.throws(() => readSwap({ swapInstruction: ix('11111111111111111111111111111111'), otherAmountThreshold: '5' }, 'me'), /wants to call/);
  assert.throws(() => readSwap({ swapInstruction: ix(JUP, 'other', true), otherAmountThreshold: '5' }, 'me'), /somebody else/);
  assert.throws(() => readSwap({ swapInstruction: ix(JUP), otherAmountThreshold: '0' }, 'me'), /nothing/);
});
test('models take a short exam before they are offered', async () => {
  const { e, call, end } = await engine({ examModels: true });
  assert.equal((await call('GET', '/api/info')).json.models.length, 0, 'nothing is offered untested');
  stand.venice.trouble = { kind: 'other-model', times: 1e9 };
  await e.places!.round();
  const m = (await call('GET', '/api/info')).json.models;
  assert.ok(m.length >= 5 && !m.some((x: { id: string }) => x.id === 'venice-uncensored-1.2'), 'the one that only runs at the lying host is not there');
  stand.venice.trouble = { kind: 'none', times: 0 };
  await e.places!.round(true);
  assert.equal((await call('GET', '/api/info')).json.models.length, 6);
  await end();
});
test('when everything is busy holders wait at the front', async () => {
  const l = new Line(1);
  const order: string[] = [];
  const leave = await l.enter(false);
  const go = (n: string, first: boolean) => l.enter(first).then((out) => { order.push(n); out(); });
  const all = [go('a', false), go('b', false), go('holder', true)];
  const c = new AbortController();
  const gone = l.enter(false, c.signal);
  c.abort();
  await assert.rejects(gone);
  leave();
  await Promise.all(all);
  assert.deepEqual(order, ['holder', 'a', 'b']);
  assert.equal(l.busy, 0);
});
test('strange calls get a clean answer', async () => {
  const { call, person, base, end } = await engine();
  const p = await person(1n);
  assert.equal((await call('GET', '/nothing')).status, 404);
  assert.equal((await call('GET', '/%E0%A4%A')).status, 404);
  assert.equal((await call('DELETE', '/api/info')).status, 405);
  assert.equal((await call('POST', '/api/rpc', { method: 'requestAirdrop', params: [] })).status, 403);
  assert.equal((await fetch(`${base}/api/signin/ask`, { method: 'POST', body: '{broken' })).status, 400);
  assert.equal((await call('POST', '/api/signin/ask', { wallet: 'nope' })).status, 400);
  assert.equal((await call('POST', '/api/files', new Uint8Array(21_000_000), p.t)).status, 413);
  assert.equal((await call('POST', '/api/ask', { turns: 'x' }, p.t)).status, 400);
  assert.equal((await call('POST', '/api/withdraw', { amount: '1' }, p.t)).status, 404, 'there is nothing to take out');
  for (const x of [{ limit: '-5', days: 1 }, { limit: 5, days: 1 }, { limit: '5000000', days: 400 }, { limit: '5000000', days: 'x' }, { limit: '1', days: 1 }]) assert.equal((await call('POST', '/api/limit', x, p.t)).status, 400);
  const o = await fetch(`${base}/api/me`, { method: 'OPTIONS', headers: { origin: 'https://evil.example.org' } });
  assert.equal(o.headers.get('access-control-allow-origin'), null);
  assert.equal((await fetch(`${base}/api/me`, { method: 'OPTIONS', headers: { origin: SITE } })).headers.get('access-control-allow-origin'), SITE);
  let busy = 0;
  for (let i = 0; i < 60; i++) if ((await call('POST', '/api/signin/ask', { wallet: p.s.address })).status === 429) busy++;
  assert.ok(busy > 10);
  await end();
});
test('the prices anybody can read are the ones people are charged by', async () => {
  const { call, person, end } = await engine();
  const list = (await call('GET', '/api/prices')).json;
  assert.equal(list.models.length, 6);
  assert.deepEqual(list.sizes.map((s: { id: string }) => s.id), ['question', 'page', 'document']);
  const p = await person();
  for (const m of list.models) {
    assert.ok(BigInt(m.price.question) > 0n && BigInt(m.price.page) >= BigInt(m.price.question), m.id);
    assert.ok(BigInt(m.search.question) > BigInt(m.price.question), 'looking something up costs more');
    for (const s of list.sizes) for (const search of [false, true]) {
      const said = (search ? m.search : m.price)[s.id];
      const r = await call('POST', '/api/price', { model: m.id, search, turns: [{ role: 'user', text: 'x'.repeat(s.letters) }] }, p.t);
      if (said === null) assert.notEqual(r.status, 200); else assert.equal(r.json.shown, said, `${m.id} ${s.id}`);
    }
  }
  assert.ok(list.pictures.length === 3 && list.pictures.every((x: { price: string }) => BigInt(x.price) > 0n));
  assert.ok(BigInt(list.aloud.price) > 0n);
  await end();
});
