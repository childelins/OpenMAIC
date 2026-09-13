'use client';

import { useCallback, useRef } from 'react';

import type { ClassroomSurface } from '@/components/classroom/ipad/whiteboard-surface-switch';

/**
 * The vertical flip: swipe up for the whiteboard, down for the slides.
 *
 * This is variant C's one surviving axis — the lesson moving between the slide
 * and the board is "which face of the same thing am I looking at", not
 * navigation. The horizontal axis was rejected because interactive scenes run
 * in an iframe that claims pan/zoom/draw, and a horizontal swipe either gets
 * eaten or fights the content.
 *
 * The gesture never replaces the visible control; it rides alongside it. A
 * gesture-only flip is undiscoverable, which is the whole reason variant D beat
 * variant C.
 *
 * Three guards, none of which the prototype had:
 *
 * 1. **Exempt regions.** Anything inside `[data-gesture-exempt]` is off limits —
 *    the interactive scene host and the whiteboard surface, whose own pointer
 *    handling is the point of them. The check happens on pointer *down*, at the
 *    element the finger landed on.
 * 2. **One finger, and not a mouse.** A trackpad drag of 64px is a text
 *    selection, not a page turn, so `pointerType === 'mouse'` is ignored
 *    outright. A second pointer abandons the gesture rather than letting two
 *    fingers each vote.
 * 3. **A dominant axis.** `|dy| > threshold` *and* `|dy| > |dx|`. A horizontal
 *    swipe does nothing at all — deliberately silent, since there is no
 *    horizontal gesture to explain.
 *
 * Returning the handlers rather than installing listeners keeps the caller in
 * charge of which subtree listens; this hook owns only the recognition.
 */
export function useSurfaceGesture({
  enabled,
  onFlip,
  threshold = 64,
}: {
  readonly enabled: boolean;
  readonly onFlip: (surface: ClassroomSurface) => void;
  readonly threshold?: number;
}): {
  onPointerDown: (event: React.PointerEvent) => void;
  onPointerUp: (event: React.PointerEvent) => void;
  onPointerCancel: () => void;
} {
  const startRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);

  const onPointerDown = useCallback(
    (event: React.PointerEvent) => {
      if (!enabled) return;
      if (event.pointerType === 'mouse') return;
      // Already tracking a finger: a second one must not overwrite the origin,
      // or letting go of either would be read as a swipe.
      if (startRef.current) return;
      const target = event.target;
      if (target instanceof Element && target.closest('[data-gesture-exempt]')) return;
      startRef.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
    },
    [enabled],
  );

  const onPointerUp = useCallback(
    (event: React.PointerEvent) => {
      const start = startRef.current;
      startRef.current = null;
      if (!enabled || !start || start.pointerId !== event.pointerId) return;

      const dy = event.clientY - start.y;
      const dx = event.clientX - start.x;
      if (Math.abs(dy) <= threshold) return;
      if (Math.abs(dy) <= Math.abs(dx)) return;

      onFlip(dy < 0 ? 'board' : 'slide');
    },
    [enabled, onFlip, threshold],
  );

  const onPointerCancel = useCallback(() => {
    startRef.current = null;
  }, []);

  return { onPointerDown, onPointerUp, onPointerCancel };
}
