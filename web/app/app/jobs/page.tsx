'use client';
/** Whole jobs: the USDC stays in the wallet while the work goes on, and the test written up front decides whether it is paid. */
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { get, post, saveFile, usdc, when } from '../../../src/api.ts';
import { Ready, useAccount } from '../../../src/account.tsx';
import { Empty, Problem, Waiting } from '../../../src/bits.tsx';
import { MoneyProblem } from '../../../src/limit.tsx';
import { chainLink } from '../../../src/links.ts';
import { WANT } from '../../../src/wallet.ts';
import { Write } from './write.tsx';

export interface Job {
  address: string; title: string; task: string; worker: { name: string; title: string; version: number } | null; model: string | null; most: string; paid: string | null; tx: string | null;
  /** Why the payment of finished work did not go through. */
  why: string | null;
  deadline: number; state: 'open' | 'working' | 'waiting' | 'passed' | 'failed' | 'ended'; steps: { at: number; text: string }[]; checks: string[];
  result: null | { pass: boolean; results: { say: string; pass: boolean; why: string }[]; why: string; words: string };
  files: { name: string; type: string; size: number }[]; plan: string | null; made: number; ended: number | null;
}
interface Plan { address: string; title: string; worker: { name: string; title: string } | null; model: string | null; amount: string; gap: number; runs: number; next: number; state: string; note: string | null }

export default function Page() {
  return <Ready what="Your USDC stays in your wallet while the worker works. When the test passes the worker is paid from there. When it does not pass, nothing is taken."><Jobs /></Ready>;
}

function Jobs() {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [write, setWrite] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await get<{ jobs: Job[]; plans: Plan[] }>('/api/jobs');
      setJobs(r.jobs);
      setPlans(r.plans);
      setError(null);
    } catch (e) { setError(e); setJobs((j) => j ?? []); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // While something is running the page keeps itself up to date.
  useEffect(() => {
    if (!jobs?.some((j) => j.state === 'open' || j.state === 'working' || j.state === 'waiting')) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [jobs, load]);

  if (write) return <Write shut={() => { setWrite(false); void load(); }} />;
  if (jobs === null) return <div className="wrap"><Waiting /></div>;
  return (
    <div className="wrap">
      <header style={{ display: 'flex', gap: 16, alignItems: 'baseline', flexWrap: 'wrap', marginBottom: 24 }}>
        <h2 className="big" style={{ fontSize: 30 }}>Jobs</h2>
        <p className="dim" style={{ flex: '1 1 300px' }}>A task with a test you write first. The USDC stays in your wallet and is paid when the test passes.</p>
        <button className="btn btn-fill sm" type="button" onClick={() => setWrite(true)}>Write a job</button>
      </header>
      <Problem error={error} onAgain={() => void load()} />
      {!jobs.length ? (
        <Empty title="No job yet">
          <p>Write what has to be done and how you will know it is right. You approve the most it may cost, a worker does the task, and the test decides. If it passes, the worker is paid from your wallet. If it does not, nothing is taken and the work is not handed over.</p>
          <button className="btn btn-fill" type="button" onClick={() => setWrite(true)}>Write the first one</button>
        </Empty>
      ) : null}
      <div className="rows" style={{ gap: 20 }}>
        {jobs.map((j) => <One key={j.address} job={j} onDone={() => void load()} />)}
      </div>
      {plans.length ? (
        <div className="sheet" style={{ marginTop: 26 }}>
          <h3 className="nm" style={{ fontSize: 22, marginBottom: 14 }}>Jobs that repeat</h3>
          <table className="list">
            <tbody>
              {plans.map((p) => (
                <tr key={p.address}>
                  <td>
                    {p.title}<br />
                    <span className="small">{p.worker?.title ?? p.model}, every {Math.round(p.gap / 3600)} hours, {p.runs} {p.runs === 1 ? 'run' : 'runs'} left{p.state === 'on' ? `, next ${when(p.next)}` : ''}</span>
                    {p.note ? <><br /><span className="small bad">{p.note}</span></> : null}
                  </td>
                  <td>up to {usdc(p.amount, 4)} USDC a run</td>
                  <td style={{ textAlign: 'right' }}>{p.state === 'on' ? <End address={p.address} onDone={() => void load()} /> : <span className="small">{p.state === 'ended' ? 'stopped' : p.state}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function End({ address, onDone }: { address: string; onDone: () => void }) {
  const { sign } = useAccount();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <>
      <button className="btn btn-line xs" type="button" aria-disabled={busy ? 'true' : undefined} onClick={() => {
        setBusy(true);
        setError(null);
        void (async () => {
          await sign(`/api/plans/${address}/end`, {}, WANT.endPlan(address));
          onDone();
        })().catch(setError).finally(() => setBusy(false));
      }}>{busy ? 'One moment' : 'Stop it'}</button>
      <Problem error={error} />
    </>
  );
}

const STATE: Record<Job['state'], string> = { open: 'about to start', working: 'at work', waiting: 'passed, waiting for the payment', passed: 'passed and paid', failed: 'no pass, nothing was taken', ended: 'ended, nothing was taken' };
const WAITS: Record<string, string> = {
  usdc: 'There is not enough USDC in your wallet to pay for it. Put it back, and the work is yours.',
  approval: 'The approval on your wallet is gone. Pay with your own signature, and the work is yours.',
  account: 'Your USDC account cannot send anything right now. Put it right, and the work is yours.',
};

function One({ job, onDone }: { job: Job; onDone: () => void }) {
  const { sign, info: card } = useAccount();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const running = job.state === 'open' || job.state === 'working';
  const act = async (go: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try { await go(); onDone(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <div className="sheet">
      <div style={{ display: 'flex', gap: 14, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <h3 className="nm" style={{ fontSize: 22 }}>{job.title}</h3>
        <span className={`pill ${job.state === 'passed' ? 'good' : running ? '' : 'warn'}`}>
          {STATE[job.state]}
        </span>
        <span className="small" style={{ marginLeft: 'auto' }}>
          {job.worker ? <Link href={`/ai/${job.worker.name}`} style={{ textDecoration: 'underline' }}>{job.worker.title}</Link> : job.model}
          {job.state === 'passed' && job.paid ? `, ${usdc(job.paid, 4)} USDC paid` : `, up to ${usdc(job.most, 4)} USDC`}
        </span>
      </div>
      <p className="dim" style={{ marginTop: 10, whiteSpace: 'pre-wrap' }}>{job.task}</p>

      <div className="two" style={{ marginTop: 18 }}>
        <div>
          <h4 className="nm" style={{ fontSize: 18, marginBottom: 10 }}>The test, written first</h4>
          <ul className="rows small" style={{ listStyle: 'none', padding: 0, gap: 8, margin: 0 }}>
            {job.checks.map((c, i) => {
              const said = job.result?.results[i];
              return (
                <li key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <span className={`pill ${said ? (said.pass ? 'good' : 'warn') : ''}`} style={{ flex: 'none' }}>{said ? (said.pass ? 'pass' : 'no') : 'open'}</span>
                  <span>{c}{said && !said.pass && said.why ? <><br /><span className="bad">{said.why}</span></> : null}</span>
                </li>
              );
            })}
          </ul>
          {job.files.length ? (
            <>
              <h4 className="nm" style={{ fontSize: 18, margin: '22px 0 10px' }}>What was handed in</h4>
              <div className="chips">
                {job.files.map((f) => (
                  <button key={f.name} className="chip" type="button" onClick={() => void saveFile(`/api/jobs/${job.address}/files/${encodeURIComponent(f.name)}`, f.name).catch(setError)}>
                    {f.name} <span className="small">{Math.max(1, Math.round(f.size / 1024))} kB</span>
                  </button>
                ))}
              </div>
              <p className="small" style={{ marginTop: 8 }}>Files stay here for 30 days.</p>
            </>
          ) : null}
        </div>
        <div>
          <h4 className="nm" style={{ fontSize: 18, marginBottom: 10 }}>What happened</h4>
          <div className="flow">
            {job.steps.slice(-8).map((s, i) => <div className="s done" key={i}><i /><p>{s.text} <time className="small">{when(s.at)}</time></p></div>)}
            {running ? <div className="s on"><i /><p>{job.state === 'open' ? 'Waiting to start' : 'At work'} <time className="small">time until {when(job.deadline)}</time></p></div> : null}
          </div>
        </div>
      </div>

      {job.result && !job.result.pass && job.result.why ? <p className="note" style={{ marginTop: 14 }}>{job.result.why}</p> : null}
      {job.state === 'waiting' ? <p className="note" style={{ marginTop: 14 }}>The work is done and every check passed. {WAITS[job.why ?? ''] ?? 'It is being paid from your wallet, and then you get it.'}</p> : null}

      <div style={{ display: 'flex', gap: 10, marginTop: 18, flexWrap: 'wrap', alignItems: 'center' }}>
        {running ? <button className="btn btn-line xs" type="button" aria-disabled={busy ? 'true' : undefined} onClick={() => void act(() => post(`/api/jobs/${job.address}/cancel`, {}))}>Stop it, nothing is taken</button> : null}
        {job.state === 'waiting' ? <button className="btn btn-fill sm" type="button" aria-disabled={busy ? 'true' : undefined} onClick={() => void act(() => sign(`/api/jobs/${job.address}/pay`, {}, WANT.payJob(job.address)))}>{busy ? 'Waiting for Solana' : `Pay ${usdc(job.paid ?? job.most, 4)} USDC and get it`}</button> : null}
        {job.state === 'passed' && job.tx ? <a className="small" href={chainLink(job.tx, card?.local)} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>The payment on Solana</a> : null}
        <span className="small mono" style={{ marginLeft: 'auto' }}>{job.address.slice(0, 8)}…</span>
      </div>
      <MoneyProblem error={error} />
    </div>
  );
}
