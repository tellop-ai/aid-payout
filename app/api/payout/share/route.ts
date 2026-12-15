import { DataError } from '../../../../lib/data/index.js';
import { readKeptList } from '../../../../lib/payout/kept-list.ts';
import { shareOf } from '../../../../lib/payout/fingerprint.ts';
import { listLinesOf } from '../../../../lib/payout/list.ts';
import { isAccountAddress } from '../../../../lib/stellar/network.ts';

/**
 * One wallet's own line of the payout list: `GET /api/payout/share?wallet=G…`.
 *
 * The answer's `share` is `null` for a wallet the list does not have, or
 * `{ place, stroops, proof }`: the line's place in the list (counted from 0),
 * its share as whole-number text in the smallest unit of test XLM, and the
 * proof that the contract checks against the list's fingerprint. Its `facts`
 * are the list's count, sum and fingerprint as kept at that moment, so a page
 * that was opened before the organizer finished the list compares the round
 * with the list the proof was made from. It never answers the whole list: a
 * visitor's page gets only the line of the wallet it asks about.
 *
 * It only reads (`AGENTS.md` rule 4a), reaches no network, and carries no
 * `Access-Control-Allow-Origin`. The list is always the organizer's own.
 */
export const dynamic = 'force-dynamic';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export async function GET(request: Request): Promise<Response> {
  const wallet = new URL(request.url).searchParams.get('wallet');
  if (!isAccountAddress(wallet)) return json({ problem: 'error.stellarInvalidAddress' }, 400);
  try {
    const { facts, rows } = await readKeptList();
    const share = shareOf(listLinesOf(rows), wallet);
    if (share === null) return json({ share: null, facts });
    return json({ share: { place: share.place, stroops: share.stroops.toString(), proof: share.proof }, facts });
  } catch (error) {
    return json({ problem: error instanceof DataError ? error.messageKey : 'error.storageUnreadable' }, 500);
  }
}
