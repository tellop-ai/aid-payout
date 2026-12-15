import { DataError, PAYOUT_ORGANIZER, addPayoutLineFor, removePayoutLineFor } from '../../../../lib/data/index.js';
import { currentPerson } from '../../../../lib/data/person.js';
import { readKeptList } from '../../../../lib/payout/kept-list.ts';

/**
 * The organizer's payout list: read it whole, add one line, remove one line.
 *
 * **Only the organizer reads the whole list or changes it.** Who is asking is
 * `currentPerson()`, as the host names them: the app's owner, or a helper.
 * Anyone else is refused with `error.cannotChange` before anything is read.
 * The list is always the organizer's own (`PAYOUT_ORGANIZER`): nothing a
 * request carries can name another list.
 *
 * A change is read only from a body sent as `application/json` (`AGENTS.md`
 * rule 3): anything else is refused with 415 before it is read. No response
 * carries `Access-Control-Allow-Origin`. `GET` only reads (rule 4a).
 *
 * Each answer carries the whole list as it is kept at that moment, with its
 * sum and its fingerprint, so the page shows exactly what the next round would
 * be opened with. The page asks again right before it opens a round
 * (`app/payout-open.ts`). Refusals travel as message keys, never as sentences.
 *
 * The server reaches no network, so it cannot know whether a round is open.
 * The page hides Add and Remove while one is (`listLock` in `payout-view.ts`).
 */
export const dynamic = 'force-dynamic';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function refusal(error: unknown): Response {
  if (!(error instanceof DataError)) return json({ problem: 'error.saveFailed' }, 500);
  if (error.messageKey === 'error.cannotChange') return json({ problem: error.messageKey }, 403);
  return json({ problem: error.messageKey }, error.messageKey === 'error.saveUnconfirmed' ? 503 : 400);
}

function sentAsJson(request: Request): boolean {
  return request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() === 'application/json';
}

/** Refuses anyone but the organizer: the app's owner, or a helper. */
async function organizerOnly(): Promise<void> {
  const { role } = await currentPerson();
  if (role !== 'owner' && role !== 'helper') throw new DataError('error.cannotChange');
}

/** The sent body as a record of values, or an empty one when it is anything else. */
async function sentValues(request: Request): Promise<Record<string, unknown>> {
  const sent: unknown = await request.json().catch(() => null);
  return typeof sent === 'object' && sent !== null && !Array.isArray(sent) ? (sent as Record<string, unknown>) : {};
}

/** The whole list as it is kept now, for the organizer only. */
export async function GET(): Promise<Response> {
  try {
    await organizerOnly();
    return json({ list: await readKeptList() });
  } catch (error) {
    return error instanceof DataError && error.messageKey === 'error.cannotChange' ? refusal(error) : json({ problem: 'error.storageUnreadable' }, 500);
  }
}

/** Adds one line: `{ wallet, stroops }`, the share as whole-number text in the smallest unit of test XLM. */
export async function POST(request: Request): Promise<Response> {
  if (!sentAsJson(request)) return json({ problem: 'error.saveRefused' }, 415);
  try {
    await organizerOnly();
    const sent = await sentValues(request);
    await addPayoutLineFor(PAYOUT_ORGANIZER, sent.wallet, sent.stroops);
    return json({ list: await readKeptList() }, 201);
  } catch (error) {
    return refusal(error);
  }
}

/** Removes one line: `{ id }`, the line's own number. */
export async function DELETE(request: Request): Promise<Response> {
  if (!sentAsJson(request)) return json({ problem: 'error.saveRefused' }, 415);
  try {
    await organizerOnly();
    const sent = await sentValues(request);
    const removed = await removePayoutLineFor(PAYOUT_ORGANIZER, sent.id);
    return json({ removed, list: await readKeptList() });
  } catch (error) {
    return refusal(error);
  }
}

/** No cross-origin preflight is answered: the page's own requests never send one. */
export function OPTIONS(): Response {
  return new Response(null, { status: 405, headers: { allow: 'GET, POST, DELETE' } });
}
