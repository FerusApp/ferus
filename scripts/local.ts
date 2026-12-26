/**
 * A whole Ferus on this machine: a Solana of its own, stand-in hosts, the engine and the site. Nothing leaves the machine
 * and nothing costs money.
 *
 *   npm run local               starts it, http://localhost:3400
 *   npm run local -- --fresh    forgets everything from before
 *   npm run local -- --token    also sets the token, so its pages and the perks can be seen
 *   npm run local -- --no-site  without the site
 *   npm run local -- --dev      the site rebuilds itself while you change it
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { LOCAL_DIR, LocalChain } from '../engine/dev/chain.ts';
import { PORTS, StandIn } from '../engine/dev/stand-ins.ts';
import { TOKEN_2022, readConfig } from '../packages/sdk/src/chain/index.ts';

const has = (x: string) => process.argv.includes(x);
const root = new URL('..', import.meta.url).pathname;
const SITE = 'http://localhost:3400';
const children: ChildProcess[] = [];
const chain = new LocalChain();
const hosts: StandIn[] = [];
let ending = false;
async function end(code = 0): Promise<void> {
  if (ending) return;
  ending = true;
  console.log('Stopping.');
  await Promise.all(children.map((c) => new Promise<void>((ok) => { if (c.exitCode !== null || c.signalCode) return ok(); c.once('exit', () => ok()); c.kill('SIGTERM'); setTimeout(() => c.kill('SIGKILL'), 8000).unref(); })));
  await Promise.all(hosts.map((h) => h.close()));
  await chain.stop();
  process.exit(code);
}
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, () => void end());
const run = (what: string, cmd: string, args: string[], cwd: string, env: Record<string, string>) => {
  const c = spawn('nice', ['-n', '10', cmd, ...args], { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'inherit', 'inherit'] });
  c.once('exit', (code) => { if (!ending) { console.error(`${what} stopped (${code}).`); void end(1); } });
  children.push(c);
};
const answers = async (url: string, tries = 240) => { for (let i = 0; i < tries; i++) { try { if ((await fetch(url)).ok) return; } catch { /* not yet */ } if (ending) return; await new Promise((ok) => setTimeout(ok, 250)); } throw new Error(`${url} does not answer.`); };

try {
  const fresh = has('--fresh') || !existsSync(join(LOCAL_DIR, 'ledger', 'genesis.bin'));
  if (fresh) rmSync(join(LOCAL_DIR, 'data'), { recursive: true, force: true });
  console.log('Starting a Solana on this machine.');
  await chain.start({ fresh });
  await chain.init();
  const { state, w, p } = chain;
  if (has('--token') && !readConfig((await chain.rpc.account(p.config))!.data).tokenSet) await chain.send([p.setToken(w.owner.address, state.ferus, TOKEN_2022, 100_000_000_000n)], [w.owner], 200_000);
  for (const [id, port] of Object.entries(PORTS) as [keyof typeof PORTS, number][]) { const h = new StandIn(id, Number(process.env.PACE ?? 14)); await h.listen(port); hosts.push(h); }
  /** Practice money for practice wallets. Lives here and not in the engine, so it can never be online. */
  createServer((q, s) => void (async () => {
    s.setHeader('access-control-allow-origin', SITE);
    s.setHeader('access-control-allow-headers', 'content-type');
    if (q.method !== 'POST') return s.end();
    let b = '';
    for await (const c of q) if ((b += c).length > 500) break;
    try { const { wallet, more } = JSON.parse(b) as { wallet: string; more?: boolean }; if (!more && (await chain.rpc.account(wallet))) return s.end('{"ok":true}'); await chain.drop(wallet, 100_000_000n); if (has('--token')) await chain.giveFerus(wallet, 500_000_000_000n); s.end('{"ok":true}'); } catch (e) { s.statusCode = 400; s.end(JSON.stringify({ error: String(e) })); }
  })()).listen(8920, '127.0.0.1');
  run('The engine', process.execPath, ['--conditions=source', 'src/main.ts'], join(root, 'engine'), {
    FERUS_LOCAL_MODE: '1', PORT: '8921', DATA_DIR: join(LOCAL_DIR, 'data'), SITE, SOLANA_RPC: chain.rpc.url, PROGRAM: state.program, USDC: state.usdc, SETTLER_WALLET: JSON.stringify(state.secrets.settler),
    MARGIN: '2000', PER_USE: '1500', RESERVE: '500', MOST_OPEN: '2000000', FIRST_OPEN: '400000', SETTLE_EVERY: '20', PRIORITY_FEE: '1', EXAM_MODELS: '0', LOCAL_SERVICES: '127.0.0.1:8915',
    ...Object.fromEntries((Object.entries(PORTS) as [string, number][]).flatMap(([id, port]) => [[`HOST_${id.toUpperCase()}_TOKEN`, 'stand-in'], [`HOST_${id.toUpperCase()}_URL`, `http://127.0.0.1:${port}/api/v1`]])),
    ...(has('--token') ? { PERK_FRONT: '100000000000', PERK_SIDE: '100000000000', PERK_ROOM: '100000000000' } : {}),
  });
  await answers('http://127.0.0.1:8921/health');
  if (!has('--no-site')) {
    const web = join(root, 'web');
    if (!has('--dev') && !existsSync(join(web, '.next', 'BUILD_ID'))) { console.log('Run "npm run build" first, or start with --dev.'); await end(1); }
    run('The updates page', process.execPath, [join(root, 'updates', 'server.ts')], root, { PORT: '8930', DATA_DIR: join(LOCAL_DIR, 'updates'), SITE, UPDATES_TOKEN: 'local' });
    run('The site', join(root, 'node_modules', '.bin', 'next'), [has('--dev') ? 'dev' : 'start', '-p', '3400'], web, { ENGINE: 'http://127.0.0.1:8921' });
    await answers(SITE);
  }
  console.log(`\nReady: ${has('--no-site') ? 'http://127.0.0.1:8921' : SITE}\nConnect the practice wallet there. Stop with control and C.\n`);
} catch (e) { console.error(e instanceof Error ? e.message : e); await end(1); }
