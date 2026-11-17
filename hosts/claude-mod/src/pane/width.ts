// The pane's layout from the width the surface draws into: narrow stacks the tab row and its actions, wide puts them on
// one line. The Desktop's pane measured 73 columns in the prototype and the terminal's 112; the terminal only shows the
// pane from 144 columns of window.
import type { Viewport } from '../mod-api';

export type Layout = 'narrow' | 'wide';

/** From this many columns the pane is wide. */
export const WIDE_FROM = 100;

/** Without a viewport, narrow: the layout that fits everywhere. */
export function layoutOf(viewport: Viewport | undefined): Layout {
  return viewport !== undefined && viewport.columns >= WIDE_FROM ? 'wide' : 'narrow';
}
