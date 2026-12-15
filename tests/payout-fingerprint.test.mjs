/**
 * The payout list's fingerprint and a line's proof (`lib/payout/fingerprint.ts`).
 *
 * Held here:
 *
 *  - The app and the contract agree. The example in `lib/payout/example.ts` is
 *    the one the contract's own test holds too (`contracts/payout/src/test.rs`,
 *    "the shared example"): the same three lines, the same fingerprint, the
 *    same proof and the same written form of the second line, with every value
 *    written out on both sides. Here the fingerprint and the proof are worked
 *    out again from the lines.
 *  - A list of any length folds into one fingerprint of 64 characters, and
 *    each line's proof leads to it. No other wallet, share, place or proof does.
 *  - A list changes its fingerprint when any line changes, moves or goes.
 *  - What is not a list has no fingerprint: no line, a wallet that is not one,
 *    a share that is not above zero. Each limit is tested on it and beside it.
 *
 * Nothing here reaches the network or writes a file.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';

import { EXAMPLE_FINGERPRINT, EXAMPLE_LINES, EXAMPLE_PLACE, EXAMPLE_PROOF } from '../lib/payout/example.ts';
import {
  MOST_FINGERPRINT_LINES,
  MOST_PROOF_STEPS,
  listFingerprint,
  proofFor,
  proofLeadsTo,
  shareOf,
} from '../lib/payout/fingerprint.ts';
import { MAX_STROOPS } from '../lib/stellar/network.ts';
import { CONTRACT_ID, testAccount } from './fixtures/stellar/fake-network.mjs';

/** The second example line as the contract writes it before fingerprinting it: the contract's test holds the same text. */
const EXAMPLE_SECOND_LINE_WRITTEN =
  '0000001100000001000000030000000f00000006616d6f756e7400000000000a00000000000000000000000017d784000000000f00000005706c61636500000000000003000000010000000f0000000677616c6c65740000000000120000000000000000709b87cdf269cba4aee5c47bfe660c2b54fac34827564e83b06a741fc0670765';

/** `count` lines for invented wallets, each with a share of its own. */
function linesOf(count) {
  return Array.from({ length: count }, (_, place) => ({
    wallet: testAccount(place + 1).publicKey(),
    stroops: BigInt(10_000_000 + 7 * place),
  }));
}

const sha256 = (...parts) => parts.reduce((hash, part) => hash.update(part), createHash('sha256')).digest();
const EMPTY_PLACE = Buffer.alloc(32);

test('the shared example: the app works out the fingerprint and the proof that the contract’s own test holds', () => {
  assert.deepEqual(
    EXAMPLE_LINES.map((line) => line.stroops),
    [BigInt(250_000_000), BigInt(400_000_000), BigInt(125_000_000)],
  );
  assert.equal(listFingerprint(EXAMPLE_LINES), EXAMPLE_FINGERPRINT);
  assert.equal(EXAMPLE_PLACE, 1);
  assert.equal(proofFor(EXAMPLE_LINES, EXAMPLE_PLACE), EXAMPLE_PROOF);
  assert.deepEqual(shareOf(EXAMPLE_LINES, EXAMPLE_LINES[1].wallet), {
    place: 1,
    stroops: BigInt(400_000_000),
    proof: EXAMPLE_PROOF,
    fingerprint: EXAMPLE_FINGERPRINT,
  });
  assert.equal(proofLeadsTo(EXAMPLE_FINGERPRINT, EXAMPLE_PLACE, EXAMPLE_LINES[1], EXAMPLE_PROOF), true);
});

test('the shared example, step by step: a line is written with its three names in order, and neighbours are joined left first', () => {
  // Rule 1, written out here on its own: the line as the contract writes it.
  const written = (place, line) =>
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('amount'), val: nativeToScVal(line.stroops, { type: 'i128' }) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('place'), val: xdr.ScVal.scvU32(place) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('wallet'), val: new Address(line.wallet).toScVal() }),
    ]).toXDR();
  assert.equal(written(1, EXAMPLE_LINES[1]).toString('hex'), EXAMPLE_SECOND_LINE_WRITTEN);
  const [first, second, third] = EXAMPLE_LINES.map((line, place) => sha256(written(place, line)));
  // Rule 2: three lines stand in a row of four, the last place empty. Rule 3: joined two by two, twice.
  const left = sha256(first, second);
  const right = sha256(third, EMPTY_PLACE);
  assert.equal(sha256(left, right).toString('hex'), EXAMPLE_FINGERPRINT);
  assert.equal(first.toString('hex') + right.toString('hex'), EXAMPLE_PROOF);
});

test('a list of any length has one fingerprint, and every line’s proof leads to it', () => {
  for (const [count, steps] of [[1, 0], [2, 1], [3, 2], [4, 2], [5, 3], [8, 3], [9, 4], [200, 8]]) {
    const lines = linesOf(count);
    const fingerprint = listFingerprint(lines);
    assert.match(fingerprint, /^[0-9a-f]{64}$/, `${count} lines`);
    for (const [place, line] of lines.entries()) {
      const proof = proofFor(lines, place);
      assert.equal(proof.length, 64 * steps, `${count} lines: ${steps} steps`);
      assert.equal(proofLeadsTo(fingerprint, place, line, proof), true, `${count} lines, place ${place}`);
      assert.deepEqual(shareOf(lines, line.wallet), { place, stroops: line.stroops, proof, fingerprint });
    }
  }
  // One line alone: its own fingerprint is the list's, and its proof is empty.
  const [alone] = linesOf(1);
  assert.equal(proofFor([alone], 0), '');
  assert.equal(listFingerprint([alone]), proofFor(linesOf(2), 1).slice(0, 64));
});

test('no other wallet, share, place or proof leads to the fingerprint', () => {
  const lines = linesOf(5);
  const fingerprint = listFingerprint(lines);
  const line = lines[2];
  const proof = proofFor(lines, 2);
  const stranger = testAccount(77).publicKey();
  assert.equal(proofLeadsTo(fingerprint, 2, line, proof), true);
  assert.equal(proofLeadsTo(fingerprint, 2, { ...line, wallet: stranger }, proof), false, 'another wallet');
  assert.equal(proofLeadsTo(fingerprint, 2, { ...line, stroops: line.stroops + BigInt(1) }, proof), false, 'one unit more');
  assert.equal(proofLeadsTo(fingerprint, 2, { ...line, stroops: line.stroops - BigInt(1) }, proof), false, 'one unit less');
  assert.equal(proofLeadsTo(fingerprint, 3, line, proof), false, 'another place');
  assert.equal(proofLeadsTo(fingerprint, 2, line, proofFor(lines, 3)), false, 'another line’s proof');
  assert.equal(proofLeadsTo(fingerprint, 2, line, proof.slice(0, 128)), false, 'a proof cut short');
  assert.equal(proofLeadsTo(listFingerprint(linesOf(6)), 2, line, proof), false, 'another list’s fingerprint');
  assert.equal(shareOf(lines, stranger), null, 'a wallet with no line has no share');
  // A place too far down for the proof: three steps cover places 0 to 7.
  assert.equal(proofLeadsTo(fingerprint, 8, line, proof), false);
  // Text that is not a fingerprint or a proof.
  for (const bad of ['', fingerprint.slice(1), `${fingerprint}0`, fingerprint.toUpperCase(), `g${fingerprint.slice(1)}`, null]) {
    assert.equal(proofLeadsTo(bad, 2, line, proof), false, String(bad));
  }
  for (const bad of [proof.slice(1), `${proof}0`, proof.toUpperCase(), `g${proof.slice(1)}`, null]) {
    assert.equal(proofLeadsTo(fingerprint, 2, line, bad), false, String(bad));
  }
});

test('the fingerprint changes when a line changes, moves or goes', () => {
  const lines = linesOf(4);
  const fingerprint = listFingerprint(lines);
  const seen = new Set([fingerprint]);
  const changed = [
    lines.map((line, place) => (place === 3 ? { ...line, stroops: line.stroops + BigInt(1) } : line)),
    lines.map((line, place) => (place === 0 ? { ...line, wallet: testAccount(50).publicKey() } : line)),
    [lines[1], lines[0], lines[2], lines[3]],
    lines.slice(0, 3),
    [...lines, { wallet: testAccount(51).publicKey(), stroops: BigInt(1) }],
  ];
  for (const list of changed) {
    const other = listFingerprint(list);
    assert.match(other, /^[0-9a-f]{64}$/);
    assert.equal(seen.has(other), false, 'every changed list has a fingerprint of its own');
    seen.add(other);
  }
  assert.equal(listFingerprint(linesOf(4)), fingerprint, 'the same list always has the same fingerprint');
});

test('what is not a list has no fingerprint, no proof and no share', () => {
  const wallet = testAccount(1).publicKey();
  const good = { wallet, stroops: BigInt(1) };
  // The smallest and the largest share there is.
  assert.match(listFingerprint([good]), /^[0-9a-f]{64}$/);
  assert.match(listFingerprint([{ wallet, stroops: MAX_STROOPS }]), /^[0-9a-f]{64}$/);
  const notLists = [
    [],
    null,
    'a list',
    [{ wallet, stroops: BigInt(0) }],
    [{ wallet, stroops: BigInt(-1) }],
    [{ wallet, stroops: MAX_STROOPS + BigInt(1) }],
    [{ wallet, stroops: 10 }],
    [{ wallet, stroops: '10' }],
    [{ wallet: CONTRACT_ID, stroops: BigInt(1) }],
    [{ wallet: wallet.toLowerCase(), stroops: BigInt(1) }],
    [{ wallet: `${wallet.slice(0, -1)}A`, stroops: BigInt(1) }],
    [{ stroops: BigInt(1) }],
    [good, null],
  ];
  for (const lines of notLists) {
    assert.equal(listFingerprint(lines), null, JSON.stringify(lines, (_, value) => (typeof value === 'bigint' ? `${value}n` : value)));
    assert.equal(proofFor(lines, 0), null);
    assert.equal(shareOf(lines, wallet), null);
  }
  // A place the list does not have.
  for (const place of [-1, 1, 0.5, Number.NaN, '0']) assert.equal(proofFor([good], place), null, String(place));
  assert.equal(proofFor([good], 0), '');
});

test('the longest proof the contract reads covers the longest list this file folds', () => {
  assert.equal(MOST_PROOF_STEPS, 16);
  assert.equal(MOST_FINGERPRINT_LINES, 65_536);
  // A proof of 16 steps is read, one of 17 is not: no list here can have one.
  const line = { wallet: testAccount(1).publicKey(), stroops: BigInt(5) };
  let reached = createHash('sha256')
    .update(
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('amount'), val: nativeToScVal(line.stroops, { type: 'i128' }) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('place'), val: xdr.ScVal.scvU32(0) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('wallet'), val: new Address(line.wallet).toScVal() }),
      ]).toXDR(),
    )
    .digest();
  let proof = '';
  for (let step = 0; step < 17; step += 1) {
    if (step === 16) assert.equal(proofLeadsTo(reached.toString('hex'), 0, line, proof), true, '16 steps');
    const neighbour = Buffer.alloc(32, step + 1);
    proof += neighbour.toString('hex');
    reached = sha256(reached, neighbour);
  }
  assert.equal(proof.length, 17 * 64);
  assert.equal(proofLeadsTo(reached.toString('hex'), 0, line, proof), false, '17 steps');
});
