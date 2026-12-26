import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPaid, SYSTEM, TOKEN, TOKEN_2022, type Instruction, type Signer } from 'ferus-sdk/chain';
import { anyHash, DAY, USDC, wallet, World } from './world.ts';

const eq = assert.equal;
const swap = (ix: Instruction, i: number, address: string): Instruction => ({ ...ix, accounts: ix.accounts.map((a, k) => (k === i ? { ...a, address } : a)) });

test('one use pays the whole family line, each maker straight into their own wallet', async () => {
  const w = await new World().start();
  const makers = [await w.person(0n), await w.person(0n), await w.person(0n)];
  const a = await w.person(10n * USDC);
  const v1 = await w.makeAi(makers[0]!, 'straight-talk', 30_000n);
  const v2 = await w.makeAi(makers[1]!, 'pitch-doctor', 20_000n, v1);
  const v3 = await w.makeAi(makers[2]!, 'seed-round', 50_000n, v2);
  eq(w.versionOf(v3).lineSum, 100_000n);
  assert.deepEqual(w.versionOf(v3).line.map((l) => [l.wallet, l.account, l.amount]), makers.map((m, i) => [m.address, w.usdcOf(m.address), [30_000n, 20_000n, 50_000n][i]]));
  await w.root();
  await w.allow(a, 5n * USDC);
  eq(await w.charge(a.address, 7_000n, [{ version: v3, uses: 2 }, { version: v1, uses: 1 }], 1), null);
  assert.deepEqual(makers.map((m) => w.holds(m.address)), [90_000n, 40_000n, 100_000n]);
  eq(w.holds(a.address), 10n * USDC - 237_000n);
  const { total, paid } = readPaid(w.lastReturn);
  eq(total, 237_000n);
  assert.deepEqual([0, 1, 2, 3, 4].map(paid), [true, true, true, true, false]);
  w.check();
});

test('the service cannot send money to anybody outside the written line', async () => {
  const w = await new World().start();
  const m = await w.person();
  const n = await w.person();
  const friend = await w.person();
  const a = await w.person(10n * USDC);
  const v1 = await w.makeAi(m, 'one', 30_000n);
  const v2 = await w.makeAi(n, 'two', 30_000n, v1);
  await w.root();
  await w.allow(a, 5n * USDC);
  const base = { wallet: a.address, number: w.user(a.address).charges, batch: 0n, plainUses: 0, running: 0n, serviceUsdc: w.usdcOf(w.service.address) };
  const charge = (line: string[]) => w.send([w.p.charge(w.settler.address, { ...base, groups: [{ version: v2, uses: 1, line: line.map(w.usdcOf) }] })], [w.settler]);
  eq(await charge([m.address, friend.address]), 119);
  eq(await charge([friend.address, n.address]), 119);
  eq(await charge([n.address, m.address]), 119);
  assert.notEqual(await charge([n.address]), null);
  assert.notEqual(await charge([m.address, n.address, friend.address]), null);
  // Another real USDC account of the right maker is still not the written one.
  const second = wallet().address;
  w.tokens(second, w.usdc, n.address, 0n);
  eq(await w.send([w.p.charge(w.settler.address, { ...base, groups: [{ version: v2, uses: 1, line: [w.usdcOf(m.address), second] }] })], [w.settler]), 119);
  eq(await charge([m.address, n.address]), null);
  // A version account that somebody made up.
  const fake = wallet().address;
  w.put(fake, w.data(v2)!, TOKEN);
  eq(await w.send([w.p.charge(w.settler.address, { ...base, number: base.number + 1n, groups: [{ version: fake, uses: 1, line: [m.address, n.address].map(w.usdcOf) }] })], [w.settler]), 102);
  w.check();
});

test('a maker whose USDC account is gone, frozen or handed over stops nobody, and that part is not taken', async () => {
  const w = await new World().start();
  const [m, n, o, thief] = [await w.person(0n), await w.person(0n), await w.person(0n), await w.person(0n)];
  const a = await w.person(10n * USDC);
  const v1 = await w.makeAi(m, 'base', 30_000n);
  const v2 = await w.makeAi(n, 'middle', 20_000n, v1);
  const v3 = await w.makeAi(o, 'top', 50_000n, v2);
  await w.root();
  await w.allow(a, 5n * USDC);
  const at = w.usdcOf(n.address);
  const breaks: [string, () => void][] = [
    ['closed', () => w.put(at, new Uint8Array(0), SYSTEM, 0n)],
    ['frozen', () => w.tokens(at, w.usdc, n.address, 0n, TOKEN, { frozen: true })],
    ['handed over', () => w.tokens(at, w.usdc, thief.address, 0n)],
    ['another mint', () => w.tokens(at, w.ferus, n.address, 0n)],
    ['another program', () => w.tokens(at, w.usdc, n.address, 0n, TOKEN_2022)],
  ];
  let holds = w.holds(a.address), used = 0n;
  for (const [what, breakIt] of breaks) {
    breakIt();
    eq(await w.charge(a.address, 1_000n, [{ version: v3, uses: 1 }]), null, what);
    const p = readPaid(w.lastReturn);
    assert.deepEqual([p.total, p.paid(0), p.paid(1), p.paid(2)], [81_000n, true, false, true], what);
    eq(w.holds(a.address), holds - 81_000n, what);
    holds -= 81_000n;
    used += 81_000n;
    eq(w.user(a.address).used, used);
  }
  eq(w.holds(thief.address), 0n);
  eq(w.holds(m.address), 5n * 30_000n);
  w.tokens(at, w.usdc, n.address, 0n);
  eq(await w.charge(a.address, 1_000n, [{ version: v3, uses: 1 }]), null);
  eq(w.holds(n.address), 20_000n);
  w.check();
});

test('publishing needs the maker\'s own USDC account, in order', async () => {
  const w = await new World().start();
  const m = await w.person(0n);
  const n = await w.person(0n);
  await w.ok([w.p.createAi(m.address, 'first')], [m]);
  const ix = w.p.publish(m.address, { name: 'first', number: 1, amount: 1n, content: anyHash() });
  eq(await w.send([swap(ix, 3, w.usdcOf(n.address))], [m]), 119);
  w.put(w.usdcOf(m.address), new Uint8Array(0), SYSTEM, 0n);
  eq(await w.send([ix], [m]), 109);
  w.tokens(w.usdcOf(m.address), w.usdc, n.address, 0n);
  eq(await w.send([ix], [m]), 119);
  w.tokens(w.usdcOf(m.address), w.usdc, m.address, 0n);
  eq(await w.send([ix], [m]), null);
});

test('the amount of a parent is fixed for children that exist', async () => {
  const w = await new World().start();
  const m = await w.person();
  const n = await w.person();
  const v1 = await w.makeAi(m, 'base', 10_000n);
  const child = await w.makeAi(n, 'child', 5_000n, v1);
  const v2 = await w.makeAi(m, 'base', 900_000n);
  eq(w.versionOf(child).lineSum, 15_000n);
  eq(w.versionOf(v1).lineSum, 10_000n);
  eq(w.versionOf(v2).number, 2);
  // No instruction writes to a line after it was published: writing it again fails.
  assert.notEqual(await w.send([swap(w.p.publish(m.address, { name: 'base', number: 3, amount: 999n, content: anyHash() }), 4, v1)], [m]), null);
  eq(w.versionOf(v1).lineSum, 10_000n);
});

test('a line has at most six makers and cannot loop', async () => {
  const w = await new World().start();
  const m = await w.person(0n);
  let v: string | undefined;
  for (let i = 0; i < 6; i++) v = await w.makeAi(m, `deep-${i}`, 1_000n, v);
  eq(w.versionOf(v!).line.length, 6);
  await w.ok([w.p.createAi(m.address, 'deep-6')], [m]);
  eq(await w.send([w.p.publish(m.address, { name: 'deep-6', number: 1, amount: 1n, content: anyHash(), parent: v! })], [m]), 118);
  // Building on itself: the version does not exist yet, so there is nothing to copy.
  const own = w.p.version(w.p.ai('deep-6'), 1);
  assert.notEqual(await w.send([w.p.publish(m.address, { name: 'deep-6', number: 1, amount: 1n, content: anyHash(), parent: own })], [m]), null);
  // The same maker six times in one line is paid six times, once each.
  const a = await w.person(USDC);
  await w.root();
  await w.allow(a, USDC);
  eq(await w.charge(a.address, 0n, [{ version: v!, uses: 1 }]), null);
  eq(w.holds(m.address), 6_000n);
  w.check();
});

test('a maker can use and pay their own AI, and pays only the running part', async () => {
  const w = await new World().start();
  const m = await w.person(USDC);
  const v = await w.makeAi(m, 'self', 100_000n);
  await w.root();
  await w.allow(m, USDC);
  eq(await w.charge(m.address, 5_000n, [{ version: v, uses: 2 }]), null);
  // Nothing to pay to themselves, only the running part goes out.
  eq(w.holds(m.address), USDC - 5_000n);
  eq(w.user(m.address).used, 5_000n);
  w.check();
});

test('a version earns only after its tests opened it, and not after it was closed', async () => {
  const w = await new World().start();
  const m = await w.person();
  const a = await w.person(USDC);
  const v = await w.makeAi(m, 'quiet', 1_000n, undefined, false);
  await w.root();
  await w.allow(a, USDC);
  eq(await w.charge(a.address, 0n, [{ version: v, uses: 1 }]), 117);
  // The maker cannot open it alone.
  eq(await w.send([w.p.setVersion(m.address, 'quiet', v, true, anyHash())], [m]), 105);
  const n = await w.person();
  await w.ok([w.p.createAi(n.address, 'on-quiet')], [n]);
  eq(await w.send([w.p.publish(n.address, { name: 'on-quiet', number: 1, amount: 1n, content: anyHash(), parent: v })], [n]), 117);
  await w.open('quiet', v);
  eq(w.ai('quiet').status, 'listed');
  eq(await w.charge(a.address, 0n, [{ version: v, uses: 1 }]), null);
  await w.ok([w.p.setVersion(w.settler.address, 'quiet', v, false, anyHash())], [w.settler]);
  eq(await w.charge(a.address, 0n, [{ version: v, uses: 1 }]), 117);
  // The version of one AI cannot be opened through another AI.
  const other = await w.makeAi(m, 'other', 1n);
  eq(await w.send([w.p.setVersion(w.settler.address, 'quiet', other, true, anyHash())], [w.settler]), 104);
});

test('a name belongs to the first who takes it', async () => {
  const w = await new World().start();
  const m = await w.person();
  const n = await w.person();
  await w.makeAi(m, 'mine', 1n);
  eq(await w.send([w.p.createAi(n.address, 'mine')], [n]), 102);
  eq(await w.send([w.p.publish(n.address, { name: 'mine', number: 2, amount: 1n, content: anyHash() })], [n]), 105);
  eq(await w.send([w.p.publish(m.address, { name: 'mine', number: 2, amount: 1_000n * USDC + 1n, content: anyHash() })], [m]), 120);
});

const LOCK = 50_000n * USDC;
async function withToken(program = TOKEN_2022): Promise<{ w: World; m: Signer }> {
  const w = new World();
  if (program === TOKEN) {
    w.ferusProgram = TOKEN;
    w.mint(w.ferus, 6, TOKEN);
  }
  await w.start();
  await w.setToken(LOCK);
  const m = await w.person();
  w.tokens(w.ferusOf(m.address), w.ferus, m.address, 3n * LOCK, program);
  return { w, m };
}
const lock = (w: World, m: Signer, name: string, n: bigint) => w.send([w.p.lock(m.address, name, w.ferusOf(m.address), w.ferus, w.ferusProgram, n)], [m]);

for (const program of [TOKEN_2022, TOKEN]) {
  test(`with a token set, an AI is listed only with its lock (${program === TOKEN ? 'older' : 'newer'} token program)`, async () => {
    const { w, m } = await withToken(program);
    const v = await w.makeAi(m, 'locked', 1_000n, undefined, false);
    const open = () => w.send([w.p.setVersion(w.settler.address, 'locked', v, true, anyHash())], [w.settler]);
    eq(await open(), 122);
    eq(await lock(w, m, 'locked', LOCK - 1n), null);
    eq(await open(), 122);
    eq(await lock(w, m, 'locked', 1n), null);
    eq(await open(), null);
    eq(w.tokenAmount(w.p.lockBox(w.ferus)), LOCK);
    w.check();
    // Coming off the list takes the waiting time.
    const back = () => w.send([w.p.finishUnlock(m.address, 'locked', w.ferusOf(m.address), w.ferus, w.ferusProgram)], [m]);
    eq(await back(), 129);
    await w.ok([w.p.startUnlock(m.address, 'locked')], [m]);
    eq(w.ai('locked').status, 'leaving');
    eq(await open(), 121);
    eq(await back(), 125);
    w.pass(7n * DAY);
    eq(await back(), null);
    eq(w.tokenAmount(w.ferusOf(m.address)), 3n * LOCK);
    eq(await back(), 129);
    w.check();
  });

  test(`a cheater's lock is really burned, after the wait (${program === TOKEN ? 'older' : 'newer'} token program)`, async () => {
    const { w, m } = await withToken(program);
    await w.makeAi(m, 'cheat', 1_000n, undefined, false);
    eq(await lock(w, m, 'cheat', LOCK), null);
    const close = (s: Signer, burn = true) => w.send([w.p.closeCase(s.address, 'cheat', burn, w.ferus, w.ferusProgram)], [s]);
    eq(await close(w.settler), 124);
    eq(await w.send([w.p.openCase(m.address, 'cheat', anyHash())], [m]), 105);
    await w.ok([w.p.openCase(w.settler.address, 'cheat', anyHash())], [w.settler]);
    eq(await w.send([w.p.openCase(w.settler.address, 'cheat', anyHash())], [w.settler]), 123);
    eq(await w.send([w.p.startUnlock(m.address, 'cheat')], [m]), 123);
    // Neither the service nor the owner can burn before the maker had time to answer.
    eq(await close(w.settler), 125);
    eq(await close(w.owner), 125);
    w.pass(3n * DAY);
    const before = w.supply(w.ferus);
    eq(await close(m), 105);
    eq(await close(w.settler), null);
    eq(w.supply(w.ferus), before - LOCK);
    eq(w.ai('cheat').status, 'burned');
    eq(w.ai('cheat').locked, 0n);
    eq(await lock(w, m, 'cheat', 1n), 105);
    eq(await w.send([w.p.publish(m.address, { name: 'cheat', number: 2, amount: 1n, content: anyHash() })], [m]), 105);
    w.check();
  });
}

test('when the maker answers, only the owner can burn', async () => {
  const { w, m } = await withToken();
  await w.makeAi(m, 'fair', 1_000n, undefined, false);
  await lock(w, m, 'fair', LOCK);
  await w.ok([w.p.openCase(w.settler.address, 'fair', anyHash())], [w.settler]);
  await w.ok([w.p.answerCase(m.address, 'fair', anyHash())], [m]);
  w.pass(4n * DAY);
  const close = (s: Signer, burn: boolean) => w.send([w.p.closeCase(s.address, 'fair', burn, w.ferus, w.ferusProgram)], [s]);
  eq(await close(w.settler, true), 105);
  eq(await close(w.owner, false), null);
  eq(w.ai('fair').locked, LOCK);
  eq(w.ai('fair').caseState, 'none');
});

test('a stolen service account loses its open cases when it is replaced', async () => {
  const { w, m } = await withToken();
  await w.makeAi(m, 'target', 1_000n, undefined, false);
  await lock(w, m, 'target', LOCK);
  await w.ok([w.p.openCase(w.settler.address, 'target', anyHash())], [w.settler]);
  const fresh = wallet();
  w.fund(fresh.address);
  await w.ok([w.p.set(w.owner.address, 'settler', fresh.address)], [w.owner]);
  w.pass(4n * DAY);
  for (const s of [w.settler, fresh]) eq(await w.send([w.p.closeCase(s.address, 'target', true, w.ferus, w.ferusProgram)], [s]), 105);
  w.check();
});

test('a case can stop a maker who is leaving', async () => {
  const { w, m } = await withToken();
  await w.makeAi(m, 'runner', 1_000n, undefined, false);
  await lock(w, m, 'runner', LOCK);
  await w.ok([w.p.startUnlock(m.address, 'runner')], [m]);
  w.pass(6n * DAY);
  await w.ok([w.p.openCase(w.settler.address, 'runner', anyHash())], [w.settler]);
  w.pass(2n * DAY);
  eq(await w.send([w.p.finishUnlock(m.address, 'runner', w.ferusOf(m.address), w.ferus, w.ferusProgram)], [m]), 123);
  // Locking one unit more to cancel the leaving does not end the case.
  eq(await lock(w, m, 'runner', 1n), null);
  w.pass(2n * DAY);
  eq(await w.send([w.p.closeCase(w.settler.address, 'runner', true, w.ferus, w.ferusProgram)], [w.settler]), null);
  eq(w.ai('runner').locked, 0n);
  w.check();
});

test('nobody can take or lock with accounts of somebody else', async () => {
  const { w, m } = await withToken();
  const t = await w.person();
  w.tokens(w.ferusOf(t.address), w.ferus, t.address, LOCK, TOKEN_2022);
  await w.makeAi(m, 'safe-name', 1n, undefined, false);
  await lock(w, m, 'safe-name', LOCK);
  eq(await w.send([w.p.startUnlock(t.address, 'safe-name')], [t]), 105);
  await w.ok([w.p.startUnlock(m.address, 'safe-name')], [m]);
  w.pass(8n * DAY);
  eq(await w.send([w.p.finishUnlock(t.address, 'safe-name', w.ferusOf(t.address), w.ferus, w.ferusProgram)], [t]), 105);
  assert.notEqual(await w.send([w.p.lock(t.address, 'safe-name', w.ferusOf(m.address), w.ferus, w.ferusProgram, 5n)], [t]), null);
  // Fake $FERUS.
  const fake = wallet().address;
  w.mint(fake, 6, TOKEN_2022);
  const from = wallet().address;
  w.tokens(from, fake, m.address, LOCK, TOKEN_2022);
  eq(await w.send([w.p.lock(m.address, 'safe-name', from, fake, TOKEN_2022, 5n)], [m]), 108);
  eq(await w.send([swap(w.p.lock(m.address, 'safe-name', w.ferusOf(m.address), w.ferus, TOKEN_2022, 5n), 5, w.p.burnBox(w.ferus))], [m]), 104);
  w.check();
});

test('a token that can change its own transfers is refused', async () => {
  for (const kind of [1, 6, 9, 10, 12, 14, 26]) {
    const w = await new World().start();
    const bad = wallet().address;
    w.mint(bad, 6, TOKEN_2022, true, { kind, size: kind === 1 ? 108 : 64 });
    eq(await w.send([w.p.setToken(w.owner.address, bad, TOKEN_2022, 1n)], [w.owner]), 132, `extension ${kind}`);
  }
  const w = await new World().start();
  eq(await w.send([w.p.setToken(w.owner.address, w.usdc, TOKEN, 1n)], [w.owner]), 108);
  eq(await w.send([w.p.setToken(w.settler.address, w.ferus, TOKEN_2022, 1n)], [w.settler]), 105);
  await w.setToken(5n);
  await w.setToken(6n);
  eq(w.config().lockAmount, 6n);
});

test('the token cannot be changed while somebody has a lock', async () => {
  const { w, m } = await withToken();
  await w.makeAi(m, 'x', 1n, undefined, false);
  await lock(w, m, 'x', 1n);
  const other = wallet().address;
  w.mint(other, 6, TOKEN_2022, true);
  eq(await w.send([w.p.setToken(w.owner.address, other, TOKEN_2022, 1n)], [w.owner]), 131);
});

test('a case nobody decides ends by itself and the maker gets the lock back', async () => {
  const { w, m } = await withToken();
  await w.makeAi(m, 'waiting', 1_000n, undefined, false);
  await lock(w, m, 'waiting', LOCK);
  await w.ok([w.p.openCase(w.settler.address, 'waiting', anyHash())], [w.settler]);
  await w.ok([w.p.answerCase(m.address, 'waiting', anyHash())], [m]);
  w.pass(33n * DAY);
  eq(await w.send([w.p.startUnlock(m.address, 'waiting')], [m]), 123);
  w.pass(1n);
  eq(await w.send([w.p.closeCase(w.owner.address, 'waiting', true, w.ferus, w.ferusProgram)], [w.owner]), 126);
  eq(await w.send([w.p.startUnlock(m.address, 'waiting')], [m]), null);
  w.pass(7n * DAY);
  eq(await w.send([w.p.finishUnlock(m.address, 'waiting', w.ferusOf(m.address), w.ferus, w.ferusProgram)], [m]), null);
  eq(w.tokenAmount(w.ferusOf(m.address)), 3n * LOCK);
  w.check();
});
