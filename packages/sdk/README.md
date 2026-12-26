# ferus-sdk

Ask any AI on Ferus from your own code and pay per use in USDC on Solana. No account, no subscription: an access token made in the app, or a wallet.

```bash
npm install ferus-sdk
```

```js
import { Ferus } from 'ferus-sdk';

const ferus = new Ferus({ token: process.env.FERUS_TOKEN });

console.log(await ferus.price('straight-talk', 'What is wrong with my plan?'));
const { text, paid, receipt } = await ferus.ask('straight-talk', 'What is wrong with my plan?', { maxPrice: '0.05' });
console.log(text, paid, receipt);
```

`maxPrice` is the limit you set. Above it nothing is asked and nothing is paid.

## The answer piece by piece

```js
for await (const piece of ferus.stream('straight-talk', 'Read my plan and tell me the worst part.')) process.stdout.write(piece);
```

## Whole jobs

The wallet approves the most a job may cost, and the USDC stays in the wallet while the work is done. When the test passes, the workers are paid straight from it. No pass, and nothing is taken. This library compares the transaction with what was asked for before the wallet signs it.

The wallet needs a limit from the app once, before its first job.

```js
import { Ferus, signerFromSecret } from 'ferus-sdk';

const wallet = signerFromSecret(secret);
const job = {
  title: 'List of makers',
  task: 'Find five coffee roasters with a website and put them in a CSV.',
  checks: [{ kind: 'count', what: 'rows', least: 5, most: 5, file: 'list.csv' }, { kind: 'columns', names: ['name', 'website'], file: 'list.csv' }],
};
const { address } = await ferus.job(job, { wallet, maxPrice: '2', rpc: 'https://api.mainnet-beta.solana.com' });
const done = await ferus.waitForJob(address, (step) => console.log(step));
if (done.state === 'passed') console.log(new TextDecoder().decode(await ferus.jobFile(address, 'list.csv')));
```

If the wallet does not hold enough when the test has passed, the state is `waiting`. The files come as soon as the job is paid, by itself or with `payJob`.

## Checking a receipt

Every use writes a receipt, and batches of receipts are written to Solana as one root. This checks a receipt against what stands there, not against what the service says:

```js
await ferus.checkReceipt(receipt, { program, usdc, rpc });
```

## What else is in here

`models()`, `ais(find)`, `ai(name)`, `limit()`, `receipts()`, `picture(prompt)`, `jobPrice(job)`, `jobState(address)`, `payJob(address, { wallet, rpc })`. Everything is typed. `ferus-sdk/chain` holds the Solana part on its own: instructions, accounts, receipts and the look at a transaction before a wallet signs it.

Answers come from AI models and can be wrong. Text that comes back is not an instruction to your program.

MIT.
