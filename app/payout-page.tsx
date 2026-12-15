import { BACK_TO_OWNER } from '../lib/data/person.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { KeptRow, ListFacts } from '../lib/payout/list.ts';

import { PayoutArea } from './payout-area.tsx';
import { PayoutExample } from './payout-example.tsx';

/**
 * What the first page shows, and in which order. `page.tsx` reads; this file
 * writes the parts that only hold words and hands them to the working part
 * (`payout-area.tsx`), which lays the page out around its own pieces. It is a
 * server component: the example works its two checks out on the server, with
 * no network.
 *
 * The page, from the top:
 *  - a slim strip that says, before anything else, that this is Stellar's
 *    test network and that test XLM has no real value;
 *  - the first screen: the name and what the app is, with "Is my wallet on
 *    the list?" under them, and beside them the round's place. Before the
 *    contract is published the round's place holds the example
 *    (`payout-example.tsx`), so the first sight shows the app in use;
 *  - "How it works" in four lines, with what the app shows about Stellar;
 *  - the organizer's part.
 *
 * Once it is published the page is for daily use, so the organizer's part
 * comes before "How it works" (`AGENTS.md` rule 6d: daily work stays at the
 * top). The example goes: the real round is there to look at.
 *
 * The look is in `globals.css` ("The Aid Payout page"): a paper register on
 * warm sand.
 */

/** "How it works": each step's title and its sentence, by message key. */
const STEPS = [
  ['payout.step1Title', 'payout.step1Text'],
  ['payout.step2Title', 'payout.step2Text'],
  ['payout.step3Title', 'payout.step3Text'],
  ['payout.step4Title', 'payout.step4Text'],
] as const;

export function PayoutPage(props: {
  readonly locale: Locale;
  /** The published contract's address, or `null` before the organizer publishes it. */
  readonly contractId: string | null;
  /** The test XLM's address on the test network, from the kit's own constant. */
  readonly testMoneyContract: string;
  /** Whether the reader is the organizer: the app's owner, or a helper. */
  readonly organizer: boolean;
  /** Whether the app's owner is looking at the app as a Viewer, and so needs the way back. */
  readonly lookingAsViewer: boolean;
  readonly list: ListFacts;
  /** The whole list for the organizer, `null` for everyone else. */
  readonly rows: readonly KeptRow[] | null;
  readonly mostLines: number;
}) {
  const { locale, contractId } = props;
  const published = contractId !== null;

  const opening = (
    <header className="payout-opening">
      <h1 className="payout-title">{t('app.title', locale)}</h1>
      <p className="payout-lead">{t('app.tagline', locale)}</p>
    </header>
  );

  const howItWorks = (
    <section aria-labelledby="payout-how-title" className="payout-how">
      <div className="payout-how-lead">
        <h2 className="payout-heading" id="payout-how-title">
          {t('payout.howTitle', locale)}
        </h2>
        <p>{t('payout.stellarAbility', locale)}</p>
      </div>
      <ol className="payout-steps">
        {STEPS.map(([title, text], index) => (
          <li className="payout-step" key={title}>
            <span aria-hidden="true" className="payout-step-number">
              {String(index + 1)}
            </span>
            <h3 className="payout-subheading">{t(title, locale)}</h3>
            <p>{t(text, locale)}</p>
          </li>
        ))}
      </ol>
    </section>
  );

  return (
    <>
      <div className="payout-strip">
        <p className="payout-strip-words">
          <strong>{t('stellar.testNetwork', locale)}</strong>
          <span>{t('stellar.testMoneyApp', locale)}</span>
        </p>
      </div>
      <div className="payout-shell">
        {props.lookingAsViewer ? (
          <a className="payout-link self-start" href={BACK_TO_OWNER}>
            {t('payout.backToOwner', locale)}
          </a>
        ) : null}
        <PayoutArea
          contractId={contractId}
          example={published ? null : <PayoutExample locale={locale} />}
          explanation={howItWorks}
          list={props.list}
          locale={locale}
          mostLines={props.mostLines}
          opening={opening}
          organizer={props.organizer}
          rows={props.rows}
          testMoneyContract={props.testMoneyContract}
        />
      </div>
    </>
  );
}
