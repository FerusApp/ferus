/**
 * Every code sample on the documentation page, in one place, so a test can run the same text that people read.
 * The test swaps two addresses, the one of Ferus and the one of the Solana node, for the ones it starts itself, and puts a
 * fresh access token in the environment. Nothing else about a sample is changed.
 */
export interface Sample {
  id: string;
  title: string;
  says: string;
  /** js runs in node, python in Python, html is put on a page, shell is a command. */
  kind: 'js' | 'python' | 'html' | 'shell';
  code: string;
  /** Needs a wallet with money and a Solana node, so the test funds one first. */
  wallet?: boolean;
}

export const SAMPLES: Sample[] = [
  {
    id: 'install',
    title: 'The package',
    says: 'One package for JavaScript and TypeScript. It has no wallet in it and needs none to ask a question.',
    kind: 'shell',
    code: 'npm install ferus-sdk',
  },
  {
    id: 'ask',
    title: 'Ask a question',
    says: 'Any model or any AI from the store by its name. The answer comes back with what it really cost.',
    kind: 'js',
    code: `import { Ferus } from 'ferus-sdk';

const ferus = new Ferus({ token: process.env.FERUS_TOKEN, url: 'https://ferus.app' });

const answer = await ferus.ask('glm-5.3-flash-uncensored', 'Name three ways to cool a small server room.');
console.log(answer.text);
console.log('paid', answer.paid, 'USDC, receipt', answer.receipt);`,
  },
  {
    id: 'stream',
    title: 'Read it while it is written',
    says: 'The same call, word by word. What it cost arrives at the end.',
    kind: 'js',
    code: `import { Ferus } from 'ferus-sdk';

const ferus = new Ferus({ token: process.env.FERUS_TOKEN, url: 'https://ferus.app' });

const answer = ferus.stream('glm-5.3-flash-uncensored', 'Write one sentence about rain.');
for (;;) {
  const bit = await answer.next();
  if (bit.done) { console.log('\\npaid', bit.value.paid, 'USDC'); break; }
  process.stdout.write(bit.value);
}`,
  },
  {
    id: 'plain',
    title: 'The shape your tools already speak',
    says: 'Point anything that talks to a chat API at this address. Your access token goes where it wants a token.',
    kind: 'js',
    code: `const r = await fetch('https://ferus.app/v1/chat/completions', {
  method: 'POST',
  headers: { authorization: \`Bearer \${process.env.FERUS_TOKEN}\`, 'content-type': 'application/json' },
  body: JSON.stringify({
    model: 'glm-5.3-flash-uncensored',
    messages: [{ role: 'user', content: 'In one line: what is a bill of lading?' }],
    ferus: { max_price: '0.05' },
  }),
});
const answer = await r.json();
console.log(answer.choices[0].message.content);
console.log(answer.ferus);`,
  },
  {
    id: 'price',
    title: 'The price before you pay it',
    says: 'The highest it can cost, worked out from your question, your files and the longest answer. The real price is never above it.',
    kind: 'js',
    code: `const r = await fetch('https://ferus.app/v1/price', {
  method: 'POST',
  headers: { authorization: \`Bearer \${process.env.FERUS_TOKEN}\`, 'content-type': 'application/json' },
  body: JSON.stringify({ model: 'glm-5.3-flash-uncensored', messages: [{ role: 'user', content: 'Hello' }] }),
});
console.log(await r.json());`,
  },
  {
    id: 'find',
    title: 'Find an AI',
    says: 'Everything in the store, with what each one has to pay its makers and how it did in its test.',
    kind: 'js',
    code: `import { Ferus } from 'ferus-sdk';

const ferus = new Ferus({ token: process.env.FERUS_TOKEN, url: 'https://ferus.app' });

const { all, ais } = await ferus.ais('law');
console.log(all, 'in the store');
for (const a of ais.slice(0, 5)) console.log(a.name, a.title, a.price, 'USDC a question');`,
  },
  {
    id: 'limit',
    title: 'What is left of the limit',
    says: 'What the wallet approved, what was used of it, and the limit of this token. The USDC itself stays in the wallet.',
    kind: 'js',
    code: `const r = await fetch('https://ferus.app/v1/limit', { headers: { authorization: \`Bearer \${process.env.FERUS_TOKEN}\` } });
console.log(await r.json());`,
  },
  {
    id: 'receipts',
    title: 'Check a receipt against Solana',
    says: 'Every use is written into a tree whose root goes on Solana. This reads one receipt and checks it without trusting this server.',
    kind: 'js',
    code: `import { Ferus } from 'ferus-sdk';

const ferus = new Ferus({ token: process.env.FERUS_TOKEN, url: 'https://ferus.app' });

const [last] = await ferus.receipts();
console.log(last.id, 'paid', last.paid, 'USDC to', last.host);

const where = await (await fetch('https://ferus.app/api/info')).json();
console.log('on Solana:', await ferus.checkReceipt(last.id, { program: where.program, usdc: where.usdc, rpc: 'https://api.mainnet-beta.solana.com' }));`,
  },
  {
    id: 'job',
    title: 'A whole job',
    says: 'The test is written first. Your wallet approves the most it may cost and keeps the USDC. When the test passes it is paid from there, and when it does not, nothing is.',
    kind: 'js',
    wallet: true,
    code: `import { readFileSync } from 'node:fs';
import { Ferus, signerFromSecret } from 'ferus-sdk';

const ferus = new Ferus({ token: process.env.FERUS_TOKEN, url: 'https://ferus.app' });
// The same file the Solana tools write, 64 numbers. It stays on your machine and signs there.
const wallet = signerFromSecret(new Uint8Array(JSON.parse(readFileSync(process.env.FERUS_WALLET, 'utf8'))));

const job = {
  title: 'Three dialects',
  task: 'Write three German dialect words with their meaning into words.csv, columns word and meaning.',
  checks: [
    { kind: 'columns', names: ['word', 'meaning'], file: 'words.csv' },
    { kind: 'count', what: 'rows', least: 3, most: 3, file: 'words.csv' },
    { kind: 'filled', column: 'meaning', file: 'words.csv' },
  ],
  model: 'glm-5.3-flash-uncensored',
};

const { price, checks } = await ferus.jobPrice(job);
console.log('up to', price, 'USDC for:', checks.join('; '));

const { address } = await ferus.job(job, { wallet, maxPrice: price, rpc: 'https://api.mainnet-beta.solana.com', hours: 3 });
const end = await ferus.waitForJob(address);
console.log(end.state, end.result?.results.map((c) => \`\${c.pass ? 'pass' : 'no'} \${c.say}\`));
// 'waiting' means it passed and the wallet had too little left. Put USDC back, then: await ferus.payJob(address, { wallet, rpc })
if (end.state === 'passed') console.log(new TextDecoder().decode(await ferus.jobFile(address, 'words.csv')));`,
  },
  {
    id: 'py-install',
    title: 'The package for Python',
    says: 'Python 3.9 or newer. It is installed straight from the repository.',
    kind: 'shell',
    code: 'pip install "ferus @ git+https://github.com/FerusApp/ferus#subdirectory=packages/python"',
  },
  {
    id: 'py-ask',
    title: 'Ask from Python',
    says: 'The price first, then the question with a limit of its own. Above max_price nothing is asked and nothing is paid.',
    kind: 'python',
    code: `import os
from ferus import Ferus

ferus = Ferus(token=os.environ["FERUS_TOKEN"], url="https://ferus.app")

question = "Name three ways to cool a small server room."
print("at most", ferus.price("glm-5.3-flash-uncensored", question), "USDC")

answer = ferus.ask("glm-5.3-flash-uncensored", question, max_price="0.05")
print(answer.text)
print("paid", answer.paid, "USDC, receipt", answer.receipt)`,
  },
  {
    id: 'py-stream',
    title: 'Word by word in Python',
    says: 'A loop over the pieces. What it cost is there when the loop is over.',
    kind: 'python',
    code: `import os
from ferus import Ferus

ferus = Ferus(token=os.environ["FERUS_TOKEN"], url="https://ferus.app")

stream = ferus.stream("glm-5.3-flash-uncensored", "Write one sentence about rain.")
for piece in stream:
    print(piece, end="", flush=True)
print("\\npaid", stream.answer.paid, "USDC")`,
  },
  {
    id: 'py-receipt',
    title: 'Check a receipt from Python',
    says: 'Reads the root from Solana and works the receipt out on your own machine. False until its batch has gone out.',
    kind: 'python',
    code: `import os
from ferus import Ferus

ferus = Ferus(token=os.environ["FERUS_TOKEN"], url="https://ferus.app")

last = ferus.receipts()[0]
print(last["id"], "paid", last["paid"], "USDC to", last["host"])
print("on Solana:", ferus.check_receipt(last["id"]))`,
  },
  {
    id: 'py-job',
    title: 'A whole job from Python',
    says: 'The transaction is compared with what you asked for, and the wallet file signs on your machine.',
    kind: 'python',
    wallet: true,
    code: `import os
from ferus import Ferus, Wallet

ferus = Ferus(token=os.environ["FERUS_TOKEN"], url="https://ferus.app")
# The same file the Solana tools write, 64 numbers. It stays on your machine and signs there.
wallet = Wallet.from_file(os.environ["FERUS_WALLET"])

job = {
    "title": "Three dialects",
    "task": "Write three German dialect words with their meaning into words.csv, columns word and meaning.",
    "checks": [
        {"kind": "columns", "names": ["word", "meaning"], "file": "words.csv"},
        {"kind": "count", "what": "rows", "least": 3, "most": 3, "file": "words.csv"},
        {"kind": "filled", "column": "meaning", "file": "words.csv"},
    ],
    "model": "glm-5.3-flash-uncensored",
}

price = ferus.job_price(job)["price"]
placed = ferus.job(job, wallet=wallet, max_price=price, hours=3)
end = ferus.wait_for_job(placed.address, print)
print(end["state"], [c["say"] for c in end["result"]["results"]] if end["result"] else "")
if end["state"] == "passed":
    print(ferus.job_file(placed.address, "words.csv").decode())`,
  },
  {
    id: 'mcp',
    title: 'Inside a coding assistant',
    says: 'The same things as tools, for anything that speaks MCP. Give it your access token and it can find AIs, ask, order jobs and read receipts.',
    kind: 'shell',
    code: 'FERUS_TOKEN=ferus_... npx ferus-mcp',
  },
  {
    id: 'box',
    title: 'A chat box on your own website',
    says: 'One line. Your visitors need no wallet and pay nothing, it is paid within the limit of your wallet, and you set how much a day.',
    kind: 'html',
    code: '<script src="https://ferus.app/box.js" data-box="YOUR BOX" async></script>',
  },
];

export const sample = (id: string): Sample => {
  const s = SAMPLES.find((x) => x.id === id);
  if (!s) throw new Error(`There is no sample called ${id}.`);
  return s;
};
