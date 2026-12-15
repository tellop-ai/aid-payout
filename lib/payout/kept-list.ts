/**
 * The organizer's kept list, read for a page or a route.
 *
 * Server code: it reads the app's records and works out the list's
 * fingerprint, so never import it into a browser component. It reaches no
 * network.
 *
 * `facts` is what every visitor may know (the count, the sum, the
 * fingerprint). `rows` is the whole list, wallets and shares: hand it only to
 * the organizer.
 */

import { PAYOUT_ORGANIZER, listPayoutLinesFor } from '../data/index.js';

import { listFingerprint } from './fingerprint.ts';
import { listLinesOf, sumOf } from './list.ts';
import type { KeptRow, ListFacts } from './list.ts';

export type KeptList = { readonly facts: ListFacts; readonly rows: readonly KeptRow[] };

/** The organizer's list as it is kept now: oldest line first, which is each line's place in the fingerprint. */
export async function readKeptList(): Promise<KeptList> {
  const rows: KeptRow[] = await listPayoutLinesFor(PAYOUT_ORGANIZER);
  const lines = listLinesOf(rows);
  return { facts: { count: rows.length, sum: sumOf(lines).toString(), fingerprint: listFingerprint(lines) }, rows };
}
