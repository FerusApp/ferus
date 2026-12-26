/**
 * Money is always a whole number. Prices for people are in millionths of a USDC ("micro").
 * What hosts charge is far smaller, so costs are added up in millionths of a micro ("pico") and rounded up once, at the end.
 */
export const PICO = 1_000_000n;
export const USDC = 1_000_000n;

/** Dollars from a price list, as text or number, to pico without passing through a float sum. */
export function dollarsToPico(x: string | number): bigint {
  const s = typeof x === 'number' ? plain(x) : x.trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new Error(`Not a price: ${s}`);
  const part = (m[2] ?? '').slice(0, 12).padEnd(12, '0');
  const rest = /[1-9]/.test((m[2] ?? '').slice(12)) ? 1n : 0n;
  return BigInt(m[1]!) * 1_000_000_000_000n + BigInt(part) + rest;
}
function plain(x: number): string {
  if (!Number.isFinite(x) || x < 0) throw new Error(`Not a price: ${x}`);
  return x.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 });
}
export const up = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;
export const picoToMicro = (p: bigint): bigint => up(p, PICO);
export const max = (...x: bigint[]): bigint => x.reduce((a, b) => (a > b ? a : b));
export const min = (...x: bigint[]): bigint => x.reduce((a, b) => (a < b ? a : b));
export const sum = (x: Iterable<bigint>): bigint => { let s = 0n; for (const v of x) s += v; return s; };

/** 1234567n becomes "1.234567", 50000n becomes "0.05". */
export function showUsdc(micro: bigint, least = 2): string {
  const neg = micro < 0n;
  const v = neg ? -micro : micro;
  let part = (v % USDC).toString().padStart(6, '0').replace(/0+$/, '');
  part = part.padEnd(least, '0');
  return `${neg ? '-' : ''}${v / USDC}${part ? `.${part}` : ''}`;
}
/** Text a person typed to micro. Null when it is not an amount. */
export function readUsdc(text: unknown): bigint | null {
  const m = typeof text === 'string' ? /^\s*(\d{1,9})(?:[.,](\d{1,6}))?\s*$/.exec(text) : null;
  return m ? BigInt(m[1]!) * USDC + BigInt((m[2] ?? '').padEnd(6, '0')) : null;
}
