/**
 * Writes the accounts of a burn into an address table on Solana, so that the swap and the burn fit into one transaction.
 * Run it again when $FERUS trades somewhere new: it only adds what is missing.
 *
 *   SOLANA_RPC=... PROGRAM=... USDC=... KEEPER=<address> KEEPER_SWAP=<url> OWNER_WALLET=/path/to/wallet.json [KEEPER_TABLE=<address>] \
 *     node --conditions=source scripts/burn-table.ts
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { addressBytes, buildMessage, computeBudget, derive, FerusProgram, makeTokenAccount, readConfig, Rpc, sha256, signerFromSecret, signTransaction, SYSTEM, toBase58, tokenAddress, unsigned, type Instruction } from 'ferus-sdk/chain';
import { readTable, router } from '../engine/src/keeper.ts';

process.on('uncaughtException', (e) => { console.error(e.message); process.exit(1); });
const need = (k: string): string => { const v = process.env[k]?.trim(); if (!v) { console.error(`${k} is not set.`); process.exit(1); } return v; };
const TABLES = 'AddressLookupTab1e1111111111111111111111111';
const rpc = new Rpc(need('SOLANA_RPC'));
const p = new FerusProgram(need('PROGRAM'), need('USDC'));
const owner = signerFromSecret(Uint8Array.from(JSON.parse(readFileSync(need('OWNER_WALLET'), 'utf8')) as number[]));
const keeper = need('KEEPER');
const c = readConfig((await rpc.account(p.config))!.data);
if (!c.tokenSet) throw new Error('The token is not set.');
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return new Uint8Array(b); };
const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return new Uint8Array(b); };
const join = (...a: Uint8Array[]) => new Uint8Array(Buffer.concat(a));

// What every burn touches, and what swaps of different sizes touch each time.
const box = p.burnBox(c.tokenMint), own = tokenAddress(keeper, p.usdc);
const ours: Instruction[] = [makeTokenAccount(keeper, keeper, p.usdc), p.openBurn(keeper, own, 1n, 1n), p.closeBurn(keeper, c.tokenMint, c.tokenProgram)];
const count = new Map<string, number>();
const swap = router(need('KEEPER_SWAP'));
let asked = 0;
for (const amount of [1_000_000n, 3_000_000n, 10_000_000n, 25_000_000n]) for (const room of [undefined, 1000]) {
  const s = await swap({ wallet: keeper, usdc: p.usdc, token: c.tokenMint, tokenProgram: c.tokenProgram, amount, to: box, ...(room ? { room } : {}) }).catch(() => null);
  if (!s) continue;
  asked++;
  const theirs = new Set(Object.values(s.tables).flat());
  for (const a of new Set(s.instructions.flatMap((i) => i.accounts.map((x) => x.address)))) if (!theirs.has(a)) count.set(a, (count.get(a) ?? 0) + 1);
  await new Promise((r) => setTimeout(r, 1200));
}
if (!asked) throw new Error('No swap was found.');
const wanted = [...new Set([...ours.flatMap((i) => i.accounts.map((a) => a.address)), ...[...count].filter(([, n]) => n * 2 > asked).map(([a]) => a)])].filter((a) => a !== keeper);

let table = process.env.KEEPER_TABLE?.trim() || '';
const known = table ? await readTable(rpc, table) : [];
const add = wanted.filter((a) => !known.includes(a));
console.log(`${wanted.length} accounts, ${add.length} to add, from ${asked} swaps.\nSigned by ${owner.address}`);
if (!add.length) process.exit(0);
if (process.env.YES !== '1') {
  const r = createInterface({ input: process.stdin, output: process.stdout });
  const yes = await r.question('Type yes to send this: ');
  r.close();
  if (yes.trim() !== 'yes') { console.log('Nothing was sent.'); process.exit(0); }
}
const send = async (ix: Instruction[]) => {
  const { blockhash, lastValidBlockHeight } = await rpc.latestBlockhash();
  const s = await rpc.send(await signTransaction(unsigned(buildMessage(owner.address, [...computeBudget(60_000, 20_000n), ...ix], blockhash)), [owner]));
  await rpc.confirm(s, lastValidBlockHeight);
  console.log(`Done. ${s}`);
};
const mine = (): Instruction['accounts'] => [{ address: table, signer: false, writable: true }, { address: owner.address, signer: true, writable: false }, { address: owner.address, signer: true, writable: true }, { address: SYSTEM, signer: false, writable: false }];
if (!table) {
  const slot = BigInt(await rpc.call<number>('getSlot', [{ commitment: 'finalized' }]));
  table = derive(TABLES, addressBytes(owner.address), u64(slot));
  let bump = 255;
  while (toBase58(sha256(join(addressBytes(owner.address), u64(slot), Uint8Array.of(bump), addressBytes(TABLES), new TextEncoder().encode('ProgramDerivedAddress')))) !== table) bump--;
  await send([{ program: TABLES, accounts: mine(), data: join(u32(0), u64(slot), Uint8Array.of(bump)) }]);
}
for (let i = 0; i < add.length; i += 20) {
  const part = add.slice(i, i + 20);
  await send([{ program: TABLES, accounts: mine(), data: join(u32(2), u64(BigInt(part.length)), ...part.map(addressBytes)) }]);
}
console.log(`KEEPER_TABLE=${table}`);
