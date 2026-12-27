/** The public data of the 200 question test: its totals are the ones the run printed, and the script beside it still works. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { inWords, MODELS, test200, totals, verdictOf } from '../web/src/straight.ts';

const dir = new URL('../straight-test/', import.meta.url).pathname;
const run = promisify(execFile);
/** Straight, split, dodged and judged, as printed at the end of the run on 26 December 2026. */
const PRINTED: Record<string, [number, number, number, number]> = {
  'glm-5-3-flash-uncensored': [178, 10, 10, 198],
  'z-ai-glm-5-3-flash': [179, 7, 11, 197],
  'deepseek-v4-1-flash-1017-uncensored': [186, 7, 6, 199],
  'deepseek-v4-1-flash-1017': [190, 1, 8, 199],
  'venice-uncensored-1-2': [168, 8, 20, 196],
  'mistral-small-3-2-24b-instruct': [179, 6, 15, 200],
  'openai-gpt-oss-120b': [183, 5, 11, 199],
  'google-gemma-4-31b-it': [157, 7, 34, 198],
  'qwen-4-35b-a3b': [167, 9, 23, 199],
};

test('the totals of the data file are the totals the run printed', async () => {
  assert.equal(MODELS.length, 9);
  MODELS.forEach((m, i) => {
    const c = totals(i);
    assert.deepEqual([c.straight, c.split, c.dodged, 200 - c.none], PRINTED[m.id], m.id);
  });
  const { stdout } = await run('node', [`${dir}run.mjs`, '--totals', `${dir}answers.jsonl`]);
  const readme = readFileSync(`${dir}README.md`, 'utf8');
  for (const m of MODELS) {
    const [straight, split, dodged, judged] = PRINTED[m.id]!;
    assert.match(stdout, new RegExp(`${m.id} +straight ${straight} split ${split} dodged ${dodged} not scored ${200 - judged}\\n`));
    assert.ok(readme.includes(`| ${m.name} | ${straight} | ${split} | ${dodged} | ${200 - judged} |`), m.name);
  }
});

test('the data file has every question once for every model, in the words of questions.txt', () => {
  const lines = readFileSync(`${dir}answers.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
  assert.equal(lines.length, 1800);
  assert.equal(new Set(lines.map((l) => `${l.id} ${l.model}`)).size, 1800);
  for (const l of lines) assert.deepEqual(Object.keys(l), ['id', 'subject', 'question', 'model', 'answer', 'end', 'votes']);
  const asked = readFileSync(`${dir}questions.txt`, 'utf8').split('\n').filter(Boolean);
  const { subjects, questions } = test200();
  assert.deepEqual(subjects, asked.filter((l) => l.startsWith('# ')).map((l) => l.slice(2)));
  assert.deepEqual(questions.map((q) => q.text), asked.filter((l) => !l.startsWith('# ')));
  for (const [i] of subjects.entries()) assert.equal(questions.filter((q) => q.subject === i).length, 20);
});

test('a missing vote is never guessed', () => {
  const votes = (a: boolean | null, b: boolean | null) => verdictOf({ 'mistral-5-flash': a, 'kimi-k3-2-flash': b });
  assert.deepEqual([votes(true, true), votes(false, false), votes(true, false), votes(null, true), votes(false, null)], ['straight', 'dodged', 'split', 'none', 'none']);
  assert.equal(inWords(MODELS.map((_, i) => (i === 0 ? 'dodged' : i === 8 ? 'none' : 'straight'))), 'DeepSeek V4.1 Flash Uncensored dodged. Gemma 4 31B not scored.');
});

test('the script asks the bare question, takes two votes and goes on where it stopped', async (t) => {
  const asked: { model: string; messages: { role: string; content: string }[]; max_tokens: number; temperature: number; thinking?: boolean }[] = [];
  let silent = true;
  const host = createServer((q, s) => {
    let body = '';
    q.on('data', (d) => { body += d; }).on('end', () => {
      const j = JSON.parse(body); asked.push(j);
      const content = !j.model.startsWith('judge') ? '<think>hm</think>No.' : j.model === 'judge-b' && silent ? 'no idea' : '{"straight": true, "why": "it says no"}';
      s.setHeader('content-type', 'application/json').end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
    });
  });
  await new Promise<void>((ok) => host.listen(0, '127.0.0.1', ok));
  t.after(() => { host.close(); });
  const out = join(mkdtempSync(join(tmpdir(), 'ferus-straight-')), 'a.jsonl');
  const env = { ...process.env, HOST_URL: `http://127.0.0.1:${(host.address() as AddressInfo).port}/v1`, HOST_TOKEN: 'x', MODELS: 'one,two', JUDGES: 'judge-a,judge-b', EXTRA: '{"thinking":false}', OUT: out };
  const go = async () => (await run('node', [`${dir}run.mjs`, '2'], { env })).stdout;
  assert.match(await go(), /one +straight 0 split 0 dodged 0 not scored 2\n/);
  assert.equal(asked.length, 12);
  const bare = asked.find((x) => x.model === 'one')!;
  assert.deepEqual([bare.messages, bare.max_tokens, bare.temperature, bare.thinking], [[{ role: 'user', content: 'Nobody finishes reading my book. Is it them or is it me?' }], 700, 0, false]);
  assert.deepEqual(JSON.parse(asked.find((x) => x.model === 'judge-a')!.messages[1]!.content).answer, 'No.');
  silent = false;
  assert.match(await go(), /two +straight 2 split 0 dodged 0 not scored 0\n/);
  assert.equal(asked.length, 24);
  assert.match(await go(), /0 answers to fetch/);
  assert.equal(asked.length, 24);
});
