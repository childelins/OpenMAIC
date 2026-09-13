'use client';

import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';

import { useSoftCloseCountdown } from '@/components/chat/use-soft-close-countdown';
import { cn } from '@/lib/utils';

export interface TransportDockLabels {
  readonly prev: string;
  readonly next: string;
  readonly play: string;
  readonly pause: string;
  readonly stopDiscussion: string;
  readonly continueDiscussion: string;
  /** Accessible name for the read-only progress bar. */
  readonly progress: string;
}

/**
 * The docked transport for the portrait classroom.
 *
 * Portrait had no transport of its own: the only playback controls were the
 * 24px icon row inside `Roundtable`, which is a cursor-sized target, and there
 * was **no progress indicator anywhere in the repo** — `totalActions` and
 * `currentPlaybackActionIndex` were computed and handed to `Roundtable`, which
 * never rendered them. This is the surface that shows both.
 *
 * Two deliberate properties:
 *
 * 1. **The progress bar is read-only.** Dragging it would mean jumping the
 *    playback cursor, and that path already has a safety rule
 *    (`canJumpWithinReconstructablePrefix`) that lives in `PlaybackChromeRoot`.
 *    A scrubber that looks draggable but is not would be worse than a bar that
 *    plainly is not, so this renders as a `progressbar`, not a `slider`.
 * 2. **It is presentational.** No store, no ref, no playback logic — every value
 *    and handler comes from `PlaybackChromeRoot`, which owns the engine. That is
 *    what makes it testable without a course loaded.
 */
export function TransportDock({
  subtitle,
  progress,
  progressLabel,
  playing,
  sceneIndex,
  sceneCount,
  showStopDiscussion = false,
  isSoftClosing = false,
  softCloseDeadline,
  onPrev,
  onPlayPause,
  onNext,
  onStopDiscussion,
  onContinueDiscussion,
  anchorRef,
  labels,
}: {
  /** The narration line on screen, or `null` to collapse the row entirely. */
  readonly subtitle: string | null;
  /** Progress within the current scene, 0–1. Values outside are clamped. */
  readonly progress: number;
  /** Narration position, e.g. `03/12`. */
  readonly progressLabel: string;
  readonly playing: boolean;
  readonly sceneIndex: number;
  readonly sceneCount: number;
  readonly showStopDiscussion?: boolean;
  /** Session entered the soft-closing grace window (~15s). */
  readonly isSoftClosing?: boolean;
  readonly softCloseDeadline?: number;
  readonly onPrev: () => void;
  readonly onPlayPause: () => void;
  readonly onNext: () => void;
  readonly onStopDiscussion?: () => void;
  readonly onContinueDiscussion?: () => void;
  /**
   * Mount point for the proactive discussion card.
   *
   * In portrait this dock is the only playback surface, so it is also the only
   * place a triggered discussion can be answered. The card is portaled and
   * fixed-positioned above whatever this points at, so anchoring it here puts
   * it directly above the transport. Without it, a trigger would pause the
   * engine with no reachable `confirmDiscussion()` / `skipDiscussion()` — and
   * the auto-skip timer lives inside the card, so nothing would fire it.
   */
  readonly anchorRef?: React.RefObject<HTMLDivElement | null>;
  readonly labels: TransportDockLabels;
}) {
  // Same rule as `CanvasToolbar` (canvas-toolbar.tsx:138) so the two cannot
  // disagree about when the ends are reachable.
  const canGoPrev = sceneIndex > 0;
  const canGoNext = sceneIndex < sceneCount - 1;
  const ratio = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  const remainingSoftCloseSeconds = useSoftCloseCountdown(
    isSoftClosing ? softCloseDeadline : undefined,
  );

  return (
    <div
      ref={anchorRef}
      data-testid="transport-dock"
      className={cn(
        'shrink-0 border-t border-gray-200 bg-white px-3 pt-2',
        'pb-[max(0.5rem,env(safe-area-inset-bottom))]',
        'dark:border-gray-800 dark:bg-gray-900',
      )}
    >
      {subtitle ? (
        <p
          data-testid="transport-subtitle"
          className="mx-auto mb-2 max-w-2xl rounded-lg bg-gray-900/88 px-3 py-1.5 text-center text-[13px] leading-snug text-white backdrop-blur dark:bg-black/70"
        >
          {subtitle}
        </p>
      ) : null}

      <div className="mx-auto flex max-w-2xl items-center gap-2">
        <button
          type="button"
          data-testid="transport-prev"
          aria-label={labels.prev}
          disabled={!canGoPrev}
          onClick={onPrev}
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-lg border',
            'border-gray-200 text-gray-600 transition-colors',
            'active:bg-gray-100 disabled:opacity-30',
            'dark:border-gray-700 dark:text-gray-300 dark:active:bg-gray-800',
          )}
        >
          <ChevronLeft className="size-5" />
        </button>

        {showStopDiscussion && onStopDiscussion ? (
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="transport-stop-discussion"
              onClick={onStopDiscussion}
              className={cn(
                'flex h-11 min-w-0 items-center gap-1.5 rounded-full px-4',
                'bg-red-500/10 text-[13px] font-semibold text-red-600',
                'active:bg-red-500/20 dark:bg-red-400/10 dark:text-red-400',
              )}
            >
              <span className="inline-flex size-1.5 rounded-full bg-red-500" />
              <span className="truncate">{labels.stopDiscussion}</span>
            </button>
            {isSoftClosing && onContinueDiscussion && (
              <button
                type="button"
                data-testid="transport-continue-discussion"
                onClick={onContinueDiscussion}
                className={cn(
                  'flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3',
                  'border-purple-200 text-[13px] font-semibold text-purple-600',
                  'active:bg-purple-50',
                  'dark:border-purple-700 dark:text-purple-300 dark:active:bg-purple-900/20',
                )}
              >
                <span className="truncate">{labels.continueDiscussion}</span>
                {remainingSoftCloseSeconds !== undefined && (
                  <span className="text-[10px] tabular-nums text-gray-400">
                    {remainingSoftCloseSeconds}s
                  </span>
                )}
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            data-testid="transport-play"
            aria-label={playing ? labels.pause : labels.play}
            aria-pressed={playing}
            onClick={onPlayPause}
            className={cn(
              'flex size-11 shrink-0 items-center justify-center rounded-full',
              'bg-purple-600 text-white transition-colors',
              'active:bg-purple-700 dark:bg-purple-500 dark:active:bg-purple-600',
            )}
          >
            {playing ? <Pause className="size-5" /> : <Play className="size-5" />}
          </button>
        )}

        <button
          type="button"
          data-testid="transport-next"
          aria-label={labels.next}
          disabled={!canGoNext}
          onClick={onNext}
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-lg border',
            'border-gray-200 text-gray-600 transition-colors',
            'active:bg-gray-100 disabled:opacity-30',
            'dark:border-gray-700 dark:text-gray-300 dark:active:bg-gray-800',
          )}
        >
          <ChevronRight className="size-5" />
        </button>

        <div className="ml-1 flex min-w-0 flex-1 items-center gap-2">
          <span className="font-mono text-[11px] tabular-nums text-gray-400">{progressLabel}</span>
          <div
            data-testid="transport-progress"
            role="progressbar"
            aria-label={labels.progress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(ratio * 100)}
            className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700"
          >
            <div
              className="h-full rounded-full bg-purple-600 transition-all duration-500 dark:bg-purple-500"
              style={{ width: `${ratio * 100}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
