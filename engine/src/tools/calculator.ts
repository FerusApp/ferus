/** Sums without a programming language behind them: numbers, brackets, + - * / ^ % and a few functions. */
export function calculate(sum: string): number {
  const s = sum.replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/\s+/g, '').toLowerCase();
  if (!s || s.length > 500) throw new Error('There is nothing to work out.');
  let i = 0;
  let depth = 0;
  const F: Record<string, (x: number) => number> = { sqrt: Math.sqrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil, ln: Math.log, log: Math.log10, sin: Math.sin, cos: Math.cos, tan: Math.tan };
  const eat = (c: string) => (s.startsWith(c, i) ? ((i += c.length), true) : false);
  const plus = (): number => { let v = times(); for (;;) { if (eat('+')) v += times(); else if (eat('-')) v -= times(); else return v; } };
  const times = (): number => { let v = sign(); for (;;) { if (eat('**')) { i -= 2; return v; } if (eat('*')) v *= sign(); else if (eat('/')) { const d = sign(); if (d === 0) throw new Error('Nothing can be divided by zero.'); v /= d; } else return v; } };
  const sign = (): number => (eat('-') ? -sign() : eat('+') ? sign() : power());
  const power = (): number => { const b = percent(); return eat('^') || eat('**') ? b ** sign() : b; };
  const percent = (): number => { let v = atom(); while (s[i] === '%') { i++; v /= 100; } return v; };
  const atom = (): number => {
    if (++depth > 120) throw new Error('This sum is nested too deeply.');
    try {
      if (eat('(')) { const v = plus(); if (!eat(')')) throw new Error('A bracket is not closed.'); return v; }
      const name = /^[a-z]+/.exec(s.slice(i))?.[0];
      if (name) {
        i += name.length;
        if (name === 'pi') return Math.PI;
        if (name === 'e') return Math.E;
        const f = Object.hasOwn(F, name) ? F[name] : undefined;
        if (!f || !eat('(')) throw new Error(`"${name}" is not known here.`);
        const v = plus();
        if (!eat(')')) throw new Error('A bracket is not closed.');
        return f(v);
      }
      const n = /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/.exec(s.slice(i))?.[0];
      if (!n) throw new Error('This sum cannot be read.');
      i += n.length;
      return Number(n);
    } finally { depth--; }
  };
  const v = plus();
  if (i < s.length) throw new Error('This sum cannot be read.');
  if (!Number.isFinite(v)) throw new Error('The result is too large.');
  return Number(v.toPrecision(14));
}
