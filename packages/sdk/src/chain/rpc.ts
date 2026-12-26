/** The few calls to a Solana node that Ferus needs. */
import { fromBase64, toBase64 } from './bytes.ts';

export class ChainError extends Error {
  /** Number of the refusal when the Ferus program said no. */
  readonly refusal: number | null;
  readonly detail: unknown;
  /** True when Solana said no, so nothing has happened. False when nobody knows. */
  readonly said: boolean;
  constructor(message: string, detail?: unknown) {
    super(message);
    this.name = 'ChainError';
    this.detail = detail;
    const found = /"Custom":\s*(\d+)/.exec(JSON.stringify(detail ?? null) ?? '');
    this.refusal = found ? Number(found[1]) : null;
    this.said = this.refusal !== null || /"InstructionError"|"err":(?!null)/.test(JSON.stringify(detail ?? null) ?? '');
  }
}

export interface AccountState {
  owner: string;
  lamports: bigint;
  data: Uint8Array;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Rpc {
  readonly url: string;
  readonly #fetch: typeof fetch;
  constructor(url: string, f: typeof fetch = fetch) {
    this.url = url;
    this.#fetch = (...a) => f(...a);
  }

  async call<T>(method: string, params: unknown[] = []): Promise<T> {
    let last: unknown;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt) await wait(300 * 2 ** attempt);
      let res: Response;
      try {
        res = await this.#fetch(this.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          signal: AbortSignal.timeout(20_000),
        });
      } catch (e) {
        last = e;
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        last = new Error(`Solana node answered ${res.status}.`);
        continue;
      }
      const body = (await res.json()) as { result?: T; error?: { message: string; data?: unknown } };
      if (body.error) throw new ChainError(body.error.message, body.error.data);
      return body.result as T;
    }
    throw new ChainError('Solana cannot be reached right now.', String(last));
  }

  async accounts(addresses: string[]): Promise<(AccountState | null)[]> {
    const out: (AccountState | null)[] = [];
    for (let i = 0; i < addresses.length; i += 100) {
      const r = await this.call<{ value: ({ owner: string; lamports: number; data: [string, string] } | null)[] }>('getMultipleAccounts', [
        addresses.slice(i, i + 100),
        { encoding: 'base64', commitment: 'confirmed' },
      ]);
      out.push(...r.value.map((v) => (v ? { owner: v.owner, lamports: BigInt(v.lamports), data: fromBase64(v.data[0]) } : null)));
    }
    return out;
  }
  account = async (address: string): Promise<AccountState | null> => (await this.accounts([address]))[0]!;

  async latestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: number }> {
    return (await this.call<{ value: { blockhash: string; lastValidBlockHeight: number } }>('getLatestBlockhash', [{ commitment: 'confirmed' }])).value;
  }

  send = (tx: Uint8Array): Promise<string> =>
    this.call<string>('sendTransaction', [toBase64(tx), { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 5 }]);

  /** Waits until a transaction counts. Throws when the program refused it or when its time ran out. */
  async confirm(signature: string, lastValidBlockHeight: number): Promise<void> {
    for (let i = 0; ; i++) {
      const r = await this.call<{ value: ({ err: unknown; confirmationStatus: string } | null)[] }>('getSignatureStatuses', [
        [signature],
        { searchTransactionHistory: i > 20 },
      ]);
      const st = r.value[0];
      if (st?.err) throw new ChainError('The transaction was refused.', st.err);
      if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return;
      if (!st && i % 5 === 4 && (await this.call<number>('getBlockHeight', [{ commitment: 'confirmed' }])) > lastValidBlockHeight)
        throw new ChainError('The transaction did not make it in time.', 'expired');
      await wait(400);
    }
  }

  async programAccounts(program: string, tag: number): Promise<{ address: string; data: Uint8Array }[]> {
    const r = await this.call<{ pubkey: string; account: { data: [string, string] } }[]>('getProgramAccounts', [
      program,
      { encoding: 'base64', commitment: 'confirmed', filters: [{ memcmp: { offset: 0, bytes: toBase64(Uint8Array.of(tag)), encoding: 'base64' } }] },
    ]);
    return r.map((x) => ({ address: x.pubkey, data: fromBase64(x.account.data[0]) }));
  }
}
