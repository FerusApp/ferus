/** HTTP and event streams, with a time limit on every step and a size limit on everything that comes back. */
import { HostError, type HostId, type Trouble } from './types.ts';

export interface Times { first: number; gap: number; whole: number }
export const CHAT_TIMES: Times = { first: 20_000, gap: 15_000, whole: 180_000 };

const troubleOf = (status: number): Trouble =>
  status === 429 ? 'busy' : status === 401 || status === 402 || status === 403 ? 'account' : status === 404 ? 'missing' : status === 422 ? 'refused' : status >= 500 || status === 408 ? 'down' : 'bad';

export async function failed(host: HostId, res: Response): Promise<HostError> {
  let message = '';
  let type = '';
  try {
    const t = (await res.text()).slice(0, 4000);
    const b = JSON.parse(t) as { error?: string | { message?: string; type?: string; code?: string }; detail?: string };
    if (typeof b.error === 'string') message = b.error;
    else if (b.error) { message = b.error.message ?? ''; type = `${b.error.type ?? ''} ${b.error.code ?? ''}`; }
    else message = b.detail ?? '';
  } catch { /* some errors are plain pages */ }
  let trouble = troubleOf(res.status);
  if (trouble === 'bad' && /content|policy|moderation|safety/i.test(type)) trouble = 'refused';
  if (trouble === 'bad' && /model.*(not found|does not exist|unknown)|invalid_model|model_not_found/i.test(`${type} ${message}`)) trouble = 'missing';
  const after = Number(res.headers.get('retry-after'));
  return new HostError(host, trouble, message || `Answered ${res.status}.`, res.status, Number.isFinite(after) && after > 0 ? Math.min(after, 600) : null);
}

/** A signal that also fires after a while and says why. */
export function limit(ms: number, outer?: AbortSignal): { signal: AbortSignal; stop: () => void; again: (ms: number) => void; late: () => boolean } {
  const c = new AbortController();
  let late = false;
  let t: NodeJS.Timeout | undefined;
  const again = (n: number) => { clearTimeout(t); t = setTimeout(() => { late = true; c.abort(); }, n); };
  const pass = () => c.abort();
  if (outer?.aborted) c.abort();
  outer?.addEventListener('abort', pass, { once: true });
  again(ms);
  return { signal: c.signal, again, late: () => late, stop: () => { clearTimeout(t); outer?.removeEventListener('abort', pass); } };
}

export async function send(host: HostId, url: string, init: RequestInit, ms: number, outer?: AbortSignal): Promise<{ res: Response; body: Uint8Array }> {
  const l = limit(ms, outer);
  try {
    const res = await fetch(url, { ...init, signal: l.signal, redirect: 'error' });
    if (!res.ok) throw await failed(host, res);
    return { res, body: await readAll(host, res, 25_000_000) };
  } catch (e) {
    throw wrap(host, e, l.late(), outer);
  } finally {
    l.stop();
  }
}
export function wrap(host: HostId, e: unknown, late: boolean, outer?: AbortSignal): Error {
  if (e instanceof HostError) return e;
  if (outer?.aborted && !late) return new DOMException('Stopped.', 'AbortError');
  return new HostError(host, late ? 'slow' : 'down', late ? 'No answer in time.' : 'Cannot be reached.');
}
async function readAll(host: HostId, res: Response, most: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let n = 0;
  for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
    n += c.length;
    if (n > most) throw new HostError(host, 'broken', 'The answer is far too large.');
    parts.push(c);
  }
  return new Uint8Array(Buffer.concat(parts));
}
export const asJson = (host: HostId, b: Uint8Array): any => {
  try { return JSON.parse(new TextDecoder().decode(b)); } catch { throw new HostError(host, 'broken', 'The answer cannot be read.'); }
};

/** The data lines of an event stream. Ends without [DONE] are reported, so nobody takes half an answer for a whole one. */
export async function* events(host: HostId, body: AsyncIterable<Uint8Array>, alive: () => void): AsyncGenerator<any, boolean> {
  const dec = new TextDecoder();
  let rest = '';
  let size = 0;
  for await (const chunk of body) {
    alive();
    size += chunk.length;
    if (size > 25_000_000) throw new HostError(host, 'broken', 'The answer is far too large.');
    rest += dec.decode(chunk, { stream: true });
    for (;;) {
      const at = rest.indexOf('\n');
      if (at < 0) break;
      const line = rest.slice(0, at).trimEnd();
      rest = rest.slice(at + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return true;
      if (!data) continue;
      yield asJson(host, new TextEncoder().encode(data));
    }
  }
  return false;
}
