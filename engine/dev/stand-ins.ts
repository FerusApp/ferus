/**
 * Four small servers that behave like the companies Ferus talks to: same addresses, same shapes, same kinds of trouble.
 * Built from their public documentation. They need no account and cost nothing.
 *
 * Trouble is switched on per host:  POST /__trouble {"kind":"half","times":2,"model":"..."}   ({"kind":"none"} ends it)
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { deflateSync } from 'node:zlib';
import type { HostId, Message } from '../src/hosts/types.ts';
import { CHECKERS, LOOKERS, MODELS } from '../src/hosts/catalog.ts';
import { think } from './brain.ts';

export type Kind = 'none' | 'down' | 'slow' | 'half' | 'busy' | 'empty' | 'lies' | 'other-model' | 'account' | 'refuse' | 'no-usage' | 'stall' | 'garbage' | 'gone';
interface Trouble { kind: Kind; times: number; model?: string }
export const PORTS: Record<HostId, number> = { venice: 8911, nanogpt: 8912, redpill: 8913, chutes: 8914 };

export class StandIn {
  readonly id: HostId;
  trouble: Trouble = { kind: 'none', times: 0 };
  calls: { path: string; body: any }[] = [];
  /** Milliseconds between two pieces of a stream. */
  pace: number;
  priceTimes = 1;
  readonly #server: Server;
  constructor(id: HostId, pace = 0) {
    this.id = id;
    this.pace = pace;
    this.#server = createServer((q, s) => void this.#answer(q, s).catch(() => s.destroy()));
  }
  listen = (port: number): Promise<number> => new Promise((ok) => this.#server.listen(port, '127.0.0.1', () => ok((this.#server.address() as { port: number }).port)));
  close = (): Promise<void> => new Promise((ok) => { this.#server.closeAllConnections(); this.#server.close(() => ok()); });

  #error(s: ServerResponse, status: number, message: string, type = 'invalid_request_error', headers: Record<string, string> = {}): void {
    const body = this.id === 'venice' ? { error: message, venice_request_id: 'req_stand_in' } : { error: { message, type, code: type } };
    s.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
  }
  #take(model: string): Kind {
    const t = this.trouble;
    if (t.kind === 'none' || (t.model && t.model !== model) || t.times <= 0) return 'none';
    t.times--;
    return t.kind;
  }

  async #answer(q: IncomingMessage, s: ServerResponse): Promise<void> {
    const path = (q.url ?? '/').split('?')[0]!;
    const parts: Buffer[] = [];
    for await (const c of q) parts.push(c as Buffer);
    const raw = Buffer.concat(parts);
    if (path === '/__trouble') {
      const b = JSON.parse(raw.toString() || '{}');
      this.trouble = { kind: b.kind ?? 'none', times: b.times ?? 1e9, ...(b.model ? { model: b.model } : {}) };
      s.end('ok');
      return;
    }
    const body = /json/.test(q.headers['content-type'] ?? '') && raw.length ? JSON.parse(raw.toString()) : null;
    if (path.endsWith('/models')) return this.#models(s);
    if (!/^Bearer stand-in/.test(q.headers.authorization ?? '')) return this.#error(s, this.id === 'venice' ? 402 : 401, 'No credentials.', 'authentication_error');
    this.calls.push({ path, body });
    if (this.calls.length > 5000) this.calls.splice(0, 2500);
    if (path.endsWith('/chat/completions')) return this.#chat(body, s);
    const kind = this.#take(body?.model ?? '');
    if (kind === 'down') return this.#error(s, 503, 'Service unavailable.', 'service_unavailable');
    if (kind === 'busy') return this.#error(s, 429, 'Too many requests.', 'rate_limit_exceeded', { 'retry-after': '2' });
    if (kind === 'slow' || kind === 'stall') { await wait(60_000, s); return; }
    const picture = () => png(/wide/.test(String(body.size)) || body.width > body.height ? 96 : 64, 64, body.prompt);
    if (path.endsWith('/image/generate') && this.id === 'venice') {
      if (kind === 'refuse') return void s.writeHead(200, { 'content-type': 'application/json', 'x-venice-is-content-violation': 'true' }).end(JSON.stringify({ images: [picture().toString('base64')] }));
      await wait(this.pace * 20, s);
      return json(s, { id: 'img', images: [picture().toString('base64')], timing: { total: 900 } });
    }
    if (path.endsWith('/images/generations') && this.id === 'nanogpt') { await wait(this.pace * 20, s); return json(s, { created: 1, data: [{ b64_json: picture().toString('base64') }], cost: 0.0119 }); }
    if (path.endsWith('/audio/speech')) return void s.writeHead(200, { 'content-type': 'audio/mpeg' }).end(tone(String(body.input).length));
    if (path.endsWith('/audio/transcriptions')) return json(s, { text: 'What is the weakest part of my plan?', language: 'en', duration: 3.1 });
    if (path.endsWith('/augment/search') && this.id === 'venice') return json(s, { query: body.query, results: results(body.query).slice(0, body.limit ?? 10) });
    if (path.endsWith('/web') && this.id === 'nanogpt') return json(s, { data: results(body.query).map((r) => ({ type: 'text', title: r.title, url: r.url, content: r.content })), metadata: { query: body.query, provider: body.provider, cost: 0.006 } });
    this.#error(s, 404, 'Not found.');
  }

  #models(s: ServerResponse): void {
    const gone = this.trouble.kind === 'gone' ? this.trouble.model : undefined;
    const mine = [...MODELS, ...CHECKERS, ...LOOKERS].flatMap((m) => m.homes.filter((h) => h.host === this.id && h.model !== gone).map((h) => ({ m, h })));
    const d = (pico: bigint) => (Number(pico) * this.priceTimes) / 1e6;
    json(s, {
      object: 'list',
      data: mine.map(({ m, h }) => {
        const a = d(h.price.in), b = d(h.price.out);
        if (this.id === 'venice') return { id: h.model, type: 'text', model_spec: { name: m.name, offline: false, availableContextTokens: m.context, pricing: { input: { usd: a, diem: a }, output: { usd: b, diem: b } } } };
        if (this.id === 'nanogpt') return { id: h.model, name: m.name, context_length: m.context, pricing: { prompt: a, completion: b, currency: 'USD', unit: 'per_million_tokens' } };
        if (this.id === 'redpill') return { id: h.model, name: m.name, context_length: m.context, pricing: { prompt: (a / 1e6).toFixed(12), completion: (b / 1e6).toFixed(12) } };
        return { id: h.model, max_model_len: m.context, confidential_compute: true, pricing: { prompt: a, completion: b } };
      }),
    });
  }

  async #chat(body: any, s: ServerResponse): Promise<void> {
    const model = String(body.model);
    const known = [...MODELS, ...CHECKERS, ...LOOKERS].some((m) => m.homes.some((h) => h.host === this.id && h.model === model));
    if (!known) return this.#error(s, 404, `Model ${model} not found`, 'model_not_found');
    if (!Array.isArray(body.messages) || !body.messages.length) return this.#error(s, 400, 'messages is required');
    const kind = this.#take(model);
    if (kind === 'down') return this.#error(s, this.id === 'redpill' ? 502 : 503, 'Upstream error.', 'upstream_error');
    if (kind === 'busy') return this.#error(s, 429, 'Too many requests.', 'rate_limit_exceeded', { 'retry-after': '2' });
    if (kind === 'account') return this.#error(s, 402, 'Insufficient balance.', 'insufficient_quota');
    if (kind === 'refuse') return this.#error(s, 422, 'This content is not allowed.', 'content_policy_violation');
    if (kind === 'slow') return wait(60_000, s);
    const t = think(body.messages as Message[], body.tools ?? [], model);
    const text = kind === 'empty' ? '' : t.text;
    s.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const id = `chatcmpl-${Math.random().toString(36).slice(2)}`;
    const said = kind === 'other-model' ? 'something/else-7b' : model;
    const chunk = (choices: unknown[], more: object = {}) => s.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created: 1, model: said, choices, ...more })}\n\n`);
    chunk([{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }]);
    if (t.thinking && body.reasoning_effort !== 'none') { chunk([{ index: 0, delta: { [this.id === 'nanogpt' ? 'reasoning' : 'reasoning_content']: t.thinking }, finish_reason: null }]); await wait(this.pace * 3, s); }
    let budget = Number(body.max_tokens ?? 4096);
    const pieces = text.match(/\s*\S+/g) ?? [];
    let out = 0;
    for (const [i, w] of pieces.entries()) {
      if (s.destroyed) return;
      if (kind === 'half' && i >= Math.max(3, pieces.length / 2)) { await wait(25, s); return void s.destroy(); }
      if (kind === 'stall' && i >= 3) return wait(60_000, s);
      if (kind === 'garbage' && i === 3) { s.write('data: {"choices":[{"delta":{"content"\n\n'); return void s.end(); }
      const cost = Math.max(1, Math.ceil(w.length / 4));
      if (out + cost > budget) { budget = -1; break; }
      out += cost;
      chunk([{ index: 0, delta: { content: w }, finish_reason: null }]);
      if (this.pace) await wait(this.pace, s);
    }
    if (kind === 'half' && pieces.length === 0) return void s.destroy();
    if (kind !== 'empty') t.calls.forEach((c, index) => {
      chunk([{ index: 0, delta: { tool_calls: [{ index, id: c.id, type: 'function', function: { name: c.function.name, arguments: '' } }] }, finish_reason: null }]);
      for (const p of c.function.arguments.match(/[\s\S]{1,24}/g) ?? []) chunk([{ index: 0, delta: { tool_calls: [{ index, function: { arguments: p } }] }, finish_reason: null }]);
    });
    chunk([{ index: 0, delta: {}, finish_reason: t.calls.length && kind !== 'empty' ? 'tool_calls' : budget === -1 ? 'length' : 'stop' }]);
    const tokensIn = Math.ceil(JSON.stringify(body.messages).replace(/data:image[^"]+/g, '').length / 4) + 12;
    const usage = kind === 'lies' ? { prompt_tokens: 9_000_000, completion_tokens: 5_000_000 } : { prompt_tokens: tokensIn, completion_tokens: out + Math.ceil(t.thinking.length / 4) };
    if (body.stream_options?.include_usage && kind !== 'no-usage') chunk([], { usage: { ...usage, total_tokens: usage.prompt_tokens + usage.completion_tokens } });
    s.write('data: [DONE]\n\n');
    s.end();
  }
}

const json = (s: ServerResponse, b: unknown): void => void s.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(b));
const wait = (ms: number, s: ServerResponse): Promise<void> => new Promise((ok) => { if (ms <= 0) return ok(); const stop = () => { clearTimeout(t); ok(); }; const t = setTimeout(() => { s.off('close', stop); ok(); }, ms); s.once('close', stop); });

function results(query: string): { title: string; url: string; content: string; date: string }[] {
  const q = String(query).replace(/[?.!]+$/, '').slice(0, 70);
  return [
    { title: `${q}: the long read`, url: 'https://www.example.org/long-read', content: `A careful look at ${q}, with the numbers of the last three years side by side. The main change is slower than most headlines say.`, date: '2026-12-18' },
    { title: `What changed about ${q}`, url: 'https://www.example.com/what-changed', content: 'Three things are different from last year. Prices settled, two rules became simpler, and more people do it themselves.', date: '2026-12-20' },
    { title: 'Questions and answers', url: 'https://www.example.net/questions', content: `Readers asked about ${q}. The most common mistake is to start with the expensive part.`, date: '2026-11-30' },
    { title: 'A short history', url: 'https://www.example.org/history', content: 'It began smaller than people think, and it was nearly given up twice.', date: '2025-06-02' },
  ];
}

/** A small picture made from the words of the wish: soft bands of colour. */
export function png(w: number, h: number, seed = ''): Buffer {
  let n = 7;
  for (const c of seed) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  const a = [240 - (n % 60), 190 - (n % 80), 150 + (n % 50)], b = [70 + (n % 90), 60 + (n % 70), 80 + (n % 90)];
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = Math.min(1, Math.max(0, y / h + Math.sin(x / 9 + n) * 0.06));
    for (let c = 0; c < 3; c++) raw[y * (w * 3 + 1) + 1 + x * 3 + c] = Math.round(a[c]! * (1 - t) + b[c]! * t);
  }
  const crcTable = Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (d: Buffer) => { let c = 0xffffffff; for (const x of d) c = crcTable[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const part = (type: string, d: Buffer) => { const x = Buffer.concat([Buffer.from(type), d]); const o = Buffer.alloc(x.length + 8); o.writeUInt32BE(d.length, 0); x.copy(o, 4); o.writeUInt32BE(crc(x), x.length + 4); return o; };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(raw)), part('IEND', Buffer.alloc(0))]);
}
/** A quiet tone as WAV. Players look at the bytes, not at the name. */
export function tone(length: number): Buffer {
  const rate = 8000, n = Math.min(rate * 4, Math.max(rate / 2, length * 200));
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * (180 + 40 * Math.sin(i / 1600))) * 3000 * Math.sin((Math.PI * i) / n)), 44 + i * 2);
  return b;
}

if (import.meta.main) {
  for (const [id, port] of Object.entries(PORTS) as [HostId, number][]) await new StandIn(id, Number(process.env.PACE ?? 14)).listen(port);
  console.log('Stand-in hosts are ready on 8911 to 8914.');
}
