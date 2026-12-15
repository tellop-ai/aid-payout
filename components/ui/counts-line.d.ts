/**
 * What `counts-line.jsx` takes, for screens written in TypeScript: counts that
 * are already worked out, each with its label in the app's words. It describes
 * the piece and changes nothing in it.
 */

import type { ComponentProps, JSX, ReactNode } from 'react';

export declare function CountsLine(
  props: Omit<ComponentProps<'dl'>, 'children'> & {
    readonly items?: readonly { readonly key?: string; readonly label: string; readonly value: ReactNode }[];
  },
): JSX.Element;
