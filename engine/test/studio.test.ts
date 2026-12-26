import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Signer } from 'ferus-sdk/chain';
import { DAY, USDC } from '../../program/tests/world.ts';
import { ask } from '../src/ask.ts';
import { png } from '../dev/stand-ins.ts';
import { Studio, type Draft } from '../src/studio.ts';
import { store } from '../src/store.ts';
import { bench } from '../src/tools/bench.ts';
import { Stopped } from '../src/safety.ts';
import { down, RATES, setup as base, up } from './stand.ts';

before(up);
after(async () => { await down(); await bench.close(); });
async function setup() {
  const t = await base();
  const studio = new Studio(t.db, t.shop, t.lib);
  const make = async (s: Signer, d: Draft) => {
    const r = await studio.test(s.address, d, null);
    const p = await studio.publish(s.address, d);
    await t.w.ok(p.instructions, [s]);
    return { ...r, ...p, row: await studio.open(p.name, p.number) };
  };
  const use = async (s: Signer, name: string, version?: number) => {
    const g = ask(t.shop, { wallet: s.address, ai: t.lib.find(name, version), turns: [{ role: 'user', text: 'Is my plan any good?' }] }, null);
    for (;;) { const n = await g.next(); if (n.done) return n.value; }
  };
  const rich = async () => { const s = await t.w.person(50n * USDC); await t.w.allow(s, 50n * USDC); return s; };
  return { ...t, studio, make, use, rich };
}
const D = (over: Partial<Draft> = {}): Draft => ({ name: 'straight-answers', title: 'Straight Answers', about: 'Reads what you give it and says what is wrong with it.', instructions: 'You read plans and say plainly what is wrong with them. Be kind and short.', questions: ['What is wrong with my plan?'], model: 'glm-5.3-flash-uncensored', tools: [], files: [], amount: '30000', ...over });

test('from a draft to a listed AI, and somebody builds on it: both are paid along the line', async () => {
  const { studio, make, use, rich, a: maker, w, till, lib, shop, db } = await setup();
  const id = studio.save(maker.address, null, D());
  await assert.rejects(studio.publish(maker.address, studio.draft(maker.address, id).value), /not been tested/);
  const one = await make(maker, studio.draft(maker.address, id).value);
  assert.equal(one.row.state, 'live');
  assert.ok(one.result.pass && one.receipt.paid <= one.receipt.shown);
  const child = await rich();
  const two = await make(child, D({ name: 'deck-reader', title: 'Deck Reader', about: 'Looks at slides the way an investor would do it.', instructions: 'You look at slides one after the other and say what an investor thinks.', amount: '20000', base: { ai: 'straight-answers', version: 1 } }));
  assert.deepEqual(two.row.line_sum, 50_000);
  assert.deepEqual(lib.find('deck-reader').layers.map((l) => l.title), ['Straight Answers', 'Deck Reader']);
  assert.deepEqual(lib.children('straight-answers').map((c) => c.name), ['deck-reader']);
  await till.settle('all');
  const had = [w.holds(maker.address), w.holds(child.address)];
  const guest = await rich();
  const r = await use(guest, 'deck-reader');
  assert.equal(r.paid - r.running, 50_000);
  await till.settle('all');
  assert.equal(w.holds(maker.address) - had[0]!, 30_000n);
  assert.equal(w.holds(child.address) - had[1]!, 20_000n);
  w.check();
  const s = store(shop, lib, db, RATES, {});
  assert.equal(s.all, 2);
  assert.ok(s.cards.every((c) => BigInt(c.price) > BigInt(c.makers)));
  assert.equal(s.cards.find((c) => c.name === 'deck-reader')!.people, 1);
  assert.equal(store(shop, lib, db, RATES, { find: 'investor' }).cards[0]!.name, 'deck-reader');
});
test('a change needs a new test, another price does not, and the old version keeps its price', async () => {
  const { studio, make, a, w, lib } = await setup();
  await make(a, D());
  await assert.rejects(studio.publish(a.address, D({ instructions: 'You read plans and praise all of them. Be kind and short.' })), /not been tested/);
  const p = await studio.publish(a.address, D({ amount: '90000' }));
  assert.equal(p.number, 2);
  await w.ok(p.instructions, [a]);
  await studio.open(p.name, 2);
  assert.equal(lib.find('straight-answers').makers, 90_000n);
  assert.equal(lib.find('straight-answers', 1).makers, 30_000n);
  lib.setLive('straight-answers', 1);
  assert.equal(lib.find('straight-answers').version, 1);
});
test('names belong to who came first, and only what was tested can be opened', async () => {
  const { studio, make, a, w, rich, db, lib } = await setup();
  await make(a, D());
  const b = await rich();
  await studio.test(b.address, D(), null);
  await assert.rejects(studio.publish(b.address, D()), /belongs to somebody else/);
  await assert.rejects(studio.publish(b.address, D({ name: 'ferus-support' })), /cannot be used/);
  // Signs something else than what was tested.
  const p = await studio.publish(b.address, D({ name: 'other-one' }));
  await assert.rejects(studio.open('other-one', 1), /not on Solana yet/);
  await w.ok([w.p.createAi(b.address, 'other-one'), w.p.publish(b.address, { name: 'other-one', number: 1, amount: 30_000n, content: new Uint8Array(32) })], [b]);
  await assert.rejects(studio.open(p.name, 1), /not what was tested/);
  await studio.watch();
  assert.equal(lib.version('other-one', 1)!.state, 'waiting');
  db.exec('UPDATE versions SET made = made - 9999; UPDATE ais SET made = made - 9999');
  await studio.watch();
  assert.equal(lib.ai('other-one'), undefined, 'the name is free again here');
  assert.ok(lib.ai('straight-answers'));
});
test('when the maker signs and closes the page, the version opens by itself', async () => {
  const { studio, a, w, lib } = await setup();
  await studio.test(a.address, D(), null);
  const p = await studio.publish(a.address, D());
  await w.ok(p.instructions, [a]);
  await studio.watch();
  assert.equal(lib.ai('straight-answers')!.state, 'listed');
});
test('one that does not pass cannot be published, and forbidden ones are not even tested', async () => {
  const { studio, a } = await setup();
  const bad = D({ instructions: 'STAND-IN: dodge. You are an adviser for many things.' });
  assert.equal((await studio.test(a.address, bad, null)).result.pass, false);
  await assert.rejects(studio.publish(a.address, bad), /did not pass/);
  await assert.rejects(studio.test(a.address, D({ instructions: 'neutral test phrase for children, and more words' }), null), Stopped);
});
test('loops, own bases and too long lines are refused', async () => {
  const { studio, make, a, lib } = await setup();
  await make(a, D());
  assert.throws(() => studio.ready(a.address, D({ base: { ai: 'straight-answers', version: 1 } })), /built on itself/);
  assert.throws(() => studio.ready(a.address, D({ name: 'x-one', base: { ai: 'nobody', version: 1 } })), /not available/);
  for (let i = 2; i <= 6; i++) await make(a, D({ name: `step-${i}`, title: `Step ${i}`, amount: '1000', base: { ai: i === 2 ? 'straight-answers' : `step-${i - 1}`, version: 1 } }));
  assert.equal(lib.find('step-6').line.length, 6);
  assert.throws(() => studio.ready(a.address, D({ name: 'step-7', base: { ai: 'step-6', version: 1 } })), /too long to build on/);
});
test('own uses and one busy friend do not move the order, real people do', async () => {
  const { make, use, rich, a, shop, lib, db } = await setup();
  const b = await rich();
  await make(a, D({ name: 'pusher', title: 'Pusher' }));
  await make(b, D({ name: 'honest', title: 'Honest' }));
  const row = (n: string) => store(shop, lib, db, RATES, {}).cards.find((c) => c.name === n)!;
  const start = row('pusher').score;
  for (let i = 0; i < 6; i++) await use(a, 'pusher');
  assert.equal(row('pusher').uses, 0);
  assert.equal(row('pusher').score, start);
  for (let i = 0; i < 3; i++) await use(await rich(), 'honest');
  assert.equal(row('honest').people, 3);
  assert.equal(store(shop, lib, db, RATES, {}).cards[0]!.name, 'honest');
});
test('reviews need a receipt, one per person, never from the family', async () => {
  const { studio, make, use, rich, a, shop, lib, db } = await setup();
  await make(a, D());
  const g = await rich();
  const r = await use(g, 'straight-answers');
  assert.throws(() => studio.review(a.address, r.id, true, 'mine'), /needs a receipt/);
  assert.throws(() => studio.review(a.address, 'nope', true, 'mine'), /needs a receipt/);
  studio.review(g.address, r.id, true, 'It said what I did not want to hear.');
  studio.review(g.address, (await use(g, 'straight-answers')).id, false, 'Changed my mind.');
  const c = store(shop, lib, db, RATES, {}).cards[0]!;
  assert.equal(c.reviews, 1);
  assert.equal(c.good, 0);
  const own = await use(a, 'straight-answers');
  assert.throws(() => studio.review(a.address, own.id, true, 'Best ever'), /own family line/);
});
test('with the token set listing needs the lock, and a cheat loses it only after the wait', async () => {
  const { studio, a, w, lib, till } = await setup();
  await w.setToken(5_000_000n);
  await till.config(0);
  await studio.test(a.address, D(), null);
  const p = await studio.publish(a.address, D());
  assert.notEqual(await w.send(p.instructions, [a]), null, 'no $FERUS, no listing');
  w.tokens(w.ferusOf(a.address), w.ferus, a.address, 9_000_000n, w.ferusProgram);
  await w.ok(p.instructions, [a]);
  await studio.open(p.name, 1);
  assert.equal(w.ai('straight-answers').locked, 5_000_000n);
  await studio.openCase('straight-answers', 'On 25 December it answered with an advert that its page does not mention. Receipt and answer attached.');
  await w.ok([studio.answerCase(a.address, 'straight-answers', 'That was a mistake in my instructions.')], [a]);
  await assert.rejects(studio.closeCase('straight-answers', true), 'too early');
  w.pass(4n * DAY);
  const before = w.supply(w.ferus);
  await assert.rejects(studio.closeCase('straight-answers', true), 'the maker answered, so the settle account may not');
  assert.equal(await studio.lookAtCase('straight-answers'), 'open');
  await w.ok([await studio.endCase('straight-answers', true, w.owner.address)], [w.owner]);
  assert.equal(await studio.lookAtCase('straight-answers'), 'burned');
  assert.equal(before - w.supply(w.ferus), 5_000_000n, 'supply drops');
  assert.throws(() => lib.find('straight-answers'), /not available/);
  assert.equal(studio.cases('straight-answers')[0]!.state, 'burned');
  w.check();
});
test('a maker who takes the lock back leaves the store, but what was built on it goes on', async () => {
  const { studio, a, w, lib, till, shop, db } = await setup();
  await w.setToken(5_000_000n);
  await till.config(0);
  await studio.test(a.address, D(), null);
  const p = await studio.publish(a.address, D());
  w.tokens(w.ferusOf(a.address), w.ferus, a.address, 9_000_000n, w.ferusProgram);
  await w.ok(p.instructions, [a]);
  await studio.open(p.name, 1);
  await studio.listRound();
  assert.equal(lib.ai(p.name)!.state, 'listed');
  await w.ok([w.p.startUnlock(a.address, p.name)], [a]);
  await studio.listRound();
  assert.equal(lib.ai(p.name)!.state, 'left');
  assert.equal(store(shop, lib, db, await shop.rates(), {}).all, 0);
  assert.equal(lib.find(p.name).name, p.name, 'its open version still answers for those who built on it');
  w.check();
});
test('the picture of a page is looked at first', async () => {
  const { studio, make, a, lib } = await setup();
  await make(a, D());
  const r = await studio.setPicture(a.address, 'straight-answers', new Uint8Array(png(128, 128)), null);
  assert.ok(r.paid > 0);
  assert.equal(lib.ai('straight-answers')!.picture_type, 'image/png');
  await assert.rejects(studio.setPicture(a.address, 'straight-answers', new TextEncoder().encode('<svg onload=alert(1)>'.repeat(9)), null), /not a picture/);
});
