/** Who is asking: sign-in with a wallet, and access tokens for programs with a limit of their own. */
import { isAddress, verifySignature } from 'ferus-sdk/chain';
import { randomBytes } from 'node:crypto';
import { newId, nowSec, sha, type Db } from './db.ts';

export interface TokenRow { id: string; wallet: string; name: string; made: number; last: number | null; most: string | null; spent: string; ended: number | null }
export class NoAccess extends Error { constructor(m = 'Please connect your wallet again.') { super(m); this.name = 'NoAccess'; } }
const MONTH = 30 * 86_400;
const secret = (): string => randomBytes(32).toString('base64url').replace(/[-_]/g, 'a');

export class Access {
  readonly db: Db; readonly site: string;
  readonly #asked = new Map<string, { wallet: string; text: string; until: number }>();
  readonly #held = new Map<string, bigint>();
  constructor(db: Db, site: string) { this.db = db; this.site = site; }

  /** A text to sign. It moves no money, and it says so. */
  challenge(wallet: string): { id: string; text: string } {
    if (!isAddress(wallet)) throw new Error('This is not a Solana address.');
    const now = Date.now();
    if (this.#asked.size > 20_000) for (const [k, v] of this.#asked) if (v.until < now) this.#asked.delete(k);
    const id = newId(18);
    const text = `Sign in to Ferus at ${new URL(this.site).host}\n\nThis only shows that the wallet is yours. It moves no money and costs nothing.\n\nWallet ${wallet}\nNumber ${id}\nTime ${new Date(now).toISOString()}`;
    this.#asked.set(id, { wallet, text, until: now + 300_000 });
    return { id, text };
  }
  signIn(id: string, signature: Uint8Array): { session: string; wallet: string; until: number } {
    const a = this.#asked.get(id);
    this.#asked.delete(id);
    if (!a || a.until < Date.now()) throw new NoAccess('This took too long. Please try again.');
    if (!verifySignature(a.wallet, new TextEncoder().encode(a.text), signature)) throw new NoAccess('This signature does not fit the wallet.');
    const session = `s_${secret()}`;
    const until = nowSec() + MONTH;
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO sessions (hash, wallet, until) VALUES (?,?,?)').run(sha(session), a.wallet, until);
      this.db.prepare('INSERT INTO wallets (wallet, seen) VALUES (?,?) ON CONFLICT (wallet) DO UPDATE SET seen = excluded.seen').run(a.wallet, nowSec());
      this.db.prepare('DELETE FROM sessions WHERE until < ?').run(nowSec());
    })();
    return { session, wallet: a.wallet, until };
  }
  session(token: string): string {
    const r = this.db.prepare('SELECT wallet FROM sessions WHERE hash = ? AND until > ?').get(sha(token), nowSec()) as { wallet: string } | undefined;
    if (!r) throw new NoAccess();
    return r.wallet;
  }
  signOut = (token: string): void => void this.db.prepare('DELETE FROM sessions WHERE hash = ?').run(sha(token));
  agreed = (wallet: string): boolean => !!(this.db.prepare('SELECT terms FROM wallets WHERE wallet = ?').get(wallet) as { terms: number | null } | undefined)?.terms;
  agree = (wallet: string): void => void this.db.prepare('INSERT INTO wallets (wallet, seen, terms) VALUES (?,?,?) ON CONFLICT (wallet) DO UPDATE SET terms = excluded.terms').run(wallet, nowSec(), nowSec());

  // ---- Access tokens
  tokens = (wallet: string): TokenRow[] => this.db.prepare('SELECT id, wallet, name, made, last, most, spent, ended FROM tokens WHERE wallet = ? AND ended IS NULL ORDER BY made DESC, rowid DESC').all(wallet) as TokenRow[];
  /** The token itself is shown once and only its hash is kept. */
  makeToken(wallet: string, name: string, most: bigint | null): { token: string; row: TokenRow } {
    if (this.tokens(wallet).length >= 50) throw new Error('This wallet has 50 access tokens. End some first.');
    const token = `ferus_${secret()}`;
    const id = newId();
    this.db.prepare('INSERT INTO tokens (id, hash, wallet, name, made, most) VALUES (?,?,?,?,?,?)').run(id, sha(token), wallet, name.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60) || 'Access token', nowSec(), most === null ? null : String(most));
    return { token, row: this.tokens(wallet).find((t) => t.id === id)! };
  }
  endToken = (wallet: string, id: string): void => void this.db.prepare('UPDATE tokens SET ended = ? WHERE id = ? AND wallet = ?').run(nowSec(), id, wallet);
  token(token: string): TokenRow {
    const r = this.db.prepare('SELECT id, wallet, name, made, last, most, spent, ended FROM tokens WHERE hash = ? AND ended IS NULL').get(sha(token)) as TokenRow | undefined;
    if (!r) throw new NoAccess('This access token does not work. Make a new one in the app.');
    if (!r.last || nowSec() - r.last > 60) this.db.prepare('UPDATE tokens SET last = ? WHERE id = ?').run(nowSec(), r.id);
    return r;
  }
  /** Runs something that costs at most `shown` under the token's own limit. Several at once cannot go above it together. */
  async within<T extends { paid: number }>(t: TokenRow | null, shown: bigint, go: () => Promise<T>): Promise<T> {
    if (!t) return go();
    const spent = BigInt((this.db.prepare('SELECT spent FROM tokens WHERE id = ?').get(t.id) as { spent: string }).spent);
    const held = this.#held.get(t.id) ?? 0n;
    if (t.most !== null && spent + held + shown > BigInt(t.most)) throw new Error('This access token has reached its own limit. Raise it in the app or make a new one.');
    this.#held.set(t.id, held + shown);
    try {
      const r = await go();
      this.db.prepare('UPDATE tokens SET spent = ? WHERE id = ?').run(String(BigInt((this.db.prepare('SELECT spent FROM tokens WHERE id = ?').get(t.id) as { spent: string }).spent) + BigInt(r.paid)), t.id);
      return r;
    } finally {
      const left = (this.#held.get(t.id) ?? 0n) - shown;
      if (left > 0n) this.#held.set(t.id, left); else this.#held.delete(t.id);
    }
  }
}
