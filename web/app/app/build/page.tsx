'use client';
/** Building on Ferus: access tokens for your own programs, and a chat box for your own website. */
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { del, get, post, put, readUsdc, some, usdc, when, type Card } from '../../../src/api.ts';
import { Ready, useAccount } from '../../../src/account.tsx';
import { Copy, Empty, Problem, Sure, Waiting } from '../../../src/bits.tsx';

interface Token { id: string; name: string; made: number; last: number | null; most: string | null; spent: string }
interface Box { id: string; ai: string; aiTitle: string; title: string; sites: string[]; perVisitor: number; mostDay: string; state: 'on' | 'off'; today: { spent: string; questions: number } }

export default function Page() {
  return <Ready what="An access token lets your own program use Ferus within the limit of your wallet. Connect the wallet it should use."><Build /></Ready>;
}

function Build() {
  const { info: card } = useAccount();
  const site = card?.site ?? 'https://ferus.app';
  return (
    <div className="wrap">
      <header style={{ marginBottom: 26 }}>
        <h2 className="big" style={{ fontSize: 30 }}>Build on it</h2>
        <p className="dim" style={{ marginTop: 10, maxWidth: '46em' }}>
          Everything in the app is a plain HTTP call as well. Make an access token, give it a limit, and your own program asks, orders jobs and reads its receipts. What it uses is paid from your wallet, within the limit you approved. Nothing to sign up for.
        </p>
      </header>
      <Tokens site={site} />
      <Boxes site={site} />
      <div className="sheet" style={{ marginTop: 26 }}>
        <h3 className="nm" style={{ fontSize: 22, marginBottom: 14 }}>Three ways in</h3>
        <div className="two" style={{ gap: 22 }}>
          <div className="doc">
            <h4 className="nm" style={{ fontSize: 18, marginBottom: 8 }}>The way you already know</h4>
            <p className="small">Any program that speaks to a chat API speaks to Ferus. Point it at the address below and use your access token where it wants a token.</p>
            <Copy text={`${site}/v1/chat/completions`} label="Copy" />
          </div>
          <div className="doc">
            <h4 className="nm" style={{ fontSize: 18, marginBottom: 8 }}>In JavaScript or Python</h4>
            <p className="small">One package each, and asking needs no wallet in your program.</p>
            <Copy text="npm install ferus-sdk" label="Copy" />
            <Copy text='pip install "ferus @ git+https://github.com/FerusApp/ferus#subdirectory=packages/python"' label="Copy" />
          </div>
          <div className="doc">
            <h4 className="nm" style={{ fontSize: 18, marginBottom: 8 }}>In your coding assistant</h4>
            <p className="small">The tools of Ferus inside anything that speaks MCP.</p>
            <Copy text="npx ferus-mcp" label="Copy" />
          </div>
          <div className="doc">
            <h4 className="nm" style={{ fontSize: 18, marginBottom: 8 }}>Everything else</h4>
            <p className="small">Jobs, bounties, receipts and the family line are all in the <Link href="/docs" style={{ textDecoration: 'underline' }}>documentation</Link>.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function Tokens({ site }: { site: string }) {
  const [list, setList] = useState<Token[] | null>(null);
  const [name, setName] = useState('');
  const [most, setMost] = useState('');
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [end, setEnd] = useState<Token | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    try { setList(await get<Token[]>('/api/tokens')); } catch (e) { setError(e); setList((l) => l ?? []); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const make = async () => {
    setBusy(true);
    setError(null);
    try {
      const micro = most.trim() ? readUsdc(most) : null;
      if (most.trim() && micro === null) throw new Error('Write the limit as a number of USDC, for example 25.');
      const r = await post<{ token: string; id: string }>('/api/tokens', { name: name.trim() || 'Access token', most: micro === null ? null : String(micro) });
      setFresh(r.token);
      setName('');
      setMost('');
      await load();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <section className="sheet" style={{ marginBottom: 26 }}>
      <h3 className="nm" style={{ fontSize: 22, marginBottom: 8 }}>Access tokens</h3>
      <p className="small" style={{ marginBottom: 16 }}>A token can only use what is left of the limit you approved. Give it a smaller limit of its own and it stops there, whatever happens in your program.</p>
      {fresh ? (
        <div className="note" style={{ marginBottom: 18 }}>
          <p style={{ marginBottom: 10 }}>Here it is, once. Keep it somewhere only you can read, it cannot be shown again.</p>
          <Copy text={fresh} label="Copy the token" wide />
          <p className="small" style={{ marginTop: 10 }}>Use it as the bearer token against <span className="mono">{site}/v1</span>, or as FERUS_TOKEN for the package and the MCP server.</p>
          <button className="btn btn-line xs" type="button" style={{ marginTop: 12 }} onClick={() => setFresh(null)}>Hide it</button>
        </div>
      ) : null}
      {list === null ? <Waiting /> : list.length ? (
        <table className="list stack">
          <thead><tr><th>Name</th><th>Spent</th><th>Limit</th><th>Last used</th><th /></tr></thead>
          <tbody>
            {list.map((t) => (
              <tr key={t.id}>
                <td>{t.name}<br /><span className="small">made {when(t.made)}</span></td>
                <td data-l="Spent">{usdc(t.spent, 4)} USDC</td>
                <td data-l="Limit">{t.most === null ? 'none' : `${usdc(t.most)} USDC`}</td>
                <td className="small" data-l="Last used">{t.last ? when(t.last) : 'not yet'}</td>
                <td style={{ textAlign: 'right' }}><button className="btn btn-line xs" type="button" onClick={() => setEnd(t)}>End it</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="small">No token yet.</p>}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 18 }}>
        <label className="f" style={{ flex: '1 1 220px' }}><span>What it is for</span><input type="text" value={name} maxLength={60} placeholder="My website" onChange={(e) => setName(e.target.value)} /></label>
        <label className="f" style={{ flex: '0 1 200px' }}><span>It may spend, in USDC</span><input type="text" inputMode="decimal" value={most} placeholder="no limit" onChange={(e) => setMost(e.target.value)} /></label>
        <button className="btn btn-fill sm" type="button" aria-disabled={busy ? 'true' : undefined} onClick={() => void make()}>{busy ? 'One moment' : 'Make a token'}</button>
      </div>
      <Problem error={error} />
      {end ? (
        <Sure title={`End "${end.name}"`} goWords="End it" shut={() => setEnd(null)} go={() => { const t = end; setEnd(null); void del(`/api/tokens/${t.id}`).then(load, setError); }}>
          <p className="small">Anything still using this token stops working at once. What it has already spent stays in your receipts.</p>
        </Sure>
      ) : null}
    </section>
  );
}

function Boxes({ site }: { site: string }) {
  const [list, setList] = useState<Box[] | null>(null);
  const [ais, setAis] = useState<Card[]>([]);
  const [open, setOpen] = useState<Partial<Box> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    try { setList(await get<Box[]>('/api/boxes')); } catch (e) { setError(e); setList((l) => l ?? []); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void get<{ cards: Card[] }>('/api/store?sort=best').then((r) => setAis(r.cards), () => {}); }, []);

  const save = async (b: Partial<Box>) => {
    setBusy(true);
    setError(null);
    try {
      const body = { ai: b.ai, title: b.title, sites: b.sites, perVisitor: b.perVisitor, mostDay: b.mostDay, state: b.state ?? 'on' };
      if (b.id) await put(`/api/boxes/${b.id}`, body);
      else await post('/api/boxes', body);
      setOpen(null);
      await load();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <section className="sheet">
      <h3 className="nm" style={{ fontSize: 22, marginBottom: 8 }}>A chat box on your own website</h3>
      <p className="small" style={{ marginBottom: 16 }}>One line of HTML and one of your AIs answers on your site. Your visitors need no wallet and pay nothing. Their questions are paid within your limit, and you set how much a day.</p>
      {list === null ? <Waiting /> : null}
      {list && !list.length && !open ? (
        <Empty title="No chat box yet">
          <p>Pick an AI, name the website it may appear on, and paste one line into your page.</p>
          <button className="btn btn-fill" type="button" onClick={() => setOpen({ perVisitor: 10, mostDay: '1000000', sites: [], title: 'Ask us', ai: ais[0]?.name })}>Make one</button>
        </Empty>
      ) : null}
      <div className="rows" style={{ gap: 18 }}>
        {list?.map((b) => (
          <div className="sheet flat" key={b.id}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <h4 className="nm" style={{ fontSize: 19 }}>{b.title}</h4>
              <span className="small">{b.aiTitle}</span>
              <span className={`pill ${b.state === 'on' ? 'good' : 'warn'}`}>{b.state === 'on' ? 'on' : 'off'}</span>
              <span className="small" style={{ marginLeft: 'auto' }}>today {b.today.questions} {b.today.questions === 1 ? 'question' : 'questions'}, {usdc(b.today.spent, 4)} USDC</span>
            </div>
            <p className="small" style={{ marginTop: 8 }}>{b.sites.join(', ')} · {some(b.perVisitor, 'question')} a visitor a day · up to {usdc(b.mostDay)} USDC a day</p>
            <div style={{ marginTop: 12 }}>
              <Copy text={`<script src="${site}/box.js" data-box="${b.id}" async></script>`} label="Copy the line" wide />
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
              <button className="btn btn-line xs" type="button" onClick={() => setOpen(b)}>Change it</button>
              <button className="btn btn-line xs" type="button" onClick={() => void save({ ...b, state: b.state === 'on' ? 'off' : 'on' })}>{b.state === 'on' ? 'Switch it off' : 'Switch it on'}</button>
              <button className="btn btn-line xs" type="button" onClick={() => void del(`/api/boxes/${b.id}`).then(load, setError)}>Take it away</button>
            </div>
          </div>
        ))}
      </div>
      {list?.length && !open ? (
        <button className="btn btn-line sm" style={{ marginTop: 18 }} type="button" onClick={() => setOpen({ perVisitor: 10, mostDay: '1000000', sites: [], title: 'Ask us', ai: ais[0]?.name })}>One more box</button>
      ) : null}
      {open ? <Edit box={open} ais={ais} busy={busy} shut={() => setOpen(null)} save={save} /> : null}
      <Problem error={error} />
    </section>
  );
}

function Edit({ box, ais, busy, shut, save }: { box: Partial<Box>; ais: Card[]; busy: boolean; shut: () => void; save: (b: Partial<Box>) => Promise<void> }) {
  const [ai, setAi] = useState(box.ai ?? '');
  const [title, setTitle] = useState(box.title ?? 'Ask us');
  const [sites, setSites] = useState((box.sites ?? []).join(', '));
  const [per, setPer] = useState(box.perVisitor ?? 10);
  const [day, setDay] = useState(box.mostDay ? usdc(box.mostDay) : '1');
  const micro = readUsdc(day);
  useEffect(() => { if (!ai && ais.length) setAi(ais[0]!.name); }, [ai, ais]);
  return (
    <div className="sheet flat" style={{ marginTop: 18 }}>
      <h4 className="nm" style={{ fontSize: 19, marginBottom: 14 }}>{box.id ? 'Change this box' : 'A new chat box'}</h4>
      <div className="two">
        <label className="f"><span>Which AI answers</span>
          <select value={ai} onChange={(e) => setAi(e.target.value)}>
            {ais.map((a) => <option key={a.name} value={a.name}>{a.title}</option>)}
          </select>
        </label>
        <label className="f"><span>What the button says</span><input type="text" value={title} maxLength={40} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="f"><span>Websites it may appear on</span><input type="text" value={sites} placeholder="https://yoursite.com" onChange={(e) => setSites(e.target.value)} /></label>
        <label className="f"><span>Questions a visitor gets a day</span><input type="number" value={per} min={1} max={500} onChange={(e) => setPer(Math.max(1, Math.min(500, Number(e.target.value))))} /></label>
        <label className="f"><span>Most it may cost in a day, in USDC</span><input type="text" inputMode="decimal" value={day} onChange={(e) => setDay(e.target.value)} /></label>
      </div>
      <p className="small" style={{ marginTop: 12 }}>When a day is spent the box says so kindly and comes back the next day. Visitors are never followed: only a number that changes every day is counted.</p>
      <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
        <button className="btn btn-line sm" type="button" onClick={shut}>Not now</button>
        <button className="btn btn-fill sm" type="button" aria-disabled={busy || !ai || !micro ? 'true' : undefined} onClick={() => void save({ ...box, ai, title, sites: sites.split(',').map((s) => s.trim()).filter(Boolean), perVisitor: per, mostDay: String(micro ?? 0n) })}>
          {busy ? 'One moment' : box.id ? 'Keep it' : 'Make the box'}
        </button>
      </div>
    </div>
  );
}
