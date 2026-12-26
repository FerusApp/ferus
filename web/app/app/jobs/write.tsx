'use client';
/** Writing a whole job: the task, the test that decides, who does it and how long it may take. */
import { useCallback, useEffect, useState } from 'react';
import { del, get, post, raw, usdc, type Card } from '../../../src/api.ts';
import { useAccount } from '../../../src/account.tsx';
import { Growing, Money, Sure } from '../../../src/bits.tsx';
import { MoneyProblem, NoUsdc } from '../../../src/limit.tsx';
import { WANT } from '../../../src/wallet.ts';

export type Check =
  | { kind: 'file'; file: string }
  | { kind: 'count'; what: 'rows' | 'words' | 'lines'; least: number; most: number; file: string }
  | { kind: 'columns'; names: string[]; file: string }
  | { kind: 'filled' | 'unique'; column: string; file: string }
  | { kind: 'contains' | 'without'; words: string[]; file: string }
  | { kind: 'plain'; say: string };
export interface Spec { title: string; task: string; checks: Check[]; worker: { ai: string; version: number } | null; model: string; search: boolean; files: string[]; hires: number }
interface Held { id: string; name: string }

export const KINDS: [Check['kind'], string][] = [
  ['count', 'How many rows, words or lines'],
  ['columns', 'Which columns a table has'],
  ['filled', 'A column with nothing missing'],
  ['unique', 'A column without repeats'],
  ['contains', 'Words that have to be in it'],
  ['without', 'Words that must not be in it'],
  ['file', 'A file that is there and opens'],
  ['plain', 'A sentence two models have to agree on'],
];
const blank = (kind: Check['kind'], file: string): Check =>
  kind === 'count' ? { kind, what: 'rows', least: 1, most: 100, file }
    : kind === 'columns' ? { kind, names: ['name'], file }
    : kind === 'filled' || kind === 'unique' ? { kind, column: 'name', file }
    : kind === 'contains' || kind === 'without' ? { kind, words: [], file }
    : kind === 'file' ? { kind, file }
    : { kind: 'plain', say: '' };

export function Write({ shut, start }: { shut: () => void; start?: Partial<Spec> | null }) {
  const { pocket, info: card, refresh, sign } = useAccount();
  const [title, setTitle] = useState(start?.title ?? '');
  const [task, setTask] = useState(start?.task ?? '');
  const [checks, setChecks] = useState<Check[]>(start?.checks?.length ? start.checks : [{ kind: 'count', what: 'rows', least: 5, most: 5, file: 'list.csv' }]);
  const [worker, setWorker] = useState<{ ai: string; version: number; title: string } | null>(start?.worker ? { ...start.worker, title: start.worker.ai } : null);
  const [model, setModel] = useState(start?.model ?? '');
  const [hours, setHours] = useState(6);
  const [search, setSearch] = useState(start?.search !== false);
  const [hires, setHires] = useState(start?.hires ?? 0);
  const [runs, setRuns] = useState(0);
  const [files, setFiles] = useState<Held[]>([]);
  const [price, setPrice] = useState<{ amount: string; makers: string; checks: string[] } | null>(null);
  const [workers, setWorkers] = useState<Card[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sure, setSure] = useState(false);

  useEffect(() => { if (!model && card && !worker) setModel(card.model); }, [card, model, worker]);
  useEffect(() => { void get<{ cards: Card[] }>('/api/store?sort=tested').then((r) => setWorkers(r.cards), () => {}); }, []);
  // A worker that came in from somewhere else gets its real title and newest version.
  useEffect(() => {
    if (!worker || worker.title !== worker.ai) return;
    void get<Card>(`/api/ai/${worker.ai}`).then((a) => setWorker({ ai: a.name, version: a.version, title: a.title }), () => {});
  }, [worker]);

  const spec = useCallback((): Spec => ({
    title: title.trim() || 'A job', task, checks, search, hires: worker ? hires : 0, files: files.map((f) => f.id),
    worker: worker ? { ai: worker.ai, version: worker.version } : null, model: worker ? '' : model,
  }), [title, task, checks, search, hires, worker, model, files]);

  useEffect(() => {
    if (task.trim().length < 20 || !checks.length || (!worker && !model)) { setPrice(null); return; }
    const t = setTimeout(() => void post<{ amount: string; makers: string; checks: string[] }>('/api/jobs/price', spec()).then(setPrice, (e: unknown) => { setPrice(null); setError(e); }), 500);
    return () => clearTimeout(t);
  }, [spec, task, checks, worker, model]);

  const order = async () => {
    setSure(false);
    setBusy(true);
    setError(null);
    try {
      if (runs > 0) {
        const r = await sign<{ address: string; tx: string }>('/api/plans/order', { job: spec(), agreed: price!.amount, runs, gap: 7 * 86_400, first: 0 }, WANT.plan(BigInt(price!.amount), runs));
        await post('/api/plans/landed', { address: r.address });
      } else {
        const r = await sign<{ address: string; tx: string }>('/api/jobs/order', { job: spec(), agreed: price!.amount, hours }, WANT.job(BigInt(price!.amount)));
        await post('/api/jobs/landed', { address: r.address });
      }
      void refresh(true);
      shut();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  const change = (i: number, bit: Record<string, unknown>) => setChecks((old) => old.map((c, k) => (k === i ? ({ ...c, ...bit } as Check) : c)));
  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setError(null);
    for (const f of Array.from(list).slice(0, 10 - files.length)) {
      try {
        const r = await raw('/api/files', new Uint8Array(await f.arrayBuffer()), { 'x-name': encodeURIComponent(f.name) });
        const held = (await r.json()) as Held;
        setFiles((old) => [...old, held]);
      } catch (e) { setError(e); }
    }
  };

  return (
    <div className="wrap">
      <header style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', marginBottom: 22 }}>
        <button className="btn btn-line xs" type="button" onClick={shut}>All jobs</button>
        <h2 className="big" style={{ fontSize: 30 }}>Write a job</h2>
      </header>
      <div className="side-main">
        <div className="rows" style={{ gap: 22 }}>
          <div className="sheet">
            <h3 className="nm" style={{ fontSize: 22, marginBottom: 16 }}>The task</h3>
            <div className="rows">
              <label className="f"><span>A short title</span><input type="text" value={title} maxLength={80} placeholder="List of coffee roasters" onChange={(e) => setTitle(e.target.value)} /></label>
              <label className="f"><span>What has to be done, with everything it needs to know</span>
                <Growing value={task} onValue={setTask} rows={6} maxLength={6000} placeholder="Find five coffee roasters in Europe that sell online. Put them in list.csv with the columns name and website." />
              </label>
              <div>
                <div className="chips">
                  {files.map((f) => (
                    <span className="chip" key={f.id}>{f.name}
                      <button type="button" aria-label={`Take ${f.name} away`} style={{ marginLeft: 8 }} onClick={() => { setFiles((old) => old.filter((x) => x.id !== f.id)); void del(`/api/files/${f.id}`).catch(() => {}); }}>take away</button>
                    </span>
                  ))}
                  <label className="chip" style={{ cursor: 'pointer' }}>Add a file to work from
                    <input type="file" multiple style={{ display: 'none' }} onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
                  </label>
                </div>
              </div>
            </div>
          </div>

          <div className="sheet">
            <h3 className="nm" style={{ fontSize: 22, marginBottom: 8 }}>The test</h3>
            <p className="small" style={{ marginBottom: 16 }}>It is written now, before anything starts, and a fingerprint of it goes on Solana with your approval. The bar stays where it is afterwards, for you and for the worker.</p>
            <div className="rows">
              {checks.map((c, i) => (
                <div className="sheet flat" key={i} style={{ display: 'grid', gap: 10, gridTemplateColumns: 'minmax(0, 1fr)' }}>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <select aria-label="What this check looks at" value={c.kind} onChange={(e) => {
                      const made = blank(e.target.value as Check['kind'], 'file' in c ? c.file : 'list.csv');
                      setChecks((old) => old.map((x, k) => (k === i ? made : x)));
                    }} style={{ width: 'auto', flex: '1 1 240px', minWidth: 0, maxWidth: '100%', textOverflow: 'ellipsis' }}>
                      {KINDS.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
                    </select>
                    {'file' in c ? <input type="text" aria-label="In which file" value={c.file} placeholder="list.csv" onChange={(e) => change(i, { file: e.target.value.toLowerCase() })} style={{ width: 160 }} /> : null}
                    {checks.length > 1 ? <button className="btn btn-line xs" type="button" onClick={() => setChecks((old) => old.filter((_, k) => k !== i))}>Take away</button> : null}
                  </div>
                  {c.kind === 'count' ? (
                    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                      <select aria-label="What is counted" value={c.what} onChange={(e) => change(i, { what: e.target.value })} style={{ width: 'auto' }}><option value="rows">rows</option><option value="words">words</option><option value="lines">lines</option></select>
                      <label className="small">at least <input type="number" value={c.least} min={0} onChange={(e) => change(i, { least: Number(e.target.value) })} style={{ width: 100 }} /></label>
                      <label className="small">at most <input type="number" value={c.most} min={1} onChange={(e) => change(i, { most: Number(e.target.value) })} style={{ width: 100 }} /></label>
                    </div>
                  ) : null}
                  {c.kind === 'columns' ? <input type="text" aria-label="The columns" value={c.names.join(', ')} placeholder="name, website" onChange={(e) => change(i, { names: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /> : null}
                  {c.kind === 'filled' || c.kind === 'unique' ? <input type="text" aria-label="Which column" value={c.column} placeholder="name" onChange={(e) => change(i, { column: e.target.value })} /> : null}
                  {c.kind === 'contains' || c.kind === 'without' ? <input type="text" aria-label="Which words" value={c.words.join(', ')} placeholder="one, two" onChange={(e) => change(i, { words: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /> : null}
                  {c.kind === 'plain' ? <Growing value={c.say} onValue={(v) => change(i, { say: v })} rows={2} maxLength={400} placeholder="Every roaster really roasts its own coffee." /> : null}
                </div>
              ))}
              {checks.length < 12 ? <button className="btn btn-line sm" type="button" onClick={() => setChecks((old) => [...old, blank('plain', 'list.csv')])}>One more check</button> : null}
              <p className="small">A check in plain words is read by two different models that both have to agree, five of those at the most. The others are worked out exactly, by a program.</p>
            </div>
          </div>

          <div className="sheet">
            <h3 className="nm" style={{ fontSize: 22, marginBottom: 14 }}>Who does it</h3>
            <div className="chips">
              <button className="chip" type="button" aria-pressed={!worker} onClick={() => setWorker(null)}>A plain model</button>
              {workers.slice(0, 8).map((w) => (
                <button key={w.name} className="chip" type="button" aria-pressed={worker?.ai === w.name} onClick={() => setWorker({ ai: w.name, version: w.version, title: w.title })}>
                  {w.title}{BigInt(w.makers) > 0n ? <span className="small"> {usdc(w.makers, 3)} USDC a use</span> : null}
                </button>
              ))}
            </div>
            {!worker ? (
              <select aria-label="Which model" value={model} onChange={(e) => setModel(e.target.value)} style={{ marginTop: 14 }}>
                {card?.models.filter((m) => m.api).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            ) : null}
            <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', marginTop: 16 }}>
              <label className="switch small"><input type="checkbox" checked={search} onChange={(e) => setSearch(e.target.checked)} /><i />May look things up on the web</label>
              {worker ? <label className="switch small"><input type="checkbox" checked={hires > 0} onChange={(e) => setHires(e.target.checked ? 2 : 0)} /><i />May hire from its own team</label> : null}
            </div>
          </div>
          <MoneyProblem error={error} />
        </div>

        <div className="rows">
          <div className="sheet">
            <h3 className="nm" style={{ marginBottom: 10 }}>The most it can cost</h3>
            {price ? <Money micro={price.amount} places={4} /> : <p className="small">Write the task and the test, then the price stands here.</p>}
            <p className="small" style={{ marginTop: 10 }}>You approve this amount and it stays in your wallet while the worker works. When every check passes, what it really cost is paid from there and you get the work. When it does not pass, nothing is taken and the work is not handed over.</p>
            {runs > 0 ? <p className="small" style={{ marginTop: 16 }}>A run that repeats may take up to six hours.</p> : (
              <>
                <label className="f" style={{ marginTop: 16 }}><span>It may take, in hours</span>
                  <input type="number" value={hours} min={1} max={720} onChange={(e) => setHours(Number(e.target.value))} />
                </label>
                <p className="small" style={{ marginTop: 8 }}>When that time is up the job ends by itself and nothing can be taken for it any more.</p>
              </>
            )}
            <label className="f" style={{ marginTop: 16 }}><span>Repeat it every week, this many times</span>
              <input type="number" value={runs} min={0} max={1000} onChange={(e) => setRuns(Math.max(0, Math.min(1000, Number(e.target.value))))} />
            </label>
            <p className="small" style={{ marginTop: 8 }}>Leave it at zero to run it once.</p>
            <div style={{ marginTop: 12 }}><NoUsdc /></div>
            <button className="btn btn-fill sm" style={{ marginTop: 18, width: '100%' }} type="button" onClick={() => setSure(true)} aria-disabled={busy || !price || !pocket ? 'true' : undefined}>
              {busy ? 'Waiting for Solana' : runs > 0 ? 'Set up the repeat' : 'Approve it and start'}
            </button>
          </div>
          {price?.checks.length ? (
            <div className="sheet flat">
              <h3 className="nm" style={{ marginBottom: 10 }}>The test as the worker will read it</h3>
              <ul className="rows small" style={{ paddingLeft: 18, gap: 6 }}>{price.checks.map((c, i) => <li key={i}>{c}</li>)}</ul>
            </div>
          ) : null}
        </div>
      </div>
      {sure && price ? (
        <Sure title={runs > 0 ? 'Set up the repeat' : 'Approve this job'} goWords={`Approve ${usdc(BigInt(price.amount) * BigInt(Math.max(1, runs)), 4)} USDC`} shut={() => setSure(false)} go={() => void order()}>
          {runs > 0
            ? <p className="small">Your wallet approves {runs} runs of up to {usdc(price.amount, 4)} USDC each, a week apart. Nothing is taken now. Every run is a job of its own, paid only when its test passes, and you can stop the repeat at any time.</p>
            : <p className="small">Your wallet approves up to {usdc(price.amount, 4)} USDC for this job and nothing else. The USDC stays in it while the worker works. Keep it there: finished work is handed over when it is paid.</p>}
        </Sure>
      ) : null}
    </div>
  );
}
