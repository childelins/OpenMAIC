'use client';

import { useCallback, useSyncExternalStore } from 'react';

/**
 * Subscribe to a CSS media query.
 *
 * `useSyncExternalStore` rather than `useState` + `useEffect` on purpose. The
 * server has no `matchMedia`, so a `useState` version has to pick a default and
 * correct it after mount — which paints the wrong layout first, and for the
 * classroom that is the whole screen. Here the server snapshot is a declared
 * value and React re-reads the client one during hydration, so the first paint
 * is already correct.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const mediaQueryList = window.matchMedia(query);
      mediaQueryList.addEventListener('change', onStoreChange);
      return () => mediaQueryList.removeEventListener('change', onStoreChange);
    },
    [query],
  );

  const getSnapshot = useCallback(() => window.matchMedia(query).matches, [query]);

  // Landscape. The web classroom is landscape-first, and `false` is also the
  // arrangement every desktop visitor gets, so a hydration that never runs the
  // client snapshot degrades to the existing layout rather than to no layout.
  const getServerSnapshot = useCallback(() => false, []);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/**
 * True on a portrait-shaped viewport.
 *
 * Orientation, not width, because that is what the classroom actually runs out
 * of: the three-column layout spends 220px on the scene rail and 340px on the
 * conversation, so a 768px-wide portrait iPad leaves ~208px for the slide. A
 * landscape iPad at 1024px is tight but workable and keeps its two panes.
 *
 * This is the same predicate the prototype's `portrait:` Tailwind variant
 * compiles to, so the shell and the prototype agree on when the flip happens.
 */
export function useIsPortrait(): boolean {
  return useMediaQuery('(orientation: portrait)');
}
