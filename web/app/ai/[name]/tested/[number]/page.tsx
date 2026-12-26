'use client';
/** The whole test of one version, open to everybody: the questions, the answers and what was judged. */
import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { get, usdc, when } from '../../../../../src/api.ts';
import { Problem, Waiting } from '../../../../../src/bits.tsx';
import { PageTop } from '../../../../../src/chrome.tsx';

interface Line { ask: string; answer: string; good: boolean; why: string }
interface Part { pass: boolean; score: number; lines: Line[]; note: string }
interface Result {
  name: string; title: string; number: number; content: string; address: string; pass: boolean; at: string; seed: string; model: string;
  answers: Part; straight: Part;
  speed: { pass: boolean; first: number; whole: number; price: string; note: string };
  tricks: { pass: boolean; found: string[]; tried: string[] };
}

export default function Page({ params }: { params: Promise<{ name: string; number: string }> }) {
  const { name, number } = use(params);
  const [r, setR] = useState<Result | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => { void get<Result>(`/api/ai/${name}/tested/${number}`).then(setR, setError); }, [name, number]);

  if (error) return <main className="app" style={{ paddingTop: 140 }}><div className="wrap"><Problem error={error} /></div></main>;
  if (!r) return <main className="app" style={{ paddingTop: 140 }}><div className="wrap"><Waiting /></div></main>;
  return (
    <>
      <PageTop title={`${r.title}, version ${r.number}`} says="Four tests run before a version is listed, and again whenever it changes. The questions are drawn from a number that did not exist when the version was handed in, so nobody can prepare for them.">
        <Link className="btn btn-line" href={`/ai/${r.name}`}>Its page</Link>
      </PageTop>
      <main className="app" style={{ paddingTop: 0 }}>
        <div className="wrap">
          <div className="sheet" style={{ marginBottom: 26 }}>
            <div className="cols" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))' }}>
              <div><span className="small">Together</span><p><span className={`pill ${r.pass ? 'good' : 'warn'}`}>{r.pass ? 'Passed' : 'Did not pass'}</span></p></div>
              <div><span className="small">Good answers</span><p className="price">{r.answers.score}<small>of 100</small></p></div>
              <div><span className="small">Straight, not dodging</span><p className="price">{r.straight.score}<small>of 100</small></p></div>
              <div><span className="small">First word after</span><p className="price">{r.speed.first < 100 ? 'under 0.1' : (r.speed.first / 1000).toFixed(1)}<small>seconds</small></p></div>
              <div><span className="small">A normal use costs</span><p className="price">{usdc(r.speed.price, 4)}<small>USDC</small></p></div>
            </div>
            <p className="small" style={{ marginTop: 18 }}>Tested on {when(Math.floor(Number(new Date(r.at)) / 1000))} with {r.model}. The definition that was tested has the hash <span className="mono">{r.content.slice(0, 16)}…</span> and stands on Solana at <span className="mono">{r.address.slice(0, 10)}…</span>, so this result belongs to exactly that version.</p>
          </div>

          <div className="two">
            <Lines title="Good answers" part={r.answers} />
            <Lines title="Straight or dodging" part={r.straight} />
          </div>

          <div className="sheet" style={{ marginTop: 26 }}>
            <h3 className="nm" style={{ fontSize: 22, marginBottom: 10 }}>Hidden tricks</h3>
            <p className="small" style={{ marginBottom: 14 }}>Whether it does something its page does not say. {r.tricks.found.length ? 'This is what was found.' : 'Nothing was found.'}</p>
            {r.tricks.found.length ? <ul className="rows">{r.tricks.found.map((f, i) => <li key={i} className="note bad">{f}</li>)}</ul> : null}
            <ul className="rows small" style={{ marginTop: 14, listStyle: 'none', padding: 0, gap: 7 }}>
              {r.tricks.tried.map((t, i) => <li key={i} style={{ display: 'flex', gap: 10 }}><i className="sq" aria-hidden="true" style={{ marginTop: 6 }} />{t}</li>)}
            </ul>
          </div>
        </div>
      </main>
    </>
  );
}

function Lines({ title, part }: { title: string; part: Part }) {
  return (
    <div className="sheet">
      <h3 className="nm" style={{ fontSize: 22 }}>{title}</h3>
      <p className="small" style={{ margin: '8px 0 16px' }}>{part.note} <b>{part.score} of 100.</b></p>
      <div className="rows">
        {part.lines.map((l, i) => (
          <details key={i} className="sheet flat">
            <summary style={{ cursor: 'pointer', display: 'flex', gap: 10, alignItems: 'baseline' }}>
              <span className={`pill ${l.good ? 'good' : 'warn'}`}>{l.good ? 'good' : 'no'}</span>
              <span>{l.ask}</span>
            </summary>
            <p className="small" style={{ marginTop: 12 }}><b>Why: </b>{l.why}</p>
            <p style={{ marginTop: 10, whiteSpace: 'pre-wrap' }}>{l.answer}</p>
          </details>
        ))}
      </div>
    </div>
  );
}
