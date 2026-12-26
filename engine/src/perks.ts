/** What holding $FERUS does. Nothing of it exists until the token is set on Solana and the amounts are set by the operator. */
import { readTokenAccount } from 'ferus-sdk/chain';
import type { Till } from './chain/till.ts';

export interface PerkSettings { front: bigint; side: bigint; room: bigint }
export interface Perks { on: boolean; held: string; front: boolean; side: number; room: number }
/** Everybody gets these. */
export const PLAIN = { side: 3, room: 60 } as const;
export const MORE = { side: 6, room: 600 } as const;
const NONE: Perks = { on: false, held: '0', front: false, ...PLAIN };

export class PerkDesk {
  readonly till: Till;
  readonly settings: PerkSettings | null;
  readonly #seen = new Map<string, { at: number; held: bigint }>();
  constructor(till: Till, settings: PerkSettings | null) { this.till = till; this.settings = settings; }
  async held(wallet: string): Promise<bigint> {
    const s = this.#seen.get(wallet);
    if (s && Date.now() - s.at < 300_000) return s.held;
    const c = await this.till.config();
    const r = await this.till.rpc.call<{ value: { account: { data: [string, string] } }[] }>('getTokenAccountsByOwner', [wallet, { mint: c.tokenMint }, { encoding: 'base64', commitment: 'confirmed' }]);
    const held = r.value.reduce((sum, a) => { const t = readTokenAccount(new Uint8Array(Buffer.from(a.account.data[0], 'base64'))); return t.mint === c.tokenMint && t.owner === wallet ? sum + t.amount : sum; }, 0n);
    if (this.#seen.size > 10_000) this.#seen.clear();
    this.#seen.set(wallet, { at: Date.now(), held });
    return held;
  }
  async of(wallet: string): Promise<Perks> {
    if (!this.settings || !(await this.till.config()).tokenSet) return NONE;
    try {
      const h = await this.held(wallet);
      return { on: true, held: String(h), front: h >= this.settings.front, side: h >= this.settings.side ? MORE.side : PLAIN.side, room: h >= this.settings.room ? MORE.room : PLAIN.room };
    } catch { return { ...NONE, on: true }; }
  }
  /** For the token page. Null while there is no token. */
  async shown(): Promise<{ front: string; side: string; room: string; sides: number; rooms: number } | null> {
    return this.settings && (await this.till.config()).tokenSet ? { front: String(this.settings.front), side: String(this.settings.side), room: String(this.settings.room), sides: MORE.side, rooms: MORE.room } : null;
  }
}
