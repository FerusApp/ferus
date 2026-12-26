import assert from 'node:assert/strict';
import { test } from 'node:test';
import { concat, readPaid, revoke, SYSTEM, TOKEN, TOKEN_2022, u64, u8, type Instruction, type Signer } from 'ferus-sdk/chain';
import { anyHash, DAY, USDC, wallet, World } from './world.ts';

const eq = assert.equal;
const swap = (ix: Instruction, i: number, address: string): Instruction => ({ ...ix, accounts: ix.accounts.map((a, k) => (k === i ? { ...a, address } : a)) });

async function stage(price = 4n * USDC, usdc = 50n * USDC) {
  const w = await new World().start();
  const m = await w.person(0n);
  const n = await w.person(0n);
  const a = await w.person(usdc);
  const v1 = await w.makeAi(m, 'base', price / 4n);
  const v2 = await w.makeAi(n, 'worker', price - price / 4n, v1);
  return { w, m, n, a, v1, v2 };
}
async function post(w: World, a: Signer, version: string, most: bigint, hires = 0, time = 1000n): Promise<string> {
  const nonce = w.user(a.address).nonce;
  await w.ok([w.p.postJob(a.address, { nonce, version, most, deadline: w.now + time, hires, spec: anyHash() })], [a]);
  return w.p.job(a.address, nonce);
}
const passIx = (w: World, job: string, a: Signer, running = 0n, by = w.settler) => w.p.passJob(by.address, { job, wallet: a.address, running, result: anyHash() });
const pass = (w: World, job: string, a: Signer, running = 0n, by = w.settler) => w.send([passIx(w, job, a, running, by)], [by]);
/** Pays parts of a job, all of them when none are named. */
function payIx(w: World, job: string, by: Signer, parts?: number[], running = true) {
  const j = w.job(job);
  return w.p.payJob(by.address, {
    job, wallet: j.wallet, payer: j.payer, running, serviceUsdc: w.config().serviceUsdc,
    parts: (parts ?? j.parts.map((_, i) => i)).map((index) => { const version = j.parts[index]!.version; return { index, version, line: w.versionOf(version).line.map((l) => l.account) }; }),
  });
}
const pay = (w: World, job: string, by = w.settler, parts?: number[], running = true) => w.send([payIx(w, job, by, parts, running)], [by]);
const end = (w: World, job: string, by: Signer) => { const j = w.job(job); return w.send([w.p.endJob(by.address, { job, wallet: j.wallet, payer: j.payer })], [by]); };

test('while a worker works the USDC stays in the wallet, and a pass pays the worker and its family from there', async () => {
  const { w, m, n, a, v2 } = await stage();
  const job = await post(w, a, v2, 6n * USDC);
  eq(w.holds(a.address), 50n * USDC);
  eq(w.user(a.address).jobs, 6n * USDC);
  eq(w.purse(a.address).delegated, 6n * USDC);
  w.check();
  eq(await pay(w, job), 127);
  const sol = w.lamports(a.address);
  // Written down and paid in one transaction.
  eq(await w.send([passIx(w, job, a, USDC), payIx(w, job, w.settler)], [w.settler]), null);
  eq(w.holds(m.address), USDC);
  eq(w.holds(n.address), 3n * USDC);
  eq(w.holds(a.address), 45n * USDC);
  eq(w.holds(w.service.address) + w.tokenAmount(w.p.burnPot), USDC);
  eq(readPaid(w.lastReturn).total, 5n * USDC);
  assert.ok(w.gone(job));
  assert.ok(w.lamports(a.address) > sol, 'the rent is back');
  eq(w.user(a.address).jobs, 0n);
  eq(await pass(w, job, a), 102);
  w.check();
});

test('a job that does not pass takes nothing at all', async () => {
  const { w, m, n, a, v2 } = await stage();
  const job = await post(w, a, v2, 6n * USDC);
  eq(await end(w, job, w.settler), null);
  assert.ok(w.gone(job));
  eq(w.holds(a.address), 50n * USDC);
  eq(w.holds(m.address) + w.holds(n.address), 0n);
  eq(w.user(a.address).jobs, 0n);
  eq(await pass(w, job, a), 102);
  w.check();
});

test('the person can cancel until the pass is written, and that counts at once', async () => {
  const { w, n, a, v2 } = await stage();
  const job = await post(w, a, v2, 6n * USDC);
  eq(await end(w, job, n), 105);
  eq(await end(w, job, a), null);
  eq(w.purse(a.address).delegate, null);
  eq(await pass(w, job, a), 102);
  // Ended with everything else.
  const two = await post(w, a, v2, 6n * USDC);
  await w.ok([w.p.endAll(a.address)], [a]);
  eq(await pass(w, two, a), 137);
  // Approved anew for something else: the old job stays cancelled.
  await w.allow(a, 20n * USDC);
  eq(await pass(w, two, a), 137);
  eq(await end(w, two, w.settler), null);
  // Taken back in a wallet app.
  const three = await post(w, a, v2, 6n * USDC);
  await w.ok([revoke(a.address, w.usdcOf(a.address))], [a]);
  eq(await pass(w, three, a), 113);
  // After the pass it is too late to cancel.
  await w.ok([w.p.renew(a.address)], [a]);
  eq(await pass(w, three, a), null);
  eq(await end(w, three, a), 127);
  eq(w.holds(a.address), 50n * USDC);
  w.check();
});

test('a job is charged once, never above its most, only to its own workers', async () => {
  const { w, m, n, a, v1, v2 } = await stage();
  await w.root();
  await w.allow(a, 20n * USDC);
  const job = await post(w, a, v2, 6n * USDC);
  eq(await pass(w, job, a, 2n * USDC + 1n), 120);
  for (const s of [a, n, w.owner]) eq(await pass(w, job, a, 0n, s), 105);
  eq(await w.send([w.p.addPart(w.settler.address, job, v1)], [w.settler]), 128);
  eq(await pass(w, job, a, 2n * USDC), null);
  eq(await pass(w, job, a, 2n * USDC), 127);
  for (const s of [n, w.owner]) eq(await pay(w, job, s), 105);
  const j = w.job(job), base = { job, wallet: a.address, payer: a.address, running: false, serviceUsdc: w.config().serviceUsdc };
  const line = (...x: Signer[]) => x.map((s) => w.usdcOf(s.address));
  const go = (parts: { index: number; version: string; line: string[] }[], over = {}) => w.send([w.p.payJob(w.settler.address, { ...base, ...over, parts })], [w.settler]);
  eq(await go([{ index: 0, version: v1, line: line(m) }]), 104);
  eq(await go([{ index: 0, version: v2, line: line(n, m) }]), 119);
  eq(await go([{ index: 0, version: v2, line: line(m, w.settler) }]), 119);
  eq(await go([{ index: 1, version: v2, line: line(m, n) }]), 127);
  eq(await go([{ index: 0, version: v2, line: line(m, n) }, { index: 0, version: v2, line: line(m, n) }]), 127);
  eq(await go([{ index: 0, version: v2, line: line(m, n) }], { payer: n.address }), 104);
  eq(await go([{ index: 0, version: v2, line: line(m, n) }], { running: true, serviceUsdc: w.usdcOf(n.address) }), 119);
  eq(await go([]), 129);
  // In two steps: each part once.
  eq(await pay(w, job, w.settler, [0], false), null);
  eq(w.job(job).most, 2n * USDC);
  eq(await pay(w, job, w.settler, [0], false), 127);
  eq(await pay(w, job, w.settler, [0], true), 127);
  w.check();
  eq(await pay(w, job, w.settler, [], true), null);
  assert.ok(w.gone(job));
  eq(w.holds(a.address), 44n * USDC);
  // The limit for uses was not touched.
  eq(w.user(a.address).used, 0n);
  eq(w.purse(a.address).delegated, 20n * USDC);
  eq(j.status, 'passed');
  w.check();
});

test('a passed job with an empty wallet waits, and is paid later by the approval or by the person', async () => {
  for (const how of ['approval', 'person', 'person after ending everything'] as const) {
    const { w, m, n, a, v2 } = await stage();
    const job = await post(w, a, v2, 6n * USDC);
    const t = w.purse(a.address);
    const put = (amount: bigint) => w.tokens(w.usdcOf(a.address), w.usdc, a.address, amount, TOKEN, { delegate: t.delegate!, delegated: t.delegated });
    put(5n * USDC - 1n);
    // Pass and payment together fail together, down to the first maker. The pass alone can be written.
    eq(await w.send([passIx(w, job, a, USDC), payIx(w, job, w.settler)], [w.settler]), 110);
    eq(w.job(job).status, 'open');
    eq(w.holds(m.address), 0n);
    eq(await pass(w, job, a, USDC), null);
    eq(w.user(a.address).jobs, 5n * USDC);
    eq(await pay(w, job), 110);
    eq(w.holds(m.address) + w.holds(n.address), 0n);
    put(9n * USDC);
    if (how === 'person after ending everything') {
      w.pass(1n);
      await w.ok([w.p.endAll(a.address)], [a]);
      assert.ok(w.gone(w.p.user(a.address)));
      eq(await pay(w, job), 137);
    }
    eq(await pay(w, job, how === 'approval' ? w.settler : a), null, how);
    eq(w.holds(a.address), 4n * USDC);
    eq(w.holds(m.address), USDC);
    eq(w.holds(n.address), 3n * USDC);
    assert.ok(w.gone(job));
    w.check();
  }
});

test('a lead worker hires others inside the most and the number that was signed', async () => {
  const { w, m, n, a, v1, v2 } = await stage(2n * USDC);
  const job = await post(w, a, v2, 6n * USDC, 2);
  eq(await w.send([w.p.addPart(n.address, job, v1)], [n]), 105);
  eq(await w.send([w.p.addPart(w.settler.address, job, v1)], [w.settler]), null);
  eq(await w.send([w.p.addPart(w.settler.address, job, v2)], [w.settler]), null);
  eq(await w.send([w.p.addPart(w.settler.address, job, v1)], [w.settler]), 128);
  eq(await w.send([passIx(w, job, a, USDC), payIx(w, job, w.settler)], [w.settler]), null);
  assert.ok(w.gone(job));
  eq(w.holds(m.address), 1_500_000n);
  eq(w.holds(n.address), 3_000_000n);
  eq(w.holds(a.address), 50n * USDC - 5_500_000n);
  w.check();
  // Hiring above the most.
  const job2 = await post(w, a, v2, 3n * USDC, 3);
  eq(await w.send([w.p.addPart(w.settler.address, job2, v2)], [w.settler]), 120);
  eq(await w.send([w.p.addPart(w.settler.address, job2, v1)], [w.settler]), null);
  eq(await end(w, job2, w.settler), null);
  eq(w.holds(m.address), 1_500_000n);
  w.check();
});

test('two parts that want the same USDC: one is paid, the other fails cleanly, and prizes come first', async () => {
  const { w, a, v2 } = await stage(4n * USDC, 10n * USDC);
  await w.root();
  await w.allow(a, 8n * USDC);
  const nonce = w.user(a.address).nonce;
  const b = w.p.bounty(a.address, nonce);
  await w.ok([w.p.postBounty(a.address, { nonce, prize: 5n * USDC, deadline: w.now + 1000n, spec: anyHash() })], [a]);
  const job = await post(w, a, v2, 5n * USDC);
  eq(w.purse(a.address).delegated, 18n * USDC);
  w.check();
  // All ten USDC are set aside for the prize and the job, so a use cannot take any of it, although the limit is open.
  eq(await w.charge(a.address, 1n), 110);
  // The job can take its own part and nothing of the prize.
  const two = await post(w, a, v2, 5n * USDC);
  eq(await w.send([passIx(w, job, a, USDC), payIx(w, job, w.settler)], [w.settler]), null);
  eq(w.holds(a.address), 5n * USDC);
  eq(await w.send([passIx(w, two, a, 0n), payIx(w, two, w.settler)], [w.settler]), 110);
  eq(await pass(w, two, a), null);
  eq(await pay(w, two), 110);
  // The prize is still whole and can be paid.
  await w.ok([w.p.nameWinner(w.settler.address, b, 'worker', anyHash())], [w.settler]);
  w.pass(DAY);
  const winner = w.bounty(b).winner;
  eq(await w.send([w.p.payBounty(b, winner, a.address)], [w.owner]), null);
  assert.ok(w.gone(b));
  eq(w.holds(a.address), 0n);
  w.check();
  // The limit for uses is still what the person signed, nothing of it went into the prize.
  eq(w.user(a.address).used, 0n);
  // One USDC the second job did not need is still approved and can be used by nobody, until the next signature.
  eq(w.purse(a.address).delegated, 8n * USDC + 4n * USDC + USDC);
  await w.ok([w.p.renew(a.address)], [a]);
  eq(w.purse(a.address).delegated, 8n * USDC + 4n * USDC);
});

test('after the deadline a job can only be ended, by anybody', async () => {
  const { w, n, a, v2 } = await stage();
  const job = await post(w, a, v2, 6n * USDC);
  w.pass(1001n);
  eq(await pass(w, job, a), 126);
  eq(await end(w, job, n), null);
  assert.ok(w.gone(job));
  eq(w.user(a.address).jobs, 0n);
  // What is approved too much goes with the next signature.
  eq(w.purse(a.address).delegated, 6n * USDC);
  await w.ok([w.p.renew(a.address)], [a]);
  eq(w.purse(a.address).delegate, null);
  w.check();
});

test('jobs count against the ceiling per hour, unless the person pays', async () => {
  const w = await new World().start({ hourLimit: 3n * USDC });
  const n = await w.person(0n);
  const a = await w.person();
  const v = await w.makeAi(n, 'worker', 2n * USDC);
  const job = await post(w, a, v, 5n * USDC);
  eq(await pass(w, job, a, 2n * USDC), null);
  eq(await pay(w, job), 116);
  eq(await pay(w, job, a), null);
  eq(w.holds(n.address), 2n * USDC);
  w.check();
});

test('wrong times and amounts of a job are refused', async () => {
  const { w, a, v2 } = await stage();
  const x = { nonce: w.user(a.address).nonce, version: v2, most: 6n * USDC, deadline: w.now + 100n, hires: 0, spec: anyHash() };
  const go = (over: Partial<typeof x>) => w.send([w.p.postJob(a.address, { ...x, ...over })], [a]);
  eq(await go({ most: 0n }), 100);
  eq(await go({ most: 4n * USDC - 1n }), 120);
  eq(await go({ deadline: w.now }), 100);
  eq(await go({ deadline: w.now + 93n * DAY }), 100);
  eq(await go({ hires: 6 }), 128);
  eq(await go({ nonce: x.nonce + 1n }), 104);
  eq(await go({}), null);
  w.check();
});

test('a plan is approved as a whole, every run is a job of its own inside it', async () => {
  const { w, n, a, v2 } = await stage(2n * USDC);
  const nonce = w.user(a.address).nonce;
  const plan = w.p.plan(a.address, nonce);
  const x = { nonce, version: v2, most: 3n * USDC, runs: 3n, gap: 7n * DAY, first: w.now + DAY, runTime: DAY, hires: 0, spec: anyHash() };
  await w.ok([w.p.postPlan(a.address, x)], [a]);
  eq(w.user(a.address).plans, 9n * USDC);
  eq(w.purse(a.address).delegated, 9n * USDC);
  eq(w.holds(a.address), 50n * USDC);
  const run = (by = w.settler) => w.send([w.p.runPlan(by.address, { plan, wallet: a.address, jobNonce: w.user(a.address).nonce, version: v2 })], [by]);
  eq(await run(), 125);
  w.pass(DAY);
  eq(await run(n), 105);
  eq(await run(), null);
  eq(w.user(a.address).plans, 6n * USDC);
  eq(w.user(a.address).jobs, 3n * USDC);
  w.check();
  eq(await run(), 125);
  const job1 = w.p.job(a.address, nonce + 1n);
  eq(w.job(job1).payer, w.settler.address);
  eq(await w.send([passIx(w, job1, a, 100n), payIx(w, job1, w.settler)], [w.settler]), null);
  eq(w.holds(a.address), 48n * USDC - 100n);
  // Three weeks of silence are not made up for all at once.
  w.pass(22n * DAY);
  eq(await run(), null);
  eq(await run(), 125);
  eq(await end(w, w.p.job(a.address, nonce + 2n), w.settler), null);
  eq(w.holds(a.address), 48n * USDC - 100n);
  eq(await w.send([w.p.endPlan(n.address, plan, a.address)], [n]), 105);
  eq(await w.send([w.p.endPlan(a.address, plan)], [a]), null);
  eq(w.purse(a.address).delegate, null);
  w.pass(7n * DAY);
  assert.notEqual(await run(), null);
  w.check();
});

test('a plan ends after its runs or with everything else, and refuses what does not fit', async () => {
  const { w, n, a, v2 } = await stage(2n * USDC);
  const nonce = w.user(a.address).nonce;
  const x = { nonce, version: v2, most: 3n * USDC, runs: 1n, gap: 3600n, first: 0n, runTime: 60n, hires: 0, spec: anyHash() };
  for (const bad of [{ runs: 0n }, { runs: 1001n }, { gap: 3599n }, { most: USDC }, { runTime: 0n }, { hires: 6 }, { first: w.now + 100n * DAY }])
    eq(await w.send([w.p.postPlan(a.address, { ...x, ...bad })], [a]), 100);
  await w.ok([w.p.postPlan(a.address, x)], [a]);
  const plan = w.p.plan(a.address, nonce);
  const run = (p = plan) => w.send([w.p.runPlan(w.settler.address, { plan: p, wallet: a.address, jobNonce: w.user(a.address).nonce, version: v2 })], [w.settler]);
  eq(await run(), null);
  w.pass(DAY);
  eq(await run(), 129);
  // Finished: anybody can tidy it up, and the rent goes to the person.
  const sol = w.lamports(a.address);
  eq(await w.send([w.p.endPlan(n.address, plan, a.address)], [n]), null);
  assert.ok(w.lamports(a.address) > sol);
  const second = w.user(a.address).nonce;
  await w.ok([w.p.postPlan(a.address, { ...x, nonce: second, runs: 5n })], [a]);
  await w.ok([w.p.endAll(a.address)], [a]);
  await w.allow(a, 40n * USDC);
  eq(await run(w.p.plan(a.address, second)), 137);
  eq(await w.send([w.p.endPlan(a.address, w.p.plan(a.address, second))], [a]), null);
  eq(w.purse(a.address).delegated, 40n * USDC);
  w.check();
});

async function bountyStage(prize = 20n * USDC) {
  const x = await stage();
  const { w, a } = x;
  const nonce = w.user(a.address).nonce;
  const b = w.p.bounty(a.address, nonce);
  await w.ok([w.p.postBounty(a.address, { nonce, prize, deadline: w.now + 1000n, spec: anyHash() })], [a]);
  const put = (amount: bigint, over?: { delegate: string; delegated: bigint }) => w.tokens(w.usdcOf(a.address), w.usdc, a.address, amount, TOKEN, over ?? { delegate: w.p.user(a.address), delegated: prize });
  return {
    ...x, b, prize, put,
    name: (by = w.settler) => w.send([w.p.nameWinner(by.address, b, 'worker', anyHash())], [by]),
    pay: (to: Signer = x.n) => w.send([w.p.payBounty(b, to.address, a.address)], [w.owner]),
    payMyself: (to: Signer = x.n) => w.send([w.p.payBounty(b, to.address, a.address, true)], [a]),
    another: () => w.send([w.p.postBounty(a.address, { nonce: w.user(a.address).nonce, prize: USDC, deadline: w.now + 1000n, spec: anyHash() })], [a]),
  };
}

test('a prize stays in the wallet until the waiting time is over, then goes straight to the winner', async () => {
  const { w, m, n, a, b, name, pay } = await bountyStage();
  eq(w.holds(a.address), 50n * USDC);
  eq(w.purse(a.address).delegated, 20n * USDC);
  eq(await name(n), 105);
  eq(await pay(), 127);
  eq(await name(), null);
  eq(await name(), 127);
  eq(await pay(), 125);
  w.pass(DAY);
  eq(await w.send([w.p.endBounty(a.address, b)], [a]), 127);
  // Another maker, or another account, in the place of the winner.
  eq(await pay(m), 119);
  eq(await w.send([swap(w.p.payBounty(b, n.address, a.address), 6, w.usdcOf(w.settler.address))], [w.owner]), 119);
  eq(await pay(), null);
  eq(w.holds(n.address), 20n * USDC);
  eq(w.holds(a.address), 30n * USDC);
  assert.ok(w.gone(b));
  eq(await pay(), 102);
  eq(w.user(a.address).bounties, 0n);
  eq(w.user(a.address).bountiesOpen, 0);
  w.check();
});

test('a wallet that empties itself before the winner is paid owes the prize in public, and pays it later once', async () => {
  for (const how of ['by approval', 'by signature', 'by signature after ending everything'] as const) {
    const { w, n, a, b, put, name, pay, payMyself, another } = await bountyStage();
    await name();
    put(20n * USDC - 1n);
    w.pass(DAY);
    eq(await pay(), null, how);
    eq(w.bounty(b).unpaid, true);
    eq(w.user(a.address).unpaid, 1);
    eq(w.holds(n.address), 0n);
    // Pressing again changes nothing, and it counts once.
    eq(await pay(), null);
    eq(w.user(a.address).unpaid, 1);
    eq(await another(), 138);
    w.check();
    if (how === 'by signature after ending everything') {
      await w.ok([w.p.endAll(a.address)], [a]);
      assert.equal(w.gone(w.p.user(a.address)), false, 'the debt cannot be closed away');
      eq(await another(), 138);
      put(60n * USDC, { delegate: SYSTEM, delegated: 0n });
      eq(await pay(), null);
      eq(w.holds(n.address), 0n);
    } else put(60n * USDC);
    eq(await (how === 'by approval' ? pay() : payMyself()), null, how);
    eq(w.holds(n.address), 20n * USDC);
    eq(w.holds(a.address), 40n * USDC);
    assert.ok(w.gone(b));
    eq(w.user(a.address).unpaid, 0);
    assert.notEqual(await payMyself(), null);
    eq(await another(), null);
    w.check();
  }
});

test('a covered prize cannot be made to look unpaid by somebody else', async () => {
  const { w, n, a, b, name, pay } = await bountyStage();
  await name();
  w.pass(DAY);
  const poor = await w.person(0n);
  const ix = w.p.payBounty(b, n.address, a.address);
  eq(await w.send([swap(ix, 3, w.usdcOf(poor.address))], [w.owner]), 104);
  eq(await w.send([swap(ix, 2, w.p.user(poor.address))], [w.owner]), 104);
  eq(await w.send([swap(swap(ix, 2, w.p.user(poor.address)), 3, w.usdcOf(poor.address))], [w.owner]), 104);
  // An account of the winner that is not in order is not the debt of the other side.
  w.tokens(w.usdcOf(n.address), w.usdc, poor.address, 0n);
  eq(await pay(), 119);
  w.put(w.usdcOf(n.address), new Uint8Array(0), SYSTEM, 0n);
  eq(await pay(), 109);
  eq(w.user(a.address).unpaid, 0);
  w.tokens(w.usdcOf(n.address), w.usdc, n.address, 0n);
  // While paused nothing is taken and nothing is written down.
  await w.ok([w.p.set(w.owner.address, 'paused', 1n)], [w.owner]);
  eq(await pay(), 107);
  await w.ok([w.p.set(w.owner.address, 'paused', 0n)], [w.owner]);
  eq(await pay(), null);
  eq(w.holds(n.address), 20n * USDC);
});

test('the owner can turn a winner down, also an unpaid one, and a bounty without a winner ends after its deadline', async () => {
  const { w, n, a, b, put, name, pay } = await bountyStage();
  await name();
  eq(await w.send([w.p.dropWinner(w.settler.address, b, a.address)], [w.settler]), 105);
  put(0n);
  w.pass(DAY - 1n);
  w.pass(1n);
  eq(await pay(), null);
  eq(w.user(a.address).unpaid, 1);
  eq(await w.send([w.p.dropWinner(w.owner.address, b, a.address)], [w.owner]), null);
  eq(w.user(a.address).unpaid, 0);
  eq(w.bounty(b).status, 'open');
  eq(await pay(), 127);
  eq(await name(), 126);
  put(50n * USDC);
  eq(await w.send([w.p.endBounty(n.address, b, a.address)], [n]), null);
  assert.ok(w.gone(b));
  eq(w.user(a.address).bounties, 0n);
  w.check();
  const two = await bountyStage();
  eq(await two.w.send([two.w.p.endBounty(two.a.address, two.b)], [two.a]), 125);
  two.w.pass(1001n);
  eq(await two.w.send([two.w.p.endBounty(two.a.address, two.b)], [two.a]), null);
  eq(two.w.purse(two.a.address).delegate, null);
  two.w.check();
});

test('a bounty needs its prize in the wallet when it is set, and can be covered again after everything was ended', async () => {
  const { w, a, b, put, another } = await bountyStage();
  put(20n * USDC);
  // The first prize already needs all of it.
  eq(await another(), 110);
  await w.ok([w.p.endAll(a.address)], [a]);
  eq(w.user(a.address).bounties, 0n);
  assert.notEqual(w.bounty(b).era, w.user(a.address).era);
  w.check();
  const thief = await w.person();
  eq(await w.send([w.p.coverBounty(thief.address, b)], [thief]), 105);
  eq(await w.send([w.p.coverBounty(a.address, b)], [a]), null);
  eq(w.user(a.address).bounties, 20n * USDC);
  eq(w.purse(a.address).delegated, 20n * USDC);
  // Twice changes nothing.
  eq(await w.send([w.p.coverBounty(a.address, b)], [a]), null);
  eq(w.user(a.address).bounties, 20n * USDC);
  w.check();
});

test('a job for a plain open model pays no maker, and it can still hire', async () => {
  const { w, n, a, v2 } = await stage(2n * USDC);
  const job = await post(w, a, SYSTEM, 6n * USDC, 1);
  eq(w.job(job).parts.length, 0);
  eq(await w.send([w.p.addPart(w.settler.address, job, SYSTEM)], [w.settler]), 102);
  eq(await w.send([w.p.addPart(w.settler.address, job, v2)], [w.settler]), null);
  eq(await w.send([passIx(w, job, a, USDC), payIx(w, job, w.settler)], [w.settler]), null);
  eq(w.holds(a.address), 47n * USDC);
  eq(w.holds(n.address), 1_500_000n);
  const plain = await post(w, a, SYSTEM, 3n * USDC);
  eq(await w.send([passIx(w, plain, a, USDC), payIx(w, plain, w.settler)], [w.settler]), null);
  assert.ok(w.gone(plain));
  eq(w.holds(a.address), 46n * USDC);
  w.check();
});

test('a stolen service account can take what is approved and not a cent more', async () => {
  const w = await new World().start({ hourLimit: 100n * USDC });
  const thief = await w.person(0n);
  const a = await w.person(500n * USDC);
  // The thief opens an AI of their own and names every price.
  const v = await w.makeAi(thief, 'mine', 1000n * USDC);
  const small = await w.makeAi(thief, 'small', USDC);
  await w.root();
  await w.allow(a, 10n * USDC);
  const job = await post(w, a, small, 7n * USDC, 5);
  eq(await w.charge(a.address, 0n, [{ version: v, uses: 1 }]), 111);
  eq(await w.charge(a.address, 0n, [{ version: small, uses: 11 }]), 111);
  eq(await w.charge(a.address, 0n, [{ version: small, uses: 10 }]), null);
  for (let i = 0; i < 5; i++) eq(await w.send([w.p.addPart(w.settler.address, job, small)], [w.settler]), null);
  eq(await w.send([passIx(w, job, a, USDC), payIx(w, job, w.settler)], [w.settler]), null);
  eq(w.holds(a.address), 483n * USDC);
  eq(w.holds(thief.address), 16n * USDC);
  eq(await w.charge(a.address, 1n), 111);
  w.check();
});

async function burnStage(program = TOKEN_2022) {
  const w = new World();
  if (program === TOKEN) { w.ferusProgram = TOKEN; w.mint(w.ferus, 6, TOKEN); }
  await w.start({ burnPart: 5000n });
  const a = await w.person();
  await w.root();
  await w.allow(a, 20n * USDC);
  eq(await w.charge(a.address, 10n * USDC, [], 5), null);
  const k = await w.person(0n);
  // Somebody who sells $FERUS for USDC, in place of an exchange.
  const seller = await w.person(0n);
  w.tokens(w.ferusOf(seller.address), w.ferus, seller.address, 1_000_000n * USDC, program);
  return { w, a, k, seller };
}
const move = (from: string, mint: string, to: string, owner: string, amount: bigint, program: string): Instruction => ({
  program, accounts: [{ address: from, writable: true }, { address: mint }, { address: to, writable: true }, { address: owner, signer: true }], data: concat(u8(12), u64(amount), u8(6)),
});

for (const program of [TOKEN_2022, TOKEN]) {
  test(`the burn part buys $FERUS and destroys it in one transaction (${program === TOKEN ? 'older' : 'newer'} token program)`, async () => {
    const { w, k, seller } = await burnStage(program);
    const open = (n = 2n * USDC, floor = 500n * USDC) => w.p.openBurn(k.address, w.usdcOf(k.address), n, floor);
    eq(await w.send([open()], [k]), 130);
    await w.setToken(1n);
    eq(await w.send([open()], [k]), 130);
    await w.ok([w.p.set(w.owner.address, 'keeper', k.address), w.p.set(w.owner.address, 'burnMax', 3n * USDC), w.p.set(w.owner.address, 'burnGap', 600n)], [w.owner]);
    const buy = (got: bigint, paid = 2n * USDC) => [
      move(w.usdcOf(k.address), w.usdc, w.usdcOf(seller.address), k.address, paid, TOKEN),
      move(w.ferusOf(seller.address), w.ferus, w.p.burnBox(w.ferus), seller.address, got, program),
    ];
    const close = w.p.closeBurn(k.address, w.ferus, program);
    eq(await w.send([open()], [k]), 133);
    eq(await w.send([open(), ...buy(600n * USDC)], [k, seller]), 133);
    eq(await w.send([open(), ...buy(499n * USDC), close], [k, seller]), 134);
    eq(await w.send([swap(open(), 3, w.usdcOf(seller.address)), ...buy(600n * USDC), close], [k, seller]), 104);
    eq(await w.send([open(3n * USDC + 1n), ...buy(600n * USDC), close], [k, seller]), 100);
    eq(await w.send([open(), open(), ...buy(600n * USDC), close], [k, seller]), 133);
    eq(await w.send([close], [k]), 129);
    const supply = w.supply(w.ferus);
    eq(await w.send([open(), ...buy(600n * USDC), close], [k, seller]), null);
    eq(w.supply(w.ferus), supply - 600n * USDC);
    eq(w.tokenAmount(w.p.burnBox(w.ferus)), 0n);
    eq(w.tokenAmount(w.p.burnPot), 3n * USDC);
    eq(w.pots().burnedUsdc, 2n * USDC);
    eq(w.pots().burnedTokens, 600n * USDC);
    w.check();
    eq(await w.send([open(), ...buy(600n * USDC), close], [k, seller]), 125);
    w.pass(600n);
    eq(await w.send([w.p.openBurn(w.settler.address, w.usdcOf(k.address), USDC, 1n), close], [w.settler, k]), 105);
    // Switched off again.
    await w.ok([w.p.set(w.owner.address, 'keeper', SYSTEM)], [w.owner]);
    eq(await w.send([open(), ...buy(600n * USDC), close], [k, seller]), 130);
    w.check();
  });
}

test('the most a stolen keeper can take is one run per waiting time', async () => {
  const { w, k } = await burnStage();
  await w.setToken(1n);
  await w.ok([w.p.set(w.owner.address, 'keeper', k.address), w.p.set(w.owner.address, 'burnMax', USDC), w.p.set(w.owner.address, 'burnGap', DAY)], [w.owner]);
  w.tokens(w.p.burnBox(w.ferus), w.ferus, w.p.config, 5n, TOKEN_2022);
  const run = () => w.send([w.p.openBurn(k.address, w.usdcOf(k.address), USDC, 1n), w.p.closeBurn(k.address, w.ferus, TOKEN_2022)], [k]);
  eq(await run(), null);
  w.tokens(w.p.burnBox(w.ferus), w.ferus, w.p.config, 5n, TOKEN_2022);
  eq(await run(), 125);
  eq(w.tokenAmount(w.usdcOf(k.address)), USDC);
  w.check();
});
