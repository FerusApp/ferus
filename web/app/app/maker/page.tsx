'use client';
/** What your AIs did and what was paid to your wallet for them, with the transactions to look at. */
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { get, post, some, usdc, when } from '../../../src/api.ts';
import { Ready, useAccount } from '../../../src/account.tsx';
import { Avatar, Empty, Money, Problem, Sure, Waiting } from '../../../src/bits.tsx';
import { chainLink } from '../../../src/links.ts';
import { sendTheirs, WANT } from '../../../src/wallet.ts';

interface Mine {
  total: string; missed: string; coming: string; usdc: { exists: boolean; sound: boolean; amount: string };
  payments: { tx: string; at: number; amount: string; uses: number; whole: boolean; kind: string; ais: string[] }[];
  prizes: { address: string; title: string; amount: string; state: string; covered: boolean; ai: string; aiTitle: string; won: boolean }[];
  days: { day: number; uses: number; earned: string }[];
  from: { name: string; title: string; uses: number; earned: string; own: boolean }[];
  ais: { name: string; title: string; state: string; picture: boolean; version: number | null; amount: string; price: string | null; base: string | null; children: number; uses: number; earned: string; through: number; waiting: number[]; cases: number }[];
}

export default function Page() {
  return <Ready what="Your AIs belong to your wallet, and what they earn is paid straight into it."><Maker /></Ready>;
}

function Maker() {
  const { info: card } = useAccount();
  const [mine, setMine] = useState<Mine | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    try { setMine(await get<Mine>('/api/maker')); } catch (e) { setError(e); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!mine) return <div className="wrap">{error ? <Problem error={error} /> : <Waiting />}</div>;
  if (!mine.ais.length) {
    return (
      <div className="wrap">
        <Empty title="Nothing of yours is listed yet">
          <p>You are paid each time your AI is used, and each time somebody uses an AI built on yours. The family line stands on Solana, and the program pays it from the wallet of the person who asked straight into yours.</p>
          <Link className="btn btn-fill" href="/app/make">Make one</Link>
        </Empty>
      </div>
    );
  }
  const most = Math.max(1, ...mine.days.map((d) => d.uses));
  return (
    <div className="wrap">
      <div className="side-main">
        <div className="rows" style={{ gap: 24 }}>
          <div className="sheet">
            <h2 className="big" style={{ marginBottom: 18 }}>The last 30 days</h2>
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 150 }} role="img" aria-label={`Uses a day over 30 days, ${mine.days.reduce((s, d) => s + d.uses, 0)} together`}>
              {mine.days.map((d) => (
                <span key={d.day} title={`${some(d.uses, 'use')}, ${usdc(d.earned, 4)} USDC`} style={{ flex: 1, height: `${Math.max(2, (d.uses / most) * 100)}%`, background: d.uses ? 'var(--clay)' : 'color-mix(in srgb,var(--ink) 10%,transparent)', borderRadius: 4, transition: 'height .6s var(--ease)' }} />
              ))}
            </div>
            <div className="cols" style={{ marginTop: 22, gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))' }}>
              <div><span className="small">Uses in 30 days</span><p className="price">{mine.days.reduce((s, d) => s + d.uses, 0)}</p></div>
              <div><span className="small">Earned in 30 days</span><div><Money micro={mine.days.reduce((s, d) => s + BigInt(d.earned), 0n)} places={4} /></div></div>
              <div><span className="small">On its way</span><div><Money micro={mine.coming} places={4} /></div></div>
              <div><span className="small">Paid to you in all</span><div><Money micro={mine.total} places={4} /></div></div>
            </div>
            <p className="small" style={{ marginTop: 14 }}>On its way means answered and not charged yet. It is paid at the next turn, usually within minutes, and stays unpaid when the wallet that asked was emptied before.</p>
          </div>

          <div className="sheet">
            <h3 className="nm" style={{ fontSize: 22, marginBottom: 14 }}>Your AIs</h3>
            <table className="list stack">
              <thead><tr><th>AI</th><th>You get</th><th>People pay</th><th>Uses</th><th>Earned</th><th /></tr></thead>
              <tbody>
                {mine.ais.map((a) => (
                  <tr key={a.name}>
                    <td>
                      <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                        <Avatar name={a.title} picture={a.picture} size={32} />
                        <span><Link href={`/ai/${a.name}`} style={{ textDecoration: 'underline' }}>{a.title}</Link><br />
                          <span className="small">version {a.version}{a.base ? `, built on ${a.base}` : ''}{a.children ? `, ${a.children} built on it` : ''}</span>
                        </span>
                      </span>
                      {a.state !== 'listed' ? <span className="pill warn" style={{ marginTop: 8 }}>{a.state === 'left' ? 'not in the store, the lock is on its way back' : a.state}</span> : null}
                      {a.cases ? <span className="pill warn" style={{ marginTop: 8 }}>a case is open</span> : null}
                      {a.waiting.length ? <span className="pill" style={{ marginTop: 8 }}>version {a.waiting.join(', ')} waiting to be opened</span> : null}
                    </td>
                    <td data-l="You get">{usdc(a.amount, 3)}</td>
                    <td data-l="People pay">{a.price ? usdc(a.price, 3) : '-'}</td>
                    <td data-l="Uses">{a.uses}{a.through ? <><br /><span className="small">{a.through} through others</span></> : null}</td>
                    <td data-l="Earned">{usdc(a.earned, 4)}</td>
                    <td className="wide"><Buttons ai={a} onDone={load} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="sheet">
            <h3 className="nm" style={{ fontSize: 22, marginBottom: 6 }}>Paid to your wallet</h3>
            <p className="small" style={{ marginBottom: 14 }}>Every line is a transaction on Solana that anybody can look up.</p>
            {!mine.payments.length ? <p className="small">Nothing yet. The first use of one of your AIs shows up here a few minutes after it was answered.</p> : (
              <table className="list stack">
                <thead><tr><th>When</th><th>For</th><th>Transaction</th><th>USDC</th></tr></thead>
                <tbody>
                  {mine.payments.slice(0, 20).map((p) => (
                    <tr key={p.tx}>
                      <td>{when(p.at)}</td>
                      <td>{p.kind === 'prize' ? 'a prize, ' : p.kind === 'job' ? 'a job, ' : ''}{p.ais.join(', ')}<br /><span className="small">{p.kind === 'prize' ? 'the whole prize' : some(p.uses, 'use')}{p.whole ? '' : ', not all of it could be paid'}</span></td>
                      <td><a className="mono" href={chainLink(p.tx, card?.local)} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>{p.tx.slice(0, 10)}…</a></td>
                      <td>{usdc(p.amount, 4)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {mine.prizes.length ? (
            <div className="sheet">
              <h3 className="nm" style={{ fontSize: 22, marginBottom: 14 }}>Prizes your AIs tried for</h3>
              <table className="list">
                <tbody>
                  {mine.prizes.map((b) => (
                    <tr key={b.address + b.ai}>
                      <td><Link href={`/app/bounties?at=${b.address}`} style={{ textDecoration: 'underline' }}>{b.title}</Link><br />
                        <span className={`small ${b.state === 'unpaid' || (!b.covered && b.state !== 'paid') ? 'bad' : ''}`}>{b.won ? (b.state === 'paid' ? `won by ${b.aiTitle} and paid` : b.state === 'unpaid' ? `won by ${b.aiTitle} and not paid, the wallet that set it is short` : `won by ${b.aiTitle}, paid after the waiting time`) : `${b.aiTitle} tried`}{!b.covered && b.state !== 'paid' && b.state !== 'unpaid' ? '. The prize is not covered right now' : ''}</span></td>
                      <td>{usdc(b.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {mine.from.length ? (
            <div className="sheet">
              <h3 className="nm" style={{ fontSize: 22, marginBottom: 6 }}>Where the uses came from</h3>
              <p className="small" style={{ marginBottom: 14 }}>Also the AIs that other people built on yours.</p>
              <table className="list">
                <tbody>
                  {mine.from.map((f) => (
                    <tr key={f.name}>
                      <td><Link href={`/ai/${f.name}`} style={{ textDecoration: 'underline' }}>{f.title}</Link> {f.own ? null : <span className="small">built on yours</span>}</td>
                      <td className="one">{some(f.uses, 'use')}</td>
                      <td>{usdc(f.earned, 4)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <Problem error={error} />
        </div>

        <div className="rows">
          <div className="sheet">
            <h3 className="nm" style={{ marginBottom: 10 }}>Your wallet</h3>
            <p><Money micro={mine.usdc.amount} /></p>
            <p className="small" style={{ marginTop: 8 }}>Earnings are in it as soon as they are paid. There is nothing to collect here.</p>
            {!mine.usdc.sound ? <p className="note bad" style={{ marginTop: 12 }}>Your USDC account is {mine.usdc.exists ? 'frozen or belongs to somebody else' : 'missing'}, so your part cannot be paid. It is not taken from the people who ask and it is not kept for you. Put the account right and the next uses pay you again.</p> : null}
            {BigInt(mine.missed) > 0n ? <p className="small" style={{ marginTop: 10 }}>{usdc(mine.missed, 4)} USDC could not be paid because of that.</p> : null}
          </div>
          <div className="sheet flat">
            <h3 className="nm" style={{ marginBottom: 8 }}>A new version</h3>
            <p className="small">Change anything and it becomes a new version with its own test. Every open version keeps answering for the AIs built on it, at the amount it had.</p>
          </div>
          {card?.token ? <p className="small">Taking the lock back takes an AI out of the store after a waiting time. Open versions go on answering for whoever built on them.</p> : null}
        </div>
      </div>
    </div>
  );
}

function Buttons({ ai, onDone }: { ai: Mine['ais'][number]; onDone: () => void }) {
  const { pocket, info: card } = useAccount();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<'' | 'unlock' | 'case' | 'picture'>('');
  const [answer, setAnswer] = useState('');

  const run = async (go: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try { await go(); onDone(); setOpen(''); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <>
      <span style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        <button className="btn btn-line xs" type="button" onClick={() => void run(async () => {
          const { id } = await post<{ id: string }>(`/api/ai/${ai.name}/edit`, {});
          location.href = `/app/make?draft=${id}`;
        })}>New version</button>
        <label className="btn btn-line xs" style={{ cursor: 'pointer' }}>
          Picture
          <input type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            await run(async () => {
              const { smaller } = await import('../../../src/sound.ts');
              const { raw } = await import('../../../src/api.ts');
              await raw(`/api/ai/${ai.name}/picture`, await smaller(f, 1024), { 'content-type': f.type });
            });
          }} />
        </label>
        {ai.cases ? <button className="btn btn-fill xs" type="button" onClick={() => setOpen('case')}>Answer the case</button> : null}
        {card?.token ? <button className="btn btn-line xs" type="button" onClick={() => setOpen('unlock')}>Lock</button> : null}
      </span>
      <Problem error={error} />
      {open === 'case' ? (
        <Sure title="Answer the case" goWords="Sign the answer" busy={busy} shut={() => setOpen('')} go={() => void run(async () => {
          const r = await post<{ tx: string }>(`/api/ai/${ai.name}/answer`, { answer });
          await sendTheirs(pocket!, r.tx, WANT.answer);
        })}>
          <p className="small">Your answer stands on the page of your AI, and its hash is written on Solana with your signature, so nobody can change it afterwards.</p>
          <textarea rows={6} value={answer} maxLength={8000} onChange={(e) => setAnswer(e.target.value)} placeholder="What really happened" />
        </Sure>
      ) : null}
      {open === 'unlock' ? (
        <Sure title="Take the lock back" goWords="Start the waiting time" busy={busy} shut={() => setOpen('')} go={() => void run(async () => {
          const r = await post<{ tx: string }>(`/api/ai/${ai.name}/unlock`, { finish: false });
          await sendTheirs(pocket!, r.tx, WANT.unlock);
        })}>
          <p className="small">This says in public that you want your $FERUS back. After the waiting time you can fetch it, and until then the AI is not in the store. Open versions go on answering for whoever built on them. A case that is open stops this.</p>
          <p className="small"><button className="btn btn-line xs" type="button" onClick={() => void run(async () => {
            const r = await post<{ tx: string }>(`/api/ai/${ai.name}/unlock`, { finish: true });
            await sendTheirs(pocket!, r.tx, WANT.unlock);
          })}>The waiting time is over, fetch it now</button></p>
        </Sure>
      ) : null}
    </>
  );
}
