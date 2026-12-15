'use client';

import { ArrowUpRight, CircleCheck, CircleX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { Button, buttonVariants } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { connectWallet, freighterStatus, insideTellopPreview } from '../lib/stellar/freighter.ts';
import type { ConnectResult } from '../lib/stellar/freighter.ts';
import { fundWithTestMoney } from '../lib/stellar/friendbot.ts';
import { loadBalances } from '../lib/stellar/horizon.ts';
import { balanceToStroops, explorerTxUrl } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { testXlmWords } from './payout-text.ts';
import { problemWords } from './stellar-problems.ts';
import { waitView, watchChanges } from './wallet-wait.ts';
import type { ChangeWait } from './wallet-wait.ts';

/**
 * The page's one wallet: the kit's wallet card, without its send form.
 *
 * {@link useWallet} is the whole wallet flow (looking for Varial, connecting,
 * the network check, the wallet's test XLM, free test XLM). The page calls it
 * once and hands what it answers to {@link WalletCard}, which draws it, and to
 * the payout parts, which read `address` and `testMoney` from it. So there is
 * one wallet flow on the page, never a second.
 *
 * The rules it keeps (`AGENTS.md` section 11): inside Tellop's preview no
 * wallet can run, so the card shows the one-line hint and no connect button;
 * as the page loads, the only wallet call is `freighterStatus()`, which opens
 * no window; the wallet's test XLM is read only after the person connects it.
 *
 * {@link WaitButton} and {@link OutcomeLine} are the page's one button that
 * waits on Varial and its one line that says how a change ended; the payout
 * parts use them too.
 *
 * The card is one part of the sheet "Is my wallet on the list?"
 * (`payout-area.tsx`), above the wallet's own share: it draws no sheet of its
 * own, only its label and its lines. Its one sentence about connecting shows
 * until a wallet is connected.
 */

const VARIAL_SITE = 'https://varialwallet.com/';

/** The person's wallet, as far as the page has found out. */
export type WalletState =
  | { readonly kind: 'checking' }
  | { readonly kind: 'preview' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'ready'; readonly problem: StellarProblem | null }
  | { readonly kind: 'connecting' }
  | { readonly kind: 'wrong-network'; readonly address: string; readonly busy: boolean }
  | { readonly kind: 'connected'; readonly address: string };

/** The connected wallet's test XLM. */
export type BalanceState =
  | { readonly kind: 'reading' }
  | { readonly kind: 'not-funded' }
  | { readonly kind: 'funded'; readonly testMoney: string }
  | { readonly kind: 'problem'; readonly reason: StellarProblem };

/** How a change ended, in words. `hash` is set when it is, or may be, on the network. */
export type Outcome = { readonly ok: boolean; readonly words: string; readonly hash: string | null };

/** What {@link useWallet} answers: the wallet, and the presses the card offers. */
export type WalletHandle = {
  readonly wallet: WalletState;
  readonly balance: BalanceState;
  /** The connected wallet's address, or `null` unless a wallet is connected on the test network. */
  readonly address: string | null;
  /** The connected wallet's test XLM in its smallest unit: zero before its first test XLM, `null` while unknown. */
  readonly testMoney: bigint | null;
  readonly connectWait: ChangeWait | null;
  readonly fundingWait: ChangeWait | null;
  readonly fundingProblem: StellarProblem | null;
  readonly fundingOutcome: Outcome | null;
  /** Connects the wallet Varial has on now: the first time, and again after the person switched wallets there. */
  readonly connect: () => void;
  readonly getTestMoney: () => void;
  /** Reads the wallet's test XLM again, once, after a change went through. */
  readonly readBalanceAgain: () => void;
  readonly retryBalance: () => void;
};

function afterConnect(answer: ConnectResult): WalletState {
  if (answer.ok) return { kind: 'connected', address: answer.address };
  if (answer.reason === 'wrong-network') return { kind: 'wrong-network', address: answer.address, busy: false };
  if (answer.reason === 'wallet-missing') return { kind: 'missing' };
  if (answer.reason === 'open-in-browser') return { kind: 'preview' };
  return { kind: 'ready', problem: answer.reason };
}

function testMoneyOf(balance: BalanceState): bigint | null {
  if (balance.kind === 'not-funded') return BigInt(0);
  return balance.kind === 'funded' ? balanceToStroops(balance.testMoney) : null;
}

/** One button's wait (`wallet-wait.ts`): followed while the button is on the page, ended however its work ends. */
export function useWait() {
  const [wait, setWait] = useState<ChangeWait | null>(null);
  const [watch] = useState(() => watchChanges(setWait));
  useEffect(() => {
    watch.start();
    return watch.stop;
  }, [watch]);
  return { wait, run: watch.run };
}

/**
 * A button that waits: its own words at rest; while it works, a working mark
 * and the step in words, and under it the lines about Varial.
 */
export function WaitButton(props: {
  readonly wait: ChangeWait | null;
  readonly locale: Locale;
  /** Whether the button rests, as it does while anything on the page is underway. */
  readonly busy: boolean;
  readonly variant?: 'outline';
  readonly onClick?: () => void;
  readonly type?: 'submit';
  readonly children: ReactNode;
}) {
  const view = waitView(props.wait, props.locale);
  return (
    <div className="payout-wait">
      <Button disabled={props.busy} onClick={props.onClick} type={props.type} variant={props.variant}>
        {view.working ? (
          <Spinner
            aria-hidden="true"
            aria-label={undefined}
            className="motion-reduce:animate-none"
            data-icon="inline-start"
            role={undefined}
          />
        ) : null}
        {view.step ?? props.children}
      </Button>
      <div aria-atomic="false" role="status">
        {view.lines.map((line) => (
          <p className="payout-quiet" key={line}>
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}

/**
 * One line that says how something ended: a mark, then the words. Done is a
 * check and ink; refused is a cross and berry red. The mark only repeats what
 * the words and the colour say, so it is hidden from screen readers.
 */
export function ResultLine({ ok, children }: { readonly ok: boolean; readonly children: ReactNode }) {
  return ok ? (
    <p className="payout-done" role="status">
      <CircleCheck aria-hidden="true" className="size-4" />
      <span>{children}</span>
    </p>
  ) : (
    <p className="payout-refused" role="alert">
      <CircleX aria-hidden="true" className="size-4" />
      <span>{children}</span>
    </p>
  );
}

/** How a change ended: its words, and outside Tellop's preview a link to it on Stellar Expert. */
export function OutcomeLine({ outcome, locale }: { readonly outcome: Outcome | null; readonly locale: Locale }) {
  if (outcome === null) return null;
  const link = outcome.hash !== null && !insideTellopPreview() ? explorerTxUrl(outcome.hash) : null;
  return (
    <div className="payout-outcome">
      <ResultLine ok={outcome.ok}>{outcome.words}</ResultLine>
      {link === null ? null : (
        <a className="payout-link" href={link} rel="noopener noreferrer" target="_blank">
          {t('wallet.seeOnExplorer', locale)}
          <ArrowUpRight aria-hidden="true" className="size-4" />
        </a>
      )}
    </div>
  );
}

/** The page's wallet flow. `onBusy` is held while free test XLM is on its way, so other buttons rest. */
export function useWallet(locale: Locale, onBusy: (busy: boolean) => void): WalletHandle {
  const [wallet, setWallet] = useState<WalletState>({ kind: 'checking' });
  const [balance, setBalance] = useState<BalanceState>({ kind: 'reading' });
  const [fundingProblem, setFundingProblem] = useState<StellarProblem | null>(null);
  const [fundingOutcome, setFundingOutcome] = useState<Outcome | null>(null);
  const connectWait = useWait();
  const fundingWait = useWait();
  const balanceTurn = useRef(0);

  useEffect(() => {
    if (insideTellopPreview()) {
      setWallet({ kind: 'preview' });
      return undefined;
    }
    let wanted = true;
    void freighterStatus().then((status) => {
      if (wanted) setWallet(status.available ? { kind: 'ready', problem: null } : { kind: 'missing' });
    });
    return () => {
      wanted = false;
    };
  }, []);

  const readBalance = useCallback((address: string, keep: boolean) => {
    balanceTurn.current += 1;
    const turn = balanceTurn.current;
    if (!keep) setBalance({ kind: 'reading' });
    void loadBalances(address).then((answer) => {
      if (turn !== balanceTurn.current) return;
      if (!answer.ok) setBalance({ kind: 'problem', reason: answer.reason });
      else setBalance(answer.state === 'funded' ? { kind: 'funded', testMoney: answer.testMoney } : { kind: 'not-funded' });
    });
  }, []);

  const address = wallet.kind === 'connected' ? wallet.address : null;

  const connect = async () => {
    setWallet(wallet.kind === 'wrong-network' ? { ...wallet, busy: true } : { kind: 'connecting' });
    setFundingProblem(null);
    setFundingOutcome(null);
    const answer = await connectWait.run((onStage) => {
      onStage('connecting');
      return connectWallet();
    });
    const next = afterConnect(answer);
    setWallet(next);
    if (next.kind === 'connected') readBalance(next.address, false);
  };

  const getTestMoney = async () => {
    if (address === null) return;
    setFundingProblem(null);
    const answer = await fundingWait.run((onStage) => {
      onStage('funding');
      return fundWithTestMoney(address);
    }, onBusy);
    setFundingProblem(answer.ok ? null : answer.reason);
    if (!answer.ok) return;
    if (answer.state === 'funded') setFundingOutcome({ ok: true, hash: answer.hash, words: t('wallet.funded', locale) });
    readBalance(address, true);
  };

  return {
    wallet,
    balance,
    address,
    testMoney: address === null ? null : testMoneyOf(balance),
    connectWait: connectWait.wait,
    fundingWait: fundingWait.wait,
    fundingProblem,
    fundingOutcome,
    connect: () => void connect(),
    getTestMoney: () => void getTestMoney(),
    readBalanceAgain: () => {
      if (address !== null) readBalance(address, true);
    },
    retryBalance: () => {
      if (address !== null) readBalance(address, false);
    },
  };
}

/** The wallet card: every state of {@link useWallet}, in words. `busy` rests its buttons while a change is underway. */
export function WalletCard({ locale, wallet: handle, busy }: { readonly locale: Locale; readonly wallet: WalletHandle; readonly busy: boolean }) {
  const { wallet, balance } = handle;
  return (
    <section className="payout-part" data-stellar-wallet-panel="">
      <h3 className="payout-label">{t('wallet.title', locale)}</h3>
      {wallet.kind === 'connected' ? null : <p className="payout-quiet">{t('payout.walletIntro', locale)}</p>}

      {wallet.kind === 'checking' ? (
        <p className="payout-waiting" role="status">
          <Spinner aria-hidden="true" aria-label={undefined} className="motion-reduce:animate-none" role={undefined} />
          {t('wallet.checking', locale)}
        </p>
      ) : null}

      {wallet.kind === 'preview' ? <p className="payout-notice">{problemWords('open-in-browser', locale)}</p> : null}

      {wallet.kind === 'missing' ? (
        <div className="payout-stack">
          <p>{problemWords('wallet-missing', locale)}</p>
          {/* A link, drawn with the kit's outlined button look, so this state has one clear thing to press. */}
          <a className={`${buttonVariants({ variant: 'outline' })} payout-button-link`} href={VARIAL_SITE} rel="noopener noreferrer" target="_blank">
            {t('wallet.getFreighter', locale)}
            <ArrowUpRight aria-hidden="true" className="size-4" />
          </a>
        </div>
      ) : null}

      {wallet.kind === 'ready' || wallet.kind === 'connecting' ? (
        <div className="payout-stack">
          {wallet.kind === 'ready' && wallet.problem !== null ? <ResultLine ok={false}>{problemWords(wallet.problem, locale)}</ResultLine> : null}
          <WaitButton busy={wallet.kind === 'connecting' || busy} locale={locale} onClick={handle.connect} wait={handle.connectWait}>
            {t('wallet.connect', locale)}
          </WaitButton>
        </div>
      ) : null}

      {wallet.kind === 'wrong-network' ? (
        <div className="payout-stack">
          <dl className="payout-rows">
            <div className="payout-row">
              <dt>{t('wallet.address', locale)}</dt>
              <dd>
                <span className="payout-address">{wallet.address}</span>
              </dd>
            </div>
          </dl>
          <p className="payout-notice" role="alert">
            {t('wallet.wrongNetwork', locale)}
          </p>
          <WaitButton busy={wallet.busy || busy} locale={locale} onClick={handle.connect} variant="outline" wait={handle.connectWait}>
            {t('wallet.checkAgain', locale)}
          </WaitButton>
        </div>
      ) : null}

      {wallet.kind === 'connected' ? (
        <>
          <dl className="payout-rows">
            <div className="payout-row">
              <dt>{t('wallet.address', locale)}</dt>
              <dd>
                <span className="payout-address">{wallet.address}</span>
              </dd>
            </div>
            <div className="payout-row">
              <dt>{t('wallet.balance', locale)}</dt>
              <dd className="payout-row-figure">
                {handle.testMoney !== null ? testXlmWords(handle.testMoney, locale) : null}
                {balance.kind === 'reading' ? (
                  <span className="payout-quiet" role="status">
                    {t('wallet.balanceReading', locale)}
                  </span>
                ) : null}
              </dd>
            </div>
          </dl>

          <OutcomeLine locale={locale} outcome={handle.fundingOutcome} />

          {balance.kind === 'not-funded' ? (
            <div className="payout-stack">
              <p className="payout-notice">{problemWords('not-funded', locale)}</p>
              {handle.fundingProblem === null ? null : <ResultLine ok={false}>{problemWords(handle.fundingProblem, locale)}</ResultLine>}
              <WaitButton busy={busy} locale={locale} onClick={handle.getTestMoney} wait={handle.fundingWait}>
                {t('wallet.getTestMoney', locale)}
              </WaitButton>
            </div>
          ) : null}

          {balance.kind === 'problem' ? (
            <div className="payout-stack">
              <ResultLine ok={false}>{problemWords(balance.reason, locale)}</ResultLine>
              <Button onClick={handle.retryBalance} variant="outline">
                {t('wallet.tryAgain', locale)}
              </Button>
            </div>
          ) : null}

          <div className="payout-other-wallet">
            <WaitButton busy={busy} locale={locale} onClick={handle.connect} variant="outline" wait={handle.connectWait}>
              {t('payout.walletOther', locale)}
            </WaitButton>
            <p className="payout-quiet">{t('payout.walletOtherHint', locale)}</p>
          </div>
        </>
      ) : null}
    </section>
  );
}
