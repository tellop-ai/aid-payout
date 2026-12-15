/**
 * The app's own two addresses for the payout list, against a throwaway store
 * in the system's temporary folder, removed afterwards:
 * `/api/payout/list` (the organizer reads the list, adds and removes a line)
 * and `/api/payout/share` (one wallet's own line and its proof).
 *
 * Held here: only the organizer (the app's owner, or a helper) reads the whole
 * list or changes it, and a Member or a Viewer is refused before anything is
 * read or saved; a change
 * is read only from a JSON body; each answer carries the kept list with its
 * sum and its fingerprint; a refusal travels as a message key that has words;
 * a wallet gets its own line and a proof that leads to the list's fingerprint,
 * and never anybody else's line; no answer lets another website read it; and
 * the page's own requests (`app/payout-requests.ts`) read what these addresses
 * answer, and count an answer they cannot read as not confirmed.
 *
 * Who is asking is set the way Tellop sets it, through the host's person door.
 * Nothing here reaches the network.
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { after, afterEach, test } from 'node:test';

const projectRoot = path.join(import.meta.dirname, '..');
const scratch = mkdtempSync(path.join(os.tmpdir(), 'payout-routes-checks-'));
const startedIn = process.cwd();
process.chdir(projectRoot);
process.env.APP_DATA_FILE = path.join(scratch, 'app.db');

const { MAX_PAYOUT_LINES, PAYOUT_ORGANIZER, closeStorage, listPayoutLinesFor } = await import('../lib/data/index.js');
const listRoute = await import('../app/api/payout/list/route.ts');
const shareRoute = await import('../app/api/payout/share/route.ts');
const { MESSAGES } = await import('../lib/i18n/index.js');
const { listFingerprint, proofLeadsTo } = await import('../lib/payout/fingerprint.ts');
const { listLinesOf } = await import('../lib/payout/list.ts');
const { addLine, lookUpShare, readList, removeLine } = await import('../app/payout-requests.ts');
const { testAccount } = await import('./fixtures/stellar/fake-network.mjs');

const PERSON = Symbol.for('tellop.person');
const DOOR_ID = 'p_abcdefghijklmnopqrstuv';
const SIGNED_OUT = { signedIn: false, pays: null, familyName: null, email: null };

after(async () => {
  await closeStorage();
  process.chdir(startedIn);
  rmSync(scratch, { recursive: true, force: true });
});

afterEach(() => {
  delete globalThis[PERSON];
});

/** Makes the host name this person for the calls that follow in the test. */
function asPerson(role) {
  globalThis[PERSON] = async () => ({ id: DOOR_ID, name: 'Deniz', role, ...SIGNED_OUT });
}

const wallet = (number) => testAccount(number).publicKey();

function send(method, body, contentType = 'application/json') {
  return new Request('http://app.invalid/api/payout/list', {
    method,
    headers: contentType === null ? {} : { 'content-type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const askShare = (query) => shareRoute.GET(new Request(`http://app.invalid/api/payout/share${query}`));

/** The answer's status and body, after checking that no other website may read it and that a refusal has words. */
async function read(response) {
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
  const body = await response.json();
  if (body.problem !== undefined) {
    for (const locale of ['en', 'tr']) assert.equal(typeof MESSAGES[locale][body.problem], 'string', `${locale} has no words for ${body.problem}`);
  }
  return { status: response.status, body };
}

test('the organizer adds lines, and each answer carries the kept list with its sum and fingerprint', async () => {
  const first = await read(await listRoute.POST(send('POST', { wallet: wallet(1), stroops: '250000000' })));
  assert.equal(first.status, 201);
  assert.equal(first.body.list.rows.length, 1);
  assert.deepEqual(first.body.list.rows[0], { id: first.body.list.rows[0].id, wallet: wallet(1), stroops: '250000000' });
  const second = await read(await listRoute.POST(send('POST', { wallet: wallet(2), stroops: '400000000' })));
  const { facts, rows } = second.body.list;
  assert.deepEqual(rows.map((row) => row.wallet), [wallet(1), wallet(2)]);
  assert.deepEqual(facts, { count: 2, sum: '650000000', fingerprint: listFingerprint(listLinesOf(rows)) });
  assert.match(facts.fingerprint, /^[0-9a-f]{64}$/);
  assert.notEqual(facts.fingerprint, first.body.list.facts.fingerprint, 'a new line changes the fingerprint');
  assert.deepEqual(await listPayoutLinesFor(PAYOUT_ORGANIZER), rows);
});

test('a line that is not one is refused with its own words, and nothing is saved', async () => {
  const before = await listPayoutLinesFor(PAYOUT_ORGANIZER);
  const refused = async (body, problem) => assert.deepEqual(await read(await listRoute.POST(send('POST', body))), { status: 400, body: { problem } });
  await refused({ wallet: 'not a wallet', stroops: '5' }, 'error.stellarInvalidAddress');
  await refused({ stroops: '5' }, 'error.stellarInvalidAddress');
  await refused({ wallet: wallet(3), stroops: '0' }, 'error.stellarInvalidAmount');
  await refused({ wallet: wallet(3), stroops: '1.5' }, 'error.stellarInvalidAmount');
  await refused({ wallet: wallet(3), stroops: 5 }, 'error.stellarInvalidAmount');
  await refused({ wallet: wallet(3) }, 'error.stellarInvalidAmount');
  await refused({ wallet: wallet(1), stroops: '5' }, 'error.payoutWalletListed');
  // A body that is not a record of values carries no wallet.
  await refused([wallet(3), '5'], 'error.stellarInvalidAddress');
  assert.deepEqual(await read(await listRoute.POST(send('POST', '{"wallet":'))), { status: 400, body: { problem: 'error.stellarInvalidAddress' } });
  assert.deepEqual(await listPayoutLinesFor(PAYOUT_ORGANIZER), before);
  assert.match(MESSAGES.en['error.payoutListFull'], /\{most\}/);
  assert.equal(MAX_PAYOUT_LINES, 200);
});

test('a change is read only from a JSON body', async () => {
  const before = await listPayoutLinesFor(PAYOUT_ORGANIZER);
  const line = JSON.stringify({ wallet: wallet(4), stroops: '5' });
  for (const contentType of ['text/plain', 'application/x-www-form-urlencoded', null]) {
    for (const method of ['POST', 'DELETE']) {
      const answer = await read(await listRoute[method](send(method, line, contentType)));
      assert.deepEqual(answer, { status: 415, body: { problem: 'error.saveRefused' } }, `${method} ${contentType}`);
    }
  }
  assert.equal(listRoute.OPTIONS().status, 405);
  assert.deepEqual(await listPayoutLinesFor(PAYOUT_ORGANIZER), before);
});

test('only the organizer reads the whole list, as it is kept at that moment', async () => {
  const kept = await listPayoutLinesFor(PAYOUT_ORGANIZER);
  assert.ok(kept.length >= 2);
  const facts = { count: kept.length, sum: kept.reduce((sum, row) => sum + BigInt(row.stroops), BigInt(0)).toString(), fingerprint: listFingerprint(listLinesOf(kept)) };
  for (const role of [null, 'helper']) {
    if (role !== null) asPerson(role);
    assert.deepEqual(await read(await listRoute.GET()), { status: 200, body: { list: { facts, rows: kept } } }, String(role));
  }
  // A Member and a Viewer get no wallet address at all.
  for (const role of ['member', 'viewer']) {
    asPerson(role);
    const refused = await listRoute.GET();
    const text = await refused.clone().text();
    for (const line of kept) assert.ok(!text.includes(line.wallet), role);
    assert.deepEqual(await read(refused), { status: 403, body: { problem: 'error.cannotChange' } }, role);
  }
  // Reading changes nothing.
  assert.deepEqual(await listPayoutLinesFor(PAYOUT_ORGANIZER), kept);
});

test('a Member and a Viewer change nothing; a helper may', async () => {
  const before = await listPayoutLinesFor(PAYOUT_ORGANIZER);
  for (const role of ['member', 'viewer']) {
    asPerson(role);
    const added = await read(await listRoute.POST(send('POST', { wallet: wallet(5), stroops: '5' })));
    assert.deepEqual(added, { status: 403, body: { problem: 'error.cannotChange' } }, role);
    const removed = await read(await listRoute.DELETE(send('DELETE', { id: before[0].id })));
    assert.deepEqual(removed, { status: 403, body: { problem: 'error.cannotChange' } }, role);
  }
  assert.deepEqual(await listPayoutLinesFor(PAYOUT_ORGANIZER), before);
  // A helper works on the organizer's own list, never on one of their own.
  asPerson('helper');
  const helped = await read(await listRoute.POST(send('POST', { wallet: wallet(5), stroops: '125000000' })));
  assert.equal(helped.status, 201);
  assert.deepEqual(await listPayoutLinesFor(PAYOUT_ORGANIZER), helped.body.list.rows);
  assert.equal(helped.body.list.rows.length, before.length + 1);
});

test('a wallet gets its own line and a proof that leads to the list’s fingerprint, and nobody else’s', async () => {
  const kept = await listPayoutLinesFor(PAYOUT_ORGANIZER);
  const fingerprint = listFingerprint(listLinesOf(kept));
  // Anyone may ask, a Viewer too: the answer is one line.
  asPerson('viewer');
  for (const [place, line] of kept.entries()) {
    const answer = await read(await askShare(`?wallet=${line.wallet}`));
    assert.equal(answer.status, 200);
    assert.deepEqual(Object.keys(answer.body), ['share', 'facts']);
    // The list's facts as kept now travel with it, and never the list itself.
    assert.deepEqual(answer.body.facts, { count: kept.length, sum: kept.reduce((sum, row) => sum + BigInt(row.stroops), BigInt(0)).toString(), fingerprint });
    assert.deepEqual(Object.keys(answer.body.share).sort(), ['place', 'proof', 'stroops']);
    assert.equal(answer.body.share.place, place);
    assert.equal(answer.body.share.stroops, line.stroops);
    assert.ok(proofLeadsTo(fingerprint, place, { wallet: line.wallet, stroops: BigInt(line.stroops) }, answer.body.share.proof));
    // No other wallet's address is anywhere in the answer.
    const text = JSON.stringify(answer.body);
    for (const other of kept) if (other.wallet !== line.wallet) assert.ok(!text.includes(other.wallet));
  }
  const stranger = await read(await askShare(`?wallet=${wallet(9)}`));
  assert.equal(stranger.status, 200);
  assert.equal(stranger.body.share, null);
  assert.equal(stranger.body.facts.fingerprint, fingerprint);
  for (const line of kept) assert.ok(!JSON.stringify(stranger.body).includes(line.wallet));
});

test('a share is asked for one wallet address, and nothing else', async () => {
  for (const query of ['', '?wallet=', '?wallet=not-a-wallet', `?wallet=${wallet(1).toLowerCase()}`, `?wallet=${wallet(1).slice(1)}`]) {
    assert.deepEqual(await read(await askShare(query)), { status: 400, body: { problem: 'error.stellarInvalidAddress' } }, query);
  }
});

test('the organizer removes a line by its own number, and the list’s fingerprint follows', async () => {
  const before = await listPayoutLinesFor(PAYOUT_ORGANIZER);
  const gone = await read(await listRoute.DELETE(send('DELETE', { id: before[0].id })));
  assert.equal(gone.status, 200);
  assert.equal(gone.body.removed, true);
  assert.deepEqual(gone.body.list.rows, before.slice(1));
  assert.equal(gone.body.list.facts.fingerprint, listFingerprint(listLinesOf(before.slice(1))));
  // Gone is gone, and the list is answered as it is kept.
  const again = await read(await listRoute.DELETE(send('DELETE', { id: before[0].id })));
  assert.equal(again.body.removed, false);
  assert.deepEqual(again.body.list.rows, before.slice(1));
  for (const id of [0, -1, 1.5, 'x', null]) {
    assert.deepEqual(await read(await listRoute.DELETE(send('DELETE', { id }))), { status: 400, body: { problem: 'error.notFound' } }, String(id));
  }
  // The removed wallet has no line any more.
  assert.deepEqual(await read(await askShare(`?wallet=${before[0].wallet}`)), { status: 200, body: { share: null, facts: gone.body.list.facts } });
});

test('the page’s own requests read what these addresses answer, and an unreadable answer is never a success', async () => {
  const realFetch = globalThis.fetch;
  const asked = [];
  /** Hands the page's request to the app's own route, as the app's server does. Nothing leaves this process. */
  const toTheApp = async (address, options = {}) => {
    const url = new URL(address, 'http://app.invalid');
    asked.push(`${options.method ?? 'GET'} ${url.pathname}`);
    const request = new Request(url, options);
    if (url.pathname === '/api/payout/share') return shareRoute.GET(request);
    if (url.pathname === '/api/payout/list') return listRoute[request.method](request);
    throw new Error(`the app has no address ${url.pathname}`);
  };
  globalThis.fetch = toTheApp;
  try {
    const share = BigInt(30_000_000);
    const added = await addLine(wallet(7), share);
    assert.equal(added.ok, true);
    const { facts, rows } = added.list;
    const place = rows.length - 1;
    assert.deepEqual(rows[place], { id: rows[place].id, wallet: wallet(7), stroops: '30000000' });
    assert.deepEqual(rows, await listPayoutLinesFor(PAYOUT_ORGANIZER));

    // The wallet's own line, with the list's facts as kept at that moment.
    const mine = await lookUpShare(wallet(7));
    assert.deepEqual(mine, { lookup: { kind: 'listed', place, stroops: share, proof: mine.lookup.proof }, facts });
    assert.ok(proofLeadsTo(facts.fingerprint, place, { wallet: wallet(7), stroops: share }, mine.lookup.proof));
    assert.deepEqual(await lookUpShare(wallet(9)), { lookup: { kind: 'not-listed' }, facts });

    // The organizer's page reads the whole kept list again; anyone else's page gets nothing.
    assert.deepEqual(await readList(), { facts, rows });
    asPerson('member');
    assert.equal(await readList(), null);
    delete globalThis[PERSON];

    // A refusal arrives as its message key.
    assert.deepEqual(await addLine(wallet(7), BigInt(5)), { ok: false, problemKey: 'error.payoutWalletListed' });
    asPerson('viewer');
    assert.deepEqual(await addLine(wallet(8), BigInt(5)), { ok: false, problemKey: 'error.cannotChange' });
    assert.deepEqual(await removeLine(rows[place].id), { ok: false, problemKey: 'error.cannotChange' });
    delete globalThis[PERSON];
    assert.deepEqual(await lookUpShare('not a wallet'), { lookup: { kind: 'unread' }, facts: null });

    const removed = await removeLine(rows[place].id);
    assert.equal(removed.ok, true);
    assert.deepEqual(removed.list.rows, rows.slice(0, place));
    assert.deepEqual(asked.slice(0, 5), ['POST /api/payout/list', 'GET /api/payout/share', 'GET /api/payout/share', 'GET /api/payout/list', 'GET /api/payout/list']);

    // An answer that cannot be read, or is not of the agreed shape, is "not confirmed" and "unread".
    const answers = (body, status = 200) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
    const bent = [
      answers('not an answer'),
      answers({}),
      answers({ share: null }),
      answers({ share: null, facts: { count: 1, sum: '5', fingerprint: 'short' } }),
      answers({ share: { place: -1, stroops: '5', proof: '' }, facts }),
      answers({ share: { place: 0, stroops: '5.5', proof: '' }, facts }),
      answers({ share: { place: 0, stroops: '5', proof: 'zz' }, facts }),
      answers({ list: { facts: { ...facts, count: rows.length + 1 }, rows } }),
      answers({ list: { facts, rows: [{ id: 'one', wallet: wallet(1), stroops: '5' }] } }),
      answers({ share: null, facts }, 500),
      async () => {
        throw new Error('no answer came');
      },
    ];
    for (const [number, answer] of bent.entries()) {
      globalThis.fetch = answer;
      assert.deepEqual(await lookUpShare(wallet(7)), { lookup: { kind: 'unread' }, facts: null }, `share answer ${number}`);
      assert.deepEqual(await addLine(wallet(8), BigInt(5)), { ok: false, problemKey: 'error.saveUnconfirmed' }, `list answer ${number}`);
      assert.deepEqual(await removeLine(1), { ok: false, problemKey: 'error.saveUnconfirmed' }, `list answer ${number}`);
      assert.equal(await readList(), null, `list read ${number}`);
    }
    assert.equal(typeof MESSAGES.en['error.saveUnconfirmed'], 'string');
    assert.equal(typeof MESSAGES.tr['error.saveUnconfirmed'], 'string');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('an emptied list has no fingerprint and a sum of zero', async () => {
  for (const line of await listPayoutLinesFor(PAYOUT_ORGANIZER)) await listRoute.DELETE(send('DELETE', { id: line.id }));
  const added = await read(await listRoute.POST(send('POST', { wallet: wallet(1), stroops: '1' })));
  const emptied = await read(await listRoute.DELETE(send('DELETE', { id: added.body.list.rows[0].id })));
  assert.deepEqual(emptied.body.list, { facts: { count: 0, sum: '0', fingerprint: null }, rows: [] });
});
