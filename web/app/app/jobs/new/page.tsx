'use client';
/** A job that came in from somewhere else, filled in and ready for a signature. */
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Ready } from '../../../../src/account.tsx';
import { Waiting } from '../../../../src/bits.tsx';
import { KINDS, Write, type Check, type Spec } from '../write.tsx';

const text = (v: unknown, most: number) => (typeof v === 'string' ? v.slice(0, most) : undefined);
const words = (v: unknown) => (Array.isArray(v) ? v.filter((w) => typeof w === 'string').map((w: string) => w.slice(0, 80)).slice(0, 20) : []);
const whole = (v: unknown, fall: number) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(1_000_000, Math.round(Number(v)))) : fall);

/** One check, built again from the kinds the form knows, so a field that is missing or wrong cannot reach it. */
function check(raw: unknown): Check | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const c = raw as Record<string, unknown>;
  const kind = KINDS.find(([k]) => k === c.kind)?.[0];
  if (!kind) return null;
  const file = text(c.file, 120) || 'list.csv';
  const column = text(c.column, 80) || 'name';
  switch (kind) {
    case 'count': return { kind, what: c.what === 'words' || c.what === 'lines' ? c.what : 'rows', least: whole(c.least, 1), most: whole(c.most, 100), file };
    case 'columns': return { kind, names: words(c.names).length ? words(c.names) : ['name'], file };
    case 'filled': case 'unique': return { kind, column, file };
    case 'contains': case 'without': return { kind, words: words(c.words), file };
    case 'file': return { kind, file };
    default: return { kind: 'plain', say: text(c.say, 400) ?? '' };
  }
}
/** Whatever stands in the address is a stranger's text: only what fits the form is taken over, the rest is dropped. */
function sieve(raw: unknown): Partial<Spec> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const j = raw as Record<string, unknown>;
  const checks = Array.isArray(j.checks) ? j.checks.map(check).filter((c): c is Check => c !== null).slice(0, 12) : undefined;
  const worker = j.worker && typeof j.worker === 'object' && typeof (j.worker as { ai?: unknown }).ai === 'string'
    ? { ai: (j.worker as { ai: string }).ai.slice(0, 64), version: Number((j.worker as { version?: unknown }).version) || 1 }
    : null;
  const start: Partial<Spec> = { worker };
  const title = text(j.title, 120);
  const task = text(j.task, 20_000);
  const model = text(j.model, 64);
  if (title !== undefined) start.title = title;
  if (task !== undefined) start.task = task;
  if (model !== undefined) start.model = model;
  if (checks?.length) start.checks = checks;
  if (typeof j.search === 'boolean') start.search = j.search;
  return start;
}

export default function Page() {
  const [start, setStart] = useState<Partial<Spec> | null | undefined>(undefined);
  useEffect(() => {
    const h = location.hash.startsWith('#job=') ? decodeURIComponent(location.hash.slice(5)) : '';
    if (!h) { setStart(null); return; }
    try { setStart(sieve(JSON.parse(h))); } catch { setStart(null); }
  }, []);
  if (start === undefined) return <div className="wrap"><Waiting /></div>;
  return (
    <Ready what="Your USDC stays in your wallet until the test has passed. Connect the wallet that pays for this job.">
      <Filled start={start} />
    </Ready>
  );
}

function Filled({ start }: { start: Partial<Spec> | null }) {
  const router = useRouter();
  return <Write start={start} shut={() => router.push('/app/jobs')} />;
}
