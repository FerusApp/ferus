'use client';
/** Who is here, what the wallet approved, and the one path from no wallet to a wallet that can pay. */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { get, getSession, info, onSession, post, setSession, usdc, type Info, type Me } from './api.ts';
import { connect as connectWallet, onPhone, phoneLink, practice, sendTheirs, WANT, wallets, type Pocket, type Want } from './wallet.ts';
import { Problem, Sure } from './bits.tsx';

interface Account {
  pocket: Pocket | null;
  me: Me | null;
  info: Info | null;
  busy: boolean;
  error: unknown;
  open: (name?: string) => Promise<void>;
  leave: () => Promise<void>;
  agree: () => Promise<void>;
  refresh: (fresh?: boolean) => Promise<Me | null>;
  need: () => Pocket;
  /** Asks the server for a transaction, looks at it, signs it, sends it and tells the server. */
  sign: <T extends { tx: string }>(path: string, body: unknown, want: Want) => Promise<T>;
}
const Here = createContext<Account | null>(null);
export const useAccount = (): Account => {
  const a = useContext(Here);
  if (!a) throw new Error('This belongs inside the app.');
  return a;
};

export function Account({ children }: { children: ReactNode }) {
  const [pocket, setPocket] = useState<Pocket | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [card, setCard] = useState<Info | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => { info().then(setCard, setError); }, []);
  useEffect(() => onSession((s) => { if (!s) { setPocket(null); setMe(null); } }), []);

  const refresh = useCallback(async (fresh = false) => {
    if (!getSession()) return null;
    try { const m = await get<Me>(`/api/me${fresh ? '?fresh=1' : ''}`); setMe(m); return m; } catch (e) { setError(e); return null; }
  }, []);

  // A session that is still good brings the wallet back without any clicking.
  useEffect(() => {
    if (!getSession()) return;
    void (async () => {
      const m = await refresh();
      if (!m) return;
      const was = localStorage.getItem('ferus-wallet');
      try {
        const p = was === 'Practice wallet' ? await practice() : await connectWallet(was ?? undefined);
        if (p.address === m.wallet) setPocket(p);
      } catch { /* the wallet is not in this browser right now */ }
    })();
  }, [refresh]);

  const open = useCallback(async (name?: string) => {
    setBusy(true);
    setError(null);
    try {
      const p = name === 'Practice wallet' ? await practice() : await connectWallet(name);
      localStorage.setItem('ferus-wallet', p.name);
      const { signIn } = await import('./wallet.ts');
      await signIn(p);
      setPocket(p);
      await refresh(true);
    } catch (e) { setError(e); } finally { setBusy(false); }
  }, [refresh]);

  const leave = useCallback(async () => {
    try { await post('/api/signout'); } catch { /* it was over already */ }
    await pocket?.cut?.().catch(() => {});
    setSession(null);
    setPocket(null);
    setMe(null);
  }, [pocket]);

  const agree = useCallback(async () => { await post('/api/agree'); await refresh(true); }, [refresh]);
  const need = useCallback(() => {
    if (!pocket) throw new Error('Please connect your wallet first.');
    return pocket;
  }, [pocket]);

  const sign = useCallback(async <T extends { tx: string }>(path: string, body: unknown, want: Want): Promise<T> => {
    const p = need();
    let r = await post<T & { first?: string }>(path, body);
    // A wallet that was never here makes its record first. That is one more signature, once.
    if (r.first) { await sendTheirs(p, r.first, WANT.first); await post('/api/landed'); r = await post<T>(path, body); }
    // Nothing to sign means that it happened in the meantime.
    if (r.tx) await sendTheirs(p, r.tx, want);
    await post('/api/landed').catch(() => {});
    await refresh(true);
    return r;
  }, [need, refresh]);

  const value = useMemo(() => ({ pocket, me, info: card, busy, error, open, leave, agree, refresh, need, sign }), [pocket, me, card, busy, error, open, leave, agree, refresh, need, sign]);
  return <Here.Provider value={value}>{children}</Here.Provider>;
}

/** The button in the app bar: connect, or what is left of the limit. */
export function Who() {
  const { pocket, me, open, leave, busy, info: card } = useAccount();
  const [ask, setAsk] = useState(false);
  const list = typeof window === 'undefined' ? [] : wallets();
  if (pocket && me) {
    return (
      <>
        <a className={`pill ${me.owes || me.gone ? 'warn' : ''}`} href="/app/limit" title={me.wallet}>{me.owes ? 'Unpaid answers' : me.open ? `${usdc(me.left)} USDC left` : 'Set a limit'}</a>
        <button className="btn btn-line xs" onClick={() => void leave()} type="button">Sign out</button>
      </>
    );
  }
  const only = list.length === 1 && !card?.local;
  return (
    <>
      <button className="btn btn-fill sm" type="button" onClick={() => { if (only) void open(list[0]!.name); else setAsk(true); }} aria-disabled={busy ? 'true' : undefined}>
        {busy ? 'One moment' : 'Connect wallet'}
      </button>
      {ask ? <Pick shut={() => setAsk(false)} /> : null}
    </>
  );
}

/** What there is to connect with, including the wallet for practice when Ferus runs on this machine. */
export function Pick({ shut }: { shut: () => void }) {
  const { open, busy, error, info: card } = useAccount();
  const list = wallets();
  const phone = onPhone();
  return (
    <div className="sign" role="dialog" aria-modal="true" aria-label="Connect a wallet" onMouseDown={(e) => { if (e.target === e.currentTarget) shut(); }}>
      <div className="sheet">
        <h3>Connect a wallet</h3>
        <p className="small">Your wallet is the account. Ferus never sees your secret words, and it signs nothing by itself.</p>
        <div className="rows">
          {list.map((w) => (
            <button key={w.name} className="btn btn-line sm" type="button" style={{ justifyContent: 'flex-start' }} onClick={() => { void open(w.name).then(shut); }} aria-disabled={busy ? 'true' : undefined}>
              {w.icon ? <img src={w.icon} alt="" width={20} height={20} style={{ borderRadius: 5 }} /> : null}{w.name}
            </button>
          ))}
          {!list.length && phone ? <a className="btn btn-fill sm" href={phoneLink()}>Open in Phantom</a> : null}
          {!list.length && !phone ? <p className="note">No wallet answered in this browser. Phantom works as an extension, and on a phone this page opens inside it.</p> : null}
          {card?.local ? (
            <button className="btn btn-soft sm" type="button" style={{ justifyContent: 'flex-start' }} onClick={() => { void open('Practice wallet').then(shut); }}>
              Practice wallet, only on this machine
            </button>
          ) : null}
        </div>
        <Problem error={error} />
        <div className="row"><button className="btn btn-line sm" type="button" onClick={shut}>Not now</button></div>
      </div>
    </div>
  );
}

/** Pages that spend money show this until a wallet is connected and the terms are read. */
export function Ready({ children, what }: { children: ReactNode; what: string }) {
  const { pocket, me, agree } = useAccount();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!pocket || !me) {
    return (
      <>
        <div className="empty">
          <h3>Connect your wallet</h3>
          <p>{what}</p>
          <button className="btn btn-fill" type="button" onClick={() => setAsk(true)}>Connect wallet</button>
        </div>
        {ask ? <Pick shut={() => setAsk(false)} /> : null}
      </>
    );
  }
  if (!me.agreed) {
    return (
      <div className="empty">
        <h3>Two things to read first</h3>
        <p>
          Ferus is new software and you use it at your own risk. Answers come from AI models at other companies, and those companies
          receive what you write. Please read the <a href="/terms" style={{ textDecoration: 'underline' }}>terms</a>, the{' '}
          <a href="/privacy" style={{ textDecoration: 'underline' }}>privacy page</a> and the{' '}
          <a href="/risk" style={{ textDecoration: 'underline' }}>page about risk</a>.
        </p>
        <button className="btn btn-fill" type="button" aria-disabled={busy ? 'true' : undefined} onClick={() => { setBusy(true); void agree().finally(() => setBusy(false)); }}>
          I have read them and accept
        </button>
      </div>
    );
  }
  return <>{children}</>;
}
