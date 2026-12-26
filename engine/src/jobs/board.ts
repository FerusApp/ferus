/**
 * Bounties: somebody writes down what an AI has to be able to do and approves a prize. The first AI that passes gets it.
 * The prize is approved, not locked: it stays in the wallet of the person who set it, and the page always says whether it
 * is there right now.
 */
import { ChainError, fromHex, makeTokenAccount, readBounty } from 'ferus-sdk/chain';
import type { Shop } from '../ask.ts';
import type { Library, Ready } from '../ais/library.ts';
import { NeedMoney, type UseRow } from '../chain/till.ts';
import { newId, nowSec, sha, toNumber, type Db } from '../db.ts';
import { modelById } from '../hosts/catalog.ts';
import { answer, answerCeiling } from '../exam/exam.ts';
import { agree, judgeCeiling } from '../judge.ts';
import { paid, priceOf } from '../paid.ts';
import { byRule, Stopped } from '../safety.ts';
import { USDC } from '../money.ts';

export interface Case { ask: string; must: string; /** Kept back until somebody has won. */ hidden: boolean }
export interface BountySpec { title: string; wish: string; cases: Case[] }
export interface BountyRow { address: string; wallet: string; nonce: number; spec: string; hash: string; amount: number; era: number; deadline: number;
  /** `unpaid` has a winner whose waiting time is over, and the prize was not there. */
  state: 'open' | 'won' | 'unpaid' | 'paid' | 'ended'; covered: number; winner: string | null; version: number | null; won: number | null; made: number; tx: string | null }
export interface EntryResult { pass: boolean; lines: { ask: string; must: string; good: boolean; why: string; answer: string; hidden: boolean }[] }
export interface EntryRow { id: string; bounty: string; ai: string; version: number; wallet: string; state: 'passed' | 'failed' | 'refused'; result: string; at: number }

const clean = (x: unknown, least: number, most: number, what: string): string => {
  const t = typeof x === 'string' ? x.replace(/[\u0000-\u0008\u000b-\u001f\u200b-\u200f\u202a-\u202e]/g, ' ').trim() : '';
  if (t.length < least) throw new Error(`${what} is missing or too short.`);
  if (t.length > most) throw new Error(`${what} is too long. ${most} letters is the most.`);
  return t;
};
export function readBountySpec(x: any): BountySpec {
  const cases = (Array.isArray(x?.cases) ? x.cases : []).slice(0, 8).map((c: any): Case => ({ ask: clean(c?.ask, 3, 600, 'A question'), must: clean(c?.must, 5, 400, 'What a good answer has to do'), hidden: c?.hidden === true }));
  if (!cases.length || cases.every((c: Case) => c.hidden)) throw new Error('Write at least one question that everybody can see.');
  return { title: clean(x?.title, 3, 80, 'The title'), wish: clean(x?.wish, 20, 2000, 'What you are looking for'), cases };
}
export const bountyHash = (s: BountySpec): string => sha(JSON.stringify(['ferus bounty 1', s.title, s.wish, s.cases.map((c) => [c.ask, c.must, c.hidden])]));
/** What everybody may see before there is a winner. */
export const publicSpec = (s: BountySpec, over: boolean): BountySpec & { kept: number } => ({ ...s, cases: s.cases.filter((c) => over || !c.hidden), kept: over ? 0 : s.cases.filter((c) => c.hidden).length });
const OUT = 700;

export class Board {
  readonly db: Db; readonly shop: Shop; readonly lib: Library;
  readonly #line = new Map<string, Promise<unknown>>();
  onProblem: (what: string, e: unknown) => void = () => {};
  constructor(db: Db, shop: Shop, lib: Library) { this.db = db; this.shop = shop; this.lib = lib; }

  get = (address: string): BountyRow | undefined => this.db.prepare('SELECT * FROM bounties WHERE address = ?').get(address) as BountyRow | undefined;
  list = (state?: string): BountyRow[] => this.db.prepare(`SELECT * FROM bounties ${state ? 'WHERE state = ?' : ''} ORDER BY CASE state WHEN 'open' THEN 0 WHEN 'won' THEN 1 WHEN 'unpaid' THEN 1 ELSE 2 END, amount DESC, made DESC LIMIT 200`).all(...(state ? [state] : [])) as BountyRow[];
  entries = (address: string): EntryRow[] => this.db.prepare('SELECT * FROM entries WHERE bounty = ? ORDER BY at, rowid').all(address) as EntryRow[];
  spec = (hash: string): BountySpec | null => { const r = this.db.prepare("SELECT spec FROM specs WHERE hash = ? AND kind = 'bounty'").get(hash) as { spec: string } | undefined; return r ? (JSON.parse(r.spec) as BountySpec) : null; };

  async order(wallet: string, x: unknown, amount: bigint, days: number): Promise<{ address: string; tx: Uint8Array; deadline: bigint; nonce: bigint; hash: string }> {
    const spec = readBountySpec(x);
    const s = byRule(JSON.stringify(spec));
    if (s) throw new Stopped(s);
    if (amount < USDC) throw new Error('A bounty starts at 1 USDC.');
    const hash = bountyHash(spec);
    this.db.prepare("INSERT OR IGNORE INTO specs (hash, wallet, spec, kind, made) VALUES (?,?,?,'bounty',?)").run(hash, wallet, JSON.stringify(spec), nowSec());
    const deadline = BigInt(nowSec() + Math.round(Math.min(Math.max(days, 0.02), 90) * 86_400));
    const { till } = this.shop;
    const user = await till.may(wallet, amount);
    if (user.unpaid) throw new Error('A prize of yours is not paid yet. Pay it first, then you can set a new bounty.');
    const tx = await till.letter(wallet, [till.p.postBounty(wallet, { nonce: user.nonce, prize: amount, deadline, spec: fromHex(hash) })]);
    return { address: till.p.bounty(wallet, user.nonce), tx, deadline, nonce: user.nonce, hash };
  }
  /** Whether the prize is in the wallet and approved right now, together with all other prizes of that wallet. Read from Solana. */
  async covered(b: { wallet: string; era: number | bigint }): Promise<boolean> {
    const p = await this.shop.till.purse(b.wallet);
    return !!p.user && p.user.era === BigInt(b.era) && p.sound && p.approved >= p.user.bounties && p.amount >= p.user.bounties;
  }
  /** The same for a row, and remembers it for the list. */
  async look(address: string): Promise<boolean> {
    const b = this.get(address);
    if (!b || b.state === 'paid' || b.state === 'ended') return true;
    const c = await this.covered(b);
    this.db.prepare('UPDATE bounties SET covered = ? WHERE address = ?').run(c ? 1 : 0, address);
    return c;
  }
  /** Reads a bounty from Solana and brings the row here up to date. */
  async adopt(address: string): Promise<BountyRow | null> {
    const a = await this.shop.till.rpc.account(address);
    const have = this.get(address);
    if (!a || a.owner !== this.shop.till.p.id || !a.data.length) {
      if (have && (have.state === 'won' || have.state === 'unpaid')) await this.#gone(have);
      else if (have?.state === 'open') this.db.prepare("UPDATE bounties SET state = 'ended' WHERE address = ?").run(address);
      return this.get(address) ?? null;
    }
    const b = readBounty(a.data);
    const spec = this.spec(b.spec);
    if (!spec) return null;
    if (!have) this.db.prepare("INSERT INTO bounties (address, wallet, nonce, spec, hash, amount, era, deadline, state, made) VALUES (?,?,?,?,?,?,?,?,'open',?)").run(address, b.wallet, toNumber(b.nonce), JSON.stringify(spec), b.spec, toNumber(b.prize), toNumber(b.era), toNumber(b.deadline), nowSec());
    // The authority said no to a winner.
    else if ((have.state === 'won' || have.state === 'unpaid') && b.status === 'open') this.db.transaction(() => {
      this.db.prepare("UPDATE bounties SET state = 'open', winner = NULL, version = NULL, won = NULL, tx = NULL WHERE address = ?").run(address);
      this.db.prepare("UPDATE entries SET state = 'refused' WHERE bounty = ? AND state = 'passed'").run(address);
    })();
    else if (b.status === 'won' && b.unpaid && have.state === 'won') this.db.prepare("UPDATE bounties SET state = 'unpaid' WHERE address = ?").run(address);
    // The person approved the prize again after they had ended everything.
    this.db.prepare('UPDATE bounties SET era = ? WHERE address = ?').run(toNumber(b.era), address);
    return this.get(address)!;
  }

  // ---- Taking part
  #ceiling(ai: Ready, spec: BountySpec, rates: Awaited<ReturnType<Shop['rates']>>): bigint { return BigInt(spec.cases.length) * ((answerCeiling(this.shop, ai, rates) * 2n) / 3n + judgeCeiling(this.shop.router, OUT * 6 + 1500)); }
  async entryPrice(address: string, name: string): Promise<bigint> { const b = this.get(address); if (!b) throw new Error('This bounty is not there.'); return priceOf(this.shop, this.#ceiling(this.lib.find(name), JSON.parse(b.spec) as BountySpec, await this.shop.rates())); }
  /** Runs the test of a bounty on a listed AI. One after the other, in the order in which they came. */
  enter(wallet: string, address: string, name: string, agreed: bigint | null): Promise<{ entry: EntryRow; receipt: UseRow; won: boolean }> {
    const before = this.#line.get(address) ?? Promise.resolve();
    const mine = before.catch(() => {}).then(() => this.#enter(wallet, address, name, agreed));
    this.#line.set(address, mine);
    return mine.finally(() => { if (this.#line.get(address) === mine) this.#line.delete(address); });
  }
  async #enter(wallet: string, address: string, name: string, agreed: bigint | null) {
    const b = this.get(address);
    if (!b) throw new Error('This bounty is not there.');
    if (b.state !== 'open') throw new Error('Somebody was faster. This bounty has a winner.');
    if (nowSec() > b.deadline - 120) throw new Error('The time for this bounty is over.');
    await this.adopt(address);
    if (this.get(address)!.state !== 'open') throw new Error('Somebody was faster. This bounty has a winner.');
    if (!(await this.look(address))) throw new Error('The prize is not covered right now, so no new tries are taken. It goes on as soon as the prize is in the wallet and approved again.');
    const ai = this.lib.find(name);
    if (ai.maker !== wallet) throw new Error('You can only enter an AI of your own.');
    if (this.lib.ai(name)!.state !== 'listed') throw new Error('Only a listed AI can take part.');
    if (this.db.prepare('SELECT 1 FROM entries WHERE bounty = ? AND ai = ? AND version = ?').get(address, name, ai.version)) throw new Error('This version already took this test. Change it, publish it and try again.');
    const spec = JSON.parse(b.spec) as BountySpec;
    const rates = await this.shop.rates();
    const { value, receipt } = await paid(this.shop, { wallet, kind: 'entry', most: this.#ceiling(ai, spec, rates), agreed }, async (purse) => {
      const lines = await Promise.all(spec.cases.map(async (c) => {
        const a = await answer(this.shop, ai, purse, c.ask, rates, {});
        const v = await agree(this.shop.router, purse, c.ask, a.text, c.must);
        return { ask: c.ask, must: c.must, good: v.pass, why: v.why, answer: a.text.slice(0, 1500), hidden: c.hidden };
      }));
      return { value: { pass: lines.every((l) => l.good), lines } satisfies EntryResult, model: modelById(ai.config.model)!.name, host: 'several companies', words: b.hash };
    });
    const entry: EntryRow = { id: newId(), bounty: address, ai: name, version: ai.version!, wallet, state: value.pass ? 'passed' : 'failed', result: JSON.stringify(value), at: nowSec() };
    this.db.prepare('INSERT INTO entries (id, bounty, ai, version, wallet, state, result, at) VALUES (?,?,?,?,?,?,?,?)').run(entry.id, address, name, ai.version, wallet, entry.state, entry.result, entry.at);
    if (value.pass) await this.#name(address, entry);
    return { entry, receipt, won: value.pass };
  }
  async #name(address: string, e: EntryRow): Promise<void> {
    const { till } = this.shop;
    const tx = await till.send([till.p.nameWinner(till.settler.address, address, e.ai, fromHex(sha(e.result)))]);
    this.db.prepare("UPDATE bounties SET state = 'won', winner = ?, version = ?, won = ?, tx = ? WHERE address = ?").run(e.ai, e.version, nowSec(), tx, address);
  }
  /** Pays the winner from the wallet that set the bounty. When the prize is not there, Solana keeps that it is owed. */
  async pay(address: string): Promise<BountyRow['state']> {
    const { till } = this.shop;
    const b = (await this.adopt(address))!;
    if (b.state !== 'won' && b.state !== 'unpaid') return b.state;
    const c = readBounty((await till.rpc.account(address))!.data);
    if (nowSec() <= Number(c.wonAt + (await till.config()).bountyWait)) return b.state;
    // Once it is written down as owed, nothing is sent until the prize is there.
    if (b.state === 'unpaid' && !(await this.look(address))) return b.state;
    const account = await till.rpc.account(c.winnerUsdc);
    const tx = await till.send([...(account ? [] : [makeTokenAccount(till.settler.address, c.winner, till.p.usdc)]), till.p.payBounty(address, c.winner, b.wallet)]);
    till.forget(b.wallet);
    await this.#settled(address, tx);
    return this.get(address)!.state;
  }
  async #settled(address: string, tx: string): Promise<void> {
    if ((await this.shop.till.rpc.account(address))?.data.length) { await this.adopt(address); await this.look(address); return; }
    this.#paid(this.get(address)!, tx);
  }
  #paid(b: BountyRow, tx: string): void {
    const { till } = this.shop;
    const maker = b.winner ? this.lib.ai(b.winner)?.maker : undefined;
    this.db.transaction(() => {
      this.db.prepare("UPDATE bounties SET state = 'paid', covered = 1, tx = ? WHERE address = ?").run(tx, b.address);
      if (maker && !this.db.prepare("SELECT 1 FROM payments WHERE tx = ? AND kind = 'prize'").get(tx)) till.pay({ tx, at: nowSec(), payer: b.wallet, maker, ai: b.winner!, through: b.winner!, uses: 0, amount: BigInt(b.amount), paid: true, kind: 'prize' });
    })();
  }
  readonly #looked = new Map<string, number>();
  /** The record of a won bounty is gone. Solana says whether it was paid, for example by the signature of the person who set it. */
  async #gone(b: BountyRow): Promise<void> {
    const { till } = this.shop;
    for (const s of await till.history(b.address).catch(() => [])) if ((await till.deeds(s))?.some((d) => d.kind === 43 && d.accounts[1] === b.address && d.paid.total > 0n)) return this.#paid(b, s);
    const tries = (this.#looked.get(b.address) ?? 0) + 1;
    this.#looked.set(b.address, tries);
    if (tries >= 30) this.db.prepare("UPDATE bounties SET state = 'ended' WHERE address = ?").run(b.address);
  }
  /** The person who set it pays with their own signature, whatever became of the approval. */
  async payment(wallet: string, address: string): Promise<Uint8Array> {
    const { till } = this.shop;
    const a = await till.rpc.account(address);
    if (this.get(address)?.wallet !== wallet || !a?.data.length) throw new Error('This bounty is not there.');
    const c = readBounty(a.data);
    if (c.status !== 'won') throw new Error('This bounty has no winner yet.');
    if (nowSec() <= Number(c.wonAt + (await till.config()).bountyWait)) throw new Error('The waiting time after the win is not over yet.');
    if ((await till.purse(wallet)).amount < c.prize) throw new NeedMoney('usdc', c.prize);
    if (!(await till.rpc.account(c.winnerUsdc))) await till.send([makeTokenAccount(till.settler.address, c.winner, till.p.usdc)]);
    return till.letter(wallet, [till.p.payBounty(address, c.winner, wallet, true)]);
  }
  /** Approves the prize again after the approval was ended or taken over. */
  async cover(wallet: string, address: string): Promise<Uint8Array> {
    const { till } = this.shop;
    const b = await this.adopt(address);
    if (!b || b.wallet !== wallet || b.state === 'paid' || b.state === 'ended') throw new Error('This bounty is not there.');
    const p = await till.purse(wallet);
    const need = (p.user?.bounties ?? 0n) + (p.user?.era === BigInt(b.era) ? 0n : BigInt(b.amount));
    if (p.amount < need) throw new NeedMoney('usdc', need - p.amount);
    return till.letter(wallet, [till.p.coverBounty(wallet, address)]);
  }
  /** Finds bounties whose page was closed too early, names winners that got stuck, pays the ones whose waiting time is over and ends the ones nobody won. */
  async round(): Promise<void> {
    const { till } = this.shop;
    const chain = new Map((await till.rpc.programAccounts(till.p.id, 8)).map((a) => [a.address, readBounty(a.data)]));
    for (const a of chain.keys()) await this.adopt(a);
    for (const b of this.db.prepare("SELECT * FROM bounties WHERE state IN ('open', 'won', 'unpaid')").all() as BountyRow[]) {
      try {
        const c = chain.get(b.address);
        if (!c) { await this.adopt(b.address); continue; }
        await this.look(b.address);
        const first = this.db.prepare("SELECT * FROM entries WHERE bounty = ? AND state = 'passed' ORDER BY at, rowid LIMIT 1").get(b.address) as EntryRow | undefined;
        if (b.state === 'open' && c.status === 'won' && first) this.db.prepare("UPDATE bounties SET state = 'won', winner = ?, version = ?, won = ? WHERE address = ?").run(first.ai, first.version, toNumber(c.wonAt), b.address);
        else if (b.state === 'open' && c.status === 'open' && first && !b.tx) await this.#name(b.address, first);
        else if (b.state === 'open' && c.status === 'open' && nowSec() > b.deadline + 30) { await till.send([till.p.endBounty(till.settler.address, b.address, b.wallet)]); await this.adopt(b.address); } else if (b.state !== 'open') await this.pay(b.address);
      } catch (e) { if (!(e instanceof ChainError && e.refusal === 125)) this.onProblem('bounty', e); }
    }
  }
}
