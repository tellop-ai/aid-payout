/**
 * One small example list, with its fingerprint and one proof worked out.
 *
 * It has two uses. A page can draw it to show what the app does before any
 * wallet is connected or any contract is published: it needs no network. And
 * it is the one example that the app and the contract both hold: the same
 * three lines, the same fingerprint and the same proof are written in the
 * contract's own test (`contracts/payout/src/test.rs`), which pays the second
 * line on exactly this text. `tests/payout-fingerprint.test.mjs` works the
 * fingerprint and the proof out again from the lines and compares them with
 * what is written here. So if the two sides ever fingerprinted a line
 * differently, a test would fail on one side.
 *
 * The three wallets are made up for the example. Nobody holds them, so never
 * open a round with this list.
 */

import type { ListLine } from './fingerprint.ts';

/** Three lines: 25, 40 and 12.5 test XLM, in the smallest unit of test XLM. */
export const EXAMPLE_LINES: readonly ListLine[] = Object.freeze([
  Object.freeze({ wallet: 'GDZDGYROA5MAUPF44GN3YLKPNEQCLYS66PIXFXDTAIFZJFR3XWZ3ROSY', stroops: BigInt('250000000') }),
  Object.freeze({ wallet: 'GBYJXB6N6JU4XJFO4XCHX7TGBQVVJ6WDJATVMTUDWBVHIH6AM4DWK2LD', stroops: BigInt('400000000') }),
  Object.freeze({ wallet: 'GCLYFY6FSWUGJIPROYIQ462WABBHF7TD3BAXULSEEBVNRI2E2H6TFT6I', stroops: BigInt('125000000') }),
]);

/** The whole example list as one fingerprint. */
export const EXAMPLE_FINGERPRINT = '4c48ec0362cd3f6e12b7f68fa8169c66b631ef5b111f1b0bc2d9c69b1bf7bb2f';

/** The second line's place in the list, counted from 0. */
export const EXAMPLE_PLACE = 1;

/**
 * The second line's proof, two steps: the first line's own fingerprint, then
 * the third line joined with an empty place.
 */
export const EXAMPLE_PROOF =
  'cc080928c519b5e47b127ff32b23d135032b23488b0ceffe82f2d1c50f0e74dc71642b24639c88de3b58cdc34eb726463365de7882eb8bde28336b306c90f808';
