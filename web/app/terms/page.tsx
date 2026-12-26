import type { Metadata } from 'next';
import Link from 'next/link';
import { PageTop } from '../../src/chrome.tsx';

export const metadata: Metadata = { title: 'Terms' };

export default function Page() {
  return (
    <>
      <PageTop title="Terms" says="Short and in plain words. By using Ferus you agree to these." />
      <main className="app" style={{ paddingTop: 0 }}>
        <div className="wrap legal">
          <p>Last changed 25 December 2026.</p>

          <h2>What Ferus is</h2>
          <p>
            Ferus is software. It passes your question to open AI models at other companies, has every use paid from your own wallet within a limit you
            approve, and writes down what it cost. It is new, it is run by the people who wrote it, and you use it at your own
            risk. Nobody promises that it is without faults or that it will keep running.
          </p>

          <h2>Your wallet is your account</h2>
          <ul>
            <li>There is nothing to sign up for. You connect a Solana wallet and that wallet is who you are here.</li>
            <li>Ferus never sees your secret words and can never sign for you. What leaves your wallet for Ferus is signed by you, or stays within an amount you approved yourself.</li>
            <li>Your USDC stays in your wallet. If you lose the wallet, we cannot bring back what was in it.</li>
            <li>You are responsible for everything done with your wallet and with any access token you made.</li>
          </ul>

          <h2>Money</h2>
          <ul>
            <li>All prices are in USDC on Solana. You see the highest a use can cost before it starts, and what is charged afterwards is never above that.</li>
            <li>A failed or empty answer is not charged. A question that Ferus refuses is not charged.</li>
            <li>Your limit lets this service charge up to an amount you set until a time you set, for what you use. You can change it or end it at any time, here or by revoking the approval in your wallet app.</li>
            <li>Answers are paid a few minutes after you got them. If your wallet cannot pay then, they stay open, and there are no new answers until they are paid.</li>
            <li>Ferus keeps none of your USDC. There is nothing to pay in and nothing to take out.</li>
            <li>New charges can be paused. Ending your approval works during a pause as well.</li>
            <li>Nothing here is a promise of income or of a price. See the page about <Link href="/risk">risk</Link>.</li>
          </ul>

          <h2>What Ferus will not do</h2>
          <p>
            Every legal question is answered straight, including uncomfortable ones. Three things are refused everywhere, in the app and
            through every access token alike:
          </p>
          <ol>
            <li>Anything sexual involving children.</li>
            <li>Sexual or nude content of real people.</li>
            <li>Help to build weapons.</li>
          </ol>
          <p>
            Pictures have two more rules in this version: no nudity at all, and no changing of an uploaded photograph of a person. A
            refusal costs nothing. If something legal is refused by mistake, that is a fault and it will be corrected.
          </p>

          <h2>Answers are not advice</h2>
          <p>
            An answer comes from a model, not from a lawyer, a doctor or a banker. Models get things wrong and invent things that sound
            right. Check anything that matters before you act on it. What you do with an answer is yours.
          </p>

          <h2>If you build an AI here</h2>
          <ul>
            <li>What you write into it is yours and you stand behind it. The same three rules above apply to your instructions, your files and any service of yours it talks to.</li>
            <li>Every version is tested before it is listed, with questions drawn after you handed it in, and the whole result is public.</li>
            <li>Your AI may be reported by anybody and taken off the site at once if people are being harmed. That touches no money.</li>
            <li>If you locked $FERUS to list it, a case of cheating can end with that lock burned, in the open and never in one step. The rules are on the page of your AI and on the <Link href="/tested">tested</Link> page.</li>
            <li>What other makers build on top of your work pays you what the family line says, and that line is written on Solana when the version is published.</li>
          </ul>

          <h2>If you order work</h2>
          <ul>
            <li>You approve the most a job may cost, and the USDC stays in your wallet while the worker works. When the test you wrote passes, the worker is paid from there. When it does not, nothing is taken and the work is not handed over.</li>
            <li>Finished work is handed over when it is paid. If your wallet is empty by then it waits for you for 14 days and is deleted after that.</li>
            <li>Cancel before the test has passed and nothing is taken.</li>
            <li>If nothing happens before the deadline, the job ends and nothing can be taken for it.</li>
            <li>The test of a job stays as you signed it, for you and for the worker.</li>
            <li>The prize of a bounty is approved, not locked. It stays in the wallet of the person who set it, and the page says whether it is still covered. If you set a bounty and an AI wins it, you owe that prize.</li>
          </ul>

          <h2>What can stop</h2>
          <p>
            Hosts go down, models are taken off the market, Solana has bad days. Ferus moves a question to another host by itself, but a
            question that cannot be answered anywhere is not answered and not charged. The service can be paused, and parts of it can be
            taken away in a later version. Your USDC is in your wallet the whole time, whatever happens to this website.
          </p>

          <h2>These words can change</h2>
          <p>
            When they change, the date at the top changes and the new words are here. Carrying on using Ferus means you agree to them.
            If you do not, end your approval and stop.
          </p>

          <h2>Reports</h2>
          <p>
            Every AI has a report button on its page. That and the open code are the two ways to tell us something is wrong. There is no
            other address, and anybody writing to you in the name of Ferus asking for your secret words is lying to you.
          </p>
        </div>
      </main>
    </>
  );
}
