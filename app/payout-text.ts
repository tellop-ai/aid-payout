/**
 * Two small pieces of text that every part of the page writes the same way:
 * a wallet address shortened for reading, and an amount of test XLM.
 *
 * Pure, with no network. It is its own file so that the server's parts and
 * the browser's parts can both use it.
 */

import { formatDecimal } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { formatTestMoney } from '../lib/stellar/network.ts';

/** A wallet address shortened for reading: its first and last four characters. */
export function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/** An amount in the smallest unit of test XLM, in words: "12.5 test XLM", "12,5 test XLM". */
export function testXlmWords(stroops: bigint, locale: Locale): string {
  return t('stellar.testMoney', locale, { amount: formatDecimal(formatTestMoney(stroops), locale) });
}
