/**
 * Opening the round on the list as it is kept at that moment
 * (`app/payout-open.ts`).
 *
 * The organizer writes the list in one window and opens the round in another,
 * and a helper may change the list too. A round opened on an older fingerprint
 * pays nobody, and its whole sum stays in the contract until the round's end.
 * Held here: the kept list is read again right before the wallet is asked;
 * only when it is still the list the page showed does the opening go on, with
 * the kept list's own fingerprint and sum; a list that changed, by one line or
 * by one smallest unit, or that could not be read, asks nothing of the wallet.
 *
 * The two functions the opening needs are stand-ins here, so nothing reaches a
 * wallet, a network or the app's records.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { openOnKeptList, sameList } from '../app/payout-open.ts';
import { EXAMPLE_FINGERPRINT, EXAMPLE_LINES } from '../lib/payout/example.ts';
import { listFingerprint } from '../lib/payout/fingerprint.ts';
import { sumOf } from '../lib/payout/list.ts';

import { testAccount } from './fixtures/stellar/fake-network.mjs';

/** A kept list as the app answers it: its facts and its rows. */
function keptList(lines) {
  const rows = lines.map((line, at) => ({ id: at + 1, wallet: line.wallet, stroops: line.stroops.toString() }));
  return { facts: { count: rows.length, sum: sumOf(lines).toString(), fingerprint: listFingerprint(lines) }, rows };
}

const SHOWN = keptList(EXAMPLE_LINES);
const WENT_THROUGH = { ok: true, hash: 'a'.repeat(64) };

/** Runs one attempt and notes what was asked of the wallet. */
async function attempt(kept, answer = WENT_THROUGH) {
  const asked = [];
  let reads = 0;
  const result = await openOnKeptList(
    SHOWN.facts,
    async () => {
      reads += 1;
      return kept;
    },
    async (fingerprint, sum) => {
      asked.push({ fingerprint, sum });
      return answer;
    },
  );
  assert.equal(reads, 1, 'the kept list is read once');
  return { result, asked };
}

test('the shared example is the list these checks start from', () => {
  assert.equal(SHOWN.facts.fingerprint, EXAMPLE_FINGERPRINT);
  assert.deepEqual(SHOWN.facts, { count: 3, sum: '775000000', fingerprint: EXAMPLE_FINGERPRINT });
});

test('a list that is still the one shown opens the round, with the kept list’s own fingerprint and sum', async () => {
  const { result, asked } = await attempt(keptList(EXAMPLE_LINES));
  assert.deepEqual(result, { kind: 'asked', answer: WENT_THROUGH });
  assert.deepEqual(asked, [{ fingerprint: EXAMPLE_FINGERPRINT, sum: BigInt(775_000_000) }]);
  // How the opening ended is handed back as it is, a refusal too.
  const refused = { ok: false, reason: 'call-refused', code: 900, hash: null };
  assert.deepEqual((await attempt(keptList(EXAMPLE_LINES), refused)).result, { kind: 'asked', answer: refused });
});

test('a list that changed in another window opens nothing, and the kept list is handed back to show', async () => {
  const [first, second, third] = EXAMPLE_LINES;
  const changedLists = {
    'a line was removed': [first, second],
    'a line was added': [...EXAMPLE_LINES, { wallet: testAccount(4).publicKey(), stroops: BigInt(1) }],
    'one share is one smallest unit more': [first, { ...second, stroops: second.stroops + BigInt(1) }, third],
    'one share is one smallest unit less': [first, { ...second, stroops: second.stroops - BigInt(1) }, third],
    'two lines changed places': [second, first, third],
    'two shares changed places, so the sum is the same': [{ ...first, stroops: second.stroops }, { ...second, stroops: first.stroops }, third],
  };
  for (const [label, lines] of Object.entries(changedLists)) {
    const kept = keptList(lines);
    assert.notEqual(kept.facts.fingerprint, EXAMPLE_FINGERPRINT, label);
    const { result, asked } = await attempt(kept);
    assert.deepEqual(result, { kind: 'list-changed', list: kept }, label);
    assert.deepEqual(asked, [], `${label}: the wallet was asked`);
  }
  // An emptied list has no fingerprint: nothing to open a round with.
  const emptied = keptList([]);
  assert.deepEqual(emptied.facts, { count: 0, sum: '0', fingerprint: null });
  const { result, asked } = await attempt(emptied);
  assert.deepEqual(result, { kind: 'list-changed', list: emptied });
  assert.deepEqual(asked, []);
});

test('a list that could not be read opens nothing', async () => {
  const { result, asked } = await attempt(null);
  assert.deepEqual(result, { kind: 'list-unread' });
  assert.deepEqual(asked, []);
});

test('two readings are the same list only when the count, the sum and the fingerprint all agree', () => {
  const facts = SHOWN.facts;
  assert.equal(sameList(facts, { ...facts }), true);
  assert.equal(sameList(facts, { ...facts, count: facts.count + 1 }), false);
  assert.equal(sameList(facts, { ...facts, count: facts.count - 1 }), false);
  assert.equal(sameList(facts, { ...facts, sum: '775000001' }), false);
  assert.equal(sameList(facts, { ...facts, sum: '774999999' }), false);
  assert.equal(sameList(facts, { ...facts, fingerprint: 'ab'.repeat(32) }), false);
  assert.equal(sameList(facts, { ...facts, fingerprint: null }), false);
  const empty = { count: 0, sum: '0', fingerprint: null };
  assert.equal(sameList(empty, { ...empty }), true);
});
