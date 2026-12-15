/**
 * The app's calls to its `payout` contract (`contracts/payout/`): the organizer
 * opens one round with the fingerprint of their list, each listed wallet takes
 * its own share once, and the organizer takes back what is left after the
 * round's end. Amounts are whole numbers of the smallest unit of test XLM,
 * counted as a `bigint`.
 *
 * Built on the three general calls of `contract.ts`, as `docs/stellar/contracts.md`
 * says ("Calling it from the page"):
 *
 *  - {@link readPayout}: the owner's wallet, the test money's contract and the
 *    round, in one read-only question, nothing signed;
 *  - {@link readShareTaken}: whether one line's share was already taken, one read;
 *  - {@link prepareOpenRound}, {@link prepareClaim} and {@link prepareTakeBack}:
 *    a call prepared for the connected wallet to sign;
 *  - {@link openRound}, {@link claimShare} and {@link takeBack}: prepared,
 *    signed in the wallet (`signWithWallet`) and sent (`sendCall`), each step
 *    reported through `onStage` so the page can say what it waits for.
 *
 * The fingerprint and a line's proof are text here, as `lib/payout/fingerprint.ts`
 * makes them: a page's call can hand a contract text, never raw bytes.
 *
 * Every answer is `{ ok: true, ... }` or `{ ok: false, reason, code? }`, where
 * `reason` is one of `STELLAR_PROBLEMS` and `code` is the contract's own number
 * when it said no (`call-refused`). {@link PAYOUT_REFUSALS} names each number.
 * Every answer the network gives is checked for its shape before use.
 *
 * The contract's address comes from its record, through
 * `loadContractRecord('payout')` on the server; never written here.
 */

import { prepareCall, readContract, sendCall } from './contract.ts';
import type { ContractArgument } from './contract.ts';
import { signWithWallet } from './freighter.ts';
import { isAccountAddress, isContractAddress } from './network.ts';
import type { Endpoints, StellarProblem } from './network.ts';

/** The contract's limits, for a form to state before the contract has to refuse. */
export const PAYOUT_LIMITS = Object.freeze({
  /** A round lasts at least this many days. */
  fewestDays: 1,
  /** A round lasts at most this many days. */
  mostDays: 90,
  /** A proof has at most this many steps of 64 characters. */
  mostProofSteps: 16,
});

/**
 * Every number the contract can refuse with, by name. 900 to 910 are the
 * contract's own; 1301, 1302 and 1401 come from OpenZeppelin's part of it when
 * a share is taken; 10 is the test money's own, when the owner's wallet holds
 * less than the round's sum.
 */
export const PAYOUT_REFUSALS = Object.freeze({
  roundAlreadyOpened: 900,
  fingerprintNotValid: 901,
  daysOutOfRange: 902,
  sumNotPositive: 903,
  noRound: 904,
  roundEnded: 905,
  shareNotPositive: 906,
  proofNotValid: 907,
  notEnoughLeft: 908,
  roundNotEnded: 909,
  nothingLeft: 910,
  shareAlreadyTaken: 1301,
  notInTheList: 1302,
  placeNotInTheList: 1401,
  notEnoughTestMoney: 10,
});

/** A call that did not go ahead, and why. `code` is the contract's own number when it refused. */
export type PayoutProblem = { readonly ok: false; readonly reason: StellarProblem; readonly code?: number };

/** The one round, once the owner has opened it. */
export type PayoutRound = {
  /** The list's fingerprint the round was opened with: 64 characters. */
  readonly fingerprint: string;
  /** When the round ends, in seconds since 1970. */
  readonly endsAt: number;
  /** Whether that time has come, by the network's own clock. */
  readonly ended: boolean;
  /** The round's whole sum, which the owner moved into the contract. */
  readonly total: bigint;
  /** The sum of the shares taken so far. */
  readonly claimed: bigint;
  /** How many shares were taken so far. */
  readonly claims: number;
  /** What the owner took back after the end. */
  readonly takenBack: bigint;
  /** What is still in the contract: the sum, less the shares taken and what the owner took back. */
  readonly left: bigint;
};

export type PayoutReading =
  | {
      readonly ok: true;
      /** The owner's wallet: the only one that opens the round and takes back what is left. */
      readonly owner: string;
      /** The contract of the money the round pays in: the test money's, when the app was published as it says. */
      readonly moneyContract: string;
      /** The round, or `null` until the owner opens it. */
      readonly round: PayoutRound | null;
    }
  | PayoutProblem;

export type ShareTakenReading = { readonly ok: true; readonly taken: boolean } | PayoutProblem;

export type PreparedPayout = { readonly ok: true; readonly xdr: string } | PayoutProblem;

/** How a change ended. `hash` is set when it is, or may be, on the network. */
export type PayoutChange =
  | { readonly ok: true; readonly hash: string }
  | (PayoutProblem & { readonly hash: string | null });

/** The steps of a change, in order. */
export type PayoutStage = 'preparing' | 'approving' | 'sending';

const UNEXPECTED: PayoutProblem = Object.freeze({ ok: false, reason: 'unexpected-answer' });
const NOT_A_VALUE: PayoutProblem = Object.freeze({ ok: false, reason: 'invalid-value' });
const NOT_AN_AMOUNT: PayoutProblem = Object.freeze({ ok: false, reason: 'invalid-amount' });

/** A fingerprint as text: 64 characters, 0 to 9 and a to f. */
const FINGERPRINT_TEXT = /^[0-9a-f]{64}$/;
/** A proof as text: from no step to 16 steps of 64 characters. */
const PROOF_TEXT = /^(?:[0-9a-f]{64}){0,16}$/;
/** The names of the overview's ten values, in the order the contract gives them. */
const OVERVIEW_NAMES = 'claimed,claims,ended,ends_at,fingerprint,money_contract,opened,owner,taken_back,total';
/** The latest second a date can show. */
const LATEST_SECOND = BigInt(8_640_000_000_000);

function problemOf(reading: { readonly reason: StellarProblem; readonly code?: number }): PayoutProblem {
  return reading.code === undefined ? { ok: false, reason: reading.reason } : { ok: false, reason: reading.reason, code: reading.code };
}

function isAmount(value: unknown): value is bigint {
  return typeof value === 'bigint' && value >= BigInt(0);
}

/** A whole number that the contract takes or gives as one: a place, a count, a number of days. */
function isWholeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 4_294_967_295;
}

function toText(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The round out of the contract's overview, `null` before it is opened, or `undefined` when the answer is not one. */
function roundOf(overview: Record<string, unknown>): PayoutRound | null | undefined {
  const { claimed, claims, ended, ends_at: endsAt, fingerprint, opened, taken_back: takenBack, total } = overview;
  if (typeof opened !== 'boolean' || typeof ended !== 'boolean') return undefined;
  if (!isAmount(claimed) || !isAmount(takenBack) || !isAmount(total) || !isWholeNumber(claims)) return undefined;
  if (typeof endsAt !== 'bigint' || endsAt < BigInt(0) || endsAt > LATEST_SECOND) return undefined;
  if (!(fingerprint instanceof Uint8Array) || fingerprint.length !== 32) return undefined;
  const left = total - claimed - takenBack;
  if (!opened) {
    // Before the round every number is zero: anything else is not this app's contract.
    const empty = total === BigInt(0) && claimed === BigInt(0) && takenBack === BigInt(0) && claims === 0 && endsAt === BigInt(0);
    return empty && !ended && fingerprint.every((byte) => byte === 0) ? null : undefined;
  }
  if (total === BigInt(0) || left < BigInt(0)) return undefined;
  return { fingerprint: toText(fingerprint), endsAt: Number(endsAt), ended, total, claimed, claims, takenBack, left };
}

/** The owner's wallet, the test money's contract and the round: one read, nothing signed. */
export async function readPayout(contractId: string, endpoints?: Endpoints): Promise<PayoutReading> {
  const reading = await readContract(contractId, 'overview', [], endpoints);
  if (!reading.ok) return problemOf(reading);
  const overview = reading.value;
  if (typeof overview !== 'object' || overview === null || Array.isArray(overview)) return UNEXPECTED;
  if (Object.keys(overview).sort().join(',') !== OVERVIEW_NAMES) return UNEXPECTED;
  const { owner, money_contract: moneyContract } = overview as Record<string, unknown>;
  if (!isAccountAddress(owner) && !isContractAddress(owner)) return UNEXPECTED;
  if (!isContractAddress(moneyContract)) return UNEXPECTED;
  const round = roundOf(overview as Record<string, unknown>);
  return round === undefined ? UNEXPECTED : { ok: true, owner, moneyContract, round };
}

/** Whether the share of the line at `place` (counted from 0) was already taken: one read, nothing signed. */
export async function readShareTaken(contractId: string, place: number, endpoints?: Endpoints): Promise<ShareTakenReading> {
  if (!isWholeNumber(place)) return NOT_A_VALUE;
  const reading = await readContract(contractId, 'is_claimed', [{ type: 'u32', value: String(place) }], endpoints);
  if (!reading.ok) return problemOf(reading);
  return typeof reading.value === 'boolean' ? { ok: true, taken: reading.value } : UNEXPECTED;
}

/**
 * The owner's opening of the round, prepared for the owner's wallet to sign:
 * the list's `fingerprint` (64 characters), the round's length in `days` and
 * its whole sum `total`, which moves from the owner's wallet into the contract.
 * A fingerprint that is not one, days that are not a whole number and a sum
 * that is not above zero are refused before the network is asked; the
 * contract itself holds the days to 1 to 90 (refusal 902).
 */
export async function prepareOpenRound(
  contractId: string,
  owner: string,
  fingerprint: string,
  days: number,
  total: bigint,
  endpoints?: Endpoints,
): Promise<PreparedPayout> {
  if (typeof fingerprint !== 'string' || !FINGERPRINT_TEXT.test(fingerprint) || !isWholeNumber(days)) return NOT_A_VALUE;
  if (typeof total !== 'bigint' || total <= BigInt(0)) return NOT_AN_AMOUNT;
  const args: ContractArgument[] = [
    { type: 'string', value: fingerprint },
    { type: 'u32', value: String(days) },
    { type: 'i128', value: total },
  ];
  const prepared = await prepareCall(contractId, 'open_round', args, owner, endpoints);
  return prepared.ok ? { ok: true, xdr: prepared.xdr } : problemOf(prepared);
}

/**
 * A listed wallet's taking of its own share, prepared for that wallet to sign:
 * its line's `place` in the list (counted from 0), its share `amount` and its
 * `proof`, all three as `shareOf` in `lib/payout/fingerprint.ts` gives them.
 * A place, a share or a proof that is not one is refused before the network is asked.
 */
export async function prepareClaim(
  contractId: string,
  wallet: string,
  place: number,
  amount: bigint,
  proof: string,
  endpoints?: Endpoints,
): Promise<PreparedPayout> {
  if (!isWholeNumber(place) || typeof proof !== 'string' || !PROOF_TEXT.test(proof)) return NOT_A_VALUE;
  if (typeof amount !== 'bigint' || amount <= BigInt(0)) return NOT_AN_AMOUNT;
  const args: ContractArgument[] = [
    { type: 'address', value: wallet },
    { type: 'u32', value: String(place) },
    { type: 'i128', value: amount },
    { type: 'string', value: proof },
  ];
  const prepared = await prepareCall(contractId, 'claim', args, wallet, endpoints);
  return prepared.ok ? { ok: true, xdr: prepared.xdr } : problemOf(prepared);
}

/** The owner's taking back of what is left after the round's end, prepared for the owner's wallet to sign. */
export async function prepareTakeBack(contractId: string, owner: string, endpoints?: Endpoints): Promise<PreparedPayout> {
  const prepared = await prepareCall(contractId, 'take_back', [], owner, endpoints);
  return prepared.ok ? { ok: true, xdr: prepared.xdr } : problemOf(prepared);
}

/**
 * Sends what the wallet signed and waits a bounded time. One that may still go
 * through is `still-pending` with its `hash`; one refused on the network keeps
 * its `hash` too (it is on the explorer). One the network never took has none.
 */
export async function sendSignedPayout(signedXdr: string, endpoints?: Endpoints): Promise<PayoutChange> {
  const sent = await sendCall(signedXdr, endpoints);
  if (sent.ok) return { ok: true, hash: sent.hash };
  const hash = sent.hash ?? null;
  if (sent.status === 'pending') return { ok: false, reason: 'still-pending', hash };
  return { ...problemOf(sent), hash: sent.status === 'failed' ? hash : null };
}

async function prepareSignSend(
  wallet: string,
  prepare: () => Promise<PreparedPayout>,
  onStage: (stage: PayoutStage) => void,
  endpoints?: Endpoints,
): Promise<PayoutChange> {
  onStage('preparing');
  const prepared = await prepare();
  if (!prepared.ok) return { ...prepared, hash: null };
  onStage('approving');
  const signed = await signWithWallet(prepared.xdr, wallet);
  if (!signed.ok) return { ok: false, reason: signed.reason, hash: null };
  onStage('sending');
  return sendSignedPayout(signed.signedXdr, endpoints);
}

const NO_STAGES = (): void => {};

/** The owner opens the round: prepared, signed in the owner's wallet, sent. */
export function openRound(
  contractId: string,
  owner: string,
  fingerprint: string,
  days: number,
  total: bigint,
  onStage: (stage: PayoutStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<PayoutChange> {
  return prepareSignSend(owner, () => prepareOpenRound(contractId, owner, fingerprint, days, total, endpoints), onStage, endpoints);
}

/** A listed wallet takes its own share: prepared, signed in that wallet, sent. */
export function claimShare(
  contractId: string,
  wallet: string,
  place: number,
  amount: bigint,
  proof: string,
  onStage: (stage: PayoutStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<PayoutChange> {
  return prepareSignSend(wallet, () => prepareClaim(contractId, wallet, place, amount, proof, endpoints), onStage, endpoints);
}

/** The owner takes back what is left after the round's end: prepared, signed in the owner's wallet, sent. */
export function takeBack(
  contractId: string,
  owner: string,
  onStage: (stage: PayoutStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<PayoutChange> {
  return prepareSignSend(owner, () => prepareTakeBack(contractId, owner, endpoints), onStage, endpoints);
}
