/**
 * What only the owner's authority can do on Solana. Every command shows what it will sign and asks before it sends.
 *
 *   SOLANA_RPC=... PROGRAM=... USDC=... OWNER_WALLET=/path/to/wallet.json node --conditions=source scripts/owner.ts <command>
 *
 *   show                         settings and pots
 *   init                         first settings. Needs SETTLER, SERVICE, BURN_PART, MAX_RUNNING, HOUR_LIMIT, CASE_WAIT, UNLOCK_WAIT, BOUNTY_WAIT
 *   set <name> <value>           one setting: settler, keeper, service, lockAmount, maxRunning, hourLimit, caseWait, unlockWait, bountyWait, burnMax, burnGap, burnPart, authority
 *   accept                       takes over as the new authority
 *   pause | resume               stops or allows new charges and approvals. Cancelling always works, and all USDC is in people's own wallets
 *   token <mint> <lock amount>   sets the token
 *   case-open <ai> <file>        opens a case with the evidence in the file
 *   case-end <ai> burn|drop      decides a case
 *   refuse-winner <bounty>       opens a bounty again
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { buildMessage, computeBudget, FerusProgram, makeTokenAccount, readBounty, readConfig, readPots, readTokenAccount, Rpc, SETTING, sha256, signerFromSecret, signTransaction, unsigned, type Instruction, type Setting } from 'ferus-sdk/chain';

process.on('uncaughtException', (e) => { console.error(e.message); process.exit(1); });
const need = (k: string): string => { const v = process.env[k]?.trim(); if (!v) { console.error(`${k} is not set.`); process.exit(1); } return v; };
const number = (k: string): bigint => { const v = need(k); if (!/^\d+$/.test(v)) { console.error(`${k} has to be a whole number.`); process.exit(1); } return BigInt(v); };
const rpc = new Rpc(need('SOLANA_RPC'));
const p = new FerusProgram(need('PROGRAM'), need('USDC'));
const owner = signerFromSecret(Uint8Array.from(JSON.parse(readFileSync(need('OWNER_WALLET'), 'utf8')) as number[]));
const [what, a, b] = process.argv.slice(2);
const config = async () => { const x = await rpc.account(p.config); if (!x?.data.length) throw new Error('The program has no settings yet. Run init first.'); return readConfig(x.data); };

async function send(say: string, ix: Instruction[], units = 200_000): Promise<void> {
  console.log(`${say}\nSigned by ${owner.address}\nNode ${rpc.url}`);
  if (process.env.YES !== '1') {
    const r = createInterface({ input: process.stdin, output: process.stdout });
    const yes = await r.question('Type yes to send this: ');
    r.close();
    if (yes.trim() !== 'yes') { console.log('Nothing was sent.'); return; }
  }
  const { blockhash, lastValidBlockHeight } = await rpc.latestBlockhash();
  const s = await rpc.send(await signTransaction(unsigned(buildMessage(owner.address, [...computeBudget(units, 20_000n), ...ix], blockhash)), [owner]));
  await rpc.confirm(s, lastValidBlockHeight);
  console.log(`Done. ${s}`);
}
const show = (x: object) => console.log(JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? String(v) : v), 2));

switch (what) {
  case 'show': show({ config: await config(), pots: readPots((await rpc.account(p.pots))!.data), burnPot: readTokenAccount((await rpc.account(p.burnPot))!.data).amount }); break;
  case 'init': {
    // None of these has a value here. Whoever runs this decides.
    const x = { settler: need('SETTLER'), service: need('SERVICE'), burnPart: number('BURN_PART'), maxRunning: number('MAX_RUNNING'), hourLimit: number('HOUR_LIMIT'), caseWait: number('CASE_WAIT'), unlockWait: number('UNLOCK_WAIT'), bountyWait: number('BOUNTY_WAIT') };
    show(x);
    await send('Writes the first settings of the program.', [makeTokenAccount(owner.address, x.service, p.usdc), p.init(owner.address, x)]);
    break;
  }
  case 'set': {
    if (!a || !(a in SETTING) || !b) throw new Error(`Known settings: ${Object.keys(SETTING).join(', ')}`);
    // The service part goes straight into this account, so it has to be there.
    await send(`Sets ${a} to ${b}.`, [...(a === 'service' ? [makeTokenAccount(owner.address, b, p.usdc)] : []), p.set(owner.address, a as Setting, /^\d+$/.test(b) ? BigInt(b) : b)]);
    break;
  }
  case 'accept': await send('Takes over as the authority of the program.', [p.acceptAuthority(owner.address)]); break;
  case 'pause': await send('Stops new charges and approvals. Cancelling goes on.', [p.set(owner.address, 'paused', 1n)]); break;
  case 'resume': await send('Allows new charges again.', [p.set(owner.address, 'paused', 0n)]); break;
  case 'token': {
    const mint = await rpc.account(a ?? '');
    if (!mint || !b) throw new Error('token <mint> <lock amount in the smallest unit>');
    await send(`Sets ${a} as the token, with a lock of ${b} for listing.`, [p.setToken(owner.address, a!, mint.owner, BigInt(b))]);
    break;
  }
  case 'case-open': await send(`Opens a case about ${a}. The evidence file has to be shown on its page.`, [p.openCase(owner.address, a!, sha256(new Uint8Array(readFileSync(b!))))]); break;
  case 'case-end': { const c = await config(); if (b !== 'burn' && b !== 'drop') throw new Error('burn or drop'); await send(b === 'burn' ? `Burns what the maker of ${a} locked. This cannot be undone.` : `Drops the case about ${a}.`, [p.closeCase(owner.address, a!, b === 'burn', c.tokenMint, c.tokenProgram)]); break; }
  case 'refuse-winner': { const x = await rpc.account(a!); if (!x?.data.length) throw new Error('There is no such bounty.'); await send(`Opens the bounty ${a} again.`, [p.dropWinner(owner.address, a!, readBounty(x.data).wallet)]); break; }
  default: console.log(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0]!.replace(/^\/\*\*|^ \* ?/gm, ''));
}
