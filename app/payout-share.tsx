'use client';

import { CircleCheck, CircleSlash } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

import { testXlmWords } from './payout-text.ts';
import type { ShareView } from './payout-view.ts';
import { problemWords } from './stellar-problems.ts';
import { OutcomeLine, WaitButton } from './wallet-card.tsx';
import type { Outcome } from './wallet-card.tsx';
import type { ChangeWait } from './wallet-wait.ts';

/**
 * The connected wallet's own share: whether the wallet is in the list, how
 * much its line holds, and the one button that takes it. It only draws the
 * state `shareView` decided (`payout-view.ts`).
 *
 * The button is on the page only while a press can go through: a share that
 * was taken, a round that is over, a wallet with no test XLM for the network's
 * small fee and a round with too little left each show their own words instead.
 *
 * Inside Tellop's preview no wallet can run, so "connect your wallet" would
 * name a button that is not there: the card shows the kit's one-line hint to
 * open the app in the person's own browser instead (`AGENTS.md` section 11).
 *
 * The card is the second part of the sheet "Is my wallet on the list?"
 * (`payout-area.tsx`), under the wallet: it draws no sheet of its own. Before
 * a wallet is connected it is an empty register line that says what will
 * stand there. "Not in the list" is the answer "no" to the sheet's question:
 * ink on a ruled line with a mark, never the empty line's dashed box. A share
 * that was taken carries the page's sky-blue mark.
 */
export function ShareCard(props: {
  readonly locale: Locale;
  readonly view: ShareView;
  /** How many lines the list has, for "line 2 of 3". */
  readonly listCount: number;
  /** Whether the page is inside Tellop's preview, where no wallet can be connected. */
  readonly inPreview: boolean;
  /** Whether a change is underway anywhere on the page, so the button rests. */
  readonly busy: boolean;
  readonly wait: ChangeWait | null;
  readonly outcome: Outcome | null;
  readonly onTake: () => void;
  readonly onLookAgain: () => void;
  readonly onCheckAgain: () => void;
}) {
  const { locale, view } = props;
  return (
    <section className="payout-part">
      <h3 className="payout-label">{t('payout.shareTitle', locale)}</h3>

      {view.kind === 'connect' ? (
        <p className="payout-empty-line">{props.inPreview ? problemWords('open-in-browser', locale) : t('payout.shareConnect', locale)}</p>
      ) : null}

      {view.kind === 'looking' ? (
        <p className="payout-waiting" role="status">
          <Spinner aria-hidden="true" aria-label={undefined} className="motion-reduce:animate-none" role={undefined} />
          {t('payout.shareLooking', locale)}
        </p>
      ) : null}

      {view.kind === 'unread' ? (
        <div className="payout-stack">
          <p>{t('payout.shareUnread', locale)}</p>
          <Button onClick={props.onLookAgain} variant="outline">
            {t('wallet.tryAgain', locale)}
          </Button>
        </div>
      ) : null}

      {view.kind === 'not-listed' ? (
        <p className="payout-answer-no">
          <CircleSlash aria-hidden="true" className="size-5" />
          <span>{t('payout.shareNotListed', locale)}</span>
        </p>
      ) : null}

      {view.kind === 'listed' ? (
        <>
          <div>
            <p className="payout-amount">{testXlmWords(view.stroops, locale)}</p>
            <p className="payout-quiet">{t('payout.shareLine', locale, { place: String(view.place + 1), count: String(props.listCount) })}</p>
          </div>

          {view.status === 'waits-publish' ? <p>{t('payout.shareWaitsPublish', locale)}</p> : null}
          {view.status === 'waits-round' ? <p>{t('payout.shareWaitsRound', locale)}</p> : null}
          {view.status === 'round-unknown' ? <p className="payout-quiet">{t('payout.shareRoundUnknown', locale)}</p> : null}
          {view.status === 'round-away' ? <p className="payout-notice">{t('payout.shareRoundAway', locale)}</p> : null}
          {view.status === 'list-differs' ? <p className="payout-notice">{t('payout.listDiffers', locale)}</p> : null}
          {view.status === 'round-over' ? <p className="payout-notice">{t('payout.refusal905', locale)}</p> : null}
          {view.status === 'checking' ? (
            <p className="payout-waiting" role="status">
              <Spinner aria-hidden="true" aria-label={undefined} className="motion-reduce:animate-none" role={undefined} />
              {t('payout.shareChecking', locale)}
            </p>
          ) : null}
          {view.status === 'check-failed' && view.problem !== null ? (
            <div className="payout-stack">
              <p>{problemWords(view.problem, locale)}</p>
              <Button disabled={props.busy} onClick={props.onCheckAgain} variant="outline">
                {t('wallet.tryAgain', locale)}
              </Button>
            </div>
          ) : null}
          {view.status === 'taken' ? (
            <p className="payout-taken">
              <CircleCheck aria-hidden="true" className="size-5" />
              {t('payout.shareTaken', locale)}
            </p>
          ) : null}
          {view.status === 'missed' ? <p className="payout-notice">{t('payout.shareMissed', locale)}</p> : null}
          {/* The wallet's part, just above, already says this in a notice with its button: here it is a quiet line. */}
          {view.status === 'needs-test-money' ? <p className="payout-quiet">{problemWords('not-funded', locale)}</p> : null}
          {view.status === 'not-enough-left' ? <p className="payout-notice">{t('payout.refusal908', locale)}</p> : null}
          {view.status === 'can-take' ? (
            <WaitButton busy={props.busy} locale={locale} onClick={props.onTake} wait={props.wait}>
              {t('payout.shareTake', locale)}
            </WaitButton>
          ) : null}
        </>
      ) : null}

      <OutcomeLine locale={locale} outcome={props.outcome} />
    </section>
  );
}
