import type { Metadata } from 'next';
import Link from 'next/link';
import { PageTop } from '../../src/chrome.tsx';

export const metadata: Metadata = { title: 'Risk' };

export default function Page() {
  return (
    <>
      <PageTop title="Risk" says="What can go wrong here, written down before you spend anything." />
      <main className="app" style={{ paddingTop: 0 }}>
        <div className="wrap legal">
          <p>Last changed 25 December 2026.</p>

          <h2>New software</h2>
          <p>
            Ferus is young. The program on Solana was written by hand and tested hard, and that is not the same as being without faults.
            Your USDC stays in your wallet, but the program may take from it what you approved, so a fault in it can cost you up to that
            amount. Approve what you are ready to use, not everything you have.
          </p>

          <h2>The program can be changed</h2>
          <p>
            Whoever holds the upgrade authority of the program on Solana can replace its code. Today that is the wallet that put it there.
            Anybody can read that address on chain and the <Link href="/status">status page</Link> shows it. A changed program could use the approvals
            that are open at that moment. Until that authority is given up, an open approval means trusting that wallet with its amount.
          </p>

          <h2>$FERUS is a token, not an investment</h2>
          <ul>
            <li>Its price can fall to nothing. Nobody owes you anything for holding it.</li>
            <li>Nothing on this site is financial advice or a promise of income.</li>
            <li>A maker locks $FERUS to list an AI. If a case of cheating is decided against them, that lock is burned and it is gone.</li>
            <li>Holding it gives a few things inside Ferus and nothing outside it.</li>
          </ul>

          <h2>Answers can be wrong</h2>
          <p>
            Uncensored means a model answers instead of refusing. It does not mean the answer is true. Models invent facts, numbers,
            paragraphs and sources that read perfectly. Nothing here is checked by a person. What you do with an answer is yours alone,
            and the law where you are is yours to know.
          </p>

          <h2>Other people built the AIs</h2>
          <p>
            Anybody can describe an AI and list it. Every version goes through the same test before it is listed and the whole result is
            public, but a test is not a guarantee. An AI may be careless, expensive or simply bad at your subject. Read its page, read its
            test, and start small.
          </p>

          <h2>Things outside Ferus</h2>
          <ul>
            <li>Hosts can go down, raise their prices or take a model off the market. A question that nobody can answer is not answered.</li>
            <li>Solana can be slow or unreachable, and then charges, jobs and changes of your limit wait.</li>
            <li>USDC is somebody else&apos;s token and somebody else&apos;s promise.</li>
            <li>Your wallet is a program on your own machine. Most money is lost there, not here.</li>
          </ul>

          <h2>What an approval can cost you</h2>
          <p>
            Ferus charges with an account of its own, the settle account. If somebody stole it, they could charge wallets for uses that never
            happened, up to what each wallet approved for uses and open jobs, and a prize could be sent to a wrong winner after the waiting
            time. There is a ceiling for one hour, and the owner can pause everything and replace that account. It cannot take more than you
            approved. A small limit that ends soon is the best protection you have, and you can end it at any time.
          </p>

          <h2>A prize is approved, not locked</h2>
          <p>
            The prize of a bounty stays in the wallet of the person who set it. Ferus shows whether it is there and approved, read from
            Solana. That person can still empty the wallet. Then the bounty stands as won and not paid, and nobody else pays it for them.
            Think of that before you build something only for a prize.
          </p>

          <h2>A maker can miss a payment</h2>
          <p>
            Answers are paid a few minutes after they were given. When a wallet was emptied in between, the maker is paid when it can pay
            again, or not at all. Ferus keeps the amount that can be open for one wallet small.
          </p>

          <h2>In short</h2>
          <p>
            You use Ferus at your own risk, you pay per use from your own wallet within a limit you set, and you can end
            that limit at any time. The <Link href="/terms">terms</Link> and the <Link href="/privacy">privacy page</Link> say the rest.
          </p>
        </div>
      </main>
    </>
  );
}
