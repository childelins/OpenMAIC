'use client';

import { cn } from '@/lib/utils';

export type ClassroomSurface = 'slide' | 'board';

/**
 * `[课件 | 白板]` — the visible half of the flip.
 *
 * This is variant D's one real improvement over the prototype it was built from:
 * that one had a vertical swipe for the same move and nothing on screen to
 * suggest it existed. The gesture stays (the shell keeps it), but a control the
 * student can see is what makes the axis discoverable.
 *
 * The hint dot is the whole point of splitting the whiteboard state in two. When
 * the lesson moves to the board and the student has taken over, this control
 * says so and does NOT switch — see `design/adr-0001-ipad-client-and-server-api.md`
 * (D6). Rendering it as an automatic switch would be the old behaviour wearing a
 * new name.
 */
export function WhiteboardSurfaceSwitch({
  surface,
  onSurface,
  recommendationPending,
  labels,
}: {
  surface: ClassroomSurface;
  onSurface: (surface: ClassroomSurface) => void;
  /** The lesson is on the board and the student is not. */
  recommendationPending: boolean;
  labels: { slide: string; board: string; group: string; recommended: string };
}) {
  return (
    <div
      data-testid="whiteboard-surface-switch"
      role="group"
      aria-label={labels.group}
      className="flex shrink-0 items-center gap-2 px-3 pt-2"
    >
      <div className="flex rounded-lg bg-gray-200/80 p-0.5 text-[12px] dark:bg-gray-800">
        {(
          [
            ['slide', labels.slide],
            ['board', labels.board],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            data-testid={`surface-${key}`}
            aria-pressed={surface === key}
            onClick={() => onSurface(key)}
            className={cn(
              'relative rounded-md px-3 py-1.5 font-medium transition-colors',
              surface === key
                ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-950 dark:text-gray-50'
                : 'text-gray-500 dark:text-gray-400',
            )}
          >
            {label}
            {key === 'board' && recommendationPending && surface !== 'board' && (
              <span
                data-testid="surface-board-recommendation-dot"
                title={labels.recommended}
                className="absolute top-0.5 right-0.5 size-2 animate-pulse rounded-full bg-violet-500 ring-2 ring-white dark:ring-gray-800"
              />
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
