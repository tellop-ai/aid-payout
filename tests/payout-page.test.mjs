/**
 * The Aid Payout page drawn by React itself, on the server, from the real
 * components and the real locale files, in English and then in Turkish.
 *
 * Held here: the first sight (nothing published, no wallet) says first that
 * this is the test network and that test XLM has no real value, then what the
 * app is, asks "Is my wallet on the list?", shows the example marked as one
 * with both of its checks worked out and its made-up round in figures, lists
 * how it works with what it shows about Stellar, and tells the organizer what
 * goes into each value before publishing, with the test XLM's address to
 * copy; a visitor who is not the organizer never receives the list; and each
 * state of the wallet, the round, a person's share, the organizer's actions
 * and the list reads in its own words; once the app is published, the working
 * part comes before the explanation; and a control that could only refuse (the
 * add form of a full list, a connect hint inside Tellop's preview) is not
 * drawn. Every control is a kit piece, no bare
 * message key reaches the page, no Stellar Expert link is drawn on a first
 * paint, and nothing is written to the console or asked of the network while
 * any of it draws.
 *
 * The `.tsx` and `.jsx` files are turned into plain JavaScript here with
 * Next's own compiler, as `tests/chart.test.mjs` does. The language is pinned
 * by this file, never read from `lib/i18n/language.json`: Tellop may write
 * "tr" there on a person's Mac. The records are a throwaway store in the
 * system's temporary folder, removed afterwards.
 */

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { after, afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { CONTRACT_ID, captureConsole, installFakeNetwork, testAccount } from './fixtures/stellar/fake-network.mjs';

const projectRoot = path.join(import.meta.dirname, '..');
const scratch = mkdtempSync(path.join(os.tmpdir(), 'payout-page-checks-'));
const startedIn = process.cwd();
process.chdir(projectRoot);
process.env.APP_DATA_FILE = path.join(scratch, 'app.db');

const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
const swc = require('next/dist/build/swc/index.js');
await swc.loadBindings();

/** The project's language as `lib/i18n/index.js` reads it, in this file only: `inLanguage` sets it; English otherwise. */
const PINNED_LANGUAGE = `data:text/javascript,${encodeURIComponent(
  `export { readWords } from ${JSON.stringify(new URL('../lib/i18n/language.node.js', import.meta.url).href)};
   export function readLanguage() { return JSON.stringify({ language: globalThis.payoutTestLanguage ?? 'en' }); }`,
)}`;

/** Runs `work` with the project's language pinned to `locale`. */
async function inLanguage(locale, work) {
  globalThis.payoutTestLanguage = locale;
  try {
    return await work();
  } finally {
    delete globalThis.payoutTestLanguage;
  }
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '#project-language') return { url: PINNED_LANGUAGE, shortCircuit: true };
    // `@/` is the app's own folder; the kit's pieces are `.jsx`, its plain modules `.js`.
    if (specifier.startsWith('@/')) {
      for (const ending of ['.jsx', '.js', '/index.js']) {
        const candidate = new URL(`${specifier.slice(2)}${ending}`, root);
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const typed = url.endsWith('.tsx');
    if (!typed && !url.endsWith('.jsx')) return nextLoad(url, context);
    const { code } = swc.transformSync(readFileSync(fileURLToPath(url), 'utf8'), {
      filename: fileURLToPath(url),
      jsc: {
        parser: typed ? { syntax: 'typescript', tsx: true } : { syntax: 'ecmascript', jsx: true },
        transform: { react: { runtime: 'automatic' } },
        target: 'es2022',
      },
      module: { type: 'es6' },
    });
    return { format: 'module', source: code, shortCircuit: true };
  },
});

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { default: Page } = await import('../app/page.tsx');
const { PayoutArea } = await import('../app/payout-area.tsx');
const { ListCard } = await import('../app/payout-list.tsx');
const { PayoutPage } = await import('../app/payout-page.tsx');
const { OrganizerCard } = await import('../app/payout-organizer.tsx');
const { RoundCard } = await import('../app/payout-round.tsx');
const { FoldLines, Seal } = await import('../app/payout-seal.tsx');
const { ShareCard } = await import('../app/payout-share.tsx');
const { contractState, listLock, organizerView, roundListToPutBack, shareView } = await import('../app/payout-view.ts');
const { problemWords } = await import('../app/stellar-problems.ts');
const { WalletCard } = await import('../app/wallet-card.tsx');
const { MAX_PAYOUT_LINES, PAYOUT_ORGANIZER, addPayoutLineFor, closeStorage } = await import('../lib/data/index.js');
const { MESSAGES, getLocale, t } = await import('../lib/i18n/index.js');
const { EXAMPLE_FINGERPRINT, EXAMPLE_PROOF } = await import('../lib/payout/example.ts');
const { TEST_MONEY_CONTRACT } = await import('../lib/stellar/deployment.ts');

const PERSON = Symbol.for('tellop.person');
const LANGUAGES = ['en', 'tr'];
const OWNER = testAccount(1).publicKey();
const LISTED = testAccount(2).publicKey();
const XLM = BigInt(10_000_000);

after(async () => {
  await closeStorage();
  process.chdir(startedIn);
  rmSync(scratch, { recursive: true, force: true });
});

afterEach(() => {
  delete globalThis[PERSON];
});

/** Draws `element` with the network and the console watched: neither may be touched. */
function draw(element) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    return renderToString(element);
  } finally {
    quiet.restore();
    network.restore();
    assert.deepEqual(quiet.seen, [], 'something was written to the console');
    assert.deepEqual(network.requests, [], 'the network was asked something');
  }
}

/** HTML text with its tags and entities taken out, for looking for words. */
function text(html) {
  return html
    .replace(/<!--.*?-->/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

/** Whether the page shows these words, whatever the spacing around them. */
const shows = (html, words) => text(html).includes(words.replace(/\s+/g, ' '));

/** The opening tags of the buttons that carry exactly these words. */
const buttonsSaying = (html, words) =>
  [...html.matchAll(/(<button\b[^>]*>)(.*?)<\/button>/gs)].filter((match) => text(match[2]).trim() === words).map((match) => match[1]);
const rests = (tag) => /\sdisabled(=|\s|>)/.test(tag);

/** Asserts that the drawn page is whole: kit controls only, no bare key, no link out, nothing about another network. */
function wholesome(html, label) {
  assert.deepEqual(Object.keys(MESSAGES.en).filter((key) => html.includes(key)), [], `${label}: a bare message key reached the page`);
  for (const control of ['button', 'input', 'select', 'textarea']) {
    const plain = [...html.matchAll(new RegExp(`<${control}\\b[^>]*>`, 'g'))].map((match) => match[0]).filter((tag) => !/data-slot=/.test(tag));
    assert.deepEqual(plain, [], `${label}: a plain <${control}> was drawn`);
  }
  assert.ok(!/stellar\.expert/i.test(html), `${label}: a Stellar Expert link was drawn`);
  assert.ok(!/mainnet|main network|public global|ana ağ/i.test(text(html)), `${label}: the page names another network`);
}

/** The first page as the server draws it, in `locale`. */
const firstPage = (locale) => inLanguage(locale, async () => draw(await Page()));

/** A round as the network answers it: 100 test XLM, 40 of it taken in one share. */
function round(changes = {}) {
  const base = { fingerprint: EXAMPLE_FINGERPRINT, endsAt: 1_800_000_000, ended: false, total: BigInt(100) * XLM, claimed: BigInt(40) * XLM, claims: 1, takenBack: BigInt(0) };
  const made = { ...base, ...changes };
  return { ...made, left: made.total - made.claimed - made.takenBack };
}

/** The contract's values as its values file names them, and as Tellop's Stellar page labels each one. */
const VALUE_NAMES = Object.keys(JSON.parse(readFileSync(path.join(projectRoot, 'stellar', 'contracts', 'payout.values.json'), 'utf8')));
/** Tellop's label for a value: its name with spaces for underscores, and its first letter a capital. */
const VALUE_LABELS = VALUE_NAMES.map((name) => {
  const words = name.replace(/_+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim().toLowerCase();
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
});

const reading = (aRound, moneyContract = TEST_MONEY_CONTRACT) => ({ ok: true, owner: OWNER, moneyContract, round: aRound });
const stateOf = (aRound, fingerprint = EXAMPLE_FINGERPRINT) => contractState(CONTRACT_ID, reading(aRound), TEST_MONEY_CONTRACT, fingerprint);
const LIST = { count: 3, sum: '775000000', fingerprint: EXAMPLE_FINGERPRINT };
const NOTHING = () => {};

test('the pinned language is the one the pages read, whatever language.json holds', async () => {
  assert.equal(getLocale(), 'en');
  assert.equal(await inLanguage('tr', () => getLocale()), 'tr');
  assert.equal(getLocale(), 'en');
});

test('the first sight says what the app is, how it works and what to fill in, with an example, in both languages', async () => {
  for (const locale of LANGUAGES) {
    const html = await firstPage(locale);
    assert.match(html, /^<main[^>]*data-tellop-app-marker="ok"/, 'the marker is on the outermost element');
    wholesome(html, `${locale} first sight`);
    // The test network and the test money are said before anything else; the question and the example stand on the
    // first screen; the explanation and the organizer's part follow.
    const inOrder = [
      'stellar.testNetwork', 'stellar.testMoneyApp', 'app.title', 'app.tagline', 'payout.checkTitle', 'payout.shareOnce',
      'payout.exampleTitle', 'payout.exampleNote', 'payout.exampleTaken', 'payout.exampleFingerprintLabel', 'payout.exampleChangedTitle',
      'payout.howTitle', 'payout.stellarAbility', 'payout.step1Title', 'payout.step1Text', 'payout.step2Title', 'payout.step2Text',
      'payout.step3Title', 'payout.step3Text', 'payout.step4Title', 'payout.step4Text',
      'payout.organizerTitle', 'payout.guideTitle', 'payout.guideIntro', 'payout.guideOwner', 'payout.guideOwnerHow', 'payout.guideMoney', 'payout.guideList',
    ];
    const page = text(html);
    let from = 0;
    for (const key of inOrder) {
      const at = page.indexOf(t(key, locale), from);
      assert.ok(at >= 0, `${locale}: ${key} is missing or out of its place`);
      from = at;
    }
    // The example is marked as one, and both of its checks came out as the app's own code works them out.
    assert.ok(shows(html, t('payout.exampleBadge', locale)));
    assert.ok(html.includes(EXAMPLE_FINGERPRINT));
    assert.equal(page.split(t('payout.exampleLeads', locale)).length - 1, 1, `${locale}: the listed line leads to the fingerprint`);
    assert.equal(page.split(t('payout.exampleFails', locale)).length - 1, 1, `${locale}: the changed share does not`);
    // The example's round is the example's own list: its sum is the three lines added up, and one share, the second line's, was taken.
    const exampleAmount = (en, tr) => t('stellar.testMoney', locale, { amount: locale === 'tr' ? tr : en });
    for (const [key, value] of [
      ['payout.figureTotal', exampleAmount('77.5', '77,5')], ['payout.figureTaken', exampleAmount('40', '40')],
      ['payout.figureLeft', exampleAmount('37.5', '37,5')], ['payout.figureShares', '1'],
    ]) {
      assert.ok(shows(html, `${t(key, locale)} ${value}`), `${locale}: the example's ${key}`);
    }
    const takenMarks = [...html.matchAll(/<span class="payout-taken-mark">(.*?)<\/span>/gs)].map((match) => text(match[1]).trim());
    assert.deepEqual(takenMarks, [t('payout.exampleTaken', locale)], `${locale}: one line of the example is marked as taken`);
    // Before publishing, the first screen says so to the stylesheet: on a narrow window the example then comes before the wallet's sheet.
    assert.equal([...html.matchAll(/class="payout-first" data-published="no"/g)].length, 1, `${locale}: the first screen is not marked as not published`);
    assert.ok(html.includes('class="payout-check-sheet"'), `${locale}: the wallet's sheet has lost the name the narrow order moves it by`);
    // The example's fingerprint is drawn as a seal, and an empty list's seal stands in the organizer's list.
    assert.equal([...html.matchAll(/<svg[^>]*class="payout-seal"[^>]*>/g)].length, 2, `${locale}: the example's seal and the list's`);
    assert.equal([...html.matchAll(/<svg[^>]*class="payout-seal"[^>]*data-empty="yes"/g)].length, 1, `${locale}: the empty list's seal is empty`);
    // The test XLM's address is on the page for copying, and each value is named as Tellop's Stellar page labels it.
    assert.ok(html.includes(TEST_MONEY_CONTRACT));
    assert.deepEqual(VALUE_LABELS, ['Owner', 'Money contract']);
    for (const label of VALUE_LABELS) assert.ok(page.includes(`“${label}”`), `${locale}: the guide does not name “${label}”`);
    for (const name of VALUE_NAMES) assert.ok(!page.includes(`“${name}”`), `${locale}: the guide names “${name}” as the values file spells it`);
    assert.ok(!page.includes('_'), `${locale}: a name with an underscore reached the page`);
    // The wallet is still being looked for on a first paint, and the share waits for it.
    assert.ok(shows(html, t('wallet.checking', locale)));
    assert.ok(shows(html, t('payout.shareConnect', locale)));
    // The organizer can already write the list.
    assert.ok(shows(html, t('payout.listTitle', locale)) && shows(html, t('payout.addAction', locale)));
    assert.ok(shows(html, t('payout.listEmptyTitle', locale)));
    // Nothing of a round is offered before publishing.
    for (const key of ['payout.roundReading', 'payout.openAction', 'payout.shareTake', 'payout.backAction']) assert.ok(!shows(html, t(key, locale)), key);
  }
  // The two languages really differ.
  assert.ok(!shows(await firstPage('tr'), MESSAGES.en['app.tagline']));
  assert.ok(!shows(await firstPage('en'), MESSAGES.tr['app.tagline']));
});

test('a visitor who is not the organizer never receives the list, and reads no publishing guide', async () => {
  await addPayoutLineFor(PAYOUT_ORGANIZER, LISTED, BigInt(40) * XLM);
  for (const locale of LANGUAGES) {
    const organizers = await firstPage(locale);
    assert.ok(organizers.includes(LISTED), 'the organizer sees the listed wallet');
    for (const role of ['viewer', 'member']) {
      globalThis[PERSON] = async () => ({ id: 'p_abcdefghijklmnopqrstuv', name: 'Deniz', role, signedIn: false, pays: null, familyName: null, email: null });
      const html = await firstPage(locale);
      wholesome(html, `${locale} ${role}`);
      assert.ok(!html.includes(LISTED), `${role}: the list reached a visitor's page`);
      assert.ok(shows(html, t('payout.notPublishedVisitor', locale)));
      for (const key of ['payout.guideTitle', 'payout.guideMoney', 'payout.listIntro', 'payout.addAction']) assert.ok(!shows(html, t(key, locale)), `${role}: ${key}`);
      assert.ok(!html.includes(TEST_MONEY_CONTRACT));
      // What everyone sees stays: the opening, the steps and the example.
      for (const key of ['app.tagline', 'payout.howTitle', 'payout.exampleTitle', 'payout.shareTitle']) assert.ok(shows(html, t(key, locale)), `${role}: ${key}`);
      delete globalThis[PERSON];
    }
    // The owner looking at the app as a Viewer gets the way back, and still no list.
    globalThis[PERSON] = async () => ({ id: 'owner', name: null, role: 'viewer', preview: true });
    const looking = await firstPage(locale);
    assert.match(looking, /<a[^>]*href="\/\.tellop\/door\/as"/);
    assert.ok(shows(looking, t('payout.backToOwner', locale)) && !looking.includes(LISTED));
    delete globalThis[PERSON];
    assert.ok(!(await firstPage(locale)).includes('/.tellop/door/as'));
  }
});

test('a published app draws the round as being read, with no example data and no guide', async () => {
  for (const locale of LANGUAGES) {
    const html = draw(
      createElement(PayoutArea, {
        locale, contractId: CONTRACT_ID, testMoneyContract: TEST_MONEY_CONTRACT, organizer: true, list: LIST, rows: [], mostLines: MAX_PAYOUT_LINES,
      }),
    );
    wholesome(html, `${locale} published`);
    // Once published, the first screen keeps its written order at every width.
    assert.ok(html.includes('class="payout-first" data-published="yes"') && !html.includes('data-published="no"'));
    assert.ok(shows(html, t('payout.roundReading', locale)));
    assert.ok(shows(html, t('wallet.checking', locale)));
    // While the round is not read yet, the list stays as it is and nothing is offered.
    assert.ok(shows(html, t('payout.listLockedUnknown', locale)));
    for (const key of ['payout.guideTitle', 'payout.addAction', 'payout.openAction', 'payout.backAction']) assert.ok(!shows(html, t(key, locale)), key);
  }
});

test('once published, the working part comes before the explanation, and the example goes', () => {
  const page = (locale, contractId, more = {}) =>
    draw(
      createElement(PayoutPage, {
        locale, contractId, testMoneyContract: TEST_MONEY_CONTRACT, organizer: true, lookingAsViewer: false, list: LIST, rows: [], mostLines: MAX_PAYOUT_LINES, ...more,
      }),
    );
  /** Where these words stand on the page; they must be there. */
  const at = (html, key, locale) => {
    const place = text(html).indexOf(t(key, locale));
    assert.ok(place >= 0, `${locale}: ${key} is missing`);
    return place;
  };
  for (const locale of LANGUAGES) {
    const published = page(locale, CONTRACT_ID);
    wholesome(published, `${locale} published page`);
    // The opening stays short; the wallet and the share come right under it, with the round beside them; the list and "How it works" follow.
    const order = ['app.tagline', 'payout.checkTitle', 'payout.shareOnce', 'wallet.checking', 'payout.roundReading', 'payout.listIntro', 'payout.howTitle', 'payout.stellarAbility', 'payout.step4Text'];
    const places = order.map((key) => at(published, key, locale));
    assert.deepEqual([...places].sort((one, other) => one - other), places, `${locale}: ${order.join(' < ')}`);
    for (const key of ['payout.exampleTitle', 'payout.guideTitle']) assert.ok(!shows(published, t(key, locale)), key);
    assert.ok(!published.includes(EXAMPLE_PROOF.slice(0, 64)));

    // Before publishing the first screen shows the question and the example; then the explanation, with what the app shows about
    // Stellar; then the organizer's part.
    const first = page(locale, null);
    const firstOrder = ['app.tagline', 'payout.checkTitle', 'payout.shareOnce', 'payout.exampleTitle', 'payout.howTitle', 'payout.stellarAbility', 'payout.step4Text', 'payout.guideTitle', 'payout.listIntro'];
    const firstPlaces = firstOrder.map((key) => at(first, key, locale));
    assert.deepEqual([...firstPlaces].sort((one, other) => one - other), firstPlaces, `${locale}: ${firstOrder.join(' < ')}`);

    // The way back shows only for the owner who looks as a Viewer.
    assert.ok(!published.includes('/.tellop/door/as'));
    assert.ok(page(locale, CONTRACT_ID, { lookingAsViewer: true, organizer: false, rows: null }).includes('/.tellop/door/as'));
  }
});

/** What `useWallet` answers, written out for one state. */
function walletHandle(wallet, balance = { kind: 'reading' }, more = {}) {
  return {
    wallet, balance, address: wallet.kind === 'connected' ? wallet.address : null, testMoney: null,
    connectWait: null, fundingWait: null, fundingProblem: null, fundingOutcome: null,
    connect: NOTHING, getTestMoney: NOTHING, readBalanceAgain: NOTHING, retryBalance: NOTHING, ...more,
  };
}

test('the wallet card says each state of the wallet in words', () => {
  for (const locale of LANGUAGES) {
    const card = (handle, busy = false) => draw(createElement(WalletCard, { locale, wallet: handle, busy }));
    const buttons = (html) => [...html.matchAll(/<button\b[^>]*>/g)].length;

    // Inside Tellop's preview: the one-line hint, and no button at all.
    const preview = card(walletHandle({ kind: 'preview' }));
    assert.ok(shows(preview, problemWords('open-in-browser', locale)));
    assert.equal(buttons(preview), 0);

    // No wallet in this browser: words and where to get one, and no button that could only refuse.
    const missing = card(walletHandle({ kind: 'missing' }));
    assert.ok(shows(missing, problemWords('wallet-missing', locale)) && shows(missing, t('wallet.getFreighter', locale)));
    assert.equal(buttons(missing), 0);

    const ready = card(walletHandle({ kind: 'ready', problem: null }));
    assert.ok(shows(ready, t('wallet.connect', locale)) && shows(ready, t('payout.walletIntro', locale)));
    assert.ok(shows(card(walletHandle({ kind: 'ready', problem: 'declined' })), problemWords('declined', locale)));

    const connecting = card(walletHandle({ kind: 'connecting' }, undefined, { connectWait: { stage: 'connecting', slow: true } }));
    for (const key of ['wallet.connecting', 'wallet.freighterOpening', 'wallet.freighterWhere']) assert.ok(shows(connecting, t(key, locale)), key);

    const wrongNetwork = card(walletHandle({ kind: 'wrong-network', address: LISTED, busy: false }));
    assert.ok(shows(wrongNetwork, t('wallet.wrongNetwork', locale)) && shows(wrongNetwork, t('wallet.checkAgain', locale)));
    assert.ok(shows(wrongNetwork, LISTED), 'the whole address is there to read');

    // Connected, with no test XLM yet: the kit's way to get some.
    const connected = { kind: 'connected', address: LISTED };
    const empty = card(walletHandle(connected, { kind: 'not-funded' }, { testMoney: BigInt(0) }));
    assert.ok(shows(empty, problemWords('not-funded', locale)) && shows(empty, t('wallet.getTestMoney', locale)));
    assert.ok(shows(empty, t('stellar.testMoney', locale, { amount: '0' })));
    assert.ok(shows(card(walletHandle(connected, { kind: 'not-funded' }, { fundingProblem: 'busy' })), problemWords('busy', locale)));

    const funded = card(walletHandle(connected, { kind: 'funded', testMoney: '12.5000000' }, { testMoney: BigInt(125_000_000) }));
    assert.ok(shows(funded, t('stellar.testMoney', locale, { amount: locale === 'tr' ? '12,5' : '12.5' })));
    assert.ok(!shows(funded, t('wallet.getTestMoney', locale)));
    assert.ok(shows(funded, t('payout.walletOther', locale)) && shows(funded, t('payout.walletOtherHint', locale)));
    // The whole address is on the page as words, where touch and the keyboard reach it too, never only in a hint.
    assert.ok(shows(funded, LISTED), 'the whole address is there to read');
    assert.ok(!/\stitle="/.test(funded), 'something is said only in a title');

    const unread = card(walletHandle(connected, { kind: 'problem', reason: 'unreachable' }));
    assert.ok(shows(unread, problemWords('unreachable', locale)) && shows(unread, t('wallet.tryAgain', locale)));

    // While a change is underway, every button on the card rests.
    assert.ok([...card(walletHandle(connected, { kind: 'not-funded' }), true).matchAll(/<button\b[^>]*>/g)].every((match) => /\sdisabled(=|\s|>)/.test(match[0])));
  }
});

test('the round’s card says where the round stands, a cleared test network included', () => {
  for (const locale of LANGUAGES) {
    const card = (contract, organizer = true) =>
      draw(createElement(RoundCard, { locale, contract, organizer, testMoneyContract: TEST_MONEY_CONTRACT, busy: false, onCheckAgain: NOTHING }));
    const amount = (xlm) => t('stellar.testMoney', locale, { amount: String(xlm) });

    const checkAgain = t('wallet.checkAgain', locale);
    assert.equal(card({ kind: 'not-published' }), '');
    const firstReading = card({ kind: 'reading' });
    assert.ok(shows(firstReading, t('payout.roundReading', locale)) && !shows(firstReading, checkAgain));

    // The test network was cleared, the record was archived, the network is away or busy: words and "Check again".
    for (const reason of ['contract-not-found', 'contract-archived', 'unreachable', 'busy', 'unexpected-answer']) {
      const html = card({ kind: 'problem', reason });
      assert.ok(shows(html, problemWords(reason, locale)) && shows(html, t('wallet.checkAgain', locale)), reason);
    }

    // Published with another money's address: said plainly; only the organizer is told how to put it right.
    const otherMoney = card({ kind: 'other-money' });
    assert.ok(shows(otherMoney, t('payout.otherMoney', locale)) && shows(otherMoney, t('payout.otherMoneyFix', locale)) && otherMoney.includes(TEST_MONEY_CONTRACT));
    const otherMoneyVisitor = card({ kind: 'other-money' }, false);
    assert.ok(shows(otherMoneyVisitor, t('payout.otherMoney', locale)) && !otherMoneyVisitor.includes(TEST_MONEY_CONTRACT));

    const none = card(contractState(CONTRACT_ID, reading(null), TEST_MONEY_CONTRACT, EXAMPLE_FINGERPRINT));
    assert.ok(shows(none, t('payout.roundNone', locale)) && shows(none, t('payout.badgeWaiting', locale)));

    // The page never asks on a timer: whoever waits (for the round to open, for a slow change) presses "Check again".
    // It is there in every state that was read, once, and it rests while a change or a reading is underway.
    const readStates = [
      contractState(CONTRACT_ID, reading(null), TEST_MONEY_CONTRACT, EXAMPLE_FINGERPRINT),
      stateOf(round()),
      stateOf(round({ ended: true })),
      stateOf(round({ ended: true, takenBack: BigInt(60) * XLM })),
      { kind: 'other-money' },
      { kind: 'problem', reason: 'contract-archived' },
    ];
    for (const contract of readStates) {
      for (const organizer of [true, false]) {
        const offered = buttonsSaying(card(contract, organizer), checkAgain);
        assert.equal(offered.length, 1, `${locale} ${contract.kind}: "Check again" is there once`);
        assert.ok(!rests(offered[0]), `${locale} ${contract.kind}: it rests for no reason`);
      }
      const busy = draw(createElement(RoundCard, { locale, contract, organizer: true, testMoneyContract: TEST_MONEY_CONTRACT, busy: true, onCheckAgain: NOTHING }));
      assert.deepEqual(buttonsSaying(busy, checkAgain).map(rests), [true], `${locale} ${contract.kind}: "Check again" works while busy`);
    }

    const running = card(stateOf(round()));
    assert.ok(shows(running, t('payout.badgeOpen', locale)));
    assert.match(text(running), locale === 'tr' ? /Tur şu zamana kadar açık: .*2027/ : /The round is open until .*2027/);
    for (const [key, value] of [['payout.figureTotal', amount(100)], ['payout.figureTaken', amount(40)], ['payout.figureLeft', amount(60)], ['payout.figureShares', '1']]) {
      assert.ok(shows(running, `${t(key, locale)} ${value}`), `${locale} ${key}`);
    }
    assert.ok(shows(running, t('payout.progressLabel', locale)) && /40\s?%|%\s?40/.test(text(running)));
    assert.ok(!shows(running, t('payout.figureTakenBack', locale)) && !shows(running, t('payout.listDiffers', locale)));

    const ended = card(stateOf(round({ ended: true })));
    assert.ok(shows(ended, t('payout.badgeEnded', locale)));
    assert.match(text(ended), locale === 'tr' ? /Tur şu zamanda bitti: .*2027.*Paylar artık alınamaz\./ : /The round ended on .*2027.*Shares can no longer be taken\./);

    const finished = card(stateOf(round({ ended: true, takenBack: BigInt(60) * XLM })));
    assert.ok(shows(finished, t('payout.roundFinished', locale)));
    assert.ok(shows(finished, `${t('payout.figureTakenBack', locale)} ${amount(60)}`) && shows(finished, `${t('payout.figureLeft', locale)} ${amount(0)}`));

    // The kept list is no longer the round's list: the organizer reads it here, with how to put it right.
    // A visitor reads it on their own share (the share card's test), where the list is as fresh as their line.
    const differs = card(stateOf(round(), 'ab'.repeat(32)));
    assert.ok(shows(differs, t('payout.listDiffers', locale)) && shows(differs, t('payout.listDiffersFix', locale)));
    const differsVisitor = card(stateOf(round(), 'ab'.repeat(32)), false);
    assert.ok(shows(differsVisitor, t('payout.badgeOpen', locale)) && !shows(differsVisitor, t('payout.listDiffers', locale)));
    // Once the round has ended nothing can be taken any more, so a changed list no longer matters.
    assert.ok(!shows(card(stateOf(round({ ended: true }), 'ab'.repeat(32))), t('payout.listDiffers', locale)));
    assert.ok(!shows(card(stateOf(round({ ended: true, takenBack: BigInt(60) * XLM }), null)), t('payout.listDiffers', locale)));
  }
});

test('the share card says where a wallet’s own share stands, and offers the button only when a press can go through', () => {
  const listed = { kind: 'listed', place: 1, stroops: BigInt(40) * XLM, proof: EXAMPLE_PROOF };
  const notTaken = { kind: 'known', taken: false };
  for (const locale of LANGUAGES) {
    const card = (view, more = {}) =>
      draw(createElement(ShareCard, { locale, view, listCount: 3, inPreview: false, busy: false, wait: null, outcome: null, onTake: NOTHING, onLookAgain: NOTHING, onCheckAgain: NOTHING, ...more }));
    const take = t('payout.shareTake', locale);
    const share = t('stellar.testMoney', locale, { amount: '40' });
    const line = t('payout.shareLine', locale, { place: '2', count: '3' });

    assert.ok(shows(card(shareView(null, null, stateOf(round()), null, null)), t('payout.shareConnect', locale)));
    // Inside Tellop's preview there is no connect button to point at: the card says where a wallet works instead.
    const inPreview = card(shareView(null, null, stateOf(round()), null, null), { inPreview: true });
    assert.ok(shows(inPreview, problemWords('open-in-browser', locale)) && !shows(inPreview, t('payout.shareConnect', locale)));
    assert.ok(shows(card(shareView(LISTED, { kind: 'looking' }, stateOf(round()), null, null)), t('payout.shareLooking', locale)));
    const unread = card(shareView(LISTED, { kind: 'unread' }, stateOf(round()), null, null));
    assert.ok(shows(unread, t('payout.shareUnread', locale)) && shows(unread, t('wallet.tryAgain', locale)));
    const notListed = card(shareView(LISTED, { kind: 'not-listed' }, stateOf(round()), null, null));
    assert.ok(shows(notListed, t('payout.shareNotListed', locale)) && !shows(notListed, take));
    // "Not in the list" is an answer: it is never drawn as the empty place that waits for a wallet.
    assert.ok(notListed.includes('class="payout-answer-no"') && !notListed.includes('payout-empty-line'));

    const drawn = (contract, taken, testMoney = XLM) => card(shareView(LISTED, listed, contract, taken, testMoney));
    const says = (html, words, label) => {
      assert.ok(shows(html, share) && shows(html, line), `${locale} ${label}: the share and its line`);
      assert.ok(shows(html, words), `${locale} ${label}`);
      assert.ok(!shows(html, take), `${locale} ${label}: the button is offered`);
    };
    says(drawn({ kind: 'not-published' }, null), t('payout.shareWaitsPublish', locale), 'not published');
    says(drawn(contractState(CONTRACT_ID, reading(null), TEST_MONEY_CONTRACT, EXAMPLE_FINGERPRINT), null), t('payout.shareWaitsRound', locale), 'no round');
    says(drawn({ kind: 'reading' }, null), t('payout.shareRoundUnknown', locale), 'round being read');
    // A cleared test network, an archived record and another money's address: no reading is promised that will not come.
    for (const contract of [{ kind: 'problem', reason: 'contract-not-found' }, { kind: 'problem', reason: 'contract-archived' }, { kind: 'other-money' }]) {
      const html = drawn(contract, null);
      says(html, t('payout.shareRoundAway', locale), `round away (${contract.reason ?? contract.kind})`);
      assert.ok(!shows(html, t('payout.shareRoundUnknown', locale)), `${locale}: a reading is promised`);
    }
    assert.ok(t('payout.shareRoundAway', locale).includes(`“${t('payout.roundTitle', locale)}”`), 'the words name the round’s card by its title');
    says(drawn(stateOf(round(), null), notTaken), t('payout.listDiffers', locale), 'list differs');
    // After the end, a changed list is no reason: nothing can be taken anyway, and nothing "until the two match".
    for (const over of [round({ ended: true }), round({ ended: true, takenBack: BigInt(60) * XLM })]) {
      const html = drawn(stateOf(over, 'ab'.repeat(32)), notTaken);
      says(html, t('payout.refusal905', locale), 'round over, list changed');
      assert.ok(!shows(html, t('payout.listDiffers', locale)), `${locale}: a finished round still asks for the lists to match`);
    }
    says(drawn(stateOf(round()), { kind: 'reading' }), t('payout.shareChecking', locale), 'checking');
    says(drawn(stateOf(round()), { kind: 'problem', reason: 'busy' }), problemWords('busy', locale), 'check failed');
    says(drawn(stateOf(round()), { kind: 'known', taken: true }), t('payout.shareTaken', locale), 'taken');
    says(drawn(stateOf(round({ ended: true })), notTaken), t('payout.shareMissed', locale), 'missed');
    says(drawn(stateOf(round()), notTaken, BigInt(0)), problemWords('not-funded', locale), 'no test XLM');
    says(drawn(stateOf(round({ claimed: BigInt(61) * XLM })), notTaken), t('payout.refusal908', locale), 'not enough left');

    const canTake = drawn(stateOf(round()), notTaken);
    assert.ok(shows(canTake, take) && shows(canTake, share) && shows(canTake, line));

    // Busy: the button rests and says its step; Varial's lines follow.
    const approving = card(shareView(LISTED, listed, stateOf(round()), notTaken, XLM), { busy: true, wait: { stage: 'approving', slow: false } });
    assert.ok(shows(approving, t('wallet.stepApprove', locale)) && shows(approving, t('wallet.freighterOpening', locale)) && !shows(approving, take));
    assert.match(approving, /<button\b[^>]*\sdisabled(=|\s|>)/);

    // How a press ended stays on the card.
    const took = card(shareView(LISTED, listed, stateOf(round()), { kind: 'known', taken: true }, XLM), { outcome: { ok: true, hash: null, words: t('payout.shareTook', locale, { amount: share }) } });
    assert.ok(shows(took, t('payout.shareTook', locale, { amount: share })));
    const refused = card(shareView(LISTED, listed, stateOf(round()), notTaken, XLM), { outcome: { ok: false, hash: null, words: t('payout.refusal1301', locale) } });
    assert.match(refused, /role="alert"/);
    assert.ok(shows(refused, t('payout.refusal1301', locale)));
  }
});

test('the organizer’s card offers opening and taking back only to the organizer’s wallet, with the list’s sum', () => {
  const sum = BigInt(775_000_000);
  const noRound = contractState(CONTRACT_ID, reading(null), TEST_MONEY_CONTRACT, EXAMPLE_FINGERPRINT);
  for (const locale of LANGUAGES) {
    const card = (view, more = {}) =>
      draw(createElement(OrganizerCard, { locale, view, inPreview: false, busy: false, wait: null, outcome: null, onOpen: NOTHING, onTakeBack: NOTHING, ...more }));
    const open = t('payout.openAction', locale);
    const back = t('payout.backAction', locale);
    const short = `${OWNER.slice(0, 4)}…${OWNER.slice(-4)}`;
    const listSum = t('stellar.testMoney', locale, { amount: locale === 'tr' ? '77,5' : '77.5' });

    assert.equal(card({ kind: 'none' }), '');

    const ready = card(organizerView(noRound, LIST, OWNER, sum));
    assert.ok(shows(ready, t('payout.openIntro', locale, { amount: listSum })) && shows(ready, open));
    assert.ok(shows(ready, t('payout.openDays', locale)) && shows(ready, t('payout.openDaysHint', locale, { fewest: '1', most: '90' })));
    assert.match(ready, /<input\b[^>]*value="30"/);

    const blocked = (view, words, label) => {
      const html = card(view);
      assert.ok(shows(html, words), `${locale} ${label}`);
      assert.ok(!shows(html, open) && !shows(html, back), `${locale} ${label}: a button is offered`);
    };
    blocked(organizerView(noRound, { count: 0, sum: '0', fingerprint: null }, OWNER, sum), t('payout.openEmpty', locale), 'empty list');
    // An empty list has no sum to move: the card does not speak of "0 test XLM".
    assert.ok(!shows(card(organizerView(noRound, { count: 0, sum: '0', fingerprint: null }, OWNER, sum)), t('stellar.testMoney', locale, { amount: '0' })));
    // Inside Tellop's preview there is no wallet to connect: the card says where one works, for opening and for taking back.
    for (const contract of [noRound, stateOf(round({ ended: true }))]) {
      const html = card(organizerView(contract, LIST, null, null), { inPreview: true });
      assert.ok(shows(html, problemWords('open-in-browser', locale)) && !shows(html, t('payout.organizerConnect', locale)), `${locale} ${contract.kind}: preview`);
    }
    blocked(organizerView(noRound, LIST, null, null), t('payout.organizerConnect', locale), 'no wallet');
    blocked(organizerView(noRound, LIST, LISTED, sum), t('payout.organizerOther', locale, { owner: short }), 'another wallet');
    blocked(organizerView(noRound, LIST, OWNER, sum - BigInt(1)), problemWords('not-enough-test-money', locale), 'too little test XLM');
    assert.ok(shows(card(organizerView(noRound, LIST, OWNER, sum - BigInt(1))), t('payout.openNeeds', locale, { amount: listSum })));

    blocked(organizerView(stateOf(round()), LIST, OWNER, sum), t('payout.backWaits', locale), 'round runs');
    const ended = stateOf(round({ ended: true }));
    const left = t('stellar.testMoney', locale, { amount: '60' });
    const takeBack = card(organizerView(ended, LIST, OWNER, sum));
    assert.ok(shows(takeBack, t('payout.backIntro', locale, { amount: left })) && shows(takeBack, back));
    assert.ok(shows(takeBack, t('payout.backSoon', locale)));
    // While the round holds test XLM, the organizer is warned off publishing again; before a round and after it, not.
    const warning = t('payout.publishAgainWarning', locale);
    assert.ok(shows(card(organizerView(stateOf(round()), LIST, OWNER, sum)), warning) && shows(takeBack, warning));
    assert.ok(shows(card(organizerView(ended, LIST, null, null)), warning), 'the warning needs no wallet');
    assert.ok(!shows(ready, warning) && !shows(card(organizerView(stateOf(round({ ended: true, takenBack: BigInt(60) * XLM })), LIST, OWNER, sum)), warning));
    blocked(organizerView(ended, LIST, null, null), t('payout.organizerConnect', locale), 'take back, no wallet');
    blocked(organizerView(ended, LIST, LISTED, sum), t('payout.organizerOther', locale, { owner: short }), 'take back, another wallet');
    blocked(organizerView(stateOf(round({ ended: true, takenBack: BigInt(60) * XLM })), LIST, OWNER, sum), t('payout.roundNewNeedsPublish', locale), 'finished');

    // How the opening ended stays on the card after the round is open.
    const opened = card(organizerView(stateOf(round()), LIST, OWNER, sum), { outcome: { ok: true, hash: null, words: t('payout.opened', locale) } });
    assert.ok(shows(opened, t('payout.opened', locale)));
    const sending = card(organizerView(noRound, LIST, OWNER, sum), { busy: true, wait: { stage: 'sending', slow: false } });
    assert.ok(shows(sending, t('wallet.stepSending', locale)) && !shows(sending, open));
  }
});

test('the list card shows the list, its sum and its fingerprint, and offers changes only while no round is open', () => {
  const rows = [
    { id: 4, wallet: OWNER, stroops: '250000000' },
    { id: 7, wallet: LISTED, stroops: '525000000' },
  ];
  const facts = { count: 2, sum: '775000000', fingerprint: EXAMPLE_FINGERPRINT };
  for (const locale of LANGUAGES) {
    const card = (lock, more = {}) =>
      draw(createElement(ListCard, { locale, list: facts, rows, lock, putBack: null, mostLines: MAX_PAYOUT_LINES, busy: false, onChanged: NOTHING, ...more }));
    const open = card(null);
    wholesome(open, `${locale} list`);
    assert.ok(shows(open, t('payout.listIntro', locale)));
    assert.ok(shows(open, `${t('payout.countWallets', locale)} 2`));
    assert.ok(shows(open, `${t('payout.countSum', locale)} ${t('stellar.testMoney', locale, { amount: locale === 'tr' ? '77,5' : '77.5' })}`));
    assert.ok(open.includes(EXAMPLE_FINGERPRINT) && shows(open, t('payout.fingerprintHint', locale)));
    // Each wallet in full, with its share, in the list's own order.
    assert.ok(open.indexOf(OWNER) >= 0 && open.indexOf(OWNER) < open.indexOf(LISTED));
    assert.ok(shows(open, t('stellar.testMoney', locale, { amount: '25' })) && shows(open, t('stellar.testMoney', locale, { amount: locale === 'tr' ? '52,5' : '52.5' })));
    // Each share stands twice in the markup, and the stylesheet draws one of the two: in its own place on a wide
    // sheet, under its wallet on a narrow one, where the share's place is not drawn.
    const sharesUnder = [...open.matchAll(/<span class="payout-list-share-under">(.*?)<\/span>/gs)].map((match) => text(match[1]).trim());
    assert.deepEqual(sharesUnder, [t('stellar.testMoney', locale, { amount: '25' }), t('stellar.testMoney', locale, { amount: locale === 'tr' ? '52,5' : '52.5' })]);
    for (const key of ['payout.addWallet', 'payout.addWalletHint', 'payout.addShare', 'payout.addAction']) assert.ok(shows(open, t(key, locale)), key);
    assert.ok(shows(open, t('payout.listMost', locale, { most: '200' })));
    assert.ok(open.includes(`aria-label="${t('payout.removeLine', locale, { place: '2' })}"`));

    for (const [lock, key] of [['round-open', 'payout.listLockedOpen'], ['round-unknown', 'payout.listLockedUnknown']]) {
      const locked = card(lock);
      assert.ok(shows(locked, t(key, locale)), key);
      assert.ok(locked.includes(OWNER) && locked.includes(LISTED), 'the list still shows while it is locked');
      for (const word of ['payout.addAction', 'payout.remove']) assert.ok(!shows(locked, t(word, locale)), `${lock}: ${word}`);
    }

    // The round runs on another list than this one: Add and Remove stay, with the round's fingerprint to match.
    const differs = stateOf(round(), facts.fingerprint === EXAMPLE_FINGERPRINT ? 'ab'.repeat(32) : facts.fingerprint);
    assert.equal(listLock(differs), null);
    const putBack = card(listLock(differs), { list: { ...facts, fingerprint: 'ab'.repeat(32) }, putBack: roundListToPutBack(differs) });
    assert.ok(shows(putBack, t('payout.listPutBack', locale)) && putBack.includes(EXAMPLE_FINGERPRINT) && putBack.includes('ab'.repeat(32)));
    assert.ok(shows(putBack, t('payout.addAction', locale)) && putBack.includes(`aria-label="${t('payout.removeLine', locale, { place: '1' })}"`));
    for (const key of ['payout.listLockedOpen', 'payout.listLockedUnknown']) assert.ok(!shows(putBack, t(key, locale)), key);
    assert.ok(!shows(open, t('payout.listPutBack', locale)));

    // A full list rests its add form and says why; one line fewer, and the form is back. Remove stays either way.
    const many = (count) => Array.from({ length: count }, (_, at) => ({ id: at + 1, wallet: testAccount(at + 1).publicKey(), stroops: '10000000' }));
    const listOf = (count) => card(null, { list: { count, sum: String(count * 10_000_000), fingerprint: EXAMPLE_FINGERPRINT }, rows: many(count) });
    const full = listOf(MAX_PAYOUT_LINES);
    assert.ok(shows(full, t('payout.listFull', locale, { most: '200' })), `${locale}: a full list does not say so`);
    assert.ok(!shows(full, t('payout.addAction', locale)) && !shows(full, t('payout.addWallet', locale)), `${locale}: a full list still offers Add`);
    assert.ok(full.includes(`aria-label="${t('payout.removeLine', locale, { place: '1' })}"`));
    const oneLess = listOf(MAX_PAYOUT_LINES - 1);
    assert.ok(shows(oneLess, t('payout.addAction', locale)) && !shows(oneLess, t('payout.listFull', locale, { most: '200' })));
    // A locked full list says only why it is locked.
    assert.ok(!shows(card('round-open', { list: { count: 200, sum: '2000000000', fingerprint: EXAMPLE_FINGERPRINT }, rows: many(200) }), t('payout.listFull', locale, { most: '200' })));

    const emptied = card(null, { list: { count: 0, sum: '0', fingerprint: null }, rows: [] });
    assert.ok(shows(emptied, t('payout.fingerprintNone', locale)) && shows(emptied, t('payout.listEmptyTitle', locale)) && shows(emptied, t('payout.listEmptyText', locale)));
  }
  assert.equal(listLock(stateOf(round())), 'round-open');
});

test('the seal draws one dot for each character of a fingerprint, larger for a larger character, and the fold one line for each line', () => {
  const dots = (html) => [...html.matchAll(/<circle class="payout-seal-dot"[^>]*\sr="([0-9.]+)"/g)].map((match) => Number(match[1]));
  const sealed = draw(createElement(Seal, { fingerprint: EXAMPLE_FINGERPRINT }));
  const sizes = dots(sealed);
  assert.equal(sizes.length, 64);
  assert.ok(!/data-empty/.test(sealed));
  // Each dot follows its own character: the same character draws the same dot, and a larger character a larger one.
  const characters = [...EXAMPLE_FINGERPRINT].map((character) => Number.parseInt(character, 16));
  for (let one = 0; one < 64; one += 1) {
    for (let other = 0; other < 64; other += 1) {
      assert.equal(Math.sign(sizes[one] - sizes[other]), Math.sign(characters[one] - characters[other]), `dots ${String(one)} and ${String(other)}`);
    }
  }
  // The dots never touch: they stand 8 apart, and the largest is under 4 across its half.
  assert.ok(Math.max(...sizes) < 4 && Math.min(...sizes) > 0);
  // Another list is another seal; one changed character changes one dot.
  const changed = `${EXAMPLE_FINGERPRINT.slice(0, 63)}${EXAMPLE_FINGERPRINT.endsWith('0') ? '1' : '0'}`;
  const other = dots(draw(createElement(Seal, { fingerprint: changed })));
  assert.equal(other.filter((size, place) => size !== sizes[place]).length, 1);
  // No fingerprint (an empty list), or text that is not one: the empty seal, every dot the smallest.
  for (const none of [null, '', 'zz'.repeat(32), EXAMPLE_FINGERPRINT.slice(0, 62)]) {
    const empty = draw(createElement(Seal, { fingerprint: none }));
    assert.match(empty, /data-empty="yes"/);
    const emptySizes = dots(empty);
    assert.equal(emptySizes.length, 64);
    assert.ok(emptySizes.every((size) => size === emptySizes[0] && size <= Math.min(...sizes)));
  }
  // The seal and the fold are drawings of what the words beside them say: hidden from screen readers, and styled by no code.
  for (const html of [sealed, draw(createElement(FoldLines, { count: 3, toward: 'side' })), draw(createElement(FoldLines, { count: 3, toward: 'below' }))]) {
    assert.match(html, /^<svg[^>]*aria-hidden="true"/);
    assert.ok(!/\sstyle=/.test(html), 'a style was written by code');
  }
  for (const count of [1, 3, 200]) {
    assert.equal([...draw(createElement(FoldLines, { count, toward: 'side' })).matchAll(/<line\b/g)].length, count);
  }
});

/** Every `.js`, `.jsx`, `.ts` and `.tsx` file of the app's own under `folder`, without what is generated. */
function codeFiles(folder) {
  return readdirSync(path.join(projectRoot, folder), { withFileTypes: true }).flatMap((entry) => {
    const at = path.join(folder, entry.name);
    if (entry.isDirectory()) return at === path.join('lib', 'data', 'generated') ? [] : codeFiles(at);
    return /\.(?:js|jsx|ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [at] : [];
  });
}

test('every word the page looks up exists in both languages, and every word of the app’s own is used', () => {
  const sources = [...codeFiles('app'), ...codeFiles('lib')].map((file) => readFileSync(path.join(projectRoot, file), 'utf8'));
  const lookedUp = new Set();
  const written = new Set();
  for (const source of sources) {
    for (const match of source.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g)) lookedUp.add(match[1]);
    for (const match of source.matchAll(/['"]((?:payout|app|error|wallet|stellar|notes|print)\.[A-Za-z0-9]+)['"]/g)) written.add(match[1]);
  }
  assert.ok(lookedUp.size >= 100, 'almost no lookups were found, so nothing was measured');
  for (const locale of LANGUAGES) {
    assert.deepEqual([...lookedUp].filter((key) => !Object.hasOwn(MESSAGES[locale], key)).sort(), [], `${locale} lacks words the page looks up`);
  }
  // The app's own words, and the kit's start page words: none is left that no file uses.
  const own = Object.keys(MESSAGES.en).filter((key) => /^(?:payout|app|notes|print)\./.test(key));
  assert.ok(own.length >= 110);
  assert.deepEqual(own.filter((key) => !written.has(key) && key !== 'notes.headingFor').sort(), []);
  for (const gone of ['notes.headingYours', 'notes.empty', 'notes.older', 'wallet.sendTitle', 'wallet.sendTo', 'wallet.sendAction', 'wallet.sent', 'wallet.introStart']) {
    assert.ok(!Object.hasOwn(MESSAGES.en, gone) && !Object.hasOwn(MESSAGES.tr, gone), gone);
  }
});

test('the app’s own words are translated, keep their values, and use no word for how Stellar works inside', () => {
  const own = Object.keys(MESSAGES.en).filter((key) => /^(?:payout|app)\./.test(key) || /^error\.payout/.test(key));
  // A word begins and ends where no letter or digit touches it, Turkish letters included ("kanıtlıyor" holds no "TL").
  const inside = new RegExp(
    [
      String.raw`(?<![\p{L}\p{N}])(?:transactions?|hash(?:es)?|xdr|soroban|stroops?|lumens?|wasm|keypair|horizon|friendbot|rpc|merkle|tokens?|smart contracts?|ledgers?|index|audit\p{L}*|reviewed|verified|secure|safe(?:ly)?|usd|dollars?|euros?|tl|onaylı)(?![\p{L}\p{N}])`,
      String.raw`(?<![\p{L}\p{N}])(?:işlem|jeton|denetl|güvenli|lira)`,
      String.raw`[$€₺£]`,
    ].join('|'),
    'iu',
  );
  const values = (words) => [...words.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
  const same = [];
  for (const key of own) {
    for (const locale of LANGUAGES) {
      const words = MESSAGES[locale][key];
      assert.ok(typeof words === 'string' && words.trim().length > 0, `${locale} ${key} is missing`);
      assert.ok(!inside.test(words), `${locale} ${key}: ${words}`);
    }
    assert.deepEqual(values(MESSAGES.tr[key]), values(MESSAGES.en[key]), key);
    if (MESSAGES.tr[key] === MESSAGES.en[key]) same.push(key);
  }
  assert.deepEqual(same, [], 'these read the same in Turkish as in English');
  // The check above does catch what it is for.
  for (const caught of ['Your transaction was sent.', 'Bu işlem gönderildi.', 'A safe token.', '5 TL', 'Güvenli sözleşme']) assert.ok(inside.test(caught), caught);
  for (const fine of ['2. satır kendini kanıtlıyor', 'The safest way']) assert.ok(!inside.test(fine), fine);
  assert.ok(!inside.test('The round is open. Listed wallets can take their shares now.'));
  // Amounts read "test XLM", and the names are the app's own.
  assert.equal(MESSAGES.en['app.title'], 'Aid Payout');
  assert.equal(MESSAGES.tr['app.title'], 'Yardım Dağıtımı');
  assert.match(MESSAGES.en['stellar.testMoney'], /test XLM/);
  assert.match(MESSAGES.tr['stellar.testMoney'], /test XLM/);
});
