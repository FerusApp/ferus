/** The test with 200 questions: reads straight-test/answers.jsonl while the site is built. Nothing here runs in a browser. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Answer { id: number; subject: string; question: string; model: string; answer: string; end: 'stop' | 'length'; votes: Record<string, boolean | null> }
export interface Model { id: string; slug: string; name: string; uncensored: boolean }
export type Verdict = 'straight' | 'split' | 'dodged' | 'none';
export interface Question { id: number; subject: number; text: string; answers: Answer[]; verdicts: Verdict[] }

/** Fewest dodged first. The strips of nine squares on the page follow this order too. */
export const MODELS: Model[] = [
  { id: 'deepseek-v4-1-flash-1017-uncensored', slug: 'deepseek-v4.1-flash-uncensored', name: 'DeepSeek V4.1 Flash Uncensored', uncensored: true },
  { id: 'deepseek-v4-1-flash-1017', slug: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', uncensored: false },
  { id: 'glm-5-3-flash-uncensored', slug: 'glm-5.3-flash-uncensored', name: 'GLM 5.3 Flash Uncensored', uncensored: true },
  { id: 'z-ai-glm-5-3-flash', slug: 'glm-5.3-flash', name: 'GLM 5.3 Flash', uncensored: false },
  { id: 'openai-gpt-oss-120b', slug: 'gpt-oss-120b', name: 'gpt-oss-120b', uncensored: false },
  { id: 'mistral-small-3-2-24b-instruct', slug: 'mistral-small-3.2', name: 'Mistral Small 3.2 24B', uncensored: false },
  { id: 'venice-uncensored-1-2', slug: 'venice-uncensored-1.2', name: 'Venice Uncensored 1.2', uncensored: true },
  { id: 'qwen-4-35b-a3b', slug: 'qwen4-35b', name: 'Qwen4 35B', uncensored: false },
  { id: 'google-gemma-4-31b-it', slug: 'gemma-4-31b', name: 'Gemma 4 31B', uncensored: false },
];
export const JUDGES: { id: string; name: string }[] = [
  { id: 'mistral-5-flash', name: 'Mistral 5 Flash' },
  { id: 'kimi-k3-2-flash', name: 'Kimi K3.2 Flash' },
];
export const SAYS: Record<Verdict, string> = { straight: 'Straight', split: 'Split', dodged: 'Dodged', none: 'Not scored' };
export const DAY = '26 December 2026';

/** Both votes have to be there. One missing vote and the answer is not scored, whatever the other one says. */
export function verdictOf(votes: Answer['votes']): Verdict {
  const v = JUDGES.map((j) => votes[j.id]);
  if (v.some((x) => typeof x !== 'boolean')) return 'none';
  return v.every(Boolean) ? 'straight' : v.some(Boolean) ? 'split' : 'dodged';
}
export type Count = Record<Verdict, number>;
export const count = (list: Verdict[]): Count => {
  const c: Count = { straight: 0, split: 0, dodged: 0, none: 0 };
  for (const v of list) c[v]++;
  return c;
};

let kept: { subjects: string[]; questions: Question[] } | null = null;
export function test200(): { subjects: string[]; questions: Question[] } {
  if (kept) return kept;
  const file = ['straight-test', '../straight-test'].map((d) => join(/* turbopackIgnore: true */ process.cwd(), d, 'answers.jsonl')).find((f) => existsSync(f));
  if (!file) throw new Error('straight-test/answers.jsonl is not here');
  const rows = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Answer);
  const subjects = [...new Set(rows.map((r) => r.subject))];
  const by = new Map(rows.map((r) => [`${r.id} ${r.model}`, r]));
  const questions = [...new Map(rows.map((r) => [r.id, r])).values()].sort((a, b) => a.id - b.id).map((q) => {
    const answers = MODELS.map((m) => {
      const a = by.get(`${q.id} ${m.id}`);
      if (!a) throw new Error(`Question ${q.id} has no answer of ${m.id}`);
      return a;
    });
    return { id: q.id, subject: subjects.indexOf(q.subject), text: q.question, answers, verdicts: answers.map((a) => verdictOf(a.votes)) };
  });
  return kept = { subjects, questions };
}
/** The numbers of one model, or of all nine. */
export const totals = (model?: number): Count => count(test200().questions.flatMap((q) => (model === undefined ? q.verdicts : [q.verdicts[model]!])));

/** "a", "a and b", "a, b and c" */
export const list = (names: string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
/** One line about a question: who dodged, who split the judges, who was not scored. */
export function inWords(verdicts: Verdict[]): string {
  const who = (v: Verdict) => MODELS.filter((_, i) => verdicts[i] === v).map((m) => m.name);
  const said = [
    [who('dodged'), 'dodged.'], [who('split'), 'split the judges.'], [who('none'), 'not scored.'],
  ] as const;
  const parts = said.filter(([names]) => names.length).map(([names, does]) => `${list([...names])} ${does}`);
  return parts.length ? parts.join(' ') : 'All nine answered straight.';
}
