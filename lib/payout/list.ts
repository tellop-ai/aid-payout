/**
 * The kept payout list as numbers.
 *
 * The app keeps each share as text (`listPayoutLinesFor` in `lib/data/index.js`),
 * because a share can be a larger whole number than a stored number may be.
 * Money sums need a `bigint`. This file turns the kept lines into the lines
 * that `fingerprint.ts` reads, in the same order, and adds a list up.
 *
 * It reaches no network and no stored information, so a page may use it too.
 */

import type { ListLine } from './fingerprint.ts';

/** A line as the app keeps it: the share is whole-number text. */
export type KeptLine = { readonly wallet: string; readonly stroops: string };

/** The kept lines as the fingerprint reads them, in the same order: each share as a `bigint`. */
export function listLinesOf(kept: readonly KeptLine[]): ListLine[] {
  return kept.map((line) => ({ wallet: line.wallet, stroops: BigInt(line.stroops) }));
}

/** The list's sum: what a round needs to pay every line. An empty list adds up to zero. */
export function sumOf(lines: readonly ListLine[]): bigint {
  return lines.reduce((sum, line) => sum + line.stroops, BigInt(0));
}

/**
 * What every visitor may know about the kept list: how many lines it has, its
 * sum (whole-number text, because a page's values travel as text) and its
 * fingerprint (`null` while the list is empty). It names no wallet.
 */
export type ListFacts = { readonly count: number; readonly sum: string; readonly fingerprint: string | null };

/** One kept line as the organizer's page lists it: its own number, its wallet and its share as whole-number text. */
export type KeptRow = { readonly id: number; readonly wallet: string; readonly stroops: string };
