/** From a draft to a listed AI: test it, sign it, open it. And what can happen to it later: versions, reviews, reports, cases. */
import { ChainError, computeBudget, fromHex, makeTokenAccount, readAi, readVersion, tokenAddress, type Instruction } from 'ferus-sdk/chain';
import type { Shop } from './ask.ts';
import type { AiConfig } from './ais/shape.ts';
import { BadConfig, checkName, MOST_AMOUNT, readConfig } from './ais/shape.ts';
import type { Library, Ready, VersionRow } from './ais/library.ts';
import { newId, nowSec, sha, type Db } from './db.ts';
import { exam, examCeiling, type ExamNews, type ExamResult } from './exam/exam.ts';
import { modelById } from './hosts/catalog.ts';
import { look, lookCeiling, paid, priceOf } from './paid.ts';
import { picture as pictureSize } from './files/read.ts';
import type { UseRow } from './chain/till.ts';

export interface DraftRow { id: string; wallet: string; config: string; ai: string | null; changed: number }
export interface Draft extends Omit<Partial<AiConfig>, 'base'> { base?: AiConfig['base']; name?: string; amount?: string; note?: string }

export class Studio {
  readonly db: Db; readonly shop: Shop; readonly lib: Library;
  constructor(db: Db, shop: Shop, lib: Library) { this.db = db; this.shop = shop; this.lib = lib; }
  read = (x: unknown): AiConfig => readConfig(x, this.shop.localServices);

  // ---- Drafts. A draft may be incomplete, so it is kept as it is and only checked when it is used.
  drafts = (wallet: string): { id: string; ai: string | null; changed: number; config: Draft }[] => (this.db.prepare('SELECT * FROM drafts WHERE wallet = ? ORDER BY changed DESC LIMIT 100').all(wallet) as DraftRow[]).map((d) => ({ id: d.id, ai: d.ai, changed: d.changed, config: JSON.parse(d.config) as Draft }));
  draft(wallet: string, id: string): DraftRow & { value: Draft } {
    const d = this.db.prepare('SELECT * FROM drafts WHERE id = ? AND wallet = ?').get(id, wallet) as DraftRow | undefined;
    if (!d) throw new Error('This draft is not there.');
    return { ...d, value: JSON.parse(d.config) as Draft };
  }
  save(wallet: string, id: string | null, value: Draft, ai: string | null = null): string {
    const text = JSON.stringify(value);
    if (text.length > 60_000) throw new Error('This draft is too large.');
    if (id) { this.draft(wallet, id); this.db.prepare('UPDATE drafts SET config = ?, changed = ? WHERE id = ?').run(text, nowSec(), id); return id; }
    if ((this.db.prepare('SELECT COUNT(*) c FROM drafts WHERE wallet = ?').get(wallet) as { c: number }).c >= 200) throw new Error('This wallet has 200 drafts. Delete some first.');
    const n = newId();
    this.db.prepare('INSERT INTO drafts (id, wallet, config, ai, changed) VALUES (?,?,?,?,?)').run(n, wallet, text, ai, nowSec());
    return n;
  }
  remove = (wallet: string, id: string): void => { this.draft(wallet, id); this.db.prepare('DELETE FROM drafts WHERE id = ?').run(id); };
  /** A draft that starts from a version of an own AI. */
  edit(wallet: string, name: string, number?: number): string {
    const a = this.lib.ai(name);
    if (!a || a.maker !== wallet) throw new Error('This is not your AI.');
    const v = this.lib.version(name, number ?? a.live ?? 1);
    if (!v) throw new Error('This version is not there.');
    return this.save(wallet, null, { ...this.lib.config(v), name, amount: String(v.amount) }, name);
  }
  /** Turns a draft into something that can answer. Checks every field and that the files belong to this wallet. */
  ready(wallet: string, d: Draft): { config: AiConfig; ai: Ready; amount: bigint; content: string } {
    const config = this.read(d);
    this.shop.shelf.mine(wallet, config.files);
    if (config.team.includes(String(d.name))) throw new BadConfig('team', 'An AI cannot hire itself.');
    for (const t of config.team) this.lib.find(t);
    const amount = /^\d{1,12}$/.test(d.amount ?? '0') ? BigInt(d.amount ?? '0') : -1n;
    if (amount < 0n || amount > MOST_AMOUNT) throw new BadConfig('amount', 'What you get per use goes from 0 to 1000 USDC.');
    if (config.base && this.lib.ai(config.base.ai) && config.base.ai === d.name) throw new BadConfig('base', 'An AI cannot be built on itself.');
    const ai = this.lib.assemble(config, wallet, amount, null);
    return { config, ai, amount, content: this.lib.hash(config, wallet) };
  }

  // ---- Tests
  testPrice = async (wallet: string, d: Draft): Promise<bigint> => priceOf(this.shop, examCeiling(this.shop, this.ready(wallet, d).ai, await this.shop.rates()));
  lastTest(content: string): ExamResult | null {
    const t = this.db.prepare("SELECT result FROM tests WHERE content = ? AND state = 'done' ORDER BY at DESC, rowid DESC LIMIT 1").get(content) as { result: string } | undefined;
    return t ? (JSON.parse(t.result) as ExamResult) : null;
  }
  async test(wallet: string, d: Draft, agreed: bigint | null, onNews?: (n: ExamNews) => void, signal?: AbortSignal): Promise<{ result: ExamResult; receipt: UseRow }> {
    const r = this.ready(wallet, d);
    const rates = await this.shop.rates();
    // The seed is drawn after the definition is fixed.
    const seed = newId(16);
    const { value, receipt } = await paid(this.shop, { wallet, kind: 'test', most: examCeiling(this.shop, r.ai, rates), agreed }, async (purse) => {
      const value = await exam(this.shop, r.ai, purse, { seed, content: r.content, rates, ...(signal ? { signal } : {}), ...(onNews ? { onNews } : {}) });
      return { value, model: modelById(r.ai.config.model)!.name, host: 'several companies', words: r.content };
    });
    this.db.prepare("INSERT INTO tests (id, ai, content, wallet, state, result, at) VALUES (?,?,?,?,'done',?,?)").run(newId(), String(d.name ?? ''), r.content, wallet, JSON.stringify(value), nowSec());
    return { result: value, receipt };
  }

  // ---- Publishing
  /** Writes the version down and says what the wallet has to sign. */
  async publish(wallet: string, d: Draft): Promise<{ name: string; number: number; address: string; instructions: Instruction[] }> {
    const name = checkName(d.name);
    const r = this.ready(wallet, d);
    const t = this.lastTest(r.content);
    if (!t) throw new Error('This version has not been tested yet. Every change needs a new test.');
    if (!t.pass) throw new Error('This version did not pass its test. Change what went wrong and test it again.');
    const p = this.shop.till.p;
    const [aiAccount, purse, config] = await Promise.all([this.shop.till.rpc.account(p.ai(name)), this.shop.till.purse(wallet), this.shop.till.config()]);
    const chain = aiAccount?.owner === p.id && aiAccount.data.length ? readAi(aiAccount.data) : null;
    if (chain && chain.maker !== wallet) throw new BadConfig('name', 'This short name belongs to somebody else.');
    if (chain?.status === 'burned') throw new Error('This AI was closed for cheating.');
    // What people pay for it goes straight into this account, so it has to be in order.
    if (purse.exists && !purse.sound) throw new Error('The USDC account of your wallet cannot take anything right now, so you could not be paid.');
    const number = (chain?.versions ?? 0) + 1;
    const address = p.version(p.ai(name), number);
    let parent: string | undefined;
    if (r.config.base) {
      parent = p.version(p.ai(r.config.base.ai), r.config.base.version);
      if ((await this.shop.till.version(parent)).status !== 'open') throw new Error('The AI this one is built on is not open any more.');
    }
    this.lib.prepare(name, wallet, r.config, r.amount, address, d.note ?? '', number);
    const lock = config.tokenSet && (chain?.locked ?? 0n) < config.lockAmount ? config.lockAmount - (chain?.locked ?? 0n) : 0n;
    return {
      name, number, address,
      instructions: [
        ...computeBudget(200_000, 10_000n), ...(purse.exists ? [] : [makeTokenAccount(wallet, wallet, p.usdc)]), ...(chain ? [] : [p.createAi(wallet, name)]),
        p.publish(wallet, { name, number, amount: r.amount, content: fromHex(r.content), ...(parent ? { parent } : {}) }),
        ...(lock > 0n ? [p.lock(wallet, name, tokenAddress(wallet, config.tokenMint, config.tokenProgram), config.tokenMint, config.tokenProgram, lock)] : []),
      ],
    };
  }
  /** Looks at Solana, compares it with what was tested, and opens the version. Safe to call again and again. */
  async open(name: string, number: number): Promise<VersionRow> {
    const v = this.lib.version(name, number);
    if (!v) throw new Error('This version is not there.');
    if (v.state === 'live') return v;
    const a = await this.shop.till.rpc.account(v.address!);
    if (!a || a.owner !== this.shop.till.p.id) throw new Error('This version is not on Solana yet.');
    const c = readVersion(a.data);
    const line = this.lib.line(v);
    if (c.content !== v.content || c.line.length !== line.length || c.line.some((l, i) => l.wallet !== line[i]!.maker || l.amount !== line[i]!.amount)) throw new Error('What is on Solana is not what was tested.');
    const t = this.lastTest(v.content);
    if (!t?.pass) throw new Error('This version did not pass its test.');
    const result = JSON.stringify(t);
    let tx = v.tx ?? '';
    if (c.status === 'waiting') {
      try { tx = await this.shop.till.send([this.shop.till.p.setVersion(this.shop.till.settler.address, name, v.address!, true, fromHex(sha(result)))], 40_000); } catch (e) {
        if (e instanceof ChainError && e.refusal === 122) throw new Error('The $FERUS for the lock is missing.');
        throw e;
      }
    } else if (c.status === 'closed') throw new Error('This version was closed.');
    this.lib.opened(name, number, tx, result);
    return this.lib.version(name, number)!;
  }
  /** Versions whose maker signed and then closed the page. */
  async watch(): Promise<void> {
    for (const v of this.db.prepare("SELECT ai, number FROM versions WHERE state = 'waiting' ORDER BY made LIMIT 50").all() as { ai: string; number: number }[]) await this.open(v.ai, v.number).catch(() => {});
    this.lib.sweep();
  }

  // ---- The picture on the page. Looked at like every other picture.
  picturePrice = async (): Promise<bigint> => priceOf(this.shop, lookCeiling(this.shop));
  async setPicture(wallet: string, name: string, bytes: Uint8Array, agreed: bigint | null): Promise<UseRow> {
    const a = this.lib.ai(name);
    if (!a || a.maker !== wallet) throw new Error('This is not your AI.');
    const p = pictureSize(bytes);
    if (!p) throw new Error('This is not a picture. PNG, JPEG and WebP work.');
    if (bytes.length > 1_500_000 || Math.max(p.width, p.height) > 1600 || Math.min(p.width, p.height) < 64) throw new Error('The picture has to be between 64 and 1600 pixels and smaller than 1.5 MB.');
    const { receipt } = await paid(this.shop, { wallet, kind: 'check', most: lookCeiling(this.shop), agreed }, async (purse) => { await look(this.shop, purse, bytes, p.type); return { value: null, model: 'Picture check', host: 'several companies', words: sha(bytes) }; });
    this.db.prepare('UPDATE ais SET picture = ?, picture_type = ? WHERE name = ?').run(Buffer.from(bytes), p.type, name);
    return receipt;
  }

  // ---- Reviews, only from people who paid for a use, one per person
  review(wallet: string, useId: string, good: boolean, text: string): void {
    const u = this.db.prepare('SELECT ai, version, wallet FROM uses WHERE id = ?').get(useId) as { ai: string | null; version: number; wallet: string } | undefined;
    if (!u || u.wallet !== wallet || !u.ai) throw new Error('A review needs a receipt of a use you paid for.');
    const v = this.lib.version(u.ai, u.version);
    if (v && this.lib.line(v).some((l) => l.maker === wallet)) throw new Error('Makers cannot review their own family line.');
    const t = text.replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e]/g, ' ').trim().slice(0, 500);
    this.db.prepare('INSERT INTO reviews (use_id, ai, version, wallet, good, text, at) VALUES (?,?,?,?,?,?,?) ON CONFLICT (ai, wallet) DO UPDATE SET good = excluded.good, text = excluded.text, at = excluded.at, version = excluded.version, use_id = excluded.use_id').run(useId, u.ai, u.version, wallet, good ? 1 : 0, t, nowSec());
  }
  report(name: string, wallet: string | null, reason: string, text: string): string {
    if (!this.lib.ai(name)) throw new Error('This AI is not there.');
    const REASONS = ['cheats', 'harm', 'copies', 'broken'];
    const id = newId();
    this.db.prepare("INSERT INTO reports (id, ai, wallet, reason, text, at, state) VALUES (?,?,?,?,?,?,'new')").run(id, name, wallet, REASONS.includes(reason) ? reason : 'broken', text.trim().slice(0, 1500), nowSec());
    return id;
  }

  // ---- Cases. Evidence is public, the maker can answer, and burning only works after the waiting time on Solana.
  cases = (name: string): { id: string; evidence: string; answer: string | null; at: number; state: string; tx: string | null }[] => this.db.prepare('SELECT id, evidence, answer, at, state, tx FROM cases WHERE ai = ? ORDER BY at DESC').all(name) as never;
  async openCase(name: string, evidence: string): Promise<string> {
    if (evidence.trim().length < 40) throw new Error('A case needs evidence that others can check.');
    const p = this.shop.till.p;
    const tx = await this.shop.till.send([p.openCase(this.shop.till.settler.address, name, fromHex(sha(evidence)))], 40_000);
    const id = newId();
    this.db.prepare("INSERT INTO cases (id, ai, evidence, at, state, tx) VALUES (?,?,?,?,'open',?)").run(id, name, evidence, nowSec(), tx);
    return id;
  }
  /** The answer itself is public here. Its hash is what the maker signs on Solana. */
  answerCase(wallet: string, name: string, answer: string): Instruction {
    const a = this.lib.ai(name);
    if (!a || a.maker !== wallet) throw new Error('This is not your AI.');
    if (answer.trim().length < 10 || answer.length > 8000) throw new Error('Write an answer of up to 8000 letters.');
    const c = this.db.prepare("SELECT id FROM cases WHERE ai = ? AND state = 'open'").get(name) as { id: string } | undefined;
    if (!c) throw new Error('There is no open case.');
    this.db.prepare('UPDATE cases SET answer = ? WHERE id = ?').run(answer, c.id);
    return this.shop.till.p.answerCase(wallet, name, fromHex(sha(answer)));
  }
  /** What ends a case. When the maker answered, only the owner's authority can sign it. When not, the settle account can too. */
  async endCase(name: string, burn: boolean, by: string): Promise<Instruction> {
    const c = await this.shop.till.config(0);
    return this.shop.till.p.closeCase(by, name, burn, c.tokenMint, c.tokenProgram);
  }
  closeCase = async (name: string, burn: boolean): Promise<string> => this.shop.till.send([await this.endCase(name, burn, this.shop.till.settler.address)], 80_000);
  /** Reads from Solana how a case ended. Nothing is believed that is not there. */
  async lookAtCase(name: string): Promise<'open' | 'burned' | 'dropped'> {
    const a = readAi((await this.shop.till.rpc.account(this.shop.till.p.ai(name)))!.data);
    if (a.status !== 'burned' && a.caseState !== 'none') return 'open';
    const how = a.status === 'burned' ? 'burned' : 'dropped';
    this.db.transaction(() => {
      this.db.prepare("UPDATE cases SET state = ? WHERE ai = ? AND state = 'open'").run(how, name);
      if (how === 'burned') this.db.prepare("UPDATE ais SET state = 'burned' WHERE name = ?").run(name);
    })();
    return how;
  }
  /** Looks at every open case, so a decision made on Solana shows on the page without anybody telling this server. */
  async caseRound(): Promise<void> { for (const c of this.db.prepare("SELECT DISTINCT ai FROM cases WHERE state = 'open' LIMIT 100").all() as { ai: string }[]) await this.lookAtCase(c.ai); }
  /** Follows what makers and the owner did on Solana without us: a lock that is on its way out takes an AI out of the store, a burned one closes it. */
  async listRound(): Promise<void> {
    const all = this.db.prepare("SELECT name, state FROM ais WHERE state IN ('listed', 'left', 'stopped')").all() as { name: string; state: string }[];
    const set = this.db.prepare('UPDATE ais SET state = ? WHERE name = ? AND state = ?');
    for (let i = 0; i < all.length; i += 100) {
      const part = all.slice(i, i + 100);
      const got = await this.shop.till.rpc.accounts(part.map((a) => this.shop.till.p.ai(a.name)));
      part.forEach((a, k) => {
        const x = got[k];
        if (!x?.data.length) return;
        const { status } = readAi(x.data);
        if (status === 'burned') { set.run('burned', a.name, a.state); this.db.prepare("UPDATE cases SET state = 'burned' WHERE ai = ? AND state = 'open'").run(a.name); }
        else if (a.state === 'listed' && status !== 'listed') set.run('left', a.name, 'listed');
        else if (a.state === 'left' && status === 'listed') set.run('listed', a.name, 'left');
      });
    }
  }
  /** Takes an AI off the site at once. Nothing on Solana changes. */
  stop(name: string): void { this.db.prepare("UPDATE ais SET state = 'stopped' WHERE name = ? AND state != 'burned'").run(name); }
}
