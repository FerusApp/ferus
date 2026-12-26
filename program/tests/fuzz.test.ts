/**
 * Random days in the life of the program, checked against a plain model written here a second time.
 * Rounds and seed can be set: FUZZ_ROUNDS, FUZZ_SEED.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPaid, revoke, TOKEN, u64, u8, concat, type Instruction, type Signer } from 'ferus-sdk/chain';
import { anyHash, DAY, USDC, wallet, World } from './world.ts';

function dice(seed: number) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { n: (max: number) => Math.floor(next() * max), pick: <T>(a: T[]): T => a[Math.floor(next() * a.length)]!, big: (max: bigint) => BigInt(Math.floor(next() * Number(max))) };
}
/** One person. `ours` is whether the approval on their account is the one of the program, `can` how much it is. */
interface P { s: Signer; has: bigint; ours: boolean; can: bigint; limit: bigint; used: bigint; until: bigint; era: number; jobs: bigint; plans: bigint; prizes: bigint; owes: number; broken: boolean }
interface V { address: string; line: { p: P; amount: bigint }[]; sum: bigint; ai: string; maker: P }
interface J { address: string; p: P; era: number; most: bigint; deadline: bigint; hires: number; parts: { v: V; paid: boolean }[]; passed: boolean; running: bigint; runPaid: boolean; payer: string }
interface L { address: string; p: P; era: number; most: bigint; runs: bigint; next: bigint; gap: bigint; time: bigint; v: V }
interface B { address: string; p: P; era: number; prize: bigint; deadline: bigint; won?: V; at?: bigint; unpaid: boolean }

const ROUNDS = Number(process.env.FUZZ_ROUNDS ?? 4);
const SEED = Number(process.env.FUZZ_SEED ?? 20261225);

for (let round = 0; round < ROUNDS; round++) {
  test(`random run ${round + 1}`, async (t) => {
    const d = dice(SEED + round * 7919);
    const burnPart = d.big(10_000n) + 1n;
    const w = await new World().start({ burnPart });
    const people: P[] = [];
    for (let i = 0; i < 7; i++) people.push({ s: await w.person(300n * USDC), has: 300n * USDC, ours: false, can: 0n, limit: 0n, used: 0n, until: 0n, era: 0, jobs: 0n, plans: 0n, prizes: 0n, owes: 0, broken: false });
    w.pass(1n);
    const versions: V[] = [], jobs: J[] = [], plans: L[] = [], bounties: B[] = [];
    let service = 0n, burn = 0n, names = 0, done = 0, refused = 0;
    const left = (p: P) => (w.now > p.until + 3600n ? 0n : p.limit - p.used);
    const sum = (p: P) => left(p) + p.jobs + p.plans + p.prizes;
    /** What every signature of the wallet does to the approval. */
    const signed = (p: P) => { p.can = sum(p); p.ours = p.can > 0n; };
    const lower = (p: P) => { if (p.ours) signed(p); };
    const take = (p: P, n: bigint) => { p.has -= n; p.can -= n; if (p.can === 0n) p.ours = false; };
    const running = (r: bigint) => { const b = (r * burnPart) / 10_000n; burn += b; service += r - b; };
    /** What a line costs this person: broken accounts and the own one are passed over. */
    const lineCost = (p: P, v: V, uses: bigint) => v.line.reduce((a, l) => a + (l.p.broken || l.p === p ? 0n : l.amount * uses), 0n);
    const payLine = (p: P, v: V, uses: bigint) => { for (const l of v.line) if (!l.p.broken && l.p !== p) l.p.has += l.amount * uses; };
    /** The program and the model must agree on yes or no, every time. */
    const expect = (r: unknown, should: boolean, what: string) => { assert.equal(r === null, should, `${what}: program said ${r}, model said ${should}`); if (should) done++; else refused++; return should; };
    const nonce = (p: P) => w.user(p.s.address).nonce;
    const serviceUsdc = w.config().serviceUsdc;

    const steps: (() => Promise<void>)[] = [
      async () => {
        const p = d.pick(people), limit = d.big(150n * USDC), until = w.now + d.big(3n * DAY) + 1n;
        if (expect(await w.send([w.p.allow(p.s.address, limit, until)], [p.s]), !p.broken, 'limit')) { p.limit = limit; p.used = 0n; p.until = until; signed(p); }
      },
      // Somebody spends their own money somewhere else, takes the approval back, or gives it to another app.
      async () => {
        const p = d.pick(people), q = d.pick(people), n = d.big(p.has / 2n + 1n);
        if (p === q || p.broken || q.broken) return;
        const ix: Instruction = { program: TOKEN, accounts: [{ address: w.usdcOf(p.s.address), writable: true }, { address: w.usdcOf(q.s.address), writable: true }, { address: p.s.address, signer: true }], data: concat(u8(3), u64(n)) };
        if (expect(await w.send([ix], [p.s]), true, 'own transfer')) { p.has -= n; q.has += n; }
      },
      async () => {
        const p = d.pick(people);
        if (d.n(4) || p.broken) return;
        const other: Instruction = { program: TOKEN, accounts: [{ address: w.usdcOf(p.s.address), writable: true }, { address: wallet().address }, { address: p.s.address, signer: true }], data: concat(u8(4), u64(5n)) };
        if (expect(await w.send([d.n(2) ? revoke(p.s.address, w.usdcOf(p.s.address)) : other], [p.s]), true, 'taken back')) { p.ours = false; p.can = 0n; }
      },
      async () => { const p = d.pick(people); if (expect(await w.send([w.p.renew(p.s.address)], [p.s]), !p.broken, 'renew')) signed(p); },
      async () => {
        const p = d.pick(people);
        if (d.n(5)) return;
        if (expect(await w.send([w.p.endAll(p.s.address)], [p.s], w.owner), true, 'end all')) {
          p.era++; p.limit = p.used = p.until = p.jobs = p.plans = p.prizes = 0n;
          // A frozen account keeps its approval, but there is nothing left it could be used for.
          if (p.ours && !p.broken) { p.ours = false; p.can = 0n; }
          const gone = !bounties.some((b) => b.p === p);
          assert.equal(w.gone(w.p.user(p.s.address)), gone);
          if (gone) { w.pass(1n); await w.ok([w.p.openUser(w.owner.address, p.s.address)], [w.owner]); w.pass(1n); }
        }
      },
      // An account freezes, or comes back.
      async () => {
        const p = d.pick(people);
        if (d.n(3)) return;
        p.broken = !p.broken;
        w.tokens(w.usdcOf(p.s.address), w.usdc, p.s.address, p.has, TOKEN, { frozen: p.broken, ...(p.ours ? { delegate: w.p.user(p.s.address), delegated: p.can } : {}) });
        if (!p.ours) p.can = 0n;
      },
      async () => {
        const maker = d.pick(people), parent = versions.length && d.n(3) ? d.pick(versions) : undefined, amount = d.big(3n * USDC), name = `ai-${names++}`;
        const line = [...(parent?.line ?? []), { p: maker, amount }];
        if (line.length > 6 || maker.broken) return;
        const address = await w.makeAi(maker.s, name, amount, parent?.address);
        versions.push({ address, line, sum: line.reduce((a, l) => a + l.amount, 0n), ai: name, maker });
        done++;
      },
      async () => { await w.root(); },
      async () => {
        if (!versions.length || w.pots().batches === 0n) return;
        const p = d.pick(people), groups = Array.from({ length: d.n(3) + 1 }, () => ({ v: d.pick(versions), uses: d.n(4) + 1 }));
        const uses = groups.reduce((a, g) => a + g.uses, 0), run = d.big(BigInt(uses) * 2n * USDC + 100n);
        const total = run + groups.reduce((a, g) => a + lineCost(p, g.v, BigInt(g.uses)), 0n), leave = p.jobs + p.prizes;
        const ok = !p.broken && p.ours && left(p) > 0n && total <= left(p) && total + leave <= p.has && total + leave <= p.can && run <= BigInt(uses) * 2n * USDC;
        const r = await w.charge(p.s.address, run, groups.map((g) => ({ version: g.v.address, uses: g.uses })));
        if (total === 0n || (leave > p.has || leave > p.can)) { if (r === null) assert.equal(total, 0n); return; }
        if (expect(r, ok, `charge ${total}`)) {
          assert.equal(readPaid(w.lastReturn).total, total);
          take(p, total); p.used += total; for (const g of groups) payLine(p, g.v, BigInt(g.uses)); running(run);
        }
      },
      async () => {
        if (!versions.length) return;
        const p = d.pick(people), v = d.pick(versions), most = v.sum + d.big(20n * USDC) + 1n, hires = d.n(4), time = d.big(DAY) + 1n, n = nonce(p);
        if (expect(await w.send([w.p.postJob(p.s.address, { nonce: n, version: v.address, most, deadline: w.now + time, hires, spec: anyHash() })], [p.s]), !p.broken, 'job')) {
          p.jobs += most; signed(p);
          jobs.push({ address: w.p.job(p.s.address, n), p, era: p.era, most, deadline: w.now + time, hires, parts: [{ v, paid: false }], passed: false, running: 0n, runPaid: false, payer: p.s.address });
        }
      },
      async () => {
        if (!jobs.length) return;
        const j = d.pick(jobs), v = d.pick(versions), all = j.parts.reduce((a, x) => a + x.v.sum, 0n);
        const ok = !j.passed && j.parts.length <= j.hires && all + v.sum <= j.most && w.now <= j.deadline;
        if (expect(await w.send([w.p.addPart(w.settler.address, j.address, v.address)], [w.settler]), ok, 'hire')) j.parts.push({ v, paid: false });
      },
      async () => {
        if (!jobs.length) return;
        const j = d.pick(jobs), all = j.parts.reduce((a, x) => a + x.v.sum, 0n), run = d.big((j.most > all ? j.most - all : 0n) + j.most / 5n + 1n);
        const ok = !j.passed && w.now <= j.deadline && all + run <= j.most && j.era === j.p.era && j.p.ours && !j.p.broken;
        if (expect(await w.send([w.p.passJob(w.settler.address, { job: j.address, wallet: j.p.s.address, running: run, result: anyHash() })], [w.settler]), ok, 'pass')) {
          j.passed = true; j.running = run; j.p.jobs -= j.most - all - run; j.most = all + run;
        }
      },
      async () => {
        if (!jobs.length) return;
        const j = d.pick(jobs), p = j.p, own = d.n(3) === 0, some = j.parts.map((_, i) => i).filter(() => d.n(4) > 0), withRun = d.n(3) > 0;
        const cost = some.reduce((a, i) => a + lineCost(p, j.parts[i]!.v, 1n), 0n) + (withRun ? j.running : 0n);
        const live = j.era === p.era, leave = own ? 0n : p.prizes;
        const ok = j.passed && !p.broken && some.length + (withRun ? 1 : 0) > 0 && some.every((i) => !j.parts[i]!.paid) && !(withRun && j.runPaid)
          && (own ? cost <= p.has : live && p.ours && (cost === 0n || (cost + leave <= p.has && cost + leave <= p.can)));
        const by = own ? p.s : w.settler;
        const r = await w.send([w.p.payJob(by.address, { job: j.address, wallet: p.s.address, payer: j.payer, running: withRun, serviceUsdc, parts: some.map((index) => ({ index, version: j.parts[index]!.v.address, line: j.parts[index]!.v.line.map((l) => w.usdcOf(l.p.s.address)) })) })], [by], w.owner);
        if (expect(r, ok, `pay job ${own}`)) {
          if (own) p.has -= cost; else take(p, cost);
          let settled = 0n;
          for (const i of some) { const x = j.parts[i]!; x.paid = true; settled += x.v.sum; payLine(p, x.v, 1n); }
          if (withRun) { j.runPaid = true; settled += j.running; running(j.running); }
          j.most -= settled;
          if (live) p.jobs -= settled;
          const over = j.runPaid && j.parts.every((x) => x.paid);
          assert.equal(w.gone(j.address), over);
          if (over) jobs.splice(jobs.indexOf(j), 1);
        }
      },
      async () => {
        if (!jobs.length) return;
        const j = d.pick(jobs), who = d.pick([j.p.s, d.pick(people).s, w.settler]);
        const ok = who === w.settler ? d.n(3) === 0 : !j.passed && (who === j.p.s || w.now > j.deadline);
        if (who === w.settler && !ok) return;
        if (expect(await w.send([w.p.endJob(who.address, { job: j.address, wallet: j.p.s.address, payer: j.payer })], [who]), ok, 'end job')) {
          if (j.era === j.p.era) j.p.jobs -= j.most;
          if (who === j.p.s && !j.p.broken) lower(j.p);
          jobs.splice(jobs.indexOf(j), 1);
        }
      },
      async () => {
        if (!versions.length) return;
        const p = d.pick(people), v = d.pick(versions), most = v.sum + d.big(3n * USDC) + 1n, runs = d.big(4n) + 1n, gap = 3600n + d.big(DAY), first = w.now + d.big(DAY), time = d.big(DAY) + 1n, n = nonce(p);
        if (expect(await w.send([w.p.postPlan(p.s.address, { nonce: n, version: v.address, most, runs, gap, first, runTime: time, hires: 1, spec: anyHash() })], [p.s]), !p.broken, 'plan')) {
          p.plans += most * runs; signed(p); plans.push({ address: w.p.plan(p.s.address, n), p, era: p.era, most, runs, next: first, gap, time, v });
        }
      },
      async () => {
        if (!plans.length) return;
        const l = d.pick(plans), n = nonce(l.p);
        const ok = l.runs > 0n && w.now >= l.next && l.era === l.p.era;
        if (expect(await w.send([w.p.runPlan(w.settler.address, { plan: l.address, wallet: l.p.s.address, jobNonce: n, version: l.v.address })], [w.settler]), ok, 'run')) {
          l.runs--; l.next += l.gap * ((w.now - l.next) / l.gap + 1n); l.p.plans -= l.most; l.p.jobs += l.most;
          jobs.push({ address: w.p.job(l.p.s.address, n), p: l.p, era: l.era, most: l.most, deadline: w.now + l.time, hires: 1, parts: [{ v: l.v, paid: false }], passed: false, running: 0n, runPaid: false, payer: w.settler.address });
        }
      },
      async () => {
        if (!plans.length) return;
        const l = d.pick(plans), who = d.n(2) ? l.p.s : d.pick(people).s;
        if (expect(await w.send([w.p.endPlan(who.address, l.address, l.p.s.address)], [who]), who === l.p.s || l.runs === 0n, 'end plan')) {
          if (l.era === l.p.era) l.p.plans -= l.most * l.runs;
          if (who === l.p.s && !l.p.broken) lower(l.p);
          plans.splice(plans.indexOf(l), 1);
        }
      },
      async () => {
        const p = d.pick(people), prize = d.big(30n * USDC) + 1n, time = d.big(DAY) + 1n, n = nonce(p);
        if (expect(await w.send([w.p.postBounty(p.s.address, { nonce: n, prize, deadline: w.now + time, spec: anyHash() })], [p.s]), !p.broken && p.owes === 0 && p.prizes + prize <= p.has, 'bounty')) {
          p.prizes += prize; signed(p); bounties.push({ address: w.p.bounty(p.s.address, n), p, era: p.era, prize, deadline: w.now + time, unpaid: false });
        }
      },
      async () => {
        if (!bounties.length) return;
        const b = d.pick(bounties), p = b.p, add = b.era === p.era ? 0n : b.prize;
        if (expect(await w.send([w.p.coverBounty(p.s.address, b.address)], [p.s]), !p.broken && p.prizes + add <= p.has, 'cover')) { p.prizes += add; b.era = p.era; signed(p); }
      },
      async () => {
        if (!bounties.length || !versions.length) return;
        const b = d.pick(bounties), v = d.pick(versions);
        if (expect(await w.send([w.p.nameWinner(w.settler.address, b.address, v.ai, anyHash())], [w.settler]), !b.won && w.now <= b.deadline, 'winner')) { b.won = v; b.at = w.now; }
      },
      async () => {
        const won = bounties.filter((b) => b.won);
        if (!won.length || d.n(4)) return;
        const b = d.pick(won);
        if (expect(await w.send([w.p.dropWinner(w.owner.address, b.address, b.p.s.address)], [w.owner]), true, 'turned down')) { delete b.won; if (b.unpaid) { b.unpaid = false; b.p.owes--; } }
      },
      async () => {
        if (!bounties.length) return;
        const b = d.pick(bounties), p = b.p, to = b.won?.maker ?? d.pick(people), own = d.n(3) === 0;
        const due = !!b.won && w.now >= b.at! + DAY && !to.broken, self = to === p;
        const covered = b.era === p.era && p.ours && !p.broken && p.has >= b.prize && p.can >= b.prize;
        const r = await w.send([w.p.payBounty(b.address, to.s.address, p.s.address, own)], own ? [p.s] : [w.owner], w.owner);
        if (!expect(r, due && (!own || self || (!p.broken && p.has >= b.prize)), 'pay bounty')) return;
        if (self || own || covered) {
          if (!self) { if (own) p.has -= b.prize; else take(p, b.prize); to.has += b.prize; }
          if (b.era === p.era) p.prizes -= b.prize;
          if (b.unpaid) p.owes--;
          bounties.splice(bounties.indexOf(b), 1);
          assert.ok(w.gone(b.address));
        } else if (!b.unpaid) { b.unpaid = true; p.owes++; }
      },
      async () => {
        if (!bounties.length) return;
        const b = d.pick(bounties), who = d.n(2) ? b.p.s : d.pick(people).s;
        if (expect(await w.send([w.p.endBounty(who.address, b.address, b.p.s.address)], [who]), !b.won && w.now > b.deadline, 'end bounty')) {
          if (b.era === b.p.era) b.p.prizes -= b.prize;
          if (who === b.p.s && !b.p.broken) lower(b.p);
          bounties.splice(bounties.indexOf(b), 1);
        }
      },
      async () => { w.pass(d.big(DAY / 3n) + 1n); },
    ];
    for (let i = 0; i < 1200; i++) {
      await d.pick(steps)();
      if (i % 15 === 0 || i > 1180) {
        w.check(people.map((p) => p.s.address));
        for (const p of people) {
          const u = w.user(p.s.address), a = w.purse(p.s.address);
          assert.deepEqual([a.amount, u.limit, u.used, u.jobs, u.plans, u.bounties, u.unpaid], [p.has, p.limit, p.used, p.jobs, p.plans, p.prizes, p.owes]);
          assert.equal(a.delegate === w.p.user(p.s.address), p.ours);
          if (p.ours) assert.equal(a.delegated, p.can);
          // An approval of ours is never smaller than what it is for.
          if (p.ours) assert.ok(a.delegated >= sum(p));
        }
        assert.equal(w.holds(w.service.address), service);
        assert.equal(w.tokenAmount(w.p.burnPot), burn);
      }
    }
    // Every cent is with a person, with the service or in the burn pot. The program holds nothing else.
    const all = people.reduce((a, p) => a + w.holds(p.s.address), 0n) + service + burn;
    assert.equal(all, BigInt(people.length) * 300n * USDC, 'money in is money out');
    // In the end everybody gets out alone, also while charges are paused.
    await w.ok([w.p.set(w.owner.address, 'paused', 1n)], [w.owner]);
    w.pass(1n);
    for (const p of people) {
      await w.ok([w.p.endAll(p.s.address)], [p.s], w.owner);
      if (!p.broken) assert.notEqual(w.purse(p.s.address).delegate, w.p.user(p.s.address));
    }
    t.diagnostic(`${done} actions done, ${refused} refused as the model says`);
  });
}
