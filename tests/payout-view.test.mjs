/**
 * What the payout page shows, decided from what it knows (`app/payout-view.ts`).
 *
 * Held here, without drawing anything: where the contract and its one round
 * stand; where a connected wallet's share stands, with each limit tested on it
 * and on both sides; what the organizer's wallet may do; when the list is
 * locked; which days a round may last; and that each number the contract can
 * refuse with reads as its own words, in English and in Turkish.
 *
 * Nothing here reaches the network.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { contractState, endWords, listLock, organizerView, readDays, refusalWords, roundListToPutBack, shareView, takenPercent } from '../app/payout-view.ts';
import { problemWords } from '../app/stellar-problems.ts';
import { MESSAGES, t } from '../lib/i18n/index.js';
import { EXAMPLE_FINGERPRINT, EXAMPLE_PROOF } from '../lib/payout/example.ts';
import { TEST_MONEY_CONTRACT } from '../lib/stellar/deployment.ts';
import { PAYOUT_REFUSALS } from '../lib/stellar/payout.ts';

import { CONTRACT_ID, testAccount } from './fixtures/stellar/fake-network.mjs';

/** The test XLM's address, from the kit's own constant: never typed here. */
const MONEY = TEST_MONEY_CONTRACT;
const OWNER = testAccount(1).publicKey();
const LISTED = testAccount(2).publicKey();
const OTHER_FINGERPRINT = 'ab'.repeat(32);
const XLM = BigInt(10_000_000);

/** A round as the network answers it: 100 test XLM, 40 of it taken in one share. */
function round(changes = {}) {
  const base = { fingerprint: EXAMPLE_FINGERPRINT, endsAt: 1_800_000_000, ended: false, total: BigInt(100) * XLM, claimed: BigInt(40) * XLM, claims: 1, takenBack: BigInt(0) };
  const made = { ...base, ...changes };
  return { ...made, left: made.total - made.claimed - made.takenBack };
}

const reading = (aRound, moneyContract = MONEY) => ({ ok: true, owner: OWNER, moneyContract, round: aRound });
const state = (aRound, fingerprint = EXAMPLE_FINGERPRINT) => contractState(CONTRACT_ID, reading(aRound), MONEY, fingerprint);
const listed = { kind: 'listed', place: 1, stroops: BigInt(40) * XLM, proof: EXAMPLE_PROOF };
const notTaken = { kind: 'known', taken: false };
const list = (count, sum, fingerprint = EXAMPLE_FINGERPRINT) => ({ count, sum: String(sum), fingerprint });

test('the contract’s state follows its record, the network’s answer and the money it was published with', () => {
  assert.deepEqual(contractState(null, null, MONEY, null), { kind: 'not-published' });
  assert.deepEqual(contractState(CONTRACT_ID, null, MONEY, null), { kind: 'reading' });
  // A cleared test network and an archived record are states, not errors.
  for (const reason of ['contract-not-found', 'contract-archived', 'unreachable', 'busy']) {
    assert.deepEqual(contractState(CONTRACT_ID, { ok: false, reason }, MONEY, null), { kind: 'problem', reason });
  }
  assert.deepEqual(contractState(CONTRACT_ID, reading(null), MONEY, EXAMPLE_FINGERPRINT), { kind: 'no-round', owner: OWNER });
  // Published with another money's address: nothing is offered, round or no round.
  assert.deepEqual(contractState(CONTRACT_ID, reading(null, CONTRACT_ID), MONEY, null), { kind: 'other-money' });
  assert.deepEqual(contractState(CONTRACT_ID, reading(round(), CONTRACT_ID), MONEY, EXAMPLE_FINGERPRINT), { kind: 'other-money' });
});

test('a round runs until the network says it ended, then it is ended while something is left and finished at nothing', () => {
  assert.equal(state(round()).kind, 'running');
  // The end is the network's own answer: a time already past on this device does not end it.
  assert.equal(state(round({ endsAt: 1 })).kind, 'running');
  assert.equal(state(round({ ended: true })).kind, 'ended');
  // One smallest unit left is still something to take back; nothing left is finished.
  assert.equal(state(round({ ended: true, claimed: BigInt(100) * XLM - BigInt(1) })).kind, 'ended');
  assert.equal(state(round({ ended: true, claimed: BigInt(100) * XLM })).kind, 'finished');
  assert.equal(state(round({ ended: true, takenBack: BigInt(60) * XLM })).kind, 'finished');
  // All taken before the end: the round still runs until its end.
  assert.equal(state(round({ claimed: BigInt(100) * XLM })).kind, 'running');
});

test('the kept list matches the round only while its fingerprint is the round’s own', () => {
  assert.equal(state(round()).listMatches, true);
  assert.equal(state(round(), OTHER_FINGERPRINT).listMatches, false);
  // An emptied list has no fingerprint at all.
  assert.equal(state(round(), null).listMatches, false);
});

test('the part of the sum taken is a whole percentage, never rounded up', () => {
  assert.equal(takenPercent(round({ claimed: BigInt(0) })), 0);
  assert.equal(takenPercent(round()), 40);
  assert.equal(takenPercent(round({ claimed: BigInt(100) * XLM })), 100);
  assert.equal(takenPercent(round({ claimed: BigInt(100) * XLM - BigInt(1) })), 99);
  assert.equal(takenPercent(round({ total: BigInt(3), claimed: BigInt(1) })), 33);
});

test('the round’s end reads as a date and a time in each language', () => {
  const english = endWords(round(), 'en');
  const turkish = endWords(round(), 'tr');
  assert.match(english.date, /2027/);
  assert.match(turkish.date, /2027/);
  assert.notEqual(english.date, turkish.date);
  assert.match(english.time, /[0-9]{1,2}:[0-9]{2}/);
});

test('with no wallet, a wallet not found in the list, or no answer, the share part says so', () => {
  assert.deepEqual(shareView(null, null, state(round()), null, null), { kind: 'connect' });
  assert.deepEqual(shareView(LISTED, null, state(round()), null, null), { kind: 'looking' });
  assert.deepEqual(shareView(LISTED, { kind: 'looking' }, state(round()), null, null), { kind: 'looking' });
  assert.deepEqual(shareView(LISTED, { kind: 'unread' }, state(round()), null, null), { kind: 'unread' });
  assert.deepEqual(shareView(LISTED, { kind: 'not-listed' }, state(round()), null, null), { kind: 'not-listed' });
});

test('a listed share waits for publishing, for the round, or for the round to be read', () => {
  const status = (contract) => shareView(LISTED, listed, contract, null, null).status;
  assert.equal(status({ kind: 'not-published' }), 'waits-publish');
  assert.equal(status(contractState(CONTRACT_ID, reading(null), MONEY, EXAMPLE_FINGERPRINT)), 'waits-round');
  // Only a reading that is underway promises an answer.
  assert.equal(status({ kind: 'reading' }), 'round-unknown');
});

test('a listed share is not promised a reading that will not come', () => {
  const status = (contract) => shareView(LISTED, listed, contract, null, null).status;
  // The test network was cleared, the record was archived, the network is away: the round's card says why.
  for (const reason of ['contract-not-found', 'contract-archived', 'unreachable', 'busy', 'unexpected-answer']) {
    assert.equal(status({ kind: 'problem', reason }), 'round-away', reason);
  }
  // Published with another money's address: nothing is offered, a round or none.
  assert.equal(status({ kind: 'other-money' }), 'round-away');
  assert.equal(status(contractState(CONTRACT_ID, reading(round(), CONTRACT_ID), MONEY, EXAMPLE_FINGERPRINT)), 'round-away');
});

test('a changed list stops a share only while the round runs; after the end the share reads as over', () => {
  const status = (aRound, taken = notTaken) => shareView(LISTED, listed, state(aRound, OTHER_FINGERPRINT), taken, XLM).status;
  // While the round runs, a changed list comes before everything else about it: no proof from the kept list passes.
  assert.equal(status(round()), 'list-differs');
  assert.equal(status(round(), { kind: 'known', taken: true }), 'list-differs');
  assert.equal(shareView(LISTED, listed, state(round(), null), notTaken, XLM).status, 'list-differs');
  // After the end nothing can be taken, whatever the list: no "until the two match again".
  assert.equal(status(round({ ended: true })), 'round-over');
  assert.equal(status(round({ ended: true, takenBack: BigInt(60) * XLM })), 'round-over');
  assert.equal(status(round({ ended: true, claimed: BigInt(100) * XLM })), 'round-over');
  // With the round's own list, the same rounds still say what happened to the share.
  assert.equal(shareView(LISTED, listed, state(round({ ended: true, takenBack: BigInt(60) * XLM })), notTaken, XLM).status, 'missed');
});

test('a listed share in a round is taken, missed, or can be taken, and the view carries its place, share and proof', () => {
  const view = (contract, taken, testMoney = XLM) => shareView(LISTED, listed, contract, taken, testMoney);
  assert.equal(view(state(round()), null).status, 'checking');
  assert.equal(view(state(round()), { kind: 'reading' }).status, 'checking');
  assert.deepEqual(view(state(round()), { kind: 'problem', reason: 'unreachable' }), { ...listed, status: 'check-failed', problem: 'unreachable' });
  assert.equal(view(state(round()), { kind: 'known', taken: true }).status, 'taken');
  // Taken stays taken after the end; not taken after the end is missed.
  assert.equal(view(state(round({ ended: true })), { kind: 'known', taken: true }).status, 'taken');
  assert.equal(view(state(round({ ended: true })), notTaken).status, 'missed');
  assert.equal(view(state(round({ ended: true, takenBack: BigInt(60) * XLM })), notTaken).status, 'missed');
  assert.deepEqual(view(state(round()), notTaken), { ...listed, status: 'can-take', problem: null });
});

test('a share can be taken only by a wallet with test XLM, from a round that still holds it', () => {
  const status = (aRound, testMoney) => shareView(LISTED, listed, state(aRound), notTaken, testMoney).status;
  // The wallet's test XLM: none, the smallest unit, and not known yet (the press may go on).
  assert.equal(status(round(), BigInt(0)), 'needs-test-money');
  assert.equal(status(round(), BigInt(1)), 'can-take');
  assert.equal(status(round(), null), 'can-take');
  // What is left in the round: exactly the share, one unit less, one unit more.
  const total = (left) => round({ total: BigInt(40) * XLM + left, claimed: BigInt(40) * XLM });
  assert.equal(status(total(BigInt(40) * XLM), XLM), 'can-take');
  assert.equal(status(total(BigInt(40) * XLM - BigInt(1)), XLM), 'not-enough-left');
  assert.equal(status(total(BigInt(40) * XLM + BigInt(1)), XLM), 'can-take');
});

test('the round’s own list is locked until the round is finished or cannot be read, and free otherwise', () => {
  assert.equal(listLock({ kind: 'not-published' }), null);
  assert.equal(listLock(contractState(CONTRACT_ID, reading(null), MONEY, null)), null);
  assert.equal(listLock(state(round())), 'round-open');
  assert.equal(listLock(state(round({ ended: true }))), 'round-open');
  assert.equal(listLock(state(round({ ended: true, takenBack: BigInt(60) * XLM }))), null);
  assert.equal(listLock({ kind: 'reading' }), 'round-unknown');
  assert.equal(listLock({ kind: 'problem', reason: 'unreachable' }), 'round-unknown');
  assert.equal(listLock({ kind: 'problem', reason: 'contract-archived' }), 'round-unknown');
  // A cleared test network runs no round: the organizer may write the next list.
  assert.equal(listLock({ kind: 'problem', reason: 'contract-not-found' }), null);
  assert.equal(listLock({ kind: 'other-money' }), null);
});

test('a list that is no longer the round’s list is never locked: the organizer needs Add and Remove to put it back', () => {
  // The round runs on another list than the kept one: the page asks for the list to be put back, so it must offer the way.
  for (const fingerprint of [OTHER_FINGERPRINT, null]) {
    const running = state(round(), fingerprint);
    assert.equal(running.listMatches, false);
    assert.equal(listLock(running), null);
    assert.equal(roundListToPutBack(running), EXAMPLE_FINGERPRINT);
    // After the end nothing can be taken, so nothing is asked back, and the list stays free.
    for (const over of [round({ ended: true }), round({ ended: true, takenBack: BigInt(60) * XLM })]) {
      assert.equal(listLock(state(over, fingerprint)), null);
      assert.equal(roundListToPutBack(state(over, fingerprint)), null);
    }
  }
  // Nothing is to be put back while the list is the round's own, or while there is no round to match.
  assert.equal(roundListToPutBack(state(round())), null);
  assert.equal(roundListToPutBack(state(round({ ended: true }))), null);
  assert.equal(roundListToPutBack(contractState(CONTRACT_ID, reading(null), MONEY, OTHER_FINGERPRINT)), null);
  for (const contract of [{ kind: 'not-published' }, { kind: 'reading' }, { kind: 'problem', reason: 'busy' }, { kind: 'other-money' }]) {
    assert.equal(roundListToPutBack(contract), null);
  }
});

test('only the organizer’s wallet, holding the list’s sum, opens the round', () => {
  const noRound = contractState(CONTRACT_ID, reading(null), MONEY, EXAMPLE_FINGERPRINT);
  const sum = BigInt(775_000_000);
  const view = (address, testMoney, facts = list(3, sum)) => organizerView(noRound, facts, address, testMoney);
  assert.deepEqual(view(OWNER, sum), { kind: 'open', owner: OWNER, sum, block: null });
  // An empty list comes first: there is nothing to open, whatever the wallet.
  assert.equal(view(OWNER, sum, list(0, 0, null)).block, 'empty-list');
  assert.equal(view(null, null).block, 'connect');
  assert.equal(view(LISTED, sum).block, 'other-wallet');
  // The wallet's test XLM against the list's sum: exactly the sum, one unit less, one more, and not known yet.
  assert.equal(view(OWNER, sum - BigInt(1)).block, 'not-enough-test-money');
  assert.equal(view(OWNER, sum + BigInt(1)).block, null);
  assert.equal(view(OWNER, null).block, null);
});

test('after the end only the organizer’s wallet takes back what is left, and a finished round offers nothing', () => {
  const facts = list(3, 775_000_000);
  assert.deepEqual(organizerView(state(round()), facts, OWNER, XLM), { kind: 'waits-end' });
  const ended = state(round({ ended: true }));
  assert.deepEqual(organizerView(ended, facts, OWNER, XLM), { kind: 'take-back', owner: OWNER, left: BigInt(60) * XLM, block: null });
  assert.equal(organizerView(ended, facts, null, null).block, 'connect');
  assert.equal(organizerView(ended, facts, LISTED, XLM).block, 'other-wallet');
  assert.deepEqual(organizerView(state(round({ ended: true, takenBack: BigInt(60) * XLM })), facts, OWNER, XLM), { kind: 'finished' });
  for (const contract of [{ kind: 'not-published' }, { kind: 'reading' }, { kind: 'problem', reason: 'busy' }, { kind: 'other-money' }]) {
    assert.deepEqual(organizerView(contract, facts, OWNER, XLM), { kind: 'none' });
  }
});

test('a round lasts a whole number of days from 1 to 90', () => {
  assert.equal(readDays('0'), null);
  assert.equal(readDays('1'), 1);
  assert.equal(readDays('2'), 2);
  assert.equal(readDays('89'), 89);
  assert.equal(readDays('90'), 90);
  assert.equal(readDays('91'), null);
  assert.equal(readDays(' 30 '), 30);
  for (const typed of ['', ' ', '1.5', '1,5', '-1', '+3', 'ten', '1e1', '1000']) assert.equal(readDays(typed), null, typed);
});

test('each number the contract refuses with has its own words, in English and in Turkish', () => {
  const numbers = Object.values(PAYOUT_REFUSALS);
  assert.equal(numbers.length, 15);
  for (const locale of ['en', 'tr']) {
    const general = problemWords('call-refused', locale);
    const words = numbers.map((code) => refusalWords({ reason: 'call-refused', code }, locale));
    assert.equal(new Set(words).size, words.length, `${locale}: two numbers share one sentence`);
    for (const [index, sentence] of words.entries()) {
      assert.notEqual(sentence, general, `${locale}: ${numbers[index]} has no words of its own`);
      assert.ok(!/^[a-z]+\.[A-Za-z0-9]+$/.test(sentence), `${locale}: ${numbers[index]} shows a bare key`);
    }
    // The test money's own number reads as the kit's words for too little test XLM.
    assert.equal(refusalWords({ reason: 'call-refused', code: 10 }, locale), problemWords('not-enough-test-money', locale));
    assert.equal(refusalWords({ reason: 'call-refused', code: 908 }, locale), t('payout.refusal908', locale));
    // A number this page does not know, and no number at all, read as the kit's general words.
    assert.equal(refusalWords({ reason: 'call-refused', code: 911 }, locale), general);
    assert.equal(refusalWords({ reason: 'call-refused', code: 899 }, locale), general);
    assert.equal(refusalWords({ reason: 'call-refused' }, locale), general);
    // Everything else is the kit's own words; a change for the organizer's wallet says whose wallet it needs.
    assert.equal(refusalWords({ reason: 'declined' }, locale), problemWords('declined', locale));
    assert.equal(refusalWords({ reason: 'contract-not-found', code: 900 }, locale), problemWords('contract-not-found', locale));
    assert.equal(refusalWords({ reason: 'needs-another-signature' }, locale), t('payout.refusalNotOrganizer', locale));
  }
  assert.notEqual(MESSAGES.tr['payout.refusal905'], MESSAGES.en['payout.refusal905']);
});
