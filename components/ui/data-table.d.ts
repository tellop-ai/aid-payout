/**
 * What `data-table.jsx` takes, for screens written in TypeScript.
 *
 * The kit's pieces are JavaScript, and TypeScript cannot read this piece's
 * properties from its code. This file says what the piece takes that the
 * screens use: the entries, how each is shown, and its words. It describes the
 * piece and changes nothing in it; if the piece ever changes what it takes,
 * this file changes with it.
 */

import type { JSX, ReactNode } from 'react';

/** One way of showing an entry: read off the field `accessorKey`, with `header` above it. */
export type DataTableColumn<Entry> = {
  readonly accessorKey?: keyof Entry & string;
  /** A name of its own, for a definition that reads no field. */
  readonly id?: string;
  readonly header: string;
  /** What to draw for one entry; the field's own value when left out. */
  readonly cell?: (context: { readonly row: { readonly original: Entry } }) => ReactNode;
  readonly enableSorting?: boolean;
};

export declare function DataTable<Entry>(props: {
  /** Keep the same list between draws (`useMemo`), as the piece's own notes say. */
  readonly columns: readonly DataTableColumn<Entry>[];
  readonly data: readonly Entry[];
  readonly locale?: string;
  readonly pageSize?: number;
  readonly searchPlaceholder?: string;
  readonly emptyTitle?: string;
  readonly emptyDescription?: string;
  readonly className?: string;
}): JSX.Element;
