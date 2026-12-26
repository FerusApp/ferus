import assert from 'node:assert/strict';
import { test } from 'node:test';
import { concat, readPaid, revoke, SETTING, SYSTEM, TOKEN, TOKEN_2022, u64, u8, type Instruction } from 'ferus-sdk/chain';
import { anyHash, DAY, TEST_SETTINGS, USDC, wallet, World } from './world.ts';

const eq = assert.equal;
const swap = (ix: Instruction, i: number, address: string): Instruction => ({ ...ix, accounts: ix.accounts.map((a, k) => (k === i ? { ...a, address } : a)) });

test('only the wallet that can upgrade the program can start it, once', async () => {
  const w = new World();
  const thief = wallet();
  w.fund(thief.address);
  const x = { settler: thief.address, service: thief.address, ...TEST_SETTINGS };
  eq(await w.send([w.p.init(thief.address, x)], [thief]), 105);
  // A made up program data account of the thief does not help.
  eq(await w.send([swap(w.p.init(thief.address, x), 1, w.usdc)], [thief]), 104);
  await w.start();
  w.check();
  assert.notEqual(await w.send([w.p.init(w.owner.address, { ...x })], [w.owner]), null);
  const c = w.config();
  eq(c.authority, w.owner.address);
  eq(c.settler, w.settler.address);
  eq(c.usdc, w.usdc);
  eq(c.keeper, SYSTEM);
});

test('waiting times and shares outside the limits are refused at the start and later', async () => {
  for (const bad of [{ caseWait: 60n }, { unlockWait: 0n }, { bountyWait: 3600n }]) {
    const w = new World();
    eq(await w.send([w.p.init(w.owner.address, { settler: w.settler.address, service: w.service.address, ...TEST_SETTINGS, ...bad })], [w.owner]), 136);
  }
  const w = new World();
  eq(await w.send([w.p.init(w.owner.address, { settler: w.settler.address, service: w.service.address, ...TEST_SETTINGS, burnPart: 10_001n })], [w.owner]), 100);
  await w.start();
  eq(await w.send([w.p.set(w.owner.address, 'caseWait', 5n)], [w.owner]), 136);
  eq(await w.send([w.p.set(w.owner.address, 'burnPart', 10_001n)], [w.owner]), 100);
  for (const s of Object.keys(SETTING) as (keyof typeof SETTING)[]) {
    eq(await w.send([w.p.set(w.settler.address, s, SETTING[s] < 10 ? w.settler.address : DAY)], [w.settler]), 105, s);
  }
});

test('a wrong USDC mint cannot be used to start', async () => {
  for (const [decimals, program] of [[9, TOKEN], [6, TOKEN_2022]] as const) {
    const w = new World();
    w.mint(w.usdc, decimals, program);
    eq(await w.send([w.p.init(w.owner.address, { settler: w.settler.address, service: w.service.address, ...TEST_SETTINGS })], [w.owner]), 108);
  }
});

test('the authority moves only when the new one accepts', async () => {
  const w = await new World().start();
  const next = wallet();
  w.fund(next.address);
  eq(await w.send([w.p.acceptAuthority(next.address)], [next]), 105);
  await w.ok([w.p.set(w.owner.address, 'authority', next.address)], [w.owner]);
  eq(w.config().authority, w.owner.address);
  await w.ok([w.p.acceptAuthority(next.address)], [next]);
  eq(w.config().authority, next.address);
  eq(await w.send([w.p.set(w.owner.address, 'paused', 1n)], [w.owner]), 105);
  eq(await w.send([w.p.acceptAuthority(next.address)], [next]), 105);
});

test('one signature sets the limit and the approval, and the USDC stays in the wallet', async () => {
  const w = await new World().start();
  const a = await w.person(12n * USDC);
  await w.allow(a, 5n * USDC);
  const t = w.purse(a.address);
  eq(t.amount, 12n * USDC);
  eq(t.delegate, w.p.user(a.address));
  eq(t.delegated, 5n * USDC);
  // The delegate is one address per person, never the same for two.
  const b = await w.person();
  await w.allow(b, USDC);
  assert.notEqual(w.purse(b.address).delegate, t.delegate);
  w.check();
  // The limit does not stop the person from using their own money for anything else.
  const free: Instruction = { program: TOKEN, accounts: [{ address: w.usdcOf(a.address), writable: true }, { address: w.usdcOf(b.address), writable: true }, { address: a.address, signer: true }], data: concat(u8(3), u64(12n * USDC)) };
  eq(await w.send([free], [a]), null);
});

test('the limit can go up, down, be longer or shorter at any time, and the approval follows', async () => {
  const w = await new World().start();
  const a = await w.person();
  await w.root();
  const set = (most: bigint, until: bigint) => w.send([w.p.allow(a.address, most, until)], [a]);
  for (const [most, time] of [[5n, 1000n], [9n, 2000n], [2n, 10n], [3n, 31n * DAY]] as const) {
    eq(await set(most * USDC, w.now + time), null);
    eq(w.purse(a.address).delegated, most * USDC);
    eq(w.user(a.address).limit, most * USDC);
    w.check();
  }
  eq(await w.charge(a.address, USDC), null);
  eq(w.purse(a.address).delegated, 2n * USDC);
  // A new limit starts from zero used.
  eq(await set(USDC, w.now + 10n), null);
  eq(w.user(a.address).used, 0n);
  eq(await set(0n, w.now + 10n), null);
  eq(w.purse(a.address).delegate, null);
  eq(await set(USDC, w.now), 100);
  eq(await set(USDC, w.now + 32n * DAY), 100);
  // Without the signature of the wallet nothing moves.
  const ix = w.p.allow(a.address, USDC, w.now + 10n);
  eq(await w.send([{ ...ix, accounts: ix.accounts.map((x) => ({ ...x, signer: false })) }], [w.settler]), 101);
  const b = await w.person();
  eq(await w.send([swap(ix, 0, b.address)], [b]), 105);
});

test('a charge goes from the wallet straight to the service and the burn pot, and nothing stays in between', async () => {
  const w = await new World().start();
  const a = await w.person(10n * USDC);
  await w.root();
  eq(await w.charge(a.address, 1000n), 112);
  await w.allow(a, 5n * USDC);
  eq(await w.charge(a.address, 1_000_001n), null);
  const burn = (1_000_001n * TEST_SETTINGS.burnPart) / 10_000n;
  eq(w.holds(a.address), 10n * USDC - 1_000_001n);
  eq(w.tokenAmount(w.p.burnPot), burn);
  eq(w.holds(w.service.address), 1_000_001n - burn);
  eq(w.user(a.address).used, 1_000_001n);
  w.check();
  // The settler cannot name another receiver for either part.
  const thief = await w.person(0n);
  const x = { wallet: a.address, number: w.user(a.address).charges, batch: 0n, plainUses: 1, running: 1000n, groups: [], serviceUsdc: w.usdcOf(w.service.address) };
  const ix = w.p.charge(w.settler.address, x);
  eq(await w.send([swap(ix, 7, w.usdcOf(thief.address))], [w.settler]), 119);
  eq(await w.send([swap(ix, 8, w.usdcOf(thief.address))], [w.settler]), 119);
  eq(await w.send([swap(ix, 8, w.usdcOf(w.service.address))], [w.settler]), 119);
  eq(await w.send([swap(ix, 7, w.p.burnPot)], [w.settler]), 119);
  // Nor charge one wallet under the record of another.
  const b = await w.person();
  await w.allow(b, 5n * USDC);
  eq(await w.send([swap(ix, 4, w.usdcOf(b.address))], [w.settler]), 104);
  eq(await w.send([swap(ix, 3, w.p.user(b.address))], [w.settler]) !== null, true);
  eq(await w.send([swap(swap(ix, 3, w.p.user(b.address)), 4, w.usdcOf(a.address))], [w.settler]) !== null, true);
  eq(w.holds(b.address), 1000n * USDC);
});

test('the service can charge only within the signed limit, time included', async () => {
  const w = await new World().start();
  const a = await w.person(10n * USDC);
  await w.root();
  await w.allow(a, USDC);
  eq(await w.charge(a.address, 1000n), null);
  eq(await w.charge(a.address, USDC), 111);
  // Still possible in the short settling time after the end, not later.
  w.pass(DAY + 3600n);
  eq(await w.charge(a.address, 1000n), null);
  w.pass(1n);
  eq(await w.charge(a.address, 1000n), 112);
});

test('an empty wallet, a taken approval, a bare revoke: the charge fails as a whole and can be repeated with the same number', async () => {
  const w = await new World().start();
  const m = await w.person(0n);
  const v = await w.makeAi(m, 'one', 100_000n);
  const a = await w.person(2n * USDC);
  await w.root();
  await w.allow(a, 5n * USDC);
  const number = w.user(a.address).charges;
  const put = (amount: bigint, over = {}) => w.tokens(w.usdcOf(a.address), w.usdc, a.address, amount, TOKEN, over);
  const ours = { delegate: w.p.user(a.address), delegated: 5n * USDC };
  const go = () => w.charge(a.address, 50_000n, [{ version: v, uses: 1 }], 0, { number });
  put(149_999n, ours);
  eq(await go(), 110);
  put(2n * USDC, { delegate: wallet().address, delegated: 9n * USDC });
  eq(await go(), 113);
  put(2n * USDC, { ...ours, delegated: 149_999n });
  eq(await go(), 113);
  put(2n * USDC, { ...ours, frozen: true });
  eq(await go(), 109);
  put(2n * USDC, ours);
  eq(await w.send([revoke(a.address, w.usdcOf(a.address))], [a]), null);
  eq(await go(), 113);
  // Closed, or given to somebody else.
  w.put(w.usdcOf(a.address), new Uint8Array(0), SYSTEM, 0n);
  eq(await go(), 109);
  w.tokens(w.usdcOf(a.address), w.usdc, m.address, 2n * USDC, TOKEN, ours);
  eq(await go(), 109);
  // Nothing of all that moved a cent or a number.
  eq(w.user(a.address).charges, number);
  eq(w.user(a.address).used, 0n);
  eq(w.holds(m.address), 0n);
  eq(w.tokenAmount(w.p.burnPot), 0n);
  put(2n * USDC);
  await w.ok([w.p.renew(a.address)], [a]);
  eq(await go(), null);
  eq(await go(), 114);
  eq(w.holds(m.address), 100_000n);
  eq(w.holds(a.address), 2n * USDC - 150_000n);
  w.check();
});

test('one button ends everything, gives the rent back and leaves the approval of another app alone', async () => {
  const w = await new World().start();
  const a = await w.person();
  await w.root();
  await w.allow(a, 5n * USDC);
  const old = w.user(a.address);
  // Also while charges are paused.
  await w.ok([w.p.set(w.owner.address, 'paused', 1n)], [w.owner]);
  w.pass(1n);
  const sol = w.lamports(a.address), rent = w.lamports(w.p.user(a.address));
  assert.ok(rent > 0n);
  await w.ok([w.p.endAll(a.address)], [a], w.owner);
  eq(w.lamports(a.address), sol + rent);
  assert.ok(w.gone(w.p.user(a.address)));
  eq(w.purse(a.address).delegate, null);
  await w.ok([w.p.set(w.owner.address, 'paused', 0n)], [w.owner]);
  eq(await w.charge(a.address, 1n, [], 1, { number: old.charges }), 102);
  // Coming back: the numbers go on from a later point, so nothing old can ever be repeated.
  w.pass(1n);
  await w.allow(a, 5n * USDC);
  const u = w.user(a.address);
  assert.ok(u.charges > old.charges && u.nonce > old.nonce && u.era > old.era);
  eq(await w.charge(a.address, 1n, [], 1, { number: old.charges }), 114);
  eq(await w.charge(a.address, 1n), null);
  const other = wallet().address;
  w.tokens(w.usdcOf(a.address), w.usdc, a.address, USDC, TOKEN, { delegate: other, delegated: 7n });
  await w.ok([w.p.endAll(a.address)], [a]);
  eq(w.purse(a.address).delegate, other);
  // With a closed or foreign USDC account it works as well.
  const b = await w.person();
  await w.allow(b, USDC);
  w.put(w.usdcOf(b.address), new Uint8Array(0), SYSTEM, 0n);
  w.pass(1n);
  await w.ok([w.p.endAll(b.address)], [b]);
  assert.ok(w.gone(w.p.user(b.address)));
});

test('opened and ended in the same slot, the record stays so that no number comes twice', async () => {
  const w = await new World().start();
  const a = await w.person();
  await w.allow(a, USDC);
  const before = w.user(a.address);
  await w.ok([w.p.endAll(a.address)], [a]);
  const u = w.user(a.address);
  eq(u.era, before.era + 1n);
  eq(u.limit, 0n);
  eq(w.purse(a.address).delegate, null);
  w.pass(1n);
  await w.ok([w.p.endAll(a.address)], [a]);
  assert.ok(w.gone(w.p.user(a.address)));
});

test('nobody can touch the approval of somebody else', async () => {
  const w = await new World().start();
  const a = await w.person();
  const b = await w.person();
  await w.allow(a, 5n * USDC);
  w.pass(1n);
  for (const s of [b, w.settler, w.owner]) {
    eq(await w.send([swap(w.p.endAll(a.address), 0, s.address)], [s]), 105);
    eq(await w.send([swap(w.p.renew(a.address), 0, s.address)], [s]), 105);
    eq(await w.send([swap(w.p.allow(a.address, 100n * USDC, w.now + 5n), 0, s.address)], [s]), 105);
  }
  // The own record with the USDC account of the other one.
  eq(await w.send([swap(w.p.allow(b.address, USDC, w.now + 5n), 3, w.usdcOf(a.address))], [b]), 104);
  eq(await w.send([swap(w.p.endAll(b.address), 2, w.usdcOf(a.address))], [b]), 104);
  eq(w.purse(a.address).delegated, 5n * USDC);
  w.check();
});

test('fake accounts, fake mints and fake programs are refused', async () => {
  const w = await new World().start();
  const a = await w.person();
  const fakeMint = wallet().address;
  w.mint(fakeMint, 6, TOKEN);
  const ix = w.p.allow(a.address, USDC, w.now + DAY);
  eq(await w.send([swap(ix, 4, fakeMint)], [a]), 108);
  eq(await w.send([swap(ix, 5, TOKEN_2022)], [a]), 109);
  eq(await w.send([swap(ix, 5, SYSTEM)], [a]), 109);
  const copy = wallet().address;
  w.put(copy, w.data(w.p.config)!, SYSTEM);
  eq(await w.send([swap(ix, 1, copy)], [a]), 102);
  eq(await w.send([swap(ix, 1, w.p.pots)], [a]), 103);
  eq(await w.send([swap(ix, 2, w.p.pots)], [a]), 103);
  const rich = wallet().address;
  const data = w.data(w.p.user(a.address))!;
  w.put(rich, data, TOKEN);
  eq(await w.send([swap(ix, 2, rich)], [a]), 102);
  w.check();
});

test('a record is made once, by anybody, also when somebody sent SOL to its address before', async () => {
  const w = await new World().start();
  const a = wallet();
  w.fund(a.address);
  w.fund(w.p.user(a.address), 1_000_000n);
  await w.ok([w.p.openUser(w.owner.address, a.address)], [w.owner]);
  eq(w.user(a.address).wallet, a.address);
  eq(w.user(a.address).limit, 0n);
  eq(await w.send([w.p.openUser(a.address, a.address)], [a]), 102);
  eq(await w.send([swap(w.p.openUser(a.address, wallet().address), 2, w.p.user(a.address))], [a]), 104);
});

test('unread bytes and unknown instructions are refused', async () => {
  const w = await new World().start();
  const a = await w.person();
  const ix = w.p.allow(a.address, 1n, w.now + 5n);
  eq(await w.send([{ ...ix, data: concat(ix.data, u8(0)) }], [a]), 100);
  eq(await w.send([{ ...ix, data: ix.data.slice(0, -1) }], [a]), 100);
  // The numbers of things that no longer exist lead nowhere.
  for (const k of [5, 6, 9, 11, 12, 17, 29, 35, 39, 46, 52, 255]) eq(await w.send([{ ...ix, data: u8(k) }], [a]), 100);
  eq(await w.send([{ ...ix, data: new Uint8Array(0) }], [a]), 100);
});

test('the same charge cannot be applied twice', async () => {
  const w = await new World().start();
  const a = await w.person();
  await w.root();
  await w.allow(a, 5n * USDC);
  const first = w.user(a.address).charges;
  eq(await w.charge(a.address, 1000n, [], 1, { number: first }), null);
  eq(await w.charge(a.address, 1000n, [], 1, { number: first }), 114);
  eq(await w.charge(a.address, 1000n, [], 1, { number: first + 2n }), 114);
  eq(w.user(a.address).spentTotal, 1000n);
  eq(w.holds(a.address), 1000n * USDC - 1000n);
});

test('only the service can charge, and only after the receipts of the batch are written', async () => {
  const w = await new World().start();
  const a = await w.person();
  await w.allow(a, 5n * USDC);
  eq(await w.charge(a.address, 1000n, [], 1, { batch: 0n }), 114);
  await w.root();
  eq(await w.charge(a.address, 1000n, [], 1, { batch: 1n }), 114);
  const thief = await w.person();
  eq(await w.charge(a.address, 1000n, [], 1, { settler: thief }), 105);
  eq(await w.charge(a.address, 1000n, [], 1, { settler: w.owner }), 105);
  eq(await w.charge(a.address, 1000n), null);
  // After a change of the service account the old one can do nothing any more.
  const fresh = wallet();
  w.fund(fresh.address);
  await w.ok([w.p.set(w.owner.address, 'settler', fresh.address)], [w.owner]);
  eq(await w.charge(a.address, 1000n), 105);
  eq(await w.charge(a.address, 1000n, [], 1, { settler: fresh }), null);
});

test('the running part has a ceiling per use, and charges have a ceiling per hour', async () => {
  const w = await new World().start({ hourLimit: 5n * USDC });
  const a = await w.person();
  await w.root();
  await w.allow(a, 100n * USDC);
  eq(await w.charge(a.address, 2n * USDC + 1n), 115);
  eq(await w.charge(a.address, 4n * USDC, [], 2), null);
  eq(await w.charge(a.address, 1n * USDC + 1n), 116);
  eq(await w.charge(a.address, 1n * USDC), null);
  eq(await w.charge(a.address, 1n), 116);
  w.pass(3600n);
  eq(await w.charge(a.address, 1n), null);
  w.check();
});

test('pausing stops everything that takes from a wallet and nothing that ends an approval', async () => {
  const w = await new World().start();
  const m = await w.person(0n);
  const a = await w.person();
  const v = await w.makeAi(m, 'paused-one', 100_000n);
  await w.root();
  await w.allow(a, 2n * USDC);
  const nonce = w.user(a.address).nonce;
  const job = w.p.job(a.address, nonce);
  await w.ok([w.p.postJob(a.address, { nonce, version: v, most: USDC, deadline: w.now + 100n, hires: 0, spec: anyHash() })], [a]);
  await w.ok([w.p.set(w.owner.address, 'paused', 1n)], [w.owner]);
  eq(await w.charge(a.address, 1000n), 107);
  eq(await w.send([w.p.allow(a.address, 3n * USDC, w.now + 2n * DAY)], [a]), 107);
  eq(await w.send([w.p.postRoot(w.settler.address, w.pots().batches, anyHash(), 1)], [w.settler]), 107);
  eq(await w.send([w.p.passJob(w.settler.address, { job, wallet: a.address, running: 0n, result: anyHash() })], [w.settler]), 107);
  eq(await w.send([w.p.endJob(a.address, { job, wallet: a.address, payer: a.address })], [a]), null);
  eq(w.purse(a.address).delegated, 2n * USDC);
  w.check();
  eq(await w.send([w.p.endAll(a.address)], [a]), null);
  eq(w.purse(a.address).delegate, null);
  eq(w.holds(a.address), 1000n * USDC);
});

test('the service account in the settings decides where the service part goes, and a broken one stops charges', async () => {
  const w = await new World().start();
  const a = await w.person();
  await w.root();
  await w.allow(a, 10n * USDC);
  const next = wallet();
  await w.ok([w.p.set(w.owner.address, 'service', next.address)], [w.owner]);
  eq(w.config().serviceUsdc, w.usdcOf(next.address));
  eq(await w.charge(a.address, 1000n), 109);
  w.tokens(w.usdcOf(next.address), w.usdc, w.service.address, 0n);
  eq(await w.charge(a.address, 1000n), 119);
  w.tokens(w.usdcOf(next.address), w.usdc, next.address, 0n);
  eq(await w.charge(a.address, 1000n), null);
  assert.ok(w.holds(next.address) > 0n);
  eq(w.holds(w.service.address), 0n);
  // What was paid is written into the transaction.
  eq(readPaid(w.lastReturn).total, 1000n);
});

test('batches are numbered without gaps and their roots stay readable', async () => {
  const w = await new World().start();
  const { readRoot, toHex } = await import('ferus-sdk/chain');
  const roots: Uint8Array[] = [];
  for (let i = 0n; i < 203n; i++) {
    const root = anyHash();
    roots.push(root);
    await w.ok([w.p.postRoot(w.settler.address, i, root, 7)], [w.settler]);
  }
  for (const i of [0n, 1n, 199n, 200n, 202n]) {
    const got = readRoot(w.data(w.p.rootsPage(i))!, i)!;
    eq(got.root, toHex(roots[Number(i)]!));
    eq(got.count, 7);
  }
  eq(readRoot(w.data(w.p.rootsPage(203n))!, 203n), null);
  eq(await w.send([w.p.postRoot(w.settler.address, 5n, anyHash(), 1)], [w.settler]), 114);
  eq(await w.send([w.p.postRoot(w.settler.address, 204n, anyHash(), 1)], [w.settler]), 114);
  // The right number on the wrong page.
  eq(await w.send([swap(w.p.postRoot(w.settler.address, 203n, anyHash(), 1), 3, w.p.rootsPage(0n))], [w.settler]), 104);
  const thief = await w.person();
  eq(await w.send([w.p.postRoot(thief.address, 203n, anyHash(), 1)], [thief]), 105);
});
