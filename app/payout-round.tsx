'use client';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

import { RoundFigures } from './payout-figures.tsx';
import { CopyLine } from './payout-guide.tsx';
import { SealedFingerprint } from './payout-seal.tsx';
import { endWords, roundListToPutBack } from './payout-view.ts';
import type { ContractState } from './payout-view.ts';
import { problemWords } from './stellar-problems.ts';

/**
 * The round's card, for everyone: where the one round stands, in words and
 * figures. It only draws the state `contractState` decided (`payout-view.ts`).
 *
 * A contract that no longer answers (the test network was cleared, or its
 * record was archived after a long quiet spell) and a network that is away
 * are ordinary states here, shown in the kit's words.
 *
 * A round that is there shows its figures and its meter (`payout-figures.tsx`)
 * and, beside them, the seal of the list it was opened with
 * (`payout-seal.tsx`).
 *
 * "Check again" is on the card in every state but the first reading: the page
 * never asks on a timer, so a person who waits for the round to open, or for
 * a change that takes long, presses it instead of loading the page again.
 */
export function RoundCard(props: {
  readonly locale: Locale;
  readonly contract: ContractState;
  /** Whether the reader is the organizer: only they are told how to publish again. */
  readonly organizer: boolean;
  readonly testMoneyContract: string;
  /** Whether a change or a reading is underway, so "Check again" rests. */
  readonly busy: boolean;
  readonly onCheckAgain: () => void;
}) {
  const { locale, contract, organizer } = props;
  if (contract.kind === 'not-published') return null;
  const round = contract.kind === 'running' || contract.kind === 'ended' || contract.kind === 'finished' ? contract.round : null;
  const end = round === null ? null : endWords(round, locale);
  // While the round runs on another list than the kept one, no share can be taken. After its end nothing can be
  // taken anyway, so a changed list no longer matters. Said here to the organizer only, whose page holds the list
  // itself and offers Add and Remove to put it back. A visitor reads it on their own share, where the list's
  // fingerprint is as fresh as the answer about their line.
  const listDiffers = organizer && roundListToPutBack(contract) !== null;

  return (
    <Card className="payout-sheet">
      <CardHeader>
        <h2 className="payout-heading">{t('payout.roundTitle', locale)}</h2>
        <CardAction>
          {contract.kind === 'no-round' ? <Badge variant="outline">{t('payout.badgeWaiting', locale)}</Badge> : null}
          {/* Outlined in terracotta, not filled: a filled mark would read as a second button beside the view's one. */}
          {contract.kind === 'running' ? (
            <Badge className="payout-mark-open" variant="outline">
              {t('payout.badgeOpen', locale)}
            </Badge>
          ) : null}
          {contract.kind === 'ended' || contract.kind === 'finished' ? <Badge variant="secondary">{t('payout.badgeEnded', locale)}</Badge> : null}
        </CardAction>
      </CardHeader>
      <CardContent className="payout-parts">
        {contract.kind === 'reading' ? (
          <p className="payout-waiting" role="status">
            <Spinner aria-hidden="true" aria-label={undefined} className="motion-reduce:animate-none" role={undefined} />
            {t('payout.roundReading', locale)}
          </p>
        ) : null}

        {contract.kind === 'problem' ? <p className="payout-notice">{problemWords(contract.reason, locale)}</p> : null}

        {contract.kind === 'other-money' ? (
          <div className="payout-notice">
            <p>{t('payout.otherMoney', locale)}</p>
            {organizer ? (
              <>
                <p>{t('payout.otherMoneyFix', locale)}</p>
                <CopyLine locale={locale} value={props.testMoneyContract} />
              </>
            ) : null}
          </div>
        ) : null}

        {contract.kind === 'no-round' ? <p>{t('payout.roundNone', locale)}</p> : null}

        {round !== null && end !== null ? (
          <>
            <p className="payout-round-end">
              {contract.kind === 'running' ? t('payout.roundRunning', locale, end) : null}
              {contract.kind === 'ended' ? t('payout.roundEnded', locale, end) : null}
              {contract.kind === 'finished' ? t('payout.roundFinished', locale) : null}
            </p>
            <RoundFigures locale={locale} round={round} />
            <SealedFingerprint fingerprint={round.fingerprint} label={t('payout.roundSeal', locale)} />
          </>
        ) : null}

        {listDiffers ? (
          <div className="payout-notice" role="alert">
            <p>{t('payout.listDiffers', locale)}</p>
            <p>{t('payout.listDiffersFix', locale)}</p>
          </div>
        ) : null}

        {contract.kind === 'reading' ? null : (
          <Button className="self-start" disabled={props.busy} onClick={props.onCheckAgain} variant="outline">
            {t('wallet.checkAgain', locale)}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
