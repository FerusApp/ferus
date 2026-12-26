'use client';
/** Bounties: a prize for the first AI that passes a set of questions, with some of them kept back. It is approved, not locked. */
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { get, post, usdc, readUsdc, shortly, when, day } from '../../../src/api.ts';
import { useAccount } from '../../../src/account.tsx';
import { Empty, Growing, Money, Problem, Sure, Waiting } from '../../../src/bits.tsx';
import { MoneyProblem, NoUsdc } from '../../../src/limit.tsx';
import { chainLink } from '../../../src/links.ts';
import { WANT } from '../../../src/wallet.ts';

interface Short { address: string; title: string; wish: string; amount: string; deadline: number; covered: boolean; wallet: string; state: 'open' | 'won' | 'unpaid' | 'paid' | 'ended'; questions: number; entries: number; winner: { name: string; title: string } | null }
interface Line { ask?: string; must?: string; good: boolean; why?: string; answer?: string; hidden: boolean }
interface Full {
  address: string; wallet: string; amount: string; deadline: number; state: Short['state'];
  /** Read from Solana when the page was asked for. Null when Solana did not answer. */
  covered: boolean | null; made: number; won: number | null; tx: string | null;
  winner: { name: string; title: string } | null;
  spec: { title: string; wish: string; cases: { ask: string; must: string; hidden: boolean }[]; kept: number };
  entries: { ai: string; title: string; version: number; state: 'passed' | 'failed' | 'refused'; at: number; lines: Line[] }[];
}
interface Mine { name: string; title: string; state: string; version: number | null }

const stateOf = (b: { state: Short['state']; covered: boolean | null }): [string, string] =>
  b.state === 'open' ? (b.covered === false ? ['warn', 'not covered right now'] : ['good', 'open'])
    : b.state === 'won' ? ['', 'has a winner'] : b.state === 'unpaid' ? ['warn', 'won and not paid'] : b.state === 'paid' ? ['good', 'paid'] : ['', 'over, nobody passed'];

export default function Page() {
  const { me, info: card } = useAccount();
  const [list, setList] = useState<Short[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [offer, setOffer] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    try { setList(await get<Short[]>('/api/bounties')); setError(null); } catch (e) { setError(e); setList((l) => l ?? []); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // A link can lead straight to one of them.
  useEffect(() => { const at = new URLSearchParams(location.search).get('at'); if (at && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(at)) setOpen(at); }, []);

  if (offer) return <Offer shut={() => { setOffer(false); void load(); }} />;
  if (open) return <OneFull address={open} back={() => { history.replaceState(null, '', '/app/bounties'); setOpen(null); void load(); }} />;
  if (list === null) return <div className="wrap"><Waiting /></div>;
  const wait = card ? Math.round(card.waits.bounty / 3600) : null;
  return (
    <div className="wrap">
      <header style={{ display: 'flex', gap: 16, alignItems: 'baseline', flexWrap: 'wrap', marginBottom: 24 }}>
        <h2 className="big" style={{ fontSize: 30 }}>Bounties</h2>
        <p className="dim" style={{ flex: '1 1 300px' }}>A prize for the first AI that answers every question well enough. Some questions stay hidden until there is a winner, so nobody can write for the test.</p>
        {me ? <button className="btn btn-fill sm" type="button" onClick={() => setOffer(true)}>Offer a bounty</button> : null}
      </header>
      <Problem error={error} onAgain={() => void load()} />
      {!list.length ? (
        <Empty title="No bounty yet">
          <p>Set a prize on a question you cannot get answered well. Any maker may send an AI of theirs at it, and the first one that passes every question gets the prize.</p>
          {me ? <button className="btn btn-fill" type="button" onClick={() => setOffer(true)}>Offer the first one</button> : null}
        </Empty>
      ) : null}
      <div className="cols">
        {list.map((b) => (
          <button key={b.address} className="card" type="button" onClick={() => setOpen(b.address)} style={{ textAlign: 'left' }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'baseline' }}>
              <strong style={{ fontSize: 20 }}>{usdc(b.amount)} USDC</strong>
              <span className={`pill ${stateOf(b)[0]}`}>{stateOf(b)[1]}</span>
            </div>
            <h3 className="nm" style={{ fontSize: 20, marginTop: 10 }}>{b.title}</h3>
            <p className="dim small" style={{ marginTop: 8 }}>{b.wish.slice(0, 180)}{b.wish.length > 180 ? '…' : ''}</p>
            <p className="small" style={{ marginTop: 12 }}>
              {b.questions} {b.questions === 1 ? 'question' : 'questions'} in the open, {b.entries} {b.entries === 1 ? 'try' : 'tries'} so far
              {b.state === 'open' ? `, open until ${day(b.deadline)}` : b.winner ? `, won by ${b.winner.title}` : ''}
            </p>
          </button>
        ))}
      </div>
      {list.length ? (
        <div className="sheet flat" style={{ marginTop: 26 }}>
          <h3 className="nm" style={{ marginBottom: 8 }}>A prize is approved, not locked</h3>
          <p className="small">
            The prize stays in the wallet of the person who set it. They have approved it, and Ferus reads from Solana whether it is still in that wallet and still approved. While it is not, no new tries are taken. If it is missing when the winner is due, the bounty stands here as won and not paid, and that wallet cannot set another one until it is. {wait ? `A winner is paid ${wait === 1 ? 'one hour' : `${wait} hours`} after it passed. Inside that time a win that does not hold up can be turned down by the account that looks after the program, and then the bounty is open again.` : ''}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function OneFull({ address, back }: { address: string; back: () => void }) {
  const { me, sign, refresh, info: card } = useAccount();
  const [b, setB] = useState<Full | null>(null);
  const [mine, setMine] = useState<Mine[]>([]);
  const [pick, setPick] = useState('');
  const [price, setPrice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    try { setB(await get<Full>(`/api/bounties/${address}`)); } catch (e) { setError(e); }
  }, [address]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (me) void get<{ ais: Mine[] }>('/api/maker').then((r) => setMine(r.ais.filter((a) => a.state === 'listed')), () => {}); }, [me]);
  useEffect(() => {
    setPrice(null);
    if (!pick) return;
    void post<{ shown: string }>(`/api/bounties/${address}/price`, { ai: pick }).then((r) => setPrice(r.shown), (e: unknown) => setError(e));
  }, [pick, address]);

  if (!b) return <div className="wrap">{error ? <Problem error={error} /> : <Waiting />}</div>;
  const ours = me?.wallet === b.wallet;
  const enter = async () => {
    setSure(false);
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ won: boolean }>(`/api/bounties/${address}/enter`, { ai: pick, agreed: price });
      setSaid(r.won ? 'Every question passed. Your AI is the winner. The prize is paid straight to your wallet when the waiting time is over, if it is still in the wallet that set it.' : 'Not every answer was good enough this time. The tries are written down below.');
      void refresh(true);
      await load();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const act = async (go: () => Promise<unknown>) => { setBusy(true); setError(null); try { await go(); await load(); } catch (e) { setError(e); } finally { setBusy(false); } };
  const cover = () => act(() => sign(`/api/bounties/${address}/cover`, {}, WANT.cover(address)));
  const pay = () => act(() => sign(`/api/bounties/${address}/pay`, {}, WANT.payPrize(address)));
  const live = b.state === 'open' || b.state === 'won' || b.state === 'unpaid';
  return (
    <div className="wrap">
      <header style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', marginBottom: 20 }}>
        <button className="btn btn-line xs" type="button" onClick={back}>All bounties</button>
        <h2 className="big" style={{ fontSize: 30 }}>{b.spec.title}</h2>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}><span className={`pill ${stateOf(b)[0]}`}>{stateOf(b)[1]}</span><Money micro={b.amount} /></span>
      </header>
      <div className="side-main">
        <div className="rows" style={{ gap: 22 }}>
          <div className="sheet">
            <h3 className="nm" style={{ fontSize: 20, marginBottom: 10 }}>What is wanted</h3>
            <p className="dim" style={{ whiteSpace: 'pre-wrap' }}>{b.spec.wish}</p>
          </div>
          <div className="sheet">
            <h3 className="nm" style={{ fontSize: 20, marginBottom: 12 }}>The questions</h3>
            <ol className="rows" style={{ paddingLeft: 20, gap: 14, margin: 0 }}>
              {b.spec.cases.map((c, i) => (
                <li key={i}>
                  <p>{c.ask}</p>
                  <p className="small dim" style={{ marginTop: 4 }}>A good answer {c.must}</p>
                </li>
              ))}
            </ol>
            {b.spec.kept ? <p className="note" style={{ marginTop: 14 }}>{b.spec.kept} more {b.spec.kept === 1 ? 'question is' : 'questions are'} kept back and shown when there is a winner. An AI has to pass those as well.</p> : null}
          </div>
          <div className="sheet">
            <h3 className="nm" style={{ fontSize: 20, marginBottom: 12 }}>The tries</h3>
            {!b.entries.length ? <p className="small">Nobody has tried yet.</p> : null}
            <div className="rows">
              {b.entries.map((x, k) => (
                <div className="sheet flat" key={k}>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'baseline', flexWrap: 'wrap' }}>
                    <Link href={`/ai/${x.ai}`} className="nm" style={{ fontSize: 18, textDecoration: 'underline' }}>{x.title}</Link>
                    <span className="small">version {x.version}</span>
                    <span className={`pill ${x.state === 'passed' ? 'good' : 'warn'}`}>{x.state === 'passed' ? 'passed' : x.state === 'refused' ? 'the winner was refused' : 'no pass'}</span>
                    <span className="small" style={{ marginLeft: 'auto' }}>{when(x.at)}</span>
                  </div>
                  <ul className="rows small" style={{ listStyle: 'none', padding: 0, gap: 6, marginTop: 10 }}>
                    {x.lines.map((l, i) => (
                      <li key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                        <span className={`pill ${l.good ? 'good' : 'warn'}`} style={{ flex: 'none' }}>{l.good ? 'good' : 'no'}</span>
                        <span>{l.ask ?? 'A question that is still kept back'}{l.why ? <><br /><span className="dim">{l.why}</span></> : null}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
          <MoneyProblem error={error} />
        </div>

        <div className="rows">
          <div className="sheet">
            <h3 className="nm" style={{ marginBottom: 10 }}>{b.state === 'open' ? 'Send an AI at it' : 'How it ended'}</h3>
            {b.state !== 'open' ? (
              <p className="small">
                {b.winner ? <>Won by <Link href={`/ai/${b.winner.name}`} style={{ textDecoration: 'underline' }}>{b.winner.title}</Link>{b.state === 'paid' ? ', and the prize is paid.' : b.state === 'unpaid' ? '. The prize is not paid yet, because the wallet that set it is short or took its approval back.' : ', the waiting time is running.'}</> : 'The time ran out and nobody passed. Nothing was taken from anybody.'}
                {b.state === 'paid' && b.tx && b.tx !== 'done' ? <><br /><a href={chainLink(b.tx, card?.local)} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>The payment on Solana</a></> : null}
              </p>
            ) : b.covered === false ? (
              <p className="small">The prize is not covered right now, so no new tries are taken. It goes on as soon as the prize is in the wallet and approved again.</p>
            ) : mine.length ? (
              <>
                <select aria-label="Which of your AIs" value={pick} onChange={(e) => setPick(e.target.value)}>
                  <option value="">Pick one of yours</option>
                  {mine.map((m) => <option key={m.name} value={m.name}>{m.title}</option>)}
                </select>
                {price ? <p className="small" style={{ marginTop: 12 }}>Running the questions costs up to {usdc(price, 4)} USDC, within your limit. That is for the answers and for the reading, whether it passes or not.</p> : null}
                <button className="btn btn-fill sm" style={{ marginTop: 14, width: '100%' }} type="button" aria-disabled={!price || busy ? 'true' : undefined} onClick={() => setSure(true)}>{busy ? 'Answering the questions' : 'Enter it'}</button>
                <p className="small" style={{ marginTop: 10 }}>Each version of an AI may try once. Change it, publish the new version and it can try again.</p>
              </>
            ) : (
              <p className="small">Only a listed AI can take part. <Link href="/app/make" style={{ textDecoration: 'underline' }}>Build one</Link> and publish it, then send it at this bounty.</p>
            )}
            {said ? <p className="note" style={{ marginTop: 14 }}>{said}</p> : null}
          </div>
          <div className="sheet flat">
            <h3 className="nm" style={{ marginBottom: 10 }}>Where the prize is</h3>
            {live ? (
              <p className={`note ${b.covered === false ? 'bad' : ''}`}>{b.covered === null ? 'Solana did not answer just now, so this cannot be said.' : b.covered ? 'The prize is in the wallet and approved.' : 'The prize is not covered right now.'}</p>
            ) : null}
            <p className="small" style={{ marginTop: 10 }}>
              {live ? <>Read from Solana just now, in the wallet <span className="mono">{shortly(b.wallet)}</span>. The prize is approved, not locked: whoever set it can still empty the wallet or take the approval back, and then it says so here.</>
                : <>Set by the wallet <span className="mono">{shortly(b.wallet)}</span>.</>}
            </p>
            {b.state === 'open' || b.deadline * 1000 < Date.now() ? <p className="small" style={{ marginTop: 8 }}>{b.state === 'open' ? 'Open until' : 'It was open until'} {day(b.deadline)}.</p> : null}
            {ours && b.state === 'unpaid' ? <>
              <p className="small" style={{ marginTop: 12 }}>This one is yours. An AI passed, and the prize is still owed. Until it is paid this wallet cannot set another bounty.</p>
              <button className="btn btn-fill sm" style={{ marginTop: 12, width: '100%' }} type="button" aria-disabled={busy ? 'true' : undefined} onClick={() => void pay()}>{busy ? 'Waiting for Solana' : `Pay ${usdc(b.amount)} USDC`}</button>
            </> : null}
            {ours && b.covered === false && b.state !== 'unpaid' && live ? <>
              <p className="small" style={{ marginTop: 12 }}>This one is yours. Put the prize in your wallet and approve it again, and the bounty goes on.</p>
              <button className="btn btn-fill sm" style={{ marginTop: 12, width: '100%' }} type="button" aria-disabled={busy ? 'true' : undefined} onClick={() => void cover()}>{busy ? 'Waiting for Solana' : 'Approve the prize again'}</button>
            </> : null}
            {ours && b.covered && b.state === 'open' ? <p className="small" style={{ marginTop: 8 }}>This one is yours. Keep {usdc(b.amount)} USDC in your wallet until it is won or the time is up.</p> : null}
          </div>
        </div>
      </div>
      {sure && price ? (
        <Sure title="Enter this AI" goWords={`Pay up to ${usdc(price, 4)} USDC`} shut={() => setSure(false)} go={() => void enter()}>
          <p className="small">Your AI answers every question, the open ones and the ones kept back, and two models read the answers. You pay for that run even if it does not pass.</p>
        </Sure>
      ) : null}
    </div>
  );
}

/** Setting a bounty: what you want, the questions, and how long it stands. */
function Offer({ shut }: { shut: () => void }) {
  const { me, pocket, refresh, sign } = useAccount();
  const [title, setTitle] = useState('');
  const [wish, setWish] = useState('');
  const [cases, setCases] = useState([{ ask: '', must: '', hidden: false }]);
  const [amount, setAmount] = useState('10');
  const [days, setDays] = useState(14);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const micro = readUsdc(amount);
  const open = cases.filter((c) => !c.hidden && c.ask.trim().length > 2).length;

  const order = async () => {
    setSure(false);
    setBusy(true);
    setError(null);
    try {
      const r = await sign<{ address: string; tx: string }>('/api/bounties/order', { bounty: { title, wish, cases }, amount: String(micro), days }, WANT.prize(micro!));
      await post('/api/bounties/landed', { address: r.address });
      void refresh(true);
      shut();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const change = (i: number, bit: Partial<{ ask: string; must: string; hidden: boolean }>) => setCases((old) => old.map((c, k) => (k === i ? { ...c, ...bit } : c)));
  return (
    <div className="wrap">
      <header style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', marginBottom: 22 }}>
        <button className="btn btn-line xs" type="button" onClick={shut}>All bounties</button>
        <h2 className="big" style={{ fontSize: 30 }}>Offer a bounty</h2>
      </header>
      <div className="side-main">
        <div className="rows" style={{ gap: 22 }}>
          <div className="sheet">
            <h3 className="nm" style={{ fontSize: 20, marginBottom: 14 }}>What you are looking for</h3>
            <div className="rows">
              <label className="f"><span>A short title</span><input type="text" value={title} maxLength={80} placeholder="An AI that reads German leases" onChange={(e) => setTitle(e.target.value)} /></label>
              <label className="f"><span>What a good AI for this would do</span>
                <Growing value={wish} onValue={setWish} rows={5} maxLength={2000} placeholder="I need an AI that answers questions about rental contracts in plain language and never invents a paragraph number." />
              </label>
            </div>
          </div>
          <div className="sheet">
            <h3 className="nm" style={{ fontSize: 20, marginBottom: 8 }}>The questions it has to pass</h3>
            <p className="small" style={{ marginBottom: 14 }}>Every question is answered by the AI and read by two models that have to agree. Keep some of them back and nobody can build for the test alone. At least one has to be in the open.</p>
            <div className="rows">
              {cases.map((c, i) => (
                <div className="sheet flat" key={i} style={{ display: 'grid', gap: 10 }}>
                  <Growing value={c.ask} onValue={(v) => change(i, { ask: v })} rows={2} maxLength={600} placeholder="The question" aria-label={`Question ${i + 1}`} />
                  <Growing value={c.must} onValue={(v) => change(i, { must: v })} rows={2} maxLength={400} placeholder="names the paragraph and says what it means in one sentence" aria-label={`What a good answer has to do, question ${i + 1}`} />
                  <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                    <label className="switch small"><input type="checkbox" checked={c.hidden} onChange={(e) => change(i, { hidden: e.target.checked })} /><i />Keep this one back</label>
                    {cases.length > 1 ? <button className="btn btn-line xs" type="button" onClick={() => setCases((old) => old.filter((_, k) => k !== i))}>Take away</button> : null}
                  </div>
                </div>
              ))}
              {cases.length < 8 ? <button className="btn btn-line sm" type="button" onClick={() => setCases((old) => [...old, { ask: '', must: '', hidden: old.length > 0 }])}>One more question</button> : null}
            </div>
          </div>
          <MoneyProblem error={error} />
        </div>
        <div className="rows">
          <div className="sheet">
            <h3 className="nm" style={{ marginBottom: 12 }}>The prize</h3>
            <label className="f"><span>What the winner gets, in USDC</span><input type="text" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <label className="f" style={{ marginTop: 14 }}><span>How many days it stands</span><input type="number" value={days} min={1} max={90} onChange={(e) => setDays(Math.max(1, Math.min(90, Number(e.target.value))))} /></label>
            <p className="small" style={{ marginTop: 12 }}>You approve the prize and it stays in your wallet. Keep it there: everybody can see whether it is covered, and no tries are taken while it is not. It is paid from your wallet straight to the winner. When nobody passes, nothing is taken.</p>
            <button className="btn btn-fill sm" style={{ marginTop: 16, width: '100%' }} type="button" aria-disabled={busy || !micro || micro < 1_000_000n || !open || !pocket ? 'true' : undefined} onClick={() => setSure(true)}>
              {busy ? 'Waiting for Solana' : 'Approve the prize'}
            </button>
            <p className="small" style={{ marginTop: 10 }}>One USDC is the smallest bounty.{me ? ` There are ${usdc(me.usdc.amount)} USDC in your wallet.` : ''}</p>
            <div style={{ marginTop: 12 }}><NoUsdc /></div>
          </div>
        </div>
      </div>
      {sure && micro ? (
        <Sure title="Approve the prize" goWords={`Approve ${usdc(micro)} USDC`} shut={() => setSure(false)} go={() => void order()}>
          <p className="small">Your wallet signs once and the prize stays in it. If an AI passes and nobody turns the win down in the waiting time, it goes from your wallet to the winner. A prize that was won is owed, also when you end the approval.</p>
        </Sure>
      ) : null}
    </div>
  );
}
