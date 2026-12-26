/** Plain models for programs that bring their own tools. The same look at every text, the same promise about the price. */
import type { AskNews, Shop } from './ask.ts';
import { BadQuestion, PriceChanged, Screen } from './ask.ts';
import type { UseRow } from './chain/till.ts';
import { sha } from './db.ts';
import { modelById } from './hosts/catalog.ts';
import { NoHost, Purse, type Answer } from './hosts/router.ts';
import type { Message, ToolCall, ToolShape } from './hosts/types.ts';
import { checkCeiling } from './paid.ts';
import { mostTokensIn, offered, running, type Rates } from './pricing.ts';
import { byRule, check, checkBeside, Stopped } from './safety.ts';

export interface Relay { wallet: string; model: string; messages: Message[]; tools: ToolShape[]; maxOut: number; temperature?: number; token?: string | null }
export type RelayNews = Extract<AskNews, { type: 'text' }> | { type: 'price'; shown: string } | { type: 'again' } | { type: 'calls'; calls: ToolCall[] };

const plain = (m: Message): string => `${m.role}: ${typeof m.content === 'string' ? m.content : (m.content ?? []).map((p) => (p.type === 'text' ? p.text : '')).join('\n')}${m.tool_calls ? `\n${JSON.stringify(m.tool_calls.map((c) => c.function))}` : ''}`;
export function relayPrice(shop: Shop, q: Relay, rates: Rates): { shown: bigint; most: bigint; text: string } {
  const model = modelById(q.model);
  if (!model) throw new BadQuestion('This model is not offered.');
  if (!q.messages.length) throw new BadQuestion('There is no question.');
  if (q.messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type !== 'text'))) throw new BadQuestion('Pictures cannot be sent together with your own tools.');
  const size = mostTokensIn(q.messages, q.tools);
  if (size > BigInt(Math.min(400_000, model.context))) throw new BadQuestion('This is too long for one question.');
  const text = [...q.messages.map(plain), q.tools.length ? JSON.stringify(q.tools) : ''].join('\n\n');
  const call = shop.router.ceiling(model, size, q.maxOut, true);
  if (!call) throw new NoHost('none');
  const most = checkCeiling(shop, Buffer.byteLength(text)) + call + checkCeiling(shop, q.maxOut * 6) * 4n;
  return { shown: offered(most, rates), most, text };
}
export async function* relay(shop: Shop, q: Relay, agreed: bigint | null, signal?: AbortSignal): AsyncGenerator<RelayNews, { receipt: UseRow; text: string; calls: ToolCall[]; reason: Answer['reason']; tokensIn: number | null; tokensOut: number | null }> {
  const rates = await shop.rates();
  const p = relayPrice(shop, q, rates);
  if (agreed !== null && p.shown > agreed) throw new PriceChanged(p.shown);
  const s = byRule(p.text);
  if (s) throw new Stopped(s);
  const hold = await shop.till.hold(q.wallet, p.shown);
  const purse = new Purse(p.most);
  const start = Date.now();
  let text = '', first = 0, host = '';
  const model = modelById(q.model)!;
  let beside: ReturnType<typeof checkBeside> | null = null;
  const pay = (): UseRow => shop.till.finish(hold, { wallet: q.wallet, kind: 'chat', ai: null, version: null, model: model.name, host, shown: p.shown, running: running(purse.spent, rates), makers: 0n, costPico: purse.spent, words: sha(`${p.text}\n\n${text}`), token: q.token ?? null, ms: Date.now() - start, first });
  try {
    yield { type: 'price', shown: String(p.shown) };
    beside = checkBeside(shop.router, purse, checkCeiling(shop, Buffer.byteLength(p.text)), p.text, signal);
    const { passed } = beside;
    signal = beside.signal;
    const last = plain(q.messages.at(-1)!);
    const screen = new Screen(shop.router, purse, last, q.maxOut * 6, signal);
    const g = shop.router.ask({ model, messages: q.messages, tools: q.tools, maxTokens: q.maxOut, purse, resale: true, ...(q.temperature === undefined ? {} : { temperature: q.temperature }), ...(signal ? { signal } : {}) });
    let r = await g.next();
    while (!r.done) {
      const e = r.value;
      if (e.kind === 'text') for await (const t of screen.add(e.text)) { await passed; first ||= Date.now() - start; text += t; yield { type: 'text', text: t }; }
      else if (e.kind === 'from') host = e.host;
      else if (e.kind === 'again') { screen.reset(); text = ''; yield { type: 'again' }; }
      r = await g.next();
    }
    await passed;
    for await (const t of screen.end()) { first ||= Date.now() - start; text += t; yield { type: 'text', text: t }; }
    const a = r.value;
    if (a.calls.length) { await check(shop.router, purse, JSON.stringify(a.calls.map((c) => c.function)).slice(0, 24_000), 'answer', last, signal); yield { type: 'calls', calls: a.calls }; }
    return { receipt: pay(), text, calls: a.calls, reason: a.reason, tokensIn: a.tokensIn, tokensOut: a.tokensOut };
  } catch (x) {
    const e = beside?.why() ?? x;
    if ((e as Error).name === 'AbortError' && text.trim().length > 40 && host) return { receipt: pay(), text, calls: [], reason: 'stop', tokensIn: null, tokensOut: null };
    shop.till.unpaid(q.wallet, 'chat', e instanceof Stopped ? e.stop : (e as Error).name, purse.spent);
    throw e;
  } finally { shop.till.release(hold); }
}
