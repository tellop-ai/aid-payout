/**
 * What the payout page shows, decided from what it knows.
 *
 * Everything here is pure: it takes what the page has found out (the contract's
 * record, the round as the network answered it, the kept list's facts, the
 * connected wallet) and answers which state each part of the page is in. The
 * parts (`payout-round.tsx`, `payout-share.tsx`, `payout-organizer.tsx`) only
 * draw that state, and `tests/payout-view.test.mjs` checks each state here
 * without drawing anything.
 *
 * It also turns each number the contract can refuse with into words
 * ({@link refusalWords}). Each message key is written out one by one, so that
 * Tellop's word checks, which look for keys written in the code, see them all.
 */

import { formatDate, formatTime } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { ListFacts } from '../lib/payout/list.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';
import { PAYOUT_LIMITS, PAYOUT_REFUSALS } from '../lib/stellar/payout.ts';
import type { PayoutReading, PayoutRound } from '../lib/stellar/payout.ts';

import { problemWords } from './stellar-problems.ts';

/* ------------------------------------------------------------------------ */
/* The contract and its one round                                           */
/* ------------------------------------------------------------------------ */

/** Where the contract and its one round stand. */
export type ContractState =
  /** Nobody published the contract yet: the first sight in Tellop's preview. */
  | { readonly kind: 'not-published' }
  /** Published; the round is being read from the test network. */
  | { readonly kind: 'reading' }
  /** The round could not be read: the test network was cleared, the record was archived, or the network is away. */
  | { readonly kind: 'problem'; readonly reason: StellarProblem }
  /** Published with another money's address: the amounts are not test XLM, so nothing is offered. */
  | { readonly kind: 'other-money' }
  /** Published; the organizer has not opened the round. */
  | { readonly kind: 'no-round'; readonly owner: string }
  /**
   * The round: `running` until its end; `ended` once the end has come and
   * something is left; `finished` once the end has come and nothing is left.
   * `listMatches` is whether the kept list is still the list the round was
   * opened with.
   */
  | {
      readonly kind: 'running' | 'ended' | 'finished';
      readonly owner: string;
      readonly round: PayoutRound;
      readonly listMatches: boolean;
    };

/**
 * The contract's state. `contractId` is `null` before publishing; `reading` is
 * `null` while the network is asked. The end is the network's own answer
 * (`round.ended`), never this device's clock.
 */
export function contractState(
  contractId: string | null,
  reading: PayoutReading | null,
  testMoneyContract: string,
  listFingerprint: string | null,
): ContractState {
  if (contractId === null) return { kind: 'not-published' };
  if (reading === null) return { kind: 'reading' };
  if (!reading.ok) return { kind: 'problem', reason: reading.reason };
  if (reading.moneyContract !== testMoneyContract) return { kind: 'other-money' };
  const owner = reading.owner;
  const round = reading.round;
  if (round === null) return { kind: 'no-round', owner };
  const listMatches = listFingerprint === round.fingerprint;
  if (!round.ended) return { kind: 'running', owner, round, listMatches };
  return { kind: round.left > BigInt(0) ? 'ended' : 'finished', owner, round, listMatches };
}

/** How much of the round's sum was taken, as a whole percentage from 0 to 100. */
export function takenPercent(round: Pick<PayoutRound, 'claimed' | 'total'>): number {
  return Number((round.claimed * BigInt(100)) / round.total);
}

/** The round's end as a date and a time of day, in the reader's language. */
export function endWords(round: PayoutRound, locale: Locale): { readonly date: string; readonly time: string } {
  const end = new Date(round.endsAt * 1000);
  return { date: formatDate(end, locale), time: formatTime(end, locale) };
}

/* ------------------------------------------------------------------------ */
/* The connected wallet's own share                                         */
/* ------------------------------------------------------------------------ */

/** What the app's own list says about the connected wallet. */
export type ShareLookup =
  | { readonly kind: 'looking' }
  /** The app could not answer just now. */
  | { readonly kind: 'unread' }
  | { readonly kind: 'not-listed' }
  /** Listed: the line's place (counted from 0), its share and its proof. */
  | { readonly kind: 'listed'; readonly place: number; readonly stroops: bigint; readonly proof: string };

/** Whether the listed share was already taken, as the network answered. */
export type TakenState =
  | { readonly kind: 'reading' }
  | { readonly kind: 'known'; readonly taken: boolean }
  | { readonly kind: 'problem'; readonly reason: StellarProblem };

/** Where a listed wallet's share stands. */
export type ShareStatus =
  /** The contract is not published yet. */
  | 'waits-publish'
  /** Published, and the organizer has not opened the round. */
  | 'waits-round'
  /** The round is being read from the test network. */
  | 'round-unknown'
  /** No round answers here: the contract is gone or could not be read, or it was published with another money. The round's own card says why. */
  | 'round-away'
  /** The round runs, and the kept list is no longer its list, so no proof from it passes. */
  | 'list-differs'
  /** The round has ended, and the kept list is no longer its list, so the app cannot tell whether this share was taken. */
  | 'round-over'
  | 'checking'
  | 'check-failed'
  | 'taken'
  /** The round ended before this share was taken. */
  | 'missed'
  /** The wallet has no test XLM yet, so it cannot pay the network's small fee. */
  | 'needs-test-money'
  /** Less is left in the round than this share. */
  | 'not-enough-left'
  | 'can-take';

export type ShareView =
  /** No wallet is connected. */
  | { readonly kind: 'connect' }
  | { readonly kind: 'looking' }
  | { readonly kind: 'unread' }
  | { readonly kind: 'not-listed' }
  | {
      readonly kind: 'listed';
      readonly place: number;
      readonly stroops: bigint;
      readonly proof: string;
      readonly status: ShareStatus;
      /** Why the check failed, when `status` is `check-failed`. */
      readonly problem: StellarProblem | null;
    };

/**
 * The share part's state. `address` is the connected wallet (`null`: none),
 * `lookup` what the app's list says about it, `taken` what the network says
 * about its line, and `testMoney` the wallet's test XLM (`null`: not known).
 */
export function shareView(
  address: string | null,
  lookup: ShareLookup | null,
  contract: ContractState,
  taken: TakenState | null,
  testMoney: bigint | null,
): ShareView {
  if (address === null) return { kind: 'connect' };
  if (lookup === null || lookup.kind === 'looking') return { kind: 'looking' };
  if (lookup.kind !== 'listed') return { kind: lookup.kind };
  const { place, stroops, proof } = lookup;
  const listed = (status: ShareStatus, problem: StellarProblem | null = null): ShareView => ({ kind: 'listed', place, stroops, proof, status, problem });
  if (contract.kind === 'not-published') return listed('waits-publish');
  if (contract.kind === 'no-round') return listed('waits-round');
  if (contract.kind === 'reading') return listed('round-unknown');
  if (contract.kind === 'problem' || contract.kind === 'other-money') return listed('round-away');
  // A changed list stops shares only while the round runs. After the end nothing can be taken anyway.
  if (!contract.listMatches) return listed(contract.kind === 'running' ? 'list-differs' : 'round-over');
  if (taken === null || taken.kind === 'reading') return listed('checking');
  if (taken.kind === 'problem') return listed('check-failed', taken.reason);
  if (taken.taken) return listed('taken');
  if (contract.kind !== 'running') return listed('missed');
  if (testMoney !== null && testMoney === BigInt(0)) return listed('needs-test-money');
  if (contract.round.left < stroops) return listed('not-enough-left');
  return listed('can-take');
}

/* ------------------------------------------------------------------------ */
/* The organizer: the list and the round                                    */
/* ------------------------------------------------------------------------ */

/**
 * Why the organizer cannot change the list now, or `null` when they can.
 * Until the round is finished its own list stays as it is: a changed list has
 * another fingerprint, and then no share could be taken. While the round
 * cannot be read, the app cannot tell, so the list stays too.
 *
 * The lock keeps the round's list as it is. A kept list that is already
 * another list (it was changed in a second window, say) is not locked: the
 * organizer needs Add and Remove to put it back ({@link roundListToPutBack}).
 */
export function listLock(contract: ContractState): 'round-open' | 'round-unknown' | null {
  switch (contract.kind) {
    case 'running':
    case 'ended':
      return contract.listMatches ? 'round-open' : null;
    case 'reading':
      return 'round-unknown';
    case 'problem':
      // A contract that is gone (the test network was cleared) runs no round.
      return contract.reason === 'contract-not-found' ? null : 'round-unknown';
    case 'not-published':
    case 'other-money':
    case 'no-round':
    case 'finished':
      return null;
  }
}

/**
 * The fingerprint the kept list must have again, or `null` when nothing is to
 * be put back: the round runs, and the kept list is not the list it was opened
 * with, so no share can be taken until the organizer puts the list back. After
 * the round's end nothing can be taken anyway, so a changed list no longer
 * matters.
 */
export function roundListToPutBack(contract: ContractState): string | null {
  return contract.kind === 'running' && !contract.listMatches ? contract.round.fingerprint : null;
}

/** Why the organizer's wallet cannot act yet. */
export type OrganizerBlock =
  /** The list has no line, so there is no round to open. */
  | 'empty-list'
  /** No wallet is connected. */
  | 'connect'
  /** The connected wallet is not the one the contract was published with as its owner. */
  | 'other-wallet'
  /** The connected wallet holds less than the list's sum. */
  | 'not-enough-test-money';

/** What the organizer's wallet can do with the round now. */
export type OrganizerView =
  /** Nothing: not published, or the round cannot be read. */
  | { readonly kind: 'none' }
  /** Open the round with the list's `sum`, unless `block` says why not. */
  | { readonly kind: 'open'; readonly owner: string; readonly sum: bigint; readonly block: OrganizerBlock | null }
  /** The round runs: taking back comes after its end. */
  | { readonly kind: 'waits-end' }
  /** The round ended with `left` in it: take it back, unless `block` says why not. */
  | { readonly kind: 'take-back'; readonly owner: string; readonly left: bigint; readonly block: 'connect' | 'other-wallet' | null }
  /** The round is over and nothing is left. A new round needs a new publish. */
  | { readonly kind: 'finished' };

/** The organizer's round actions. `address` and `testMoney` are the connected wallet's (`null`: none, not known). */
export function organizerView(contract: ContractState, list: ListFacts, address: string | null, testMoney: bigint | null): OrganizerView {
  const walletBlock = (owner: string): 'connect' | 'other-wallet' | null => (address === null ? 'connect' : address === owner ? null : 'other-wallet');
  switch (contract.kind) {
    case 'no-round': {
      const sum = BigInt(list.sum);
      const owner = contract.owner;
      if (list.count === 0 || list.fingerprint === null) return { kind: 'open', owner, sum, block: 'empty-list' };
      const block = walletBlock(owner) ?? (testMoney !== null && testMoney < sum ? 'not-enough-test-money' : null);
      return { kind: 'open', owner, sum, block };
    }
    case 'running':
      return { kind: 'waits-end' };
    case 'ended':
      return { kind: 'take-back', owner: contract.owner, left: contract.round.left, block: walletBlock(contract.owner) };
    case 'finished':
      return { kind: 'finished' };
    case 'not-published':
    case 'reading':
    case 'problem':
    case 'other-money':
      return { kind: 'none' };
  }
}

/** A typed number of days as the contract takes it: a whole number from 1 to 90, or `null`. */
export function readDays(typed: string): number | null {
  const text = typed.trim();
  if (!/^[0-9]{1,3}$/.test(text)) return null;
  const days = Number(text);
  return days >= PAYOUT_LIMITS.fewestDays && days <= PAYOUT_LIMITS.mostDays ? days : null;
}

/* ------------------------------------------------------------------------ */
/* Words                                                                    */
/* ------------------------------------------------------------------------ */

/**
 * The words for a change that did not go ahead. When the contract itself said
 * no (`call-refused`), its number picks the words; a number this page does not
 * know reads as the kit's general words. A change that only the organizer's
 * wallet may make reads as that. Everything else is the kit's own words.
 */
export function refusalWords(problem: { readonly reason: StellarProblem; readonly code?: number }, locale: Locale): string {
  if (problem.reason === 'needs-another-signature') return t('payout.refusalNotOrganizer', locale);
  if (problem.reason !== 'call-refused') return problemWords(problem.reason, locale);
  switch (problem.code) {
    case PAYOUT_REFUSALS.roundAlreadyOpened:
      return t('payout.refusal900', locale);
    case PAYOUT_REFUSALS.fingerprintNotValid:
      return t('payout.refusal901', locale);
    case PAYOUT_REFUSALS.daysOutOfRange:
      return t('payout.refusal902', locale);
    case PAYOUT_REFUSALS.sumNotPositive:
      return t('payout.refusal903', locale);
    case PAYOUT_REFUSALS.noRound:
      return t('payout.refusal904', locale);
    case PAYOUT_REFUSALS.roundEnded:
      return t('payout.refusal905', locale);
    case PAYOUT_REFUSALS.shareNotPositive:
      return t('payout.refusal906', locale);
    case PAYOUT_REFUSALS.proofNotValid:
      return t('payout.refusal907', locale);
    case PAYOUT_REFUSALS.notEnoughLeft:
      return t('payout.refusal908', locale);
    case PAYOUT_REFUSALS.roundNotEnded:
      return t('payout.refusal909', locale);
    case PAYOUT_REFUSALS.nothingLeft:
      return t('payout.refusal910', locale);
    case PAYOUT_REFUSALS.shareAlreadyTaken:
      return t('payout.refusal1301', locale);
    case PAYOUT_REFUSALS.notInTheList:
      return t('payout.refusal1302', locale);
    case PAYOUT_REFUSALS.placeNotInTheList:
      return t('payout.refusal1401', locale);
    case PAYOUT_REFUSALS.notEnoughTestMoney:
      return problemWords('not-enough-test-money', locale);
    default:
      return problemWords('call-refused', locale);
  }
}
