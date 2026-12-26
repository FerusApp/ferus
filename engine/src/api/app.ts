/** What a person does after connecting a wallet. The wallet signs in with a message, everything after that uses a session. */
import { buildMessage, tokenAddress, unsigned, usesLeft, type Instruction } from 'ferus-sdk/chain';
import type { Engine } from '../engine.ts';
import { ask, prepare, type Question, type Turn } from '../ask.ts';
import { NoAccess } from '../access.ts';
import { WHYS, type UseRow } from '../chain/till.ts';
import { nowSec, sha } from '../db.ts';
import { modelById } from '../hosts/catalog.ts';
import { makersFor, type Ready } from '../ais/library.ts';
import { nameFrom } from '../ais/shape.ts';
import { build, buildCeiling, listen, listenCeiling, picture, pictureCeiling, priceOf, speak, speakCeiling } from '../paid.ts';
import type { Draft } from '../studio.ts';
import { store } from '../store.ts';
import { max, USDC } from '../money.ts';
import { DONE, Refused, stream, type Call, type Route } from './http.ts';
import { jobPublic, usePublic, wavOf } from './open.ts';

/** What a new draft asks per use until its maker writes another amount; the page shows the same one. */
const START_AMOUNT = '20000';
const amountOf = (x: unknown): bigint => { if (typeof x !== 'string' || !/^\d{1,15}$/.test(x)) throw new Refused(400, 'request', 'This is not an amount.'); return BigInt(x); };
const agreedOf = (x: unknown): bigint | null => (x === undefined || x === null ? null : amountOf(x));
const b64 = (b: Uint8Array): string => Buffer.from(b).toString('base64');

const DAY = 86_400;
/** The longest limit a wallet can sign, a little under what the program takes. */
const MOST_DAYS = 31;

export function apiRoutes(e: Engine): Route[] {
  const { lib, shop, db, till, studio, desk, board, access } = e;
  const who = (c: Call): string => { if (!c.bearer?.startsWith('s_')) throw new NoAccess('Please connect your wallet first.'); return access.session(c.bearer); };
  type Go = (c: Call, wallet: string) => unknown;
  const R = (method: string, path: string, go: Go, room?: number): Route => ({ method, path, go: async (c) => go(c, who(c)), ...(room ? { room } : {}) });
  /** Routes that spend money. Only after the person has agreed to the terms. */
  const P = (method: string, path: string, go: Go, room?: number): Route => R(method, path, (c, w) => { if (!access.agreed(w)) throw new Refused(403, 'terms', 'Please read and accept the terms first.'); return go(c, w); }, room);
  const first = async (w: string) => (await e.perks.of(w)).front;
  /** A transaction only the person signs. */
  const plainTx = async (wallet: string, ix: Instruction[]): Promise<string> => b64(await till.letter(wallet, ix));
  /** A wallet that has never approved anything signs one small transaction first, which makes its record on Solana. */
  const firstTx = async (wallet: string): Promise<{ first: string } | null> => { const ix = await till.first(wallet); return ix.length ? { first: await plainTx(wallet, ix) } : null; };
  /** Everything of a wallet that is open besides uses: what it is, how much of the approval belongs to it, and how it stands. */
  const parts = (w: string) => [
    ...(db.prepare("SELECT * FROM jobs WHERE wallet = ? AND state IN ('open', 'working', 'waiting') ORDER BY made").all(w) as { address: string; spec: string; amount: number; paid: number | null; state: string; why: string | null }[]).map((j) => ({ kind: 'job', address: j.address, title: (JSON.parse(j.spec) as { title: string }).title, amount: String(j.state === 'waiting' ? (j.paid ?? j.amount) : j.amount), state: j.state, why: j.why })),
    ...(db.prepare("SELECT * FROM plans WHERE wallet = ? AND state = 'on' ORDER BY made").all(w) as { address: string; spec: string; amount: number; runs: number; next: number; note: string | null }[]).map((p) => ({ kind: 'plan', address: p.address, title: (JSON.parse(p.spec) as { title: string }).title, amount: String(BigInt(p.amount) * BigInt(p.runs)), state: 'on', why: p.note, runs: p.runs, each: String(p.amount), next: p.next })),
    ...(db.prepare("SELECT * FROM bounties WHERE wallet = ? AND state IN ('open', 'won', 'unpaid') ORDER BY made").all(w) as { address: string; spec: string; amount: number; state: string; covered: number }[]).map((b) => ({ kind: 'bounty', address: b.address, title: (JSON.parse(b.spec) as { title: string }).title, amount: String(b.amount), state: b.state, why: b.covered ? null : 'uncovered' })),
  ];

  const question = (wallet: string, b: any, over: Partial<Question> = {}): Question => {
    const turns = (Array.isArray(b.turns) ? b.turns : []).map((t: any): Turn => ({ role: t?.role === 'assistant' ? 'assistant' : 'user', text: String(t?.text ?? '') }));
    const ai: Ready | undefined = over.ai ?? (b.ai ? lib.find(String(b.ai), Number.isInteger(b.version) ? b.version : undefined) : undefined);
    return { wallet, turns, ...(ai ? { ai } : { model: String(b.model ?? '') }), files: (Array.isArray(b.files) ? b.files : []).map(String), search: b.search === true, allowService: b.allowService === true, ...(b.long === true ? { maxOut: 4000 } : {}), ...over };
  };
  const run = async (c: Call, wallet: string, q: Question, agreed: bigint | null): Promise<typeof DONE> => {
    const front = await first(wallet);
    // Everything that can be wrong is said before the stream starts.
    prepare(shop, q, await shop.rates());
    const leave = await e.line.enter(front, c.gone);
    try {
      const g = ask(shop, q, agreed, c.gone);
      const start = await g.next();
      const out = stream(c);
      if (!start.done) out.send(start.value);
      for (;;) {
        const n = await g.next();
        if (n.done) break;
        out.send(n.value.type === 'done' ? { type: 'done', cut: n.value.cut, receipt: usePublic(n.value.receipt, e) } : n.value);
      }
      out.end();
      return DONE;
    } finally { leave(); }
  };
  /** Trying a draft: its own maker pays nobody for their own part, but the AIs under it are paid as always. */
  const trying = (wallet: string, d: Draft): Ready => { const { ai } = studio.ready(wallet, d); const base = ai.config.base; return { ...ai, name: base?.ai ?? null, version: base?.version ?? null, line: ai.line.slice(0, -1) }; };

  const money: Route[] = [
    R('GET', '/api/me', async (c, w) => {
      const r = await till.room(w, c.url.searchParams.get('fresh') ? 0 : 4000);
      const u = r.user;
      const now = BigInt(nowSec());
      // Below this the approval on Solana should be, and it is no harm when it is higher: nobody can use the rest.
      const needed = u ? usesLeft(u, now) + u.jobs + u.plans + u.bounties : 0n;
      const live = !!u && u.limit > 0n && u.until > now;
      return {
        wallet: w, agreed: access.agreed(w), record: !!u, usdc: { exists: r.exists, sound: r.sound || !r.exists, amount: r.amount },
        limit: live ? u.limit : 0n, used: live ? u.used + r.waiting : 0n, left: live ? max(0n, u.limit - u.used - r.waiting) : 0n, until: u ? Number(u.until) : 0, open: r.open, free: r.free, waiting: r.waiting,
        approved: r.approved, needed, jobs: u?.jobs ?? 0n, plans: u?.plans ?? 0n, bounties: u?.bounties ?? 0n, parts: parts(w),
        owes: r.owes ? { why: r.owes, says: WHYS[r.owes], amount: r.waiting } : null,
        /** Somebody else's app was approved in the meantime, or the approval was taken back in a wallet app. */
        gone: needed > 0n && r.approved < needed, spentTotal: u?.spentTotal ?? 0n, perks: await e.perks.of(w),
      };
    }),
    R('POST', '/api/agree', (_c, w) => access.agree(w)),
    R('POST', '/api/signout', (c) => access.signOut(c.bearer!)),
    /** The limit for uses. The first time it also makes the record of the wallet, so there is one thing to sign. */
    P('POST', '/api/limit', async (c, w) => {
      const b = await c.json();
      const limit = amountOf(b.limit), days = Number(b.days);
      if (limit < 10_000n || limit > 100_000n * USDC) throw new Error('A limit goes from 0.01 to 100000 USDC.');
      if (!Number.isFinite(days) || days < 1 / 24 || days > MOST_DAYS) throw new Error(`A limit can last up to ${MOST_DAYS} days.`);
      const until = BigInt(nowSec() + Math.floor(days * DAY) - (days > MOST_DAYS - 1 ? 300 : 0));
      return { tx: await plainTx(w, [...(await till.first(w)), till.p.allow(w, limit, until)]), until };
    }, 30),
    /** Approves again exactly what is written on Solana. */
    R('POST', '/api/renew', async (_c, w) => { if ((await till.first(w)).length) throw new Error('This wallet has not approved anything yet.'); return { tx: await plainTx(w, [till.p.renew(w)]) }; }, 30),
    /** Ends everything. What was answered is charged first, if that works. The app can also build this transaction alone. */
    R('POST', '/api/end', async (_c, w) => {
      await till.settle([w]).catch(() => {});
      if (!(await till.user(w))) throw new Error('There is nothing to end.');
      const end = [till.p.endAll(w)];
      // Plans that are ended first give back their rent.
      for (const p of desk.plans(w).filter((x) => x.state === 'on')) { const more = [till.p.endPlan(w, p.address), ...end]; if (!till.fits(more)) break; end.unshift(more[0]!); }
      return { tx: await plainTx(w, end) };
    }, 30),
    /** The person signed something. What waited for that goes on at once. */
    R('POST', '/api/landed', async (_c, w) => { await till.signed(w); await desk.payRound(w); for (const b of db.prepare("SELECT address FROM bounties WHERE wallet = ? AND state IN ('open', 'won', 'unpaid')").all(w) as { address: string }[]) await board.pay(b.address).catch(() => {}); }, 60),
    R('GET', '/api/uses', (c, w) => {
      const before = Number(c.url.searchParams.get('before')) || Number.MAX_SAFE_INTEGER;
      const rows = db.prepare('SELECT * FROM uses WHERE wallet = ? AND n < ? ORDER BY n DESC LIMIT 50').all(w, before) as UseRow[];
      return { uses: rows.map((u) => ({ n: u.n, ...usePublic(u, e) })), more: rows.length === 50 };
    }),
    R('GET', '/api/uses/:id', (c, w) => { const p = till.proof(c.args.id!); if (!p || p.receipt.wallet !== w) throw new Refused(404, 'missing', 'There is no such receipt.'); const u = db.prepare("SELECT u.taken, u.charge, c.tx FROM uses u LEFT JOIN charges c ON c.id = u.charge AND c.state = 'done' WHERE u.id = ?").get(c.args.id) as { taken: number | null; charge: number | null; tx: string | null }; const job = u.charge === 0 ? desk.mine(w).find((j) => sha(j.address) === p.receipt.words) : undefined; return { ...p, title: p.receipt.ai ? lib.ai(p.receipt.ai)?.title ?? null : null, taken: u.taken === null ? null : String(u.taken), paidBy: u.tx ?? job?.tx ?? null }; }),
  ];

  const talk: Route[] = [
    R('POST', '/api/price', async (c, w) => { const b = await c.json(); const q = question(w, b); return { shown: prepare(shop, q, await shop.rates()).shown }; }, 240),
    P('POST', '/api/ask', async (c, w) => { const b = await c.json(); return run(c, w, question(w, b), agreedOf(b.agreed)); }, 120),
    R('GET', '/api/files', (_c, w) => db.prepare('SELECT id, name, kind, type, size, letters, pages, made, until FROM files WHERE wallet = ? AND (until IS NULL OR until > ?) ORDER BY made DESC').all(w, nowSec())),
    P('POST', '/api/files', async (c, w) => { const name = decodeURIComponent(String(c.q.headers['x-name'] ?? 'file')); return shop.shelf.add(w, name, await c.raw(20_000_000), c.url.searchParams.get('keep') === '1'); }, 60),
    R('DELETE', '/api/files/:id', (c, w) => {
      const [f] = shop.shelf.mine(w, [c.args.id!]);
      if (db.prepare("SELECT 1 FROM versions WHERE state = 'live' AND config LIKE ?").get(`%"${f!.id}"%`)) throw new Error('This file belongs to a published AI and stays as long as that version is open.');
      shop.shelf.remove(f!.id);
    }),
    R('POST', '/api/picture/price', async (c) => { const b = await c.json(); return { shown: await priceOf(shop, pictureCeiling(shop, String(b.model), String(b.prompt ?? ''))) }; }),
    P('POST', '/api/picture', async (c, w) => { const b = await c.json(); const shape = ['square', 'wide', 'tall'].includes(b.shape) ? b.shape : 'square'; const r = await picture(shop, w, String(b.model), String(b.prompt ?? ''), shape, agreedOf(b.agreed)); return { picture: b64(r.value.bytes), type: r.value.type, receipt: usePublic(r.receipt, e) }; }, 30),
    R('POST', '/api/speak/price', async (c) => ({ shown: await priceOf(shop, speakCeiling(shop, String((await c.json()).text ?? '').slice(0, 5000))) })),
    P('POST', '/api/speak', async (c, w) => { const b = await c.json(); const r = await speak(shop, w, String(b.text ?? ''), String(b.voice ?? ''), agreedOf(b.agreed)); return { sound: b64(r.value.bytes), type: r.value.type, receipt: usePublic(r.receipt, e) }; }, 30),
    P('POST', '/api/listen', async (c, w) => { const bytes = await wavOf(c); const r = await listen(shop, w, bytes, await priceOf(shop, listenCeiling(shop, bytes))); return { text: r.value, receipt: usePublic(r.receipt, e) }; }, 30),
  ];

  const making: Route[] = [
    R('GET', '/api/drafts', (_c, w) => studio.drafts(w)),
    R('POST', '/api/drafts', async (c, w) => { const b = await c.json(); return { id: studio.save(w, null, { amount: START_AMOUNT, ...(b.config ?? {}) }, null) }; }),
    R('GET', '/api/drafts/:id', (c, w) => { const d = studio.draft(w, c.args.id!); return { id: d.id, ai: d.ai, changed: d.changed, config: d.value }; }),
    R('PUT', '/api/drafts/:id', async (c, w) => ({ id: studio.save(w, c.args.id!, (await c.json()).config ?? {}) })),
    R('DELETE', '/api/drafts/:id', (c, w) => studio.remove(w, c.args.id!)),
    /** What is still missing, what it will cost and whether it is tested. */
    R('POST', '/api/drafts/:id/check', async (c, w) => {
      const d = studio.draft(w, c.args.id!).value;
      const r = studio.ready(w, d);
      const rates = await shop.rates();
      const t = studio.lastTest(r.content);
      return { price: prepare(shop, { wallet: '', ai: r.ai, turns: [{ role: 'user', text: 'x'.repeat(200) }] }, rates).shown, makers: r.ai.makers, base: makersFor(r.ai.line.slice(0, -1), w), tools: r.ai.tools, files: r.ai.files.length, services: r.ai.services, testPrice: await studio.testPrice(w, d), test: t };
    }),
    R('POST', '/api/build/price', async (c) => ({ shown: await priceOf(shop, buildCeiling(shop, String((await c.json()).wish ?? '').slice(0, 4000))) })),
    // The short name comes with it, so a draft can be published without touching a single field.
    P('POST', '/api/build', async (c, w) => { const b = await c.json(); const r = await build(shop, w, String(b.wish ?? ''), agreedOf(b.agreed)); return { config: { ...r.value, name: nameFrom(r.value.title) }, receipt: usePublic(r.receipt, e) }; }, 20),
    R('POST', '/api/drafts/:id/price', async (c, w) => { const b = await c.json(); return { shown: prepare(shop, question(w, b, { ai: trying(w, studio.draft(w, c.args.id!).value) }), await shop.rates()).shown }; }),
    P('POST', '/api/drafts/:id/try', async (c, w) => { const b = await c.json(); return run(c, w, question(w, b, { ai: trying(w, studio.draft(w, c.args.id!).value), kind: 'try' }), agreedOf(b.agreed)); }, 60),
    P('POST', '/api/drafts/:id/test', async (c, w) => {
      const b = await c.json();
      const d = studio.draft(w, c.args.id!).value;
      studio.ready(w, d);
      const agreed = agreedOf(b.agreed);
      const leave = await e.line.enter(await first(w), c.gone);
      try {
        // Money and price first, so a problem there is an ordinary answer and not a stream.
        const price = await studio.testPrice(w, d);
        if (agreed !== null && price > agreed) throw new Refused(409, 'price', 'The price has changed. Please look at it again.');
        const room = await till.room(w, 0);
        if (room.free < price) { await till.hold(w, price).then((h) => till.release(h)); }
        const out = stream(c);
        out.send({ type: 'start' });
        const r = await studio.test(w, d, agreed, (n) => out.send({ type: 'news', ...n }));
        out.send({ type: 'done', result: r.result, receipt: usePublic(r.receipt, e) });
        out.end();
        return DONE;
      } finally { leave(); }
    }, 10),
    P('POST', '/api/drafts/:id/publish', async (c, w) => { const p = await studio.publish(w, studio.draft(w, c.args.id!).value); return { name: p.name, number: p.number, address: p.address, tx: b64(unsigned(buildMessage(w, p.instructions, (await till.rpc.latestBlockhash()).blockhash))) }; }),
    R('POST', '/api/open', async (c, w) => {
      const b = await c.json();
      if (lib.ai(String(b.name))?.maker !== w) throw new Error('This is not your AI.');
      const v = await studio.open(String(b.name), Number(b.number));
      if (b.draft) { try { studio.remove(w, String(b.draft)); } catch { /* gone already */ } }
      return { name: v.ai, number: v.number, state: v.state };
    }),
    R('POST', '/api/ai/:name/edit', async (c, w) => { const b = await c.json(); return { id: studio.edit(w, c.args.name!, Number.isInteger(b.version) ? b.version : undefined) }; }),
    R('POST', '/api/ai/:name/live', async (c, w) => { const b = await c.json(); if (lib.ai(c.args.name!)?.maker !== w) throw new Error('This is not your AI.'); lib.setLive(c.args.name!, Number(b.number)); }),
    R('GET', '/api/picture-check/price', async () => ({ shown: await studio.picturePrice() })),
    P('POST', '/api/ai/:name/picture', async (c, w) => usePublic(await studio.setPicture(w, c.args.name!, await c.raw(1_600_000), await studio.picturePrice()), e), 10),
    R('POST', '/api/ai/:name/review', async (c, w) => { const b = await c.json(); studio.review(w, String(b.use), b.good === true, String(b.text ?? '')); }),
    R('GET', '/api/ai/:name/my-use', (c, w) => { const u = db.prepare('SELECT * FROM uses WHERE wallet = ? AND ai = ? ORDER BY n DESC LIMIT 1').get(w, c.args.name) as UseRow | undefined; return { use: u?.id ?? null, review: db.prepare('SELECT good, text FROM reviews WHERE wallet = ? AND ai = ?').get(w, c.args.name) ?? null }; }),
    R('POST', '/api/ai/:name/answer', async (c, w) => ({ tx: await plainTx(w, [studio.answerCase(w, c.args.name!, String((await c.json()).answer ?? ''))]) })),
    /** Takes the lock back: first announces it, after the waiting time it can be fetched. */
    R('POST', '/api/ai/:name/unlock', async (c, w) => {
      const k = await till.config();
      const name = c.args.name!;
      if (lib.ai(name)?.maker !== w || !k.tokenSet) throw new Error('This is not your AI.');
      return { tx: await plainTx(w, [(await c.json()).finish === true ? till.p.finishUnlock(w, name, tokenAddress(w, k.tokenMint, k.tokenProgram), k.tokenMint, k.tokenProgram) : till.p.startUnlock(w, name)]) };
    }),
    R('GET', '/api/maker', async (_c, w) => {
      const mine = db.prepare("SELECT name FROM ais WHERE maker = ? AND state != 'waiting' ORDER BY made DESC").all(w) as { name: string }[];
      const rates = await shop.rates();
      const cards = new Map(mine.length ? store(shop, lib, db, rates, { maker: w, count: 60 }).cards.map((x) => [x.name, x]) : []);
      const names = mine.map((m) => m.name);
      const since = nowSec() - 30 * DAY;
      type Sum = { uses: number; earned: bigint };
      const add = (m: Map<string, Sum>, k: string, uses: number, earned: bigint) => { const o = m.get(k) ?? { uses: 0, earned: 0n }; m.set(k, { uses: o.uses + uses, earned: o.earned + earned }); };
      const days = new Map<string, Sum>(), from = new Map<string, Sum>(), per = new Map<string, Sum>();
      const through = new Map<string, number>();
      // Everything here stands on Solana: the transactions that paid this wallet.
      for (const p of db.prepare('SELECT at / 86400 day, ai, through, SUM(uses) uses, SUM(amount) amount FROM payments WHERE maker = ? AND paid = 1 AND at > ? GROUP BY day, ai, through, kind').all(w, since) as { day: number; ai: string; through: string; uses: number; amount: number }[]) {
        add(days, String(p.day), p.uses, BigInt(p.amount)); if (p.uses) add(from, p.through, p.uses, BigInt(p.amount)); add(per, p.ai, p.uses, BigInt(p.amount));
        if (p.through !== p.ai) through.set(p.ai, (through.get(p.ai) ?? 0) + p.uses);
      }
      // Answered and on its way: charged at the next turn, out of the wallets of the people who asked.
      let coming = 0n;
      for (const u of db.prepare("SELECT u.ai, u.version, u.wallet, COUNT(*) c FROM uses u LEFT JOIN charges x ON x.id = u.charge WHERE u.ai IS NOT NULL AND (u.charge IS NULL OR x.state = 'sent') GROUP BY u.ai, u.version, u.wallet").all() as { ai: string; version: number; wallet: string; c: number }[]) if (u.wallet !== w) for (const s of till.steps(u.ai, u.version)) if (s.maker === w) coming += BigInt(s.amount) * BigInt(u.c);
      const all = db.prepare('SELECT COALESCE(SUM(CASE WHEN paid = 1 THEN amount END), 0) got, COALESCE(SUM(CASE WHEN paid = 0 THEN amount END), 0) missed FROM payments WHERE maker = ?').get(w) as { got: number; missed: number };
      const p = await till.purse(w, 5000);
      const today = Math.floor(nowSec() / DAY);
      return {
        /** Prizes that AIs of this maker tried for, so nobody has to go and look whether they are still covered. */
        prizes: (db.prepare("SELECT b.address, b.spec, b.amount, b.state, b.covered, b.winner, e.ai, e.state tried FROM bounties b JOIN entries e ON e.bounty = b.address JOIN ais a ON a.name = e.ai WHERE a.maker = ? AND (b.state IN ('open', 'won', 'unpaid') OR (b.state = 'paid' AND b.winner = e.ai)) GROUP BY b.address, e.ai ORDER BY b.made DESC LIMIT 30").all(w) as { address: string; spec: string; amount: number; state: string; covered: number; winner: string | null; ai: string; tried: string }[]).map((b) => ({ address: b.address, title: (JSON.parse(b.spec) as { title: string }).title, amount: String(b.amount), state: b.state, covered: b.covered === 1, ai: b.ai, aiTitle: lib.ai(b.ai)?.title ?? b.ai, won: b.winner === b.ai })),
        total: String(all.got), missed: String(all.missed), coming, usdc: { exists: p.exists, sound: p.sound, amount: p.amount },
        payments: (db.prepare('SELECT tx, MAX(at) at, SUM(CASE WHEN paid = 1 THEN amount ELSE 0 END) amount, SUM(uses) uses, MIN(paid) paid, MIN(kind) kind, GROUP_CONCAT(DISTINCT ai) ais FROM payments WHERE maker = ? GROUP BY tx ORDER BY MAX(n) DESC LIMIT 60').all(w) as { tx: string; at: number; amount: number; uses: number; paid: number; kind: string; ais: string }[]).map((x) => ({ tx: x.tx, at: x.at, amount: String(x.amount), uses: x.uses, whole: x.paid === 1, kind: x.kind, ais: x.ais.split(',').map((n) => lib.ai(n)?.title ?? n) })),
        days: Array.from({ length: 30 }, (_, i) => { const d = days.get(String(today - 29 + i)); return { day: today - 29 + i, uses: d?.uses ?? 0, earned: String(d?.earned ?? 0n) }; }),
        from: [...from].map(([name, f]) => ({ name, title: lib.ai(name)?.title ?? name, own: names.includes(name), ...f })).sort((a, b) => Number(b.earned - a.earned)).slice(0, 50),
        ais: mine.map((m) => { const a = lib.ai(m.name)!; const v = a.live ? lib.version(m.name, a.live) : undefined; return { name: m.name, title: a.title, state: a.state, picture: !!a.picture_type, version: a.live, amount: String(v?.amount ?? 0), price: cards.get(m.name)?.price ?? null, base: v?.base_ai ?? null, children: lib.children(m.name).length, ...(per.get(m.name) ?? { uses: 0, earned: 0n }), through: through.get(m.name) ?? 0, waiting: lib.versions(m.name).filter((x) => x.state === 'waiting').map((x) => x.number), cases: studio.cases(m.name).filter((x) => x.state === 'open').length }; }),
      };
    }),
  ];

  const jobOf = (c: Call, w: string) => { const j = desk.get(c.args.address!); if (j?.wallet !== w) throw new Refused(404, 'missing', 'There is no such job.'); return j; };
  const bountyOf = (c: Call, w: string) => { const b = board.get(c.args.address!); if (b?.wallet !== w) throw new Refused(404, 'missing', 'There is no such bounty.'); return b; };
  const jobs: Route[] = [
    R('GET', '/api/jobs', (_c, w) => ({ jobs: desk.mine(w).map((j) => jobPublic(e, j.address)), plans: desk.plans(w).map((p) => { const s = JSON.parse(p.spec) as { title: string; model: string }; return { address: p.address, title: s.title, worker: p.ai ? { name: p.ai, title: lib.ai(p.ai)?.title ?? p.ai } : null, model: modelById(s.model)?.name ?? null, amount: String(p.amount), gap: p.gap, runs: p.runs, next: p.next, state: p.state, note: p.note }; }) })),
    R('POST', '/api/jobs/price', async (c, w) => { const p = await desk.price(w, await c.json()); return { amount: p.amount, makers: p.makers + p.hires, hash: p.hash, checks: p.checks }; }),
    P('POST', '/api/jobs/order', async (c, w) => { const b = await c.json(); const f = await firstTx(w); if (f) return f; const o = await desk.order(w, b.job, amountOf(b.agreed), Number(b.hours) || 24); return { address: o.address, tx: b64(o.tx), amount: o.amount, deadline: o.deadline }; }, 30),
    R('POST', '/api/jobs/landed', async (c, w) => { const a = String((await c.json()).address); const j = await desk.adopt(a); if (!j || j.wallet !== w) throw new Refused(404, 'missing', 'This job is not on Solana yet.'); till.forget(w); if (desk.starting < desk.most) void desk.start(a); return jobPublic(e, a); }),
    R('GET', '/api/jobs/:address', (c, w) => jobPublic(e, jobOf(c, w).address)),
    R('GET', '/api/jobs/:address/files/:name', (c, w) => { const j = jobOf(c, w); const f = j.state === 'passed' ? desk.file(j.address, c.args.name!) : undefined; if (!f) throw new Refused(404, 'missing', 'There is no such file.'); return { ...f, name: c.args.name }; }),
    R('POST', '/api/jobs/:address/cancel', async (c, w) => { await desk.cancel(w, c.args.address!); return jobPublic(e, c.args.address!); }),
    /** Pays finished work with the person's own signature. Nothing to sign means it was paid in the meantime. */
    R('POST', '/api/jobs/:address/pay', async (c, w) => { const tx = await desk.payment(w, jobOf(c, w).address); return { tx: tx ? b64(tx) : null }; }, 30),
    P('POST', '/api/plans/order', async (c, w) => { const b = await c.json(); const f = await firstTx(w); if (f) return f; const o = await desk.planOrder(w, { job: b.job, agreed: amountOf(b.agreed), runs: Number(b.runs), gap: Number(b.gap), first: Number(b.first) || 0 }); return { address: o.address, amount: o.amount, tx: b64(o.tx) }; }, 30),
    R('POST', '/api/plans/landed', async (c, w) => { till.forget(w); const p = await desk.adoptPlan(String((await c.json()).address)); if (!p || p.wallet !== w) throw new Refused(404, 'missing', 'This plan is not on Solana yet.'); return { address: p.address, state: p.state }; }),
    R('POST', '/api/plans/:address/end', async (c, w) => { if (desk.plan(c.args.address!)?.wallet !== w) throw new Refused(404, 'missing', 'There is no such plan.'); return { tx: await plainTx(w, [till.p.endPlan(w, c.args.address!)]) }; }),
    P('POST', '/api/bounties/order', async (c, w) => { const b = await c.json(); const f = await firstTx(w); if (f) return f; const o = await board.order(w, b.bounty, amountOf(b.amount), Number(b.days) || 14); return { address: o.address, tx: b64(o.tx), deadline: o.deadline }; }, 20),
    R('POST', '/api/bounties/landed', async (c, w) => { const b = await board.adopt(String((await c.json()).address)); if (!b) throw new Refused(404, 'missing', 'This bounty is not on Solana yet.'); till.forget(w); await board.look(b.address); return { address: b.address, state: board.get(b.address)!.state }; }),
    R('POST', '/api/bounties/:address/price', async (c) => ({ shown: await board.entryPrice(c.args.address!, String((await c.json()).ai)) })),
    P('POST', '/api/bounties/:address/enter', async (c, w) => { const b = await c.json(); const r = await board.enter(w, c.args.address!, String(b.ai), agreedOf(b.agreed)); return { won: r.won, receipt: usePublic(r.receipt, e) }; }, 10),
    /** A prize that is owed, paid with the signature of the person who set it. */
    R('POST', '/api/bounties/:address/pay', async (c, w) => ({ tx: b64(await board.payment(w, bountyOf(c, w).address)) }), 30),
    /** Approves the prize again. */
    P('POST', '/api/bounties/:address/cover', async (c, w) => { const f = await firstTx(w); if (f) return f; return { tx: b64(await board.cover(w, bountyOf(c, w).address)) }; }, 30),
  ];

  const outside: Route[] = [
    R('GET', '/api/tokens', (_c, w) => access.tokens(w).map((t) => ({ id: t.id, name: t.name, made: t.made, last: t.last, most: t.most, spent: t.spent }))),
    P('POST', '/api/tokens', async (c, w) => { const b = await c.json(); const r = access.makeToken(w, String(b.name ?? ''), b.most === null || b.most === undefined ? null : amountOf(b.most)); return { token: r.token, id: r.row.id }; }, 20),
    R('DELETE', '/api/tokens/:id', (c, w) => access.endToken(w, c.args.id!)),
    R('GET', '/api/boxes', (_c, w) => e.boxes.mine(w).map((b) => ({ id: b.id, ai: b.ai, aiTitle: lib.ai(b.ai)?.title ?? b.ai, title: b.title, sites: JSON.parse(b.sites) as string[], perVisitor: b.per_visitor, mostDay: String(b.most_day), state: b.state, today: e.boxes.today(b.id) }))),
    P('POST', '/api/boxes', async (c, w) => { const b = await c.json(); lib.find(String(b.ai)); return { id: e.boxes.save(w, null, b).id }; }),
    R('PUT', '/api/boxes/:id', async (c, w) => { const b = await c.json(); lib.find(String(b.ai)); return { id: e.boxes.save(w, c.args.id!, b).id }; }),
    R('DELETE', '/api/boxes/:id', (c, w) => e.boxes.remove(w, c.args.id!)),
  ];
  return [...money, ...talk, ...making, ...jobs, ...outside];
}
