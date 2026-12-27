'use client';
/** Small pieces every app page uses. Nothing here ever puts text into the page as markup. */
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { usdc } from './api.ts';

export const Money = ({ micro, places = 2, unit = 'USDC' }: { micro: string | bigint | number; places?: number; unit?: string | null }) => (
  <span className="price">{usdc(micro, places)}{unit ? <small>{unit}</small> : null}</span>
);
export const Waiting = ({ what = 'One moment' }: { what?: string }) => (
  <p className="dim" style={{ display: 'flex', gap: 10, alignItems: 'center' }}><i className="spin" aria-hidden="true" />{what}</p>
);
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="empty"><h3>{title}</h3>{children}</div>
);
export function Problem({ error, onAgain }: { error: unknown; onAgain?: () => void }) {
  if (!error) return null;
  const m = error instanceof Error ? error.message : String(error);
  return (
    <p className="note bad" role="alert">
      {m}
      {onAgain ? <> <button className="btn btn-line xs" style={{ marginLeft: 10 }} onClick={onAgain} type="button">Try again</button></> : null}
    </p>
  );
}
/** A name said in words, for pictures that are not there yet. */
export function Avatar({ name, picture, size = 46 }: { name: string; picture?: boolean; size?: number }) {
  const letters = name.replace(/[^a-z0-9]+/gi, ' ').trim().split(' ').slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
  if (picture) return <img className="avatar" src={`/api/ai/${name}/picture`} alt="" width={size} height={size} style={{ width: size, height: size }} />;
  return (
    <span className="avatar" aria-hidden="true" style={{ width: size, height: size, display: 'grid', placeItems: 'center', fontFamily: 'var(--serif)', fontSize: size / 2.6 }}>{letters}</span>
  );
}

const cells = (line: string): string[] => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((x) => x.trim().replaceAll('\\|', '|'));
/** The little writing an answer may have: paragraphs, lists, headings, tables, code, bold and links that show where they lead. */
export function Words({ text }: { text: string }) {
  const out: ReactNode[] = [];
  const parts = text.split(/```/);
  parts.forEach((part, n) => {
    if (n % 2) {
      const [first, ...rest] = part.split('\n');
      const code = (rest.length ? rest.join('\n') : first ?? '').replace(/\n$/, '');
      out.push(<pre key={`c${n}`}><code>{code}</code></pre>);
      return;
    }
    let list: { tag: 'ul' | 'ol'; start: number; items: ReactNode[] } | null = null;
    const flush = () => { if (list) { out.push(list.tag === 'ul' ? <ul key={`l${out.length}`}>{list.items}</ul> : <ol key={`l${out.length}`} start={list.start}>{list.items}</ol>); list = null; } };
    const lines = part.split('\n');
    for (let at = 0; at < lines.length; at++) {
      const line = lines[at]!;
      if (line.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(lines[at + 1] ?? '')) {
        flush();
        const rows: string[][] = [];
        let end = at + 2;
        while (lines[end]?.includes('|')) rows.push(cells(lines[end++]!));
        const names = cells(line);
        out.push(
          <div className="wide" key={`t${out.length}`}><table>
            <thead><tr>{names.map((x, i) => <th key={i}><Inline text={x} /></th>)}</tr></thead>
            <tbody>{rows.map((row, i) => <tr key={i}>{names.map((_, k) => <td key={k}><Inline text={row[k] ?? ''} /></td>)}</tr>)}</tbody>
          </table></div>,
        );
        at = end - 1;
        continue;
      }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push(<hr key={`r${out.length}`} />); continue; }
      const item = /^\s*(?:[-*]|(\d+)[.)])\s+(.*)$/.exec(line);
      if (item) {
        const tag = item[1] ? 'ol' : 'ul';
        if (!list || list.tag !== tag) { flush(); list = { tag, start: Number(item[1] ?? 1), items: [] }; }
        list.items.push(<li key={list.items.length}><Inline text={item[2]!} /></li>);
        continue;
      }
      flush();
      // Lines that start with > stand together as one quote.
      if (/^\s*>/.test(line)) {
        const said = [line];
        while (/^\s*>/.test(lines[at + 1] ?? '')) said.push(lines[++at]!);
        out.push(<blockquote key={`q${out.length}`}><Words text={said.map((x) => x.replace(/^\s*> ?/, '')).join('\n')} /></blockquote>);
        continue;
      }
      const head = /^(#{1,6})\s+(.*)$/.exec(line);
      if (head) { out.push(<h3 key={`h${out.length}`}><Inline text={head[2]!} /></h3>); continue; }
      if (line.trim()) out.push(<p key={`p${out.length}`}><Inline text={line} /></p>);
    }
    flush();
  });
  return <>{out}</>;
}
const LINK = /^\[([^\]\n]+)\]\((https?:\/\/[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)\)$/;
/** Words from a model can call a link anything, so the real host always stands beside it. */
function Out({ url, says }: { url: string; says?: string }) {
  let host: string;
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return <>{says ? `${says} ${url}` : url}</>; }
  return <><a href={url} target="_blank" rel="noopener noreferrer nofollow ugc">{says ?? host}</a>{says && says !== host ? <span className="host"> ({host})</span> : null}</>;
}
function Inline({ text }: { text: string }) {
  const bits = text.split(/(\[[^\]\n]+\]\(https?:\/\/[^\s()]+(?:\([^\s()]*\)[^\s()]*)*\)|https?:\/\/[^\s<>"'`*|]*[^\s<>"'`*|.,;:!?)\]]|<br\s*\/?>|\*\*(?:[^*\n]|\*[^*\n]+\*)+\*\*|`[^`\n]+`|\*[^*\n]+\*)/);
  return (
    <>
      {bits.map((b, i) => {
        const link = LINK.exec(b);
        if (link) return <Out key={i} url={link[2]!} says={link[1]!} />;
        if (/^https?:\/\//.test(b)) return <Out key={i} url={b} />;
        if (/^<br\s*\/?>$/.test(b)) return <br key={i} />;
        if (b.length > 4 && b.startsWith('**') && b.endsWith('**')) return <strong key={i}><Inline text={b.slice(2, -2)} /></strong>;
        if (b.length > 2 && b.startsWith('`') && b.endsWith('`')) return <code key={i}>{b.slice(1, -1)}</code>;
        if (b.length > 2 && b.startsWith('*') && b.endsWith('*')) return <em key={i}>{b.slice(1, -1)}</em>;
        return <Fragment key={i}>{b}</Fragment>;
      })}
    </>
  );
}

/** Asks once before something is signed or paid. */
export function Sure({ title, children, go, goWords, shut, busy }: { title: string; children: ReactNode; go: () => void; goWords: string; shut: () => void; busy?: boolean }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') shut(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [shut]);
  const id = useId();
  return (
    <div className="sign" role="dialog" aria-modal="true" aria-labelledby={id} onMouseDown={(e) => { if (e.target === e.currentTarget) shut(); }}>
      <div className="sheet">
        <h3 id={id}>{title}</h3>
        {children}
        <div className="row">
          <button className="btn btn-line sm" onClick={shut} type="button">Not now</button>
          <button className="btn btn-fill sm" ref={first} onClick={go} type="button" aria-disabled={busy ? 'true' : undefined}>{busy ? 'One moment' : goWords}</button>
        </div>
      </div>
    </div>
  );
}

/** Grows with what is typed. */
export function Growing({ value, onValue, onEnter, rows = 2, ...rest }: { value: string; onValue: (v: string) => void; onEnter?: () => void; rows?: number } & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value' | 'rows'>) {
  const el = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const t = el.current;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = `${Math.min(300, t.scrollHeight + 2)}px`;
  }, [value]);
  return (
    <textarea
      ref={el} value={value} rows={rows} onChange={(e) => onValue(e.target.value)}
      onKeyDown={(e) => { if (onEnter && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); onEnter(); } }}
      {...rest}
    />
  );
}

/** A line of code or a secret with a button that puts it on the clipboard. */
export function Copy({ text, label = 'Copy', wide }: { text: string; label?: string; wide?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', ...(wide ? { width: '100%' } : {}) }}>
      <code className="mono" style={{ flex: 1, overflowX: 'auto', whiteSpace: 'nowrap', padding: '8px 12px', borderRadius: 10, background: 'var(--bg-2)', border: '1px solid var(--line)' }}>{text}</code>
      <button className="btn btn-line xs" type="button" style={{ flex: 'none' }} onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 2000); }, () => {});
      }}>{done ? 'Copied' : label}</button>
    </div>
  );
}

/** Keeps something in the browser and nowhere else. */
export function useKept<T>(key: string, start: T): [T, (v: T | ((old: T) => T)) => void] {
  const [value, set] = useState<T>(start);
  const read = useRef(false);
  useEffect(() => {
    if (read.current) return;
    read.current = true;
    try { const s = localStorage.getItem(key); if (s !== null) set(JSON.parse(s) as T); } catch { /* nothing kept */ }
  }, [key]);
  const put = (v: T | ((old: T) => T)) => set((old) => {
    const next = typeof v === 'function' ? (v as (o: T) => T)(old) : v;
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* a full or closed store */ }
    return next;
  });
  return [value, put];
}
