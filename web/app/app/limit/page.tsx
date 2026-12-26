'use client';
/** The limit: what is in the wallet, what Ferus may take from it, what each part of the approval is for, and the end of it. */
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { FerusProgram, readUser, Rpc } from 'ferus-sdk/chain';
import { get, info, shortly, some, tokens, usdc, when, type Part, type Use } from '../../../src/api.ts';
import { Ready, useAccount } from '../../../src/account.tsx';
import { Money, Problem, Waiting } from '../../../src/bits.tsx';
import { Approve, EndAll, NoUsdc, untilWords } from '../../../src/limit.tsx';
import { landed, moreUsdc, WANT } from '../../../src/wallet.ts';

export default function Page() {
  return <Ready what="Your USDC stays in your wallet. Here you set the most Ferus may take from it for what you use, and you end it whenever you want."><Limit /></Ready>;
}

function Limit() {
  const { me, refresh, info: card, sign } = useAccount();
  const [uses, setUses] = useState<Use[] | null>(null);
  const [end, setEnd] = useState(false);
  const [alone, setAlone] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setUses((await get<{ uses: Use[] }>('/api/uses')).uses); } catch (e) { setError(e); }
  }, []);
  useEffect(() => { void refresh(true); void load(); }, [refresh, load]);

  if (!me) return <Waiting />;
  const act = async (go: () => Promise<unknown>) => { setBusy(true); setError(null); try { await go(); } catch (e) { setError(e); } finally { setBusy(false); } };
  const limit = BigInt(me.limit), used = BigInt(me.used);
  const share = limit > 0n ? Math.min(100, Number((used * 1000n) / limit) / 10) : 0;
  const more = BigInt(me.approved) - BigInt(me.needed);
  const anything = me.open || me.parts.length > 0 || BigInt(me.approved) > 0n;
  return (
    <div className="wrap">
      <div className="side-main">
        <div className="rows" style={{ gap: 22 }}>
          <section className="sheet">
            <div style={{ display: 'flex', gap: 12, alignItems: 'baseline', flexWrap: 'wrap', marginBottom: 20 }}>
              <h2 className="big">Your limit</h2>
              {me.open ? <span className="small" style={{ marginLeft: 'auto' }}>until {untilWords(me.until)}</span> : null}
            </div>
            <div className="purse">
              <div className="have">
                <span className="small">In your wallet</span>
                <Money micro={me.usdc.amount} />
                <span className="small mono">{shortly(me.wallet)}</span>
              </div>
              <div className="may">
                {me.open ? (
                  <>
                    <div className="nums">
                      <div><span className="small">Limit</span><Money micro={me.limit} unit={null} /></div>
                      <div><span className="small">Used</span><Money micro={me.used} places={4} unit={null} /></div>
                      <div><span className="small">Left</span><Money micro={me.left} places={4} unit={null} /></div>
                    </div>
                    <div className="bar" role="img" aria-label={`${usdc(me.used, 4)} of ${usdc(me.limit)} USDC used`} style={{ height: 10 }}><i style={{ width: `${Math.max(used > 0n ? 1.5 : 0, share)}%` }} /></div>
                    <p className="small">{BigInt(me.waiting) > 0n ? `${usdc(me.waiting, 4)} USDC of it is for answers that are paid at the next turn, in a few minutes.` : 'Everything you used is paid.'}</p>
                  </>
                ) : (
                  <p className="dim">No limit is set{me.until ? ', the last one has run out' : ''}. Nothing can be taken for questions until you approve one.</p>
                )}
              </div>
            </div>
            <p className="small" style={{ marginTop: 18 }}>
              Ferus does not keep any of your USDC. What you use is paid out of your wallet by the program on Solana, straight to the makers of the AI and to the service that runs it, and never above this limit.
            </p>
            {BigInt(me.usdc.amount) === 0n ? <div style={{ marginTop: 16 }}><NoUsdc /></div> : card?.local ? <p style={{ marginTop: 12 }}><button className="btn btn-line xs" type="button" onClick={() => void act(async () => { await moreUsdc(me.wallet); await refresh(true); })}>More practice USDC</button></p> : null}
          </section>

          <div className="two">
            <section className="sheet">
              <h3 className="nm" style={{ marginBottom: 8 }}>{me.open ? 'Change it' : 'Set it'}</h3>
              <p className="small" style={{ marginBottom: 16 }}>{me.open ? 'Higher, lower, longer or shorter, with one signature. The count of what is used starts again.' : 'So you do not sign every question. One signature, and it holds until the time you pick.'}</p>
              <Approve />
            </section>
            <section className="sheet">
              <h3 className="nm" style={{ marginBottom: 8 }}>End it</h3>
              <p className="small" style={{ marginBottom: 16 }}>One signature takes the whole approval back: the limit, your jobs, repeats and prizes. After that nothing can be taken from your wallet.</p>
              <button className="btn btn-line sm" type="button" onClick={() => setEnd(true)} aria-disabled={anything ? undefined : 'true'}>End everything</button>
              <p className="small" style={{ marginTop: 16 }}>Revoking the approval in your wallet app has the same effect. And if this website is gone, <button type="button" className="linkish" onClick={() => setAlone(true)}>end it without this server</button>.</p>
            </section>
          </div>

          <section className="sheet">
            <h3 className="nm" style={{ fontSize: 22, marginBottom: 6 }}>What the approval is for</h3>
            <p className="small" style={{ marginBottom: 14 }}>A wallet can approve one amount for Ferus. This is what it is made of. No part can take what belongs to another.</p>
            <table className="list partlist">
              <tbody>
                <tr><td>Questions and other uses<br /><span className="small">{me.open ? 'what is left of the limit' : 'no limit is set'}</span></td><td>{usdc(BigInt(me.needed) - BigInt(me.jobs) - BigInt(me.plans) - BigInt(me.bounties), 4)}</td></tr>
                {me.parts.map((p) => <Row key={p.address} part={p} />)}
                <tr className="sum"><td>Approved on Solana right now</td><td>{usdc(me.approved, 4)}</td></tr>
              </tbody>
            </table>
            {more > 0n ? (
              <p className="small" style={{ marginTop: 12 }}>
                The approval is {usdc(more, 4)} USDC higher than what is open, because something ended. The program would not take it. <button type="button" className="linkish" onClick={() => void act(() => sign('/api/renew', {}, WANT.renew))}>{busy ? 'One moment' : 'Bring it down'}</button>
              </p>
            ) : null}
          </section>
          <Problem error={error} />
        </div>

        <div className="rows">
          <section className="sheet">
            <h3 className="nm" style={{ marginBottom: 12 }}>Receipts</h3>
            {uses === null ? <Waiting /> : null}
            {uses?.length === 0 ? <p className="small">Nothing yet. Every answer you pay for shows up here with its receipt.</p> : null}
            {uses?.length ? (
              <table className="list">
                <tbody>
                  {uses.slice(0, 8).map((u) => (
                    <tr key={u.id}>
                      <td><Link href={`/app/receipts/${u.id}`}>{u.title ?? u.model}</Link><br /><span className="small">{when(u.at)}</span></td>
                      <td>{usdc(u.taken ?? u.paid, 4)}<br /><span className="small">{u.settled ? 'paid' : 'open'}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            {uses?.length ? <p style={{ marginTop: 14 }}><Link className="btn btn-line xs" href="/app/receipts">All receipts</Link></p> : null}
          </section>
          {BigInt(me.spentTotal) > 0n ? (
            <section className="sheet flat">
              <h3 className="nm" style={{ marginBottom: 10 }}>Paid under this approval</h3>
              <Money micro={me.spentTotal} places={4} />
            </section>
          ) : null}
          {card?.token?.perks ? <Perks /> : null}
        </div>
      </div>
      {end ? <EndAll shut={() => { setEnd(false); void load(); }} /> : null}
      {alone ? <Alone shut={() => setAlone(false)} /> : null}
    </div>
  );
}

const WAITS: Record<string, string> = { usdc: 'passed, but there is not enough USDC in your wallet', approval: 'passed, but the approval is gone', account: 'passed, but your USDC account cannot send' };
function Row({ part: p }: { part: Part }) {
  const to = p.kind === 'bounty' ? `/app/bounties?at=${p.address}` : '/app/jobs';
  const says = p.kind === 'job'
    ? (p.state === 'waiting' ? WAITS[p.why ?? 'usdc'] ?? 'passed, waiting for its payment' : p.state === 'working' ? 'a job at work, the most it can cost' : 'a job about to start, the most it can cost')
    : p.kind === 'plan' ? `a job that repeats, ${some(p.runs ?? 0, 'run')} left at up to ${usdc(p.each ?? 0, 4)} each`
      : p.state === 'won' ? 'a prize with a winner, paid after the waiting time' : p.state === 'unpaid' ? 'a prize that was won and is not paid yet' : p.why === 'uncovered' ? 'a prize that is not covered right now' : 'a prize for the first AI that passes';
  const bad = p.state === 'waiting' || p.state === 'unpaid' || p.why === 'uncovered';
  return (
    <tr>
      <td><Link href={to} style={{ textDecoration: 'underline' }}>{p.title}</Link><br /><span className={`small ${bad ? 'bad' : ''}`}>{says}</span></td>
      <td>{usdc(p.amount, 4)}</td>
    </tr>
  );
}

function Perks() {
  const { me, info: card } = useAccount();
  const perks = card?.token?.perks;
  if (!perks || !me) return null;
  const d = card!.token!.decimals;
  return (
    <div className="sheet">
      <h3 className="nm" style={{ marginBottom: 12 }}>What your $FERUS does here</h3>
      <ul className="rows small" style={{ listStyle: 'none', padding: 0, gap: 10 }}>
        <li><span className={`pill ${me.perks.front ? 'good' : ''}`}>{me.perks.front ? 'on' : 'off'}</span> First in line when the companies are busy, from {tokens(perks.front, d)} $FERUS</li>
        <li><span className={`pill ${me.perks.side > 3 ? 'good' : ''}`}>{me.perks.side} at once</span> More models side by side, from {tokens(perks.side, d)} $FERUS</li>
        <li><span className="pill">{me.perks.room} a minute</span> More room for the API, from {tokens(perks.room, d)} $FERUS</li>
      </ul>
      <p className="small" style={{ marginTop: 12 }}>These switch on by themselves from what is in your wallet. Nothing is locked and nothing is sent anywhere.</p>
    </div>
  );
}

/** The way out that needs nobody: the browser reads Solana through a node you name and builds the transaction itself. */
function Alone({ shut }: { shut: () => void }) {
  const { pocket, refresh } = useAccount();
  const [url, setUrl] = useState('');
  const [state, setState] = useState<bigint | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const act = async (go: (rpc: Rpc, p: FerusProgram) => Promise<void>) => {
    setError(null);
    setBusy(true);
    try { const i = await info(); await go(new Rpc(url.trim()), new FerusProgram(i.program, i.usdc)); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const look = () => act(async (rpc, p) => {
    const a = await rpc.account(p.user(pocket!.address));
    if (!a?.data.length) throw new Error('This wallet has nothing approved here.');
    const u = readUser(a.data);
    setState((u.limit > u.used ? u.limit - u.used : 0n) + u.jobs + u.plans + u.bounties);
  });
  const stop = () => act(async (rpc, p) => {
    const { buildMessage, computeBudget, unsigned } = await import('ferus-sdk/chain');
    const { blockhash, lastValidBlockHeight } = await rpc.latestBlockhash();
    const tx = unsigned(buildMessage(pocket!.address, [...computeBudget(60_000, 10_000n), p.endAll(pocket!.address)], blockhash));
    setDone(await landed(rpc, await pocket!.signTransaction(tx), lastValidBlockHeight));
    void refresh(true);
  });
  return (
    <div className="sign" role="dialog" aria-modal="true" aria-label="End it without this server" onMouseDown={(e) => { if (e.target === e.currentTarget) shut(); }}>
      <div className="sheet">
        <h3>Without this server</h3>
        <p className="small">Your browser reads Solana through a node you name and builds the transaction itself. Nothing here passes through Ferus. It ends the limit, jobs, repeats and prizes at once.</p>
        <label className="f"><span>Address of a Solana node</span><input type="text" value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} /></label>
        {state !== null && !done ? <p className="small">Open right now: <b>{usdc(state, 4)} USDC</b></p> : null}
        {done ? <p className="note">Ended. {shortly(done)}</p> : null}
        <Problem error={error} />
        <div className="row">
          <button className="btn btn-line sm" type="button" onClick={shut}>Close</button>
          {done ? null : state !== null ? <button className="btn btn-fill sm" type="button" onClick={() => void stop()} aria-disabled={busy ? 'true' : undefined}>{busy ? 'Waiting for Solana' : 'End everything'}</button>
            : <button className="btn btn-fill sm" type="button" onClick={() => void look()} aria-disabled={busy || !url.trim() ? 'true' : undefined}>{busy ? 'Reading' : 'Read Solana'}</button>}
        </div>
      </div>
    </div>
  );
}
