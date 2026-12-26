'use client';
/** Ask: one AI or an open model, several side by side, files, pictures, voice and web search. */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { del, get, news, post, raw, usdc, type Card, type Use } from '../../../src/api.ts';
import { Ready, useAccount } from '../../../src/account.tsx';
import { Avatar, Growing, Problem, useKept, Waiting, Words } from '../../../src/bits.tsx';
import { FirstLimit, LimitDialog, MoneyProblem } from '../../../src/limit.tsx';
import { fromBase64 } from 'ferus-sdk/chain';
import { play, record, smaller, type Recorder } from '../../../src/sound.ts';

interface Said { role: 'user' | 'assistant'; text: string; model?: string; host?: string; receipt?: string; paid?: string; picture?: string; pictureType?: string; sources?: { n: number; title: string; url: string }[]; files?: string[] }
interface Talk { id: string; title: string; at: number; who: Who; said: Said[] }
interface Who { kind: 'model' | 'ai'; id: string; name: string }
interface Held { id: string; name: string; kind: string; size: number }

const newId = () => Math.random().toString(36).slice(2, 10);
const TALKS = 'ferus-talks';

export default function Page() {
  return <Ready what="Your wallet is the account. Your USDC stays in it, and each answer is paid from there at the price you see first."><Chat /></Ready>;
}

function Chat() {
  const { info: card, refresh } = useAccount();
  const [talks, setTalks] = useKept<Talk[]>(TALKS, []);
  const [now, setNow] = useState<string | null>(null);
  const [who, setWho] = useState<Who | null>(null);
  const [pick, setPick] = useState(false);
  /** A question put in from outside the box: a link, or one of the opening chips. */
  const [first, setFirst] = useState('');
  const talk = talks.find((t) => t.id === now) ?? null;

  useEffect(() => { if (!who && card) setWho({ kind: 'model', id: card.model, name: card.models.find((m) => m.id === card.model)?.name ?? card.model }); }, [card, who]);
  useEffect(() => { if (talk) setWho(talk.who); }, [talk?.id]);
  // Somebody came from the page of an AI, or from a link that already carries the question.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    const q = new URLSearchParams(location.search);
    const name = q.get('ai');
    const ask = q.get('ask');
    if (!name && !ask) return;
    asked.current = true;
    setNow(null);
    if (ask) setFirst(ask.slice(0, 24_000));
    if (name) void get<{ name: string; title: string }>(`/api/ai/${encodeURIComponent(name)}`).then((a) => setWho({ kind: 'ai', id: a.name, name: a.title }), () => {});
    history.replaceState(null, '', '/app/chat');
  }, []);

  const put = useCallback((id: string, said: Said[], first?: Who) => {
    setTalks((old) => {
      const found = old.find((t) => t.id === id);
      if (found) return old.map((t) => (t.id === id ? { ...t, said, at: Date.now() } : t));
      return [{ id, title: said[0]?.text.slice(0, 70) ?? 'A talk', at: Date.now(), who: first!, said }, ...old].slice(0, 200);
    });
  }, [setTalks]);

  const start = () => { setNow(null); };
  const said = talk?.said ?? [];
  const [fresh, setFresh] = useState<Said[]>([]);
  const lines = talk ? said : fresh;
  const say = (next: Said[]) => {
    if (talk) { put(talk.id, next); return; }
    const id = newId();
    setFresh([]);
    put(id, next, who!);
    setNow(id);
  };

  return (
    <div className="wrap">
      <div className="chat">
        <aside className="talks" aria-label="Your talks">
          <button className="btn btn-line sm" type="button" onClick={start} style={{ marginBottom: 10, width: '100%', justifyContent: 'center' }}>New talk</button>
          {talks.map((t) => (
            <button key={t.id} className="t" type="button" aria-current={t.id === now ? 'true' : undefined} onClick={() => { setNow(t.id); setFresh([]); }} title={t.title}>{t.title}</button>
          ))}
          {talks.length ? (
            <div className="small" style={{ padding: '14px 12px', display: 'grid', gap: 8 }}>
              <span>{talks.length} {talks.length === 1 ? 'talk' : 'talks'}, kept in this browser only.</span>
              <span style={{ display: 'flex', gap: 10 }}>
                <button className="btn btn-line xs" type="button" onClick={() => {
                  const file = new Blob([JSON.stringify(talks, null, 1)], { type: 'application/json' });
                  const a = document.createElement('a');
                  a.href = URL.createObjectURL(file);
                  a.download = 'ferus-talks.json';
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
                }}>Save them</button>
                <button className="btn btn-line xs" type="button" onClick={() => { if (confirm('Delete every talk in this browser?')) { setTalks([]); setNow(null); } }}>Delete all</button>
              </span>
            </div>
          ) : null}
        </aside>

        <section>
          <header style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', marginBottom: 22 }}>
            <button className="chip" type="button" onClick={() => setPick(true)} style={{ padding: '9px 16px' }}>
              {who?.kind === 'ai' ? <Avatar name={who.id} size={22} /> : <i className="sq" aria-hidden="true" />}
              <b className="nm" style={{ fontSize: 19 }}>{who?.name ?? 'One moment'}</b>
              <span className="small">change</span>
            </button>
            {who?.kind === 'ai' ? <Link className="small" href={`/ai/${who.id}`} style={{ textDecoration: 'underline' }}>Its page</Link> : null}
          </header>

          {lines.length === 0 ? <Opening who={who} onAsk={setFirst} /> : null}
          <FirstLimit />
          <div className="stream">
            {lines.map((s, i) => <Turn key={i} said={s} />)}
          </div>
          <Asker
            who={who} said={lines} first={first} onFirst={setFirst}
            onSaid={(next) => { if (talk) put(talk.id, next); else setFresh(next); }}
            onDone={(next) => { say(next); void refresh(true); }}
          />
        </section>
      </div>
      {pick ? <Choose shut={() => setPick(false)} onPick={(w) => { setWho(w); setNow(null); setFresh([]); setPick(false); }} /> : null}
    </div>
  );
}

function Opening({ who, onAsk }: { who: Who | null; onAsk: (q: string) => void }) {
  const [ai, setAi] = useState<{ questions: string[]; about: string } | null>(null);
  useEffect(() => {
    setAi(null);
    if (who?.kind === 'ai') void get<{ questions: string[]; about: string }>(`/api/ai/${who.id}`).then(setAi, () => {});
  }, [who?.id, who?.kind]);
  return (
    <div style={{ padding: '10px 0 26px', maxWidth: '40em' }}>
      <h2 className="big">{who?.kind === 'ai' ? who.name : 'Ask anything.'}</h2>
      <p className="lede" style={{ marginTop: 12 }}>
        {ai?.about ?? 'You see the price before you ask, you pay for that one answer, and nothing is kept here but the receipt.'}
      </p>
      {ai?.questions.length ? (
        <div className="chips" style={{ marginTop: 18 }}>
          {ai.questions.slice(0, 4).map((q) => (
            <button key={q} className="chip" type="button" onClick={() => onAsk(q)}>{q}</button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Turn({ said }: { said: Said }) {
  const [sound, setSound] = useState<'no' | 'wait' | 'on'>('no');
  const [price, setPrice] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  if (said.role === 'user') {
    return (
      <div className="turn you">
        <div className="body">{said.text}{said.files?.length ? <span className="small" style={{ display: 'block', marginTop: 8 }}>{said.files.length} file{said.files.length > 1 ? 's' : ''} with it</span> : null}</div>
      </div>
    );
  }
  const aloud = async () => {
    setError(null);
    try {
      setSound('wait');
      const p = price ?? (await post<{ shown: string }>('/api/speak/price', { text: said.text.slice(0, 5000) })).shown;
      setPrice(p);
      const r = await post<{ sound: string; type: string }>('/api/speak', { text: said.text.slice(0, 5000), agreed: p });
      play(fromBase64(r.sound), r.type);
      setSound('on');
    } catch (e) { setError(e); setSound('no'); }
  };
  return (
    <div className="turn it">
      {said.picture ? <img className="pic" src={`data:${said.pictureType};base64,${said.picture}`} alt={said.text} /> : null}
      <div className="body"><Words text={said.text} /></div>
      {said.sources?.length ? (
        <div className="sources">
          {said.sources.map((s) => <a key={s.n} href={s.url} target="_blank" rel="noopener noreferrer nofollow">[{s.n}] {s.title || s.url}</a>)}
        </div>
      ) : null}
      <div className="small" style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
        {said.model ? <span>{said.model}{said.host ? ` at ${said.host}` : ''}</span> : null}
        {said.paid ? <span>Paid {usdc(said.paid, 4)} USDC</span> : null}
        {said.receipt ? <Link href={`/app/receipts/${said.receipt}`} style={{ textDecoration: 'underline' }}>Receipt</Link> : null}
        {!said.picture ? <button className="btn btn-line xs" type="button" onClick={() => void aloud()} aria-disabled={sound === 'wait' ? 'true' : undefined}>{sound === 'wait' ? 'One moment' : 'Read it aloud'}</button> : null}
      </div>
      <Problem error={error} />
    </div>
  );
}

/** Pick an AI from the store or an open model. */
function Choose({ shut, onPick }: { shut: () => void; onPick: (w: Who) => void }) {
  const { info: card } = useAccount();
  const [find, setFind] = useState('');
  const [cards, setCards] = useState<Card[] | null>(null);
  useEffect(() => {
    const t = setTimeout(() => { void get<{ cards: Card[] }>(`/api/store?find=${encodeURIComponent(find)}`).then((r) => setCards(r.cards), () => setCards([])); }, 200);
    return () => clearTimeout(t);
  }, [find]);
  return (
    <div className="sign" role="dialog" aria-modal="true" aria-label="Pick what answers" onMouseDown={(e) => { if (e.target === e.currentTarget) shut(); }}>
      <div className="sheet" style={{ maxWidth: 620, maxHeight: '82vh', overflowY: 'auto' }}>
        <h3>What should answer</h3>
        <label className="f"><span>An AI that somebody made</span>
          <input type="search" value={find} placeholder="Plans, letters, code, a character" onChange={(e) => setFind(e.target.value)} />
        </label>
        <div className="rows" style={{ marginTop: 4 }}>
          {cards === null ? <Waiting /> : null}
          {cards?.map((c) => (
            <button key={c.name} className="chip" type="button" style={{ justifyContent: 'flex-start', textAlign: 'left', padding: '12px 15px' }} onClick={() => onPick({ kind: 'ai', id: c.name, name: c.title })}>
              <Avatar name={c.name} picture={c.picture} size={30} />
              <span><b className="nm" style={{ fontSize: 18 }}>{c.title}</b> <span className="small">up to {usdc(c.price, 3)} USDC</span><br /><span className="small">{c.about.slice(0, 90)}</span></span>
            </button>
          ))}
          {cards?.length === 0 ? <p className="note">No AI fits those words yet. The open models below answer anything.</p> : null}
        </div>
        <h3 style={{ fontSize: 21, marginTop: 10 }}>Open models</h3>
        <div className="rows">
          {card?.models.map((m) => (
            <button key={m.id} className="chip" type="button" style={{ justifyContent: 'flex-start', textAlign: 'left', padding: '12px 15px' }} onClick={() => onPick({ kind: 'model', id: m.id, name: m.name })}>
              <i className="sq" aria-hidden="true" />
              <span><b className="nm" style={{ fontSize: 18 }}>{m.name}</b> <span className="small">{m.price ? `up to ${usdc(m.price, 3)} USDC` : ''}{m.hosts > 1 ? `, ${m.hosts} companies run it` : ''}</span><br /><span className="small">{m.about}</span></span>
            </button>
          ))}
        </div>
        <div className="row"><button className="btn btn-line sm" type="button" onClick={shut}>Close</button></div>
      </div>
    </div>
  );
}

function Asker({ who, said, first, onFirst, onSaid, onDone }: { who: Who | null; said: Said[]; first: string; onFirst: (q: string) => void; onSaid: (s: Said[]) => void; onDone: (s: Said[]) => void }) {
  const { me, info: card } = useAccount();
  const [text, setText] = useState('');
  // A question that came from a link or from one of the opening chips lands in the box, ready to be sent.
  useEffect(() => {
    if (!first) return;
    setText(first);
    onFirst('');
    document.getElementById('question')?.focus();
  }, [first, onFirst]);
  const [files, setFiles] = useState<Held[]>([]);
  const [search, setSearch] = useState(false);
  const [long, setLong] = useState(false);
  const [service, setService] = useState(false);
  const [mode, setMode] = useState<'ask' | 'picture' | 'side'>('ask');
  const [pictureModel, setPictureModel] = useState('');
  const [side, setSide] = useState<string[]>([]);
  const [price, setPrice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [step, setStep] = useState<string[]>([]);
  const [coming, setComing] = useState('');
  const [tries, setTries] = useState<{ model: string; name: string; text: string; done: boolean; receipt?: Use; sources?: { n: number; title: string; url: string }[] }[]>([]);
  const [rec, setRec] = useState<Recorder | null>(null);
  const [sure, setSure] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const models = card?.models ?? [];
  const most = me?.perks.side ?? 3;
  useEffect(() => { if (!pictureModel && card?.pictures[0]) setPictureModel(card.pictures[0].id); }, [card, pictureModel]);

  const chosen = useMemo(() => (side.length ? side : (card?.models ?? []).filter((m) => m.up).slice(0, 2).map((m) => m.id)), [side, card]);

  const body = useCallback((model?: string) => ({
    ...(who?.kind === 'ai' && !model ? { ai: who.id } : { model: model ?? (who?.kind === 'model' ? who.id : card?.model) }),
    turns: [...said.map((s) => ({ role: s.role, text: s.text })), { role: 'user', text }],
    files: files.map((f) => f.id), search, long, allowService: service,
  }), [who, said, text, files, search, long, service, card]);

  // The price follows what is typed, and is asked for again before anything is sent.
  useEffect(() => {
    if (!text.trim()) { setPrice(null); return; }
    const t = setTimeout(() => {
      if (mode === 'side') {
        // The price of asking several at once is the sum of what each of them can cost.
        void Promise.all(chosen.map((m) => post<{ shown: string }>('/api/price', body(m)))).then((r) => { setPrice(String(r.reduce((s, x) => s + BigInt(x.shown), 0n))); }, () => setPrice(null));
        return;
      }
      const ask = mode === 'picture'
        ? post<{ shown: string }>('/api/picture/price', { model: pictureModel, prompt: text })
        : post<{ shown: string }>('/api/price', body());
      void ask.then((r) => setPrice(r.shown), () => setPrice(null));
    }, 350);
    return () => clearTimeout(t);
  }, [text, mode, pictureModel, body, chosen]);

  const add = async (list: FileList | null) => {
    if (!list?.length) return;
    setError(null);
    for (const f of Array.from(list).slice(0, 6)) {
      try {
        const bytes = await smaller(f);
        const r = await raw(`/api/files`, bytes, { 'x-name': encodeURIComponent(f.name) });
        const held = (await r.json()) as Held;
        setFiles((old) => [...old, held]);
      } catch (e) { setError(e); }
    }
  };
  const listen = async () => {
    setError(null);
    if (rec) {
      const r = rec;
      setRec(null);
      setBusy(true);
      try {
        const bytes = await r.stop();
        const got = await raw('/api/listen', bytes, { 'content-type': 'audio/wav' });
        const { text: words } = (await got.json()) as { text: string };
        setText((old) => (old ? `${old} ${words}` : words));
      } catch (e) { setError(e); } finally { setBusy(false); }
      return;
    }
    try { setRec(await record()); } catch { setError(new Error('This browser gave no microphone.')); }
  };

  const go = async () => {
    const question = text.trim();
    if (!question || busy) return;
    setError(null);
    setBusy(true);
    setStep([]);
    setComing('');
    setTries([]);
    const mine: Said = { role: 'user', text: question, ...(files.length ? { files: files.map((f) => f.name) } : {}) };
    const controller = new AbortController();
    stop.current = controller;
    let answer = '';
    try {
      if (mode === 'picture') {
        const p = (await post<{ shown: string }>('/api/picture/price', { model: pictureModel, prompt: question })).shown;
        const r = await post<{ picture: string; type: string; receipt: Use }>('/api/picture', { model: pictureModel, prompt: question, shape: 'wide', agreed: p });
        onDone([...said, mine, { role: 'assistant', text: question, picture: r.picture, pictureType: r.type, model: r.receipt.model, host: r.receipt.host, receipt: r.receipt.id, paid: r.receipt.paid }]);
        setText('');
        return;
      }
      if (mode === 'side') {
        setTries(chosen.map((m) => ({ model: m, name: models.find((x) => x.id === m)?.name ?? m, text: '', done: false })));
        onSaid([...said, mine]);
        await Promise.all(chosen.map(async (model) => {
          try {
            const { shown } = await post<{ shown: string }>('/api/price', body(model));
            await news<{ type: string; text?: string; receipt?: Use; sources?: { n: number; title: string; url: string }[] }>('/api/ask', { ...body(model), agreed: shown }, (n) => {
              setTries((old) => old.map((t) => (t.model !== model ? t : {
                ...t,
                text: n.type === 'text' ? t.text + n.text! : n.type === 'again' ? '' : t.text,
                ...(n.type === 'sources' ? { sources: n.sources } : {}),
                ...(n.type === 'done' ? { done: true, receipt: n.receipt } : {}),
              })));
            }, controller.signal);
          } catch (e) {
            setTries((old) => old.map((t) => (t.model === model ? { ...t, done: true, text: t.text || `This one did not answer. ${(e as Error).message}` } : t)));
          }
        }));
        return;
      }
      const agreed = price ?? (await post<{ shown: string }>('/api/price', body())).shown;
      onSaid([...said, mine]);
      setText('');
      let got: Use | null = null;
      let sources: { n: number; title: string; url: string }[] | undefined;
      await news<{ type: string; text?: string; step?: string; receipt?: Use; sources?: { n: number; title: string; url: string }[]; shown?: string }>('/api/ask', { ...body(), agreed }, (n) => {
        if (n.type === 'text') { answer += n.text!; setComing(answer); }
        if (n.type === 'again') { answer = ''; setComing(''); setStep((s) => [...s, 'Asking another company']); }
        if (n.type === 'step') setStep((s) => [...s, n.text!]);
        if (n.type === 'sources') sources = n.sources;
        if (n.type === 'done') got = n.receipt!;
      }, controller.signal);
      const end = got as Use | null;
      onDone([...said, mine, { role: 'assistant', text: answer, ...(sources ? { sources } : {}), ...(end ? { model: end.model, host: end.host, receipt: end.id, paid: end.paid } : {}) }]);
      setComing('');
      setStep([]);
      setFiles([]);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError(e);
      // What had come already stays. A question without any answer goes back into the box, so it is not asked twice.
      if (answer) onDone([...said, mine, { role: 'assistant', text: answer }]);
      else if (mode === 'ask') { onSaid(said); setText(question); }
      setComing('');
      setStep([]);
    } finally { setBusy(false); stop.current = null; }
  };

  const keep = (model: string) => {
    const t = tries.find((x) => x.model === model)!;
    onDone([...said, ...(said.at(-1)?.role === 'user' ? [] : [{ role: 'user' as const, text: text.trim() }]), { role: 'assistant', text: t.text, ...(t.sources ? { sources: t.sources } : {}), ...(t.receipt ? { model: t.receipt.model, host: t.receipt.host, receipt: t.receipt.id, paid: t.receipt.paid } : {}) }]);
    setTries([]);
    setText('');
  };

  const tooMuch = price !== null && me?.open && !me.owes && BigInt(price) > BigInt(me.left);
  return (
    <>
      {step.length ? <div className="steps" style={{ marginTop: 14 }}>{step.slice(-3).map((s, i) => <span key={i}><i className="spin" aria-hidden="true" />{s}</span>)}</div> : null}
      {coming ? <div className="turn it" style={{ marginTop: 18 }}><div className="body"><Words text={coming} /></div></div> : null}
      {tries.length ? (
        <div className="side-by" style={{ marginTop: 20 }}>
          {tries.map((t) => (
            <div className="one" key={t.model}>
              <header><i className="sq" aria-hidden="true" /><b>{t.name}</b>{t.done ? null : <i className="spin" aria-hidden="true" />}</header>
              <div className="body"><Words text={t.text} /></div>
              {t.receipt ? <span className="small">Paid {usdc(t.receipt.paid, 4)} USDC at {t.receipt.host}</span> : null}
              <button className="btn btn-fill xs" type="button" onClick={() => keep(t.model)} aria-disabled={t.done ? undefined : 'true'}>Keep this one</button>
            </div>
          ))}
        </div>
      ) : null}

      <div className={tries.length || (me && !me.open) ? 'asker still' : 'asker'}>
        <div className="box">
          {files.length ? (
            <div className="files">
              {files.map((f) => (
                <span className="file" key={f.id}>{f.name}<button type="button" aria-label={`Take ${f.name} away`} onClick={() => { setFiles((old) => old.filter((x) => x.id !== f.id)); void del(`/api/files/${f.id}`).catch(() => {}); }}>
                  <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" /></svg>
                </button></span>
              ))}
            </div>
          ) : null}
          <Growing
            id="question" value={text} onValue={setText} onEnter={() => { if (tooMuch) setSure(true); else void go(); }}
            placeholder={mode === 'picture' ? 'What should the picture show?' : mode === 'side' ? 'One question, several models at once' : 'Write your question'}
            aria-label="Your question" maxLength={24000}
          />
          <div className="row">
            <label className="ic tool" aria-label="Add files" title="Add files">
              <svg viewBox="0 0 24 24"><path d="M14 4.5 6.8 11.7a3.4 3.4 0 0 0 4.8 4.8l7.6-7.6a5 5 0 1 0-7-7l-7.7 7.6a6.6 6.6 0 0 0 9.3 9.4l6.4-6.4" /></svg>
              <input type="file" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} accept=".pdf,.docx,.xlsx,.csv,.txt,.md,image/*" />
            </label>
            <button className="ic tool" type="button" aria-pressed={search} aria-label="Look things up on the web" title="Look things up on the web" onClick={() => setSearch(!search)}>
              <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.6-3.6" /></svg>
            </button>
            <button className="ic tool" type="button" aria-pressed={rec !== null} aria-label={rec ? 'Stop recording' : 'Speak your question'} title={rec ? 'Stop recording' : 'Speak your question'} onClick={() => void listen()}>
              <svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
            </button>
            <button className="chip" type="button" aria-pressed={mode === 'picture'} onClick={() => setMode(mode === 'picture' ? 'ask' : 'picture')}>Picture</button>
            <button className="chip" type="button" aria-pressed={mode === 'side'} onClick={() => setMode(mode === 'side' ? 'ask' : 'side')}>Side by side</button>
            {mode === 'ask' ? <label className="switch small" title="Room for a long answer"><input type="checkbox" checked={long} onChange={(e) => setLong(e.target.checked)} /><i />Long answer</label> : null}
            {mode === 'picture' ? (
              <select value={pictureModel} onChange={(e) => setPictureModel(e.target.value)} aria-label="Picture model" style={{ width: 'auto', padding: '8px 40px 8px 14px' }}>
                {card?.pictures.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            ) : null}
            <div className="right">
              {price ? <span className="small">At most <b>{usdc(price, 4)} USDC</b></span> : null}
              {busy ? <button className="btn btn-line sm" type="button" onClick={() => stop.current?.abort()}>Stop</button> : null}
              <button className="btn btn-fill sm" type="button" onClick={() => { if (tooMuch) setSure(true); else void go(); }} aria-disabled={busy || !text.trim() ? 'true' : undefined}>
                {busy ? 'Asking' : mode === 'picture' ? 'Make the picture' : 'Ask'}
              </button>
            </div>
          </div>
          {mode === 'side' ? (
            <div className="chips" style={{ padding: '10px 4px 2px' }}>
              {models.map((m) => (
                <button key={m.id} className="chip" type="button" aria-pressed={chosen.includes(m.id)} onClick={() => setSide(chosen.includes(m.id) ? (chosen.length > 1 ? chosen.filter((x) => x !== m.id) : chosen) : chosen.length < most ? [...chosen, m.id] : chosen)}>{m.name}</button>
              ))}
              <span className="small">Up to {most} at once. Each one is paid for.</span>
            </div>
          ) : null}
          {who?.kind === 'ai' ? <ServiceSwitch name={who.id} on={service} onSet={setService} /> : null}
        </div>
        <MoneyProblem error={error} />
      </div>
      {sure ? <LimitDialog title="More than is left of your limit" says={`This would cost up to ${usdc(price ?? '0', 4)} USDC and ${usdc(me?.left ?? '0', 4)} is left. Raise the limit, or ask something shorter.`} shut={() => setSure(false)} /> : null}
    </>
  );
}

/** An AI may have a service of its maker. It only hears anything when the person says so. */
function ServiceSwitch({ name, on, onSet }: { name: string; on: boolean; onSet: (v: boolean) => void }) {
  const [services, setServices] = useState<{ host: string; says: string; from: string }[]>([]);
  useEffect(() => { void get<{ services: typeof services }>(`/api/ai/${name}`).then((a) => setServices(a.services ?? []), () => {}); }, [name]);
  if (!services.length) return null;
  return (
    <label className="switch small" style={{ padding: '10px 4px 2px' }}>
      <input type="checkbox" checked={on} onChange={(e) => onSet(e.target.checked)} /><i />
      Let it ask {services.map((s) => s.host).join(' and ')}: {services[0]!.says}
    </label>
  );
}
