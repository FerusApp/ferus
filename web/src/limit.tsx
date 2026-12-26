'use client';
/** The limit of a wallet: setting it, and putting it right when something is open that the wallet does not cover. */
import { useEffect, useState } from 'react';
import { post, readUsdc, Trouble, usdc, when } from './api.ts';
import { useAccount } from './account.tsx';
import { Copy, Problem, Sure } from './bits.tsx';
import { moreUsdc, WANT } from './wallet.ts';

const MOST = ['2', '5', '20'];
const DAYS = [1, 7, 30];
export const inDays = (d: number): string => (d === 1 ? 'one day' : `${d} days`);

/** Two choices and one signature. The same form for the first time and for every change. */
export function Approve({ onDone, start }: { onDone?: () => void; start?: string }) {
  const { me, sign } = useAccount();
  const [most, setMost] = useState(start ?? '5');
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const micro = readUsdc(most);
  const go = async () => {
    setError(null);
    if (!micro) { setError(new Error('Write an amount like 5 or 12.50.')); return; }
    setBusy(true);
    try { await sign('/api/limit', { limit: String(micro), days }, WANT.limit(micro)); onDone?.(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <div className="approve">
      <div className="pickers">
        <label className="f"><span>At most, in USDC</span><input type="text" inputMode="decimal" value={most} onChange={(e) => setMost(e.target.value)} /></label>
        <div className="chips" role="group" aria-label="Amounts to pick">
          {MOST.map((a) => <button key={a} className="chip" type="button" aria-pressed={most === a} onClick={() => setMost(a)}>{a} USDC</button>)}
        </div>
        <div className="chips" role="group" aria-label="How long it lasts">
          {DAYS.map((d) => <button key={d} className="chip" type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{inDays(d)}</button>)}
        </div>
      </div>
      <button className="btn btn-fill sm" type="button" onClick={() => void go()} aria-disabled={busy ? 'true' : undefined}>
        {busy ? 'Waiting for Solana' : me?.open ? 'Change the limit' : `Approve${micro ? ` ${usdc(micro)} USDC` : ''}`}
      </button>
      <Problem error={error} />
    </div>
  );
}

/** Said plainly when there is nothing in the wallet to pay with. */
export function NoUsdc() {
  const { me, info: card, refresh } = useAccount();
  if (!me || BigInt(me.usdc.amount) > 0n) return null;
  return (
    <div className="note">
      <p>There is no USDC in this wallet yet. Send some to it, and SOL for the small fees of Solana. It stays yours there.</p>
      <div style={{ marginTop: 10 }}><Copy text={me.wallet} label="Copy address" wide /></div>
      {card?.local ? <p style={{ marginTop: 10 }}><button className="btn btn-line xs" type="button" onClick={() => void moreUsdc(me.wallet).then(() => refresh(true))}>More practice USDC</button></p> : null}
    </div>
  );
}

/** The first thing a new wallet sees where something can be asked. One approval, and then only questions. */
export function FirstLimit() {
  const { me } = useAccount();
  if (!me || me.open || me.owes) return null;
  return (
    <section className="sheet firstlimit" aria-labelledby="firstlimit">
      <div>
        <h3 className="nm" id="firstlimit">{me.until ? 'Your limit has run out' : 'Set a limit once, then just ask'}</h3>
        <p className="small">
          Your USDC stays in your wallet. You approve the most that Ferus may take for what you use, and until when. Each answer is paid
          from your wallet within that limit, and you can end it at any time.
        </p>
      </div>
      <Approve />
      <NoUsdc />
    </section>
  );
}

/** Stands on every page of the app while something is not paid or not covered, with the one button that puts it right. */
export function Owed() {
  const { me, sign, refresh, pocket } = useAccount();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [raise, setRaise] = useState(false);
  if (!me || !pocket || (!me.owes && !me.gone)) return null;
  const act = async (go: () => Promise<unknown>) => { setBusy(true); setError(null); try { await go(); } catch (e) { setError(e); } finally { setBusy(false); } };
  const again = () => act(async () => { await post('/api/landed'); const m = await refresh(true); if (m?.owes) throw new Error(m.owes.says); });
  const live = BigInt(me.left) > 0n || me.open;
  // The USDC is missing: nothing to sign, only something to put back. Everything else needs one signature.
  const short = me.owes && (me.owes.why === 'usdc' || me.owes.why === 'aside' || me.owes.why === 'account');
  return (
    <div className="wrap">
      <div className="sheet owed" role="status">
        <div>
          <h3 className="nm">{me.owes ? `${usdc(me.owes.amount, 4)} USDC for your last answers is not paid yet` : 'The approval in your wallet is gone or lower than it was'}</h3>
          <p className="small">
            {me.owes ? `${me.owes.says} ${short ? 'Put USDC in your wallet and press the button.' : 'One signature puts it right.'} New answers wait until then.`
              : `Something is still open here that needs ${usdc(me.needed, 4)} USDC approved. Approve it again, or end it on the page about your limit.`}
          </p>
        </div>
        <div className="does">
          {short ? <button className="btn btn-fill sm" type="button" aria-disabled={busy ? 'true' : undefined} onClick={() => void again()}>{busy ? 'One moment' : 'Pay it now'}</button>
            : live && me.record && me.owes?.why !== 'low' ? <button className="btn btn-fill sm" type="button" aria-disabled={busy ? 'true' : undefined} onClick={() => void act(() => sign('/api/renew', {}, WANT.renew))}>{busy ? 'Waiting for Solana' : 'Approve again'}</button>
              : me.owes ? <button className="btn btn-fill sm" type="button" onClick={() => setRaise(true)}>Set a new limit</button>
                : <button className="btn btn-fill sm" type="button" aria-disabled={busy ? 'true' : undefined} onClick={() => void act(() => sign('/api/renew', {}, WANT.renew))}>{busy ? 'Waiting for Solana' : 'Approve again'}</button>}
          <a className="btn btn-line sm" href="/app/limit">Your limit</a>
        </div>
        <Problem error={error} />
      </div>
      {raise ? <LimitDialog title="Set a new limit" says="What is open is paid first, out of the new limit." shut={() => setRaise(false)} /> : null}
    </div>
  );
}

export function LimitDialog({ title, says, shut }: { title: string; says: string; shut: () => void }) {
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape') shut(); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [shut]);
  return (
    <div className="sign" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => { if (e.target === e.currentTarget) shut(); }}>
      <div className="sheet">
        <h3>{title}</h3>
        <p className="small">{says}</p>
        <Approve onDone={shut} />
        <NoUsdc />
        <div className="row"><button className="btn btn-line sm" type="button" onClick={shut}>Not now</button></div>
      </div>
    </div>
  );
}

/** A problem with money, with the way out next to it. Any other problem is only said. */
export function MoneyProblem({ error }: { error: unknown }) {
  const { me } = useAccount();
  const [open, setOpen] = useState(false);
  const why = error instanceof Trouble && error.code === 'money' ? error.why : undefined;
  if (!error) return null;
  if (why === 'owes') return null;
  const canSet = why === 'limit' || why === 'time' || why === 'low';
  return (
    <>
      <Problem error={error} />
      {canSet ? <p style={{ marginTop: 10 }}><button className="btn btn-fill sm" type="button" onClick={() => setOpen(true)}>{why === 'low' ? 'Raise the limit' : 'Set a limit'}</button></p> : null}
      {why === 'usdc' && me?.open && BigInt(me.usdc.amount) === 0n ? <NoUsdc /> : null}
      {open ? <LimitDialog title={why === 'low' ? 'Raise the limit' : 'Set a limit'} says="Your USDC stays in your wallet. This is the most Ferus may take from it for what you use, until the time you pick." shut={() => setOpen(false)} /> : null}
    </>
  );
}

/** Asked before everything is ended at once. */
export function EndAll({ shut }: { shut: () => void }) {
  const { me, sign } = useAccount();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (!me) return null;
  const work = me.parts.filter((p) => p.kind !== 'bounty' && p.state !== 'waiting').length, prizes = me.parts.filter((p) => p.kind === 'bounty').length;
  return (
    <Sure title="End everything" goWords="Sign the end" busy={busy} shut={shut} go={() => { setBusy(true); setError(null); void sign('/api/end', {}, WANT.end).then(shut, setError).finally(() => setBusy(false)); }}>
      <p className="small">One signature takes back the whole approval. Your USDC is in your wallet and stays there. Answers you already have are paid first.</p>
      {work ? <p className="small">Jobs that are running stop and cost nothing, and repeats end.</p> : null}
      {prizes ? <p className="small">Your {prizes === 1 ? 'bounty is' : 'bounties are'} not covered any more, and everybody can see that. A prize somebody already won is still owed.</p> : null}
      <Problem error={error} />
    </Sure>
  );
}
export const untilWords = (until: number): string => {
  const h = (until * 1000 - Date.now()) / 3_600_000;
  return `${when(until)}, ${h < 1 ? 'in less than an hour' : h < 48 ? `in ${Math.round(h)} hours` : `in ${Math.round(h / 24)} days`}`;
};
