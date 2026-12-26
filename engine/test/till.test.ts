import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeTokenAccount, revoke, type Signer } from 'ferus-sdk/chain';
import { DAY, USDC, wallet } from '../../program/tests/world.ts';
import { NeedMoney, type NewUse, type Till } from '../src/chain/till.ts';
import { shop } from './helpers.ts';

const use = (wallet: string, running: bigint, over: Partial<NewUse> = {}): NewUse => ({ wallet, kind: 'chat', ai: null, version: null, model: 'glm', host: 'Venice', shown: 10n * USDC, running, makers: 0n, costPico: 1n, words: 'w', ...over });
async function spend(till: Till, s: Signer, running: bigint, over: Partial<NewUse> = {}) {
  const h = await till.hold(s.address, running + (over.makers ?? 0n));
  return till.finish(h, use(s.address, running, over));
}
const why = (till: Till, s: Signer, n = USDC) => till.hold(s.address, n).then((h) => { till.release(h); return 'ok'; }, (e) => { if (!(e instanceof NeedMoney)) throw e; return e.why; });
type Shop = Awaited<ReturnType<typeof shop>>;
/** The engine knows the family line of a version from its own list. Here it is written by hand. */
const known = (t: Shop, ai: string, line: [string, string, bigint][]) => t.db.prepare("INSERT INTO versions (ai, number, config, content, amount, line, line_sum, state, made) VALUES (?,1,'{}','x',0,?,0,'live',0)").run(ai, JSON.stringify(line.map(([ai, maker, amount]) => ({ ai, maker, amount: String(amount) }))));

test('uses are held, written down, put under a root and charged straight from the wallet to the makers', async () => {
  const t = await shop();
  const { w, till, db } = t;
  const m = await w.person(0n), a = await w.person(20n * USDC), b = await w.person(20n * USDC);
  await w.makeAi(m, 'help', 30_000n);
  known(t, 'help', [['help', m.address, 30_000n]]);
  for (const x of [a, b]) await w.allow(x, 10n * USDC);
  const rows = [];
  for (let i = 0; i < 5; i++) rows.push(await spend(till, a, 7_000n + BigInt(i), i % 2 ? { ai: 'help', version: 1, makers: 30_000n } : {}));
  rows.push(await spend(till, b, 9_000n));
  assert.equal((await till.room(a.address)).free, 10n * USDC - 35_010n - 60_000n);
  assert.equal(w.holds(a.address), 20n * USDC, 'nothing has left the wallet yet');
  assert.equal(till.proof(rows[0]!.id)!.root, null);
  await till.settle('all');
  assert.equal(w.holds(a.address), 20n * USDC - 95_010n);
  assert.equal(w.holds(b.address), 20n * USDC - 9_000n);
  assert.equal(w.holds(m.address), 60_000n, 'the maker has it in the own wallet, with nothing to claim');
  assert.equal(w.holds(w.service.address) + w.tokenAmount(w.p.burnPot), 35_010n + 9_000n);
  assert.equal(till.waiting(a.address), 0n);
  assert.equal((await till.room(a.address)).free, 10n * USDC - 95_010n);
  for (const r of rows) { const p = till.proof(r.id)!; assert.equal(p.batch, 0); assert.ok(p.root && p.tx); }
  assert.equal((db.prepare("SELECT COUNT(*) c FROM charges WHERE state = 'done' AND seen = 1").get() as { c: number }).c, 2);
  // What the maker sees comes out of the transaction itself.
  const [p] = db.prepare('SELECT * FROM payments').all() as { maker: string; amount: number; uses: number; paid: number; tx: string }[];
  assert.deepEqual([p!.maker, p!.amount, p!.uses, p!.paid], [m.address, 60_000, 2, 1]);
  assert.ok(w.svm && p!.tx.length > 80);
  w.check();
  await till.settle('all');
  assert.equal(w.pots().batches, 1n);
});
test('two uses at the same moment cannot use the same money, neither of the limit nor of the wallet', async () => {
  const { w, till } = await shop();
  const a = await w.person(20n * USDC);
  await w.allow(a, 1n * USDC);
  const r = await Promise.allSettled(Array.from({ length: 30 }, () => till.hold(a.address, 100_000n)));
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 10);
  assert.ok(r.every((x) => x.status === 'fulfilled' || x.reason instanceof NeedMoney));
  assert.equal(await why(till, a, 1n), 'low');
  // A high limit over a nearly empty wallet: here the wallet is what counts.
  const b = await w.person(500_000n);
  await w.allow(b, 100n * USDC);
  const s = await Promise.allSettled(Array.from({ length: 30 }, () => till.hold(b.address, 100_000n)));
  assert.equal(s.filter((x) => x.status === 'fulfilled').length, 5);
  assert.equal(await why(till, b, 1n), 'usdc');
});
test('every missing thing is said by its name', async () => {
  const { w, till } = await shop();
  const a = await w.person(0n);
  assert.equal(await why(till, a), 'usdc');
  w.tokens(w.usdcOf(a.address), w.usdc, a.address, 5n * USDC);
  assert.equal(await why(till, a), 'limit');
  await w.allow(a, 2n * USDC);
  assert.equal(await why(till, a), 'ok');
  assert.equal(await why(till, a, 6n * USDC), 'usdc');
  assert.equal(await why(till, a, 3n * USDC), 'low');
  // Taken back in the wallet app, without this program knowing anything about it.
  await w.ok([revoke(a.address, w.usdcOf(a.address))], [a]);
  assert.equal(await why(till, a), 'approval');
  await w.ok([w.p.renew(a.address)], [a]);
  assert.equal(await why(till, a), 'ok');
  // Another app was approved: there can only be one.
  w.tokens(w.usdcOf(a.address), w.usdc, a.address, 5n * USDC, undefined, { delegate: wallet().address, delegated: 5n * USDC });
  assert.equal(await why(till, a), 'approval');
  w.tokens(w.usdcOf(a.address), w.usdc, a.address, 5n * USDC, undefined, { frozen: true });
  assert.equal(await why(till, a), 'account');
  w.tokens(w.usdcOf(a.address), w.usdc, a.address, 5n * USDC);
  await w.ok([w.p.allow(a.address, 2n * USDC, w.now + 30n)], [a]);
  assert.equal(await why(till, a), 'time');
  // A prize and a job keep their part of the wallet.
  await w.allow(a, 2n * USDC);
  await w.ok([w.p.postBounty(a.address, { nonce: w.user(a.address).nonce, prize: 4n * USDC, deadline: w.now + DAY, spec: new Uint8Array(32) })], [a]);
  assert.equal(await why(till, a, 1_500_000n), 'aside');
  assert.equal(await why(till, a), 'ok');
  await w.ok([w.p.set(w.owner.address, 'paused', 1n)], [w.owner]);
  await till.config(0);
  assert.equal(await why(till, a), 'paused');
});
test('a use can never cost more than was shown or held', async () => {
  const { w, till } = await shop();
  const a = await w.person(5n * USDC);
  await w.allow(a, 5n * USDC);
  const h = await till.hold(a.address, 1000n);
  assert.throws(() => till.finish(h, use(a.address, 1001n)));
  assert.throws(() => till.finish(h, use(a.address, 900n, { shown: 899n })));
  till.finish(h, use(a.address, 1000n));
  assert.throws(() => till.finish(h, use(a.address, 1n)));
});
test('when the answer of Solana gets lost, nothing is charged twice and nothing is forgotten', async () => {
  const { w, till, rpc, db } = await shop();
  const a = await w.person(20n * USDC);
  await w.allow(a, 10n * USDC);
  await spend(till, a, 100_000n);
  await till.settle('all');
  await spend(till, a, 200_000n);
  rpc.mishap = [null, 'silent'];
  await till.settle([a.address]);
  assert.equal(w.holds(a.address), 20n * USDC - 300_000n);
  assert.equal(till.waiting(a.address), 200_000n, 'not sure yet, so it still counts');
  await till.settle([a.address]);
  assert.equal(till.waiting(a.address), 0n);
  assert.equal(w.holds(a.address), 20n * USDC - 300_000n);
  // One that never arrived is sent again, but only when the old one can no longer land.
  await spend(till, a, 50_000n);
  rpc.mishap = [null, 'lost'];
  await till.settle([a.address]);
  await till.settle([a.address]);
  assert.equal(w.holds(a.address), 20n * USDC - 300_000n);
  db.prepare("UPDATE charges SET at = at - 200 WHERE state = 'sent'").run();
  await till.settle([a.address]);
  assert.equal(w.holds(a.address), 20n * USDC - 350_000n);
  assert.equal(till.waiting(a.address), 0n);
});
test('landed without an answer, then the wallet ends everything and starts again: still charged once', async () => {
  const { w, till, rpc, db } = await shop();
  const a = await w.person(20n * USDC);
  await w.allow(a, 10n * USDC);
  await spend(till, a, 100_000n);
  await till.settle('all');
  await spend(till, a, 200_000n);
  rpc.mishap = [null, 'silent'];
  await till.settle([a.address]);
  w.pass(5n);
  await w.ok([w.p.endAll(a.address)], [a]);
  assert.ok(w.gone(w.p.user(a.address)));
  w.pass(5n);
  await w.allow(a, 10n * USDC);
  db.prepare("UPDATE charges SET at = at - 200 WHERE state = 'sent'").run();
  await till.settle([a.address]);
  await till.settle('all');
  assert.equal(w.holds(a.address), 20n * USDC - 300_000n);
  assert.equal(till.waiting(a.address), 0n);
  // And the other way round: one that never landed before the end is charged from the new limit.
  await spend(till, a, 70_000n);
  rpc.mishap = [null, 'lost'];
  await till.settle([a.address]);
  await w.ok([w.p.endAll(a.address)], [a]);
  w.pass(5n);
  await w.allow(a, 10n * USDC);
  db.prepare("UPDATE charges SET at = at - 200 WHERE state = 'sent'").run();
  await till.settle('all');
  assert.equal(w.holds(a.address), 20n * USDC - 370_000n);
  w.check();
});
test('no receipt is charged before its batch is on Solana, also when that batch gets lost', async () => {
  const { w, till, rpc, db } = await shop();
  const a = await w.person(20n * USDC);
  await w.allow(a, 10n * USDC);
  await spend(till, a, 100_000n);
  await till.settle('all');
  for (const how of ['lost', 'silent'] as const) {
    const had = w.holds(a.address), roots = w.pots().batches;
    await spend(till, a, 40_000n);
    rpc.mishap = [how];
    await till.settle([a.address]);
    assert.equal(w.holds(a.address), had, 'nothing moves without the batch');
    assert.equal(till.waiting(a.address), 40_000n);
    db.prepare("UPDATE batches SET at = at - 200 WHERE state = 'sent'").run();
    await till.settle([a.address]);
    await till.settle([a.address]);
    assert.equal(w.holds(a.address), had - 40_000n);
    assert.equal(w.pots().batches, roots + 1n);
    assert.equal(till.waiting(a.address), 0n);
  }
  // Every charge names a batch that is not older than any of its receipts.
  assert.equal((db.prepare('SELECT COUNT(*) c FROM uses u JOIN charges c ON c.id = u.charge WHERE u.batch IS NULL OR u.batch > c.batch').get() as { c: number }).c, 0);
  w.check();
});
test('a person with many AIs and long family lines is charged in several numbered steps', async () => {
  const t = await shop();
  const { w, till, problems, db } = t;
  const makers: Signer[] = [];
  for (let i = 0; i < 5; i++) makers.push(await w.person(0n));
  const a = await w.person(100n * USDC);
  await w.allow(a, 100n * USDC);
  let all = 0n;
  for (let k = 0; k < 9; k++) {
    let parent: string | undefined;
    for (let i = 0; i < 5; i++) parent = await w.makeAi(makers[(i + k) % 5]!, `ai-${k}-${i}`, 1000n, parent);
    known(t, `ai-${k}-4`, [0, 1, 2, 3, 4].map((i) => [`ai-${k}-${i}`, makers[(i + k) % 5]!.address, 1000n]));
    for (let n = 0; n < 3; n++) { await spend(till, a, 5000n, { ai: `ai-${k}-4`, version: 1, makers: 5000n }); all += 10_000n; }
  }
  const before = w.user(a.address).charges;
  await till.settle('all');
  assert.deepEqual(problems, []);
  assert.equal(w.holds(a.address), 100n * USDC - all);
  assert.ok(w.user(a.address).charges - before > 1n);
  assert.equal(makers.reduce((s, m) => s + w.holds(m.address), 0n), 9n * 3n * 5000n);
  assert.equal((db.prepare('SELECT SUM(amount) s FROM payments WHERE paid = 1').get() as { s: number }).s, 9 * 3 * 5000);
  w.check();
});
test('a limit that is about to end is settled first', async () => {
  const { w, till } = await shop();
  const a = await w.person(20n * USDC);
  await w.allow(a, 20n * USDC, w.now + 600n);
  await spend(till, a, 500_000n);
  await till.settle();
  assert.equal(w.holds(a.address), 20n * USDC - 500_000n);
  const b = await w.person(20n * USDC);
  await w.allow(b, 20n * USDC, w.now + DAY);
  await spend(till, b, 500_000n);
  await till.settle();
  assert.equal(w.holds(b.address), 20n * USDC, 'no hurry here');
});

// ---- People who do not pay, on purpose or not

test('emptied between answer and charge: the charge fails as a whole, no more answers, and it is paid later with the same number', async () => {
  const { w, till, db, problems } = await shop();
  const a = await w.person(20n * USDC);
  await w.allow(a, 10n * USDC);
  await spend(till, a, 200_000n);
  await spend(till, a, 200_000n);
  w.tokens(w.usdcOf(a.address), w.usdc, a.address, 399_999n, undefined, { delegate: w.p.user(a.address), delegated: 10n * USDC });
  const n = w.user(a.address).charges;
  await till.settle('all');
  assert.equal(w.holds(a.address), 399_999n, 'not a part of it is taken');
  assert.equal(w.user(a.address).charges, n);
  assert.equal(till.owes(a.address), 'usdc');
  assert.equal(await why(till, a, 1000n), 'owes');
  assert.equal(till.waiting(a.address), 400_000n);
  // Not tried again all the time.
  await till.settle();
  assert.equal((db.prepare('SELECT COUNT(*) c FROM charges').get() as { c: number }).c, 0);
  w.tokens(w.usdcOf(a.address), w.usdc, a.address, 2n * USDC, undefined, { delegate: w.p.user(a.address), delegated: 10n * USDC });
  await till.signed(a.address);
  assert.equal(w.holds(a.address), 2n * USDC - 400_000n);
  assert.equal(w.user(a.address).charges, n + 1n);
  assert.equal(await why(till, a, 1000n), 'ok');
  assert.deepEqual(problems, []);
});
test('revoked in a wallet app, taken over by another app, or ended: the same, and a new approval pays it', async () => {
  const { w, till } = await shop();
  const other = wallet().address;
  for (const how of ['revoke', 'other', 'end'] as const) {
    const a = await w.person(20n * USDC);
    await w.allow(a, 10n * USDC);
    await spend(till, a, 100_000n);
    if (how === 'revoke') await w.ok([revoke(a.address, w.usdcOf(a.address))], [a]);
    if (how === 'other') w.tokens(w.usdcOf(a.address), w.usdc, a.address, 20n * USDC, undefined, { delegate: other, delegated: 20n * USDC });
    if (how === 'end') { w.pass(1n); await w.ok([w.p.endAll(a.address)], [a]); }
    await till.settle('all');
    assert.equal(w.holds(a.address), 20n * USDC, how);
    assert.equal(till.owes(a.address), how === 'end' ? 'limit' : 'approval', how);
    assert.equal(await why(till, a, 1000n), 'owes');
    if (how === 'end') { w.pass(1n); await w.allow(a, 1n * USDC); } else await w.ok([w.p.renew(a.address)], [a]);
    await till.signed(a.address);
    assert.equal(w.holds(a.address), 20n * USDC - 100_000n, how);
    assert.equal(till.owes(a.address), null, how);
  }
});
test('one wallet that does not pay never holds up the others in the same transaction', async () => {
  const { w, till, problems } = await shop();
  const people = [];
  for (let i = 0; i < 4; i++) { const p = await w.person(5n * USDC); await w.allow(p, 5n * USDC); await spend(till, p, 50_000n); people.push(p); }
  w.tokens(w.usdcOf(people[1]!.address), w.usdc, people[1]!.address, 0n);
  await till.settle('all');
  assert.deepEqual(people.map((p) => w.holds(p.address)), [4_950_000n, 0n, 4_950_000n, 4_950_000n]);
  assert.deepEqual(problems, []);
});
test('a wallet that has not paid yet can only owe a little, and what is open is charged early', async () => {
  const { w, till } = await shop({ mostOpen: 1_000_000n, firstOpen: 100_000n });
  const a = await w.person(20n * USDC);
  await w.allow(a, 10n * USDC);
  assert.equal(await why(till, a, 100_001n), 'new');
  const h = await till.hold(a.address, 60_000n);
  assert.equal(await why(till, a, 60_000n), 'many', 'two at once are more than a new wallet may owe');
  till.finish(h, use(a.address, 60_000n));
  // More than half is open: the next round charges it although its time has not come.
  await till.settle();
  assert.equal(w.holds(a.address), 20n * USDC - 60_000n);
  assert.equal(till.ceiling(a.address), 100_000n);
  await spend(till, a, 90_000n);
  // And without waiting for a round, when the next question comes first.
  assert.equal(await why(till, a, 90_000n), 'ok');
  assert.equal(w.holds(a.address), 20n * USDC - 150_000n);
  assert.equal(till.ceiling(a.address), 1_000_000n, 'it has paid as much as it could have owed');
  assert.equal(await why(till, a, 900_000n), 'ok');
  assert.equal(await why(till, a, 1_000_001n), 'big');
  // Somebody who takes everything out after each question gets exactly one small loss out of us.
  const thief = await w.person(1n * USDC);
  await w.allow(thief, 1n * USDC);
  let got = 0n;
  for (let i = 0; i < 20; i++) {
    try { await spend(till, thief, 40_000n); got += 40_000n; } catch (e) { assert.ok(e instanceof NeedMoney); break; }
    if (i === 0) w.tokens(w.usdcOf(thief.address), w.usdc, thief.address, 0n, undefined, { delegate: w.p.user(thief.address), delegated: USDC });
  }
  await till.settle('all');
  assert.ok(got <= 100_000n);
  assert.equal(till.owes(thief.address), 'usdc');
});

// ---- Makers whose account cannot be paid

test('a maker whose account is closed, frozen or handed over blocks nobody, and the part stays with the person', async () => {
  const t = await shop();
  const { w, till, db } = t;
  const [good, closed, frozen, gave] = [await w.person(0n), await w.person(0n), await w.person(0n), await w.person(0n)];
  let parent: string | undefined;
  const line: [string, string, bigint][] = [];
  for (const [i, m] of [good, closed, frozen, gave].entries()) { parent = await w.makeAi(m!, `step-${i}`, 10_000n * BigInt(i + 1), parent); line.push([`step-${i}`, m!.address, 10_000n * BigInt(i + 1)]); }
  known(t, 'step-3', line);
  const a = await w.person(5n * USDC);
  await w.allow(a, 5n * USDC);
  const other = wallet().address;
  w.put(w.usdcOf(closed.address), new Uint8Array(0), '11111111111111111111111111111111', 0n);
  w.tokens(w.usdcOf(frozen.address), w.usdc, frozen.address, 0n, undefined, { frozen: true });
  w.tokens(w.usdcOf(gave.address), w.usdc, other, 0n);
  const u = await spend(till, a, 7_000n, { ai: 'step-3', version: 1, makers: 100_000n });
  await till.settle('all');
  assert.equal(w.holds(a.address), 5n * USDC - 17_000n);
  assert.equal(w.holds(good.address), 10_000n);
  assert.equal(w.tokenAmount(w.usdcOf(gave.address)), 0n, 'nothing goes to whoever has the account now');
  assert.equal((db.prepare('SELECT taken FROM uses WHERE id = ?').get(u.id) as { taken: number }).taken, 17_000);
  assert.deepEqual((db.prepare('SELECT paid FROM payments ORDER BY n').all() as { paid: number }[]).map((x) => x.paid), [1, 0, 0, 0]);
  // The one who closed it makes it again and is paid from then on.
  await w.ok([makeTokenAccount(closed.address, closed.address, w.usdc)], [closed]);
  await spend(till, a, 7_000n, { ai: 'step-3', version: 1, makers: 100_000n });
  await till.settle('all');
  assert.equal(w.holds(closed.address), 20_000n);
  w.check([]);
});
