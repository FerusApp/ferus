import type { Metadata } from 'next';
import Link from 'next/link';
import { PageTop } from '../../src/chrome.tsx';

export const metadata: Metadata = { title: 'Privacy' };

const ROWS: [string, string, string][] = [
  ['The host that answers', 'your question, the conversation so far, the parts of files that are used, the instructions of the AI', 'whatever its own rules say. The receipt names the host'],
  ['A second host', 'the same, if the first one failed. Question and answer also go through a small checking model', 'the same'],
  ['The Ferus server', 'all of it while the answer is written', 'receipts without the words, files you added until you delete them or 30 days pass, the task and the files of jobs'],
  ['The maker of the AI', 'how often it was used and by how many people, never who asked or what', 'the same'],
  ['A service of the maker, when the page names one', 'the question written for it, and only after you said yes for that AI. Never your wallet, never your files', 'whatever its maker decides'],
  ['The web search, when it is used', 'the words the AI chose to search for', 'whatever its own rules say'],
  ['Everybody, on Solana', 'your wallet, what it approved, what was charged and which AIs were paid, jobs and bounties with their amounts', 'for good'],
  ['Your own browser', 'your conversations', 'until you delete them'],
];

export default function Page() {
  return (
    <>
      <PageTop title="Who sees what" says="Ferus does not promise secrecy. This is exactly what happens with your words." />
      <main className="app" style={{ paddingTop: 0 }}>
        <div className="wrap legal">
          <p>Last changed 25 December 2026.</p>
          <div className="sheet" style={{ padding: 0, overflowX: 'auto' }}>
            <table className="list words" style={{ minWidth: 640 }}>
              <thead><tr><th>Who</th><th>Sees</th><th style={{ textAlign: 'left' }}>Keeps</th></tr></thead>
              <tbody>
                {ROWS.map(([who, sees, keeps]) => (
                  <tr key={who}><td>{who}</td><td className="small">{sees}</td><td className="small" style={{ textAlign: 'left' }}>{keeps}</td></tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2>What this means</h2>
          <ul>
            <li>Your conversations are not kept on our server. They live in your own browser. Clear it and they are gone, so save what you want to keep first.</li>
            <li>A receipt holds the hash of question and answer, never the words. It proves which words belong to it for somebody who already has them.</li>
            <li>Files you add stay for 30 days unless you delete them earlier. A file inside a published AI stays as long as that version is open, because people paid for an AI that knows it.</li>
            <li>A visitor of a chat box on another website is counted with a number made from a secret that is thrown away and made again every day. The site owner hears that somebody asked, never who.</li>
            <li>The text of a bounty and its open questions are public. The questions that were kept back are shown when it is over.</li>
          </ul>

          <h2>Your wallet is public</h2>
          <p>
            Solana is a public ledger. Your wallet, what is in it, what you approved, every charge and every job of yours can be read
            by anybody, for good. That is what makes the money provable, and it is the part that cannot be taken back. Use a wallet you
            are happy to have seen.
          </p>

          <h2>What is never asked of you</h2>
          <p>
            No name, no address, no telephone number, no document. Ferus has nothing to ask them for. Your secret words are never asked
            for by anybody here, under any circumstance.
          </p>

          <h2>Where your words go</h2>
          <p>
            The hosts are other companies with their own rules. Ferus picks one for each use, names it on the receipt, and sends it only
            what the answer needs. It cannot promise what a host does with what it receives. Read the <Link href="/use">use page</Link> for
            how a question travels, and the <Link href="/terms">terms</Link> for the rest.
          </p>
        </div>
      </main>
    </>
  );
}
