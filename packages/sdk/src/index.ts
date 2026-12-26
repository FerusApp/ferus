/**
 * Ask any AI on Ferus from your own code.
 *
 *   const ferus = new Ferus({ token: process.env.FERUS_TOKEN });
 *   const { text, paid } = await ferus.ask('straight-talk', 'What is wrong with my plan?');
 */
import { checkReceipt, exactly, FerusProgram, fromBase64, fromHex, isAddress, onlyOurs, readRoot, Rpc, signTransaction, SYSTEM, type ProofStep, type Receipt, type Signer } from './chain/index.ts';

export type { Receipt, Signer } from './chain/index.ts';
export { signerFromSecret } from './chain/index.ts';

export interface Message { role: 'system' | 'user' | 'assistant'; content: string }
export interface AskOptions {
  /** The most this may cost, in USDC, as text. Above it nothing is asked and nothing is paid. */
  maxPrice?: string;
  search?: boolean;
  /** Lets the AI ask the service of its maker. Without it that never happens. */
  allowService?: boolean;
  maxTokens?: number;
  signal?: AbortSignal;
}
export interface Answer { text: string; paid: string; receipt: string; model: string; host: string }
export interface AiCard { name: string; title: string; about: string; category: string; model: string; tools: string[]; price: string; answers: number; straight: number; page: string }
export interface ModelCard { id: string; name: string; description: string; price: string; owned_by: string }
/** What the wallet approved. The USDC itself is in the wallet all the time. */
export interface Limit { wallet: string; usdc_in_wallet: string; limit: string; used: string; until: number | null; can_use: string; unpaid: string | null; token_limit: string | null; token_used: string }
export type Check =
  | { kind: 'file'; file: string } | { kind: 'count'; what: 'rows' | 'words' | 'lines'; least: number; most: number; file: string } | { kind: 'columns'; names: string[]; file: string }
  | { kind: 'filled' | 'unique'; column: string; file: string } | { kind: 'value'; column: string; row: number; gives: string; file: string } | { kind: 'contains' | 'without'; words: string[]; file: string }
  | { kind: 'code'; calls: { call: string; gives: string }[]; file: string } | { kind: 'plain'; say: string };
export interface Job { title: string; task: string; checks: Check[]; worker?: { ai: string; version: number }; model?: string; search?: boolean; hires?: number }
/** `waiting` passed its test and could not be paid yet. The files come with the payment. */
export interface JobState { address: string; title: string; state: 'open' | 'working' | 'waiting' | 'passed' | 'failed' | 'ended'; most: string; paid: string | null; tx: string | null; deadline: number; checks: string[]; steps: { at: number; text: string }[]; result: { pass: boolean; results: { say: string; pass: boolean; why: string }[]; why: string } | null; files: { name: string; type: string; size: number }[] }

export class FerusError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(message: string, code: string, status: number) { super(message); this.name = 'FerusError'; this.code = code; this.status = status; }
}

export class Ferus {
  readonly url: string;
  readonly #token: string | undefined;
  readonly #fetch: typeof fetch;
  constructor(o: { token?: string; url?: string; fetch?: typeof fetch } = {}) {
    this.url = (o.url ?? 'https://ferus.app').replace(/\/+$/, '');
    this.#token = o.token;
    const f = o.fetch ?? fetch;
    this.#fetch = (...a) => f(...a);
  }
  async #call(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    const r = await this.#fetch(this.url + path, { method, headers: { ...(this.#token ? { authorization: `Bearer ${this.#token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), ...(signal ? { signal } : {}) });
    if (r.ok) return r;
    const e = ((await r.json().catch(() => null)) as { error?: { message?: string; code?: string } } | null)?.error;
    throw new FerusError(e?.message ?? `Ferus answered ${r.status}.`, e?.code ?? 'unknown', r.status);
  }
  #json = async <T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> => (await this.#call(method, path, body, signal)).json() as Promise<T>;
  #body = (ai: string, q: string | Message[], o: AskOptions) => ({ model: ai, messages: typeof q === 'string' ? [{ role: 'user', content: q }] : q, ...(o.maxTokens ? { max_tokens: o.maxTokens } : {}), ferus: { ...(o.maxPrice ? { max_price: o.maxPrice } : {}), ...(o.search ? { search: true } : {}), ...(o.allowService ? { allow_service: true } : {}) } });

  // ---- Finding and asking
  models = async (): Promise<ModelCard[]> => (await this.#json<{ data: ModelCard[] }>('GET', '/v1/models')).data;
  ais = (find = ''): Promise<{ all: number; ais: AiCard[] }> => this.#json('GET', `/v1/ais?find=${encodeURIComponent(find)}`);
  ai = (name: string): Promise<AiCard & Record<string, unknown>> => this.#json('GET', `/v1/ais/${encodeURIComponent(name)}`);
  /** What a question costs at most, in USDC. Costs nothing to ask. */
  price = async (ai: string, question: string | Message[], o: AskOptions = {}): Promise<string> => (await this.#json<{ price: string }>('POST', '/v1/price', this.#body(ai, question, o))).price;
  async ask(ai: string, question: string | Message[], o: AskOptions = {}): Promise<Answer> {
    const r = await this.#json<{ choices: { message: { content: string } }[]; ferus: Omit<Answer, 'text'> }>('POST', '/v1/chat/completions', this.#body(ai, question, o), o.signal);
    return { text: r.choices[0]!.message.content, paid: r.ferus.paid, receipt: r.ferus.receipt, model: r.ferus.model, host: r.ferus.host };
  }
  /** The answer piece by piece. The value at the end of the loop is what `ask` gives back. */
  async *stream(ai: string, question: string | Message[], o: AskOptions = {}): AsyncGenerator<string, Answer> {
    const r = await this.#call('POST', '/v1/chat/completions', { ...this.#body(ai, question, o), stream: true }, o.signal);
    const reader = r.body!.pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>).getReader();
    let rest = '', text = '';
    let end: Omit<Answer, 'text'> | null = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      rest += value;
      const parts = rest.split('\n\n');
      rest = parts.pop()!;
      for (const p of parts) {
        if (!p.startsWith('data: ') || p === 'data: [DONE]') continue;
        const x = JSON.parse(p.slice(6)) as { type?: string; message?: string; code?: string; status?: number; choices?: { delta: { content?: string } }[]; ferus?: Omit<Answer, 'text'> };
        if (x.type === 'problem') throw new FerusError(x.message ?? 'The answer broke off.', x.code ?? 'unknown', x.status ?? 500);
        const t = x.choices?.[0]?.delta.content;
        if (t) { text += t; yield t; }
        if (x.ferus) end = x.ferus;
      }
    }
    if (!end) throw new FerusError('The answer broke off. Nothing was charged.', 'hosts', 503);
    return { text, paid: end.paid, receipt: end.receipt, model: end.model, host: end.host };
  }
  async picture(prompt: string, o: { model?: string; size?: string; maxPrice?: string } = {}): Promise<{ bytes: Uint8Array; paid: string; receipt: string }> {
    const r = await this.#json<{ data: { b64_json: string }[]; ferus: { paid: string; receipt: string } }>('POST', '/v1/images/generations', { prompt, ...(o.model ? { model: o.model } : {}), ...(o.size ? { size: o.size } : {}), ferus: o.maxPrice ? { max_price: o.maxPrice } : {} });
    return { bytes: fromBase64(r.data[0]!.b64_json), paid: r.ferus.paid, receipt: r.ferus.receipt };
  }

  // ---- Money
  limit = (): Promise<Limit> => this.#json('GET', '/v1/limit');
  receipts = (): Promise<{ id: string; paid: string; shown: string; model: string; host: string; at: number }[]> => this.#json('GET', '/v1/receipts');
  receipt = (id: string): Promise<{ receipt: Receipt; batch: number | null; root: string | null; proof: ProofStep[]; tx: string | null }> => this.#json('GET', `/v1/receipts/${encodeURIComponent(id)}`);
  /** Checks a receipt against what stands on Solana, not against what this service says. False while its batch is still to come. */
  async checkReceipt(id: string, x: { program: string; usdc: string; rpc: string }): Promise<boolean> {
    const r = await this.receipt(id);
    if (r.batch === null) return false;
    const page = await new Rpc(x.rpc).account(new FerusProgram(x.program, x.usdc).rootsPage(BigInt(r.batch)));
    const root = page ? readRoot(page.data, BigInt(r.batch)) : null;
    return !!root && checkReceipt(r.receipt, r.proof, root.root);
  }

  // ---- Whole jobs
  jobPrice = (job: Job): Promise<{ price: string; amount: string; hash: string; checks: string[] }> => this.#json('POST', '/v1/jobs/price', job);
  /**
   * Orders a job. The wallet approves the most it may cost, and the USDC stays in the wallet until the test has passed. The
   * transaction is compared with what was asked for before it is signed.
   */
  async job(job: Job, o: { wallet: Signer; maxPrice: string; rpc: string; hours?: number; program?: string }): Promise<{ address: string; price: string; signature: string }> {
    const r = await this.#json<{ address: string; transaction: string; amount: string; price: string; deadline: number; nonce: string; hash: string; program: string; usdc: string }>('POST', '/v1/jobs', { job, max_price: o.maxPrice, hours: o.hours ?? 24 });
    if (o.program && o.program !== r.program) throw new Error('This is another program than the one you named. Nothing was signed.');
    if (!isAddress(r.program) || micro(r.price) !== BigInt(r.amount) || BigInt(r.amount) > micro(o.maxPrice)) throw new Error('The price is above your limit. Nothing was signed.');
    const p = new FerusProgram(r.program, r.usdc);
    const tx = fromBase64(r.transaction);
    const version = job.worker ? p.version(p.ai(job.worker.ai), job.worker.version) : SYSTEM;
    exactly(tx, o.wallet.address, p, p.postJob(o.wallet.address, { nonce: BigInt(r.nonce), version, most: BigInt(r.amount), deadline: BigInt(r.deadline), hires: job.hires ?? 0, spec: fromHex(r.hash) }));
    return { address: r.address, price: r.price, signature: await this.#land(tx, o.wallet, o.rpc) };
  }
  /** Pays a job that passed and is waiting, with the signature of the wallet. Never more than was approved for it. */
  async payJob(address: string, o: { wallet: Signer; rpc: string }): Promise<string | null> {
    const r = await this.#json<{ transaction: string | null; program: string; usdc: string }>('POST', `/v1/jobs/${address}/pay`, {});
    if (!r.transaction) return null;
    const tx = fromBase64(r.transaction);
    const [pay, ...more] = onlyOurs(tx, o.wallet.address, new FerusProgram(r.program, r.usdc));
    if (pay?.data[0] !== 33 || more.length || pay.accounts[9]?.address !== address) throw new Error('This transaction does something else than paying this job. It was not signed.');
    return this.#land(tx, o.wallet, o.rpc);
  }
  async #land(tx: Uint8Array, wallet: Signer, node: string): Promise<string> {
    const rpc = new Rpc(node);
    const { lastValidBlockHeight } = await rpc.latestBlockhash();
    const signature = await rpc.send(await signTransaction(tx, [wallet]));
    await rpc.confirm(signature, lastValidBlockHeight);
    return signature;
  }
  jobState = (address: string): Promise<JobState> => this.#json('GET', `/v1/jobs/${address}`);
  jobFile = async (address: string, name: string): Promise<Uint8Array> => new Uint8Array(await (await this.#call('GET', `/v1/jobs/${address}/files/${encodeURIComponent(name)}`)).arrayBuffer());
  /** Waits until a job is over, or until it passed and only its payment is missing. */
  async waitForJob(address: string, onStep?: (text: string) => void): Promise<JobState> {
    for (let seen = 0; ; ) {
      const j = await this.jobState(address);
      for (; seen < j.steps.length; seen++) onStep?.(j.steps[seen]!.text);
      if (j.state !== 'open' && j.state !== 'working') return j;
      await new Promise((ok) => setTimeout(ok, 2000));
    }
  }
}
const micro = (x: string): bigint => { const m = /^(\d{1,9})(?:\.(\d{1,6}))?$/.exec(x.trim()); if (!m) throw new Error('Write amounts as USDC, for example "0.25".'); return BigInt(m[1]!) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0')); };
