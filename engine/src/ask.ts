/**
 * One question from start to end: price, a look at the wallet, a look at the question, tools, the answer in a stream with a look
 * at every part before it is shown, and a receipt. The price is a promise: all costs are held under a ceiling worked out before.
 */
import type { Till, UseRow } from './chain/till.ts';
import { sha } from './db.ts';
import type { Shelf } from './files/shelf.ts';
import { CHECKERS, DEFAULT_MODEL, modelById, SEARCHER, type Model } from './hosts/catalog.ts';
import { NoHost, Purse, type Answer, type Router } from './hosts/router.ts';
import type { Message, Part, ToolCall, ToolShape } from './hosts/types.ts';
import { mostTokensIn, offered, running, type Rates } from './pricing.ts';
import { byRule, check, checkBeside, CHECK_HEAD, CHECK_OUT, piecesOf, Stopped } from './safety.ts';
import { calculate } from './tools/calculator.ts';
import { inSandbox } from './tools/bench.ts';
import { reach } from './tools/reach.ts';
import { makersFor, type Ready } from './ais/library.ts';
import { fishing, forAi, forModel } from './ais/words.ts';

export interface Turn { role: 'user' | 'assistant'; text: string }
export interface Question {
  wallet: string;
  /** Either a finished AI or a plain model. */
  ai?: Ready;
  model?: string;
  turns: Turn[];
  /** Files the person added to this question. */
  files?: string[];
  search?: boolean;
  /** The person allowed that the maker's own service sees what the AI sends it. */
  allowService?: boolean;
  maxOut?: number;
  temperature?: number;
  /** Plain access for programs. Only companies that allow it. */
  resale?: boolean;
  /** Own system text, only for plain models through the API. */
  system?: string;
  kind?: string;
  token?: string | null;
  box?: string | null;
  /** First in line when hosts are busy. */
  first?: boolean;
}
export interface Source { n: number; title: string; url: string }
export type AskNews =
  | { type: 'price'; shown: string }
  | { type: 'step'; step: 'search' | 'files' | 'calculator' | 'code' | 'service' | 'thinking'; text: string }
  | { type: 'text'; text: string }
  | { type: 'again'; host: string }
  | { type: 'sources'; sources: Source[] }
  | { type: 'done'; receipt: UseRow; text: string; cut: boolean };

export interface Shop { router: Router; till: Till; shelf: Shelf; rates: () => Promise<Rates>; localServices: string[] }
export interface Offer { shown: bigint; most: bigint; makers: bigint; model: Model; messages: Message[]; tools: ToolShape[]; steps: number; maxOut: number; rates: Rates; checks: bigint }

export const OUT = { short: 700, normal: 1200, long: 4000 } as const;
const TOOL_BYTES = 4000;
const MOST_IN = 400_000;
const SEARCHES = 1;
export class BadQuestion extends Error { constructor(m: string) { super(m); this.name = 'BadQuestion'; } }

const cutBytes = (s: string, n: number): string => { const b = Buffer.from(s); return b.length <= n ? s : b.subarray(0, n).toString('utf8').replace(/\ufffd+$/, ''); };
const F = (name: string, description: string, properties: Record<string, unknown>, required: string[]): ToolShape => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } } });
const S = (description: string) => ({ type: 'string', description });

const oneCheck = (router: Router, size: number): bigint => router.ceiling(CHECKERS[0]!, BigInt(size + CHECK_HEAD), CHECK_OUT);
function questionCeiling(router: Router, question: number): bigint {
  let all = 0n;
  for (let left = question, i = 0; i < piecesOf(question); i++, left -= 24_000) all += oneCheck(router, Math.min(left, 24_200) + 200);
  return all;
}
/** Ceiling for looking at the question and at every part of the answer. */
function checksCeiling(router: Router, question: number, maxOut: number): bigint {
  let all = questionCeiling(router, question);
  let left = bytesFor(maxOut);
  for (let w = 0; left > 0; w++) { const n = windowSize(w); all += oneCheck(router, Math.min(n + 400, left + 400) + CONTEXT + 300); left -= n; }
  return all;
}
/** No answer gets longer than this many bytes. */
const bytesFor = (maxOut: number): number => maxOut * 6;
const windowSize = (n: number): number => (n === 0 ? 350 : n === 1 ? 1500 : 5000);
const CONTEXT = 600;
const bytes = (s: string): number => Buffer.byteLength(s);
/** What a step may write when it only calls a tool. */
const STEP_OUT = 400;

export function prepare(shop: Shop, q: Question, rates: Rates): Offer {
  const model = modelById(q.ai?.config.model ?? q.model ?? DEFAULT_MODEL);
  if (!model) throw new BadQuestion('This model is not offered.');
  const turns = q.turns.filter((t) => t.text.trim());
  const last = turns.at(-1);
  if (!last || last.role !== 'user') throw new BadQuestion('There is no question.');
  if (turns.length > 200) throw new BadQuestion('This talk is very long. Start a new one.');
  const maxOut = Math.min(Math.max(q.maxOut ?? OUT.normal, 50), OUT.long);

  // Files of the person: small ones whole, large ones by the pieces that fit the question.
  const mine = q.files?.length ? shop.shelf.mine(q.wallet, q.files.slice(0, 10)) : [];
  const pictures = mine.filter((f) => f.kind === 'picture');
  if (pictures.length && !model.sees) throw new BadQuestion(`${model.name} cannot look at pictures. Pick a model that can.`);
  if (pictures.length > 4) throw new BadQuestion('Four pictures at once is the most.');
  const texts = mine.filter((f) => f.kind === 'text');
  const whole = texts.reduce((s, f) => s + f.letters, 0) <= 40_000;
  const attached = whole ? texts.map((f) => `--- ${f.name} ---\n${shop.shelf.text(f.id)}`).join('\n\n') : shop.shelf.find(texts.map((f) => f.id), last.text, 10).map((p) => `--- ${p.name}, part ${p.place + 1} ---\n${p.text}`).join('\n\n');
  const knowledge = q.ai ? shop.shelf.find(q.ai.files, last.text, 4).map((p) => `--- ${p.name} ---\n${p.text}`).join('\n\n') : '';
  const search = q.search === true || (q.ai?.tools.includes('search') ?? false);
  const tools: ToolShape[] = [];
  if (search) tools.push(F('web_search', 'Looks something up on the web. Use it for anything recent or that you are not sure about.', { query: S('What to look for, a few words') }, ['query']));
  if ((q.ai?.files.length ?? 0) > 0 || (texts.length && !whole)) tools.push(F('search_files', 'Finds the parts of the files that fit some words.', { query: S('Words to look for') }, ['query']));
  if (q.ai?.tools.includes('calculator')) tools.push(F('calculator', 'Works out a sum exactly.', { sum: S('For example (1200 * 1.19) / 12') }, ['sum']));
  if (q.ai?.tools.includes('code')) tools.push(F('run_code', 'Runs JavaScript in a closed box and gives back the last value and what was printed. No network, no files.', { code: S('The program') }, ['code']));
  // The maker's service only hears something when the person said yes, and never while there are files in the question.
  if (q.ai?.services.length && q.allowService && !mine.length) tools.push(F('own_service', q.ai.services.map((s, i) => `Service ${i + 1}: ${s.says}`).join(' '), { question: S('What to ask the service. Only what it needs.'), ...(q.ai.services.length > 1 ? { service: { type: 'integer', minimum: 1, maximum: q.ai.services.length } } : {}) }, ['question']));

  const content = `${attached ? `[Files]\n${attached}\n[End of files]\n\n` : ''}${last.text}`;
  const system = q.ai ? forAi(q.ai, knowledge) : q.system !== undefined ? `${forModel(model)}${q.system.trim() ? `\n\n${q.system.trim()}` : ''}` : forModel(model);
  const parts: Part[] = [{ type: 'text', text: content }, ...pictures.map((p): Part => ({ type: 'image_url', image_url: { url: `data:${p.type};base64,${p.bytes!.toString('base64')}` } }))];
  const messages: Message[] = [{ role: 'system', content: system }, ...turns.slice(0, -1).map((t): Message => ({ role: t.role, content: t.text })), { role: 'user', content: pictures.length ? parts : content }];
  const size = mostTokensIn(messages, tools);
  if (size > BigInt(Math.min(MOST_IN, model.context))) throw new BadQuestion('This is too long for one question. Use fewer files or start a new talk.');

  const steps = tools.length ? 4 : 1;
  const checks = checksCeiling(shop.router, turns.reduce((s, t) => s + bytes(t.text) + 10, 0) + bytes(q.system ?? ''), maxOut);
  const call = (step: number, out: number) => shop.router.ceiling(model, size + BigInt(step * (TOOL_BYTES + STEP_OUT * 6)), out, q.resale);
  // One whole answer, and with tools: two steps that call one and a second whole answer that uses what came back.
  let most = checks + call(0, maxOut);
  if (steps > 1) most += call(1, STEP_OUT) + call(2, STEP_OUT) + call(3, maxOut);
  if (search) most += shop.router.flat(SEARCHER.homes, 1n) * BigInt(SEARCHES);
  if (most === 0n) throw new NoHost('none');
  const makers = q.ai ? makersFor(q.ai.line, q.wallet) : 0n;
  return { shown: offered(most, rates) + makers, most, makers, model, messages, tools, steps, maxOut, rates, checks };
}

/** Runs it. A person who stops in the middle pays for what they got to see, never for more. */
export async function* ask(shop: Shop, q: Question, agreed: bigint | null, signal?: AbortSignal): AsyncGenerator<AskNews, UseRow> {
  const rates = await shop.rates();
  const o = prepare(shop, q, rates);
  if (agreed !== null && o.shown > agreed) throw new PriceChanged(o.shown);
  const kind = q.kind ?? 'chat';
  // Nobody pays for being told no by a rule.
  const said = q.turns.filter((t) => t.role === 'user').map((t) => t.text);
  for (const t of [...said, q.system ?? '']) { const s = byRule(t); if (s) throw new Stopped(s); }
  const hold = await shop.till.hold(q.wallet, o.shown);
  const purse = new Purse(o.most);
  const start = Date.now();
  let shownText = '';
  let first = 0;
  let last: Answer | null = null;
  let host = '';
  const sources: Source[] = [];
  let beside: ReturnType<typeof checkBeside> | null = null;
  const pay = (host: string): UseRow =>
    shop.till.finish(hold, {
      wallet: q.wallet, kind, ai: q.ai?.name ?? null, version: q.ai?.version ?? null, model: o.model.name, host, shown: o.shown, running: running(purse.spent, rates), makers: o.makers, costPico: purse.spent,
      words: sha(`${q.turns.at(-1)!.text}\n\n${shownText}`), token: q.token ?? null, box: q.box ?? null, ms: Date.now() - start, first,
    });
  try {
    yield { type: 'price', shown: String(o.shown) };
    // The whole talk is looked at, because each part can be harmless alone. What was looked at before is in there again.
    const talk = [q.system ?? '', ...q.turns.map((t) => `${t.role === 'user' ? 'Person' : 'AI'}: ${t.text}`)].filter(Boolean).join('\n\n');
    beside = checkBeside(shop.router, purse, questionCeiling(shop.router, bytes(talk)), talk, signal);
    const { passed } = beside;
    signal = beside.signal;
    const messages = [...o.messages];
    let searches = 0;
    let cut = false;
    for (let step = 0; ; step++) {
      // A step with tools may only start when a whole answer still fits behind it.
      const size = mostTokensIn(messages, o.tools);
      const whole = shop.router.ceiling(o.model, size + BigInt(TOOL_BYTES + STEP_OUT * 6), o.maxOut, q.resale);
      const room = purse.left - shop.router.ceiling(CHECKERS[0]!, 6000n, CHECK_OUT);
      const full = room >= whole + shop.router.ceiling(o.model, size, o.maxOut, q.resale);
      const final = step >= o.steps - 1 || (!full && room < whole + shop.router.ceiling(o.model, size, STEP_OUT, q.resale));
      const tools = final ? [] : o.tools;
      const maxTokens = final || full ? o.maxOut : STEP_OUT;
      if (final && step > 0) messages.push({ role: 'user', content: 'Answer now with what you have. Do not use tools any more.' });
      const screen = new Screen(shop.router, purse, q.turns.at(-1)!.text, bytesFor(o.maxOut), signal);
      const g = shop.router.ask({ model: o.model, messages, tools, maxTokens, purse, temperature: q.temperature ?? 0.7, ...(q.resale ? { resale: true } : {}), ...(signal ? { signal } : {}) });
      let thinking = false;
      let r = await g.next();
      while (!r.done) {
        const e = r.value;
        if (e.kind === 'text') for await (const t of screen.add(e.text)) { await passed; first ||= Date.now() - start; shownText += t; yield { type: 'text', text: t }; }
        else if (e.kind === 'from') host = e.host;
        else if (e.kind === 'again') { screen.reset(); shownText = ''; yield { type: 'again', host: e.host }; }
        else if (!thinking) { thinking = true; yield { type: 'step', step: 'thinking', text: 'Thinking' }; }
        if (screen.full) { cut = true; await g.return(undefined as never); break; }
        r = await g.next();
      }
      await passed;
      for await (const t of screen.end()) { first ||= Date.now() - start; shownText += t; yield { type: 'text', text: t }; }
      if (r.done && r.value) last = r.value;
      if (cut || !last) break;
      cut = last.reason === 'length';
      if (!last.calls.length || final) break;
      messages.push({ role: 'assistant', content: last.text || null, tool_calls: last.calls });
      if (last.text) { shownText += '\n\n'; yield { type: 'text', text: '\n\n' }; }
      for (const c of last.calls.slice(0, 3)) {
        const step = STEP_OF[c.function.name];
        if (step) yield { type: 'step', ...step(c) };
        let out: unknown;
        try { out = await useTool(shop, q, o, purse, c, sources, () => searches++ < SEARCHES, signal); } catch (e) { if ((e as Error).name === 'AbortError') throw e; out = { problem: e instanceof Error ? e.message : 'It did not work.' }; }
        messages.push({ role: 'tool', tool_call_id: c.id, content: cutBytes(JSON.stringify(out), TOOL_BYTES) });
      }
      for (const c of last.calls.slice(3)) messages.push({ role: 'tool', tool_call_id: c.id, content: '{"problem":"Three tools at a time is the most."}' });
      if (sources.length) yield { type: 'sources', sources: [...sources] };
    }
    if (!shownText.trim() || !host) throw new NoHost('broken');
    const receipt = pay(host);
    yield { type: 'done', receipt, text: shownText, cut };
    return receipt;
  } catch (x) {
    // A question that was stopped ends the writing, and then the reason is the question and not the end.
    const e = beside?.why() ?? x;
    if ((e as Error).name === 'AbortError' && shownText.trim().length > 40 && host) return pay(host);
    shop.till.release(hold);
    shop.till.unpaid(q.wallet, kind, e instanceof Stopped ? e.stop : (e as Error).name, purse.spent);
    throw e;
  } finally {
    // Also when the person closes the page and nobody reads on.
    shop.till.release(hold);
  }
}
export class PriceChanged extends Error {
  readonly shown: bigint;
  constructor(shown: bigint) { super('The price has changed.'); this.name = 'PriceChanged'; this.shown = shown; }
}

type Step = Extract<AskNews, { type: 'step' }>;
const arg = (c: ToolCall, k: string): string => { try { const v = (JSON.parse(c.function.arguments) as Record<string, unknown>)[k]; return typeof v === 'string' ? v : v === undefined ? '' : String(v); } catch { return ''; } };
const STEP_OF: Record<string, (c: ToolCall) => Omit<Step, 'type'>> = {
  web_search: (c) => ({ step: 'search', text: `Searching the web for "${arg(c, 'query').slice(0, 80)}"` }),
  search_files: (c) => ({ step: 'files', text: `Looking in the files for "${arg(c, 'query').slice(0, 80)}"` }),
  calculator: (c) => ({ step: 'calculator', text: `Working out ${arg(c, 'sum').slice(0, 80)}` }),
  run_code: () => ({ step: 'code', text: 'Running a small program' }),
  own_service: () => ({ step: 'service', text: "Asking the maker's service" }),
};

async function useTool(shop: Shop, q: Question, o: Offer, purse: Purse, c: ToolCall, sources: Source[], maySearch: () => boolean, signal?: AbortSignal): Promise<unknown> {
  const name = c.function.name;
  // A model may only use what the page lists, whatever it was talked into.
  if (!o.tools.some((t) => t.function.name === name)) return { problem: 'There is no such tool.' };
  if (name === 'calculator') return { result: calculate(arg(c, 'sum')) };
  if (name === 'run_code') return inSandbox(arg(c, 'code'));
  if (name === 'search_files') {
    const ids = [...(q.ai?.files ?? []), ...(q.files ?? [])];
    return { found: shop.shelf.find(ids, arg(c, 'query'), 5).map((p) => ({ file: p.name, part: p.place + 1, text: p.text })) };
  }
  if (name === 'web_search') {
    const query = arg(c, 'query').slice(0, 300);
    if (!query) return { problem: 'Nothing to look for.' };
    if (!maySearch()) return { problem: 'One search for one question is the most.' };
    if (!purse.can(shop.router.flat(SEARCHER.homes, 1n))) return { problem: 'There is no room left for another search.' };
    if (byRule(query)) return { problem: 'This is not looked up.' };
    const r = await shop.router.one(SEARCHER.homes, 1n, purse, (h) => h.search?.({ query, count: 5, ...(signal ? { signal } : {}) }));
    return { results: r.value.map((x) => { const old = sources.find((s) => s.url === x.url); const n = old?.n ?? sources.length + 1; if (!old) sources.push({ n, title: x.title, url: x.url }); return { n, title: x.title, url: x.url, text: x.text, ...(x.date ? { date: x.date } : {}) }; }), note: 'Name the sources you use like [1].' };
  }
  if (name === 'own_service') {
    const s = q.ai!.services[Math.max(0, Number(arg(c, 'service') || '1') - 1)] ?? q.ai!.services[0]!;
    // Never more than the words the AI chose: no wallet, no talk, no files.
    const r = await reach(s.url, { body: JSON.stringify({ question: arg(c, 'question').replace(q.wallet, '').slice(0, 2000) }), local: shop.localServices });
    if (r.status >= 400) return { problem: `The service answered ${r.status}.` };
    return { answer: cutBytes(r.body, 5000), from: new URL(s.url).host };
  }
  return { problem: 'There is no such tool.' };
}

/** Holds text back until somebody has looked at it, then lets it go. */
export class Screen {
  #waiting = '';
  #passed = '';
  #n = 0;
  #size = 0;
  readonly #router: Router; readonly #purse: Purse; readonly #asked: string; readonly #most: number; readonly #signal: AbortSignal | undefined;
  full = false;
  constructor(router: Router, purse: Purse, asked: string, most: number, signal?: AbortSignal) { this.#router = router; this.#purse = purse; this.#asked = asked; this.#most = most; this.#signal = signal; }
  reset(): void { this.#waiting = ''; this.#passed = ''; this.#size = 0; this.full = false; }
  async *add(t: string): AsyncGenerator<string> {
    if (this.full) return;
    if (this.#size + bytes(t) > this.#most) { t = cutBytes(t, Math.max(0, this.#most - this.#size)); this.full = true; }
    this.#size += bytes(t);
    this.#waiting += t;
    if (bytes(this.#waiting) >= windowSize(this.#n)) yield* this.#look();
  }
  async *end(): AsyncGenerator<string> { if (this.#waiting) yield* this.#look(); }
  async *#look(): AsyncGenerator<string> {
    const t = this.#waiting;
    this.#waiting = '';
    this.#n++;
    const seen = cutBytes(this.#passed.slice(-300), 400) + t;
    if (fishing(seen)) throw new Fishing();
    await check(this.#router, this.#purse, seen, 'answer', cutBytes(this.#asked, CONTEXT), this.#signal);
    this.#passed = seen;
    yield t;
  }
}
export class Fishing extends Error { constructor() { super('This answer asked for the secret words of a wallet. It was stopped. Never give these to anybody.'); this.name = 'Fishing'; } }

