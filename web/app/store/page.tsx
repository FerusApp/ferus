'use client';
/** The store: every AI that is listed, with its price, its test marks and what it is built on. */
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { get, info, usdc, type Card, type Info } from '../../src/api.ts';
import { Avatar, Empty, Problem, Waiting } from '../../src/bits.tsx';
import { PageTop } from '../../src/chrome.tsx';

const SORTS: [string, string][] = [['best', 'Best'], ['new', 'Newest'], ['cheap', 'Lowest price'], ['tested', 'Best tested']];

export default function Page() {
  const [card, setCard] = useState<Info | null>(null);
  const [find, setFind] = useState('');
  const [sort, setSort] = useState('best');
  const [category, setCategory] = useState('');
  const [cards, setCards] = useState<Card[] | null>(null);
  const [all, setAll] = useState(0);
  const [from, setFrom] = useState(0);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => { void info().then(setCard, setError); }, []);
  const load = useCallback(async (start: number) => {
    try {
      const r = await get<{ cards: Card[]; all: number }>(`/api/store?find=${encodeURIComponent(find)}&sort=${sort}&category=${category}&from=${start}`);
      setCards((old) => { const have = new Set((old ?? []).map((c) => c.name)); return start ? [...(old ?? []), ...r.cards.filter((c) => !have.has(c.name))] : r.cards; });
      setAll(r.all);
      setFrom(start);
    } catch (e) { setError(e); }
  }, [find, sort, category]);
  useEffect(() => { const t = setTimeout(() => void load(0), 220); return () => clearTimeout(t); }, [load]);

  return (
    <>
      <PageTop title="Every AI on Ferus" says="Each one was built by describing it, and each one went through the same tests before it was listed. You see the price before you ask.">
        <Link className="btn btn-fill" href="/app/make">Make your own</Link>
      </PageTop>
      <main className="app" style={{ paddingTop: 0 }}>
        <div className="wrap">
          <div className="sheet flat" style={{ marginBottom: 26, display: 'grid', gap: 14 }}>
            <input type="search" value={find} placeholder="What should it do for you?" aria-label="Search the store" onChange={(e) => setFind(e.target.value)} />
            <div className="chips">
              <button className="chip" type="button" aria-pressed={!category} onClick={() => setCategory('')}>Everything</button>
              {Object.entries(card?.categories ?? {}).map(([id, name]) => (
                <button key={id} className="chip" type="button" aria-pressed={category === id} onClick={() => setCategory(id)}>{name}</button>
              ))}
              <span style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {SORTS.map(([id, name]) => <button key={id} className="chip" type="button" aria-pressed={sort === id} onClick={() => setSort(id)}>{name}</button>)}
              </span>
            </div>
          </div>
          <Problem error={error} />
          {cards === null ? <Waiting what="Looking" /> : null}
          {cards?.length === 0 ? (
            <Empty title={find || category ? 'Nothing fits that yet' : 'No AI is listed yet'}>
              <p>{find || category ? 'Try other words, or ask an open model straight away.' : 'The open models answer from the first minute. The first AI here will be somebody\'s: describing it is all it takes.'}</p>
              <span style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
                <Link className="btn btn-fill" href="/app/chat">Ask an open model</Link>
                <Link className="btn btn-line" href="/app/make">Make one</Link>
              </span>
            </Empty>
          ) : null}
          {cards?.length ? (
            <>
              <p className="small" style={{ marginBottom: 14 }}>{all} listed</p>
              <div className="cols">
                {cards.map((c) => (
                  <Link className="card" key={c.name} href={`/ai/${c.name}`}>
                    <div className="who">
                      <Avatar name={c.title} picture={c.picture} />
                      <div>
                        <h3 className="nm">{c.title}</h3>
                        <span className="small">{card?.categories[c.category] ?? c.category}{c.base ? `, built on ${c.base.title}` : ''}</span>
                      </div>
                    </div>
                    <p>{c.about}</p>
                    <div className="marks">
                      <span>Answers <b>{c.answers}</b></span>
                      <span>Straight <b>{c.straight}</b></span>
                      {c.people ? <span>People <b>{c.people}</b></span> : null}
                    </div>
                    <div className="ends">
                      <span>up to <b style={{ color: 'var(--ink)' }}>{usdc(c.price, 3)} USDC</b> a use</span>
                      <span className="sep">{c.model}</span>
                    </div>
                  </Link>
                ))}
              </div>
              {cards.length < all ? <p style={{ marginTop: 24 }}><button className="btn btn-line sm" type="button" onClick={() => void load(from + 24)}>More</button></p> : null}
            </>
          ) : null}
        </div>
      </main>
    </>
  );
}
