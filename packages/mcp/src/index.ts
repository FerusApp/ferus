#!/usr/bin/env node
/** Speaks MCP over standard input and output. Set FERUS_TOKEN. FERUS_WALLET and SOLANA_RPC are only needed to order jobs. */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Ferus, signerFromSecret } from 'ferus-sdk';
import { answer, type Setup } from './server.ts';

const url = process.env.FERUS_URL ?? 'https://ferus.app';
const file = process.env.FERUS_WALLET;
const setup: Setup = {
  ferus: new Ferus({ url, ...(process.env.FERUS_TOKEN ? { token: process.env.FERUS_TOKEN } : {}) }), url,
  wallet: file ? signerFromSecret(Uint8Array.from(JSON.parse(readFileSync(file, 'utf8')) as number[])) : undefined, rpc: process.env.SOLANA_RPC, program: process.env.FERUS_PROGRAM,
};
const open = new Set<Promise<void>>();
const lines = createInterface({ input: process.stdin });
lines.on('line', (l) => {
  if (!l.trim()) return;
  const job = (async () => {
    let m: unknown;
    try { m = JSON.parse(l); } catch { m = null; }
    const r = await answer(m, setup);
    if (r) process.stdout.write(`${JSON.stringify(r)}\n`);
  })();
  open.add(job);
  void job.finally(() => open.delete(job));
});
lines.on('close', () => void Promise.all(open).then(() => process.exit(0)));
