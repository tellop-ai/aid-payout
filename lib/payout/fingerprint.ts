/**
 * The payout list's fingerprint, and the proof for one line of it.
 *
 * The organizer's list never goes to Stellar. Only its fingerprint does: 32
 * bytes that change when any line changes. This file works that fingerprint
 * out, and builds the proof that lets one listed wallet show the contract that
 * its line is in the list.
 *
 * How the list becomes one fingerprint (the contract in `contracts/payout/`
 * checks a proof by exactly these rules, so change both together):
 *
 *  1. Each line gets its own fingerprint: SHA-256 of the line as the contract
 *     writes it, a record with three named values in this order: `amount` (the
 *     share, a whole number of the smallest unit of test XLM), `place` (the
 *     line's place in the list, counted from 0) and `wallet`.
 *  2. The lines stand in a row. Empty places are added at the end, each 32
 *     zero bytes, until the row's length is 1, 2, 4, 8 and so on.
 *  3. Neighbours are joined two by two: SHA-256 of the left one followed by
 *     the right one. That gives a row half as long. The joining repeats until
 *     one fingerprint is left: the list's.
 *
 * A line's proof is the neighbour it was joined with in each row, from the
 * bottom up. Whoever has the line and its proof can repeat the joining and
 * arrive at the list's fingerprint; nobody can do that for a line that is not
 * in the list.
 *
 * Fingerprints and proofs travel as text: two characters (0 to 9, a to f) for
 * each byte, so a fingerprint is 64 characters and a proof is 64 for each step.
 *
 * Server code: it runs where the list is kept, in a server component or a
 * route, and reaches no network. Never import it into a browser component.
 */

import { createHash } from 'node:crypto';

import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';

import { MAX_STROOPS, isAccountAddress } from '../stellar/network.ts';

/** One line of the list: a wallet (`G...`) and its share in the smallest unit of test XLM. */
export type ListLine = { readonly wallet: string; readonly stroops: bigint };

/** What a listed wallet needs to take its share: its line's place, its share, its proof and the list's fingerprint. */
export type ListedShare = {
  readonly place: number;
  readonly stroops: bigint;
  readonly proof: string;
  readonly fingerprint: string;
};

/** The most steps a proof may have: the contract reads no longer one. Sixteen steps cover 65,536 lines. */
export const MOST_PROOF_STEPS = 16;

/** The most lines a list may have for its proofs to fit in {@link MOST_PROOF_STEPS} steps. */
export const MOST_FINGERPRINT_LINES = 2 ** MOST_PROOF_STEPS;

/** A fingerprint as text: 64 characters, 0 to 9 and a to f. */
const FINGERPRINT_TEXT = /^[0-9a-f]{64}$/;

/** An empty place at the end of the row. */
const EMPTY_PLACE = new Uint8Array(32);

function isLine(line: unknown): line is ListLine {
  if (typeof line !== 'object' || line === null) return false;
  const { wallet, stroops } = line as { wallet?: unknown; stroops?: unknown };
  return isAccountAddress(wallet) && typeof stroops === 'bigint' && stroops > BigInt(0) && stroops <= MAX_STROOPS;
}

function isList(lines: unknown): lines is readonly ListLine[] {
  return Array.isArray(lines) && lines.length > 0 && lines.length <= MOST_FINGERPRINT_LINES && lines.every(isLine);
}

function toText(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function toBytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length / 2);
  for (let at = 0; at < bytes.length; at += 1) bytes[at] = Number.parseInt(text.slice(at * 2, at * 2 + 2), 16);
  return bytes;
}

/** Rule 1: one line's own fingerprint. */
function lineFingerprint(place: number, line: ListLine): Uint8Array {
  const named = (name: string, val: xdr.ScVal) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val });
  const written = xdr.ScVal.scvMap([
    named('amount', nativeToScVal(line.stroops, { type: 'i128' })),
    named('place', xdr.ScVal.scvU32(place)),
    named('wallet', new Address(line.wallet).toScVal()),
  ]);
  return createHash('sha256').update(written.toXDR()).digest();
}

/** Rule 3: two neighbours joined, the left one first. */
function joined(left: Uint8Array, right: Uint8Array): Uint8Array {
  return createHash('sha256').update(left).update(right).digest();
}

/** Every row, from the lines' own fingerprints at the bottom to the list's one fingerprint at the top. */
function rowsOf(lines: readonly ListLine[]): Uint8Array[][] {
  let row = lines.map((line, place) => lineFingerprint(place, line));
  let length = 1;
  while (length < row.length) length *= 2;
  while (row.length < length) row.push(EMPTY_PLACE);
  const rows = [row];
  while (row.length > 1) {
    const above: Uint8Array[] = [];
    for (let at = 0; at < row.length; at += 2) above.push(joined(row[at], row[at + 1]));
    rows.push(above);
    row = above;
  }
  return rows;
}

/** The neighbour that the line at `place` was joined with in each row, from the bottom up, as one text. */
function proofIn(rows: Uint8Array[][], place: number): string {
  let at = place;
  let proof = '';
  for (const row of rows.slice(0, -1)) {
    proof += toText(row[at % 2 === 0 ? at + 1 : at - 1]);
    at = Math.floor(at / 2);
  }
  return proof;
}

/**
 * The list's fingerprint as 64 characters, or `null` when this is not a list a
 * round can be opened with: no line, more than 65,536 lines, a wallet that is
 * not a wallet address, or a share that is not above zero.
 */
export function listFingerprint(lines: readonly ListLine[]): string | null {
  if (!isList(lines)) return null;
  const rows = rowsOf(lines);
  return toText(rows[rows.length - 1][0]);
}

/**
 * The proof for the line at `place` (counted from 0) as text, 64 characters
 * for each step, or `null` when the list is not one (see {@link listFingerprint})
 * or has no such line. A list of one line has an empty proof.
 */
export function proofFor(lines: readonly ListLine[], place: number): string | null {
  if (!isList(lines) || !Number.isInteger(place) || place < 0 || place >= lines.length) return null;
  return proofIn(rowsOf(lines), place);
}

/**
 * Whether `line` at `place`, joined with `proof`, arrives at `fingerprint`:
 * the same check the contract makes before it pays a share.
 */
export function proofLeadsTo(fingerprint: string, place: number, line: ListLine, proof: string): boolean {
  if (typeof fingerprint !== 'string' || !FINGERPRINT_TEXT.test(fingerprint)) return false;
  if (typeof proof !== 'string' || proof.length % 64 !== 0 || proof.length > MOST_PROOF_STEPS * 64) return false;
  if (proof !== '' && !/^[0-9a-f]+$/.test(proof)) return false;
  const steps = proof.length / 64;
  if (!isLine(line) || !Number.isInteger(place) || place < 0 || place >= 2 ** steps) return false;
  let at = place;
  let reached = lineFingerprint(place, line);
  for (let step = 0; step < steps; step += 1) {
    const neighbour = toBytes(proof.slice(step * 64, step * 64 + 64));
    reached = at % 2 === 0 ? joined(reached, neighbour) : joined(neighbour, reached);
    at = Math.floor(at / 2);
  }
  return toText(reached) === fingerprint;
}

/**
 * What `wallet` needs to take its share from this list, or `null` when the
 * list is not one or the wallet has no line in it. A list has one line for a
 * wallet; if it had two, this answers the first.
 */
export function shareOf(lines: readonly ListLine[], wallet: string): ListedShare | null {
  if (!isList(lines)) return null;
  const place = lines.findIndex((line) => line.wallet === wallet);
  if (place === -1) return null;
  const rows = rowsOf(lines);
  return { place, stroops: lines[place].stroops, proof: proofIn(rows, place), fingerprint: toText(rows[rows.length - 1][0]) };
}
