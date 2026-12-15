import { Progress, ProgressLabel, ProgressValue } from '@/components/ui/progress';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { PayoutRound } from '../lib/stellar/payout.ts';

import { testXlmWords } from './payout-text.ts';
import { takenPercent } from './payout-view.ts';

/**
 * A round in figures: its sum, what was taken, what is left and how many
 * shares were taken, on one ruled line, and under them the meter of the part
 * that was taken. The meter's filled part is the page's one sky blue.
 *
 * The round's card draws the real round with it, and the example draws its
 * made-up round with it, so the example looks as the real page will.
 */
export function RoundFigures(props: {
  readonly locale: Locale;
  readonly round: Pick<PayoutRound, 'total' | 'claimed' | 'left' | 'claims' | 'takenBack'>;
}) {
  const { locale, round } = props;
  return (
    <div className="payout-round-figures">
      <dl className="payout-figures">
        <div className="payout-figure">
          <dt>{t('payout.figureTotal', locale)}</dt>
          <dd>{testXlmWords(round.total, locale)}</dd>
        </div>
        <div className="payout-figure">
          <dt>{t('payout.figureTaken', locale)}</dt>
          <dd>{testXlmWords(round.claimed, locale)}</dd>
        </div>
        <div className="payout-figure">
          <dt>{t('payout.figureLeft', locale)}</dt>
          <dd>{testXlmWords(round.left, locale)}</dd>
        </div>
        <div className="payout-figure">
          <dt>{t('payout.figureShares', locale)}</dt>
          <dd>{String(round.claims)}</dd>
        </div>
        {round.takenBack > BigInt(0) ? (
          <div className="payout-figure">
            <dt>{t('payout.figureTakenBack', locale)}</dt>
            <dd>{testXlmWords(round.takenBack, locale)}</dd>
          </div>
        ) : null}
      </dl>
      <Progress className="payout-meter" locale={locale} value={takenPercent(round)}>
        <ProgressLabel>{t('payout.progressLabel', locale)}</ProgressLabel>
        <ProgressValue />
      </Progress>
    </div>
  );
}
