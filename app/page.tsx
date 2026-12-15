import { MAX_PAYOUT_LINES } from '../lib/data/index.js';
import { currentPerson } from '../lib/data/person.js';
import { getLocale } from '../lib/i18n/index.js';
import { readKeptList } from '../lib/payout/kept-list.ts';
import { TEST_MONEY_CONTRACT } from '../lib/stellar/deployment.ts';
import { loadContractRecord } from '../lib/stellar/server.ts';

import { PayoutPage } from './payout-page.tsx';

/**
 * The first page: Aid Payout. An organizer writes a list of wallets and
 * shares; the list goes to Stellar's test network as one short fingerprint;
 * each listed wallet takes its own share once.
 *
 * This file only reads what the page needs and hands it down; what the page
 * shows, and in which order, is `payout-page.tsx`.
 *
 * `data-tellop-app-marker` is what Tellop looks for to know that the page
 * really drew. Keep it on the outermost element of the first page.
 *
 * What the server reads, on every visit, and hands down:
 *  - who is asking (`currentPerson()`): the organizer is the app's owner or a
 *    helper, and only the organizer receives the whole list;
 *  - whether the contract is published: its record, which Tellop writes when
 *    the person publishes (never imported: it is not there until then);
 *  - the kept list's facts (count, sum, fingerprint), which name no wallet;
 *  - the test XLM's address, from the kit's own constant, for the page to show
 *    for copying.
 * The server reaches no network: every Stellar call runs in the browser,
 * through `lib/stellar/`.
 */
export const dynamic = 'force-dynamic';

export default async function Page() {
  const person = await currentPerson();
  const organizer = person.role === 'owner' || person.role === 'helper';
  const record = await loadContractRecord('payout');
  const kept = await readKeptList();

  return (
    <main className="payout-page" data-tellop-app-marker="ok">
      <PayoutPage
        contractId={record.published ? record.contractId : null}
        list={kept.facts}
        locale={getLocale()}
        lookingAsViewer={person.preview === true}
        mostLines={MAX_PAYOUT_LINES}
        organizer={organizer}
        rows={organizer ? kept.rows : null}
        testMoneyContract={TEST_MONEY_CONTRACT}
      />
    </main>
  );
}
