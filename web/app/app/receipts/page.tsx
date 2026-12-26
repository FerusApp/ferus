'use client';
/** Every use, with what was shown, what was paid and which batch it went into. */
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { FOR, get, some, usdc, when, type Use } from '../../../src/api.ts';
import { Ready } from '../../../src/account.tsx';
import { Empty, Problem, Waiting } from '../../../src/bits.tsx';

export default function Page() {
  return <Ready what="Every use writes a receipt. They belong to your wallet, so they are here after you connect it."><Receipts /></Ready>;
}

function Receipts() {
  const [uses, setUses] = useState<(Use & { n: number })[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async (before?: number) => {
    setBusy(true);
    try {
      const r = await get<{ uses: (Use & { n: number })[]; more: boolean }>(`/api/uses${before ? `?before=${before}` : ''}`);
      // The first page replaces, a later one is added without putting anything twice.
      setUses((old) => { const have = new Set(old.map((u) => u.id)); return before ? [...old, ...r.uses.filter((u) => !have.has(u.id))] : r.uses; });
      setMore(r.more);
    } catch (e) { setError(e); } finally { setBusy(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const total = uses.reduce((s, u) => s + BigInt(u.taken ?? u.paid), 0n);
  if (!busy && !uses.length) {
    return (
      <div className="wrap">
        <Empty title="No receipts yet">
          <p>Ask something and the first one appears here, with the model, the company that answered and what it cost.</p>
          <Link className="btn btn-fill" href="/app/chat">Ask something</Link>
        </Empty>
      </div>
    );
  }
  return (
    <div className="wrap">
      <div className="sheet">
        <h2 className="big" style={{ marginBottom: 6 }}>Receipts</h2>
        <p className="small" style={{ marginBottom: 20 }}>{some(uses.length, 'use')} on this page, {usdc(total, 4)} USDC together. Every one can be checked against Solana.</p>
        <table className="list stack">
          <thead><tr><th>What</th><th>Model and company</th><th>Shown</th><th>Paid</th><th>On Solana</th></tr></thead>
          <tbody>
            {uses.map((u) => (
              <tr key={u.id}>
                <td><Link href={`/app/receipts/${u.id}`} style={{ textDecoration: 'underline' }}>{u.kind === 'chat' ? u.title ?? 'Chat' : `${FOR[u.kind] ?? u.kind}${u.title ? `, ${u.title}` : ''}`}</Link><br /><span className="small">{when(u.at)}</span></td>
                <td>{u.model}<br /><span className="small">{u.host}</span></td>
                <td className="small" data-l="Shown first">{usdc(u.shown, 4)}</td>
                <td>{usdc(u.taken ?? u.paid, 4)}</td>
                <td className="small">{u.settled ? 'paid' : 'not charged yet'}{u.batch === null ? '' : `, batch ${u.batch}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Problem error={error} />
        {busy ? <Waiting /> : null}
        {more ? <p style={{ marginTop: 18 }}><button className="btn btn-line sm" type="button" onClick={() => void load(uses.at(-1)!.n)}>Older ones</button></p> : null}
      </div>
    </div>
  );
}
