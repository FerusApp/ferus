/** Reads every file that git keeps and looks for words that do not belong here. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const root = new URL('..', import.meta.url).pathname;
/** What nine other AIs answered in the 200 question test, word for word. Those are their words and not ours. */
const ANSWERS = 'straight-test/answers.jsonl';
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
  .split('\n').filter((f) => f && f !== ANSWERS && !/(^|\/)(package-lock\.json|Cargo\.lock)$|\.(png|jpg|jpeg|webp|avif|woff2?|ico|pdf|docx|xlsx|so)$/.test(f) && existsSync(join(root, f)) && statSync(join(root, f)).size < 3_000_000);
const read = (f: string) => readFileSync(join(root, f), 'utf8');

test('no word from the private list is in any file', (t) => {
  const list = join(homedir(), '.ferus-forbidden.txt');
  if (!existsSync(list)) return t.skip('there is no list on this machine');
  const words = readFileSync(list, 'utf8').split('\n').map((x) => x.trim()).filter(Boolean);
  const any = new RegExp(`\\b(${words.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i');
  const found: string[] = [];
  for (const f of files) {
    if (any.test(f)) found.push(f);
    read(f).split('\n').forEach((l, i) => { if (any.test(l)) found.push(`${f}:${i + 1}`); });
  }
  assert.deepEqual(found, []);
});

test('texts have no long dashes and no emojis', () => {
  const found: string[] = [];
  for (const f of files) read(f).split('\n').forEach((l, i) => { if (/[\u2013\u2014]|\p{Extended_Pictographic}/u.test(l.replace(/[©®™↔↕↗↘↖↙▶◀✓✔✕✖☰]/g, ''))) found.push(`${f}:${i + 1}`); });
  assert.deepEqual(found, []);
});

/** Only what a visitor can read. Code may use its own words. The one place that says where the token is bought is links.ts. */
const pages = files.filter((f) => /^(web\/(app|src|content)\/|docs\/|packages\/[^/]+\/README\.md$|straight-test\/README\.md$|README\.md$)/.test(f) && /\.(tsx?|md|html|json)$/.test(f));
const never: [RegExp, string][] = [
  [/API keys?\b/i, 'say access token'], [/pump\.?fun/i, 'no launch place'], [/coming soon/i, 'show nothing that is not there'],
  [/\b(unstoppable|untraceable|risk[- ]free|100 ?%)/i, 'no such promise'], [/creator fees?/i, 'not mentioned'],
  [/\b(ethereum|base chain|polygon|arbitrum|bnb chain)\b/i, 'Solana only'], [/[\w.+-]+@[a-z0-9-]+\.(com|app|io|org|net)\b/i, 'no contact address is invented'],
  [/\btelegram\b/i, 'not used'],
  [/(?<!not a )(?<!no )\bguarantees?d?\b|\banonymous\b|\bprivate\b/i, 'no such promise'], [/\bsafe(ly|r|st)?\b/i, 'say what actually happens'],
  [/\b(gates?|guards?|shields?|vaults?|seals?)\b/i, 'not a word of this house'], [/no (limits|rules)\b/i, 'there are rules'],
];
/** A length in a style is not a sentence: width "100%" is no promise to anybody. Only a bare length is let through. */
const words = (line: string): string => line.replace(/(['"])(?:[\d.]+%|calc\([^'"]*\))\1/g, '""');
test('pages keep to the words of the house', () => {
  const found: string[] = [];
  for (const f of pages) read(f).split('\n').forEach((l, i) => { for (const [re, why] of never) if (re.test(words(l)) && !(why === 'no launch place' && f === 'web/src/links.ts')) found.push(`${f}:${i + 1} ${why}`); });
  assert.deepEqual(found, []);
});
