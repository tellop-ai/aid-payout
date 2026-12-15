'use client';

import { useId, useState } from 'react';
import type { FormEvent } from 'react';

import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { PAYOUT_LIMITS } from '../lib/stellar/payout.ts';

import { shortAddress, testXlmWords } from './payout-text.ts';
import { readDays } from './payout-view.ts';
import type { OrganizerView } from './payout-view.ts';
import { problemWords } from './stellar-problems.ts';
import { OutcomeLine, WaitButton } from './wallet-card.tsx';
import type { Outcome } from './wallet-card.tsx';
import type { ChangeWait } from './wallet-wait.ts';

/**
 * What the organizer's wallet does with the round: open it, and after its end
 * take back what nobody took. It only draws the state `organizerView` decided
 * (`payout-view.ts`); the page's area makes the calls.
 *
 * A button is on the page only while a press can go through. An empty list,
 * no wallet, another wallet than the organizer's and too little test XLM each
 * show their own words instead. Inside Tellop's preview no wallet can be
 * connected, so the card shows the kit's hint to open the app in the person's
 * own browser (`AGENTS.md` section 11).
 *
 * While the round holds test XLM, the card warns against publishing again: a
 * new publish makes a new contract, and no page could then ask the old one
 * for what is left in it.
 */

const DAYS_TO_START_WITH = '30';

export function OrganizerCard(props: {
  readonly locale: Locale;
  readonly view: OrganizerView;
  /** Whether the page is inside Tellop's preview, where no wallet can be connected. */
  readonly inPreview: boolean;
  /** Whether a change is underway anywhere on the page, so the buttons rest. */
  readonly busy: boolean;
  readonly wait: ChangeWait | null;
  readonly outcome: Outcome | null;
  /** Opens the round for this many days. */
  readonly onOpen: (days: number) => void;
  readonly onTakeBack: () => void;
}) {
  const { locale, view } = props;
  const ids = useId();
  const [days, setDays] = useState(DAYS_TO_START_WITH);
  const [daysProblem, setDaysProblem] = useState<string | null>(null);
  const limits = { fewest: String(PAYOUT_LIMITS.fewestDays), most: String(PAYOUT_LIMITS.mostDays) };

  if (view.kind === 'none') return null;

  const open = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (props.busy) return;
    const read = readDays(days);
    setDaysProblem(read === null ? t('payout.openDaysProblem', locale, limits) : null);
    if (read !== null) props.onOpen(read);
  };

  /** The organizer's wallet is not the one connected: say which wallet is needed, or where a wallet can be connected. */
  const walletWords = (block: 'connect' | 'other-wallet', owner: string) => {
    if (block === 'other-wallet') return t('payout.organizerOther', locale, { owner: shortAddress(owner) });
    return props.inPreview ? problemWords('open-in-browser', locale) : t('payout.organizerConnect', locale);
  };

  return (
    <Card className="payout-sheet">
      {view.kind === 'open' ? (
        <>
          <CardHeader>
            <h3 className="payout-heading">{t('payout.openTitle', locale)}</h3>
            {view.block === 'empty-list' ? null : (
              <CardDescription>{t('payout.openIntro', locale, { amount: testXlmWords(view.sum, locale) })}</CardDescription>
            )}
          </CardHeader>
          <CardContent className="payout-parts">
            {view.block === 'empty-list' ? <p className="payout-empty-line">{t('payout.openEmpty', locale)}</p> : null}
            {view.block === 'connect' || view.block === 'other-wallet' ? <p className="payout-notice">{walletWords(view.block, view.owner)}</p> : null}
            {view.block === 'not-enough-test-money' ? (
              <div className="payout-notice">
                <p>{problemWords('not-enough-test-money', locale)}</p>
                <p>{t('payout.openNeeds', locale, { amount: testXlmWords(view.sum, locale) })}</p>
              </div>
            ) : null}
            {view.block === null ? (
              <form className="payout-stack" noValidate onSubmit={open}>
                <Field data-invalid={daysProblem !== null}>
                  <FieldLabel htmlFor={`${ids}-days`}>{t('payout.openDays', locale)}</FieldLabel>
                  <Input
                    aria-invalid={daysProblem !== null}
                    autoComplete="off"
                    className="max-w-32"
                    disabled={props.wait !== null}
                    id={`${ids}-days`}
                    inputMode="numeric"
                    onChange={(event) => setDays(event.target.value)}
                    value={days}
                  />
                  <FieldDescription>{t('payout.openDaysHint', locale, limits)}</FieldDescription>
                  {daysProblem === null ? null : <FieldError>{daysProblem}</FieldError>}
                </Field>
                <WaitButton busy={props.busy} locale={locale} type="submit" wait={props.wait}>
                  {t('payout.openAction', locale)}
                </WaitButton>
              </form>
            ) : null}
            <OutcomeLine locale={locale} outcome={props.outcome} />
          </CardContent>
        </>
      ) : (
        <>
          <CardHeader>
            <h3 className="payout-heading">{t('payout.backTitle', locale)}</h3>
          </CardHeader>
          <CardContent className="payout-parts">
            {view.kind === 'waits-end' ? <p>{t('payout.backWaits', locale)}</p> : null}
            {view.kind === 'take-back' ? (
              <>
                <p>{t('payout.backIntro', locale, { amount: testXlmWords(view.left, locale) })}</p>
                <p className="payout-quiet">{t('payout.backSoon', locale)}</p>
                {view.block === null ? (
                  <WaitButton busy={props.busy} locale={locale} onClick={props.onTakeBack} wait={props.wait}>
                    {t('payout.backAction', locale)}
                  </WaitButton>
                ) : (
                  <p className="payout-notice">{walletWords(view.block, view.owner)}</p>
                )}
              </>
            ) : null}
            {view.kind === 'waits-end' || view.kind === 'take-back' ? <p className="payout-notice">{t('payout.publishAgainWarning', locale)}</p> : null}
            {view.kind === 'finished' ? <p>{t('payout.roundNewNeedsPublish', locale)}</p> : null}
            <OutcomeLine locale={locale} outcome={props.outcome} />
          </CardContent>
        </>
      )}
    </Card>
  );
}
