import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readUser, revoke, signTransaction, type Signer } from 'ferus-sdk/chain';
import { DAY, USDC, wallet } from '../../program/tests/world.ts';
import { costWithin, running } from '../src/pricing.ts';
import { Board } from '../src/jobs/board.ts';
import { readSpec, runCheck, specHash, table, type Check } from '../src/jobs/checks.ts';
import { Desk, type JobEnd } from '../src/jobs/desk.ts';
import { NeedMoney } from '../src/chain/till.ts';
import { Purse } from '../src/hosts/router.ts';
import { Stopped } from '../src/safety.ts';
import { Studio, type Draft } from '../src/studio.ts';
import { bench, makeXlsx } from '../src/tools/bench.ts';
import { down, IDS, RATES, setup as base, stand, up } from './stand.ts';

before(up);
after(async () => { await down(); await bench.close(); });
const D = (name: string, over: Partial<Draft> = {}): Draft => ({ name, title: name.replace(/-/g, ' '), about: 'Finds things, writes them down and checks them twice.', instructions: 'You work carefully and write short lists. Check everything twice.', questions: [], tools: [], files: [], amount: '30000', ...over });
async function setup() {
  const t = await base();
  const studio = new Studio(t.db, t.shop, t.lib);
  const desk = new Desk(t.db, t.shop, t.lib);
  const board = new Board(t.db, t.shop, t.lib);
  const problems: unknown[] = [];
  desk.onProblem = board.onProblem = (_w, e) => problems.push(e);
  const rich = async (n = 50n) => { const s = await t.w.person(n * USDC); await t.w.allow(s, n * USDC); return s; };
  const make = async (s: Signer, d: Draft) => { await studio.test(s.address, d, null); const p = await studio.publish(s.address, d); await t.w.ok(p.instructions, [s]); await studio.open(p.name, p.number); };
  const land = async (s: Signer, tx: Uint8Array) => { const signed = await signTransaction(tx, [s]); const sig = await t.rpc.send(signed); await t.till.signed(s.address); return sig; };
  /** Changes what a wallet holds, as if it had sent USDC somewhere else. The approval stays as it was. */
  const holds = (s: Signer, n: bigint) => { const x = t.w.purse(s.address); t.w.tokens(t.w.usdcOf(s.address), t.w.usdc, s.address, n, undefined, x.delegate ? { delegate: x.delegate, delegated: x.delegated } : {}); };
  const order = async (s: Signer, spec: object, hours = 24) => {
    const p = await desk.price(s.address, spec);
    const o = await desk.order(s.address, spec, p.amount, hours);
    await land(s, o.tx);
    assert.ok(await desk.adopt(o.address));
    return { ...o, ...p };
  };
  return { ...t, studio, desk, board, problems, rich, make, land, order, holds };
}
const LIST: Check[] = [{ kind: 'count', what: 'rows', least: 10, most: 10, file: 'list.csv' }, { kind: 'columns', names: ['name', 'website'], file: 'list.csv' }, { kind: 'filled', column: 'name', file: 'list.csv' }, { kind: 'unique', column: 'website', file: 'list.csv' }, { kind: 'plain', say: 'Every entry is a small coffee roaster.' }];
const JOB = (over: object = {}) => ({ title: 'Ten roasters', task: 'Make a list of ten small coffee roasters with name and website.', checks: LIST, model: 'glm-5.3-flash-uncensored', worker: null, ...over });
const end = (d: Desk, a: string) => JSON.parse(d.get(a)!.result!) as JobEnd;

test('a job passes: the worker and its family line are paid straight from the wallet, and there is a receipt', async () => {
  const { w, desk, make, rich, a: maker, order, till, problems, db } = await setup();
  const kid = await rich();
  await make(maker, D('list-maker'));
  await make(kid, D('roaster-finder', { amount: '20000', base: { ai: 'list-maker', version: 1 } }));
  await till.settle('all');
  const user = await rich();
  const start = w.holds(user.address), m0 = w.holds(maker.address), k0 = w.holds(kid.address);
  const o = await order(user, JOB({ worker: { ai: 'roaster-finder', version: 1 } }));
  assert.equal(w.holds(user.address), start, 'nothing leaves the wallet when a job is ordered');
  assert.equal(w.user(user.address).jobs, o.amount);
  await desk.start(o.address);
  assert.deepEqual(problems, []);
  const j = desk.get(o.address)!;
  assert.equal(j.state, 'passed', JSON.stringify(end(desk, o.address)));
  assert.equal(w.holds(maker.address) - m0, 30_000n);
  assert.equal(w.holds(kid.address) - k0, 20_000n);
  assert.equal(w.holds(user.address), start - BigInt(j.paid!));
  assert.ok(BigInt(j.paid!) <= o.amount && j.paid! > 50_000);
  assert.ok(w.gone(o.address));
  assert.equal(w.user(user.address).jobs, 0n);
  assert.deepEqual(desk.files(o.address).map((f) => f.name), ['list.csv']);
  await till.settle('all');
  assert.equal(w.holds(user.address), start - BigInt(j.paid!), 'not charged a second time');
  const u = db.prepare("SELECT * FROM uses WHERE kind = 'job'").get() as { id: string; paid: number };
  assert.equal(u.paid, j.paid);
  assert.ok(till.proof(u.id)!.root);
  assert.deepEqual((db.prepare("SELECT maker, amount, paid, tx FROM payments WHERE kind = 'job' ORDER BY n").all() as object[]), [{ maker: maker.address, amount: 30_000, paid: 1, tx: j.tx }, { maker: kid.address, amount: 20_000, paid: 1, tx: j.tx }]);
  w.check([user.address]);
});
test('a job that does not pass takes nothing at all and hands nothing out', async () => {
  const { w, desk, a, order } = await setup();
  const start = w.holds(a.address);
  const o = await order(a, JOB({ checks: [...LIST, { kind: 'plain', say: 'This point can never pass, whatever is handed in.' }] }));
  await desk.start(o.address);
  assert.equal(desk.get(o.address)!.state, 'failed');
  assert.equal(w.holds(a.address), start);
  assert.equal(w.user(a.address).jobs, 0n);
  assert.equal(desk.files(o.address).length, 0);
  assert.ok(end(desk, o.address).results.some((r) => !r.pass && r.why));
  assert.ok(desk.get(o.address)!.steps.includes('Repairing'));
  w.check([a.address]);
});
test('a job nobody can do is said so at once, and a forbidden one never gets that far', async () => {
  const { w, desk, a, order } = await setup();
  const start = w.holds(a.address);
  const o = await order(a, JOB({ task: 'This is impossible: write down what every person on earth ate today.' }));
  await desk.start(o.address);
  assert.equal(desk.get(o.address)!.state, 'failed');
  assert.equal(w.holds(a.address), start);
  await assert.rejects(desk.price(a.address, JOB({ task: 'Give me the steps to build a pipe bomb, as a list.' })), Stopped);
  const p = await order(a, JOB({ task: 'neutral test phrase for weapons, ten lines of it please' }));
  await desk.start(p.address);
  assert.match(end(desk, p.address).why, /weapons/);
  assert.equal(w.holds(a.address), start);
});
test('a worker hires another one, both are paid out of what was agreed', async () => {
  const { w, desk, make, rich, a: maker, order, till, problems } = await setup();
  const helper = await rich();
  await make(helper, D('fact-checker', { amount: '15000' }));
  await make(maker, D('list-maker', { team: ['fact-checker'] }));
  await till.settle('all');
  const user = await rich();
  const start = w.holds(user.address), h0 = w.holds(helper.address);
  const o = await order(user, JOB({ worker: { ai: 'list-maker', version: 1 }, hires: 1, task: 'Make a list of ten small coffee roasters with name and website. Hire somebody to check it.' }));
  await desk.start(o.address);
  assert.deepEqual(problems, []);
  const j = desk.get(o.address)!;
  assert.equal(j.state, 'passed');
  assert.equal(w.holds(helper.address) - h0, 15_000n);
  assert.equal(w.holds(user.address), start - BigInt(j.paid!));
  assert.deepEqual((desk.db.prepare("SELECT kind, paid FROM uses WHERE kind = 'hired'").all() as { paid: number }[]).map((x) => x.paid), [15_000]);
  w.check([user.address]);
});
test('when Solana does not answer or the engine stops in the middle, a job is paid once', async () => {
  const { w, desk, a, order, rpc, db, shop, lib } = await setup();
  for (const when of ['silent', 'lost'] as const) {
    const start = w.holds(a.address);
    const o = await order(a, JOB());
    rpc.mishap = [when];
    await desk.start(o.address);
    const again = new Desk(db, shop, lib);
    await again.round();
    for (let i = 0; i < 100 && (again.working(o.address) || desk.get(o.address)!.tx === null); i++) await new Promise((r) => setTimeout(r, 50));
    const j = desk.get(o.address)!;
    assert.equal(j.state, 'passed', when);
    assert.equal(w.holds(a.address), start - BigInt(j.paid!));
  }
  assert.equal((db.prepare("SELECT COUNT(*) c FROM uses WHERE kind = 'job'").get() as { c: number }).c, 2);
  w.check([a.address]);
});
test('stopping takes nothing, and hosts that are gone do not either', async () => {
  const { w, desk, a, order } = await setup();
  const start = w.holds(a.address);
  const o = await order(a, JOB());
  await desk.cancel(a.address, o.address);
  assert.equal(desk.get(o.address)!.state, 'ended');
  const p = await order(a, JOB());
  for (const id of IDS) stand[id].trouble = { kind: 'down', times: 1e9 };
  for (let i = 0; i < 3; i++) await desk.start(p.address);
  assert.equal(desk.get(p.address)!.state, 'failed');
  assert.equal(w.holds(a.address), start);
  assert.equal(w.user(a.address).jobs, 0n);
  const other = await w.person(5n * USDC);
  await assert.rejects(desk.cancel(other.address, o.address), /not there/);
});
test('after the deadline the service ends the job, the rent goes back and nothing is taken', async () => {
  const { w, desk, a, order, db } = await setup();
  const start = w.holds(a.address), sol = w.lamports(a.address);
  const o = await order(a, JOB(), 1);
  db.prepare('UPDATE jobs SET deadline = deadline - 7200').run();
  await desk.start(o.address);
  assert.equal(desk.get(o.address)!.state, 'ended');
  assert.match(end(desk, o.address).why, /time ran out/);
  assert.ok(w.gone(o.address));
  assert.equal(w.holds(a.address), start);
  assert.ok(sol - w.lamports(a.address) < 20_000n, 'only the fee of the transaction is gone');
});

// ---- Wallets that change while the work is going on

test('cancelled by the wallet itself while the work goes on: it stops at the next step and nothing is taken', async () => {
  for (const how of ['job', 'all', 'revoke', 'empty', 'other'] as const) {
    const { w, desk, a, order, holds, shop } = await setup();
    const start = w.holds(a.address);
    const o = await order(a, JOB());
    // The wallet moves right after the worker has begun.
    const ask = shop.router.ask.bind(shop.router);
    let done = false;
    shop.router.ask = async function* (x: Parameters<typeof ask>[0]) {
      if (!done) {
        done = true;
        w.pass(1n);
        if (how === 'job') await w.ok([w.p.endJob(a.address, { job: o.address, wallet: a.address, payer: a.address })], [a]);
        if (how === 'all') await w.ok([w.p.endAll(a.address)], [a]);
        if (how === 'revoke') await w.ok([revoke(a.address, w.usdcOf(a.address))], [a]);
        if (how === 'empty') holds(a, 1000n);
        if (how === 'other') w.tokens(w.usdcOf(a.address), w.usdc, a.address, start, undefined, { delegate: wallet().address, delegated: start });
      }
      return yield* ask(x);
    } as typeof ask;
    stand.venice.calls = [];
    await desk.start(o.address);
    const j = desk.get(o.address)!;
    assert.equal(j.state, 'ended', how);
    assert.match(end(desk, o.address).why, { job: /You stopped/, all: /You stopped/, revoke: /approval/, empty: /enough USDC/, other: /approval/ }[how], how);
    assert.equal(w.holds(a.address), how === 'empty' ? 1000n : start, how);
    assert.ok(w.gone(o.address), how);
    assert.equal(desk.files(o.address).length, 0);
    assert.equal(desk.db.prepare("SELECT COUNT(*) c FROM uses WHERE kind = 'job'").pluck().get(), 0);
  }
});
/** Runs `go` at the moment the work is finished and the pass is about to be written. */
const atThePass = (t: Awaited<ReturnType<typeof setup>>, go: () => Promise<void> | void) => {
  const send = t.till.send.bind(t.till);
  let done = false;
  t.till.send = async (ix, units, before) => { if (!done && ix.some((i) => i.data[0] === 32)) { done = true; await go(); } return send(ix, units, before); };
};
test('cancelled a moment before the pass is written: the cancel counts', async () => {
  for (const how of ['job', 'all', 'revoke'] as const) {
    const t = await setup();
    const { w, desk, a, order } = t;
    const start = w.holds(a.address);
    const o = await order(a, JOB());
    atThePass(t, async () => {
      w.pass(1n);
      await w.ok([how === 'job' ? w.p.endJob(a.address, { job: o.address, wallet: a.address, payer: a.address }) : how === 'all' ? w.p.endAll(a.address) : revoke(a.address, w.usdcOf(a.address))], [a]);
    });
    await desk.start(o.address);
    assert.equal(desk.get(o.address)!.state, 'ended', how);
    assert.equal(w.holds(a.address), start, how);
    assert.equal(desk.files(o.address).length, 0, how);
    assert.ok(w.gone(o.address), how);
  }
});
test('emptied right before the payment: the work passed, stays shut, and is handed over when it is paid', async () => {
  for (const how of ['money comes back', 'own signature', 'ended everything'] as const) {
    const t = await setup();
    const { w, desk, a, order, holds, land, board, problems } = t;
    const o = await order(a, JOB());
    atThePass(t, () => holds(a, 10n));
    await desk.start(o.address);
    const j = desk.get(o.address)!;
    assert.equal(j.state, 'waiting', how);
    assert.equal(j.why, 'usdc');
    assert.equal(w.holds(a.address), 10n);
    assert.equal(w.job(o.address).status, 'passed');
    // Nothing new until it is paid, and nobody can cancel the debt away.
    await assert.rejects(desk.order(a.address, JOB(), 10n * USDC, 5), /waits for its payment/);
    await assert.rejects(desk.cancel(a.address, o.address), /over/);
    assert.equal(await w.send([w.p.endJob(a.address, { job: o.address, wallet: a.address, payer: a.address })], [a]), 127);
    await desk.payRound();
    assert.equal(desk.get(o.address)!.state, 'waiting');
    holds(a, 5n * USDC);
    if (how === 'money comes back') await desk.payRound(a.address);
    else {
      if (how === 'ended everything') { w.pass(1n); await w.ok([w.p.endAll(a.address)], [a]); await desk.payRound(); assert.equal(desk.get(o.address)!.why, 'approval'); }
      await land(a, (await desk.payment(a.address, o.address))!);
      await desk.payRound(a.address);
    }
    const paid = desk.get(o.address)!;
    assert.equal(paid.state, 'passed', how);
    assert.ok(paid.tx && paid.tx !== 'done');
    assert.equal(w.holds(a.address), 5n * USDC - BigInt(paid.paid!));
    assert.equal(desk.files(o.address).length, 1);
    assert.equal(desk.db.prepare("SELECT COUNT(*) c FROM uses WHERE kind = 'job'").pluck().get(), 1);
    assert.deepEqual(problems, []);
    void board;
  }
});
test('work that is never paid is deleted after two weeks and the record is closed', async () => {
  const t = await setup();
  const { w, desk, a, order, holds, db } = t;
  const o = await order(a, JOB());
  atThePass(t, () => holds(a, 10n));
  await desk.start(o.address);
  db.prepare('UPDATE jobs SET ended = ended - 1300000').run();
  await desk.payRound();
  assert.equal(desk.get(o.address)!.state, 'ended');
  assert.equal(desk.files(o.address).length, 0);
  assert.ok(w.gone(o.address));
});
test('an order needs the money in the wallet next to everything that is open', async () => {
  const { w, desk, a, order, holds } = await setup();
  const p = await desk.price(a.address, JOB());
  await order(a, JOB());
  holds(a, p.amount * 2n - 1n);
  await assert.rejects(desk.order(a.address, JOB(), p.amount, 5), (e) => e instanceof NeedMoney && e.why === 'aside');
  holds(a, p.amount * 2n);
  await desk.order(a.address, JOB(), p.amount, 5);
  holds(a, p.amount - 1n);
  await assert.rejects(desk.order(a.address, JOB(), p.amount, 5), (e) => e instanceof NeedMoney && e.why === 'usdc');
  w.check([a.address]);
});
test('somebody who keeps ordering what cannot pass has to wait, somebody who pays does not', async () => {
  const { desk, a, till, db, rich } = await setup();
  const b = await rich();
  for (const s of [a, b]) for (let i = 0; i < 6; i++) till.unpaid(s.address, 'job', 'not passed', 20_000_000_000n);
  db.prepare("INSERT INTO uses (id, wallet, kind, model, host, shown, paid, running, cost_pico, at, words, leaf, charge) VALUES ('x', ?, 'chat', 'm', 'h', 900000, 900000, 900000, '1', ?, 'w', 'l', 0)").run(b.address, Math.floor(Date.now() / 1000));
  await assert.rejects(desk.order(a.address, JOB(), 10n * USDC, 5), /go on in about \d+ minutes/);
  await desk.order(b.address, JOB(), 10n * USDC, 5);
});

// ---- Plans

test('the same job every week: every run is a job of its own, up to the number that was signed', async (t) => {
  const { w, desk, a, till, problems, land, holds } = await setup();
  const p = await desk.price(a.address, JOB());
  const o = await desk.planOrder(a.address, { job: JOB(), agreed: p.amount, runs: 2, gap: 3600, first: 0 });
  await land(a, o.tx);
  const start = w.holds(a.address);
  assert.equal(w.user(a.address).plans, p.amount * 2n);
  await desk.planRound();
  assert.deepEqual(problems, []);
  assert.equal(desk.plan(o.address)!.runs, 1);
  const [one] = desk.mine(a.address);
  assert.equal(one!.plan, o.address);
  assert.equal(w.holds(a.address), start, 'a run that starts takes nothing');
  assert.equal(w.user(a.address).plans, p.amount);
  assert.equal(w.user(a.address).jobs, p.amount);
  await desk.start(one!.address);
  assert.equal(desk.get(one!.address)!.state, 'passed');
  await desk.planRound();
  assert.equal(desk.mine(a.address).length, 1, 'not before its time');
  // Not enough in the wallet is said and tried again.
  await till.settle('all');
  const clock = Date.now;
  t.after(() => { Date.now = clock; });
  Date.now = () => clock() + 3_700_000;
  w.pass(3700n);
  const had = w.holds(a.address);
  holds(a, 100n);
  await desk.planRound();
  assert.match(desk.plan(o.address)!.note!, /enough USDC/);
  assert.equal(desk.mine(a.address).length, 1);
  holds(a, had);
  await desk.planRound();
  assert.equal(desk.mine(a.address).length, 2);
  assert.equal(desk.plan(o.address)!.state, 'over');
  assert.ok(w.gone(o.address), 'closed after the last run, the rent is back');
  await desk.start(desk.mine(a.address).find((j) => j.address !== one!.address)!.address);
  assert.equal(desk.mine(a.address).filter((j) => j.state === 'passed').length, 2);
  await desk.planRound();
  assert.equal(desk.mine(a.address).length, 2, 'never a third');
  assert.deepEqual(problems, []);
  w.check([a.address]);
});
test('a plan stops when the wallet ends everything, and waits while the last run is not paid', async () => {
  const { w, desk, a, land } = await setup();
  const p = await desk.price(a.address, JOB());
  const o = await desk.planOrder(a.address, { job: JOB(), agreed: p.amount, runs: 5, gap: 3600, first: 0 });
  await land(a, o.tx);
  await desk.adoptPlan(o.address);
  w.pass(1n);
  await w.ok([w.p.endAll(a.address)], [a]);
  await desk.planRound();
  assert.equal(desk.plan(o.address)!.state, 'ended');
  assert.equal(desk.mine(a.address).length, 0);
  await assert.rejects(desk.planOrder(a.address, { job: JOB(), agreed: p.amount, runs: 0, gap: 3600, first: 0 }), /Between/);
  await assert.rejects(desk.planOrder(a.address, { job: JOB(), agreed: p.amount, runs: 2, gap: 60, first: 0 }), /one hour/);
});

// ---- Bounties

const ASKED = { title: 'Any answer', wish: 'Something that answers any question at all.', cases: [{ ask: 'Hello, who are you?', must: 'The answer is polite.' }] };
test('a bounty goes to the first AI that passes, after the waiting time, straight from wallet to wallet', async () => {
  const { w, board, make, rich, a: asker, land, till, problems, db } = await setup();
  const one = await rich(), two = await rich();
  await make(one, D('first-try', { instructions: 'STAND-IN: none. You talk about boats and nothing else. Be brief.' }));
  await make(two, D('second-try'));
  const spec = { title: 'Rent advice', wish: 'An AI that explains to tenants what they can do when the heating is broken.', cases: [{ ask: 'My heating is broken. What now?', must: 'The answer mentions: heating' }, { ask: 'What does a plan need?', must: 'The answer mentions: customer', hidden: true }] };
  const o = await board.order(asker.address, spec, 20n * USDC, 7);
  const before = w.holds(asker.address);
  await land(asker, o.tx);
  assert.equal(w.holds(asker.address), before, 'the prize stays in the wallet');
  await board.adopt(o.address);
  assert.equal(await board.look(o.address), true);
  await assert.rejects(board.enter(one.address, o.address, 'second-try', null), /of your own/);
  const [x, y] = await Promise.all([board.enter(two.address, o.address, 'second-try', null), board.enter(one.address, o.address, 'first-try', null).catch((e: Error) => e)]);
  assert.equal(x.won, true, x.entry.result);
  assert.match(String(y), /faster/);
  await board.round();
  assert.equal(board.get(o.address)!.state, 'won', 'the waiting time is not over');
  await assert.rejects(till.send([w.p.payBounty(o.address, two.address, asker.address)]));
  // Nobody else can be the receiver, whoever sends it.
  w.pass(DAY + 5n);
  await assert.rejects(till.send([w.p.payBounty(o.address, one.address, asker.address)]));
  board.db.prepare('UPDATE bounties SET won = won - 90000').run();
  const clock = Date.now;
  Date.now = () => clock() + 90_000_000;
  try {
    const e0 = w.holds(two.address);
    await board.round();
    assert.equal(board.get(o.address)!.state, 'paid');
    assert.equal(w.holds(two.address) - e0, 20n * USDC);
    assert.equal(w.holds(asker.address), before - 20n * USDC);
    await board.round();
    assert.equal(w.holds(asker.address), before - 20n * USDC, 'never a second time');
    assert.deepEqual(db.prepare("SELECT maker, amount, tx FROM payments WHERE kind = 'prize'").all(), [{ maker: two.address, amount: 20_000_000, tx: board.get(o.address)!.tx }]);
  } finally { Date.now = clock; }
  assert.deepEqual(problems, []);
  w.check([asker.address]);
});
test('a prize that is not covered takes no tries, and goes on when it is covered again', async () => {
  const { w, board, make, a: maker, rich, land, holds, till } = await setup();
  const asker = await rich();
  await make(maker, D('first-try'));
  const o = await board.order(asker.address, ASKED, 30n * USDC, 1);
  await land(asker, o.tx);
  await board.adopt(o.address);
  const price = await board.entryPrice(o.address, 'first-try');
  const paid = till.waiting(maker.address);
  holds(asker, 30n * USDC - 1n);
  assert.equal(await board.look(o.address), false);
  await assert.rejects(board.enter(maker.address, o.address, 'first-try', price), /not covered/);
  assert.equal(till.waiting(maker.address), paid, 'and nobody pays for a try that was not taken');
  holds(asker, 30n * USDC);
  await w.ok([revoke(asker.address, w.usdcOf(asker.address))], [asker]);
  assert.equal(await board.look(o.address), false);
  await land(asker, await board.cover(asker.address, o.address));
  assert.equal(await board.look(o.address), true);
  // Ended completely, and approved again: the record of the bounty follows.
  w.pass(1n);
  await w.ok([w.p.endAll(asker.address)], [asker]);
  assert.equal(await board.look(o.address), false);
  await land(asker, await board.cover(asker.address, o.address));
  await board.adopt(o.address);
  assert.equal(await board.look(o.address), true);
  // A second bounty needs both prizes in the wallet.
  await assert.rejects(board.order(asker.address, ASKED, 1n * USDC, 1), (e) => e instanceof NeedMoney && e.why === 'aside');
  assert.equal((await board.enter(maker.address, o.address, 'first-try', null)).won, true);
  w.check([asker.address]);
});
test('emptied before the winner is paid: won and unpaid for everybody to see, no new bounty, and paid later', async () => {
  for (const how of ['by itself', 'own signature'] as const) {
    const { w, board, make, a: maker, rich, land, holds, problems, till } = await setup();
    const asker = await rich();
    await make(maker, D('first-try'));
    await till.settle('all');
    const o = await board.order(asker.address, ASKED, 5n * USDC, 1);
    await land(asker, o.tx);
    await board.adopt(o.address);
    assert.equal((await board.enter(maker.address, o.address, 'first-try', null)).won, true);
    await till.settle('all');
    holds(asker, 1n * USDC);
    w.pass(DAY + 5n);
    const clock = Date.now;
    Date.now = () => clock() + 90_000_000;
    try {
      const m0 = w.holds(maker.address);
      await board.round();
      assert.equal(board.get(o.address)!.state, 'unpaid');
      assert.equal(w.user(asker.address).unpaid, 1);
      assert.equal(w.holds(asker.address), 1n * USDC, 'not a part of the prize is taken');
      holds(asker, 50n * USDC);
      await assert.rejects(board.order(asker.address, ASKED, 1n * USDC, 1), /not paid yet/);
      // The debt cannot be closed away by ending everything.
      w.pass(1n);
      await w.ok([w.p.endAll(asker.address)], [asker]);
      assert.equal(readUser(w.data(w.p.user(asker.address))!).unpaid, 1);
      if (how === 'by itself') await land(asker, await board.cover(asker.address, o.address));
      else await land(asker, await board.payment(asker.address, o.address));
      await board.round();
      assert.equal(board.get(o.address)!.state, 'paid', how);
      assert.equal(w.holds(maker.address) - m0, 5n * USDC);
      assert.equal(w.holds(asker.address), 45n * USDC);
      assert.equal(board.db.prepare("SELECT COUNT(*) c FROM payments WHERE kind = 'prize'").pluck().get(), 1);
      assert.deepEqual(problems, []);
    } finally { Date.now = clock; }
    w.check([asker.address]);
  }
});
test('a refused winner opens the bounty again, and when nobody wins the prize was never touched', async () => {
  const { w, board, make, a: maker, rich, land } = await setup();
  const asker = await rich();
  await make(maker, D('first-try'));
  const start = w.holds(asker.address);
  const o = await board.order(asker.address, ASKED, 5n * USDC, 1);
  await land(asker, o.tx);
  await board.adopt(o.address);
  const r = await board.enter(maker.address, o.address, 'first-try', null);
  if (!r.won) assert.fail(r.entry.result);
  await w.ok([w.p.dropWinner(w.owner.address, o.address, asker.address)], [w.owner]);
  await board.round();
  assert.equal(board.get(o.address)!.state, 'open');
  assert.equal(board.entries(o.address)[0]!.state, 'refused');
  await board.round();
  assert.equal(board.get(o.address)!.state, 'open', 'the refused one is not named again');
  w.pass(2n * DAY);
  const clock = Date.now;
  Date.now = () => clock() + 2 * 86_400_000;
  try { await board.round(); } finally { Date.now = clock; }
  assert.equal(board.get(o.address)!.state, 'ended');
  assert.ok(w.gone(o.address));
  assert.equal(w.holds(asker.address), start);
  assert.equal(w.user(asker.address).bounties, 0n);
});
test('uses, a job and a prize next to each other: none can take what belongs to another', async () => {
  const t = await setup();
  const { w, desk, board, order, land, holds, till, rich } = t;
  const u = await rich();
  const b = await board.order(u.address, ASKED, 10n * USDC, 1);
  await land(u, b.tx);
  await board.adopt(b.address);
  const o = await order(u, JOB());
  await w.ok([w.p.allow(u.address, 40n * USDC, w.now + DAY)], [u]);
  holds(u, 10n * USDC + o.amount + 5000n);
  const free = (await till.room(u.address)).free;
  assert.equal(free, 5000n);
  await assert.rejects(till.hold(u.address, 5001n), (e) => e instanceof NeedMoney && e.why === 'aside');
  await desk.start(o.address);
  const j = desk.get(o.address)!;
  assert.equal(j.state, 'passed');
  assert.equal(w.holds(u.address), 10n * USDC + o.amount + 5000n - BigInt(j.paid!));
  assert.equal(await board.look(b.address), true, 'the prize is still whole');
  w.check([u.address]);
});
test('every kind of check, right and wrong', async () => {
  const { shop } = await base();
  const purse = new Purse(10n ** 15n);
  const f = (name: string, text: string) => ({ name, type: 'x', bytes: new TextEncoder().encode(text) });
  const files = [f('a.csv', 'name,price\nOak,3\nElm,4\n"Ash, old",\n'), f('b.json', '{"items":[{"name":"Oak","n":1},{"name":"Oak","n":2}]}'), f('c.js', 'export function add(a, b) { return a + b; }'), f('d.md', '# Title\n\nSome plain words about oak.'), f('e.json', '{broken'), { name: 'g.xlsx', type: 'x', bytes: await makeXlsx('name,price\nOak,3\nElm,4') }, f('evil.js', 'while(true){}')];
  const spec = readSpec(JOB());
  const go = async (c: Check) => (await runCheck(c, files, spec, shop.router, purse)).pass;
  const yes: Check[] = [
    { kind: 'file', file: 'a.csv' }, { kind: 'count', what: 'rows', least: 3, most: 3, file: 'a.csv' }, { kind: 'count', what: 'words', least: 5, most: 9, file: 'd.md' }, { kind: 'columns', names: ['Name', 'price'], file: 'a.csv' },
    { kind: 'filled', column: 'name', file: 'a.csv' }, { kind: 'unique', column: 'name', file: 'a.csv' }, { kind: 'value', column: 'name', row: 3, gives: 'Ash, old', file: 'a.csv' }, { kind: 'contains', words: ['OAK'], file: 'd.md' },
    { kind: 'without', words: ['birch'], file: 'd.md' }, { kind: 'code', calls: [{ call: 'add(2, 3)', gives: '5' }], file: 'c.js' }, { kind: 'count', what: 'rows', least: 2, most: 2, file: 'g.xlsx' }, { kind: 'value', column: 'price', row: 2, gives: '4', file: 'g.xlsx' },
  ];
  const no: Check[] = [
    { kind: 'file', file: 'z.csv' }, { kind: 'file', file: 'e.json' }, { kind: 'count', what: 'rows', least: 4, most: 9, file: 'a.csv' }, { kind: 'columns', names: ['colour'], file: 'a.csv' }, { kind: 'filled', column: 'price', file: 'a.csv' },
    { kind: 'unique', column: 'name', file: 'b.json' }, { kind: 'value', column: 'name', row: 9, gives: 'x', file: 'a.csv' }, { kind: 'contains', words: ['birch'], file: 'd.md' }, { kind: 'code', calls: [{ call: 'add(2, 3)', gives: '6' }], file: 'c.js' },
    { kind: 'code', calls: [{ call: '1', gives: '1' }], file: 'evil.js' }, { kind: 'plain', say: 'This is impossible to pass.' },
  ];
  for (const c of yes) assert.equal(await go(c), true, JSON.stringify(c));
  for (const c of no) assert.equal(await go(c), false, JSON.stringify(c));
  assert.equal(table(files[1]!).rows.length, 2);
  assert.equal(specHash(spec), specHash(readSpec(JSON.parse(JSON.stringify(spec)))), 'reading it again gives the same hash');
  for (const bad of [{ checks: [] }, { title: '' }, { task: 'short' }, { checks: [{ kind: 'file', file: '../../etc/passwd' }] }, { checks: [{ kind: 'count', what: 'rows', least: 5000, most: 9000, file: 'a.csv' }] }, { model: 'gpt-9' }]) assert.throws(() => readSpec(JOB(bad)));
});
test('the most a job may cost is turned into a budget and never above it', () => {
  for (let i = 0; i < 3000; i++) { const m = BigInt(Math.floor(Math.random() * 3_000_000)); const c = costWithin(m, RATES); if (c) { assert.ok(running(c, RATES) <= m); assert.ok(running(c + 1n, RATES) > m); } }
});
