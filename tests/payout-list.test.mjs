/**
 * The payout list as the app keeps it (`listPayoutLinesFor`, `addPayoutLineFor`
 * and `removePayoutLineFor` in `lib/data/index.js`), against a throwaway store
 * in the system's temporary folder, removed afterwards.
 *
 * Held here: a list belongs to the person who keeps it (the app's one list is
 * the organizer's), and a read or a removal never reaches another person's list; a line is a wallet address and
 * a share above zero, each limit tested on it and beside it; a wallet is
 * listed once; the list holds 200 lines and not one more, also when two adds
 * are sent at the same instant; the lines come back oldest first, which is the
 * order the fingerprint is made in; and the kept list turns into the
 * fingerprint, the sum and a wallet's own share.
 *
 * Nothing here reaches the network.
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { after, test } from 'node:test';

const projectRoot = path.join(import.meta.dirname, '..');
const scratch = mkdtempSync(path.join(os.tmpdir(), 'payout-list-checks-'));
const startedIn = process.cwd();
process.chdir(projectRoot);
process.env.APP_DATA_FILE = path.join(scratch, 'app.db');

const { DataError, MAX_PAYOUT_LINES, PAYOUT_ORGANIZER, addPayoutLineFor, closeStorage, listPayoutLinesFor, modelAction, removePayoutLineFor } =
  await import('../lib/data/index.js');
const { currentPerson } = await import('../lib/data/person.js');
const { MESSAGES, t } = await import('../lib/i18n/index.js');
const { listFingerprint, proofLeadsTo, shareOf } = await import('../lib/payout/fingerprint.ts');
const { listLinesOf, sumOf } = await import('../lib/payout/list.ts');
const { MAX_STROOPS } = await import('../lib/stellar/network.ts');
const { CONTRACT_ID, testAccount } = await import('./fixtures/stellar/fake-network.mjs');

after(async () => {
  await closeStorage();
  process.chdir(startedIn);
  rmSync(scratch, { recursive: true, force: true });
});

const wallet = (number) => testAccount(number).publicKey();

/** Asserts that `change` is refused with exactly this message key. */
async function refusedWith(change, messageKey, label) {
  await assert.rejects(change, (error) => {
    assert.ok(error instanceof DataError, `${label}: ${String(error)}`);
    assert.equal(error.messageKey, messageKey, label);
    return true;
  });
}

test('a list starts empty, and a line is kept for the person who wrote it, oldest first', async () => {
  const owner = 'list-owner';
  assert.deepEqual(await listPayoutLinesFor(owner), []);
  const first = await addPayoutLineFor(owner, wallet(1), BigInt(250_000_000));
  const second = await addPayoutLineFor(owner, wallet(2), '400000000');
  const third = await addPayoutLineFor(owner, wallet(3), BigInt(125_000_000));
  assert.deepEqual(first, { id: first.id, wallet: wallet(1), stroops: '250000000' });
  assert.ok(first.id < second.id && second.id < third.id);
  assert.deepEqual(await listPayoutLinesFor(owner), [first, second, third]);
});

test('one person’s list never shows in another’s, and a wallet may be in both', async () => {
  const mine = await addPayoutLineFor('keeper-a', wallet(1), BigInt(5));
  const theirs = await addPayoutLineFor('keeper-b', wallet(1), BigInt(7));
  assert.deepEqual(await listPayoutLinesFor('keeper-a'), [mine]);
  assert.deepEqual(await listPayoutLinesFor('keeper-b'), [theirs]);
  // A removal names its list too: another person's line stays.
  assert.equal(await removePayoutLineFor('keeper-b', mine.id), false);
  assert.deepEqual(await listPayoutLinesFor('keeper-a'), [mine]);
  assert.equal(await removePayoutLineFor('keeper-a', mine.id), true);
  assert.deepEqual(await listPayoutLinesFor('keeper-a'), []);
  assert.deepEqual(await listPayoutLinesFor('keeper-b'), [theirs]);
  // Gone is gone: a second removal finds nothing.
  assert.equal(await removePayoutLineFor('keeper-a', mine.id), false);
});

test('the organizer’s list is kept under the id of the app’s owner', async () => {
  // Outside Tellop the one person is the app's owner: the id the host gives them is the list's.
  const person = await currentPerson();
  assert.equal(person.role, 'owner');
  assert.equal(person.id, PAYOUT_ORGANIZER);
  const line = await addPayoutLineFor(person.id, wallet(1), BigInt(5));
  assert.deepEqual(await listPayoutLinesFor(PAYOUT_ORGANIZER), [line]);
  assert.equal(await removePayoutLineFor(PAYOUT_ORGANIZER, line.id), true);
});

test('a list nobody keeps is refused, for a read and for a change', async () => {
  for (const owner of ['', '   ', null, undefined, 7]) {
    await refusedWith(() => listPayoutLinesFor(owner), 'error.ownerMissing', String(owner));
    await refusedWith(() => addPayoutLineFor(owner, wallet(1), BigInt(1)), 'error.ownerMissing', String(owner));
    await refusedWith(() => removePayoutLineFor(owner, 1), 'error.ownerMissing', String(owner));
  }
});

test('a line needs a wallet address, and nothing else passes for one', async () => {
  const owner = 'wallet-checks';
  const good = wallet(1);
  for (const bad of ['', 'a wallet', CONTRACT_ID, good.toLowerCase(), good.slice(0, -1), `${good}A`, `${good.slice(0, -1)}A`, ` ${good}`, null, 12]) {
    await refusedWith(() => addPayoutLineFor(owner, bad, BigInt(1)), 'error.stellarInvalidAddress', String(bad));
  }
  assert.deepEqual(await listPayoutLinesFor(owner), [], 'nothing was saved');
});

test('a share is a whole number above zero, up to the most a wallet can hold', async () => {
  const owner = 'share-checks';
  for (const bad of [BigInt(0), BigInt(-1), MAX_STROOPS + BigInt(1), '0', '-1', '01', '1.5', '1e3', ' 1', '', 'ten', 1, 1.5, null, undefined]) {
    await refusedWith(() => addPayoutLineFor(owner, wallet(1), bad), 'error.stellarInvalidAmount', String(bad));
  }
  assert.deepEqual(await listPayoutLinesFor(owner), [], 'nothing was saved');
  // Exactly on each limit, and one inside it.
  const kept = [
    await addPayoutLineFor(owner, wallet(1), BigInt(1)),
    await addPayoutLineFor(owner, wallet(2), '2'),
    await addPayoutLineFor(owner, wallet(3), MAX_STROOPS - BigInt(1)),
    await addPayoutLineFor(owner, wallet(4), MAX_STROOPS),
  ];
  assert.deepEqual(kept.map((line) => line.stroops), ['1', '2', '9223372036854775806', '9223372036854775807']);
  assert.deepEqual(await listPayoutLinesFor(owner), kept);
});

test('a wallet is listed once', async () => {
  const owner = 'once-checks';
  const first = await addPayoutLineFor(owner, wallet(1), BigInt(5));
  await refusedWith(() => addPayoutLineFor(owner, wallet(1), BigInt(5)), 'error.payoutWalletListed', 'the same share');
  await refusedWith(() => addPayoutLineFor(owner, wallet(1), BigInt(9)), 'error.payoutWalletListed', 'another share');
  assert.deepEqual(await listPayoutLinesFor(owner), [first]);
  // The store itself holds the rule too, should two requests ever cross.
  await assert.rejects(() =>
    modelAction('PayoutLine', 'create', { data: { ownerId: owner, wallet: wallet(1), stroops: '5', createdAt: 'now' } }),
  );
  assert.deepEqual(await listPayoutLinesFor(owner), [first]);
  // Once its line is removed, the wallet can be listed again, at the end.
  const other = await addPayoutLineFor(owner, wallet(2), BigInt(6));
  assert.equal(await removePayoutLineFor(owner, first.id), true);
  const again = await addPayoutLineFor(owner, wallet(1), BigInt(9));
  assert.deepEqual(await listPayoutLinesFor(owner), [other, again]);
});

test('the list holds 200 lines and not one more', async () => {
  const owner = 'full-checks';
  assert.equal(MAX_PAYOUT_LINES, 200);
  for (let number = 1; number <= 199; number += 1) await addPayoutLineFor(owner, wallet(number), BigInt(number));
  assert.equal((await listPayoutLinesFor(owner)).length, 199);
  const last = await addPayoutLineFor(owner, wallet(200), BigInt(200));
  assert.equal((await listPayoutLinesFor(owner)).length, 200);
  await refusedWith(() => addPayoutLineFor(owner, wallet(201), BigInt(201)), 'error.payoutListFull', 'the 201st line');
  assert.equal((await listPayoutLinesFor(owner)).length, 200);
  // A full list still says so for a wallet it already has: the wallet is named first.
  await refusedWith(() => addPayoutLineFor(owner, wallet(7), BigInt(1)), 'error.payoutWalletListed', 'a listed wallet');
  // One line less makes room for one more.
  assert.equal(await removePayoutLineFor(owner, last.id), true);
  await addPayoutLineFor(owner, wallet(201), BigInt(201));
  assert.equal((await listPayoutLinesFor(owner)).length, 200);
  // Another person's list is not full because this one is.
  await addPayoutLineFor('full-checks-other', wallet(1), BigInt(1));
});

test('adds sent at the same instant still keep the limit and “listed once”', async () => {
  const statuses = (settled) => settled.map((one) => one.status);
  const refusal = (one) => (one.status === 'rejected' && one.reason instanceof DataError ? one.reason.messageKey : String(one.reason ?? 'kept'));

  // One line below the limit, two adds at once: the first is kept, the second is told that the list is full.
  const owner = 'crossing-checks';
  for (let number = 1; number <= 199; number += 1) await addPayoutLineFor(owner, wallet(number), BigInt(number));
  const atTheLimit = await Promise.allSettled([addPayoutLineFor(owner, wallet(200), BigInt(1)), addPayoutLineFor(owner, wallet(201), BigInt(1))]);
  assert.deepEqual(statuses(atTheLimit), ['fulfilled', 'rejected']);
  assert.equal(refusal(atTheLimit[1]), 'error.payoutListFull');
  const kept = await listPayoutLinesFor(owner);
  assert.equal(kept.length, 200);
  assert.equal(kept[199].wallet, wallet(200));

  // The same wallet twice at once: listed once, and the second add reads its own words, not the store's.
  const other = 'crossing-once-checks';
  const twice = await Promise.allSettled([addPayoutLineFor(other, wallet(1), BigInt(5)), addPayoutLineFor(other, wallet(1), BigInt(9))]);
  assert.deepEqual(statuses(twice), ['fulfilled', 'rejected']);
  assert.equal(refusal(twice[1]), 'error.payoutWalletListed');
  assert.deepEqual((await listPayoutLinesFor(other)).map((line) => line.stroops), ['5']);

  // A refused add does not hold up the ones behind it, and they are kept in the order they were sent.
  const mixed = await Promise.allSettled([
    addPayoutLineFor(other, 'not a wallet', BigInt(1)),
    addPayoutLineFor(other, wallet(2), BigInt(6)),
    addPayoutLineFor(other, wallet(3), BigInt(7)),
  ]);
  assert.deepEqual(statuses(mixed), ['rejected', 'fulfilled', 'fulfilled']);
  assert.equal(refusal(mixed[0]), 'error.stellarInvalidAddress');
  assert.deepEqual((await listPayoutLinesFor(other)).map((line) => line.wallet), [wallet(1), wallet(2), wallet(3)]);
});

test('a removal needs a line’s own number', async () => {
  const owner = 'remove-checks';
  const line = await addPayoutLineFor(owner, wallet(1), BigInt(5));
  for (const bad of [0, -1, 1.5, 'one', '', null, undefined, Number.NaN]) {
    await refusedWith(() => removePayoutLineFor(owner, bad), 'error.notFound', String(bad));
  }
  assert.equal(await removePayoutLineFor(owner, line.id + 1000), false);
  assert.deepEqual(await listPayoutLinesFor(owner), [line]);
  // The number may arrive as text, as an address carries it.
  assert.equal(await removePayoutLineFor(owner, String(line.id)), true);
  assert.deepEqual(await listPayoutLinesFor(owner), []);
});

test('the kept list turns into the fingerprint, the sum and each wallet’s own share', async () => {
  const owner = 'fingerprint-checks';
  assert.deepEqual(listLinesOf([]), []);
  assert.equal(sumOf([]), BigInt(0));
  assert.equal(listFingerprint(listLinesOf(await listPayoutLinesFor(owner))), null, 'an empty list has no fingerprint');
  const shares = [BigInt(250_000_000), BigInt(400_000_000), BigInt(125_000_000), MAX_STROOPS];
  for (const [at, share] of shares.entries()) await addPayoutLineFor(owner, wallet(at + 1), share);
  const lines = listLinesOf(await listPayoutLinesFor(owner));
  assert.deepEqual(lines, shares.map((stroops, at) => ({ wallet: wallet(at + 1), stroops })));
  // The sum is exact past what an ordinary number can count.
  assert.equal(sumOf(lines), BigInt('9223372036854775807') + BigInt(775_000_000));
  const fingerprint = listFingerprint(lines);
  for (const [place, line] of lines.entries()) {
    const share = shareOf(lines, line.wallet);
    assert.deepEqual({ place: share.place, stroops: share.stroops, fingerprint: share.fingerprint }, { place, stroops: line.stroops, fingerprint });
    assert.equal(proofLeadsTo(fingerprint, place, line, share.proof), true);
  }
  // Removing a line moves the later ones up a place, so the fingerprint is another one.
  const kept = await listPayoutLinesFor(owner);
  await removePayoutLineFor(owner, kept[1].id);
  const after = listLinesOf(await listPayoutLinesFor(owner));
  assert.equal(shareOf(after, wallet(3)).place, 1);
  assert.notEqual(listFingerprint(after), fingerprint);
});

test('each refusal of the list has its words in both languages', () => {
  for (const key of ['error.payoutWalletListed', 'error.payoutListFull', 'error.stellarInvalidAddress', 'error.stellarInvalidAmount']) {
    for (const locale of ['en', 'tr']) assert.ok(MESSAGES[locale][key]?.trim().length > 0, `${locale} ${key}`);
  }
  for (const locale of ['en', 'tr']) {
    const words = t('error.payoutListFull', locale, { most: MAX_PAYOUT_LINES });
    assert.ok(words.includes('200') && !words.includes('{'), words);
  }
});
