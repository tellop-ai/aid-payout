'use client';

import { Copy } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

/**
 * What the page shows before the contract is published: the first sight in
 * Tellop's preview.
 *
 * Publishing asks for two values, and when a person gets this app from the
 * store either may arrive empty: some Tellops keep the test XLM's address and
 * some empty it. So the guide says in plain words what goes into each one if
 * it is empty, and shows the test XLM's address for copying. That address comes
 * from the kit's own constant, handed down by the server page: it is never
 * typed into this file.
 *
 * A visitor who is not the organizer only reads that nothing is published yet:
 * one slim sheet in the round's place, above the example.
 *
 * The organizer's guide stands in the organizer's part of the page. Its two
 * values are two numbered register lines, in the order Tellop's Stellar page
 * asks for them.
 */

/** An address in full, with a button that copies it. The address stays selectable when copying is not allowed. */
export function CopyLine({ value, locale }: { readonly value: string; readonly locale: Locale }) {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied('yes');
    } catch {
      setCopied('no');
    }
  };

  return (
    <div className="payout-copy">
      <span className="payout-code">{value}</span>
      <Button onClick={() => void copy()} size="sm" variant="outline">
        <Copy aria-hidden="true" data-icon="inline-start" />
        {t('payout.copy', locale)}
      </Button>
      <span className="payout-quiet" role="status">
        {copied === 'yes' ? t('payout.copied', locale) : null}
        {copied === 'no' ? t('payout.copyFailed', locale) : null}
      </span>
    </div>
  );
}

export function PublishGuide(props: {
  readonly locale: Locale;
  /** Whether the reader is the organizer: only they publish. */
  readonly organizer: boolean;
  /** The test XLM's address on the test network, from the kit's own constant. */
  readonly testMoneyContract: string;
  /** The connected wallet's address, to copy as the organizer's own, or `null`. */
  readonly connectedAddress: string | null;
}) {
  const { locale, connectedAddress } = props;

  if (!props.organizer) {
    return (
      <Card className="payout-sheet">
        <CardHeader>
          <h2 className="payout-heading">{t('payout.roundTitle', locale)}</h2>
          <CardDescription>{t('payout.notPublishedVisitor', locale)}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <Card className="payout-sheet">
      <CardHeader>
        <h3 className="payout-heading">{t('payout.guideTitle', locale)}</h3>
        <CardDescription>{t('payout.guideIntro', locale)}</CardDescription>
      </CardHeader>
      <CardContent className="payout-parts">
        <ol className="payout-steps payout-values">
          <li className="payout-step">
            <span aria-hidden="true" className="payout-step-number">
              1
            </span>
            <div className="payout-value">
              <p>{t('payout.guideOwner', locale)}</p>
              {connectedAddress === null ? (
                <p className="payout-quiet">{t('payout.guideOwnerHow', locale)}</p>
              ) : (
                <>
                  <p className="payout-quiet">{t('payout.guideOwnerConnected', locale)}</p>
                  <CopyLine locale={locale} value={connectedAddress} />
                </>
              )}
            </div>
          </li>
          <li className="payout-step">
            <span aria-hidden="true" className="payout-step-number">
              2
            </span>
            <div className="payout-value">
              <p>{t('payout.guideMoney', locale)}</p>
              <CopyLine locale={locale} value={props.testMoneyContract} />
            </div>
          </li>
        </ol>
        <p className="payout-quiet">{t('payout.guideList', locale)}</p>
      </CardContent>
    </Card>
  );
}
