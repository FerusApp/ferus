/** What an AI is made of, and the rules every field has to follow. */
import { sha } from '../db.ts';
import { badAddress } from '../tools/reach.ts';
import { DEFAULT_MODEL, modelById } from '../hosts/catalog.ts';
import { USDC } from '../money.ts';

export const TOOLS = ['search', 'files', 'calculator', 'code', 'service'] as const;
export type ToolId = (typeof TOOLS)[number];
export const TOOL_WORDS: Record<ToolId, string> = {
  search: 'Looks things up on the web', files: 'Reads the files its maker added', calculator: 'Works out sums', code: 'Runs small programs in a closed box', service: 'Asks its maker\'s own service',
};
export const CATEGORIES = { everyday: 'Everyday', business: 'Business', writing: 'Writing', learning: 'Learning', code: 'Code', characters: 'Characters', research: 'Research' } as const;
export type Category = keyof typeof CATEGORIES;

export interface AiConfig {
  title: string;
  /** What the page says. */
  about: string;
  category: Category;
  instructions: string;
  questions: string[];
  model: string;
  tools: ToolId[];
  files: string[];
  service: { url: string; says: string } | null;
  /** Shows the instructions on the page. */
  open: boolean;
  /** Short names of AIs it may hire when it works on a job. */
  team: string[];
  /** The AI and version it is built on. */
  base: { ai: string; version: number } | null;
}
export class BadConfig extends Error {
  readonly field: string;
  constructor(field: string, message: string) { super(message); this.name = 'BadConfig'; this.field = field; }
}
const str = (x: unknown): string => (typeof x === 'string' ? x.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]|[\u{e0000}-\u{e007f}]/gu, '').trim() : '');
const text = (x: unknown, field: string, least: number, most: number, what: string, many = false): string => {
  const s = str(x);
  const is = many ? 'are' : 'is';
  if (s.length < least) throw new BadConfig(field, `${what} ${is} too short.`);
  if (s.length > most) throw new BadConfig(field, `${what} ${is} too long. ${most} letters is the most.`);
  return s;
};
export const NAME = /^[a-z0-9](?:[a-z0-9]|-(?!-)){1,30}[a-z0-9]$/;
const TAKEN = new Set(['ferus', 'official', 'admin', 'support', 'help', 'app', 'api', 'docs', 'status', 'terms', 'privacy', 'risk', 'token', 'store', 'chat', 'make', 'jobs', 'bounties', 'limit', 'balance', 'receipts', 'workers', 'earn', 'use', 'build', 'tested', 'maker', 'phantom', 'solana', 'new', 'test', 'null', 'undefined']);
export function checkName(x: unknown): string {
  const n = typeof x === 'string' ? x.trim().toLowerCase() : '';
  if (!NAME.test(n)) throw new BadConfig('name', 'A short name has 3 to 32 small letters, digits or single dashes.');
  if (TAKEN.has(n) || /(^|-)(ferus|phantom|solana|official|support)(-|$)/.test(n)) throw new BadConfig('name', 'This name cannot be used.');
  return n;
}
export const nameFrom = (title: string): string => title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '') || 'my-ai';
/** The most a maker can ask for one use. The program has the same limit. */
export const MOST_AMOUNT = 1000n * USDC;

/** Takes whatever came in and gives back a clean definition, or says which field is wrong. */
export function readConfig(x: any, local: string[] = []): AiConfig {
  const tools = [...new Set(Array.isArray(x?.tools) ? x.tools : [])].filter((t): t is ToolId => TOOLS.includes(t as ToolId)).sort((a, b) => TOOLS.indexOf(a) - TOOLS.indexOf(b));
  const files = [...new Set((Array.isArray(x?.files) ? x.files : []).filter((f: unknown): f is string => typeof f === 'string' && /^\w{8,40}$/.test(f)))] as string[];
  if (files.length > 20) throw new BadConfig('files', 'An AI can have 20 files.');
  if (files.length && !tools.includes('files')) tools.splice(tools.includes('search') ? 1 : 0, 0, 'files');
  if (!files.length && tools.includes('files')) tools.splice(tools.indexOf('files'), 1);
  let service: AiConfig['service'] = null;
  if (tools.includes('service')) {
    const url = str(x?.service?.url);
    const bad = badAddress(url, local);
    if (bad) throw new BadConfig('service', bad);
    if (url.length > 300) throw new BadConfig('service', 'This address is too long.');
    service = { url, says: text(x?.service?.says, 'service', 10, 200, 'The line that says what the service does') };
  }
  const model = typeof x?.model === 'string' && modelById(x.model) ? x.model : x?.model ? null : DEFAULT_MODEL;
  if (!model) throw new BadConfig('model', 'This model is not offered.');
  const base = x?.base && NAME.test(str(x.base.ai)) && Number.isSafeInteger(x.base.version) && x.base.version > 0 ? { ai: str(x.base.ai), version: x.base.version as number } : null;
  return {
    title: text(x?.title, 'title', 2, 40, 'The name'),
    about: text(x?.about, 'about', 20, 400, 'The text for the page'),
    category: Object.hasOwn(CATEGORIES, String(x?.category)) ? (x.category as Category) : 'everyday',
    instructions: text(x?.instructions, 'instructions', 20, 8000, 'The instructions', true),
    questions: (Array.isArray(x?.questions) ? x.questions : []).map(str).filter(Boolean).map((q: string) => q.slice(0, 140)).slice(0, 6),
    model, tools, files, service, open: x?.open === true,
    team: ([...new Set((Array.isArray(x?.team) ? x.team : []).map(str))] as string[]).filter((t) => NAME.test(t)).slice(0, 5),
    base,
  };
}
/** The hash that goes on Solana. Everything that changes what the AI does is in it, the price is not. */
export const contentHash = (c: AiConfig, fileHashes: string[]): string =>
  sha(JSON.stringify(['ferus ai 1', c.title, c.about, c.category, c.instructions, c.questions, c.model, c.tools, fileHashes, c.service ? [c.service.url, c.service.says] : null, c.open, c.team, c.base ? [c.base.ai, c.base.version] : null]));
