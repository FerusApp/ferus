/** The money path on a real validator on this machine: a whole family line paid in one transaction, a job, a bounty, a lock and a burn. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { ChainError, checkReceipt, concat, merkleProof, merkleRoot, readAi, readBounty, readConfig, readJob, readPots, readRoot, readSupply, readTokenAccount, readUser, revoke, readVersion, receiptLeaf, SYSTEM, TOKEN, TOKEN_2022, fromHex, tokenAddress, u64, u8, type Instruction, type Receipt, type Signer } from 'ferus-sdk/chain';
import { LocalChain, signer } from '../dev/chain.ts';

const dir = mkdtempSync(join(tmpdir(), 'ferus-chain-'));
const c = new LocalChain(dir, 8941);
const USDC = 1_000_000n;
const hash = () => new Uint8Array(randomBytes(32));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const user = async (w: string) => readUser((await c.rpc.account(c.p.user(w)))!.data);
const pots = async () => readPots((await c.rpc.account(c.p.pots))!.data);
const purse = async (w: string) => readTokenAccount((await c.rpc.account(tokenAddress(w, c.state.usdc)))!.data);
const holds = async (w: string) => (await purse(w)).amount;
const now = () => BigInt(Math.floor(Date.now() / 1000));
const receivers = () => ({ serviceUsdc: tokenAddress(c.w.service.address, c.state.usdc) });
const tokens = async (a: string) => readTokenAccount((await c.rpc.account(a))!.data).amount;
/** Somebody with 100 USDC in their own wallet. */
async function person(): Promise<Signer> {
  const s = signer([...randomBytes(32)]);
  await c.drop(s.address, 100n * USDC);
  return s;
}
async function makeAi(maker: Signer, name: string, amount: bigint, parent?: string): Promise<string> {
  await c.send([c.p.createAi(maker.address, name), c.p.publish(maker.address, { name, number: 1, amount, content: hash(), ...(parent ? { parent } : {}) })], [maker]);
  const v = c.p.version(c.p.ai(name), 1);
  await c.send([c.p.setVersion(c.w.settler.address, name, v, true, hash())], [c.w.settler]);
  return v;
}
let a: Signer, m: Signer[], line: string[], top: string, first: bigint;
before(async () => { await c.start({ fresh: true }); await c.init({ burnPart: 2500n }); });
after(async () => { await c.stop(); rmSync(dir, { recursive: true, force: true }); });

test('a whole family line of six makers is paid in one transaction, with receipts under a root', async (t) => {
  [a, ...m] = await Promise.all([person(), ...Array.from({ length: 6 }, () => person())]);
  let parent: string | undefined;
  for (const [i, x] of m.entries()) parent = await makeAi(x, `line-${i}`, BigInt(i + 1) * 10_000n, parent);
  top = parent!;
  line = readVersion((await c.rpc.account(top))!.data).line.map((l) => l.account);
  assert.deepEqual(line, m.map((x) => tokenAddress(x.address, c.state.usdc)));
  // The first time: the record and the approval with one signature.
  await c.send([c.p.openUser(a.address, a.address), c.p.allow(a.address, 20n * USDC, now() + 86_400n)], [a]);
  const before = await purse(a.address);
  assert.deepEqual([before.amount, before.delegate, before.delegated], [100n * USDC, c.p.user(a.address), 20n * USDC]);
  first = (await user(a.address)).charges;
  const receipts: Receipt[] = [1, 2, 3].map((i) => ({ id: `r${i}`, wallet: a.address, kind: 'chat', ai: 'line-5', version: 1, model: 'glm', host: 'Venice', shown: '220000', paid: '214000', at: '2026-12-25T00:00:00Z', words: 'ab' }));
  const leaves = receipts.map(receiptLeaf);
  const running = 4_000n * 3n;
  const sig = await c.send([
    c.p.postRoot(c.w.settler.address, 0n, fromHex(merkleRoot(leaves)), 3),
    c.p.charge(c.w.settler.address, { wallet: a.address, number: first, batch: 0n, plainUses: 0, running, groups: [{ version: top, uses: 3, line }], ...receivers() }),
  ], [c.w.settler]);
  assert.equal(await holds(a.address), 100n * USDC - 3n * 210_000n - running);
  for (const [i, x] of m.entries()) assert.equal(await holds(x.address), 100n * USDC + BigInt(i + 1) * 30_000n);
  assert.equal(await tokens(c.p.burnPot), (running * 2500n) / 10_000n);
  assert.equal(await holds(c.w.service.address), running - (running * 2500n) / 10_000n);
  const root = readRoot((await c.rpc.account(c.p.rootsPage(0n)))!.data, 0n)!;
  assert.ok(checkReceipt(receipts[1]!, merkleProof(leaves, 1), root.root));
  assert.ok(!checkReceipt({ ...receipts[1]!, paid: '1' }, merkleProof(leaves, 1), root.root));
  const tx = await c.rpc.call<{ meta: { fee: number; computeUnitsConsumed: number } }>('getTransaction', [sig, { encoding: 'base64', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }]);
  t.diagnostic(`fee ${tx.meta.fee} lamports, ${tx.meta.computeUnitsConsumed} compute units`);
});
test('the same charge cannot be sent twice, and a bare revoke in any wallet app stops the next one', async () => {
  const go = (number: bigint) => c.send([c.p.charge(c.w.settler.address, { wallet: a.address, number, batch: 0n, plainUses: 0, running: 0n, groups: [{ version: top, uses: 1, line }], ...receivers() })], [c.w.settler]);
  await assert.rejects(go(first), (e) => e instanceof ChainError && e.refusal === 114);
  await c.send([revoke(a.address, tokenAddress(a.address, c.state.usdc))], [a]);
  const had = await holds(a.address);
  await assert.rejects(go(first + 1n), (e) => e instanceof ChainError && e.refusal === 113);
  await c.send([c.p.renew(a.address)], [a]);
  await go(first + 1n);
  assert.equal(await holds(a.address), had - 210_000n);
});
test('a job leaves the USDC in the wallet, a pass pays everybody from there, and another one takes nothing', async (t) => {
  const post = async (most: bigint) => { const nonce = (await user(a.address)).nonce; await c.send([c.p.postJob(a.address, { nonce, version: top, most, deadline: now() + 600n, hires: 0, spec: hash() })], [a]); return c.p.job(a.address, nonce); };
  const start = await holds(a.address);
  const one = await post(USDC);
  assert.equal(readJob((await c.rpc.account(one))!.data).most, USDC);
  assert.equal(await holds(a.address), start);
  // The pass and the payment of everybody in one transaction.
  const sig = await c.send([
    c.p.passJob(c.w.settler.address, { job: one, wallet: a.address, running: 50_000n, result: hash() }),
    c.p.payJob(c.w.settler.address, { job: one, wallet: a.address, payer: a.address, running: true, parts: [{ index: 0, version: top, line }], ...receivers() }),
  ], [c.w.settler]);
  const tx = await c.rpc.call<{ meta: { computeUnitsConsumed: number } }>('getTransaction', [sig, { encoding: 'base64', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }]);
  t.diagnostic(`${tx.meta.computeUnitsConsumed} compute units`);
  assert.equal(await holds(a.address), start - 260_000n);
  assert.equal(await c.rpc.account(one), null);
  const two = await post(USDC);
  await c.send([c.p.endJob(c.w.settler.address, { job: two, wallet: a.address, payer: a.address })], [c.w.settler]);
  assert.equal(await holds(a.address), start - 260_000n);
  assert.equal(await c.rpc.account(two), null);
});
test('a prize goes from wallet to wallet after the waiting time', async () => {
  const nonce = (await user(a.address)).nonce;
  const b = c.p.bounty(a.address, nonce);
  const start = await holds(a.address);
  await c.send([c.p.postBounty(a.address, { nonce, prize: 2n * USDC, deadline: now() + 600n, spec: hash() })], [a]);
  assert.equal(await holds(a.address), start);
  await c.send([c.p.nameWinner(c.w.settler.address, b, 'line-0', hash())], [c.w.settler]);
  assert.equal(readBounty((await c.rpc.account(b))!.data).winner, m[0]!.address);
  await assert.rejects(c.send([c.p.payBounty(b, m[0]!.address, a.address)], [c.w.owner]), (e) => e instanceof ChainError && e.refusal === 125);
  await wait(6500);
  const before = await holds(m[0]!.address);
  await c.send([c.p.payBounty(b, m[0]!.address, a.address)], [c.w.owner]);
  assert.equal(await holds(m[0]!.address), before + 2n * USDC);
  assert.equal(await holds(a.address), start - 2n * USDC);
});
test('$FERUS on the newer token program: lock, case, answer, burn after the wait, and the supply drops', async () => {
  const x = m[0]!;
  await c.giveFerus(x.address, 5_000n * USDC);
  const from = tokenAddress(x.address, c.state.ferus, TOKEN_2022);
  await c.send([c.p.setToken(c.w.owner.address, c.state.ferus, TOKEN_2022, 1_000n * USDC)], [c.w.owner]);
  await c.send([c.p.lock(x.address, 'line-0', from, c.state.ferus, TOKEN_2022, 1_000n * USDC)], [x]);
  await c.send([c.p.openCase(c.w.settler.address, 'line-0', hash())], [c.w.settler]);
  const burn = () => c.send([c.p.closeCase(c.w.settler.address, 'line-0', true, c.state.ferus, TOKEN_2022)], [c.w.settler]);
  await assert.rejects(burn(), (e) => e instanceof ChainError && e.refusal === 125);
  const supply = async () => readSupply((await c.rpc.account(c.state.ferus))!.data);
  const old = await supply();
  await wait(21_500);
  await burn();
  assert.equal(await supply(), old - 1_000n * USDC);
  assert.equal(readAi((await c.rpc.account(c.p.ai('line-0')))!.data).status, 'burned');
});
test('the burn part buys and burns in one transaction', async () => {
  const k = c.w.keeper;
  const seller = await person();
  await c.giveFerus(seller.address, 1_000n * USDC);
  await c.giveUsdc(k.address, 1n);
  await c.send([c.p.set(c.w.owner.address, 'keeper', k.address), c.p.set(c.w.owner.address, 'burnMax', 10n * USDC), c.p.set(c.w.owner.address, 'burnGap', 1n)], [c.w.owner]);
  const part = await tokens(c.p.burnPot);
  assert.ok(part > 0n);
  const move = (from: string, mint: string, to: string, owner: string, amount: bigint, program: string): Instruction => ({ program, accounts: [{ address: from, writable: true }, { address: mint }, { address: to, writable: true }, { address: owner, signer: true }], data: concat(u8(12), u64(amount), u8(6)) });
  const supply = readSupply((await c.rpc.account(c.state.ferus))!.data);
  const mine = tokenAddress(k.address, c.state.usdc);
  await c.send([
    c.p.openBurn(k.address, mine, part, 40n * USDC),
    move(mine, c.state.usdc, tokenAddress(seller.address, c.state.usdc), k.address, part, TOKEN),
    move(tokenAddress(seller.address, c.state.ferus, TOKEN_2022), c.state.ferus, c.p.burnBox(c.state.ferus), seller.address, 42n * USDC, TOKEN_2022),
    c.p.closeBurn(k.address, c.state.ferus, TOKEN_2022),
  ], [k, seller]);
  assert.equal(readSupply((await c.rpc.account(c.state.ferus))!.data), supply - 42n * USDC);
  assert.equal(await tokens(c.p.burnPot), 0n);
  await c.send([c.p.set(c.w.owner.address, 'keeper', SYSTEM)], [c.w.owner]);
  assert.equal(readConfig((await c.rpc.account(c.p.config))!.data).keeper, SYSTEM);
});
test('in the end one signature ends everything, and the program holds nothing of anybody', async () => {
  const had = await holds(a.address);
  await c.send([c.p.endAll(a.address)], [a]);
  const x = await purse(a.address);
  assert.deepEqual([x.delegate, x.amount], [null, had]);
  assert.equal(await c.rpc.account(c.p.user(a.address)), null);
  // Every USDC account that a program address owns: only the burn pot, and it is empty after the burn.
  const all = await c.rpc.call<{ pubkey: string }[]>('getProgramAccounts', [TOKEN, { encoding: 'base64', filters: [{ dataSize: 165 }, { memcmp: { offset: 0, bytes: c.state.usdc } }] }]);
  const pdas = new Set([c.p.config, c.p.pots, ...(await c.rpc.programAccounts(c.p.id, 3)).map((u) => u.address), ...(await c.rpc.programAccounts(c.p.id, 6)).map((u) => u.address), ...(await c.rpc.programAccounts(c.p.id, 8)).map((u) => u.address)]);
  const ours: string[] = [];
  for (const t of all) { const o = readTokenAccount((await c.rpc.account(t.pubkey))!.data); if (pdas.has(o.owner)) ours.push(t.pubkey); }
  assert.deepEqual(ours, [c.p.burnPot]);
  assert.equal((await pots()).burning, 0n);
});
