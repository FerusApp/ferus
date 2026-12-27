/** What everything costs, before anybody has to connect a wallet. */
import { PageTop } from '../../src/chrome.tsx';
import { card } from '../test/card.ts';
import { Prices } from './prices.tsx';

export const metadata = card({ path: '/prices', title: 'Prices', says: 'What a question to every AI model on Ferus costs at most, read live. You pay per use in USDC, with no subscription.' });

export default function Page() {
  return (
    <>
      <PageTop title="Prices" says="You pay per use and nothing by the month. These are the most a use can cost, read live.">
        <a className="btn btn-fill" href="/app/chat">Start asking</a>
      </PageTop>
      <Prices />
    </>
  );
}
