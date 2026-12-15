/**
 * The page's requests to the app's own two addresses: the organizer's list,
 * read and changed (`/api/payout/list`), and one wallet's own line
 * (`/api/payout/share`). Nothing here reaches Stellar: that is `lib/stellar/`.
 *
 * Every answer is checked for its shape before the page uses it. A refusal
 * comes back as a message key, and an answer that cannot be read counts as
 * "not confirmed", never as a success.
 */

import type { KeptRow, ListFacts } from '../lib/payout/list.ts';

import type { ShareLookup } from './payout-view.ts';

/** The whole kept list as the organizer's page shows it. */
export type KeptListAnswer = { readonly facts: ListFacts; readonly rows: readonly KeptRow[] };

export type ListChange = { readonly ok: true; readonly list: KeptListAnswer } | { readonly ok: false; readonly problemKey: string };

/** What the app's list says about one wallet, and the list's facts at that moment (`null` when the answer could not be read). */
export type ShareAnswer = { readonly lookup: ShareLookup; readonly facts: ListFacts | null };

const WHOLE_NUMBER = /^(?:0|[1-9][0-9]*)$/;
const FINGERPRINT = /^[0-9a-f]{64}$/;
const PROOF = /^(?:[0-9a-f]{64})*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWholeText(value: unknown): value is string {
  return typeof value === 'string' && WHOLE_NUMBER.test(value);
}

function factsOf(value: unknown): ListFacts | null {
  if (!isRecord(value)) return null;
  const { count, sum, fingerprint } = value;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || !isWholeText(sum)) return null;
  if (fingerprint !== null && (typeof fingerprint !== 'string' || !FINGERPRINT.test(fingerprint))) return null;
  return { count, sum, fingerprint };
}

function keptListOf(value: unknown): KeptListAnswer | null {
  if (!isRecord(value) || !Array.isArray(value.rows)) return null;
  const facts = factsOf(value.facts);
  if (facts === null || facts.count !== value.rows.length) return null;
  const rows: KeptRow[] = [];
  for (const row of value.rows) {
    if (!isRecord(row) || typeof row.id !== 'number' || typeof row.wallet !== 'string' || !isWholeText(row.stroops)) return null;
    rows.push({ id: row.id, wallet: row.wallet, stroops: row.stroops });
  }
  return { facts, rows };
}

/**
 * The organizer's whole list as it is kept now, or `null` when the app could
 * not answer. The page asks for it right before a round is opened, so that
 * the round is never opened on a list that a second window has changed.
 */
export async function readList(): Promise<KeptListAnswer | null> {
  try {
    const response = await fetch('/api/payout/list');
    const answer: unknown = await response.json();
    return response.ok && isRecord(answer) ? keptListOf(answer.list) : null;
  } catch {
    return null;
  }
}

async function changeList(method: 'POST' | 'DELETE', body: Record<string, unknown>): Promise<ListChange> {
  try {
    const response = await fetch('/api/payout/list', {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const answer: unknown = await response.json();
    if (!response.ok) {
      const problem = isRecord(answer) ? answer.problem : undefined;
      return { ok: false, problemKey: typeof problem === 'string' ? problem : 'error.saveUnconfirmed' };
    }
    const list = isRecord(answer) ? keptListOf(answer.list) : null;
    return list === null ? { ok: false, problemKey: 'error.saveUnconfirmed' } : { ok: true, list };
  } catch {
    return { ok: false, problemKey: 'error.saveUnconfirmed' };
  }
}

/** Adds one line to the organizer's list: a wallet and its share in the smallest unit of test XLM. */
export function addLine(wallet: string, stroops: bigint): Promise<ListChange> {
  return changeList('POST', { wallet, stroops: stroops.toString() });
}

/** Removes the line with this number from the organizer's list. */
export function removeLine(id: number): Promise<ListChange> {
  return changeList('DELETE', { id });
}

const UNREAD: ShareAnswer = Object.freeze({ lookup: Object.freeze({ kind: 'unread' }), facts: null });

/** What the app's list says about `wallet`: its line, place and proof, or that it is not listed; and the list's facts now. */
export async function lookUpShare(wallet: string): Promise<ShareAnswer> {
  try {
    const response = await fetch(`/api/payout/share?wallet=${encodeURIComponent(wallet)}`);
    const answer: unknown = await response.json();
    if (!response.ok || !isRecord(answer)) return UNREAD;
    const facts = factsOf(answer.facts);
    if (facts === null) return UNREAD;
    if (answer.share === null) return { lookup: { kind: 'not-listed' }, facts };
    const share = answer.share;
    if (!isRecord(share) || typeof share.place !== 'number' || !Number.isInteger(share.place) || share.place < 0) return UNREAD;
    if (!isWholeText(share.stroops) || typeof share.proof !== 'string' || !PROOF.test(share.proof)) return UNREAD;
    return { lookup: { kind: 'listed', place: share.place, stroops: BigInt(share.stroops), proof: share.proof }, facts };
  } catch {
    return UNREAD;
  }
}
