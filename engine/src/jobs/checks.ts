/** The test of a job. It is written before the work starts and its hash is on Solana, so nobody can move the bar later. */
import type { Purse, Router } from '../hosts/router.ts';
import { agree } from '../judge.ts';
import { parseCsv } from '../files/write.ts';
import { xlsx } from '../files/read.ts';
import { inSandbox, readInThread } from '../tools/bench.ts';
import { sha } from '../db.ts';
import { NAME } from '../ais/shape.ts';
import { modelById } from '../hosts/catalog.ts';

export type Check =
  | { kind: 'file'; file: string }
  | { kind: 'count'; what: 'rows' | 'words' | 'lines'; least: number; most: number; file: string }
  | { kind: 'columns'; names: string[]; file: string }
  | { kind: 'filled'; column: string; file: string }
  | { kind: 'unique'; column: string; file: string }
  | { kind: 'value'; column: string; row: number; gives: string; file: string }
  | { kind: 'contains'; words: string[]; file: string }
  | { kind: 'without'; words: string[]; file: string }
  | { kind: 'code'; calls: { call: string; gives: string }[]; file: string }
  | { kind: 'plain'; say: string };
export interface JobSpec {
  title: string; task: string; checks: Check[];
  worker: { ai: string; version: number } | null;
  /** For a plain open model. */
  model: string; search: boolean; files: string[]; hires: number;
}
export interface HandedIn { name: string; type: string; bytes: Uint8Array }
export interface Result { say: string; pass: boolean; why: string }

export const KINDS = { md: 'text/markdown', txt: 'text/plain', csv: 'text/csv', json: 'application/json', html: 'text/html', js: 'text/javascript', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } as const;
export const fileName = (x: unknown): string | null => { const n = String(x ?? '').trim().toLowerCase(); return /^[a-z0-9][a-z0-9_-]{0,40}\.(md|txt|csv|json|html|js|xlsx|docx)$/.test(n) ? n : null; };

export class BadSpec extends Error {}
const s = (x: unknown, least: number, most: number, what: string): string => {
  const t = typeof x === 'string' ? x.replace(/[\u0000-\u0008\u000b-\u001f\u200b-\u200f\u202a-\u202e]/g, ' ').trim() : '';
  if (t.length < least) throw new BadSpec(`${what} is missing or too short.`);
  if (t.length > most) throw new BadSpec(`${what} is too long. ${most} letters is the most.`);
  return t;
};
const list = (x: unknown, what: string): string[] => { const l = (Array.isArray(x) ? x : []).map((y) => s(y, 1, 80, what)).slice(0, 20); if (!l.length) throw new BadSpec(`${what} is missing.`); return l; };
const whole = (x: unknown, a: number, b: number, what: string): number => { if (!Number.isInteger(x) || (x as number) < a || (x as number) > b) throw new BadSpec(`${what} has to be a whole number from ${a} to ${b}.`); return x as number; };

export function readSpec(x: any): JobSpec {
  const checks = (Array.isArray(x?.checks) ? x.checks : []).slice(0, 12).map((c: any): Check => {
    if (c?.kind === 'plain') return { kind: 'plain', say: s(c.say, 8, 400, 'A check in plain words') };
    const file = fileName(c?.file);
    if (!file) throw new BadSpec('Every check needs the name of a file, for example list.csv.');
    const table = /\.(csv|xlsx|json)$/.test(file);
    switch (c.kind) {
      case 'file': return { kind: 'file', file };
      case 'count': {
        if (!['rows', 'words', 'lines'].includes(c.what)) throw new BadSpec('Rows, words or lines can be counted.');
        if (c.what === 'rows' && !table) throw new BadSpec('Rows can only be counted in csv, xlsx and json files.');
        const least = whole(c.least, 0, 100_000, 'The least'), most = whole(c.most, 1, 100_000, 'The most');
        if (least > most) throw new BadSpec('The least cannot be more than the most.');
        if (c.what === 'rows' && least > 400) throw new BadSpec('More than 400 rows is too much for one job. Split it into several.');
        if (c.what === 'words' && least > 6000) throw new BadSpec('More than 6000 words is too much for one job. Split it into several.');
        return { kind: 'count', what: c.what, least, most, file };
      }
      case 'columns': return { kind: 'columns', names: list(c.names, 'The name of a column'), file };
      case 'filled': case 'unique': if (!table) throw new BadSpec('Columns only exist in csv, xlsx and json files.'); return { kind: c.kind, column: s(c.column, 1, 80, 'The name of a column'), file };
      case 'value': return { kind: 'value', column: s(c.column, 1, 80, 'The name of a column'), row: whole(c.row, 1, 10_000, 'The row'), gives: s(c.gives, 1, 200, 'The value'), file };
      case 'contains': case 'without': return { kind: c.kind, words: list(c.words, 'A word'), file };
      case 'code': {
        if (!file.endsWith('.js')) throw new BadSpec('Code tests work with js files.');
        const calls = (Array.isArray(c.calls) ? c.calls : []).slice(0, 20).map((k: any) => ({ call: s(k?.call, 3, 300, 'A call'), gives: s(k?.gives, 1, 300, 'A result') }));
        if (!calls.length) throw new BadSpec('A code test needs at least one call.');
        return { kind: 'code', calls, file };
      }
      default: throw new BadSpec('This kind of check does not exist.');
    }
  });
  if (!checks.length) throw new BadSpec('Write at least one check. The money only moves when it passes.');
  if (checks.filter((c: Check) => c.kind === 'plain').length > 5) throw new BadSpec('Five checks in plain words is the most.');
  const worker = x?.worker && NAME.test(String(x.worker.ai)) && Number.isSafeInteger(x.worker.version) ? { ai: String(x.worker.ai), version: x.worker.version as number } : null;
  const model = String(x?.model ?? '');
  if (!worker && !modelById(model)) throw new BadSpec('Pick a worker or a model.');
  return { title: s(x?.title, 3, 80, 'The title'), task: s(x?.task, 20, 6000, 'The job'), checks, worker, model: worker ? '' : model, search: x?.search === true, files: (Array.isArray(x?.files) ? x.files : []).filter((f: unknown): f is string => typeof f === 'string').slice(0, 10), hires: worker && Number.isInteger(x?.hires) ? Math.max(0, Math.min(5, x.hires)) : 0 };
}
export const specHash = (x: JobSpec): string => sha(JSON.stringify(['ferus job 1', x.title, x.task, x.checks.map((c) => Object.entries(c).sort(([a], [b]) => (a < b ? -1 : 1))), x.worker ? [x.worker.ai, x.worker.version] : null, x.model, x.search, x.files, x.hires]));

/** Every check in one plain sentence. This is what people read and what the worker is told. */
export function sayCheck(c: Check): string {
  const q = (l: string[]) => l.map((w) => `"${w}"`).join(', ');
  switch (c.kind) {
    case 'file': return `${c.file} is there and opens`;
    case 'count': return `${c.file} has ${c.least === c.most ? `exactly ${c.least}` : c.most >= 100_000 ? `at least ${c.least}` : `between ${c.least} and ${c.most}`} ${c.what}`;
    case 'columns': return `${c.file} has the columns: ${c.names.join(', ')}`;
    case 'filled': return `Every row of ${c.file} has something in "${c.column}"`;
    case 'unique': return `Nothing in "${c.column}" of ${c.file} is there twice`;
    case 'value': return `Row ${c.row} of ${c.file} has "${c.gives}" in "${c.column}"`;
    case 'contains': return `${c.file} contains the words ${q(c.words)}`;
    case 'without': return `${c.file} does not contain ${q(c.words)}`;
    case 'code': return `The code in ${c.file} gives the right result ${c.calls.length === 1 ? 'once' : `${c.calls.length} times`}: ${c.calls.slice(0, 3).map((k) => `${k.call} is ${k.gives}`).join('; ')}`;
    case 'plain': return c.say;
  }
}

/** A table out of any of the three kinds of files that hold one. The first row names the columns. */
export function table(f: HandedIn): { columns: string[]; rows: Record<string, string>[] } {
  const text = () => new TextDecoder().decode(f.bytes);
  if (f.name.endsWith('.json')) {
    const v = JSON.parse(text()) as unknown;
    const l = Array.isArray(v) ? v : Object.values(v as object).find(Array.isArray);
    if (!Array.isArray(l)) throw new Error('There is no list in it.');
    const rows = l.map((r) => (r && typeof r === 'object' ? Object.fromEntries(Object.entries(r as object).map(([k, x]) => [k, x === null || x === undefined ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x)])) : { value: String(r) }));
    return { columns: [...new Set(rows.flatMap((r) => Object.keys(r)))], rows };
  }
  const all = f.name.endsWith('.xlsx') ? (xlsx(f.bytes)[0]?.rows ?? []) : parseCsv(text());
  const head = (all[0] ?? []).map((h) => h.trim());
  return { columns: head, rows: all.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()]))) };
}
const col = (t: { columns: string[] }, name: string): string | undefined => t.columns.find((c) => c.trim().toLowerCase() === name.trim().toLowerCase());
const textOf = async (f: HandedIn): Promise<string> => (/\.(xlsx|docx|html)$/.test(f.name) ? (await readInThread(f.name, f.bytes)).text : new TextDecoder().decode(f.bytes));

export async function runCheck(c: Check, files: HandedIn[], spec: JobSpec, router: Router, purse: Purse, signal?: AbortSignal): Promise<Result> {
  const say = sayCheck(c);
  const no = (why: string): Result => ({ say, pass: false, why });
  const yes = (why: string): Result => ({ say, pass: true, why });
  try {
    if (c.kind === 'plain') {
      const parts = await Promise.all(files.map(async (f) => `--- ${f.name} ---\n${(await textOf(f)).slice(0, 30_000)}`));
      if (!parts.length) return no('Nothing was handed in.');
      const v = await agree(router, purse, `${spec.title}\n${spec.task}`, parts.join('\n\n'), c.say, signal);
      return { say, pass: v.pass, why: v.why };
    }
    const f = files.find((x) => x.name === c.file);
    if (!f) return no(`${c.file} was not handed in.`);
    switch (c.kind) {
      case 'file': { if (/\.(csv|json|xlsx)$/.test(f.name)) table(f); else if (!(await textOf(f)).trim()) return no('It is empty.'); return yes('It opens.'); }
      case 'count': { const n = c.what === 'rows' ? table(f).rows.length : c.what === 'words' ? ((await textOf(f)).match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0) : (await textOf(f)).split('\n').filter((l) => l.trim()).length; return n >= c.least && n <= c.most ? yes(`It has ${n}.`) : no(`It has ${n}.`); }
      case 'columns': { const t = table(f); const gone = c.names.filter((x) => !col(t, x)); return gone.length ? no(`Missing: ${gone.join(', ')}.`) : yes('All are there.'); }
      case 'filled': { const t = table(f); const k = col(t, c.column); if (!k) return no('There is no such column.'); const i = t.rows.findIndex((r) => !r[k]); return !t.rows.length ? no('There are no rows.') : i < 0 ? yes(`All ${t.rows.length} rows.`) : no(`Row ${i + 1} is empty.`); }
      case 'unique': { const t = table(f); const k = col(t, c.column); if (!k) return no('There is no such column.'); const seen = new Set<string>(); for (const r of t.rows) { const v = (r[k] ?? '').toLowerCase(); if (seen.has(v)) return no(`"${v.slice(0, 60)}" is there twice.`); seen.add(v); } return yes('No repeats.'); }
      case 'value': { const t = table(f); const k = col(t, c.column); const v = k ? t.rows[c.row - 1]?.[k] : undefined; return v?.trim() === c.gives.trim() ? yes('It is.') : no(`It is "${(v ?? 'nothing').slice(0, 80)}".`); }
      case 'contains': { const t = (await textOf(f)).toLowerCase(); const gone = c.words.filter((w) => !t.includes(w.toLowerCase())); return gone.length ? no(`Missing: ${gone.join(', ')}.`) : yes('All are there.'); }
      case 'without': { const t = (await textOf(f)).toLowerCase(); const in_ = c.words.filter((w) => t.includes(w.toLowerCase())); return in_.length ? no(`Found: ${in_.join(', ')}.`) : yes('None found.'); }
      case 'code': { const r = await inSandbox(new TextDecoder().decode(f.bytes).replace(/^\s*export\s+(default\s+)?/gm, ''), c.calls); const bad = r.tests!.find((t) => !t.pass); return bad ? no(`${bad.call} gave ${bad.got.slice(0, 100)} and not ${bad.gives}.`) : yes('All results are right.'); }
    }
  } catch (e) {
    if ((e as Error).name === 'NoHost' || (e as Error).name === 'AbortError') throw e;
    return no(`It cannot be read: ${(e as Error).message.slice(0, 160)}`);
  }
}
