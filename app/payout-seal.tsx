/**
 * The page's signature: a list folds into one seal.
 *
 * {@link Seal} draws a list's fingerprint as 64 dots in a ring: one dot for
 * each of the fingerprint's 64 characters, row by row, and a larger dot for a
 * larger character (0 is the smallest, f the largest). So two lists that
 * differ in one line show two visibly different seals. An empty list has no
 * fingerprint: its seal is 64 of the smallest dots in a dashed ring.
 *
 * {@link FoldLines} draws one thin line from each line of a list to the one
 * point where the seal sits: to the side on a wide screen, below on a narrow
 * one (`globals.css` shows one of the two).
 *
 * Both are SVG shapes that take their places and sizes as attributes
 * (`AGENTS.md` rule 6a: no styling written by code at run time). Their colours
 * come from classes in `globals.css`. They draw what the words beside them
 * already say, so they are hidden from screen readers.
 */

import type { ReactNode } from 'react';

/** A fingerprint as the app writes it: 64 characters, each 0 to 9 or a to f. */
const FINGERPRINT = /^[0-9a-f]{64}$/;

/** The seal's dots stand in rows of this many. */
const DOTS_IN_A_ROW = 8;

/** A dot's size for each of the 16 characters, smallest first. */
const DOT_SIZES = Array.from({ length: 16 }, (_, character) => (1 + character * 0.17).toFixed(2));

/** Where the first dot's middle is, and how far apart the dots stand, in the drawing's own units (it is 100 wide). */
const FIRST_DOT = 22;
const DOT_STEP = 8;

export function Seal({ fingerprint }: { readonly fingerprint: string | null }) {
  const characters = fingerprint !== null && FINGERPRINT.test(fingerprint) ? [...fingerprint] : null;
  return (
    <svg aria-hidden="true" className="payout-seal" data-empty={characters === null ? 'yes' : undefined} viewBox="0 0 100 100">
      <circle className="payout-seal-ring" cx="50" cy="50" r="48" />
      <circle className="payout-seal-ring" cx="50" cy="50" r="44.5" />
      {Array.from({ length: DOTS_IN_A_ROW * DOTS_IN_A_ROW }, (_, place) => (
        <circle
          className="payout-seal-dot"
          cx={FIRST_DOT + (place % DOTS_IN_A_ROW) * DOT_STEP}
          cy={FIRST_DOT + Math.floor(place / DOTS_IN_A_ROW) * DOT_STEP}
          key={place}
          r={DOT_SIZES[characters === null ? 0 : Number.parseInt(characters[place], 16)]}
        />
      ))}
    </svg>
  );
}

export function FoldLines({ count, toward }: { readonly count: number; readonly toward: 'side' | 'below' }) {
  /** Each line's middle, as a part of 100 along the list's edge. */
  const middles = Array.from({ length: count }, (_, place) => (((place + 0.5) / count) * 100).toFixed(2));
  return (
    <svg aria-hidden="true" className="payout-fold-lines" data-toward={toward} preserveAspectRatio="none" viewBox="0 0 100 100">
      {middles.map((middle) =>
        toward === 'side' ? <line key={middle} x1="0" x2="100" y1={middle} y2="50" /> : <line key={middle} x1={middle} x2="50" y1="0" y2="100" />,
      )}
    </svg>
  );
}

/**
 * A seal with its name and the fingerprint in letters beside it. With no
 * fingerprint the seal is empty and only `children` say why.
 */
export function SealedFingerprint(props: { readonly fingerprint: string | null; readonly label: string; readonly children?: ReactNode }) {
  return (
    <div className="payout-fold-seal">
      <Seal fingerprint={props.fingerprint} />
      <div className="payout-value">
        <p className="payout-label">{props.label}</p>
        {props.fingerprint === null ? null : <p className="payout-code">{props.fingerprint}</p>}
        {props.children}
      </div>
    </div>
  );
}
