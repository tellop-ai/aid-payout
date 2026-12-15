/**
 * Opening the round on the list as it is kept at that moment.
 *
 * The page shows a list and its fingerprint, but the list may have changed
 * since the page was drawn: the organizer writes it in one window (Tellop's
 * preview has no wallet) and opens the round in another (their own browser),
 * and a helper may change it too. A round opened on an older fingerprint pays
 * nobody: the kept list no longer leads to it, and the whole sum stays in the
 * contract until the round's end.
 *
 * So the kept list is read again right before the wallet is asked. Only when
 * it is still the list the organizer saw does the opening go on, with the
 * fingerprint and the sum of the list as it is kept. Otherwise nothing is
 * asked of the wallet, and the page shows the kept list for the organizer to
 * look at first.
 *
 * Pure but for the two functions handed in, so `tests/payout-open.test.mjs`
 * runs every way it can end without a wallet or a network.
 */

import type { ListFacts } from '../lib/payout/list.ts';
import type { PayoutChange } from '../lib/stellar/payout.ts';

import type { KeptListAnswer } from './payout-requests.ts';

/** How an attempt to open the round ended. */
export type OpenAttempt =
  /** The kept list could not be read just now. Nothing was asked of the wallet. */
  | { readonly kind: 'list-unread' }
  /** The kept list is not the list this page showed. Nothing was asked of the wallet; `list` is the kept one. */
  | { readonly kind: 'list-changed'; readonly list: KeptListAnswer }
  /** The kept list is the one shown: the opening was asked for, and `answer` says how it ended. */
  | { readonly kind: 'asked'; readonly answer: PayoutChange };

/** Whether two readings of the list are the same list: the same count, sum and fingerprint. */
export function sameList(one: ListFacts, other: ListFacts): boolean {
  return one.count === other.count && one.sum === other.sum && one.fingerprint === other.fingerprint;
}

/**
 * Opens the round, but only on the list the organizer saw. `shown` is the
 * list's facts as the page shows them, `readList` reads the kept list now
 * (`null`: no answer), and `open` asks the wallet and the network with a
 * fingerprint and a sum in the smallest unit of test XLM.
 */
export async function openOnKeptList(
  shown: ListFacts,
  readList: () => Promise<KeptListAnswer | null>,
  open: (fingerprint: string, sum: bigint) => Promise<PayoutChange>,
): Promise<OpenAttempt> {
  const kept = await readList();
  if (kept === null) return { kind: 'list-unread' };
  const { fingerprint, sum } = kept.facts;
  if (fingerprint === null || !sameList(shown, kept.facts)) return { kind: 'list-changed', list: kept };
  return { kind: 'asked', answer: await open(fingerprint, BigInt(sum)) };
}
