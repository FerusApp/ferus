/**
 * Every code sample of the documentation, run for real against a whole Ferus with the program in memory and stand-in hosts.
 * The text that runs is the text the page shows. Only addresses are swapped, the one of Ferus and the one of the Solana node,
 * and an access token and a wallet file are put in the environment. The Python package knows the real program by heart, so there
 * the program and the coin of this test are named as well.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { addressBytes, signerFromSecret } from 'ferus-sdk/chain';
import { bench } from '../engine/src/tools/bench.ts';
import { down, up } from '../engine/test/stand.ts';
import { engine } from '../engine/test/whole.ts';
import { USDC } from '../program/tests/world.ts';
import { SAMPLES } from '../web/src/samples.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = join(root, 'tests', '.run');
const went = promisify(execFile);
const FERUS = 'https://ferus.app';
const NODE = 'https://api.mainnet-beta.solana.com';
/** Python needs the one package that signs. On a machine without it these samples are left out, but never where the checks run. */
const PYTHON = process.env.FERUS_PYTHON ?? 'python3';
const python = process.env.CI ? true : await promisify(execFile)(PYTHON, ['-c', 'import cryptography']).then(() => true, () => false);

before(up);
after(async () => { await down(); await bench.close(); });

test('every code sample in the documentation runs', async (t) => {
  const { w, rpc, base: serverUrl, call, signIn, end } = await engine();

  // A Solana node that answers the usual calls out of the chain in memory.
  const node: Server = createServer((q, s) => {
    let body = '';
    q.on('data', (b) => (body += b));
    q.on('end', () => {
      const { id, method, params } = JSON.parse(body) as { id: unknown; method: string; params: unknown[] };
      rpc.call(method, params as never).then(
        (result) => { s.writeHead(200, { 'content-type': 'application/json' }); s.end(JSON.stringify({ jsonrpc: '2.0', id, result })); },
        (e: unknown) => { s.writeHead(200, { 'content-type': 'application/json' }); s.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32_000, message: (e as Error).message, data: (e as { info?: unknown }).info } })); },
      );
    });
  });
  await new Promise<void>((ok) => node.listen(0, '127.0.0.1', ok));
  const nodeUrl = `http://127.0.0.1:${(node.address() as { port: number }).port}`;

  // One wallet with money, its own session, an access token and a wallet file the way the Solana tools write them.
  const secret = new Uint8Array(randomBytes(32));
  const me = signerFromSecret(secret);
  w.fund(me.address);
  w.tokens(w.usdcOf(me.address), w.usdc, me.address, 200n * USDC);
  await w.allow(me, 100n * USDC);
  const session = await signIn(me);
  await call('POST', '/api/agree', {}, session);
  const token = (await call('POST', '/api/tokens', { name: 'The documentation', most: null }, session)).json.token as string;
  assert.match(token, /^ferus_/);

  rmSync(run, { recursive: true, force: true });
  mkdirSync(run, { recursive: true });
  writeFileSync(join(run, 'wallet.json'), JSON.stringify([...secret, ...addressBytes(me.address)]));

  // The receipts sample reads the last receipt, so there has to be one.
  const asked = await call('POST', '/v1/chat/completions', { model: 'glm-5.3-flash-uncensored', messages: [{ role: 'user', content: 'Say hello.' }] }, token);
  assert.equal(asked.status, 200, asked.text);

  try {
    for (const s of SAMPLES) {
      await t.test(s.id, { skip: s.kind === 'python' && !python ? 'needs Python with the package cryptography' : false }, async () => {
        const code = s.code.replaceAll(FERUS, serverUrl).replaceAll(NODE, nodeUrl);
        if (s.id === 'py-install') {
          const put = readFileSync(join(root, 'packages', 'python', 'pyproject.toml'), 'utf8');
          assert.match(put, /^name = "ferus"$/m);
          assert.match(s.code, /"ferus @ git\+https:\/\/github\.com\/FerusApp\/ferus#subdirectory=packages\/python"$/);
          return;
        }
        if (s.kind === 'shell') {
          const name = /npm install (\S+)/.exec(s.code)?.[1] ?? /npx (\S+)/.exec(s.code)?.[1];
          assert.ok(name, 'a command that names a package');
          const pkg = JSON.parse(readFileSync(join(root, 'packages', name === 'ferus-sdk' ? 'sdk' : name === 'ferus-mcp' ? 'mcp' : 'chatbox', 'package.json'), 'utf8')) as { name: string; bin?: unknown };
          assert.equal(pkg.name, name);
          if (s.code.startsWith('FERUS_TOKEN') || s.code.includes('npx ')) assert.ok(pkg.bin, `${name} can be started with npx`);
          return;
        }
        if (s.kind === 'html') {
          const where = /src="([^"]+)"/.exec(code)?.[1] ?? '';
          assert.ok(where.endsWith('/box.js'), 'the script comes from box.js');
          assert.match(readFileSync(join(root, 'packages', 'chatbox', 'src', 'box.ts'), 'utf8'), /dataset\.box/, 'the box reads data-box');
          const put = JSON.parse(readFileSync(join(root, 'packages', 'chatbox', 'package.json'), 'utf8')) as { scripts?: { build?: string } };
          assert.ok(put.scripts?.build, 'the box is built into the website');
          return;
        }
        const py = s.kind === 'python';
        const file = join(run, `${s.id}.${py ? 'py' : 'mjs'}`);
        writeFileSync(file, `${py ? code.replace(`url="${serverUrl}"`, `url="${serverUrl}", rpc="${nodeUrl}", program="${w.id}", usdc="${w.usdc}"`) : code}\n`);
        const { stdout } = await went(py ? PYTHON : process.execPath, py ? [file] : ['--conditions=source', file], {
          cwd: root,
          timeout: 120_000,
          env: { ...process.env, FERUS_TOKEN: token, FERUS_WALLET: join(run, 'wallet.json'), PYTHONPATH: join(root, 'packages', 'python', 'src'), PYTHONDONTWRITEBYTECODE: '1' },
        });
        assert.ok(stdout.length > 0, 'a sample says something');
      });
    }
  } finally {
    await new Promise<void>((ok) => node.close(() => ok()));
    await end();
  }
});
