'use client';
import { useCallback, useEffect, useState } from 'react';
import { get } from '../../src/api.ts';
import { Problem, Waiting } from '../../src/bits.tsx';

interface List {
  at: number;
  sizes: { id: string; name: string; letters: number }[];
  models: { id: string; name: string; from: string; about: string; sees: boolean; up: boolean; price: Record<string, string | null>; search: Record<string, string | null> }[];
  pictures: { id: string; name: string; from: string; about: string; price: string | null }[];
  aloud: { letters: number; price: string | null };
}
const DAYS = 30;
/** Rounded up, because these are the most something costs. */
const most = (micro: bigint, places: number): string => {
  const step = 10n ** BigInt(6 - places);
  const n = (micro + step - 1n) / step;
  const whole = n / 10n ** BigInt(places);
  return `${whole.toLocaleString('en-US')}.${(n % 10n ** BigInt(places)).toString().padStart(places, '0')}`;
};
const one = (p: string | null | undefined) => (p ? most(BigInt(p), 4) : null);

export function Prices() {
  const [list, setList] = useState<List | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [size, setSize] = useState('question');
  const [search, setSearch] = useState(false);
  const [model, setModel] = useState('');
  const [day, setDay] = useState(20);
  const load = useCallback(async () => { try { setList(await get<List>('/api/prices')); setError(null); } catch (e) { setError(e); } }, []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 60_000); return () => clearInterval(t); }, [load]);

  const picked = list?.models.find((m) => m.id === model) ?? list?.models[0];
  const priceOf = (m: List['models'][number]) => (search ? m.search : m.price)[size];
  const now = picked ? priceOf(picked) : null;
  return (
    <main className="app" style={{ paddingTop: 0 }}>
      <div className="wrap">
        <Problem error={error} onAgain={() => void load()} />
        {!list ? (error ? null : <Waiting what="Reading the prices" />) : (
          <>
            <div className="two cost" style={{ marginBottom: 24 }}>
              <div className="sheet">
                <h2 className="nm">What would you send?</h2>
                <div className="chips" role="group" aria-label="What you send">
                  {list.sizes.map((s) => <button key={s.id} type="button" className="chip" aria-pressed={size === s.id} onClick={() => setSize(s.id)}>{s.name}</button>)}
                </div>
                <p className="small">Up to {list.sizes.find((s) => s.id === size)?.letters.toLocaleString('en-US')} characters.</p>
                <label className="check"><input type="checkbox" checked={search} onChange={(e) => setSearch(e.target.checked)} /> Look it up on the web too</label>
                <label className="slide" htmlFor="day"><span>How many a day</span><strong>{day}</strong></label>
                <input id="day" type="range" min={1} max={100} value={day} onChange={(e) => setDay(Number(e.target.value))} />
              </div>
              <div className="sheet sum" aria-live="polite">
                <p className="small">{DAYS} days with {picked?.name}</p>
                <p className="big">{now ? most(BigInt(now) * BigInt(day * DAYS), 2) : 'Not offered'}{now ? <small>USDC at most</small> : null}</p>
                <p className="small">{now ? `${one(now)} USDC for one, ${(day * DAYS).toLocaleString('en-US')} in ${DAYS} days. A day without questions costs nothing.` : 'This model does not take that much at once.'}</p>
              </div>
            </div>

            <div className="sheet" style={{ marginBottom: 24 }}>
              <h2 className="nm">Every model</h2>
              <table className="list costs">
                <thead><tr><th>Model</th><th>One, at most</th></tr></thead>
                <tbody>
                  {list.models.map((m) => {
                    const p = one(priceOf(m));
                    return (
                      <tr key={m.id} data-on={m.id === picked?.id || undefined}>
                        <td><button type="button" className="pick" aria-pressed={m.id === picked?.id} onClick={() => setModel(m.id)}>{m.name}</button><span className="small">{m.about}{m.up ? '' : ' Not answering right now.'}</span></td>
                        <td className="one">{p ? <>{p} <small>USDC</small></> : 'Too long for it'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="small">Pick a model to see its {DAYS} days above. AIs made by other people have their own price, shown in the <a className="u" href="/store">store</a>.</p>
            </div>

            <div className="two even">
              <div className="sheet">
                <h2 className="nm">Pictures and voice</h2>
                <table className="list costs">
                  <thead><tr><th>What</th><th>One, at most</th></tr></thead>
                  <tbody>
                    {list.pictures.map((p) => <tr key={p.id}><td>A picture with {p.name}<span className="small">{p.about}</span></td><td className="one">{one(p.price) ?? 'Not offered'} {p.price ? <small>USDC</small> : null}</td></tr>)}
                    <tr><td>An answer read aloud<span className="small">Up to {list.aloud.letters.toLocaleString('en-US')} characters.</span></td><td className="one">{one(list.aloud.price) ?? 'Not offered'} {list.aloud.price ? <small>USDC</small> : null}</td></tr>
                  </tbody>
                </table>
              </div>
              <div className="sheet">
                <h2 className="nm">How the price works</h2>
                <ul className="plain">
                  <li>You see the most a use can cost before you press the button. Afterwards you pay for what was really used, never more than you saw.</li>
                  <li>A failed or empty answer is not charged.</li>
                  <li>These prices are for the first question in a talk. A long talk costs more, because the model reads all of it again.</li>
                  <li>Your USDC stays in your wallet until a use is paid. Approving a limit is a transaction on Solana and has a small network fee in SOL.</li>
                </ul>
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
