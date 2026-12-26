/**
 * What a use costs. The people's price has two parts: the makers' own amounts, fixed on Solana, and the running part.
 * The running part is worked out twice with the same formula: before the use from a ceiling nothing can go above, and after
 * it from what really happened. The formula never falls when the cost rises, so the charge can never be above the price shown.
 */
import { max, PICO, up } from './money.ts';
import type { Message, TokenPrice, ToolShape } from './hosts/types.ts';

/** None of these has a value in the repository. The operator sets them, the burn part is read from Solana. */
export interface Rates {
  /** Hundredths of a percent of the running part that are set aside to burn. From the program's settings. */
  burnPart: bigint;
  /** Hundredths of a percent on top of the cost. */
  margin: bigint;
  /** Micro per use, for writing it down on Solana. */
  perUse: bigint;
  /** Hundredths of a percent on top of host cost, for answers that failed and were not charged. */
  reserve: bigint;
  /** The most the program takes as running part of one use. Anything above could never be settled. */
  mostRunning?: bigint;
}
export class TooMuch extends Error { constructor() { super('This is too much for one use. Make it shorter or split it.'); this.name = 'TooMuch'; } }
const WHOLE = 10_000n;
const STEP = 10n;

/** Running part in micro for a cost in pico. */
export function running(costPico: bigint, r: Rates): bigint {
  const withReserve = up(costPico * (WHOLE + r.reserve), WHOLE);
  const need = up((withReserve + r.perUse * PICO) * (WHOLE + r.margin), WHOLE);
  // The burn part comes out of what people pay, so the price has to be large enough that the rest still covers the need.
  const gross = up(need * WHOLE, (WHOLE - r.burnPart) * PICO);
  return up(gross, STEP) * STEP;
}
/** The running part people are shown before a use. */
export function offered(mostPico: bigint, r: Rates): bigint {
  const x = running(mostPico, r);
  if (r.mostRunning !== undefined && x > r.mostRunning) throw new TooMuch();
  return x;
}
/** The largest cost in pico whose running part is not above this many micro. */
export function costWithin(micro: bigint, r: Rates): bigint {
  if (micro < running(0n, r)) return 0n;
  let low = 0n, high = micro * PICO;
  while (low < high) { const mid = (low + high + 1n) / 2n; if (running(mid, r) <= micro) low = mid; else high = mid - 1n; }
  return low;
}
/** What is left of a running part after the burn part went aside, as the program counts it. */
export const afterBurn = (run: bigint, r: Rates): bigint => run - (run * r.burnPart) / WHOLE;

const bytes = (s: string): number => Buffer.byteLength(s, 'utf8');
/** Pictures are made smaller before they are sent, see files. No model takes more for one of that size. */
export const PICTURE_TOKENS = 3000;
/**
 * The most tokens a request can be. A token stands for at least one byte, so the bytes are a ceiling for every tokenizer,
 * also for text that was written to be expensive.
 */
export function mostTokensIn(messages: Message[], tools: ToolShape[] = []): bigint {
  let n = 64 + (tools.length ? 300 + bytes(JSON.stringify(tools)) : 0);
  for (const m of messages) {
    n += 16;
    if (typeof m.content === 'string') n += bytes(m.content);
    else for (const p of m.content ?? []) n += p.type === 'text' ? bytes(p.text) : PICTURE_TOKENS;
    if (m.tool_calls) n += bytes(JSON.stringify(m.tool_calls));
  }
  return BigInt(n);
}
export const callCeiling = (p: TokenPrice, tokensIn: bigint, maxOut: number): bigint => p.in * tokensIn + p.out * BigInt(maxOut);

/** Cost of a call from what the host counted, held between nothing and the most it can have been. */
export function callCost(p: TokenPrice, claimed: { tokensIn: number | null; tokensOut: number | null }, mostIn: bigint, maxOut: number): { cost: bigint; honest: boolean } {
  const most = { in: mostIn, out: BigInt(maxOut) };
  const a = claimed.tokensIn === null ? most.in : BigInt(claimed.tokensIn);
  const b = claimed.tokensOut === null ? most.out : BigInt(claimed.tokensOut);
  const honest = a <= most.in && b <= most.out;
  return { cost: p.in * (a < most.in ? a : most.in) + p.out * (b < most.out ? b : most.out), honest };
}
/** Room for one whole answer and one more try somewhere else, or for the dearest place alone. */
export function roomForTries(ceilings: bigint[]): bigint {
  const s = [...ceilings].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return max((s[0] ?? 0n) + (s[1] ?? 0n), s.at(-1) ?? 0n);
}
