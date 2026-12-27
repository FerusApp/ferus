/** What anybody may call: the pages of the store, sign-in, the developer API under /v1 and chat boxes under /box. */
import { MAX_LINE, readAi } from 'ferus-sdk/chain';
import type { Engine } from '../engine.ts';
import { ask, prepare, type Question, type Turn } from '../ask.ts';
import type { ExamResult } from '../exam/exam.ts';
import { CATEGORIES, TOOL_WORDS, TOOLS } from '../ais/shape.ts';
import { STARTERS } from '../ais/starters.ts';
import type { TokenRow } from '../access.ts';
import { NoAccess } from '../access.ts';
import type { UseRow } from '../chain/till.ts';
import { DEFAULT_MODEL, modelById, MODELS, PICTURES, VOICES } from '../hosts/catalog.ts';
import type { Message, ToolShape } from '../hosts/types.ts';
import { publicSpec, type BountySpec, type EntryResult } from '../jobs/board.ts';
import { readUsdc, showUsdc } from '../money.ts';
import { listen, listenCeiling, picture, pictureCeiling, priceOf, speak, speakCeiling } from '../paid.ts';
import { prices, type PriceList } from '../prices.ts';
import { relay, relayPrice, type Relay } from '../relay.ts';
import { store, shownFor, type Sort } from '../store.ts';
import { DONE, Refused, stream, type Call, type Route } from './http.ts';

const RPC = new Set(['getAccountInfo', 'getMultipleAccounts', 'getLatestBlockhash', 'sendTransaction', 'getSignatureStatuses', 'getBlockHeight', 'simulateTransaction', 'getBalance', 'getTokenAccountsByOwner']);
export const usePublic = (u: UseRow, e: Engine) => ({ id: u.id, kind: u.kind, ai: u.ai, title: u.ai ? (e.lib.ai(u.ai)?.title ?? u.ai) : null, version: u.version, model: u.model, host: u.host, shown: String(u.shown), paid: String(u.paid), at: u.at, settled: u.charge !== null, taken: u.taken === null ? null : String(u.taken), batch: u.batch });

export function openRoutes(e: Engine): Route[] {
  const { lib, shop, db, till } = e;
  const R = (method: string, path: string, go: Route['go'], room?: number): Route => ({ method, path, go, ...(room ? { room } : {}) });
  const models = () => MODELS.filter((m) => e.router.homes(m).length).map((m) => ({ id: m.id, name: m.name, from: m.from, about: m.about, weights: m.weights, sees: m.sees, hosts: new Set(e.router.homes(m).map((h) => h.host)).size, up: e.router.isUp(m), api: e.router.homes(m, true).length > 0 }));
  const plainPrice = async (id: string) => { try { return String(prepare(shop, { wallet: '', model: id, turns: [{ role: 'user', text: 'x'.repeat(200) }] }, await shop.rates()).shown); } catch { return null; } };

  const page = async (name: string) => {
    const a = lib.ai(name);
    if (!a || a.state === 'waiting' || !a.live) throw new Refused(404, 'missing', 'There is no AI with this name.');
    const v = lib.version(name, a.live)!;
    const c = lib.config(v);
    const rates = await shop.rates();
    const [card] = store(shop, lib, db, rates, { names: [name] }).cards;
    const ready = (() => { try { return lib.find(name); } catch { return null; } })();
    const t = v.result ? (JSON.parse(v.result) as ExamResult) : null;
    return {
      name, title: a.title, about: a.about, category: a.category, state: a.state, maker: a.maker, picture: !!a.picture_type, card: card ?? null, model: modelById(c.model) ? { id: c.model, name: modelById(c.model)!.name, sees: modelById(c.model)!.sees } : null,
      questions: c.questions, tools: (ready?.tools ?? c.tools).map((x) => ({ id: x, says: TOOL_WORDS[x] })), services: (ready?.services ?? []).map((s) => ({ host: new URL(s.url).host, says: s.says, from: s.from })), files: ready?.files.length ?? 0, team: c.team.map((n) => ({ name: n, title: lib.ai(n)?.title ?? n })),
      instructions: c.open ? c.instructions : null, base: v.base_ai ? { name: v.base_ai, title: lib.ai(v.base_ai)?.title ?? v.base_ai, version: v.base_number, open: true } : null,
      price: String(shownFor(shop, lib, rates, name)), makers: String(v.line_sum), canBuild: (ready?.line.length ?? 9) < MAX_LINE, version: a.live, address: till.p.ai(name),
      tested: t ? { at: t.at, pass: t.pass, answers: t.answers.score, straight: t.straight.score, first: t.speed.first, tricks: t.tricks.found.length } : null,
      versions: lib.versions(name).filter((x) => x.state === 'live').map((x) => ({ number: x.number, opened: x.opened, note: x.note, live: x.number === a.live, makers: String(x.line_sum), tx: x.tx, content: x.content, address: x.address })),
      children: lib.children(name).map((k) => ({ name: k.name, title: k.title })),
      reviews: db.prepare('SELECT good, text, at, version FROM reviews WHERE ai = ? ORDER BY at DESC LIMIT 50').all(name), cases: e.studio.cases(name),
    };
  };
  const usesOf = db.prepare('SELECT COUNT(*) c FROM uses WHERE ai = ?');
  /** The whole family of one AI: upwards what it stands on, downwards what stands on it. */
  const tree = (name: string) => {
    const a = lib.ai(name);
    if (!a?.live) throw new Refused(404, 'missing', 'There is no AI with this name.');
    const line = lib.line(lib.version(name, a.live)!);
    let count = 0;
    const node = (n: string, depth: number): unknown => { const x = lib.ai(n)!; count++; return { name: n, title: x.title, about: x.about, maker: x.maker, picture: !!x.picture_type, uses: (usesOf.get(n) as { c: number }).c, children: depth < MAX_LINE && count < 400 ? lib.children(n).map((k) => node(k.name, depth + 1)) : [] }; };
    const top = line[0]!.ai && lib.ai(line[0]!.ai) ? line[0]!.ai : name;
    return { asked: name, line: line.map((l) => ({ name: l.ai || name, title: l.title })), root: node(top, 0) };
  };
  const bounty = async (address: string) => {
    const b = e.board.get(address) ?? (await e.board.adopt(address));
    if (!b) throw new Refused(404, 'missing', 'There is no bounty at this address.');
    const over = b.state !== 'open';
    const covered = await e.board.look(address).catch(() => null);
    const seen = e.board.get(address)!;
    return {
      address: b.address, wallet: b.wallet, amount: String(b.amount), deadline: b.deadline, state: seen.state, covered, made: b.made, won: b.won, tx: b.tx, winner: b.winner ? { name: b.winner, title: lib.ai(b.winner)?.title ?? b.winner } : null, spec: publicSpec(JSON.parse(b.spec) as BountySpec, over),
      entries: e.board.entries(address).map((x) => ({ ai: x.ai, title: lib.ai(x.ai)?.title ?? x.ai, version: x.version, state: x.state, at: x.at, lines: (JSON.parse(x.result) as EntryResult).lines.map((l) => (l.hidden && !over ? { good: l.good, hidden: true } : l)) })),
    };
  };

  let list: { at: number; is: Promise<PriceList> } | null = null;

  const pages: Route[] = [
    R('GET', '/health', () => ({ ok: true })),
    R('GET', '/api/info', async () => {
      const c = await till.config();
      const pots = await till.pots();
      return {
        site: e.settings.site, program: till.p.id, usdc: till.p.usdc, paused: c.paused, local: e.settings.local, model: DEFAULT_MODEL, settler: till.settler.address,
        models: await Promise.all(models().map(async (m) => ({ ...m, price: await plainPrice(m.id) }))), pictures: PICTURES.map(({ id, name, from, about }) => ({ id, name, from, about })), voices: VOICES,
        categories: CATEGORIES, tools: TOOLS.map((id) => ({ id, says: TOOL_WORDS[id] })), starters: STARTERS,
        waits: { bounty: Number(c.bountyWait), case: Number(c.caseWait), unlock: Number(c.unlockWait) },
        // Says nothing about a token as long as there is none.
        token: c.tokenSet ? { mint: c.tokenMint, program: c.tokenProgram, lock: String(c.lockAmount), decimals: pots.tokenDecimals, burned: String(pots.burnedTokens), cheatBurned: String(pots.cheatBurned), locked: String(pots.locked), perks: await e.perks.shown(), burns: db.prepare('SELECT tx, tokens, at FROM burns ORDER BY at DESC LIMIT 20').all() } : null,
      };
    }),
    // The same for everybody, so it is worked out at most every twenty seconds. A failure is not kept.
    R('GET', '/api/prices', () => {
      if (!list || Date.now() - list.at > 20_000) { const is = prices(shop, e.router.isUp); list = { at: Date.now(), is }; is.catch(() => { list = null; }); }
      return list.is;
    }),
    R('GET', '/api/store', async (c) => {
      const s = c.url.searchParams;
      return store(shop, lib, db, await shop.rates(), { find: (s.get('find') ?? '').slice(0, 100), ...(s.get('category') ? { category: s.get('category')! } : {}), ...(s.get('maker') ? { maker: s.get('maker')! } : {}), sort: (['best', 'new', 'cheap', 'tested'].includes(s.get('sort') ?? '') ? s.get('sort') : 'best') as Sort, from: Math.max(0, Number(s.get('from')) || 0) });
    }),
    R('GET', '/api/ai/:name', (c) => page(c.args.name!)),
    R('GET', '/api/ai/:name/tree', (c) => tree(c.args.name!)),
    R('GET', '/api/ai/:name/chain', async (c) => { const a = await till.rpc.account(till.p.ai(c.args.name!)); return a?.data.length ? readAi(a.data) : null; }),
    R('GET', '/api/ai/:name/tested/:number', (c) => {
      const v = lib.version(c.args.name!, Number(c.args.number));
      if (!v?.result) throw new Refused(404, 'missing', 'This version has no test.');
      return { ...(JSON.parse(v.result) as ExamResult), title: lib.ai(v.ai)!.title, name: v.ai, number: v.number, content: v.content, address: v.address };
    }),
    R('GET', '/api/ai/:name/picture', (c) => {
      const p = db.prepare('SELECT picture, picture_type FROM ais WHERE name = ?').get(c.args.name) as { picture: Buffer | null; picture_type: string } | undefined;
      if (!p?.picture) throw new Refused(404, 'missing', 'There is no picture.');
      return { bytes: p.picture, type: p.picture_type, age: 300 };
    }),
    R('GET', '/api/bounties', () => e.board.list().map((b) => { const s = JSON.parse(b.spec) as BountySpec; return { address: b.address, title: s.title, wish: s.wish, amount: String(b.amount), deadline: b.deadline, state: b.state, covered: b.covered === 1, wallet: b.wallet, questions: s.cases.length, entries: (db.prepare('SELECT COUNT(*) c FROM entries WHERE bounty = ?').get(b.address) as { c: number }).c, winner: b.winner ? { name: b.winner, title: lib.ai(b.winner)?.title ?? b.winner } : null }; })),
    R('GET', '/api/bounties/:address', (c) => bounty(c.args.address!)),
    R('GET', '/api/status', async () => {
      const height = await till.rpc.call<number>('getBlockHeight').catch(() => null);
      const b = db.prepare("SELECT number, count, at, tx FROM batches WHERE state = 'done' ORDER BY number DESC LIMIT 1").get();
      const paused = height === null ? null : (await till.config().catch(() => null))?.paused ?? null;
      return { at: Date.now(), since: e.started, solana: height !== null, paused, hosts: e.router.health(), models: models().map((m) => ({ id: m.id, name: m.name, up: m.up, hosts: m.hosts })), batch: b ?? null, waiting: (db.prepare('SELECT COUNT(*) c FROM uses WHERE charge IS NULL').get() as { c: number }).c, jobs: (db.prepare("SELECT COUNT(*) c FROM jobs WHERE state IN ('open', 'working')").get() as { c: number }).c, line: e.line.waiting };
    }),
    R('GET', '/api/batches', () => db.prepare("SELECT number, root, count, at, tx FROM batches WHERE state = 'done' ORDER BY number DESC LIMIT 100").all()),
    R('POST', '/api/rpc', async (c) => {
      const b = await c.json<{ method: string; params: unknown[]; id: unknown }>();
      if (!RPC.has(b.method)) throw new Refused(403, 'request', 'This call is not passed on.');
      const r = await fetch(e.settings.publicRpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: b.method, params: Array.isArray(b.params) ? b.params : [] }), signal: AbortSignal.timeout(20_000) }).catch(() => { throw new Refused(503, 'solana', 'Solana cannot be reached right now.'); });
      return r.json();
    }, 240),
    R('POST', '/api/signin/ask', async (c) => e.access.challenge((await c.json()).wallet), 40),
    R('POST', '/api/signin', async (c) => { const b = await c.json(); return e.access.signIn(String(b.id), new Uint8Array(Buffer.from(String(b.signature), 'base64'))); }, 40),
    R('POST', '/api/ai/:name/report', async (c) => { const b = await c.json(); return { id: e.studio.report(c.args.name!, null, String(b.reason), String(b.text ?? '')) }; }, 6),
  ];

  // ---- /v1, for programs
  const token = async (c: Call): Promise<TokenRow> => {
    if (!c.bearer) throw new NoAccess('Send your access token as "Authorization: Bearer ferus_...".');
    const t = e.access.token(c.bearer);
    rooms.take(`t ${t.wallet}`, (await e.perks.of(t.wallet)).room);
    return t;
  };
  const rooms = new (class { readonly #b = new Map<string, { left: number; at: number }>(); take(who: string, per: number) { const now = Date.now(); const b = this.#b.get(who) ?? { left: per, at: now }; b.left = Math.min(per, b.left + ((now - b.at) / 60_000) * per); b.at = now; if (this.#b.size > 20_000) this.#b.clear(); this.#b.set(who, b); if (b.left < 1) throw new Refused(429, 'busy', `This wallet can send ${per} requests a minute.`); b.left--; } })();
  const cap = (c: Call, b: any): bigint | null => {
    const x = b?.ferus?.max_price ?? c.q.headers['x-max-price'];
    // A top level max_price would be read by nobody and the ask would run without a ceiling.
    // Say so instead of spending the money.
    if (x === undefined && b?.max_price !== undefined) throw new Refused(400, 'request', 'Put max_price inside "ferus" or send it as the x-max-price header. On its own in the body it is not read.');
    if (x === undefined) return null;
    const m = readUsdc(String(x));
    if (m === null) throw new Refused(400, 'request', 'max_price is an amount in USDC, for example "0.05".');
    return m;
  };
  const text = (x: unknown): string => (typeof x === 'string' ? x : Array.isArray(x) ? x.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n') : '');

  /** The usual request of chat programs, turned into one of ours. An AI keeps its own instructions. */
  const asked = (t: TokenRow, b: any): { q: Question | null; r: Relay | null } => {
    const id = String(b?.model ?? '');
    const list = Array.isArray(b?.messages) ? (b.messages as Message[]) : [];
    if (!list.length || list.length > 400) throw new Refused(400, 'request', 'messages has to be a list with at least one message.');
    if (!list.every((m) => m && ['system', 'developer', 'user', 'assistant', 'tool'].includes(m.role))) throw new Refused(400, 'request', 'Every message needs a role.');
    const maxOut = Number(b.max_completion_tokens ?? b.max_tokens) || undefined;
    const common = { wallet: t.wallet, token: t.id, ...(typeof b.temperature === 'number' ? { temperature: Math.min(2, Math.max(0, b.temperature)) } : {}) };
    const tools = (Array.isArray(b.tools) ? b.tools : []) as ToolShape[];
    const m = modelById(id);
    if (m && (tools.length || list.some((x) => x.role === 'tool' || x.tool_calls))) {
      if (tools.length > 64 || !tools.every((x) => x?.type === 'function' && /^[\w-]{1,64}$/.test(x.function?.name ?? ''))) throw new Refused(400, 'request', 'These tools cannot be read.');
      return { q: null, r: { ...common, model: id, tools: tools.map((x) => ({ type: 'function', function: { name: x.function.name, description: String(x.function.description ?? ''), parameters: x.function.parameters ?? { type: 'object', properties: {} } } })), maxOut: Math.min(Math.max(maxOut ?? 2000, 16), 8000), messages: list.map((x) => ({ role: (x.role as string) === 'developer' ? 'system' : x.role, content: x.content === null ? null : text(x.content), ...(x.tool_calls ? { tool_calls: x.tool_calls } : {}), ...(x.tool_call_id ? { tool_call_id: x.tool_call_id } : {}) })) } };
    }
    const system = list.filter((x) => x.role === 'system' || (x.role as string) === 'developer').map((x) => text(x.content)).join('\n\n');
    const turns = list.filter((x) => x.role === 'user' || x.role === 'assistant').map((x): Turn => ({ role: x.role as Turn['role'], text: text(x.content) }));
    if (list.some((x) => Array.isArray(x.content) && x.content.some((p: any) => p?.type !== 'text'))) throw new Refused(400, 'request', 'Send text here. Pictures work in the app.');
    const extra = { ...(maxOut ? { maxOut } : {}), search: b?.ferus?.search === true, allowService: b?.ferus?.allow_service === true };
    if (m) return { r: null, q: { ...common, ...extra, model: id, turns, system, resale: true } };
    const [name, number] = id.split('@');
    let ai;
    try { ai = lib.find(name!, number ? Number(number) : undefined); } catch { throw new Refused(404, 'missing', `There is no model or AI called "${id.slice(0, 60)}".`); }
    // Words a program puts in front are part of the question. They never replace what the maker wrote.
    if (system && turns.length) turns[0] = { role: 'user', text: `${system}\n\n${turns[0]!.text}` };
    return { r: null, q: { ...common, ...extra, ai, turns } };
  };
  const first = async (wallet: string) => (await e.perks.of(wallet)).front;

  const v1: Route[] = [
    R('GET', '/v1/models', async () => {
      const rates = await shop.rates();
      const { cards } = store(shop, lib, db, rates, { count: 60 });
      const plain = await Promise.all(models().filter((m) => m.api).map(async (m) => ({ id: m.id, object: 'model', created: 1_766_620_800, owned_by: m.from, name: m.name, description: m.about, price: showUsdc(BigInt((await plainPrice(m.id)) ?? 0)) })));
      return { object: 'list', data: [...plain, ...cards.map((c) => ({ id: c.name, object: 'model', created: c.opened, owned_by: c.maker, name: c.title, description: c.about, price: showUsdc(BigInt(c.price)) }))] };
    }),
    R('GET', '/v1/ais', async (c) => { const r = store(shop, lib, db, await shop.rates(), { find: (c.url.searchParams.get('find') ?? '').slice(0, 100), ...(c.url.searchParams.get('category') ? { category: c.url.searchParams.get('category')! } : {}), from: Number(c.url.searchParams.get('from')) || 0 }); return { all: r.all, ais: r.cards.map((x) => ({ name: x.name, title: x.title, about: x.about, category: x.category, model: x.model, tools: x.tools, price: showUsdc(BigInt(x.price)), answers: x.answers, straight: x.straight, page: `${e.settings.site}/ai/${x.name}` })) }; }),
    R('GET', '/v1/ais/:name', async (c) => { const p = await page(c.args.name!); return { ...p, price: showUsdc(BigInt(p.price)), makers: undefined, page: `${e.settings.site}/ai/${p.name}` }; }),
    R('GET', '/v1/limit', async (c) => { const t = await token(c); const r = await till.room(t.wallet); const u = r.open ? r.user : null; return { wallet: t.wallet, usdc_in_wallet: showUsdc(r.amount), limit: showUsdc(u?.limit ?? 0n), used: showUsdc((u?.used ?? 0n) + (u ? r.waiting : 0n)), until: u ? Number(u.until) : null, can_use: showUsdc(r.free), unpaid: r.owes ? showUsdc(r.waiting) : null, token_limit: t.most === null ? null : showUsdc(BigInt(t.most)), token_used: showUsdc(BigInt(t.spent)) }; }),
    R('POST', '/v1/price', async (c) => { const t = await token(c); const x = asked(t, await c.json()); const rates = await shop.rates(); return { price: showUsdc(x.q ? prepare(shop, x.q, rates).shown : relayPrice(shop, x.r!, rates).shown), currency: 'USDC' }; }),
    R('GET', '/v1/receipts', async (c) => { const t = await token(c); return (db.prepare('SELECT * FROM uses WHERE wallet = ? ORDER BY n DESC LIMIT 100').all(t.wallet) as UseRow[]).map((u) => ({ ...usePublic(u, e), paid: showUsdc(BigInt(u.paid)), shown: showUsdc(BigInt(u.shown)) })); }),
    R('GET', '/v1/receipts/:id', async (c) => { const t = await token(c); const p = till.proof(c.args.id!); if (!p || p.receipt.wallet !== t.wallet) throw new Refused(404, 'missing', 'There is no such receipt.'); return p; }),
    R('POST', '/v1/chat/completions', async (c) => {
      const t = await token(c);
      const b = await c.json();
      const x = asked(t, b);
      const rates = await shop.rates();
      const shown = x.q ? prepare(shop, x.q, rates).shown : relayPrice(shop, x.r!, rates).shown;
      const most = cap(c, b);
      if (most !== null && shown > most) throw new Refused(402, 'price', `This would cost up to ${showUsdc(shown)} USDC, which is above your max_price.`);
      const id = `chatcmpl-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      const head = { id, created: Math.floor(Date.now() / 1000), model: String(b.model) };
      const leave = await e.line.enter(await first(t.wallet), c.gone);
      const out = b.stream === true ? stream(c, { 'x-ferus-price': showUsdc(shown) }) : null;
      const chunk = (delta: unknown, finish: string | null = null, more: object = {}) => out?.raw(JSON.stringify({ ...head, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }], ...more }));
      try {
        let words = '';
        let calls: unknown[] | undefined, reason = 'stop', usage: object | undefined;
        chunk({ role: 'assistant', content: '' });
        const receipt = await e.access.within(t, shown, async () => {
          if (x.r) {
            const g = relay(shop, x.r, shown, c.gone);
            for (;;) {
              const n = await g.next();
              if (n.done) { if (n.value.calls.length) { calls = n.value.calls; reason = 'tool_calls'; } else if (n.value.reason === 'length') reason = 'length'; if (n.value.tokensIn !== null) usage = { prompt_tokens: n.value.tokensIn, completion_tokens: n.value.tokensOut ?? 0, total_tokens: n.value.tokensIn + (n.value.tokensOut ?? 0) }; return n.value.receipt; }
              if (n.value.type === 'text') { words += n.value.text; chunk({ content: n.value.text }); }
              // A stream of this shape cannot take words back, so it ends and the program may ask again. Nothing is charged for that.
              if (n.value.type === 'again') { if (out && words) throw new Refused(503, 'hosts', 'The answer broke off. Nothing was charged. Please send it again.'); words = ''; }
              if (n.value.type === 'calls') chunk({ tool_calls: n.value.calls.map((k, i) => ({ index: i, ...k })) });
            }
          }
          const g = ask(shop, x.q!, shown, c.gone);
          for (;;) {
            const n = await g.next();
            if (n.done) return n.value;
            if (n.value.type === 'text') { words += n.value.text; chunk({ content: n.value.text }); }
            if (n.value.type === 'again') { if (out && words) throw new Refused(503, 'hosts', 'The answer broke off. Nothing was charged. Please send it again.'); words = ''; }
            if (n.value.type === 'done' && n.value.cut) reason = 'length';
          }
        });
        const ferus = { receipt: receipt.id, paid: showUsdc(BigInt(receipt.paid)), currency: 'USDC', model: receipt.model, host: receipt.host };
        if (out) { chunk({}, reason, { ...(usage ? { usage } : {}), ferus }); out.raw('[DONE]'); out.end(); return DONE; }
        c.s.setHeader('x-ferus-receipt', receipt.id);
        c.s.setHeader('x-ferus-paid', ferus.paid);
        return { ...head, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: words || null, ...(calls ? { tool_calls: calls } : {}) }, finish_reason: reason }], ...(usage ? { usage } : {}), ferus };
      } finally { leave(); }
    }),
    R('POST', '/v1/images/generations', async (c) => {
      const t = await token(c);
      const b = await c.json();
      const id = String(b.model ?? PICTURES[0]!.id), prompt = String(b.prompt ?? '');
      const p = PICTURES.find((x) => x.id === id && x.homes.some((h) => e.router.hosts.get(h.host)?.resale));
      if (!p) throw new Refused(404, 'missing', 'There is no picture model with this name.');
      const [w, h] = String(b.size ?? '1024x1024').split('x').map(Number);
      const shown = await priceOf(shop, pictureCeiling(shop, id, prompt, true));
      const most = cap(c, b);
      if (most !== null && shown > most) throw new Refused(402, 'price', `This would cost up to ${showUsdc(shown)} USDC, which is above your max_price.`);
      let value!: { bytes: Uint8Array; type: string };
      const r = await e.access.within(t, shown, async () => { const x = await picture(shop, t.wallet, id, prompt, (w ?? 1) > (h ?? 1) ? 'wide' : (w ?? 1) < (h ?? 1) ? 'tall' : 'square', shown, t.id, true); value = x.value; return x.receipt; });
      return { created: r.at, data: [{ b64_json: Buffer.from(value.bytes).toString('base64') }], ferus: { receipt: r.id, paid: showUsdc(BigInt(r.paid)), currency: 'USDC', model: r.model, host: r.host } };
    }),
    R('POST', '/v1/audio/speech', async (c) => {
      const t = await token(c);
      const b = await c.json();
      const words = String(b.input ?? '');
      const shown = await priceOf(shop, speakCeiling(shop, words, true));
      let value!: { bytes: Uint8Array; type: string };
      const r = await e.access.within(t, shown, async () => { const x = await speak(shop, t.wallet, words, String(b.voice ?? ''), shown, t.id, true); value = x.value; return x.receipt; });
      c.s.setHeader('x-ferus-receipt', r.id);
      return value;
    }),
    R('POST', '/v1/audio/transcriptions', async (c) => {
      const t = await token(c);
      const bytes = await wavOf(c);
      const shown = await priceOf(shop, listenCeiling(shop, bytes, true));
      let words = '';
      const r = await e.access.within(t, shown, async () => { const x = await listen(shop, t.wallet, bytes, shown, t.id, true); words = x.value; return x.receipt; });
      return { text: words, ferus: { receipt: r.id, paid: showUsdc(BigInt(r.paid)), currency: 'USDC' } };
    }),
    R('POST', '/v1/jobs/price', async (c) => { const t = await token(c); const p = await e.desk.price(t.wallet, await c.json()); return { price: showUsdc(p.amount), amount: String(p.amount), hash: p.hash, checks: p.checks }; }),
    R('POST', '/v1/jobs', async (c) => { const t = await token(c); const b = await c.json(); const o = await e.desk.order(t.wallet, b.job, readUsdc(String(b.max_price)) ?? 0n, Number(b.hours) || 24); return { address: o.address, transaction: Buffer.from(o.tx).toString('base64'), amount: String(o.amount), price: showUsdc(o.amount), deadline: Number(o.deadline), nonce: String(o.nonce), hash: o.hash, program: till.p.id, usdc: till.p.usdc }; }),
    R('GET', '/v1/jobs/:address', async (c) => { const t = await token(c); const j = await e.desk.adopt(c.args.address!); if (!j || j.wallet !== t.wallet) throw new Refused(404, 'missing', 'There is no such job.'); if (j.state === 'waiting') await e.desk.payRound(t.wallet); else void e.desk.start(j.address); return jobPublic(e, j.address); }),
    R('POST', '/v1/jobs/:address/pay', async (c) => { const t = await token(c); if (e.desk.get(c.args.address!)?.wallet !== t.wallet) throw new Refused(404, 'missing', 'There is no such job.'); const tx = await e.desk.payment(t.wallet, c.args.address!); return { transaction: tx ? Buffer.from(tx).toString('base64') : null, program: till.p.id, usdc: till.p.usdc }; }),
    R('GET', '/v1/jobs/:address/files/:name', async (c) => { const t = await token(c); if (e.desk.get(c.args.address!)?.wallet !== t.wallet) throw new Refused(404, 'missing', 'There is no such job.'); const f = e.desk.get(c.args.address!)?.state === 'passed' ? e.desk.file(c.args.address!, c.args.name!) : undefined; if (!f) throw new Refused(404, 'missing', 'There is no such file.'); return { ...f, name: c.args.name }; }),
  ];

  // ---- /box, for chat boxes on other websites
  const box: Route[] = [
    R('GET', '/box/:id', (c) => { const b = e.boxes.open(c.args.id!, c.origin); const a = lib.ai(b.ai); if (!a?.live) throw new Refused(404, 'missing', 'This AI is not available.'); return { title: b.title, ai: a.title, about: a.about, questions: lib.config(lib.version(b.ai, a.live)!).questions.slice(0, 3), page: `${e.settings.site}/ai/${b.ai}` }; }, 60),
    R('POST', '/box/:id/ask', async (c) => {
      const b = e.boxes.open(c.args.id!, c.origin);
      const x = await c.json();
      const turns = (Array.isArray(x.turns) ? x.turns : []).slice(-12).map((t: any): Turn => ({ role: t?.role === 'assistant' ? 'assistant' : 'user', text: String(t?.text ?? '').slice(0, 4000) }));
      const q: Question = { wallet: b.wallet, ai: lib.find(b.ai), turns, box: b.id, maxOut: 700 };
      const shown = prepare(shop, q, await shop.rates()).shown;
      const leave = await e.line.enter(false, c.gone);
      try {
        await e.boxes.within(b, c.ip, shown, async () => {
          const out = stream(c);
          const g = ask(shop, q, shown, c.gone);
          for (;;) {
            const n = await g.next();
            if (n.done) { out.send({ type: 'done' }); out.end(); return n.value; }
            // The visitor sees the answer, not what it costs the owner.
            if (['text', 'again', 'step', 'sources'].includes(n.value.type)) out.send(n.value);
          }
        });
      } catch (err) {
        // The visitor does not need to know why the owner's limit is used up.
        if ((err as Error).name === 'NeedMoney') throw new Refused(503, 'box', 'This chat box is resting right now.');
        throw err;
      } finally { leave(); }
      return DONE;
    }, 20),
  ];
  return [...pages, ...v1, ...box];
}

export function jobPublic(e: Engine, address: string) {
  const j = e.desk.get(address)!;
  const end = j.result ? (JSON.parse(j.result) as { pass: boolean; results: unknown[]; why: string; words: string }) : null;
  const over = ['waiting', 'passed', 'failed', 'ended'].includes(j.state);
  const spec = JSON.parse(j.spec) as { title: string; task: string; model: string; hires: number };
  return {
    address: j.address, title: spec.title, task: spec.task, worker: j.ai ? { name: j.ai, title: e.lib.ai(j.ai)?.title ?? j.ai, version: j.version } : null, model: spec.model ? (modelById(spec.model)?.name ?? spec.model) : null, most: String(j.amount), paid: j.paid === null || !over ? null : String(j.paid), tx: j.tx === 'done' ? null : j.tx,
    /** Why the payment of finished work did not go through. */
    why: j.why, deadline: j.deadline,
    state: j.state, steps: JSON.parse(j.steps) as unknown, checks: e.desk.words(j), result: end && over ? { pass: end.pass, results: end.results, why: end.why, words: j.state === 'passed' ? end.words : '' } : null, files: j.state === 'passed' ? e.desk.files(address) : [], plan: j.plan, made: j.made, ended: j.ended,
  };
}

/** A recording, sent alone or as a form the way chat programs do it. */
export async function wavOf(c: Call): Promise<Uint8Array> {
  const type = String(c.q.headers['content-type'] ?? '');
  const raw = await c.raw(30_000_000);
  if (!type.startsWith('multipart/form-data')) return raw;
  const f = (await new Response(raw as BodyInit, { headers: { 'content-type': type } }).formData()).get('file');
  if (!f || typeof f === 'string') throw new Refused(400, 'request', 'There is no recording in this form.');
  return new Uint8Array(await f.arrayBuffer());
}
