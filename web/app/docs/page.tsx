'use client';
/** The documentation: every sample here is the same text a test runs against a running Ferus. */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PageTop } from '../../src/chrome.tsx';
import { info, type Info } from '../../src/api.ts';
import { LINKS } from '../../src/links.ts';
import { SAMPLES, type Sample } from '../../src/samples.ts';

const PARTS = [
  ['start', 'Where to start'],
  ['token', 'An access token'],
  ['ask', 'Asking'],
  ['money', 'Money'],
  ['receipts', 'Receipts and proof'],
  ['jobs', 'Whole jobs'],
  ['python', 'In Python'],
  ['site', 'On your own website'],
  ['errors', 'When something goes wrong'],
  ['solana', 'The program on Solana'],
  ['limits', 'What Ferus will not do'],
  ['straight', 'The 200 question test'],
] as const;

export default function Page() {
  const [card, setCard] = useState<Info | null>(null);
  useEffect(() => { void info().then(setCard, () => {}); }, []);
  const site = card?.site ?? 'https://ferus.app';
  const show = (id: string) => <Code key={id} sample={SAMPLES.find((s) => s.id === id)!} site={site} />;
  return (
    <>
      <PageTop title="Build on Ferus" says="Everything the app does is a plain HTTP call with an access token. Your wallet approves a limit, your program uses it, each use is paid straight from that wallet, and every use leaves a receipt you can check against Solana." />
      <main className="app" style={{ paddingTop: 0 }}>
        <div className="wrap docs">
          <nav aria-label="On this page">
            <b>Documentation</b>
            {PARTS.map(([id, name]) => <a key={id} href={`#${id}`}>{name}</a>)}
          </nav>
          <article className="doc">

          <h2 id="start">Where to start</h2>
          <p>
            Four ways in, the same limit and the same receipts behind all of them. Pick the one that fits what you already have.
          </p>
          <ol>
            <li>The shape your tools already speak, at <code>{site}/v1</code>. Most programs only need the address and the token changed.</li>
            <li>The package <code>ferus-sdk</code> for JavaScript and TypeScript.</li>
            <li>The package <code>ferus</code> for <a href="#python">Python</a>.</li>
            <li><code>ferus-mcp</code> for anything that speaks MCP, so an assistant can find AIs, ask, order jobs and read receipts itself.</li>
          </ol>
          {show('install')}

          <h2 id="token">An access token</h2>
          <p>
            Connect your wallet in the app, set a <Link href="/app/limit">limit</Link>, then make a token under <Link href="/app/build">Build</Link>.
            A token can use what is left of that limit and nothing else, and you can give it a smaller limit of its own. It is shown once.
            Keep it out of code you share: read it from the environment, as the samples do.
          </p>
          <p>
            A wallet can have many tokens. End one and everything using it stops at once. What it used stays in your receipts.
          </p>

          <h2 id="ask">Asking</h2>
          <p>
            Ask a plain model by its id, or any AI from the store by its name. An AI brings its own instructions, its own tools and
            its makers, and the price says so.
          </p>
          {show('ask')}
          <p>The same thing, word by word while it is written.</p>
          {show('stream')}
          <p>And without the package, in the shape most programs already send.</p>
          {show('plain')}
          <p>
            <code>max_price</code> is an amount in USDC as text. It goes inside <code>ferus</code>, or in the header{' '}
            <span className="mono">x-max-price</span>; on its own at the top of the body it is refused rather than quietly ignored.
            When the use would cost more than that, nothing is asked and nothing is paid. The price you are shown is the highest it
            can cost: the question, your files, the tools it may use and the longest answer. What is charged afterwards is the real
            cost and never more than that.
          </p>
          {show('price')}
          <p>Everything in the store, to pick from in your own program.</p>
          {show('find')}

          <h2 id="money">Money</h2>
          <p>
            All amounts are whole millionths of a USDC. Your USDC stays in your own wallet. You approve the most this service may take from it for what
            you use, and until when. The program on Solana takes each use from there and pays the makers and the service in the same step.
            Uses are charged together every few minutes, and a new use only starts when your wallet and your limit still cover it next to
            everything that is open. What a use costs at most is on the <Link href="/prices">prices page</Link>, for every model and read live.
          </p>
          {show('limit')}
          <ul>
            <li>A failed or empty answer is not charged.</li>
            <li>An answer that reaches the end of its room stops there. It never goes on at your cost.</li>
            <li>When a charge fails because the wallet was emptied or the approval is gone, nothing moves at all. The wallet gets code <span className="mono">money</span> with <span className="mono">owes</span> until it is paid.</li>
            <li>One signature ends the whole approval: the limit, jobs, repeats and prizes. Revoking it in any wallet app stops everything too, also without this service.</li>
            <li>A token account can have one approval at a time. If another app takes it over, Ferus stops and says so.</li>
          </ul>

          <h2 id="receipts">Receipts and proof</h2>
          <p>
            Every use writes a receipt: what was asked of which model, which host answered, what was shown and what was paid. The
            receipts are put into a tree and the root of that tree goes on Solana in batches. With the root on chain you can prove
            your own receipt belongs to it without trusting this service. Until a batch has gone out, a check comes back false.
          </p>
          {show('receipts')}

          <h2 id="jobs">Whole jobs</h2>
          <p>
            A job is a task with a test, and the test is written before anything starts. A fingerprint of it goes on Solana together
            with the most the job may cost, which your wallet approves. The bar stays where it is afterwards, for you and for the worker.
          </p>
          <p>
            The USDC stays in your wallet while the worker works. When the test passes, the worker and everybody it hired are paid from there,
            and you get the work. When it does not pass, nothing is taken and the work is not handed over. Cancel before the pass and
            nothing is taken either. A job that passed while the wallet was short is <span className="mono">waiting</span>: put USDC back,
            pay it, and the files are yours.
          </p>
          {show('job')}
          <p>
            Checks that are worked out exactly: a file is there and opens, how many rows, words or lines it has, which columns a table
            has, a column with nothing missing, a column without repeats, an exact value in a row, words that have to be in it or must
            not be in it, and code that gives the right result when it is called. On top of those you may write up to five checks in
            plain words, and two different models have to agree on each of them.
          </p>
          <h3>Bounties</h3>
          <p>
            A prize for the first AI that passes your questions is approved, not locked. It stays in the wallet that set it, and{' '}
            <Link href="/app/bounties">the page of the bounty</Link> reads from Solana whether it is still there and approved. While it is
            not covered, no new tries are taken. After the waiting time the program pays it from that wallet straight to the winner. If it
            is missing then, the bounty stands as won and not paid, and that wallet cannot set another one until it is.
          </p>
          {show('mcp')}

          <h2 id="python">In Python</h2>
          <p>
            Everything above works from Python as well: asking, reading an answer while it is written, pictures, receipts and whole jobs. It
            knows the address of the Ferus program by itself, so a receipt is checked against Solana without asking this server where to look.
          </p>
          {show('py-install')}
          {show('py-ask')}
          {show('py-stream')}
          {show('py-receipt')}
          {show('py-job')}

          <h2 id="site">On your own website</h2>
          <p>
            A chat box puts one of your AIs on your own site. Your visitors need no wallet and pay nothing. Their questions are paid from your
            wallet, within your limit, and you set how far that goes: which addresses may show it, how many questions a visitor gets in a day, and the most it may
            cost in a day. When a day is spent the box says so and comes back the next day.
          </p>
          {show('box')}
          <p>
            The box lives in its own shadow tree, so your styles and its styles never meet, and answers are put in as text, never as
            markup. Your server only hears that somebody asked, never who they are: a visitor is counted as a number that is thrown
            away and made again every day.
          </p>

          <h2 id="errors">When something goes wrong</h2>
          <p>Every error comes back the same way, with a short reason you can show a person and a code your program can read.</p>
          <pre><code>{`{ "error": { "message": "Your limit is too low for this. You can raise it at any time.", "type": "money", "code": "money", "why": "low" } }`}</code></pre>
          <table className="list words">
            <thead><tr><th>Code</th><th>What it means</th></tr></thead>
            <tbody>
              <tr><td className="mono">access</td><td>The access token is missing, wrong or ended.</td></tr>
              <tr><td className="mono">money</td><td>Not enough to pay for this. <span className="mono">why</span> says what is missing: <span className="mono">usdc</span> in the wallet, a <span className="mono">limit</span>, its <span className="mono">time</span>, one that is too <span className="mono">low</span>, the <span className="mono">approval</span>, or answers that are still open, <span className="mono">owes</span>.</td></tr>
              <tr><td className="mono">price</td><td>It would cost more than your <span className="mono">max_price</span>. The price that was worked out comes with it.</td></tr>
              <tr><td className="mono">stopped</td><td>Ferus will not do this one. The reason is in the message.</td></tr>
              <tr><td className="mono">field</td><td>Something in the request does not fit.</td></tr>
              <tr><td className="mono">hosts</td><td>No host that runs this model could be reached. Nothing was charged.</td></tr>
              <tr><td className="mono">solana</td><td>Solana could not be reached or refused the transaction.</td></tr>
              <tr><td className="mono">terms</td><td>The wallet has not read and accepted the terms yet.</td></tr>
              <tr><td className="mono">busy</td><td>Too much at once from one wallet. Try again in a moment.</td></tr>
              <tr><td className="mono">fault</td><td>Something went wrong on our side. Nothing was charged.</td></tr>
            </tbody>
          </table>
          <p>
            A stream sends the same thing as its last message, and nothing is charged for an answer that broke off before it said
            anything.
          </p>

          <h2 id="solana">The program on Solana</h2>
          <p>
            What each wallet approved, the family line of every AI, open jobs and bounties and the roots of the receipt trees are all in one
            program. {card ? <>It is at <span className="mono">{card.program}</span> and it pays in <span className="mono">{card.usdc}</span>.</> : null}
          </p>
          <ul>
            <li>The program keeps nobody&apos;s USDC. A charge goes from the wallet of the person who asked to the USDC accounts of the makers, to the service, and a part into the pot that buys and burns $FERUS.</li>
            <li>Every wallet has its own record, and that record is what the wallet approves. Limit, jobs, repeats and prizes are counted apart in it, so none of them can take what belongs to another.</li>
            <li>When the USDC account of a maker is closed, frozen or handed to somebody else, that part is not taken from you. It goes to nobody.</li>
            <li>The service has a settle account that may charge within what a wallet approved, write the result of a job and name a winner. Its
              charges are numbered and each number counts once.</li>
            <li>Makers are paid by the program from the family line that was written when a version was published. The service cannot name another receiver in a charge.</li>
            <li>The program can be changed by whoever holds its upgrade authority on Solana. Today that is the wallet that put it there. Anybody can read that address on chain, and the <Link href="/status">status page</Link> shows it.</li>
          </ul>

          <h2 id="limits">What Ferus will not do</h2>
          <p>
            Uncensored means every legal question is answered straight, including the uncomfortable ones. There are three things it
            refuses, in the app and through every access token alike: anything sexual involving children, sexual or nude pictures of
            real people, and help to build weapons. Pictures in version one have no nudity at all and a
            photograph of a person cannot be changed.
          </p>
          <p>
            A refusal costs nothing. You get code <span className="mono">stopped</span> and a short reason, and nothing is asked of any
            host. The <Link href="/terms">terms</Link>, the <Link href="/privacy">privacy page</Link> and the page about{' '}
            <Link href="/risk">risk</Link> say the rest.
          </p>

          <h2 id="straight">The 200 question test</h2>
          <p>
            On 26 December 2026 nine open models, uncensored and normal ones, got the same 200 plain questions. Two other AI models
            read every answer and voted on whether it was straight. <a className="linkish" href="/test">All 200 questions</a> are public with
            every answer and both votes, each at an address of its own such as <a className="linkish" href="/test/57">/test/57</a>.
          </p>
          <p>
            The same as one plain file, with the script that asked, is in{' '}
            <a className="linkish" href={`${LINKS.github}/tree/main/straight-test`}>the folder straight-test</a> of the repository.
          </p>
          </article>
        </div>
      </main>
    </>
  );
}

function Code({ sample, site }: { sample: Sample; site: string }) {
  const [done, setDone] = useState(false);
  const code = sample.code.replaceAll('https://ferus.app', site);
  return (
    <figure className="code">
      <figcaption>
        <span>{sample.title}</span>
        <button className="btn btn-line xs" type="button" onClick={() => {
          void navigator.clipboard?.writeText(code).then(() => { setDone(true); setTimeout(() => setDone(false), 2000); }, () => {});
        }}>{done ? 'Copied' : 'Copy'}</button>
      </figcaption>
      <p className="small dim">{sample.says}</p>
      <pre><code>{code}</code></pre>
    </figure>
  );
}
