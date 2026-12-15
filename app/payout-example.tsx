import { Check, CircleCheck, CircleX } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardHeader } from '@/components/ui/card';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { EXAMPLE_FINGERPRINT, EXAMPLE_LINES, EXAMPLE_PLACE, EXAMPLE_PROOF } from '../lib/payout/example.ts';
import { proofLeadsTo } from '../lib/payout/fingerprint.ts';

import { RoundFigures } from './payout-figures.tsx';
import { FoldLines, Seal } from './payout-seal.tsx';
import { shortAddress, testXlmWords } from './payout-text.ts';

/**
 * The example view: the app in use, shown with no wallet, no published
 * contract and no network. It is what a person sees first, beside "Is my
 * wallet on the list?".
 *
 * Three made-up wallets (`lib/payout/example.ts`; nobody holds them) stand in
 * a list. The list folds into one seal: its fingerprint (`payout-seal.tsx`).
 * Under them a made-up round reads as a real one will: the second line has
 * taken its share, which is the line the contract's own test pays. Then the
 * second line is checked twice with the same proof, by the app's own code, as
 * this page is drawn: once as it is listed, which leads to the fingerprint,
 * and once asking for a larger share, which does not. The two results on
 * screen are worked out, not written down.
 *
 * Server code: it uses `lib/payout/fingerprint.ts`. It is marked as an example
 * in its heading, its badge and its note.
 */

/** What a wallet asking for more than its line holds would ask for: 50 test XLM instead of 40. */
const ASKED_INSTEAD = BigInt('500000000');

/** The example's round: the list's whole sum, with the second line's share taken and nothing else. */
const EXAMPLE_SUM = EXAMPLE_LINES.reduce((sum, line) => sum + line.stroops, BigInt(0));
const EXAMPLE_TAKEN = EXAMPLE_LINES[EXAMPLE_PLACE].stroops;
const EXAMPLE_ROUND = Object.freeze({ total: EXAMPLE_SUM, claimed: EXAMPLE_TAKEN, left: EXAMPLE_SUM - EXAMPLE_TAKEN, claims: 1, takenBack: BigInt(0) });

export function PayoutExample({ locale }: { readonly locale: Locale }) {
  const line = EXAMPLE_LINES[EXAMPLE_PLACE];
  const asListed = proofLeadsTo(EXAMPLE_FINGERPRINT, EXAMPLE_PLACE, line, EXAMPLE_PROOF);
  const changed = proofLeadsTo(EXAMPLE_FINGERPRINT, EXAMPLE_PLACE, { ...line, stroops: ASKED_INSTEAD }, EXAMPLE_PROOF);
  const lineNumber = String(EXAMPLE_PLACE + 1);

  const result = (leads: boolean) => (
    <p className="payout-result" data-leads={leads ? 'yes' : 'no'}>
      {leads ? <CircleCheck aria-hidden="true" className="size-4" /> : <CircleX aria-hidden="true" className="size-4" />}
      {leads ? t('payout.exampleLeads', locale) : t('payout.exampleFails', locale)}
    </p>
  );

  return (
    <section aria-labelledby="payout-example-title">
      <Card className="payout-sheet">
        <CardHeader>
          <h2 className="payout-heading" id="payout-example-title">
            {t('payout.exampleTitle', locale)}
          </h2>
          <CardDescription>{t('payout.exampleNote', locale)}</CardDescription>
          <CardAction>
            <Badge variant="outline">{t('payout.exampleBadge', locale)}</Badge>
          </CardAction>
        </CardHeader>
        <CardContent className="payout-parts">
          <div className="payout-fold-room">
            <div className="payout-fold">
              <ol className="payout-lines">
                {EXAMPLE_LINES.map((entry, index) => (
                  <li className="payout-line" key={entry.wallet}>
                    <span className="payout-line-place">{t('payout.exampleLine', locale, { place: String(index + 1) })}</span>
                    <span className="payout-line-wallet">
                      <span title={entry.wallet}>{shortAddress(entry.wallet)}</span>
                      {index === EXAMPLE_PLACE ? (
                        <span className="payout-taken-mark">
                          <Check aria-hidden="true" className="size-3.5" />
                          {t('payout.exampleTaken', locale)}
                        </span>
                      ) : null}
                    </span>
                    <span className="payout-line-share">{testXlmWords(entry.stroops, locale)}</span>
                  </li>
                ))}
              </ol>
              <FoldLines count={EXAMPLE_LINES.length} toward="side" />
              <FoldLines count={EXAMPLE_LINES.length} toward="below" />
              <Seal fingerprint={EXAMPLE_FINGERPRINT} />
            </div>
            <div className="payout-fold-name">
              <p className="payout-label">{t('payout.exampleFingerprintLabel', locale)}</p>
              <p className="payout-code">{EXAMPLE_FINGERPRINT}</p>
            </div>
          </div>

          <RoundFigures locale={locale} round={EXAMPLE_ROUND} />

          <div className="payout-checks">
            <div className="payout-check">
              <h3 className="payout-subheading">{t('payout.exampleProofTitle', locale, { place: lineNumber })}</h3>
              <p>{t('payout.exampleProofText', locale)}</p>
              {result(asListed)}
            </div>
            <div className="payout-check">
              <h3 className="payout-subheading">{t('payout.exampleChangedTitle', locale)}</h3>
              <p>
                {t('payout.exampleChangedText', locale, {
                  listed: testXlmWords(line.stroops, locale),
                  asked: testXlmWords(ASKED_INSTEAD, locale),
                })}
              </p>
              {result(changed)}
            </div>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
