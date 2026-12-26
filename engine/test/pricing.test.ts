/** Thousands of made up uses against the real price lists: no charge above the price shown, and none that costs more than it brings. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHECKERS, LISTENER, MODELS, PICTURES, SEARCHER, SPEAKER } from '../src/hosts/catalog.ts';
import { dollarsToPico, PICO, showUsdc, readUsdc } from '../src/money.ts';
import { afterBurn, callCeiling, callCost, mostTokensIn, roomForTries, running, type Rates } from '../src/pricing.ts';
import { randomFrom } from '../src/exam/questions.ts';

test('dollars become whole numbers without losing anything', () => {
  assert.equal(dollarsToPico('0.00000006'), 60_000n);
  assert.equal(dollarsToPico(0.0825), 82_500_000_000n);
  assert.equal(dollarsToPico(3e-7), 300_000n);
  assert.equal(dollarsToPico('0.0000000000001'), 1n);
  assert.throws(() => dollarsToPico('-1'));
  assert.equal(showUsdc(50_000n), '0.05');
  assert.equal(showUsdc(1_234_567n), '1.234567');
  assert.equal(showUsdc(0n), '0.00');
  assert.equal(readUsdc('0,05'), 50_000n);
  assert.equal(readUsdc('1.2345678'), null);
  assert.equal(readUsdc('-1'), null);
});

test('the running part never falls when the cost rises, for any setting', () => {
  const d = randomFrom('monotone');
  for (let i = 0; i < 20_000; i++) {
    const r: Rates = { burnPart: BigInt(Math.floor(d() * 9000)), margin: BigInt(Math.floor(d() * 20_000)), perUse: BigInt(Math.floor(d() * 5000)), reserve: BigInt(Math.floor(d() * 3000)) };
    const a = BigInt(Math.floor(d() * 1e12)), b = a + BigInt(Math.floor(d() * 1e10));
    assert.ok(running(a, r) <= running(b, r));
    assert.ok(afterBurn(running(a, r), r) * PICO >= a + r.perUse * PICO, 'after the burn part the cost and the writing down are covered');
  }
});

/**
 * One simulated use: any model, any length, tools or not, hosts that fail, lie or break off. Token counts are drawn from what
 * real tokenizers do (three to five bytes a token) up to the worst that can exist (one byte a token).
 */
const COUNT = Number(process.env.SIMULATE ?? 60_000);
test(`${COUNT} simulated uses: none is charged above its price, none brings less than it cost, and failures are carried`, (t) => {
  const d = randomFrom('uses');
  const int = (a: number, b: number) => a + Math.floor(d() * (b - a + 1));
  const r: Rates = { burnPart: BigInt(int(500, 5000)), margin: BigInt(int(1000, 5000)), perUse: 1500n, reserve: 500n };
  let charged = 0, failed = 0, income = 0n, cost = 0n, least = 10n ** 18n;
  const shown: bigint[] = [];
  for (let i = 0; i < COUNT; i++) {
    const m = MODELS[int(0, MODELS.length - 1)]!;
    const size = d() < 0.9 ? int(20, 4000) : int(4000, 180_000);
    const maxOut = [600, 1500, 3000][int(0, 2)]!;
    const steps = d() < 0.3 ? int(1, 4) : 0;
    const mostIn = mostTokensIn([{ role: 'user', content: 'x'.repeat(size) }]);
    const check = roomForTries(CHECKERS[0]!.homes.map((h) => callCeiling(h.price, BigInt(size + 2000), 160)));
    const call = roomForTries(m.homes.map((h) => callCeiling(h.price, mostIn, maxOut)));
    const ceiling = check * 2n + call * BigInt(1 + steps);
    const price = running(ceiling, r);
    shown.push(price);
    // What happens.
    const worst = d() < 0.05;
    let spent = 0n;
    let done = false;
    for (const h of m.homes) {
      const inTok = worst ? Number(mostIn) : Math.ceil(size / (3 + 2 * d())) + 12;
      const outTok = worst ? maxOut : int(1, maxOut);
      if (spent + callCeiling(h.price, mostIn, maxOut) > call) break;
      const fate = d();
      if (fate < 0.03) continue; // down, costs nothing
      if (fate < 0.05) { spent += callCeiling(h.price, BigInt(inTok), int(1, outTok)); continue; } // broke off, the host still bills
      const claim = fate < 0.06 ? { tokensIn: 9e9, tokensOut: 9e9 } : fate < 0.08 ? { tokensIn: null, tokensOut: null } : { tokensIn: inTok, tokensOut: outTok };
      const c = callCost(h.price, claim, mostIn, maxOut);
      spent += c.cost;
      assert.ok(c.cost >= (fate >= 0.08 ? callCeiling(h.price, BigInt(inTok), outTok) : 0n));
      done = true;
      break;
    }
    for (let k = 0; k < steps && done; k++) spent += (call * BigInt(int(0, 100))) / 100n;
    spent += (check * BigInt(int(10, 100))) / 100n;
    assert.ok(spent <= ceiling);
    cost += spent;
    if (!done) { failed++; continue; }
    const paid = running(spent, r);
    assert.ok(paid <= price, 'never more than shown');
    const left = afterBurn(paid, r) * PICO - spent;
    assert.ok(left > 0n, 'never less than it cost');
    if (left < least) least = left;
    income += afterBurn(paid, r) * PICO;
    charged++;
  }
  assert.ok(income > cost + BigInt(charged) * 1000n * PICO, 'also with the answers that failed and were not charged');
  shown.sort((a, b) => (a < b ? -1 : 1));
  t.diagnostic(`${charged} charged, ${failed} failed and free. Middle price shown ${showUsdc(shown[COUNT >> 1]!)}, highest ${showUsdc(shown.at(-1)!)}. Smallest thing left over ${showUsdc(least / PICO, 6)}`);
});

test('fixed prices are covered too', () => {
  const r: Rates = { burnPart: 3000n, margin: 1500n, perUse: 1500n, reserve: 500n };
  for (const homes of [...PICTURES.map((p) => p.homes), SPEAKER.homes, LISTENER.homes, SEARCHER.homes]) for (const h of homes) for (const n of [1n, 7n, 600n]) {
    const c = dollarsToPico(h.price) * n;
    assert.ok(afterBurn(running(c, r), r) * PICO >= c);
  }
});
