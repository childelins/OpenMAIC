'use client';

/**
 * PROTOTYPE ONLY — the floating variant switcher.
 *
 * Kept in the shared components tree (rather than inside one prototype route)
 * so the next prototype can reuse it without copy-paste. Delete this file along
 * with the prototype that uses it.
 *
 * Behaviour, per the prototype skill:
 *  - bottom-centre pill: left arrow, current variant label, right arrow
 *  - arrows cycle with wraparound and write `?variant=` through the router, so
 *    a variant is shareable and survives a reload
 *  - `←` / `→` do the same, except while a text field has focus
 *  - deliberately styled to look like it is NOT part of the design under review
 *  - renders nothing in production, so a stray prototype merge cannot ship it
 */

import { useCallback, useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface PrototypeVariant {
  /** Short key used in the URL, e.g. `A`. */
  key: string;
  /** Human name shown in the pill, e.g. `Immersive stage`. */
  name: string;
}

interface PrototypeSwitcherProps {
  variants: readonly PrototypeVariant[];
  current: string;
  /**
   * Live state readout. The skill asks that the prototype surface its state on
   * every switch — for a UI prototype the variant is the state, but anything
   * the variant tracks (open sheet, current page) belongs here too, so the
   * reviewer can tell what they are looking at without reading the code.
   */
  state?: Record<string, string | number | boolean>;
}

/** Don't steal arrow keys from a field the user is typing in. */
function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function PrototypeSwitcher({ variants, current, state }: PrototypeSwitcherProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const currentIndex = Math.max(
    0,
    variants.findIndex((variant) => variant.key === current),
  );

  const go = useCallback(
    (delta: number) => {
      const next = variants[(currentIndex + delta + variants.length) % variants.length];
      const params = new URLSearchParams(searchParams.toString());
      params.set('variant', next.key);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [currentIndex, pathname, router, searchParams, variants],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTextEntryTarget(event.target)) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        go(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        go(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [go]);

  if (process.env.NODE_ENV === 'production') return null;

  const active = variants[currentIndex];
  const stateEntries = Object.entries(state ?? {});

  return (
    <div
      // Sits above everything, including variant sheets, and ignores pointer
      // events itself so it never blocks a drag the reviewer is testing.
      className="pointer-events-none fixed inset-x-0 bottom-0 z-[9999] flex flex-col items-center gap-2 pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      {stateEntries.length > 0 && (
        <div className="pointer-events-auto flex flex-wrap justify-center gap-x-3 gap-y-1 rounded-full bg-black/85 px-3 py-1 font-mono text-[11px] leading-tight text-emerald-300 shadow-lg backdrop-blur">
          {stateEntries.map(([key, value]) => (
            <span key={key}>
              {key}=<span className="text-white">{String(value)}</span>
            </span>
          ))}
        </div>
      )}

      <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-fuchsia-400/40 bg-fuchsia-600/95 px-1.5 py-1.5 text-white shadow-2xl backdrop-blur">
        <button
          type="button"
          aria-label="Previous variant"
          onClick={() => go(-1)}
          className="flex size-9 items-center justify-center rounded-full transition-colors active:bg-white/25"
        >
          <ChevronLeft className="size-5" />
        </button>

        <div className="min-w-[13rem] px-1 text-center">
          <div className="text-[10px] font-semibold tracking-[0.18em] text-fuchsia-100 uppercase">
            prototype
          </div>
          <div className="text-sm font-semibold">
            {active?.key} — {active?.name}
          </div>
        </div>

        <button
          type="button"
          aria-label="Next variant"
          onClick={() => go(1)}
          className="flex size-9 items-center justify-center rounded-full transition-colors active:bg-white/25"
        >
          <ChevronRight className="size-5" />
        </button>
      </div>
    </div>
  );
}
