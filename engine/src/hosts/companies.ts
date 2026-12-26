/** The four companies, each with the few things it does its own way. */
import { CommonHost, perMillion, perToken, pictureType, type HostSetup } from './common.ts';
import { HostError, type ChatRequest, type Found, type Host, type HostId, type Picture, type TokenPrice } from './types.ts';
import { asJson, send } from './wire.ts';

const SIZES = { square: [1024, 1024], wide: [1216, 832], tall: [832, 1216] } as const;
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** Search results come as pieces of web pages. The tags go first, then the signs written as codes become signs again, once. */
export const clean = (x: unknown, n: number): string => String(x ?? '').replace(/<[^>]*>/g, ' ')
  .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi, (all, d?: string, h?: string, name?: string) => {
    if (name) return NAMED[name.toLowerCase()]!;
    const code = d ? Number(d) : parseInt(h!, 16);
    return code >= 32 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all;
  }).replace(/\s+/g, ' ').trim().slice(0, n);
const found = (list: unknown): Found[] =>
  (Array.isArray(list) ? list : []).flatMap((x: any) => {
    const url = String(x?.url ?? x?.link ?? '');
    return /^https?:\/\//.test(url) ? [{ title: clean(x.title ?? x.name ?? url, 200), url: url.slice(0, 600), text: clean(x.content ?? x.snippet ?? x.text, 1200), date: x.date ? clean(x.date, 40) : null }] : [];
  });
const checked = (host: HostId, bytes: Uint8Array): Picture => {
  const type = pictureType(bytes);
  if (!type) throw new HostError(host, 'broken', 'This is not a picture.');
  return { bytes, type };
};
const audioForm = (bytes: Uint8Array, type: string, model: string): FormData => {
  const f = new FormData();
  f.set('model', model);
  f.set('response_format', 'json');
  f.set('file', new Blob([bytes as Uint8Array<ArrayBuffer>], { type }), `voice.${type.split('/')[1]?.split(';')[0] ?? 'webm'}`);
  return f;
};

export class Venice extends CommonHost {
  readonly id = 'venice';
  readonly name = 'Venice';
  readonly resale = false;
  protected override listPath = '/models?type=text';
  /** Without this Venice puts its own text in front of ours. */
  protected override extra = (_r: ChatRequest) => ({ venice_parameters: { include_venice_system_prompt: false, enable_web_search: 'off' } });
  protected priceOf(m: any): TokenPrice | null {
    const p = m.model_spec?.pricing;
    return m.model_spec?.offline || !p?.input ? null : perMillion(p.input.usd, p.output.usd);
  }
  async picture(r: { model: string; prompt: string; shape: keyof typeof SIZES; signal?: AbortSignal }): Promise<Picture> {
    const [width, height] = SIZES[r.shape];
    const { res, body } = await this.post('/image/generate', { model: r.model, prompt: r.prompt, width, height, safe_mode: true, format: 'webp', hide_watermark: true }, 90_000, r.signal);
    if (res.headers.get('x-venice-is-content-violation') === 'true' || res.headers.get('x-venice-is-blurred') === 'true') throw new HostError(this.id, 'refused', 'This picture was not made.', 200);
    const b = asJson(this.id, body).images?.[0];
    if (typeof b !== 'string') throw new HostError(this.id, 'broken', 'No picture came back.');
    return checked(this.id, new Uint8Array(Buffer.from(b, 'base64')));
  }
  async speak(r: { model: string; text: string; voice: string; signal?: AbortSignal }) {
    const { body } = await this.post('/audio/speech', { model: r.model, input: r.text, voice: r.voice, response_format: 'mp3' }, 60_000, r.signal);
    return { bytes: body, type: 'audio/mpeg' };
  }
  async listen(r: { model: string; bytes: Uint8Array; type: string; signal?: AbortSignal }) {
    const { body } = await send(this.id, `${this.url}/audio/transcriptions`, { method: 'POST', headers: this.headers(false), body: audioForm(r.bytes, r.type, r.model) }, 60_000, r.signal);
    return String(asJson(this.id, body).text ?? '');
  }
  async search(r: { query: string; count: number; signal?: AbortSignal }) {
    const { body } = await this.post('/augment/search', { query: r.query.slice(0, 400), limit: r.count, search_provider: 'brave' }, 20_000, r.signal);
    return found(asJson(this.id, body).results);
  }
}

export class NanoGpt extends CommonHost {
  readonly id = 'nanogpt';
  readonly name = 'NanoGPT';
  readonly resale = true;
  protected override listPath = '/models?detailed=true';
  protected priceOf(m: any): TokenPrice | null {
    return m.pricing?.unit === 'per_million_tokens' && m.pricing.currency === 'USD' ? perMillion(m.pricing.prompt, m.pricing.completion) : null;
  }
  async picture(r: { model: string; prompt: string; shape: keyof typeof SIZES; signal?: AbortSignal }): Promise<Picture> {
    const { body } = await this.post('/images/generations', { model: r.model, prompt: r.prompt, n: 1, size: SIZES[r.shape].join('x'), response_format: 'b64_json' }, 90_000, r.signal);
    const b = asJson(this.id, body).data?.[0]?.b64_json;
    if (typeof b !== 'string') throw new HostError(this.id, 'broken', 'No picture came back.');
    return checked(this.id, new Uint8Array(Buffer.from(b, 'base64')));
  }
  async speak(r: { model: string; text: string; voice: string; signal?: AbortSignal }) {
    const { body } = await this.post('/audio/speech', { model: r.model, input: r.text, voice: r.voice, response_format: 'mp3' }, 60_000, r.signal);
    return { bytes: body, type: 'audio/mpeg' };
  }
  async listen(r: { model: string; bytes: Uint8Array; type: string; signal?: AbortSignal }) {
    const { body } = await send(this.id, `${this.url}/audio/transcriptions`, { method: 'POST', headers: this.headers(false), body: audioForm(r.bytes, r.type, r.model) }, 60_000, r.signal);
    return String(asJson(this.id, body).text ?? '');
  }
  async search(r: { query: string; count: number; signal?: AbortSignal }) {
    // The search address sits next to /v1, not under it.
    const base = this.url.replace(/\/v1$/, '');
    const { body } = await send(this.id, `${base}/web`, { method: 'POST', headers: this.headers(), body: JSON.stringify({ query: r.query.slice(0, 400), provider: 'linkup', depth: 'standard', outputType: 'searchResults' }) }, 20_000, r.signal);
    return found(asJson(this.id, body).data).slice(0, r.count);
  }
}

export class RedPill extends CommonHost {
  readonly id = 'redpill';
  readonly name = 'RedPill';
  readonly resale = true;
  protected priceOf = (m: any): TokenPrice | null => (m.pricing ? perToken(m.pricing.prompt, m.pricing.completion) : null);
}

export class Chutes extends CommonHost {
  readonly id = 'chutes';
  readonly name = 'Chutes';
  readonly resale = false;
  /** Their terms allow uncensored use only on models in confidential compute. */
  protected priceOf = (m: any): TokenPrice | null => (m.pricing && m.confidential_compute === true && /-TEE$/.test(m.id) ? perMillion(m.pricing.prompt, m.pricing.completion) : null);
}

export const COMPANIES: Record<HostId, { make: new (s: HostSetup) => Host; url: string }> = {
  venice: { make: Venice, url: 'https://api.venice.ai/api/v1' },
  nanogpt: { make: NanoGpt, url: 'https://nano-gpt.com/api/v1' },
  redpill: { make: RedPill, url: 'https://api.redpill.ai/v1' },
  chutes: { make: Chutes, url: 'https://llm.chutes.ai/v1' },
};
