/** Chat completions as most hosts speak them. What differs per company is in its own file. */
import { dollarsToPico } from '../money.ts';
import { HostError, type ChatEvent, type ChatRequest, type Host, type HostId, type ToolCall, type TokenPrice } from './types.ts';
import { asJson, CHAT_TIMES, events, failed, limit, send, wrap, type Times } from './wire.ts';

export interface HostSetup { url: string; token: string; times?: Partial<Times> }

/** Some models let a mark of their own slip into the answer: <ds_safety>[1, 1, 1]</ds_safety>. It is taken out, also when it comes in pieces. */
export class Clean {
  static readonly #open = '<ds_safety>';
  static readonly #close = '</ds_safety>';
  #held = '';
  #last = '';
  #after = false;
  #give(s: string): string { if (s) this.#last = s.at(-1)!; return s; }
  take(piece: string): string {
    this.#held += piece;
    let out = '';
    for (;;) {
      if (this.#after) {
        // The mark brings a line break of its own. One space is left where words would stick together.
        const rest = this.#held.trimStart();
        if (!rest) return out;
        const gap = rest.length < this.#held.length && this.#last && !/\s/.test(this.#last) ? ' ' : '';
        this.#held = rest;
        this.#after = false;
        out += this.#give(gap);
      }
      const at = this.#held.indexOf('<');
      if (at < 0) { out += this.#give(this.#held); this.#held = ''; return out; }
      out += this.#give(this.#held.slice(0, at));
      this.#held = this.#held.slice(at);
      if (this.#held.startsWith(Clean.#open)) {
        const end = this.#held.indexOf(Clean.#close);
        if (end >= 0) { this.#held = this.#held.slice(end + Clean.#close.length); this.#after = true; continue; }
        if (this.#held.length < 300) return out;
      } else if (Clean.#open.startsWith(this.#held)) return out;
      // Only a "<" that belongs to the answer.
      out += this.#give('<');
      this.#held = this.#held.slice(1);
    }
  }
  end(): string { const s = this.#after || this.#held.startsWith(Clean.#open) ? '' : this.#held; this.#held = ''; return s; }
}

export abstract class CommonHost implements Host {
  abstract readonly id: HostId;
  abstract readonly name: string;
  abstract readonly resale: boolean;
  readonly url: string;
  readonly times: Times;
  readonly #token: string;
  constructor(s: HostSetup) {
    this.url = s.url.replace(/\/+$/, '');
    this.#token = s.token;
    this.times = { ...CHAT_TIMES, ...s.times };
  }
  protected headers(json = true): Record<string, string> {
    return { authorization: `Bearer ${this.#token}`, ...(json ? { 'content-type': 'application/json' } : {}) };
  }
  protected post = (path: string, body: unknown, ms: number, signal?: AbortSignal) =>
    send(this.id, this.url + path, { method: 'POST', headers: this.headers(), body: JSON.stringify(body) }, ms, signal);

  /** Company specific fields of a chat request. */
  protected extra(_r: ChatRequest): Record<string, unknown> { return {}; }
  /** Price of one token out of an entry of the model list. */
  protected abstract priceOf(entry: any): TokenPrice | null;

  async *chat(r: ChatRequest): AsyncGenerator<ChatEvent> {
    const l = limit(this.times.first, r.signal);
    const whole = Date.now() + this.times.whole;
    let made = '';
    try {
      const res = await fetch(`${this.url}/chat/completions`, {
        method: 'POST', headers: this.headers(), signal: l.signal, redirect: 'error',
        body: JSON.stringify({
          model: r.model, messages: r.messages, max_tokens: r.maxTokens, stream: true, stream_options: { include_usage: true },
          ...(r.temperature === undefined ? {} : { temperature: r.temperature }),
          ...(r.tools?.length ? { tools: r.tools, tool_choice: 'auto' } : {}),
          ...(r.json ? { response_format: { type: 'json_object' } } : {}),
          ...(r.effort ? { reasoning_effort: r.effort } : {}),
          ...this.extra(r),
        }),
      });
      if (!res.ok) throw await failed(this.id, res);
      if (!/event-stream/.test(res.headers.get('content-type') ?? '')) throw new HostError(this.id, 'broken', 'No stream came back.');
      const calls: ToolCall[] = [];
      let reason: string | null = null;
      let model: string | null = null;
      let tokensIn: number | null = null;
      let tokensOut: number | null = null;
      const s = events(this.id, res.body as unknown as AsyncIterable<Uint8Array>, () => l.again(Math.max(1, Math.min(this.times.gap, whole - Date.now()))));
      const clean = new Clean();
      let finished = false;
      for (;;) {
        const n = await s.next();
        if (n.done) { finished = n.value; break; }
        const c = n.value;
        if (c.error) throw new HostError(this.id, made ? 'broken' : 'down', String(c.error.message ?? c.error).slice(0, 200));
        if (typeof c.model === 'string') model = c.model;
        if (c.usage) { tokensIn = count(c.usage.prompt_tokens); tokensOut = count(c.usage.completion_tokens); }
        const ch = c.choices?.[0];
        if (!ch) continue;
        const d = ch.delta ?? {};
        const think = d.reasoning_content ?? d.reasoning;
        if (typeof think === 'string' && think) { made += think; yield { kind: 'thinking', text: think }; }
        if (typeof d.content === 'string' && d.content) { made += d.content; const text = clean.take(d.content); if (text) yield { kind: 'text', text }; }
        for (const t of Array.isArray(d.tool_calls) ? d.tool_calls : []) {
          const i = Number.isInteger(t.index) && t.index >= 0 && t.index < 16 ? t.index : calls.length;
          const at = (calls[i] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
          if (t.id) at.id = String(t.id);
          if (t.function?.name) at.function.name += t.function.name;
          if (t.function?.arguments) { at.function.arguments += t.function.arguments; made += t.function.arguments; }
        }
        if (ch.finish_reason) reason = ch.finish_reason;
      }
      // Some hosts close the line after the finish reason without [DONE]. Without a finish reason the answer is not whole.
      if (!finished && !reason) throw new HostError(this.id, 'broken', 'The answer stopped half way.');
      const rest = clean.end();
      if (rest) yield { kind: 'text', text: rest };
      const real = calls.filter((c) => c?.function.name);
      real.forEach((c, i) => { c.id ||= `call_${i}`; });
      yield {
        kind: 'end',
        end: { reason: real.length ? 'tools' : reason === 'length' ? 'length' : reason === 'content_filter' ? 'filter' : 'stop', calls: real, model, tokensIn, tokensOut },
      };
    } catch (e) {
      const w = wrap(this.id, e, l.late(), r.signal);
      if (w instanceof HostError) {
        w.made = made;
        if (made && (w.trouble === 'down' || w.trouble === 'slow')) throw Object.assign(new HostError(this.id, 'broken', w.message, w.status), { made });
      }
      throw w;
    } finally {
      l.stop();
    }
  }

  protected listPath = '/models';
  async prices(): Promise<Map<string, TokenPrice>> {
    const { body } = await send(this.id, this.url + this.listPath, { headers: this.headers(false) }, 20_000);
    const out = new Map<string, TokenPrice>();
    const list = asJson(this.id, body)?.data;
    if (!Array.isArray(list)) throw new HostError(this.id, 'broken', 'The model list cannot be read.');
    for (const m of list) {
      try { const p = this.priceOf(m); if (p && typeof m.id === 'string') out.set(m.id, p); } catch { /* an entry without a price is not used */ }
    }
    return out;
  }
}

const count = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.floor(x) : null);
/** Dollars per million tokens to pico per token. */
export const perMillion = (a: string | number, b: string | number): TokenPrice => ({ in: up6(dollarsToPico(a)), out: up6(dollarsToPico(b)) });
export const perToken = (a: string | number, b: string | number): TokenPrice => ({ in: dollarsToPico(a), out: dollarsToPico(b) });
const up6 = (x: bigint) => (x + 999_999n) / 1_000_000n;
export const pictureType = (b: Uint8Array): string | null =>
  b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x52 && b[8] === 0x57 ? 'image/webp' : null;
