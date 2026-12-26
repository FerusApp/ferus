/** Every instruction, with every account in it swapped for a wrong one. All of these must be refused. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addressBytes, SYSTEM, TOKEN, TOKEN_2022, u64, u8, concat, type Instruction, type Signer } from 'ferus-sdk/chain';
import { anyHash, DAY, USDC, wallet, World } from './world.ts';

/** Places where another address is a real choice of the person who signs. */
const FREE: Record<string, number[]> = {
  openUser: [0], // whoever pays the rent
  createAi: [0], // whoever is first gets the name
  openBurn: [4], // the keeper says where the money goes, the burn closes the circle
  finishUnlock: [5],
  postRoot: [4], // not looked at while the page exists
  endPlanOver: [0], // everybody may tidy up what is over
  endBounty: [0],
  endBountyOver: [0],
};
/** Not looked at when somebody else than the wallet ends something, because then no approval changes. */
const UNUSED: Record<string, number[]> = { endPlanOver: [1, 3, 4, 5], endBountyOver: [1, 3, 4, 5], endJobService: [3, 4, 5], payJobOwn: [2, 7, 8] };

/** Places where another real AI is a fair choice of the one who signs. */
const ANY_AI: Record<string, number> = { publish: 6, postJob: 7, postPlan: 7, addPart: 3, nameWinner: 3 };

/** Places where the service names what it is about. The limits of that job or bounty hold, not those of the swapped one. */
const ANY_USER: Record<string, number> = { addPart: 2, nameWinner: 2 };

test('every instruction refuses every wrong account and every missing signature', async (t) => {
  const w = await new World().start({ burnPart: 5000n });
  const maker = await w.person(5n * USDC);
  const user = await w.person(500n * USDC);
  const thief = await w.person(100n * USDC);
  const keeper = await w.person();
  w.tokens(w.ferusOf(maker.address), w.ferus, maker.address, 1_000_000n * USDC, TOKEN_2022);
  w.tokens(w.ferusOf(thief.address), w.ferus, thief.address, 1_000_000n * USDC, TOKEN_2022);
  const other = await w.makeAi(thief, 'thief', USDC);
  await w.allow(thief, 50n * USDC);
  await w.root();
  const from = w.user(thief.address).nonce;
  const thiefJob = w.p.job(thief.address, from);
  await w.ok([w.p.postJob(thief.address, { nonce: from, version: other, most: 5n * USDC, deadline: w.now + 30n * DAY, hires: 2, spec: anyHash() })], [thief]);
  const thiefBounty = w.p.bounty(thief.address, from + 1n);
  await w.ok([w.p.postBounty(thief.address, { nonce: from + 1n, prize: 5n * USDC, deadline: w.now + 30n * DAY, spec: anyHash() })], [thief]);
  const thiefPlan = w.p.plan(thief.address, from + 2n);
  await w.ok([w.p.postPlan(thief.address, { nonce: from + 2n, version: other, most: USDC, runs: 2n, gap: DAY, first: 0n, runTime: DAY, hires: 0, spec: anyHash() })], [thief]);

  const wrong = (): string[] => [
    w.p.config, w.p.pots, w.p.burnPot, w.p.user(thief.address), w.p.ai('thief'), other, thiefJob, thiefBounty, thiefPlan, w.usdcOf(w.service.address), w.usdcOf(thief.address), w.ferusOf(thief.address),
    w.p.rootsPage(0n), thief.address, wallet().address, SYSTEM, TOKEN, w.usdc, w.ferus, w.p.lockBox(w.ferus), w.p.burnBox(w.ferus),
  ];
  let tried = 0;
  const accepted: string[] = [];
  /** Tries all wrong forms of an instruction, then the right one. */
  async function go(name: string, ix: Instruction, signers: Signer[], around: (ix: Instruction) => Instruction[] = (x) => [x], extra: Signer[] = []) {
    const payer = w.owner;
    for (let i = 0; i < ix.accounts.length; i++) {
      const at = ix.accounts[i]!;
      const put = (a: Partial<typeof at>): Instruction => ({ ...ix, accounts: ix.accounts.map((x, k) => (k === i ? { ...x, ...a } : x)) });
      const attempt = async (what: string, bad: Instruction, who: Signer[]) => {
        tried++;
        if ((await w.send(around(bad), [...who, ...extra], payer)) === null) accepted.push(`${name} account ${i} ${what}`);
      };
      if (at.signer) {
        // Somebody else signs in this place, or the right one is named and does not sign.
        if (!FREE[name]?.includes(i)) await attempt('signed by a stranger', put({ address: thief.address }), [...signers.filter((s) => s.address !== at.address), thief]);
        if (at.address !== payer.address) await attempt('without signature', put({ signer: false }), signers.filter((s) => s.address !== at.address));
        continue;
      }
      if (FREE[name]?.includes(i) || UNUSED[name]?.includes(i)) continue;
      // An exact copy of the account that belongs to somebody else's program.
      const data = w.data(at.address);
      if (data && data.length > 0 && w.ownerOf(at.address) === w.id) {
        const copy = wallet().address;
        w.put(copy, data, SYSTEM);
        await attempt('exact copy', put({ address: copy }), signers);
      }
      for (const a of new Set(wrong())) {
        if (a === at.address || (ANY_AI[name] === i && (a === other || a === w.p.ai('thief') || (a === SYSTEM && name.startsWith('post'))))) continue;
        if (ANY_USER[name] === i && [thiefJob, thiefBounty].includes(a)) continue;
        // Program ids can not be written to.
        const read = a === SYSTEM || a === TOKEN;
        await attempt(`swapped for ${a.slice(0, 6)}`, put(read ? { address: a, writable: false } : { address: a }), signers);
      }
    }
    const short = { ...ix, accounts: ix.accounts.slice(0, -1) };
    if (!['publish', 'payBountyOwn'].includes(name)) { tried++; if ((await w.send(around(short), [...signers, ...extra], payer)) === null) accepted.push(`${name} with an account less`); }
    tried += 2;
    if ((await w.send(around({ ...ix, data: concat(ix.data, u8(0)) }), [...signers, ...extra], payer)) === null) accepted.push(`${name} with a byte more`);
    if (ix.data.length > 1 && (await w.send(around({ ...ix, data: ix.data.slice(0, -1) }), [...signers, ...extra], payer)) === null) accepted.push(`${name} with a byte less`);
    const r = await w.send(around(ix), [...signers, ...extra], payer);
    assert.equal(r, null, `${name} itself failed with ${r}. Accepted: ${accepted.join(', ')}`);
    if (!name.startsWith('openBurn')) w.check();
  }
  const p = w.p;
  const fresh = wallet();
  w.fund(fresh.address);
  await go('openUser', p.openUser(user.address, fresh.address), [user]);
  await go('allow', p.allow(user.address, 50n * USDC, w.now + 30n * DAY), [user]);
  await go('renew', p.renew(user.address), [user]);
  await go('createAi', p.createAi(maker.address, 'one'), [maker]);
  await go('publish', p.publish(maker.address, { name: 'one', number: 1, amount: USDC, content: anyHash() }), [maker]);
  const v1 = p.version(p.ai('one'), 1);
  await go('setVersion', p.setVersion(w.settler.address, 'one', v1, true, anyHash()), [w.settler]);
  await go('createAi', p.createAi(maker.address, 'two'), [maker]);
  await go('publish', p.publish(maker.address, { name: 'two', number: 1, amount: USDC, content: anyHash(), parent: v1 }), [maker]);
  const v2 = p.version(p.ai('two'), 1);
  await go('setVersion', p.setVersion(w.settler.address, 'two', v2, true, anyHash()), [w.settler]);
  await go('postRoot', p.postRoot(w.settler.address, 1n, anyHash(), 3), [w.settler]);
  const line = [maker.address, maker.address].map(w.usdcOf), serviceUsdc = w.usdcOf(w.service.address);
  await go('charge', p.charge(w.settler.address, { wallet: user.address, number: w.user(user.address).charges, batch: 1n, plainUses: 1, running: USDC, groups: [{ version: v2, uses: 2, line }], serviceUsdc }), [w.settler]);
  await go('setToken', p.setToken(w.owner.address, w.ferus, TOKEN_2022, 1000n), [w.owner]);
  await go('set', p.set(w.owner.address, 'keeper', keeper.address), [w.owner]);
  await w.ok([p.set(w.owner.address, 'burnMax', USDC), p.set(w.owner.address, 'burnGap', 10n)], [w.owner]);
  await go('lock', p.lock(maker.address, 'one', w.ferusOf(maker.address), w.ferus, TOKEN_2022, 1000n), [maker]);
  await go('lock', p.lock(maker.address, 'two', w.ferusOf(maker.address), w.ferus, TOKEN_2022, 1000n), [maker]);
  await w.ok([p.setVersion(w.settler.address, 'two', v2, true, anyHash())], [w.settler]);
  await go('openCase', p.openCase(w.settler.address, 'one', anyHash()), [w.settler]);
  await go('answerCase', p.answerCase(maker.address, 'one', anyHash()), [maker]);
  w.pass(3n * DAY);
  await go('closeCase', p.closeCase(w.owner.address, 'one', true, w.ferus, TOKEN_2022), [w.owner]);
  // Work on version two.
  let n = w.user(user.address).nonce;
  const jobOf = (nonce: bigint, payer = user.address) => ({ job: p.job(user.address, nonce), wallet: user.address, payer });
  const post = (nonce: bigint) => p.postJob(user.address, { nonce, version: v2, most: 20n * USDC, deadline: w.now + 20n * DAY, hires: 2, spec: anyHash() });
  await go('postJob', post(n), [user]);
  await go('addPart', p.addPart(w.settler.address, jobOf(n).job, v2), [w.settler]);
  await go('passJob', p.passJob(w.settler.address, { job: jobOf(n).job, wallet: user.address, running: 5n, result: anyHash() }), [w.settler]);
  const part = (index: number) => ({ index, version: v2, line });
  await go('payJob', p.payJob(w.settler.address, { ...jobOf(n), running: true, parts: [part(1)], serviceUsdc }), [w.settler]);
  await go('payJobOwn', p.payJob(user.address, { ...jobOf(n), running: false, parts: [part(0)], serviceUsdc }), [user]);
  assert.ok(w.gone(jobOf(n).job));
  await w.ok([post(++n)], [user]);
  await go('endJob', p.endJob(user.address, jobOf(n)), [user]);
  await w.ok([post(++n)], [user]);
  await go('endJobService', p.endJob(w.settler.address, jobOf(n)), [w.settler]);
  const newPlan = (nonce: bigint, runs: bigint) => p.postPlan(user.address, { nonce, version: v2, most: 5n * USDC, runs, gap: DAY, first: 0n, runTime: DAY, hires: 0, spec: anyHash() });
  await go('postPlan', newPlan(++n, 1n), [user]);
  const plan = p.plan(user.address, n);
  await go('runPlan', p.runPlan(w.settler.address, { plan, wallet: user.address, jobNonce: ++n, version: v2 }), [w.settler]);
  await go('endPlanOver', p.endPlan(keeper.address, plan, user.address), [keeper]);
  await w.ok([newPlan(++n, 3n)], [user]);
  await go('endPlan', p.endPlan(user.address, p.plan(user.address, n)), [user]);
  const newBounty = (nonce: bigint, time = 9n * DAY) => p.postBounty(user.address, { nonce, prize: 5n * USDC, deadline: w.now + time, spec: anyHash() });
  await go('postBounty', newBounty(++n), [user]);
  const bounty = p.bounty(user.address, n);
  await w.ok([p.endAll(user.address)], [user]);
  await go('coverBounty', p.coverBounty(user.address, bounty), [user]);
  await go('nameWinner', p.nameWinner(w.settler.address, bounty, 'two', anyHash()), [w.settler]);
  await go('dropWinner', p.dropWinner(w.owner.address, bounty, user.address), [w.owner]);
  await w.ok([p.nameWinner(w.settler.address, bounty, 'two', anyHash())], [w.settler]);
  w.pass(2n * DAY);
  await go('payBounty', p.payBounty(bounty, maker.address, user.address), []);
  n = w.user(user.address).nonce;
  await w.ok([newBounty(n)], [user]);
  await w.ok([p.nameWinner(w.settler.address, p.bounty(user.address, n), 'two', anyHash())], [w.settler]);
  await w.ok([newBounty(n + 1n, DAY)], [user]);
  await w.ok([newBounty(n + 2n, DAY)], [user]);
  w.pass(DAY + 1n);
  await go('payBountyOwn', p.payBounty(p.bounty(user.address, n), maker.address, user.address, true), [user]);
  await go('endBounty', p.endBounty(user.address, p.bounty(user.address, n + 1n)), [user]);
  await go('endBountyOver', p.endBounty(keeper.address, p.bounty(user.address, n + 2n), user.address), [keeper]);
  await go('endAll', p.endAll(user.address), [user]);
  await go('startUnlock', p.startUnlock(maker.address, 'two'), [maker]);
  w.pass(8n * DAY);
  await go('finishUnlock', p.finishUnlock(maker.address, 'two', w.ferusOf(maker.address), w.ferus, TOKEN_2022), [maker]);
  // The burn, as a pair with a purchase in the middle.
  const buy: Instruction = {
    program: TOKEN_2022, data: concat(u8(12), u64(50n), u8(6)),
    accounts: [{ address: w.ferusOf(maker.address), writable: true }, { address: w.ferus }, { address: p.burnBox(w.ferus), writable: true }, { address: maker.address, signer: true }],
  };
  const openB = p.openBurn(keeper.address, w.usdcOf(keeper.address), 5n, 50n);
  const closeB = p.closeBurn(keeper.address, w.ferus, TOKEN_2022);
  await go('openBurn', openB, [keeper], (x) => [x, buy, closeB], [maker]);
  w.pass(11n);
  await go('closeBurn', closeB, [keeper], (x) => [openB, buy, x], [maker]);
  await w.ok([p.set(w.owner.address, 'authority', fresh.address)], [w.owner]);
  await go('acceptAuthority', p.acceptAuthority(fresh.address), [fresh]);
  t.diagnostic(`${tried} wrong forms tried`);
  assert.deepEqual(accepted, []);
  w.check();
});
