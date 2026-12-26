'use client';
/** One receipt, checked against the root that stands on Solana. The check runs here, not on the server. */
import Link from 'next/link';
import { use, useCallback, useEffect, useState } from 'react';
import { checkReceipt, readRoot, type ProofStep, type Receipt } from 'ferus-sdk/chain';
import { FOR, get, some, usdc, when } from '../../../../src/api.ts';
import { Ready, useAccount } from '../../../../src/account.tsx';
import { chainLink } from '../../../../src/links.ts';
import { Money, Problem, Waiting } from '../../../../src/bits.tsx';
import { node, program } from '../../../../src/wallet.ts';

interface Proof { receipt: Receipt; batch: number | null; root: string | null; proof: ProofStep[]; tx: string | null;
  /** The name people see. The receipt itself carries the address, because that is what was hashed. */
  title: string | null;
  /** What really left the wallet, and the transaction that took it. */
  taken: string | null; paidBy: string | null }

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <Ready what="A receipt belongs to the wallet that paid for it."><One id={id} /></Ready>;
}

function One({ id }: { id: string }) {
  const { info: card } = useAccount();
  const [p, setP] = useState<Proof | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [chain, setChain] = useState<{ root: string | null; same: boolean | null; count: number } | null>(null);

  useEffect(() => { void get<Proof>(`/api/uses/${id}`).then(setP, setError); }, [id]);

  const look = useCallback(async () => {
    if (!p || p.batch === null) return;
    setError(null);
    try {
      const prog = await program();
      const page = await node().account(prog.rootsPage(BigInt(p.batch)));
      const onChain = page ? readRoot(page.data, BigInt(p.batch)) : null;
      setChain({ root: onChain?.root ?? null, same: onChain ? checkReceipt(p.receipt, p.proof, onChain.root) : false, count: onChain?.count ?? 0 });
    } catch (e) { setError(e); }
  }, [p]);
  useEffect(() => { void look(); }, [look]);

  if (!p) return <div className="wrap">{error ? <Problem error={error} /> : <Waiting />}</div>;
  const r = p.receipt;
  return (
    <div className="wrap">
      <div className="side-main">
        <div className="sheet">
          <p className="small">Receipt</p>
          <h2 className="big" style={{ margin: '4px 0 18px' }}>{p.title ?? r.ai ?? r.model}</h2>
          <table className="list">
            <tbody>
              <tr><th>Number</th><td className="mono">{r.id}</td></tr>
              <tr><th>What</th><td>{FOR[r.kind] ?? r.kind}{r.ai ? `, ${p.title ?? r.ai} version ${r.version}` : ''}</td></tr>
              <tr><th>Model</th><td>{r.model}</td></tr>
              <tr><th>Company that answered</th><td>{r.host}</td></tr>
              <tr><th>Price shown first</th><td>{usdc(r.shown, 6)} USDC</td></tr>
              <tr><th>Price of this answer</th><td><Money micro={r.paid} places={6} /></td></tr>
              <tr><th>Left your wallet</th><td>{p.taken === null ? 'nothing yet, it is charged at the next turn' : <>{usdc(p.taken, 6)} USDC{BigInt(p.taken) < BigInt(r.paid) ? <span className="small"><br />Less than the price, because the USDC account of a maker could not take its part. That part stayed with you.</span> : null}</>}</td></tr>
              {p.paidBy ? <tr><th>Paid in</th><td><a className="mono" href={chainLink(p.paidBy, card?.local)} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline', overflowWrap: 'anywhere' }}>{p.paidBy.slice(0, 24)}…</a></td></tr> : null}
              <tr><th>When</th><td>{when(Math.floor(Number(new Date(r.at)) / 1000))}</td></tr>
              <tr><th>Hash of question and answer</th><td className="mono" style={{ overflowWrap: 'anywhere' }}>{r.words}</td></tr>
              <tr><th>Wallet</th><td className="mono" style={{ overflowWrap: 'anywhere' }}>{r.wallet}</td></tr>
            </tbody>
          </table>
        </div>
        <div className="rows">
          <div className="sheet">
            <h3 className="nm" style={{ marginBottom: 12 }}>Checked against Solana</h3>
            {p.batch === null ? (
              <p className="small">This use is not in a batch yet. Batches are written every few minutes, and then this page proves the receipt by itself.</p>
            ) : chain === null ? <Waiting what="Reading Solana" /> : (
              <>
                <p><span className={`pill ${chain.same ? 'good' : 'warn'}`}>{chain.same ? 'It is under the root' : 'Not under the root'}</span></p>
                <p className="small" style={{ marginTop: 12 }}>Batch {p.batch} holds {some(chain.count, 'receipt')}. Your browser read the root from Solana and worked the way up from this receipt itself.</p>
                <p className="mono small" style={{ marginTop: 10, overflowWrap: 'anywhere' }}>{chain.root}</p>
                {p.tx ? <p className="small" style={{ marginTop: 10 }}>Written in {p.tx.slice(0, 10)}…</p> : null}
              </>
            )}
            <Problem error={error} />
          </div>
          <p><Link className="btn btn-line sm" href="/app/receipts">All receipts</Link></p>
        </div>
      </div>
    </div>
  );
}
