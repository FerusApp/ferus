// Writes vectors.json with what ferus-sdk gives, so the Python tests compare with the code the service itself runs.
//   node --conditions=source packages/python/tests/vectors.mjs
import { writeFileSync } from 'node:fs';
import { ASSOCIATED, buildMessage, computeBudget, concat, FerusProgram, fromHex, makeTokenAccount, merkleProof, merkleRoot, receiptLeaf, signerFromSecret, signTransaction, SYSTEM, toBase64, toHex, u32, u64, unsigned } from 'ferus-sdk/chain';

const seed = (n) => new Uint8Array(32).fill(n);
const me = signerFromSecret(seed(7)), other = signerFromSecret(seed(8)), maker = signerFromSecret(seed(9));
const p = new FerusProgram(signerFromSecret(seed(1)).address, signerFromSecret(seed(2)).address), block = signerFromSecret(seed(3)).address;
const spec = fromHex('ab'.repeat(32)), worker = { ai: 'straight-talk', version: 3 }, version = p.version(p.ai(worker.ai), worker.version);
const asked = { nonce: 12n, version, most: 1_250_000n, deadline: 1_800_000_000n, hires: 2, spec };
const tx = (...ix) => toBase64(unsigned(buildMessage(me.address, ix, block)));
const budget = computeBudget(200_000, 10_000n), job = p.job(me.address, asked.nonce);
const pay = (address) => p.payJob(me.address, { job: address, wallet: me.address, payer: me.address, running: true, serviceUsdc: p.source(other.address), parts: [{ index: 0, version, line: [p.source(maker.address)] }] });
const post = p.postJob(me.address, asked), good = tx(...budget, post);

const receipts = Array.from({ length: 5 }, (_, i) => ({ id: `rc_${i}`, wallet: me.address, kind: 'chat', ai: i % 2 ? 'straight-talk' : null, version: i % 2 ? i : null, model: 'glm', host: i === 4 ? 'Zürich "north"\u2028\u007f\n' : 'north', shown: '7320', paid: String(1000 + i), at: '2026-12-27T10:00:00.000Z', words: 'cd'.repeat(32) }));
const leaves = receipts.map(receiptLeaf), root = merkleRoot(leaves), batch = 403n;
const page = new Uint8Array(8 + 200 * 48);
page[0] = 9;
page.set(concat(fromHex(root), u64(1_798_000_000n), u32(receipts.length)), 8 + 3 * 48);

writeFileSync(new URL('vectors.json', import.meta.url), `${JSON.stringify({
  program: p.id, usdc: p.usdc, wallet: me.address, secret: toHex(seed(7)),
  addresses: { usdc: p.source(me.address), version, job, roots: p.rootsPage(batch) },
  job: { nonce: '12', most: '1250000', price: '1.25', deadline: 1_800_000_000, hires: 2, hash: toHex(spec), worker },
  good, signed: toBase64(await signTransaction(Uint8Array.from(atob(good), (c) => c.charCodeAt(0)), [me])),
  plain: tx(p.postJob(me.address, { ...asked, version: SYSTEM, hires: 0 })),
  pay: tx(...budget, makeTokenAccount(me.address, me.address, p.usdc), pay(job)),
  bad: {
    'costs more': tx(...budget, p.postJob(me.address, { ...asked, most: 1_250_001n })),
    'runs longer': tx(...budget, p.postJob(me.address, { ...asked, deadline: 1_900_000_000n })),
    'hires more': tx(...budget, p.postJob(me.address, { ...asked, hires: 3 })),
    'is another job': tx(...budget, p.postJob(me.address, { ...asked, spec: seed(5) })),
    'has another worker': tx(...budget, p.postJob(me.address, { ...asked, version: p.version(p.ai('someone'), 3) })),
    'is done twice': tx(post, post),
    'raises the limit as well': tx(post, p.allow(me.address, 1_000_000_000n, 1_900_000_000n)),
    'pays a job instead': tx(pay(job)),
    'sends SOL as well': tx(post, { program: SYSTEM, accounts: [{ address: me.address, signer: true, writable: true }, { address: other.address, writable: true }], data: concat(u32(2), u64(1_000_000_000n)) }),
    'opens an account for somebody else': tx(post, makeTokenAccount(me.address, other.address, p.usdc)),
    'burns the fee': tx(...computeBudget(1_400_000, 50_000_001n), post),
    'is paid by somebody else': toBase64(unsigned(buildMessage(other.address, [post], block))),
    'is another program': tx({ ...post, program: ASSOCIATED }),
    'has something behind it': toBase64(concat(Uint8Array.from(atob(good), (c) => c.charCodeAt(0)), new Uint8Array(1))),
  },
  receipts: { batch: Number(batch), root, page: toBase64(page), all: receipts.map((receipt, i) => ({ receipt, leaf: leaves[i], proof: merkleProof(leaves, i) })) },
}, null, 1)}\n`);
