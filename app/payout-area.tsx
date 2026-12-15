'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { KeptRow, ListFacts } from '../lib/payout/list.ts';
import { claimShare, openRound, readPayout, readShareTaken, takeBack } from '../lib/stellar/payout.ts';
import type { PayoutChange, PayoutReading } from '../lib/stellar/payout.ts';

import { PublishGuide } from './payout-guide.tsx';
import { ListCard } from './payout-list.tsx';
import { openOnKeptList, sameList } from './payout-open.ts';
import { OrganizerCard } from './payout-organizer.tsx';
import { lookUpShare, readList } from './payout-requests.ts';
import type { KeptListAnswer } from './payout-requests.ts';
import { RoundCard } from './payout-round.tsx';
import { ShareCard } from './payout-share.tsx';
import { testXlmWords } from './payout-text.ts';
import { contractState, listLock, organizerView, refusalWords, roundListToPutBack, shareView } from './payout-view.ts';
import type { ShareLookup, TakenState } from './payout-view.ts';
import { WalletCard, useWait, useWallet } from './wallet-card.tsx';
import type { Outcome } from './wallet-card.tsx';

/**
 * The working part of the page: it finds things out and makes the calls; the
 * cards beside it only draw. What each card shows is decided in
 * `payout-view.ts`.
 *
 * What is asked, and when (`AGENTS.md` rule 3):
 *  - As the page loads, the only network question is the published contract's
 *    own reading (`readPayout`, one read, shared by React's two mounts while
 *    the app is built). Looking for Varial only asks the browser.
 *  - Once a wallet is connected: its line from the app's own list, and, when a
 *    round is there, whether that line's share was taken (one read). That
 *    answer also carries the list's count, sum and fingerprint as kept at that
 *    moment: a visitor's page, opened before the organizer finished the list,
 *    then compares the round with the list the proof was made from, and the
 *    organizer's page reads its rows again when they are no longer the kept
 *    ones (a second window changed the list).
 *  - Right before the round is opened: the kept list once more
 *    (`payout-open.ts`), so a round never opens on a list that has changed.
 *  - After a change went through, the contract refused it, or its result is
 *    not known yet: the round once more. Never on a timer; the person presses
 *    "Check again" on the round's card, which also looks the wallet's line up
 *    again.
 *
 * `contractId` is the published contract's address, or `null` before the
 * organizer publishes it. `rows` is the whole list for the organizer, and
 * `null` for everyone else: a visitor's page never receives the list.
 *
 * It also lays the page out, because its own pieces stand on the first
 * screen. The parts that only hold words arrive ready from `payout-page.tsx`
 * (`opening`, `example`, `explanation`) and are set down as they are:
 *  - the first screen, two columns on a wide window: the opening and "Is my
 *    wallet on the list?" (the wallet and the wallet's own share, one sheet);
 *    beside them the round's place, which holds the example until the
 *    contract is published, then the round and the organizer's action on it;
 *  - the organizer's part: what to give before publishing, and the list;
 *  - the explanation: before the organizer's part until the contract is
 *    published, after it from then on.
 */

const UNEXPECTED: PayoutReading = Object.freeze({ ok: false, reason: 'unexpected-answer' });

/** The round's reading underway for each published contract, so that one read serves every mount. */
const roundReadings = new Map<string, Promise<PayoutReading>>();

function readRoundShared(contractId: string): Promise<PayoutReading> {
  const underway = roundReadings.get(contractId);
  if (underway !== undefined) return underway;
  const reading = readPayout(contractId)
    .catch(() => UNEXPECTED)
    .then((answer) => {
      roundReadings.delete(contractId);
      return answer;
    });
  roundReadings.set(contractId, reading);
  return reading;
}

/** How a change ended, in words: `done` when it went through, the refusal's own words otherwise. */
function outcomeOf(answer: PayoutChange, done: string, locale: Locale): Outcome {
  return answer.ok ? { ok: true, hash: answer.hash, words: done } : { ok: false, hash: answer.hash, words: refusalWords(answer, locale) };
}

export function PayoutArea(props: {
  readonly locale: Locale;
  readonly contractId: string | null;
  /** The test XLM's address on the test network, from the kit's own constant. */
  readonly testMoneyContract: string;
  /** Whether the reader is the organizer: the app's owner, or a helper. */
  readonly organizer: boolean;
  readonly list: ListFacts;
  readonly rows: readonly KeptRow[] | null;
  readonly mostLines: number;
  /** The name and what the app is: the top of the first screen. */
  readonly opening?: ReactNode;
  /** The example view, for the round's place until the contract is published; nothing afterwards. */
  readonly example?: ReactNode;
  /** "How it works". */
  readonly explanation?: ReactNode;
}) {
  const { locale, contractId, testMoneyContract, organizer } = props;
  const [kept, setKept] = useState<{ readonly facts: ListFacts; readonly rows: readonly KeptRow[] | null }>({ facts: props.list, rows: props.rows });
  const [reading, setReading] = useState<PayoutReading | null>(null);
  const [readingAgain, setReadingAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lookup, setLookup] = useState<ShareLookup | null>(null);
  const [lookupTurn, setLookupTurn] = useState(0);
  const [taken, setTaken] = useState<TakenState | null>(null);
  const [takenTurn, setTakenTurn] = useState(0);
  const [shareOutcome, setShareOutcome] = useState<Outcome | null>(null);
  const [organizerOutcome, setOrganizerOutcome] = useState<Outcome | null>(null);
  const wallet = useWallet(locale, setBusy);
  const shareWait = useWait();
  const organizerWait = useWait();
  const roundTurn = useRef(0);
  /** The list's facts as this page shows them now, for the answers that arrive later. */
  const shownFacts = useRef(kept.facts);
  useEffect(() => {
    shownFacts.current = kept.facts;
  }, [kept.facts]);

  /** Reads the round; `keep` leaves the last answer on screen meanwhile (after a change, or "Check again"). */
  const readRound = useCallback(
    (keep: boolean) => {
      if (contractId === null) return;
      roundTurn.current += 1;
      const turn = roundTurn.current;
      if (!keep) setReading(null);
      setReadingAgain(keep);
      void readRoundShared(contractId).then((answer) => {
        if (turn !== roundTurn.current) return;
        setReading(answer);
        setReadingAgain(false);
      });
    },
    [contractId],
  );

  useEffect(() => {
    readRound(false);
  }, [readRound]);

  const { address } = wallet;
  const { fingerprint } = kept.facts;
  const contract = contractState(contractId, reading, testMoneyContract, fingerprint);

  // Once a wallet is connected: its own line from the app's list. Asked again when the organizer changes the list.
  useEffect(() => {
    setShareOutcome(null);
    if (address === null) {
      setLookup(null);
      return undefined;
    }
    let wanted = true;
    setLookup({ kind: 'looking' });
    void lookUpShare(address).then((answer) => {
      if (!wanted) return;
      setLookup(answer.lookup);
      const { facts } = answer;
      if (facts === null) return;
      // A visitor's page takes the list's facts as they are now. The organizer's page shows the rows too,
      // so when the kept list is no longer the one it shows, it reads the whole list again.
      if (!organizer) setKept({ facts, rows: null });
      else if (!sameList(shownFacts.current, facts)) {
        void readList().then((list) => {
          if (wanted && list !== null) setKept(list);
        });
      }
    });
    return () => {
      wanted = false;
    };
  }, [address, lookupTurn, organizer]);

  // Once the wallet's line and the round are both known: whether that line's share was taken.
  const place = lookup?.kind === 'listed' ? lookup.place : null;
  const roundKnown = (contract.kind === 'running' || contract.kind === 'ended' || contract.kind === 'finished') && contract.listMatches;
  useEffect(() => {
    if (contractId === null || place === null || !roundKnown) {
      setTaken(null);
      return undefined;
    }
    let wanted = true;
    setTaken({ kind: 'reading' });
    void readShareTaken(contractId, place).then((answer) => {
      if (wanted) setTaken(answer.ok ? { kind: 'known', taken: answer.taken } : { kind: 'problem', reason: answer.reason });
    });
    return () => {
      wanted = false;
    };
  }, [contractId, place, roundKnown, takenTurn]);

  /** The kept list as it is after a change, here or in another window; the wallet's line is looked up again. */
  const listChanged = useCallback((list: KeptListAnswer) => {
    setKept(list);
    setLookupTurn((turn) => turn + 1);
  }, []);

  const inPreview = wallet.wallet.kind === 'preview';
  const share = shareView(address, lookup, contract, taken, wallet.testMoney);
  const organizerActions = organizerView(contract, kept.facts, address, wallet.testMoney);

  /**
   * After a change: the round once more when it went through, when the contract said no, or when its result is
   * not known yet (it may still go through); and the wallet's test XLM when it went through.
   */
  const readAgainAfter = (answer: PayoutChange) => {
    if (answer.ok || answer.reason === 'call-refused' || answer.reason === 'still-pending') readRound(true);
    if (answer.ok) wallet.readBalanceAgain();
  };

  /** "Check again" on the round's card: the round, the wallet's line and whether its share was taken, once each. */
  const checkAgain = () => {
    readRound(contract.kind !== 'problem');
    setLookupTurn((turn) => turn + 1);
    setTakenTurn((turn) => turn + 1);
  };

  const takeShare = async () => {
    if (contractId === null || address === null || share.kind !== 'listed' || share.status !== 'can-take') return;
    const { place: line, stroops, proof } = share;
    setShareOutcome(null);
    const answer = await shareWait.run((onStage) => claimShare(contractId, address, line, stroops, proof, onStage), setBusy);
    setShareOutcome(outcomeOf(answer, t('payout.shareTook', locale, { amount: testXlmWords(stroops, locale) }), locale));
    if (answer.ok) setTaken({ kind: 'known', taken: true });
    else if (answer.reason === 'call-refused') setTakenTurn((turn) => turn + 1);
    readAgainAfter(answer);
  };

  const open = async (days: number) => {
    if (contractId === null || address === null) return;
    if (organizerActions.kind !== 'open' || organizerActions.block !== null) return;
    setOrganizerOutcome(null);
    // The round opens on the list as it is kept now, and only when that is still the list shown here.
    const attempt = await organizerWait.run((onStage) => {
      onStage('preparing');
      return openOnKeptList(kept.facts, readList, (listFingerprint, sum) => openRound(contractId, address, listFingerprint, days, sum, onStage));
    }, setBusy);
    if (attempt.kind === 'list-unread') {
      setOrganizerOutcome({ ok: false, hash: null, words: t('payout.openListUnread', locale) });
      return;
    }
    if (attempt.kind === 'list-changed') {
      listChanged(attempt.list);
      setOrganizerOutcome({ ok: false, hash: null, words: t('payout.openListChanged', locale) });
      return;
    }
    setOrganizerOutcome(outcomeOf(attempt.answer, t('payout.opened', locale), locale));
    readAgainAfter(attempt.answer);
  };

  const takeBackLeft = async () => {
    if (contractId === null || address === null) return;
    if (organizerActions.kind !== 'take-back' || organizerActions.block !== null) return;
    const { left } = organizerActions;
    setOrganizerOutcome(null);
    const answer = await organizerWait.run((onStage) => takeBack(contractId, address, onStage), setBusy);
    setOrganizerOutcome(outcomeOf(answer, t('payout.tookBack', locale, { amount: testXlmWords(left, locale) }), locale));
    readAgainAfter(answer);
  };

  const notPublished = contract.kind === 'not-published';
  /** Before publishing: the values to give for the organizer, one sentence for everyone else. */
  const guide = notPublished ? (
    <PublishGuide connectedAddress={address} locale={locale} organizer={organizer} testMoneyContract={testMoneyContract} />
  ) : null;

  return (
    <div className="payout-work">
      {/*
        Before publishing nobody can take a share, so on a narrow window (one column) the example comes right after
        the opening and this sheet after it: `globals.css` reads `data-published` for that. Two columns stay as written.
      */}
      <div className="payout-first" data-published={notPublished ? 'no' : 'yes'}>
        <div className="payout-column">
          {props.opening}
          <section aria-labelledby="payout-check-title" className="payout-check-sheet">
            <Card className="payout-sheet">
              <CardHeader>
                <h2 className="payout-heading" id="payout-check-title">
                  {t('payout.checkTitle', locale)}
                </h2>
                <CardDescription>{t('payout.shareOnce', locale)}</CardDescription>
              </CardHeader>
              <CardContent className="payout-parts">
                <WalletCard busy={busy} locale={locale} wallet={wallet} />
                <ShareCard
                  busy={busy}
                  inPreview={inPreview}
                  listCount={kept.facts.count}
                  locale={locale}
                  onCheckAgain={() => setTakenTurn((turn) => turn + 1)}
                  onLookAgain={() => setLookupTurn((turn) => turn + 1)}
                  onTake={() => void takeShare()}
                  outcome={shareOutcome}
                  view={share}
                  wait={shareWait.wait}
                />
              </CardContent>
            </Card>
          </section>
        </div>
        <div className="payout-column">
          {notPublished ? (
            <>
              {organizer ? null : guide}
              {props.example}
            </>
          ) : (
            <RoundCard
              busy={busy || readingAgain}
              contract={contract}
              locale={locale}
              onCheckAgain={checkAgain}
              organizer={organizer}
              testMoneyContract={testMoneyContract}
            />
          )}
          {organizer ? (
            <OrganizerCard
              busy={busy}
              inPreview={inPreview}
              locale={locale}
              onOpen={(days) => void open(days)}
              onTakeBack={() => void takeBackLeft()}
              outcome={organizerOutcome}
              view={organizerActions}
              wait={organizerWait.wait}
            />
          ) : null}
        </div>
      </div>

      {notPublished ? props.explanation : null}

      {organizer ? (
        <section aria-labelledby="payout-organizer-title" className="payout-organizer">
          <h2 className="payout-heading" id="payout-organizer-title">
            {t('payout.organizerTitle', locale)}
          </h2>
          {guide}
          {kept.rows !== null ? (
            <ListCard
              busy={busy}
              list={kept.facts}
              locale={locale}
              lock={listLock(contract)}
              mostLines={props.mostLines}
              onChanged={listChanged}
              putBack={roundListToPutBack(contract)}
              rows={kept.rows}
            />
          ) : null}
        </section>
      ) : null}

      {notPublished ? null : props.explanation}
    </div>
  );
}
