/** Finds a place for every call: cheapest good one first, another one when it fails, and never above the money that was agreed. */
import { callCeiling, callCost, mostTokensIn, roomForTries } from '../pricing.ts';
import { dollarsToPico } from '../money.ts';
import { CHECKERS, LOOKERS, MODELS, type FlatHome, type Home, type Model } from './catalog.ts';
import { HostError, type ChatEnd, type Host, type HostId, type Message, type ToolShape, type Trouble } from './types.ts';

/** Adds up what a use costs while it happens. Nothing may start that could end above the ceiling. */
export class Purse {
  readonly most: bigint;
  spent = 0n;
  constructor(most: bigint) { this.most = most; }
  get left(): bigint { return this.most - this.spent; }
  can = (x: bigint): boolean => x <= this.left;
  add(x: bigint): void { this.spent += x; }
  /** Puts room aside for something that runs at the same time, so the two can never spend the same money. */
  part(most: bigint): Purse { this.spent += most; return new Purse(most); }
  back(p: Purse): void { this.spent -= p.most - p.spent; }
}

export class NoHost extends Error {
  readonly why: Trouble | 'budget' | 'none';
  constructor(why: Trouble | 'budget' | 'none') {
    super(why === 'refused' ? 'The companies that run this model did not want to answer this.' : why === 'budget' ? 'There was no room left under the price for another try.' : 'No company that runs this model answered. Please try again in a moment.');
    this.name = 'NoHost';
    this.why = why;
  }
}
export type AskEvent =
  | { kind: 'text'; text: string }
  | { kind: 'thinking' }
  /** Who is answering now. */
  | { kind: 'from'; host: string }
  /** The answer broke off. Everything shown so far has to go, another company starts again. */
  | { kind: 'again'; host: string };
export interface Answer extends ChatEnd { text: string; host: HostId; hostName: string; hostModel: string; cost: bigint; first: number; ms: number }

interface State { restUntil: number; strikes: number; good: number; bad: number; speed: number; seen: number; lies: number }
const REST: Record<Trouble, number> = { down: 30_000, slow: 45_000, broken: 20_000, busy: 15_000, account: 600_000, missing: 3_600_000, refused: 0, bad: 0 };

export interface AskOptions {
  model: Model;
  messages: Message[];
  maxTokens: number;
  purse: Purse;
  tools?: ToolShape[];
  json?: boolean;
  temperature?: number;
  effort?: 'none' | 'low' | 'high';
  /** Only companies that allow passing on plain access. */
  resale?: boolean;
  signal?: AbortSignal;
}
export interface Attempt { host: HostId; model: string; trouble: Trouble | null; cost: bigint; ms: number }

export class Router {
  readonly hosts: Map<HostId, Host>;
  readonly #state = new Map<string, State>();
  /** Prices from the last reading of the lists, by host and model. */
  readonly #prices = new Map<string, { in: bigint; out: bigint }>();
  readonly #listed = new Map<HostId, Set<string>>();
  /** Places that did not pass the exam, or have not taken it yet. */
  readonly closed = new Set<string>();
  readonly onAttempt: (a: Attempt) => void;
  now = Date.now;
  constructor(hosts: Host[], onAttempt: (a: Attempt) => void = () => {}) {
    this.hosts = new Map(hosts.map((h) => [h.id, h]));
    this.onAttempt = onAttempt;
  }
  #at(k: string): State {
    let s = this.#state.get(k);
    if (!s) this.#state.set(k, (s = { restUntil: 0, strikes: 0, good: 0, bad: 0, speed: 0, seen: 0, lies: 0 }));
    return s;
  }
  price = (h: Home): { in: bigint; out: bigint } => this.#prices.get(`${h.host} ${h.model}`) ?? h.price;

  /** Reads the public lists again. A price more than four times the known one is not believed and the place is left out. */
  async refresh(): Promise<{ host: HostId; ok: boolean; changed: number }[]> {
    const wanted = [...MODELS, ...CHECKERS, ...LOOKERS].flatMap((m) => m.homes);
    return Promise.all(
      [...this.hosts.values()].map(async (h) => {
        try {
          const list = await h.prices();
          let changed = 0;
          for (const x of wanted.filter((w) => w.host === h.id)) {
            const p = list.get(x.model);
            const k = `${x.host} ${x.model}`;
            if (p) { const old = this.price(x); if (old.in !== p.in || old.out !== p.out) changed++; this.#prices.set(k, p); }
          }
          this.#listed.set(h.id, new Set([...list].filter(([id, p]) => { const known = wanted.find((w) => w.host === h.id && w.model === id); return !known || (p.in <= known.price.in * 4n && p.out <= known.price.out * 4n); }).map(([id]) => id)));
          return { host: h.id, ok: true, changed };
        } catch {
          return { host: h.id, ok: false, changed: 0 };
        }
      }),
    );
  }

  /** Places that run this model now, best first. */
  homes(m: Model, resale = false): Home[] {
    const at = this.now();
    const usable = m.homes.filter((h) => {
      const host = this.hosts.get(h.host);
      return host && (!resale || host.resale) && this.#listed.get(h.host)?.has(h.model) !== false && !this.closed.has(`${h.host} ${h.model}`);
    });
    const score = (h: Home): number => {
      const s = this.#at(`${h.host} ${h.model}`);
      const p = this.price(h);
      const cost = Number(p.in * 3n + p.out);
      const fails = (s.bad + 0.2) / (s.good + s.bad + 2);
      // People wait for this, so every two seconds count as much as the price itself. What was slow long ago gets another chance.
      const wait = Math.min(s.speed, 20_000) * 0.5 ** ((at - s.seen) / 600_000);
      return cost * (1 + 1.5 * fails) * (1 + wait / 2000);
    };
    const awake = usable.filter((h) => this.#at(`${h.host} ${h.model}`).restUntil <= at).sort((a, b) => score(a) - score(b));
    const resting = usable.filter((h) => !awake.includes(h)).sort((a, b) => this.#at(`${a.host} ${a.model}`).restUntil - this.#at(`${b.host} ${b.model}`).restUntil);
    return [...awake, ...resting];
  }
  isUp = (m: Model): boolean => this.homes(m).some((h) => this.#at(`${h.host} ${h.model}`).restUntil <= this.now());

  /** The most a call can cost in pico, second try included. */
  ceiling(m: Model, tokensIn: bigint, maxOut: number, resale = false): bigint {
    const all = m.homes.filter((h) => { const host = this.hosts.get(h.host); return host && (!resale || host.resale) && this.#listed.get(h.host)?.has(h.model) !== false && !this.closed.has(`${h.host} ${h.model}`); });
    return roomForTries(all.map((h) => callCeiling(this.price(h), tokensIn, maxOut)));
  }

  #failed(k: string, t: Trouble, wait: number | null): void {
    const s = this.#at(k);
    if (t === 'bad' || t === 'refused') return;
    s.bad = s.bad * 0.9 + 1;
    s.strikes++;
    s.restUntil = this.now() + (wait ? wait * 1000 : Math.min(REST[t] * 2 ** Math.min(s.strikes - 1, 4), 3_600_000));
  }
  #worked(k: string, first: number): void {
    const s = this.#at(k);
    s.seen = this.now();
    s.good = s.good * 0.9 + 1;
    s.bad *= 0.9;
    s.strikes = 0;
    s.speed = s.speed ? s.speed * 0.8 + first * 0.2 : first;
  }

  async *ask(o: AskOptions): AsyncGenerator<AskEvent, Answer> {
    const mostIn = mostTokensIn(o.messages, o.tools);
    let last: Trouble | 'budget' | 'none' = 'none';
    for (const h of this.homes(o.model, o.resale)) {
      const host = this.hosts.get(h.host)!;
      const k = `${h.host} ${h.model}`;
      const p = this.price(h);
      const most = callCeiling(p, mostIn, o.maxTokens);
      if (!o.purse.can(most)) { if (last === 'none') last = 'budget'; continue; }
      const start = this.now();
      let first = 0;
      let spoke = 0;
      let text = '';
      let settled = false;
      try {
        let end: ChatEnd | null = null;
        for await (const e of host.chat({
          model: h.model, messages: o.messages, maxTokens: o.maxTokens, ...(o.tools?.length ? { tools: o.tools } : {}), ...(o.json ? { json: true } : {}),
          ...(o.temperature === undefined ? {} : { temperature: o.temperature }), ...(o.model.thinks ? { effort: o.effort ?? o.model.effort ?? 'low' } : {}), ...(o.signal ? { signal: o.signal } : {}),
        })) {
          if (!first) { first = Math.max(1, this.now() - start); yield { kind: 'from', host: host.name }; }
          if (e.kind === 'text') { spoke ||= Math.max(1, this.now() - start); text += e.text; yield { kind: 'text', text: e.text }; }
          else if (e.kind === 'thinking') yield { kind: 'thinking' };
          else end = e.end;
        }
        if (!end) throw new HostError(h.host, 'broken', 'The answer stopped half way.');
        const { cost, honest } = callCost(p, end, mostIn, o.maxTokens);
        o.purse.add(cost);
        settled = true;
        const s = this.#at(k);
        if (!honest) { s.lies++; s.bad += 1; }
        if (end.model && !sameModel(end.model, h.model)) throw spent(new HostError(h.host, 'broken', `Another model answered: ${end.model.slice(0, 80)}`));
        if (end.reason === 'filter') throw spent(new HostError(h.host, 'refused', 'The host stopped the answer.'));
        if (!text.trim() && !end.calls.length) throw spent(new HostError(h.host, 'broken', 'The answer was empty.'));
        this.#worked(k, spoke || first);
        this.onAttempt({ host: h.host, model: o.model.id, trouble: null, cost, ms: this.now() - start });
        return { ...end, text, host: h.host, hostName: host.name, hostModel: h.model, cost, first, ms: this.now() - start };
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
        settled = true;
        let cost = 0n;
        if (!(e as { spent?: boolean }).spent && e.made) { cost = partial(p, mostIn, Buffer.byteLength(e.made), o.maxTokens); o.purse.add(cost); }
        this.#failed(k, e.trouble, e.wait);
        this.onAttempt({ host: h.host, model: o.model.id, trouble: e.trouble, cost, ms: this.now() - start });
        last = e.trouble;
        if (e.trouble === 'bad') throw e;
        if (text) yield { kind: 'again', host: host.name };
      } finally {
        // Stopped in the middle, by the person or because it got too long. What was made until then is billed by the host.
        if (!settled && first) o.purse.add(partial(p, mostIn, Buffer.byteLength(text), o.maxTokens));
      }
    }
    throw new NoHost(last);
  }

  /** The same care for things with one fixed price: pictures, voice, search. */
  async one<T>(homes: FlatHome[], units: bigint, purse: Purse, go: (h: Host, model: string) => Promise<T> | undefined, resale = false): Promise<{ value: T; host: HostId; hostName: string; hostModel: string; cost: bigint }> {
    let last: Trouble | 'budget' | 'none' = 'none';
    const at = this.now();
    const list = homes.filter((h) => this.hosts.has(h.host) && (!resale || this.hosts.get(h.host)!.resale));
    const rest = (h: FlatHome) => this.#at(`${h.host} ${h.model}`).restUntil;
    for (const h of [...list.filter((x) => rest(x) <= at), ...list.filter((x) => rest(x) > at)]) {
      const host = this.hosts.get(h.host)!;
      const cost = dollarsToPico(h.price) * units;
      if (!purse.can(cost)) { last = 'budget'; continue; }
      const start = this.now();
      const k = `${h.host} ${h.model}`;
      try {
        const p = go(host, h.model);
        if (!p) continue;
        const value = await p;
        purse.add(cost);
        this.#worked(k, this.now() - start);
        this.onAttempt({ host: h.host, model: h.model, trouble: null, cost, ms: this.now() - start });
        return { value, host: h.host, hostName: host.name, hostModel: h.model, cost };
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
        this.#failed(k, e.trouble, e.wait);
        this.onAttempt({ host: h.host, model: h.model, trouble: e.trouble, cost: 0n, ms: this.now() - start });
        last = e.trouble;
        if (e.trouble === 'refused') break;
      }
    }
    throw new NoHost(last);
  }
  /** Room for one failure and one success of a fixed price. */
  flat = (homes: FlatHome[], units: bigint, resale = false): bigint => homes.filter((h) => this.hosts.has(h.host) && (!resale || this.hosts.get(h.host)!.resale)).map((h) => dollarsToPico(h.price) * units).reduce((a, b) => (a > b ? a : b), 0n);

  /** For the status page: what works right now. */
  health(): { host: HostId; name: string; up: boolean; models: number }[] {
    const at = this.now();
    return [...this.hosts.values()].map((h) => {
      const mine = MODELS.flatMap((m) => m.homes).filter((x) => x.host === h.id);
      const up = mine.filter((x) => this.#at(`${x.host} ${x.model}`).restUntil <= at && this.#listed.get(h.id)?.has(x.model) !== false).length;
      return { host: h.id, name: h.name, up: up > 0, models: up };
    });
  }
}
const spent = (e: HostError): HostError => Object.assign(e, { spent: true });
/** Bytes are a ceiling for tokens, so what broke off is never counted too low. */
const partial = (p: { in: bigint; out: bigint }, mostIn: bigint, made: number, maxOut: number): bigint => p.in * mostIn + p.out * BigInt(Math.min(made, maxOut));
/** Hosts write names in their own way, so only the meaningful part is compared. */
export function sameModel(said: string, asked: string): boolean {
  const n = (s: string) => s.toLowerCase().split('/').pop()!.replace(/-(tee|fp8|lora|awq|gptq|int4|int8|bf16)\b/g, '').replace(/[^a-z0-9]/g, '');
  const a = n(said), b = n(asked);
  return a === b || (a.length > 5 && b.length > 5 && (a.startsWith(b) || b.startsWith(a)));
}
