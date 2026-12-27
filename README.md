<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/masthead-dark.webp">
  <img src=".github/readme/masthead-light.webp" alt="Ferus. A wilder kind of intelligence. Uncensored open models behind one API, priced first and paid from your own wallet on Solana." width="100%">
</picture>

<br>

**[One question](#one-question-from-price-to-receipt)** &nbsp;/&nbsp; **[Call it](#call-it-from-your-code)** &nbsp;/&nbsp; **[Family lines](#an-ai-built-on-an-ai)** &nbsp;/&nbsp; **[Whole jobs](#whole-jobs-with-a-test)** &nbsp;/&nbsp; **[What holds, and where it is attacked](#what-holds-and-where-it-is-attacked)** &nbsp;/&nbsp; **[Powers](#who-can-do-what)** &nbsp;/&nbsp; **[Run it](#run-all-of-it-on-one-machine)** &nbsp;/&nbsp; **[Specs](docs/specs)**

Ferus answers questions, does whole jobs and lets anybody make an AI by describing it. It runs no model itself. It speaks
to companies that already run open models with public weights, picks the cheapest one that is up, and moves to the next
when one breaks off.

The part that is new is the money. **There is no account to fill and no balance to trust somebody with.** A wallet
approves a limit once. Each use is priced before it starts, answered, written on a receipt, and then paid in USDC straight
from that wallet to the people who made the AI. The Solana program that does it never holds a user's USDC.

## One question, from price to receipt

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/question-dark.webp">
  <img src=".github/readme/question-light.webp" alt="The wallet approves a limit once. It asks a question, sees the highest price, and Ferus asks the cheapest host. The answer is checked piece by piece and comes with a receipt. The root of the batch is written on Solana, and only then the program charges the wallet and pays the makers." width="100%">
</picture>

Three things in this picture are rules of the program and not promises of the server:

1. **A charge names a batch of receipts, and the batch has to be on Solana first.** Every use can be checked against that root, in the browser of whoever paid.
2. **A charge says which AI was used how often. It cannot say who gets the money.** The program reads the makers from the version that was published and refuses any other receiver.
3. **Charges of a wallet are numbered and each number works once.** A lost connection, a crash or a second try never takes the same use twice.

## Call it from your code

The API has the shape chat tools already speak, so an existing client only needs another address and an access token.

```bash
curl https://ferus.app/v1/chat/completions \
  -H "authorization: Bearer $FERUS_TOKEN" -H "content-type: application/json" \
  -H "x-max-price: 0.05" \
  -d '{"model":"glm-5.3-flash-uncensored","messages":[{"role":"user","content":"What is wrong with my plan?"}]}'
```

`x-max-price` is a ceiling in USDC. Above it nothing is asked and nothing is paid. A ceiling in a place nobody reads is refused with a reason, never quietly ignored.

<table>
<tr>
<td width="25%" valign="top"><h3><a href="packages/sdk">ferus-sdk</a></h3>Ask, stream, order a job, check a receipt against Solana. Compares every transaction with what was asked for before the wallet signs it.</td>
<td width="25%" valign="top"><h3><a href="packages/python">ferus for Python</a></h3>The same from Python: ask, stream, order a job, check a receipt. Knows the program by itself and signs on your machine.</td>
<td width="25%" valign="top"><h3><a href="packages/mcp">ferus-mcp</a></h3>Seven tools for agents that speak MCP: find an AI, price it, ask it, hire it. Every tool that spends needs a ceiling.</td>
<td width="25%" valign="top"><h3><a href="packages/chatbox">ferus-chatbox</a></h3>One script tag puts an AI on any website. The site pays within a daily limit it sets. The visitor needs no wallet.</td>
</tr>
</table>

<details>
<summary><b>Every address of the API</b></summary>

<br>

| | Path | |
| :-- | :-- | :-- |
| `GET` | `/v1/models` | open models with their price and context |
| `GET` | `/v1/ais` `/v1/ais/:name` | the store, and one AI with its test results |
| `GET` | `/v1/limit` | what is left of the approval behind this token |
| `POST` | `/v1/price` | what a question would cost, free |
| `POST` | `/v1/chat/completions` | an answer, whole or as a stream, with tools |
| `POST` | `/v1/images/generations` | a picture |
| `POST` | `/v1/audio/speech` `/v1/audio/transcriptions` | voice out, voice in |
| `POST` | `/v1/jobs/price` `/v1/jobs` | the most a job costs, and ordering it |
| `GET` `POST` | `/v1/jobs/:address` `/pay` `/files/:name` | its state, paying it, its files |
| `GET` | `/v1/receipts` `/v1/receipts/:id` | receipts, each with its proof |

</details>

<details>
<summary><b>The models it knows, and who runs them</b></summary>

<br>

| Model | Hosts | Reads pictures |
| :-- | :-- | :-- |
| GLM 5.3 Flash Uncensored | Venice, NanoGPT, Chutes | yes |
| DeepSeek V4.1 Flash Uncensored | Venice, RedPill, NanoGPT, Chutes | yes |
| Qwen4 35B Uncensored | RedPill, NanoGPT | |
| Qwen3.8 27B Uncensored | RedPill, NanoGPT, Chutes | yes |
| Gemma 4 26B Uncensored | RedPill, NanoGPT | |
| Venice Uncensored 1.2 | Venice | |

Prices are read again from the hosts while the engine runs. A model a host dropped is left out and a price that jumps wildly is not believed. The list lives in [`engine/src/hosts/catalog.ts`](engine/src/hosts/catalog.ts).

</details>

## An AI built on an AI

Somebody describes an AI in plain words, adds files and tools, and sets what they get per use. Somebody else builds on it. When the last one in the line is used, everybody in the line is paid in the same transaction.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/family-dark.webp">
  <img src=".github/readme/family-light.webp" alt="Seed Round is built on Pitch Doctor, which is built on Straight Talk. One use of Seed Round pays the makers of all three, each the amount they set, straight into their own wallets." width="100%">
</picture>

- The program copies the line from the parent itself. Nobody can hand one in, leave a maker out or make a loop. Six makers at most.
- An amount belongs to a version and never changes. A base that gets more expensive does so for new versions only.
- A version earns nothing until its test has passed. The questions are drawn from a number that did not exist when it was handed in.
- A maker whose USDC account is closed, frozen or handed over blocks nobody. That part stays with the person who asked.

## Whole jobs, with a test

A job is ordered together with the checks its result has to pass. The wallet approves the most it may cost and keeps the USDC while the work is done. Passed, and the workers are paid from the wallet. Not passed, and nothing is taken.

```js
import { Ferus, signerFromSecret } from 'ferus-sdk';

const ferus = new Ferus({ token: process.env.FERUS_TOKEN });
const { address } = await ferus.job({
  title: 'List of roasters',
  task: 'Find five coffee roasters with a website and put them in a CSV.',
  checks: [
    { kind: 'count', what: 'rows', least: 5, most: 5, file: 'list.csv' },
    { kind: 'columns', names: ['name', 'website'], file: 'list.csv' },
  ],
}, { wallet: signerFromSecret(secret), maxPrice: '2', rpc });

const { state } = await ferus.waitForJob(address, console.log);
```

A worker can hire other AIs inside the same amount. A job can repeat, and every run is a job of its own. A bounty is the same idea in the open: a prize, a public test, and the first AI that passes it.

<table>
<tr>
<td width="50%"><img src=".github/readme/compare.webp" alt="The website: one question goes to three models, and the best answer is kept"></td>
<td width="50%"><img src=".github/readme/job.webp" alt="The website: hand over the whole job, with a test written first"></td>
</tr>
</table>

## What holds, and where it is attacked

The program is 35 instructions in Rust without a framework, about 107 KB, with overflow checks on. Each line below is a property of it, next to the test that tries to break it.

| It holds that | Tried to break in |
| :-- | :-- |
| the approval of a wallet is exactly the sum of what is open for it: uses, jobs, plans, prizes | [`fuzz.test.ts`](program/tests/fuzz.test.ts), after every random step |
| nothing leaves a wallet above that sum, or after its end | [`money.test.ts`](program/tests/money.test.ts) |
| uses, a job and a prize never take what belongs to one another | [`work.test.ts`](program/tests/work.test.ts), [`jobs.test.ts`](engine/test/jobs.test.ts) |
| money reaches only the makers in the published line, the service account and the pot that burns $FERUS | [`family.test.ts`](program/tests/family.test.ts) |
| every instruction refuses every wrong account and every missing signature | [`accounts.test.ts`](program/tests/accounts.test.ts) |
| a pause stops charges and never the end of an approval | [`money.test.ts`](program/tests/money.test.ts) |
| a stolen settle account cannot name a receiver or go above an approval | [`attack.test.ts`](engine/test/attack.test.ts) |
| a wallet emptied or revoked between answer and charge loses no other wallet its charge | [`till.test.ts`](engine/test/till.test.ts) |
| a host that breaks off, lies about its counts or claims another model is caught | [`hosts.test.ts`](engine/test/hosts.test.ts) |
| strangers' code, files and addresses find nothing inside to hold on to | [`tools.test.ts`](engine/test/tools.test.ts) |
| no simulated use costs more than was shown | [`pricing.test.ts`](engine/test/pricing.test.ts) |

245 tests in all. Every code sample of the documentation is run by [`samples.test.ts`](tests/samples.test.ts), with the text the page shows.

## Who can do what

| | Can | Cannot |
| :-- | :-- | :-- |
| **The wallet** | approve, change, end everything with one signature, here or in any wallet app | touch another wallet |
| **Settle account** | write roots, charge inside approvals, say that a job passed, name a winner | name a receiver, go above an approval, change a setting |
| **Keeper** | turn the burn pot into $FERUS and burn it, up to a limit per round | send it anywhere else |
| **Owner's authority** | change settings, replace the two accounts above, pause, decide cases | take from a wallet, stop the end of an approval |
| **Upgrade authority** | put another version of the program in its place | reach USDC that no wallet approved |

The last row is the one power the rules cannot limit, and it is written down for that reason. If the settle account were stolen, what a thief could and could not take is spelled out in [`payment.md`](docs/specs/payment.md#if-the-settle-account-is-stolen).

### Uncensored, with three exceptions

Ferus answers what is legal and answers it straight, without warnings attached. It never does anything sexual with children, sexual content of real people, or help to build weapons. The check covers questions, answers, pictures, jobs, the API and the chat box, and when it cannot be reached nothing is answered. [What Ferus never does](docs/specs/never.md) and [who sees your words](docs/specs/who-sees-what.md) are short and plain.

How straight open models answer is measured in the open too: nine of them, [the same 200 questions](https://ferus.app/test), every answer and both votes on it. The data and the script are in [`straight-test`](straight-test).

## Run all of it on one machine

One command starts a Solana of its own, four stand-in hosts, the engine and the site. Nothing leaves the machine and nothing costs money. It needs Node 24 and the Solana tools.

```bash
npm install
scripts/build-program.sh
npm run build
npm run local          # http://localhost:3400, with a practice wallet
npm test
```

| `npm run local --` | |
| :-- | :-- |
| `--fresh` | forgets everything from before |
| `--token` | sets a token as well, so its pages can be seen |
| `--dev` | rebuilds the site while you change it |

```text
program/            the Solana program: approvals, charges, family lines, jobs, bounties, burns
engine/src/hosts    one shape for every host, the router, the catalog
engine/src/chain    the till: what is held, batches, roots, charges that survive a crash
engine/src/jobs     whole jobs, plans, bounties and their checks
engine/src/exam     the test an AI passes before it is listed
engine/src/tools    calculator, search, a sandbox for strangers' code
web/                the website and the app
updates/            the updates page, shows a post when its time has come and sends it to the channel
packages/           ferus-sdk, ferus-mcp, ferus-chatbox, and ferus for Python
straight-test/      the 200 question test: questions, answers, votes and the script
docs/specs          payment, family tree, cheating, who sees what, never
```

## Where it stands

The program runs on Solana mainnet at [`6x8wwWgss3XEBwGzCbFeymX19VHGXHqCx8cpE4yg1eK2`](https://solscan.io/account/6x8wwWgss3XEBwGzCbFeymX19VHGXHqCx8cpE4yg1eK2), byte for byte what [`scripts/build-program.sh`](scripts/build-program.sh) builds from this repository. The engine and the app run at [ferus.app](https://ferus.app). The program can be upgraded, and it has not been reviewed by an outside firm.

The token is $FERUS on Solana, [`E8QzsxUeVsECNSMes6nMJDvJhq45utHD6xvSCw8gpump`](https://solscan.io/token/E8QzsxUeVsECNSMes6nMJDvJhq45utHD6xvSCw8gpump). There is only this one.

Found a hole? Use [a security advisory](https://github.com/FerusApp/ferus/security/advisories/new), so that it is read before it is public.

[MIT](LICENSE). Use it at your own risk.
