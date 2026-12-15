'use client';

import { useCallback, useId, useMemo, useState } from 'react';
import type { FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { CountsLine } from '@/components/ui/counts-line';
import { DataTable } from '@/components/ui/data-table';
import type { DataTableColumn } from '@/components/ui/data-table';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { KeptRow, ListFacts } from '../lib/payout/list.ts';
import { isAccountAddress } from '../lib/stellar/network.ts';

import { amountProblemWords, readAmount } from './amount-text.ts';
import { addLine, removeLine } from './payout-requests.ts';
import type { KeptListAnswer, ListChange } from './payout-requests.ts';
import { SealedFingerprint } from './payout-seal.tsx';
import { testXlmWords } from './payout-text.ts';
import { problemWords } from './stellar-problems.ts';
import { ResultLine } from './wallet-card.tsx';

/**
 * The organizer's list: each line a wallet and its share of test XLM, with
 * the list's sum and its fingerprint. Only the organizer gets this card; a
 * visitor's page never receives the list.
 *
 * Lines are added and removed here, one request each (`payout-requests.ts`).
 * Each answer brings the whole list as it is kept after the change, so the
 * sum and the fingerprint on screen are always the kept list's own.
 *
 * Until the round is finished its list stays as it is (`lock`): a changed
 * list has another fingerprint, and then no listed wallet could take its
 * share. If the kept list is already another list while the round runs
 * (`putBack`), Add and Remove stay, with the round's fingerprint beside them,
 * so that the organizer can put the list back.
 *
 * A full list shows no form: every press of Add could only be refused.
 *
 * The list's fingerprint shows as letters and as its seal (`payout-seal.tsx`);
 * an empty list shows an empty seal. Add is the quieter filled button: the
 * page's one terracotta button is the wallet's or the round's.
 */

/** One line as the list shows it. */
type ListEntry = { readonly id: number; readonly place: number; readonly wallet: string; readonly share: string };

/** How the last change ended, in words. */
type Result = { readonly ok: boolean; readonly words: string };

export function ListCard(props: {
  readonly locale: Locale;
  readonly list: ListFacts;
  readonly rows: readonly KeptRow[];
  /** Why the list cannot change now, or `null` when it can. */
  readonly lock: 'round-open' | 'round-unknown' | null;
  /**
   * The fingerprint the round was opened with, while the round runs and this
   * list is no longer its list: the organizer changes the list until its own
   * fingerprint is this one again. `null` when nothing is to be put back.
   */
  readonly putBack: string | null;
  /** The most lines the list holds. */
  readonly mostLines: number;
  /** Whether a change is underway elsewhere on the page, so these buttons rest. */
  readonly busy: boolean;
  /** The list as it is kept after a change. */
  readonly onChanged: (list: KeptListAnswer) => void;
}) {
  const { locale, list, rows, lock } = props;
  const ids = useId();
  const [wallet, setWallet] = useState('');
  const [share, setShare] = useState('');
  const [walletProblem, setWalletProblem] = useState<string | null>(null);
  const [shareProblem, setShareProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const resting = saving || props.busy;
  const { onChanged, mostLines, putBack } = props;
  const most = String(mostLines);
  const full = list.count >= mostLines;

  /** Shows how a change ended; a confirmed one hands the kept list on. */
  const settle = useCallback(
    (answer: ListChange, doneWords: string): boolean => {
      if (!answer.ok) {
        setResult({ ok: false, words: t(answer.problemKey, locale, { most }) });
        return false;
      }
      setResult({ ok: true, words: doneWords });
      onChanged(answer.list);
      return true;
    },
    [locale, most, onChanged],
  );

  const remove = useCallback(
    async (id: number) => {
      setResult(null);
      setSaving(true);
      settle(await removeLine(id), t('payout.removed', locale));
      setSaving(false);
    },
    [locale, settle],
  );

  const add = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (resting) return;
    const address = wallet.trim();
    const typed = readAmount(share, locale);
    const walletWords = isAccountAddress(address) ? null : problemWords('invalid-address', locale);
    setWalletProblem(walletWords);
    setShareProblem(typed.ok ? null : amountProblemWords(typed.problem, locale));
    setResult(null);
    if (walletWords !== null || !typed.ok) return;
    setSaving(true);
    const added = settle(await addLine(address, typed.stroops), t('payout.added', locale));
    setSaving(false);
    if (!added) return;
    setWallet('');
    setShare('');
  };

  const entries = useMemo<ListEntry[]>(
    () => rows.map((row, index) => ({ id: row.id, place: index + 1, wallet: row.wallet, share: testXlmWords(BigInt(row.stroops), locale) })),
    [rows, locale],
  );

  const columns = useMemo<DataTableColumn<ListEntry>[]>(() => {
    const shown: DataTableColumn<ListEntry>[] = [
      { accessorKey: 'place', header: t('payout.lineLabel', locale) },
      {
        accessorKey: 'wallet',
        header: t('payout.walletLabel', locale),
        enableSorting: false,
        // On a narrow sheet the share's own place (the third) is not drawn, and the share stands here, under its wallet.
        cell: ({ row }) => (
          <span className="payout-list-wallet">
            <span className="payout-address">{row.original.wallet}</span>
            <span className="payout-list-share-under">{row.original.share}</span>
          </span>
        ),
      },
      { accessorKey: 'share', header: t('payout.shareLabel', locale), enableSorting: false },
    ];
    if (lock !== null) return shown;
    return [
      ...shown,
      {
        id: 'remove',
        header: t('payout.remove', locale),
        enableSorting: false,
        cell: ({ row }) => (
          <Button
            aria-label={t('payout.removeLine', locale, { place: String(row.original.place) })}
            disabled={resting}
            onClick={() => void remove(row.original.id)}
            size="sm"
            variant="outline"
          >
            {t('payout.remove', locale)}
          </Button>
        ),
      },
    ];
  }, [locale, lock, resting, remove]);

  return (
    <Card className="payout-sheet">
      <CardHeader>
        <h3 className="payout-heading">{t('payout.listTitle', locale)}</h3>
        <CardDescription>{t('payout.listIntro', locale)}</CardDescription>
      </CardHeader>
      <CardContent className="payout-parts">
        <div className="payout-list-facts">
          <CountsLine
            items={[
              { key: 'wallets', label: t('payout.countWallets', locale), value: String(list.count) },
              { key: 'sum', label: t('payout.countSum', locale), value: testXlmWords(BigInt(list.sum), locale) },
            ]}
          />
          <SealedFingerprint fingerprint={list.fingerprint} label={t('payout.fingerprintLabel', locale)}>
            <p className="payout-quiet">{list.fingerprint === null ? t('payout.fingerprintNone', locale) : t('payout.fingerprintHint', locale)}</p>
          </SealedFingerprint>
        </div>

        {lock === 'round-open' ? <p className="payout-notice">{t('payout.listLockedOpen', locale)}</p> : null}
        {lock === 'round-unknown' ? <p className="payout-notice">{t('payout.listLockedUnknown', locale)}</p> : null}

        {lock === null && putBack !== null ? (
          <div className="payout-notice">
            <p>{t('payout.listPutBack', locale)}</p>
            <p className="payout-code">{putBack}</p>
          </div>
        ) : null}

        {lock === null && full ? <p className="payout-notice">{t('payout.listFull', locale, { most })}</p> : null}

        {lock === null && !full ? (
          <form className="payout-add" noValidate onSubmit={add}>
            <Field data-invalid={walletProblem !== null}>
              <FieldLabel htmlFor={`${ids}-wallet`}>{t('payout.addWallet', locale)}</FieldLabel>
              <Input
                aria-invalid={walletProblem !== null}
                autoCapitalize="characters"
                autoComplete="off"
                disabled={saving}
                id={`${ids}-wallet`}
                onChange={(event) => setWallet(event.target.value)}
                spellCheck={false}
                value={wallet}
              />
              {/* The refusal says what the hint says, so only one of the two is drawn. */}
              {walletProblem === null ? <FieldDescription>{t('payout.addWalletHint', locale)}</FieldDescription> : <FieldError>{walletProblem}</FieldError>}
            </Field>
            <Field data-invalid={shareProblem !== null}>
              <FieldLabel htmlFor={`${ids}-share`}>{t('payout.addShare', locale)}</FieldLabel>
              <Input
                aria-invalid={shareProblem !== null}
                autoComplete="off"
                disabled={saving}
                id={`${ids}-share`}
                inputMode="decimal"
                onChange={(event) => setShare(event.target.value)}
                value={share}
              />
              {shareProblem === null ? null : <FieldError>{shareProblem}</FieldError>}
            </Field>
            <div className="payout-add-action">
              <Button disabled={resting} type="submit" variant="secondary">
                {saving ? t('payout.saving', locale) : t('payout.addAction', locale)}
              </Button>
              <p className="payout-quiet">{t('payout.listMost', locale, { most })}</p>
            </div>
          </form>
        ) : null}

        {result === null ? null : <ResultLine ok={result.ok}>{result.words}</ResultLine>}

        <DataTable
          columns={columns}
          data={entries}
          emptyDescription={t('payout.listEmptyText', locale)}
          emptyTitle={t('payout.listEmptyTitle', locale)}
          locale={locale}
          searchPlaceholder={t('payout.listSearch', locale)}
        />
      </CardContent>
    </Card>
  );
}
