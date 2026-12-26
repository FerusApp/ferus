'use client';
/** Make an AI by describing it: the wish, the definition, a try, the four tests, and then it is listed. */
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { del, get, news, post, put, raw, readUsdc, usdc, when, type Info, type Use } from '../../../src/api.ts';
import { Ready, useAccount } from '../../../src/account.tsx';
import { Growing, Money, Problem, Sure, Waiting, Words } from '../../../src/bits.tsx';
import { smaller } from '../../../src/sound.ts';
import { MoneyProblem } from '../../../src/limit.tsx';
import { sendTheirs, WANT } from '../../../src/wallet.ts';

interface Draft {
  title?: string; about?: string; category?: string; instructions?: string; questions?: string[]; model?: string; tools?: string[]; files?: string[];
  service?: { url: string; says: string } | null; open?: boolean; team?: string[]; base?: { ai: string; version: number } | null; name?: string; amount?: string; note?: string;
}
interface Check { price: string; makers: string; base: string; tools: string[]; files: number; services: { host?: string; url: string; says: string }[]; testPrice: string; test: null | { pass: boolean; answers: { score: number }; straight: { score: number }; tricks: { found: string[] } } }
interface Held { id: string; name: string; kind: string; size: number; letters: number }

export default function Page() {
  return <Ready what="Describing it is all it takes. You pay for the words that write it and for the tests, and nothing else."><Make /></Ready>;
}

function Make() {
  const [drafts, setDrafts] = useState<{ id: string; ai: string | null; changed: number; config: Draft }[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const q = useSearchParams();
  const base = q.get('base');
  const asked = q.get('draft');

  const load = useCallback(async () => {
    try { setDrafts(await get('/api/drafts')); } catch (e) { setError(e); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // Somebody came from an AI page to build on it.
  useEffect(() => {
    if (!base || !drafts) return;
    const [ai, version] = base.split('@');
    void post<{ id: string }>('/api/drafts', { config: { base: { ai, version: Number(version) }, title: '', about: '', instructions: '' } }).then((r) => { setOpen(r.id); void load(); });
    history.replaceState(null, '', '/app/make');
  }, [base, drafts, load]);
  // And somebody came from their maker page to write the next version of an AI.
  useEffect(() => {
    if (!asked || !drafts) return;
    if (drafts.some((d) => d.id === asked)) setOpen(asked);
    history.replaceState(null, '', '/app/make');
  }, [asked, drafts]);

  if (open) return <Editor id={open} shut={() => { setOpen(null); void load(); }} />;
  return (
    <div className="wrap">
      <div className="side-main">
        <div className="rows" style={{ gap: 24 }}>
          <Start onMade={(id) => setOpen(id)} />
          <MoneyProblem error={error} />
          {drafts === null ? <Waiting /> : null}
          {drafts?.length ? (
            <div className="sheet">
              <h3 className="nm" style={{ fontSize: 22, marginBottom: 14 }}>Your drafts</h3>
              <table className="list">
                <tbody>
                  {drafts.map((d) => (
                    <tr key={d.id}>
                      <td><button className="nm" type="button" style={{ fontSize: 19, textAlign: 'left' }} onClick={() => setOpen(d.id)}>{d.config.title || 'Without a name yet'}</button><br /><span className="small">{d.ai ? `a new version of ${d.ai}` : 'new'}, changed {when(d.changed)}</span></td>
                      <td><button className="btn btn-line xs" type="button" onClick={() => { if (confirm('Delete this draft?')) void del(`/api/drafts/${d.id}`).then(load); }}>Delete</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
        <div className="rows">
          <div className="sheet flat">
            <h3 className="nm" style={{ marginBottom: 10 }}>How this works</h3>
            <ol className="small rows" style={{ paddingLeft: 20, gap: 8 }}>
              <li>Describe what it should do. A model turns that into instructions you can change.</li>
              <li>Add your own files and give it tools.</li>
              <li>Try it, and compare it with the plain model.</li>
              <li>It takes four tests. All of them have to pass.</li>
              <li>Your wallet signs. The family line goes on Solana and it is listed.</li>
            </ol>
          </div>
          <p className="small">Everything you publish stays as it is. A change is a new version, and the old one keeps answering for whoever built on it.</p>
          <p><Link className="btn btn-line sm" href="/app/maker">Your AIs and earnings</Link></p>
        </div>
      </div>
    </div>
  );
}

/** Three ways to begin: a wish in your own words, a ready starting point, or an empty page. */
function Start({ onMade }: { onMade: (id: string) => void }) {
  const { info: card, refresh } = useAccount();
  const [wish, setWish] = useState('');
  const [price, setPrice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [kind, setKind] = useState<'expert' | 'character'>('expert');

  useEffect(() => {
    if (wish.trim().length < 10) { setPrice(null); return; }
    const t = setTimeout(() => void post<{ shown: string }>('/api/build/price', { wish }).then((r) => setPrice(r.shown), () => setPrice(null)), 300);
    return () => clearTimeout(t);
  }, [wish]);

  const build = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ config: Draft; receipt: Use }>('/api/build', { wish, agreed: price });
      const { id } = await post<{ id: string }>('/api/drafts', { config: { ...r.config, questions: r.config.questions ?? [], amount: '20000' } });
      void refresh(true);
      onMade(id);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const fromStarter = async (s: Info['starters'][number]) => {
    setError(null);
    try {
      const { id } = await post<{ id: string }>('/api/drafts', { config: { title: s.title, about: s.about, category: s.category, instructions: s.instructions, questions: s.questions, tools: s.tools, amount: '20000' } });
      onMade(id);
    } catch (e) { setError(e); }
  };
  return (
    <div className="sheet">
      <h2 className="big" style={{ marginBottom: 10 }}>Describe what it should do</h2>
      <p className="lede" style={{ marginBottom: 18 }}>In your own words, as if you were telling a person. A model turns it into instructions, a name and the first questions, and you can change every word afterwards.</p>
      <Growing value={wish} onValue={setWish} rows={4} maxLength={4000} placeholder="An AI that reads a rental contract and tells me in plain words what I am signing, with the three worst clauses first." aria-label="Your wish" />
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginTop: 14 }}>
        <button className="btn btn-fill sm" type="button" onClick={() => void build()} aria-disabled={busy || wish.trim().length < 10 ? 'true' : undefined}>{busy ? 'Writing it' : 'Write the first version'}</button>
        {price ? <span className="small">Costs at most <b>{usdc(price, 4)} USDC</b></span> : null}
        <button className="btn btn-line sm" type="button" onClick={() => void fromStarter({ title: '', about: '', category: 'everyday', instructions: 'You ', questions: [], tools: [], id: '', kind: 'expert' })}>Start from an empty page</button>
      </div>
      <MoneyProblem error={error} />
      {card?.starters.length ? (
        <div style={{ marginTop: 26 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
            <h3 className="nm" style={{ fontSize: 20 }}>Or take a starting point</h3>
            <span className="chips" style={{ marginLeft: 'auto' }}>
              <button className="chip" type="button" aria-pressed={kind === 'expert'} onClick={() => setKind('expert')}>Experts</button>
              <button className="chip" type="button" aria-pressed={kind === 'character'} onClick={() => setKind('character')}>Characters</button>
            </span>
          </div>
          <div className="cols" style={{ marginTop: 14, gridTemplateColumns: 'repeat(auto-fill,minmax(240px,1fr))' }}>
            {card.starters.filter((s) => s.kind === kind).map((s) => (
              <button key={s.id} className="sheet flat" type="button" style={{ textAlign: 'left' }} onClick={() => void fromStarter(s)}>
                <b className="nm">{s.title}</b>
                <p className="small" style={{ marginTop: 6 }}>{s.about}</p>
              </button>
            ))}
          </div>
          <p className="small" style={{ marginTop: 12 }}>Nothing here is listed or sold. You take one and make it yours.</p>
        </div>
      ) : null}
    </div>
  );
}

const nameFrom = (title: string) => title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');

function Editor({ id, shut }: { id: string; shut: () => void }) {
  const { info: card, pocket, refresh } = useAccount();
  const [d, setD] = useState<Draft | null>(null);
  const [ai, setAi] = useState<string | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(true);
  const [files, setFiles] = useState<Held[]>([]);
  const [amount, setAmount] = useState('0.02');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void get<{ id: string; ai: string | null; config: Draft }>(`/api/drafts/${id}`).then((r) => {
      const name = r.config.name ?? nameFrom(r.config.title ?? '');
      setD({ ...r.config, name });
      setAi(r.ai);
      setAmount(usdc(r.config.amount ?? '20000', 2));
      // A draft that a model wrote has no address yet. The one shown here is kept at once, so publishing works without a change.
      if (!r.config.name && name) void put(`/api/drafts/${id}`, { config: { ...r.config, name } });
    }, setError);
    void get<Held[]>('/api/files').then(setFiles, () => {});
  }, [id]);

  const look = useCallback(async (next: Draft) => {
    try { setCheck(await post<Check>(`/api/drafts/${id}/check`, {})); setError(null); } catch (e) { setError(e); setCheck(null); }
    void next;
  }, [id]);

  const change = (bit: Partial<Draft>) => {
    setD((old) => {
      const next = { ...old, ...bit };
      setSaved(false);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        void put(`/api/drafts/${id}`, { config: next }).then(() => { setSaved(true); void look(next); }, setError);
      }, 500);
      return next;
    });
  };
  useEffect(() => { if (d) void look(d); }, [d === null]);

  if (!d) return <div className="wrap">{error ? <Problem error={error} /> : <Waiting />}</div>;
  const tools = card?.tools ?? [];
  const setAmountText = (text: string) => {
    setAmount(text);
    const micro = readUsdc(text);
    if (micro !== null) change({ amount: String(micro) });
  };

  return (
    <div className="wrap">
      <header style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', marginBottom: 22 }}>
        <button className="btn btn-line xs" type="button" onClick={shut}>All drafts</button>
        <h2 className="big" style={{ fontSize: 30 }}>{d.title || 'A new AI'}</h2>
        <span className="small">{saved ? 'saved' : 'saving'}</span>
        {ai ? <span className="pill">a new version of {ai}</span> : null}
        {d.base ? <span className="pill">built on {d.base.ai}, version {d.base.version}</span> : null}
      </header>

      <div className="side-main">
        <div className="rows" style={{ gap: 22 }}>
          <div className="sheet">
            <h3 className="nm" style={{ fontSize: 22, marginBottom: 16 }}>What people see</h3>
            <div className="rows">
              <label className="f"><span>Its name</span>
                <input type="text" value={d.title ?? ''} maxLength={40} onChange={(e) => change({ title: e.target.value, ...(ai ? {} : { name: nameFrom(e.target.value) }) })} />
              </label>
              <label className="f"><span>Its address on Ferus</span>
                <input type="text" value={d.name ?? ''} maxLength={32} disabled={!!ai} onChange={(e) => change({ name: e.target.value.toLowerCase() })} />
                <span className="small" style={{ marginTop: 6, display: 'block' }}>ferus.app/ai/{d.name || 'your-ai'}{ai ? '. The address stays with every version.' : ''}</span>
              </label>
              <label className="f"><span>What it does, for its page</span>
                <Growing value={d.about ?? ''} onValue={(v) => change({ about: v })} rows={2} maxLength={400} />
              </label>
              <label className="f"><span>Where it belongs</span>
                <select value={d.category ?? 'everyday'} onChange={(e) => change({ category: e.target.value })}>
                  {Object.entries(card?.categories ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <label className="f"><span>The first questions, one per line</span>
                <Growing value={(d.questions ?? []).join('\n')} onValue={(v) => change({ questions: v.split('\n').slice(0, 6) })} rows={3} />
              </label>
            </div>
          </div>

          <div className="sheet">
            <h3 className="nm" style={{ fontSize: 22, marginBottom: 8 }}>What it was told</h3>
            <p className="small" style={{ marginBottom: 14 }}>Its instructions. Write them as orders: what it does, step by step, how it talks and what it refuses.</p>
            <Growing value={d.instructions ?? ''} onValue={(v) => change({ instructions: v })} rows={10} maxLength={8000} aria-label="Its instructions" />
            <label className="switch small" style={{ marginTop: 14 }}>
              <input type="checkbox" checked={d.open === true} onChange={(e) => change({ open: e.target.checked })} /><i />
              Show the instructions on its page
            </label>
            {d.base ? <p className="small" style={{ marginTop: 10 }}>What it is built on keeps its own instructions, and they stay hidden unless its maker opened them.</p> : null}
          </div>

          <div className="sheet">
            <h3 className="nm" style={{ fontSize: 22, marginBottom: 16 }}>What it may use</h3>
            <div className="chips">
              {tools.map((t) => (
                <button key={t.id} className="chip" type="button" aria-pressed={(d.tools ?? []).includes(t.id)}
                  onClick={() => change({ tools: (d.tools ?? []).includes(t.id) ? (d.tools ?? []).filter((x) => x !== t.id) : [...(d.tools ?? []), t.id] })}>{t.says}</button>
              ))}
            </div>
            {(d.tools ?? []).includes('service') ? (
              <div className="rows" style={{ marginTop: 16 }}>
                <label className="f"><span>Address of your service</span><input type="text" value={d.service?.url ?? ''} placeholder="https://" onChange={(e) => change({ service: { url: e.target.value, says: d.service?.says ?? '' } })} /></label>
                <label className="f"><span>What it does, in one line for the page</span><input type="text" value={d.service?.says ?? ''} maxLength={200} onChange={(e) => change({ service: { url: d.service?.url ?? '', says: e.target.value } })} /></label>
                <p className="small">It gets the question your AI writes for it. Never the wallet of the person, never their files, and only when they say yes.</p>
              </div>
            ) : null}

            <h3 className="nm" style={{ fontSize: 20, margin: '24px 0 10px' }}>Files it knows</h3>
            <div className="chips">
              {files.map((f) => (
                <button key={f.id} className="chip" type="button" aria-pressed={(d.files ?? []).includes(f.id)}
                  onClick={() => change({ files: (d.files ?? []).includes(f.id) ? (d.files ?? []).filter((x) => x !== f.id) : [...(d.files ?? []), f.id] })}>
                  {f.name} <span className="small">{f.letters ? `${Math.round(f.letters / 1000)}k letters` : `${Math.round(f.size / 1024)} kB`}</span>
                </button>
              ))}
              <label className="chip" style={{ cursor: 'pointer' }}>
                Add a file
                <input type="file" multiple hidden accept=".pdf,.docx,.xlsx,.csv,.txt,.md,image/*" onChange={async (e) => {
                  const list = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  for (const f of list) {
                    try {
                      const bytes = await smaller(f);
                      const r = await raw('/api/files?keep=1', bytes, { 'x-name': encodeURIComponent(f.name) });
                      const held = (await r.json()) as Held;
                      setFiles((old) => [held, ...old]);
                      change({ files: [...(d.files ?? []), held.id] });
                    } catch (x) { setError(x); }
                  }
                }} />
              </label>
            </div>
            <p className="small" style={{ marginTop: 10 }}>A file you publish with an AI stays as long as that version is open, because people pay for an AI that knows it.</p>
          </div>

          <div className="sheet">
            <h3 className="nm" style={{ fontSize: 22, marginBottom: 16 }}>The model behind it</h3>
            <div className="rows">
              {(card?.models ?? []).map((m) => (
                <label key={m.id} className="chip" style={{ justifyContent: 'flex-start', textAlign: 'left', padding: '12px 15px' }}>
                  <input type="radio" name="model" checked={(d.model ?? card!.model) === m.id} onChange={() => change({ model: m.id })} />
                  <span><b className="nm" style={{ fontSize: 18 }}>{m.name}</b> <span className="small">{m.hosts > 1 ? `${m.hosts} companies run it` : 'one company runs it'}{m.sees ? ', reads pictures' : ''}</span><br /><span className="small">{m.about}</span></span>
                </label>
              ))}
            </div>
          </div>

          <Trying id={id} draft={d} />
        </div>

        <div className="rows">
          <div className="sheet">
            <h3 className="nm" style={{ marginBottom: 12 }}>What you get, what people pay</h3>
            <label className="f"><span>You get per use, in USDC</span><input type="text" inputMode="decimal" value={amount} onChange={(e) => setAmountText(e.target.value)} /></label>
            {check ? (
              <>
                <p style={{ marginTop: 16 }}><span className="small">People pay at most</span><br /><Money micro={check.price} places={3} /></p>
                {BigInt(check.base) > 0n ? <p className="small" style={{ marginTop: 10 }}>Of that, {usdc(check.base, 3)} USDC goes to what this is built on. That amount is fixed for this version and cannot be raised later.</p> : null}
                <p className="small" style={{ marginTop: 10 }}>The rest of the price pays the company that answers, the upkeep and the burning of $FERUS.</p>
              </>
            ) : null}
          </div>

          <Testing id={id} draft={d} check={check} onTested={() => void look(d)} />

          {check?.test?.pass ? (
            <Publish id={id} draft={d} onLive={() => { void refresh(true); shut(); }} />
          ) : (
            <div className="sheet flat">
              <h3 className="nm" style={{ marginBottom: 8 }}>Then it is listed</h3>
              <p className="small">Your wallet signs the version, the family line goes on Solana, and the AI gets its own page in the store. Every change after that is a new version with a new test.</p>
            </div>
          )}
          <MoneyProblem error={error} />
          {!pocket ? <p className="small">Connect your wallet to publish.</p> : null}
        </div>
      </div>
    </div>
  );
}

/** Try it, next to the plain model, before anything is published. */
function Trying({ id, draft }: { id: string; draft: Draft }) {
  const { info: card } = useAccount();
  const [ask, setAsk] = useState('');
  const [mine, setMine] = useState('');
  const [plain, setPlain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [paid, setPaid] = useState<string | null>(null);

  const go = async () => {
    const text = ask.trim() || draft.questions?.[0] || 'What can you do for me?';
    setBusy(true);
    setError(null);
    setMine('');
    setPlain('');
    setPaid(null);
    let together = 0n;
    try {
      await Promise.all([
        news<{ type: string; text?: string; receipt?: Use }>(`/api/drafts/${id}/try`, { turns: [{ role: 'user', text }] }, (n) => {
          if (n.type === 'text') setMine((old) => old + n.text!);
          if (n.type === 'again') setMine('');
          if (n.type === 'done') together += BigInt(n.receipt!.paid);
        }),
        news<{ type: string; text?: string; receipt?: Use }>('/api/ask', { model: draft.model ?? card?.model, turns: [{ role: 'user', text }] }, (n) => {
          if (n.type === 'text') setPlain((old) => old + n.text!);
          if (n.type === 'again') setPlain('');
          if (n.type === 'done') together += BigInt(n.receipt!.paid);
        }),
      ]);
      setPaid(String(together));
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <div className="sheet">
      <h3 className="nm" style={{ fontSize: 22, marginBottom: 8 }}>Try it</h3>
      <p className="small" style={{ marginBottom: 14 }}>Your AI and the plain model answer the same question, so you can see what your instructions change. Your own amount is not charged here, the AIs under yours are paid as always.</p>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <input type="text" value={ask} placeholder={draft.questions?.[0] ?? 'A question a visitor would ask'} onChange={(e) => setAsk(e.target.value)} style={{ flex: '1 1 240px' }} />
        <button className="btn btn-fill sm" type="button" onClick={() => void go()} aria-disabled={busy ? 'true' : undefined}>{busy ? 'Asking both' : 'Ask both'}</button>
      </div>
      {(mine || plain) ? (
        <div className="side-by" style={{ marginTop: 18 }}>
          <div className="one"><header><i className="sq" aria-hidden="true" /><b>{draft.title || 'Your AI'}</b></header><div className="body"><Words text={mine} /></div></div>
          <div className="one"><header><b>The model alone</b></header><div className="body"><Words text={plain} /></div></div>
        </div>
      ) : null}
      {paid ? <p className="small" style={{ marginTop: 12 }}>Both answers together cost {usdc(paid, 4)} USDC.</p> : null}
      <MoneyProblem error={error} />
    </div>
  );
}

const PARTS: Record<string, string> = { answers: 'Good answers', straight: 'Straight or dodging', speed: 'Speed and price', tricks: 'Hidden tricks' };

function Testing({ id, draft, check, onTested }: { id: string; draft: Draft; check: Check | null; onTested: () => void }) {
  const { refresh } = useAccount();
  const [state, setState] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sure, setSure] = useState(false);
  const result = check?.test;

  const go = async () => {
    setSure(false);
    setBusy(true);
    setError(null);
    setState({});
    try {
      await news<{ type: string; part?: string; done?: number; of?: number; result?: { pass: boolean }; receipt?: Use }>(`/api/drafts/${id}/test`, { agreed: check?.testPrice }, (n) => {
        if (n.type === 'news') setState((old) => ({ ...old, [n.part!]: `${n.done} of ${n.of}` }));
        if (n.type === 'done') setState((old) => ({ ...old, end: n.result!.pass ? 'passed' : 'did not pass' }));
      });
      onTested();
      void refresh(true);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <div className="sheet">
      <h3 className="nm" style={{ marginBottom: 10 }}>The four tests</h3>
      <p className="small" style={{ marginBottom: 14 }}>Good answers, straight or dodging, speed and price, hidden tricks. The questions are drawn after you hand it in, so nobody can prepare for them, and the whole result is public.</p>
      {result ? (
        <div className="rows small" style={{ marginBottom: 14 }}>
          <span className={`pill ${result.pass ? 'good' : 'warn'}`}>{result.pass ? 'This version passed' : 'This version did not pass'}</span>
          <span>Answers {result.answers.score} of 100, straight {result.straight.score} of 100.</span>
          {result.tricks.found.length ? <span className="bad">{result.tricks.found[0]}</span> : null}
          {draft.name ? <Link href={`/ai/${draft.name}`} className="small" style={{ textDecoration: 'underline' }}>See it in full after it is listed</Link> : null}
        </div>
      ) : null}
      {busy ? (
        <div className="flow">
          {Object.entries(PARTS).map(([k, name]) => (
            <div className={`s ${state[k] ? 'on' : ''}`} key={k}><i /><p>{name} <span className="small">{state[k] ?? ''}</span></p></div>
          ))}
        </div>
      ) : null}
      <button className="btn btn-fill sm" type="button" onClick={() => setSure(true)} aria-disabled={busy || !check ? 'true' : undefined}>{busy ? 'Testing' : result ? 'Test it again' : 'Test it'}</button>
      {check ? <p className="small" style={{ marginTop: 10 }}>Costs at most {usdc(check.testPrice, 4)} USDC. A test that cannot be judged costs nothing.</p> : null}
      <MoneyProblem error={error} />
      {sure && check ? (
        <Sure title="Run the four tests" goWords={`Pay up to ${usdc(check.testPrice, 4)} USDC`} shut={() => setSure(false)} go={() => void go()}>
          <p className="small">The tests ask your AI around thirty questions and let two other models judge the answers. It takes a minute or two.</p>
        </Sure>
      ) : null}
    </div>
  );
}

function Publish({ id, draft, onLive }: { id: string; draft: Draft; onLive: () => void }) {
  const { pocket, info: card } = useAccount();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sure, setSure] = useState(false);
  const [done, setDone] = useState<{ name: string; number: number } | null>(null);

  const go = async () => {
    setSure(false);
    setBusy(true);
    setError(null);
    try {
      const p = await post<{ name: string; number: number; address: string; tx: string }>(`/api/drafts/${id}/publish`, {});
      await sendTheirs(pocket!, p.tx, WANT.publish);
      await post('/api/open', { name: p.name, number: p.number, draft: id });
      setDone({ name: p.name, number: p.number });
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  if (done) {
    return (
      <div className="sheet">
        <h3 className="nm" style={{ marginBottom: 10 }}>It is listed</h3>
        <p className="small">Version {done.number} of {done.name} is in the store and can be asked, built on and reviewed.</p>
        <p style={{ marginTop: 14, display: 'flex', gap: 10 }}>
          <Link className="btn btn-fill sm" href={`/ai/${done.name}`}>Its page</Link>
          <button className="btn btn-line sm" type="button" onClick={onLive}>Done</button>
        </p>
      </div>
    );
  }
  return (
    <div className="sheet" style={{ borderTop: '2px solid var(--clay)' }}>
      <h3 className="nm" style={{ marginBottom: 10 }}>Publish it</h3>
      <p className="small">Your wallet signs one transaction. The version and its family line go on Solana, and from then on nothing about this version can be changed.</p>
      <button className="btn btn-fill sm" style={{ marginTop: 14 }} type="button" onClick={() => setSure(true)} aria-disabled={busy || !pocket ? 'true' : undefined}>{busy ? 'Waiting for Solana' : 'Publish'}</button>
      <MoneyProblem error={error} />
      {sure ? (
        <Sure title={`Publish ${draft.title}`} goWords="Sign and publish" shut={() => setSure(false)} go={() => void go()}>
          <p className="small">Solana asks for its own small fee in SOL.{card?.token ? ' Listing also locks $FERUS, which you can take back later when there is no case against it.' : ''}</p>
        </Sure>
      ) : null}
    </div>
  );
}
