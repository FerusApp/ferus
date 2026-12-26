'use client';
/** What is running right now, read from the service and from Solana itself. */
import { useCallback, useEffect, useState } from 'react';
import { derive, addressBytes, toBase58, Rpc } from 'ferus-sdk/chain';
import { get, info, some, tokens, when, type Info } from '../../src/api.ts';
import { PageTop } from '../../src/chrome.tsx';
import { Problem, Waiting } from '../../src/bits.tsx';

interface Health { host: string; name: string; up: boolean; models: number }
interface Status {
  at: number; since: number; solana: boolean; paused: boolean | null;
  hosts: Health[];
  models: { id: string; name: string; up: boolean; hosts: number }[];
  batch: { number: number; count: number; at: number; tx: string } | null;
  waiting: number; jobs: number; line: number;
}

const LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111';

export default function Page() {
  const [card, setCard] = useState<Info | null>(null);
  const [s, setS] = useState<Status | null>(null);
  // reading, an address, none at all, or Solana would not tell us. The last two are not the same thing.
  const [boss, setBoss] = useState<'reading' | 'unread' | 'none' | string>('reading');
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    try { setS(await get<Status>('/api/status')); setError(null); } catch (e) { setError(e); }
  }, []);
  useEffect(() => { void info().then(setCard, setError); }, []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 20_000); return () => clearInterval(t); }, [load]);
  // Who may change the program is not ours to say: it is read from Solana.
  useEffect(() => {
    if (!card) return;
    void (async () => {
      try {
        const a = await new Rpc('/api/rpc').account(derive(LOADER, addressBytes(card.program)));
        if (!a || a.data.length <= 45) { setBoss('unread'); return; }
        setBoss(a.data[12] === 1 ? toBase58(a.data.slice(13, 45)) : 'none');
      } catch { setBoss('unread'); }
    })();
  }, [card]);

  const up = s?.hosts.filter((h) => h.up).length ?? 0;
  const well = s ? s.solana && !s.paused && up > 0 : false;
  return (
    <>
      <PageTop title="Status" says="Everything on this page is read live, from the service and from Solana." />
      <main className="app" style={{ paddingTop: 0 }}>
        <div className="wrap">
          <Problem error={error} onAgain={() => void load()} />
          {!s ? <Waiting /> : (
            <>
              <div className="sheet" style={{ marginBottom: 24, display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
                <span className={`pill ${well ? 'good' : 'warn'}`} style={{ fontSize: 17 }}>{well ? 'Everything is running' : s.paused ? 'New charges are paused' : !s.solana ? 'Solana cannot be reached' : 'Some hosts are down'}</span>
                <span className="small">{up} of {s.hosts.length} hosts answering, {s.models.filter((m) => m.up).length} of {s.models.length} models up</span>
                <span className="small" style={{ marginLeft: 'auto' }}>read {when(Math.round(s.at / 1000))}</span>
              </div>

              <div className="figures" style={{ marginBottom: 24 }}>
                <Fig n={String(s.jobs)} says="jobs at work" />
                <Fig n={String(s.line)} says="questions waiting in line" />
                <Fig n={String(s.waiting)} says="receipts not settled yet" />
                <Fig n={s.batch ? `batch ${s.batch.number}` : 'none yet'} says="last receipts written on Solana" />
              </div>

              <div className="two" style={{ marginBottom: 24 }}>
                <div className="sheet">
                  <h3 className="nm" style={{ fontSize: 21, marginBottom: 14 }}>Hosts</h3>
                  <table className="list">
                    <tbody>
                      {s.hosts.map((h) => (
                        <tr key={h.host}>
                          <td>{h.name}</td>
                          <td><span className={`pill ${h.up ? 'good' : 'warn'}`}>{h.up ? 'answering' : 'down'}</span></td>
                          <td className="small one">{h.models} {h.models === 1 ? 'model' : 'models'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="small" style={{ marginTop: 12 }}>A question goes to another host by itself when one is down, slow or breaks off. Nothing is charged for an answer that never came.</p>
                </div>
                <div className="sheet">
                  <h3 className="nm" style={{ fontSize: 21, marginBottom: 14 }}>Models</h3>
                  <table className="list">
                    <tbody>
                      {s.models.map((m) => (
                        <tr key={m.id}>
                          <td>{m.name}</td>
                          <td><span className={`pill ${m.up ? 'good' : 'warn'}`}>{m.up ? 'up' : 'down'}</span></td>
                          <td className="small one">{m.hosts} {m.hosts === 1 ? 'host' : 'hosts'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="sheet">
                <h3 className="nm" style={{ fontSize: 21, marginBottom: 14 }}>On Solana</h3>
                <table className="list">
                  <tbody>
                    <tr><td>The program</td><td className="mono small">{card?.program ?? '…'}</td></tr>
                    <tr><td>Paid in</td><td className="mono small">{card?.usdc ?? '…'}</td></tr>
                    <tr><td>The settle account</td><td className="mono small">{card?.settler ?? '…'}</td></tr>
                    <tr><td>Who can change the program</td><td className="mono small">{boss === 'reading' ? 'reading from Solana' : boss === 'unread' ? 'could not be read just now, try again' : boss === 'none' ? 'nobody, the program cannot be changed any more' : boss}</td></tr>
                    {s.batch ? <tr><td>Last batch of receipts</td><td className="small">{some(s.batch.count, 'receipt')}, {when(s.batch.at)}, <span className="mono">{s.batch.tx.slice(0, 12)}…</span></td></tr> : null}
                    {card?.token ? <tr><td>$FERUS burned</td><td className="small">{tokens(card.token.burned, card.token.decimals)} tokens</td></tr> : null}
                  </tbody>
                </table>
                <p className="small" style={{ marginTop: 12 }}>
                  The settle account can charge within what a wallet approved, end or pay a job by its test and name a winner. Who is paid is
                  read by the program from the family line, not named by that account. A pause stops new charges. Ending an approval
                  works during a pause too.
                </p>
              </div>
            </>
          )}
        </div>
      </main>
    </>
  );
}

const Fig = ({ n, says }: { n: string; says: string }) => (
  <div className="fig"><strong>{n}</strong><span>{says}</span></div>
);
