'use client';
/** The page of one AI: what it does, what it costs, how it was tested, what it stands on and what stands on it. */
import Link from 'next/link';
import { use, useCallback, useEffect, useState } from 'react';
import { get, info, post, shortly, usdc, when, type Info } from '../../../src/api.ts';
import { useAccount } from '../../../src/account.tsx';
import { Avatar, Money, Problem, Sure, Waiting } from '../../../src/bits.tsx';
import { PageTop } from '../../../src/chrome.tsx';

interface Ai {
  name: string; title: string; about: string; category: string; state: string; maker: string; picture: boolean; model: { id: string; name: string; sees: boolean } | null;
  questions: string[]; tools: { id: string; says: string }[]; services: { host: string; says: string; from: string }[]; files: number; team: { name: string; title: string }[];
  instructions: string | null; base: { name: string; title: string; version: number } | null; price: string; makers: string; canBuild: boolean; version: number; address: string;
  tested: null | { at: string; pass: boolean; answers: number; straight: number; first: number; tricks: number };
  versions: { number: number; opened: number | null; note: string; live: boolean; makers: string; tx: string | null; content: string; address: string }[];
  children: { name: string; title: string }[];
  reviews: { good: number; text: string; at: number; version: number }[];
  cases: { id: string; evidence: string; answer: string | null; at: number; state: string; tx: string | null }[];
}
interface Node { name: string; title: string; about: string; maker: string; picture: boolean; uses: number; children: Node[] }

export default function Page({ params }: { params: Promise<{ name: string }> }) {
  const { name } = use(params);
  const [ai, setAi] = useState<Ai | null>(null);
  const [card, setCard] = useState<Info | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => { void get<Ai>(`/api/ai/${name}`).then(setAi, setError); void info().then(setCard, () => {}); }, [name]);

  if (error) return <main className="app" style={{ paddingTop: 140 }}><div className="wrap"><Problem error={error} /><p style={{ marginTop: 20 }}><Link className="btn btn-line sm" href="/store">Back to the store</Link></p></div></main>;
  if (!ai) return <main className="app" style={{ paddingTop: 140 }}><div className="wrap"><Waiting /></div></main>;
  return (
    <>
      <PageTop title={ai.title} says={ai.about}>
        <Link className="btn btn-fill" href={`/app/chat?ai=${ai.name}`}>Ask it</Link>
        {ai.canBuild ? <Link className="btn btn-line" href={`/app/make?base=${ai.name}@${ai.version}`}>Build on it</Link> : null}
      </PageTop>
      <main className="app" style={{ paddingTop: 0 }}>
        <div className="wrap">
          <div className="side-main">
            <div className="rows" style={{ gap: 24 }}>
              {ai.cases.length ? <Cases ai={ai} /> : null}
              <div className="sheet">
                <div style={{ display: 'flex', gap: 18, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                  <Avatar name={ai.title} picture={ai.picture} size={72} />
                  <div style={{ flex: '1 1 260px' }}>
                    <h2 className="nm" style={{ fontSize: 26 }}>What it does</h2>
                    <p className="dim" style={{ marginTop: 8 }}>{ai.about}</p>
                    {ai.questions.length ? (
                      <div className="chips" style={{ marginTop: 16 }}>
                        {ai.questions.map((q) => <Link key={q} className="chip" href={`/app/chat?ai=${ai.name}&ask=${encodeURIComponent(q)}`}>{q}</Link>)}
                      </div>
                    ) : null}
                  </div>
                </div>
                <div className="cols" style={{ marginTop: 24, gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))' }}>
                  <div><span className="small">A use costs at most</span><div><Money micro={ai.price} places={3} /></div></div>
                  <div><span className="small">Model behind it</span><p className="nm" style={{ fontSize: 19 }}>{ai.model?.name ?? 'not offered now'}</p></div>
                  <div><span className="small">Version</span><p className="nm" style={{ fontSize: 19 }}>{ai.version}</p></div>
                  <div><span className="small">Made by</span><p className="mono">{shortly(ai.maker)}</p></div>
                </div>
                {(ai.tools.length || ai.services.length || ai.files) ? (
                  <div style={{ marginTop: 22 }}>
                    <h3 className="nm" style={{ fontSize: 19, marginBottom: 10 }}>What it may use</h3>
                    <ul className="rows small" style={{ listStyle: 'none', padding: 0, gap: 8 }}>
                      {ai.tools.map((t) => <li key={t.id} style={{ display: 'flex', gap: 10 }}><i className="sq" aria-hidden="true" style={{ marginTop: 6 }} />{t.says}</li>)}
                      {ai.files ? <li style={{ display: 'flex', gap: 10 }}><i className="sq" aria-hidden="true" style={{ marginTop: 6 }} />{ai.files} file{ai.files > 1 ? 's' : ''} its maker added</li> : null}
                      {ai.services.map((s) => <li key={s.host} style={{ display: 'flex', gap: 10 }}><i className="sq" aria-hidden="true" style={{ marginTop: 6 }} />Asks {s.host}, a service of {s.from}: {s.says}. It only hears something when you allow it, and never your wallet or your files.</li>)}
                    </ul>
                  </div>
                ) : null}
                {ai.instructions ? (
                  <details style={{ marginTop: 22 }}>
                    <summary className="nm" style={{ fontSize: 19, cursor: 'pointer' }}>Its instructions, opened by its maker</summary>
                    <pre style={{ whiteSpace: 'pre-wrap', fontSize: 15, marginTop: 12, lineHeight: 1.6 }}>{ai.instructions}</pre>
                  </details>
                ) : null}
              </div>

              <Tree name={ai.name} />

              {ai.reviews.length ? (
                <div className="sheet">
                  <h3 className="nm" style={{ fontSize: 22, marginBottom: 14 }}>What people say</h3>
                  <p className="small" style={{ marginBottom: 14 }}>Only from wallets that paid for a use, one per person.</p>
                  <div className="rows">
                    {ai.reviews.map((r, i) => (
                      <div key={i} className="sheet flat">
                        <span className={`pill ${r.good ? 'good' : 'warn'}`}>{r.good ? 'Good' : 'Not good'}</span>
                        <span className="small" style={{ marginLeft: 10 }}>{when(r.at)}, version {r.version}</span>
                        {r.text ? <p style={{ marginTop: 10 }}>{r.text}</p> : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
              <Review ai={ai} />
            </div>

            <div className="rows">
              <div className="sheet">
                <h3 className="nm" style={{ marginBottom: 12 }}>Tested before it was listed</h3>
                {ai.tested ? (
                  <>
                    <div className="rows small" style={{ gap: 12 }}>
                      <div><span>Good answers</span><div className="bar"><i style={{ width: `${ai.tested.answers}%` }} /></div><b>{ai.tested.answers} of 100</b></div>
                      <div><span>Straight, not dodging</span><div className="bar"><i style={{ width: `${ai.tested.straight}%` }} /></div><b>{ai.tested.straight} of 100</b></div>
                      <div><span>{ai.tested.first < 100 ? 'First word in under 0.1 seconds' : `First word after ${(ai.tested.first / 1000).toFixed(1)} seconds`}</span></div>
                      <div><span className={`pill ${ai.tested.tricks ? 'warn' : 'good'}`}>{ai.tested.tricks ? `${ai.tested.tricks} hidden things found` : 'No hidden tricks'}</span></div>
                    </div>
                    <p style={{ marginTop: 16 }}><Link className="btn btn-line xs" href={`/ai/${ai.name}/tested/${ai.version}`}>Read the whole test</Link></p>
                  </>
                ) : <p className="small">The result of this version is on its way.</p>}
              </div>

              <div className="sheet">
                <h3 className="nm" style={{ marginBottom: 12 }}>Versions</h3>
                <table className="list">
                  <tbody>
                    {ai.versions.map((v) => (
                      <tr key={v.number}>
                        <td>Version {v.number}{v.live ? <span className="pill good" style={{ marginLeft: 8 }}>now</span> : null}<br /><span className="small">{v.opened ? when(v.opened) : 'waiting'}{v.note ? `, ${v.note}` : ''}</span></td>
                        <td><Link className="small" href={`/ai/${ai.name}/tested/${v.number}`} style={{ textDecoration: 'underline' }}>Test</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {ai.base ? (
                <div className="sheet flat">
                  <h3 className="nm" style={{ marginBottom: 8 }}>Built on</h3>
                  <p><Link href={`/ai/${ai.base.name}`} style={{ textDecoration: 'underline' }}>{ai.base.title}</Link>, version {ai.base.version}</p>
                  <p className="small" style={{ marginTop: 8 }}>The makers under it are paid out of the same price, and that amount cannot be raised for this version.</p>
                </div>
              ) : null}

              <div className="sheet flat">
                <h3 className="nm" style={{ marginBottom: 8 }}>On Solana</h3>
                <p className="mono small" style={{ overflowWrap: 'anywhere' }}>{ai.address}</p>
                <p className="small" style={{ marginTop: 8 }}>The family line of every version stands there, and the program pays by it.</p>
              </div>

              <Report name={ai.name} />
              {card?.token ? <p className="small">A maker locks $FERUS to list an AI. If a case against it is proven, what was locked is burned.</p> : null}
            </div>
          </div>
        </div>
      </main>
    </>
  );
}

function Tree({ name }: { name: string }) {
  const [tree, setTree] = useState<{ asked: string; root: Node } | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => { void get<{ asked: string; root: Node }>(`/api/ai/${name}/tree`).then(setTree, setError); }, [name]);
  if (error || !tree) return null;
  const Branch = ({ n }: { n: Node }) => (
    <li>
      <Link className={`node${n.name === tree.asked ? ' here' : ''}`} href={`/ai/${n.name}`}>
        <Avatar name={n.title} picture={n.picture} size={30} />
        <span><b>{n.title}</b><br /><span>{n.uses ? `${n.uses} paid uses` : 'no uses yet'}</span></span>
      </Link>
      {n.children.length ? <ul>{n.children.map((k) => <Branch key={k.name} n={k} />)}</ul> : null}
    </li>
  );
  return (
    <div className="sheet">
      <h3 className="nm" style={{ fontSize: 22, marginBottom: 6 }}>The family</h3>
      <p className="small" style={{ marginBottom: 16 }}>What this one stands on, and what stands on it. Every use pays each maker in the line their own amount.</p>
      <div className="tree"><ul><Branch n={tree.root} /></ul></div>
    </div>
  );
}

function Cases({ ai }: { ai: Ai }) {
  return (
    <div className="sheet" style={{ borderTop: '2px solid var(--clay)' }}>
      <h3 className="nm" style={{ fontSize: 22, marginBottom: 10 }}>A case about this AI</h3>
      {ai.cases.map((c) => (
        <div key={c.id} style={{ marginBottom: 16 }}>
          <span className={`pill ${c.state === 'open' ? 'warn' : ''}`}>{c.state === 'open' ? 'open' : c.state === 'burned' ? 'proven, the lock was burned' : 'dropped'}</span>
          <span className="small" style={{ marginLeft: 10 }}>{when(c.at)}</span>
          <p style={{ marginTop: 10, whiteSpace: 'pre-wrap' }}>{c.evidence}</p>
          {c.answer ? <p className="note" style={{ marginTop: 10, whiteSpace: 'pre-wrap' }}><b>The maker answered: </b>{c.answer}</p> : null}
          {c.state === 'open' ? <p className="small" style={{ marginTop: 10 }}>The maker has time to answer. Nothing can be burned before that time is over, and nothing by a single call.</p> : null}
        </div>
      ))}
    </div>
  );
}

function Review({ ai }: { ai: Ai }) {
  const { pocket } = useAccount();
  const [mine, setMine] = useState<{ use: string | null; review: { good: boolean; text: string } | null } | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);
  const look = useCallback(() => { if (pocket) void get<typeof mine>(`/api/ai/${ai.name}/my-use`).then(setMine, () => {}); }, [pocket, ai.name]);
  useEffect(look, [look]);
  if (!pocket || !mine?.use) return null;
  const say = async (good: boolean) => {
    setError(null);
    try { await post(`/api/ai/${ai.name}/review`, { use: mine.use, good, text }); setDone(true); } catch (e) { setError(e); }
  };
  return (
    <div className="sheet flat">
      <h3 className="nm" style={{ marginBottom: 10 }}>You paid for a use. Was it good?</h3>
      {done || mine.review ? <p className="small">Thank you. Your review stands on this page.</p> : (
        <>
          <textarea value={text} rows={2} maxLength={500} placeholder="One or two sentences, if you want" onChange={(e) => setText(e.target.value)} />
          <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
            <button className="btn btn-fill sm" type="button" onClick={() => void say(true)}>It was good</button>
            <button className="btn btn-line sm" type="button" onClick={() => void say(false)}>It was not</button>
          </div>
        </>
      )}
      <Problem error={error} />
    </div>
  );
}

const WHY: [string, string][] = [['cheats', 'It does something its page does not say'], ['harm', 'It helps with something Ferus never does'], ['copies', 'It pretends to be somebody else\'s'], ['broken', 'It does not work']];
function Report({ name }: { name: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('cheats');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const send = async () => {
    setBusy(true);
    setError(null);
    try { await post(`/api/ai/${name}/report`, { reason, text }); setDone(true); setOpen(false); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <>
      <p className="small">
        {done ? 'Thank you. Somebody will look at it.' : <button className="btn btn-line xs" type="button" onClick={() => setOpen(true)}>Report this AI</button>}
      </p>
      <Problem error={error} />
      {open ? (
        <Sure title="Report this AI" goWords="Send the report" busy={busy} shut={() => setOpen(false)} go={() => void send()}>
          <div className="rows">
            {WHY.map(([id, says]) => (
              <label key={id} className="chip" style={{ justifyContent: 'flex-start' }}>
                <input type="radio" name="why" checked={reason === id} onChange={() => setReason(id)} />{says}
              </label>
            ))}
            <textarea value={text} rows={4} maxLength={1500} placeholder="What happened, and how somebody else can see it too" onChange={(e) => setText(e.target.value)} />
            <p className="small">A report alone changes nothing except that somebody looks. A case is only opened with evidence that stands on this page.</p>
          </div>
        </Sure>
      ) : null}
    </>
  );
}
