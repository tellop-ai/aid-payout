/**
 * The app's calls to its payout contract (`lib/stellar/payout.ts`), against
 * the stand-in RPC service of `tests/fixtures/stellar/fake-network.mjs`.
 *
 * Held here: the overview is one read-only read of exactly `overview`, and
 * every part of its answer is checked for its shape, each limit exactly on it
 * and one past it; before the round opens the round is `null`; whether a
 * line's share was taken is one read of `is_claimed(place)`; an opening is
 * `open_round(fingerprint, days, total)`, a share is
 * `claim(wallet, place, amount, proof)` and a take back is `take_back()`, each
 * prepared for the wallet that signs; a fingerprint, a proof, a place or an
 * amount that is not one is refused before the network is asked; each of the
 * contract's refusals comes back with its number; an opening from a wallet
 * that is not the owner is `needs-another-signature` before anything is
 * signed; and a sent change keeps its reference only where it is, or may be,
 * on the network.
 *
 * Nothing reaches the network, and nothing is written to the console.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';

import { EXAMPLE_FINGERPRINT, EXAMPLE_LINES, EXAMPLE_PLACE, EXAMPLE_PROOF } from '../lib/payout/example.ts';
import { MOST_PROOF_STEPS } from '../lib/payout/fingerprint.ts';
import { READ_ONLY_SOURCE } from '../lib/stellar/fundraiser.ts';
import {
  PAYOUT_LIMITS,
  PAYOUT_REFUSALS,
  claimShare,
  openRound,
  prepareClaim,
  prepareOpenRound,
  prepareTakeBack,
  readPayout,
  readShareTaken,
  sendSignedPayout,
  takeBack,
} from '../lib/stellar/payout.ts';
import {
  CONTRACT_ID,
  ENDPOINTS,
  FRIEND,
  WALLET,
  captureConsole,
  diagnosticContractError,
  installFakeNetwork,
  invocationOf,
  ledgerEntriesForAccount,
  readBack,
  scAddress,
  scBool,
  scI128,
  scU64,
  sendAnswer,
  signAs,
  simulationError,
  simulationSuccess,
  sorobanData,
  sourceAccountSignatureEntry,
  testAccount,
  transactionAnswer,
} from './fixtures/stellar/fake-network.mjs';

const OWNER = WALLET.publicKey();
const LISTED = FRIEND.publicKey();
/** A contract that stands in for the test money's in an answer. */
const MONEY = new Address(CONTRACT_ID).toString();
const OTHER_CONTRACT = Address.contract(Buffer.alloc(32, 7)).toString();
const XLM = BigInt(10_000_000);
const ENDS_AT = 1_800_604_800;

async function withNetwork(check) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    await check(network);
  } finally {
    quiet.restore();
    network.restore();
  }
  assert.deepEqual(quiet.seen, [], 'nothing was written to the console');
  assert.deepEqual(network.unexpected, [], 'every request went to an address the stand-in answers');
}

const xdrOf = (values) => values.map((value) => value.toXDR('base64'));
const scU32 = (value) => xdr.ScVal.scvU32(value);
const scText = (value) => xdr.ScVal.scvString(value);
const fingerprintBytes = (text) => xdr.ScVal.scvBytes(Buffer.from(text, 'hex'));

/* ------------------------------------------------------------------------ */
/* Reading the overview                                                     */
/* ------------------------------------------------------------------------ */

/** The contract's overview as the network gives it: a record of ten named values. `overrides` replaces some. */
function overviewAnswer(overrides = {}) {
  const values = {
    claimed: scI128(XLM * BigInt(40)),
    claims: scU32(1),
    ended: scBool(false),
    ends_at: scU64(ENDS_AT),
    fingerprint: fingerprintBytes(EXAMPLE_FINGERPRINT),
    money_contract: scAddress(MONEY),
    opened: scBool(true),
    owner: scAddress(OWNER),
    taken_back: scI128(0),
    total: scI128(XLM * BigInt(775) / BigInt(10)),
    ...overrides,
  };
  const entries = Object.entries(values)
    .filter(([, val]) => val !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .map(([name, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val }));
  return xdr.ScVal.scvMap(entries);
}

/** The overview before the owner opens the round: every number of the round is zero. */
function notOpenedAnswer(overrides = {}) {
  return overviewAnswer({
    claimed: scI128(0),
    claims: scU32(0),
    ends_at: scU64(0),
    fingerprint: fingerprintBytes('00'.repeat(32)),
    opened: scBool(false),
    total: scI128(0),
    ...overrides,
  });
}

/** Answers each read-only simulation by the call it carries, and records what was asked. */
function answerReads(network, answers) {
  const asked = [];
  network.rpc('simulateTransaction', (params) => {
    const simulated = readBack(params.transaction);
    const call = invocationOf(simulated);
    asked.push({ source: simulated.source, signatures: simulated.signatures.length, ...call });
    const answer = answers[call.name];
    assert.ok(answer !== undefined, `no answer written for ${call.name}`);
    return typeof answer === 'function' ? answer(call) : simulationSuccess(answer);
  });
  return asked;
}

test('the overview is one read-only read: the owner, the money’s contract and the round', async () => {
  await withNetwork(async (network) => {
    const asked = answerReads(network, { overview: overviewAnswer() });
    assert.deepEqual(await readPayout(CONTRACT_ID, ENDPOINTS), {
      ok: true,
      owner: OWNER,
      moneyContract: MONEY,
      round: {
        fingerprint: EXAMPLE_FINGERPRINT,
        endsAt: ENDS_AT,
        ended: false,
        total: BigInt(775_000_000),
        claimed: BigInt(400_000_000),
        claims: 1,
        takenBack: BigInt(0),
        left: BigInt(375_000_000),
      },
    });
    assert.equal(asked.length, 1);
    assert.equal(asked[0].name, 'overview');
    assert.equal(asked[0].contract, CONTRACT_ID);
    assert.equal(asked[0].source, READ_ONLY_SOURCE, 'a read is never sent from a person’s wallet');
    assert.equal(asked[0].signatures, 0);
    assert.deepEqual(asked[0].args, []);
    assert.equal(network.requests.length, 1);
  });
});

test('before the owner opens the round, the round is null', async () => {
  await withNetwork(async (network) => {
    answerReads(network, { overview: notOpenedAnswer() });
    assert.deepEqual(await readPayout(CONTRACT_ID, ENDPOINTS), { ok: true, owner: OWNER, moneyContract: MONEY, round: null });
  });
  // A contract that says "not opened" with a number that is not zero is not this app's contract.
  const refused = [
    { total: scI128(1) },
    { claimed: scI128(1) },
    { taken_back: scI128(1) },
    { claims: scU32(1) },
    { ends_at: scU64(1) },
    { ended: scBool(true) },
    { fingerprint: fingerprintBytes(`${'00'.repeat(31)}01`) },
  ];
  for (const override of refused) {
    await withNetwork(async (network) => {
      answerReads(network, { overview: notOpenedAnswer(override) });
      assert.deepEqual(await readPayout(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'unexpected-answer' }, Object.keys(override)[0]);
    });
  }
});

test('every part of the overview is checked for its shape, each limit exactly on it and one past it', async () => {
  const total = BigInt(775_000_000);
  const accepted = [
    // The round ended and the owner took back everything that was left.
    [{ ended: scBool(true), taken_back: scI128(BigInt(375_000_000)) }, (round) => round.ended && round.left === BigInt(0)],
    // Nothing taken yet; everything taken.
    [{ claimed: scI128(0), claims: scU32(0) }, (round) => round.left === total && round.claims === 0],
    [{ claimed: scI128(total) }, (round) => round.left === BigInt(0)],
    // The smallest round there is, and the latest end a date can show.
    [{ total: scI128(1), claimed: scI128(0) }, (round) => round.total === BigInt(1)],
    [{ ends_at: scU64(1) }, (round) => round.endsAt === 1],
    [{ ends_at: scU64(8_640_000_000_000) }, (round) => round.endsAt === 8_640_000_000_000],
    [{ claims: scU32(4_294_967_295) }, (round) => round.claims === 4_294_967_295],
  ];
  for (const [override, holds] of accepted) {
    await withNetwork(async (network) => {
      answerReads(network, { overview: overviewAnswer(override) });
      const reading = await readPayout(CONTRACT_ID, ENDPOINTS);
      assert.equal(reading.ok, true, JSON.stringify(Object.keys(override)));
      assert.equal(holds(reading.round), true, JSON.stringify(Object.keys(override)));
    });
  }
  // An owner that is a contract is a shape the contract allows; no wallet ever equals it.
  await withNetwork(async (network) => {
    answerReads(network, { overview: overviewAnswer({ owner: scAddress(OTHER_CONTRACT) }) });
    assert.equal((await readPayout(CONTRACT_ID, ENDPOINTS)).owner, OTHER_CONTRACT);
  });
  const refused = [
    // More taken than the round's sum, by one unit; a round of nothing.
    { claimed: scI128(total + BigInt(1)) },
    { claimed: scI128(BigInt(400_000_000)), taken_back: scI128(BigInt(375_000_001)) },
    { total: scI128(0), claimed: scI128(0) },
    { total: scI128(-1) },
    { claimed: scI128(-1) },
    { taken_back: scI128(-1) },
    // A number of another kind: a `u32` comes back as a number, a `u64` as a `bigint`.
    { total: scU32(5) },
    { claims: scU64(1) },
    { ends_at: scU32(5) },
    { ends_at: scU64(BigInt(8_640_000_000_001)) },
    { opened: scU32(1) },
    { ended: xdr.ScVal.scvVoid() },
    // A fingerprint of 31 or 33 bytes, or as text.
    { fingerprint: xdr.ScVal.scvBytes(Buffer.alloc(31)) },
    { fingerprint: xdr.ScVal.scvBytes(Buffer.alloc(33)) },
    { fingerprint: scText(EXAMPLE_FINGERPRINT) },
    { owner: scText('the owner') },
    { owner: xdr.ScVal.scvVoid() },
    // The money's contract is a contract, never a wallet.
    { money_contract: scAddress(OWNER) },
    { money_contract: scText('the test money') },
    // A value missing, and a value too many.
    { taken_back: undefined },
    { extra: scU32(1) },
  ];
  for (const override of refused) {
    await withNetwork(async (network) => {
      answerReads(network, { overview: overviewAnswer(override) });
      assert.deepEqual(await readPayout(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'unexpected-answer' }, Object.keys(override).join());
    });
  }
  // An answer that is no record at all.
  for (const answer of [xdr.ScVal.scvVoid(), scU32(1), xdr.ScVal.scvVec([scU32(1)]), scText('overview')]) {
    await withNetwork(async (network) => {
      answerReads(network, { overview: answer });
      assert.deepEqual(await readPayout(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
    });
  }
});

test('a contract that no longer answers is named as such, and so is a network that cannot be reached', async () => {
  await withNetwork(async (network) => {
    network.rpc('simulateTransaction', () => simulationError('Error(Storage, MissingValue)'));
    assert.deepEqual(await readPayout(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'contract-not-found' });
  });
  await withNetwork(async (network) => {
    network.rpc('simulateTransaction', () => Promise.reject(new TypeError('fetch failed')));
    assert.deepEqual(await readPayout(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'unreachable' });
    assert.deepEqual(await readShareTaken(CONTRACT_ID, 0, ENDPOINTS), { ok: false, reason: 'unreachable' });
  });
  await withNetwork(async () => {
    assert.deepEqual(await readPayout(OWNER, ENDPOINTS), { ok: false, reason: 'not-a-contract-address' });
  });
});

test('whether a line’s share was taken is one read of is_claimed(place)', async () => {
  for (const taken of [true, false]) {
    await withNetwork(async (network) => {
      const asked = answerReads(network, { is_claimed: scBool(taken) });
      assert.deepEqual(await readShareTaken(CONTRACT_ID, 3, ENDPOINTS), { ok: true, taken });
      assert.equal(asked.length, 1);
      assert.equal(asked[0].source, READ_ONLY_SOURCE);
      assert.deepEqual(xdrOf(asked[0].args), xdrOf([scU32(3)]));
    });
  }
  await withNetwork(async (network) => {
    answerReads(network, { is_claimed: scU32(1) });
    assert.deepEqual(await readShareTaken(CONTRACT_ID, 3, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
  });
  // The first and the last place there is.
  for (const place of [0, 4_294_967_295]) {
    await withNetwork(async (network) => {
      const asked = answerReads(network, { is_claimed: scBool(false) });
      assert.equal((await readShareTaken(CONTRACT_ID, place, ENDPOINTS)).ok, true);
      assert.deepEqual(xdrOf(asked[0].args), xdrOf([scU32(place)]));
    });
  }
  await withNetwork(async (network) => {
    for (const place of [-1, 4_294_967_296, 0.5, Number.NaN, '3', null]) {
      assert.deepEqual(await readShareTaken(CONTRACT_ID, place, ENDPOINTS), { ok: false, reason: 'invalid-value' }, String(place));
    }
    assert.equal(network.requests.length, 0, 'a place that is not one is refused before the network is asked');
  });
});

/* ------------------------------------------------------------------------ */
/* Preparing a change                                                       */
/* ------------------------------------------------------------------------ */

/** Answers the wallet's lookup and a successful simulation, recording what was simulated. */
function answerPrepare(network, { wallet = WALLET, signatureEntries, simulate } = {}) {
  const simulated = [];
  network.rpc('getLedgerEntries', () => ledgerEntriesForAccount(wallet));
  network.rpc('simulateTransaction', (params) => {
    const transaction = readBack(params.transaction);
    simulated.push(transaction);
    if (simulate !== undefined) return simulate();
    const { name, args } = invocationOf(transaction);
    const entries = signatureEntries === undefined ? [sourceAccountSignatureEntry(CONTRACT_ID, name, args)] : signatureEntries(name, args);
    return simulationSuccess(xdr.ScVal.scvVoid(), { authEntries: entries });
  });
  return simulated;
}

const TOTAL = BigInt(775_000_000);
const SHARE = EXAMPLE_LINES[EXAMPLE_PLACE].stroops;

test('an opening is open_round(fingerprint, days, total), prepared for the owner’s wallet to sign', async () => {
  await withNetwork(async (network) => {
    const simulated = answerPrepare(network);
    const prepared = await prepareOpenRound(CONTRACT_ID, OWNER, EXAMPLE_FINGERPRINT, 30, TOTAL, ENDPOINTS);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    assert.equal(simulated[0].source, OWNER);
    const change = readBack(prepared.xdr);
    assert.equal(change.source, OWNER, 'the owner signs and pays the small fee');
    assert.equal(change.signatures.length, 0, 'nothing is signed here');
    const call = invocationOf(change);
    assert.equal(call.contract, CONTRACT_ID);
    assert.equal(call.name, 'open_round');
    assert.deepEqual(xdrOf(call.args), xdrOf([scText(EXAMPLE_FINGERPRINT), scU32(30), nativeToScVal(TOTAL, { type: 'i128' })]));
  });
});

test('a share is claim(wallet, place, amount, proof), prepared for the listed wallet to sign', async () => {
  await withNetwork(async (network) => {
    answerPrepare(network, { wallet: FRIEND });
    const prepared = await prepareClaim(CONTRACT_ID, LISTED, EXAMPLE_PLACE, SHARE, EXAMPLE_PROOF, ENDPOINTS);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    const change = readBack(prepared.xdr);
    assert.equal(change.source, LISTED);
    const call = invocationOf(change);
    assert.equal(call.name, 'claim');
    assert.deepEqual(xdrOf(call.args), xdrOf([scAddress(LISTED), scU32(1), scI128(SHARE), scText(EXAMPLE_PROOF)]));
  });
  // A list of one line has an empty proof.
  await withNetwork(async (network) => {
    answerPrepare(network, { wallet: FRIEND });
    const prepared = await prepareClaim(CONTRACT_ID, LISTED, 0, BigInt(1), '', ENDPOINTS);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    assert.deepEqual(xdrOf(invocationOf(readBack(prepared.xdr)).args), xdrOf([scAddress(LISTED), scU32(0), scI128(1), scText('')]));
  });
});

test('a take back is take_back(), prepared for the owner’s wallet to sign', async () => {
  await withNetwork(async (network) => {
    answerPrepare(network);
    const prepared = await prepareTakeBack(CONTRACT_ID, OWNER, ENDPOINTS);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    const change = readBack(prepared.xdr);
    assert.equal(change.source, OWNER);
    const call = invocationOf(change);
    assert.equal(call.name, 'take_back');
    assert.deepEqual(call.args, []);
  });
});

test('what is not a fingerprint, a proof, a place, days or an amount is refused before the network is asked', async () => {
  assert.deepEqual(PAYOUT_LIMITS, { fewestDays: 1, mostDays: 90, mostProofSteps: 16 });
  assert.equal(PAYOUT_LIMITS.mostProofSteps, MOST_PROOF_STEPS, 'the proof the calls take is the proof the list makes');
  const step = EXAMPLE_PROOF.slice(0, 64);
  await withNetwork(async (network) => {
    const open = (fingerprint, days, total) => prepareOpenRound(CONTRACT_ID, OWNER, fingerprint, days, total, ENDPOINTS);
    for (const fingerprint of ['', EXAMPLE_FINGERPRINT.slice(1), `${EXAMPLE_FINGERPRINT}0`, EXAMPLE_FINGERPRINT.toUpperCase(), `g${EXAMPLE_FINGERPRINT.slice(1)}`, null]) {
      assert.deepEqual(await open(fingerprint, 30, TOTAL), { ok: false, reason: 'invalid-value' }, String(fingerprint));
    }
    for (const days of [-1, 1.5, Number.NaN, '30', 4_294_967_296]) {
      assert.deepEqual(await open(EXAMPLE_FINGERPRINT, days, TOTAL), { ok: false, reason: 'invalid-value' }, String(days));
    }
    for (const total of [BigInt(0), BigInt(-1), 775_000_000, '775000000']) {
      assert.deepEqual(await open(EXAMPLE_FINGERPRINT, 30, total), { ok: false, reason: 'invalid-amount' }, String(total));
    }
    const claim = (place, amount, proof) => prepareClaim(CONTRACT_ID, LISTED, place, amount, proof, ENDPOINTS);
    for (const proof of [step.slice(1), `${step}0`, step.toUpperCase(), `g${step.slice(1)}`, step.repeat(17), null]) {
      assert.deepEqual(await claim(1, SHARE, proof), { ok: false, reason: 'invalid-value' }, String(proof).slice(0, 70));
    }
    for (const place of [-1, 0.5, '1', 4_294_967_296]) {
      assert.deepEqual(await claim(place, SHARE, EXAMPLE_PROOF), { ok: false, reason: 'invalid-value' }, String(place));
    }
    for (const amount of [BigInt(0), BigInt(-1), 400_000_000]) {
      assert.deepEqual(await claim(1, amount, EXAMPLE_PROOF), { ok: false, reason: 'invalid-amount' }, String(amount));
    }
    assert.equal(network.requests.length, 0);
  });
  // A wallet that is not one is refused by the kit's own call, also before the network is asked.
  await withNetwork(async (network) => {
    assert.deepEqual(await prepareClaim(CONTRACT_ID, CONTRACT_ID, 1, SHARE, EXAMPLE_PROOF, ENDPOINTS), { ok: false, reason: 'invalid-address' });
    assert.deepEqual(await prepareTakeBack(CONTRACT_ID, '', ENDPOINTS), { ok: false, reason: 'invalid-address' });
    assert.equal(network.requests.length, 0);
  });
  // On the limits: days 0 and 91 go to the contract, which refuses them itself; a proof of 16 steps goes too.
  for (const prepare of [
    () => prepareOpenRound(CONTRACT_ID, OWNER, EXAMPLE_FINGERPRINT, 0, TOTAL, ENDPOINTS),
    () => prepareOpenRound(CONTRACT_ID, OWNER, EXAMPLE_FINGERPRINT, 91, BigInt(1), ENDPOINTS),
    () => prepareClaim(CONTRACT_ID, OWNER, 65_535, BigInt(1), step.repeat(16), ENDPOINTS),
  ]) {
    await withNetwork(async (network) => {
      answerPrepare(network);
      assert.equal((await prepare()).ok, true);
    });
  }
});

test('each refusal of the contract comes back with its number, before anything is signed', async () => {
  assert.deepEqual(Object.values(PAYOUT_REFUSALS).sort((a, b) => a - b), [10, 900, 901, 902, 903, 904, 905, 906, 907, 908, 909, 910, 1301, 1302, 1401]);
  for (const code of Object.values(PAYOUT_REFUSALS)) {
    for (const [label, prepare] of [
      ['open', () => prepareOpenRound(CONTRACT_ID, OWNER, EXAMPLE_FINGERPRINT, 30, TOTAL, ENDPOINTS)],
      ['claim', () => prepareClaim(CONTRACT_ID, OWNER, EXAMPLE_PLACE, SHARE, EXAMPLE_PROOF, ENDPOINTS)],
      ['take back', () => prepareTakeBack(CONTRACT_ID, OWNER, ENDPOINTS)],
    ]) {
      await withNetwork(async (network) => {
        answerPrepare(network, { simulate: () => simulationError(`Error(Contract, #${code})`) });
        assert.deepEqual(await prepare(), { ok: false, reason: 'call-refused', code }, `${label} ${code}`);
        assert.ok(!network.requests.some((request) => request.json.method === 'sendTransaction'), 'nothing was sent');
      });
    }
  }
});

test('a change on a contract whose record needs restoring is contract-archived, before anything is signed', async () => {
  const restore = { restorePreamble: { minResourceFee: '1000', transactionData: sorobanData('1000').toXDR('base64') } };
  for (const prepare of [
    () => prepareOpenRound(CONTRACT_ID, OWNER, EXAMPLE_FINGERPRINT, 30, TOTAL, ENDPOINTS),
    () => prepareClaim(CONTRACT_ID, OWNER, EXAMPLE_PLACE, SHARE, EXAMPLE_PROOF, ENDPOINTS),
    () => prepareTakeBack(CONTRACT_ID, OWNER, ENDPOINTS),
  ]) {
    await withNetwork(async (network) => {
      answerPrepare(network, { simulate: () => ({ ...simulationSuccess(xdr.ScVal.scvVoid()), ...restore }) });
      assert.deepEqual(await prepare(), { ok: false, reason: 'contract-archived' });
    });
  }
});

/** An entry asking `address` itself to sign `name`, as the network gives one when another wallet must sign. */
function addressSignatureEntry(address, name, args) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(address).toScAddress(),
        nonce: new xdr.Int64(7),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: sourceAccountSignatureEntry(CONTRACT_ID, name, args).rootInvocation(),
  });
}

test('an opening or a take back from a wallet that is not the owner is needs-another-signature, and the wallet is never asked', async () => {
  // The contract asks the owner to sign: from any other wallet, that is another wallet's signature.
  const ownerMustSign = (name, args) => [addressSignatureEntry(OWNER, name, args)];
  await withNetwork(async (network) => {
    answerPrepare(network, { wallet: FRIEND, signatureEntries: ownerMustSign });
    assert.deepEqual(await prepareOpenRound(CONTRACT_ID, LISTED, EXAMPLE_FINGERPRINT, 30, TOTAL, ENDPOINTS), {
      ok: false,
      reason: 'needs-another-signature',
    });
  });
  for (const change of [
    (onStage) => openRound(CONTRACT_ID, LISTED, EXAMPLE_FINGERPRINT, 30, TOTAL, onStage, ENDPOINTS),
    (onStage) => takeBack(CONTRACT_ID, LISTED, onStage, ENDPOINTS),
  ]) {
    await withNetwork(async (network) => {
      answerPrepare(network, { wallet: FRIEND, signatureEntries: ownerMustSign });
      const stages = [];
      assert.deepEqual(await change((stage) => stages.push(stage)), { ok: false, reason: 'needs-another-signature', hash: null });
      assert.deepEqual(stages, ['preparing'], 'the wallet was never asked to approve');
      assert.deepEqual(network.requests.map((request) => request.json.method), ['getLedgerEntries', 'simulateTransaction']);
    });
  }
});

test('a share for another wallet is needs-another-signature: a wallet takes only its own', async () => {
  const other = testAccount(4).publicKey();
  await withNetwork(async (network) => {
    // The contract asks the wallet named in the call to sign, and the sender is someone else.
    answerPrepare(network, { signatureEntries: (name, args) => [addressSignatureEntry(other, name, args)] });
    assert.deepEqual(await prepareClaim(CONTRACT_ID, OWNER, EXAMPLE_PLACE, SHARE, EXAMPLE_PROOF, ENDPOINTS), {
      ok: false,
      reason: 'needs-another-signature',
    });
  });
});

test('a prepared change waits for the wallet, and without one nothing is sent', async () => {
  // These checks run in Node, where no Varial can be: the wallet step answers that, and nothing goes out.
  for (const [label, change] of [
    ['open', (onStage) => openRound(CONTRACT_ID, OWNER, EXAMPLE_FINGERPRINT, 30, TOTAL, onStage, ENDPOINTS)],
    ['claim', (onStage) => claimShare(CONTRACT_ID, OWNER, EXAMPLE_PLACE, SHARE, EXAMPLE_PROOF, onStage, ENDPOINTS)],
    ['take back', (onStage) => takeBack(CONTRACT_ID, OWNER, onStage, ENDPOINTS)],
  ]) {
    await withNetwork(async (network) => {
      answerPrepare(network);
      const stages = [];
      assert.deepEqual(await change((stage) => stages.push(stage)), { ok: false, reason: 'wallet-missing', hash: null }, label);
      assert.deepEqual(stages, ['preparing', 'approving'], label);
      assert.ok(!network.requests.some((request) => request.json.method === 'sendTransaction'), `${label}: nothing was sent`);
    });
  }
  // What is refused before the network is asked never reaches the wallet either.
  await withNetwork(async (network) => {
    const stages = [];
    const change = await claimShare(CONTRACT_ID, OWNER, EXAMPLE_PLACE, BigInt(0), EXAMPLE_PROOF, (stage) => stages.push(stage), ENDPOINTS);
    assert.deepEqual(change, { ok: false, reason: 'invalid-amount', hash: null });
    assert.deepEqual(stages, ['preparing']);
    assert.equal(network.requests.length, 0);
  });
});

/* ------------------------------------------------------------------------ */
/* Sending                                                                  */
/* ------------------------------------------------------------------------ */

/** A share prepared against the stand-in and signed by the listed wallet, for the test network. */
async function signedClaim() {
  const setup = installFakeNetwork();
  try {
    answerPrepare(setup, { wallet: FRIEND });
    const prepared = await prepareClaim(CONTRACT_ID, LISTED, EXAMPLE_PLACE, SHARE, EXAMPLE_PROOF, ENDPOINTS);
    assert.equal(prepared.ok, true);
    return { signedXdr: signAs(FRIEND, prepared.xdr), hash: readBack(prepared.xdr).hash().toString('hex') };
  } finally {
    setup.restore();
  }
}

test('a signed change is sent once and confirmed, and keeps its reference only where it is or may be on the network', async () => {
  const { signedXdr, hash } = await signedClaim();
  await withNetwork(async (network) => {
    network.rpc('sendTransaction', (params) => {
      assert.equal(params.transaction, signedXdr);
      return sendAnswer('PENDING', hash);
    });
    const answers = ['NOT_FOUND', 'SUCCESS'];
    network.rpc('getTransaction', () => transactionAnswer(answers.shift(), hash));
    assert.deepEqual(await sendSignedPayout(signedXdr, ENDPOINTS), { ok: true, hash });
  });
  await withNetwork(async (network) => {
    // Refused on the network with the contract's number (someone took the share a moment before): on the explorer too.
    network.rpc('sendTransaction', () => sendAnswer('PENDING', hash));
    network.rpc('getTransaction', () =>
      transactionAnswer('FAILED', hash, { diagnosticEventsXdr: [diagnosticContractError(PAYOUT_REFUSALS.shareAlreadyTaken).toXDR('base64')] }),
    );
    assert.deepEqual(await sendSignedPayout(signedXdr, ENDPOINTS), { ok: false, reason: 'call-refused', code: 1301, hash });
  });
  await withNetwork(async (network) => {
    // Never confirmed within the wait: it may still go through, so it keeps its reference.
    network.rpc('sendTransaction', () => sendAnswer('PENDING', hash));
    network.rpc('getTransaction', () => transactionAnswer('NOT_FOUND', hash));
    assert.deepEqual(await sendSignedPayout(signedXdr, ENDPOINTS), { ok: false, reason: 'still-pending', hash });
  });
  await withNetwork(async (network) => {
    // The network did not take it: nothing to see on the explorer.
    network.rpc('sendTransaction', () => sendAnswer('TRY_AGAIN_LATER', hash));
    assert.deepEqual(await sendSignedPayout(signedXdr, ENDPOINTS), { ok: false, reason: 'busy', hash: null });
  });
  await withNetwork(async (network) => {
    assert.deepEqual(await sendSignedPayout('', ENDPOINTS), { ok: false, reason: 'not-a-transaction', hash: null });
    assert.equal(network.requests.length, 0);
  });
});
