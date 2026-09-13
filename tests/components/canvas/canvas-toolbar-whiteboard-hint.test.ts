// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CanvasToolbar } from '@/components/canvas/canvas-toolbar';

/**
 * The whiteboard control carries two different dots and they must not be
 * confused:
 *
 *   - the content dot: the board has drawings on it and you are not looking
 *   - the recommendation dot: the LESSON has moved to the board and you are not
 *     looking — i.e. you flipped away by hand
 *
 * The second one is the whole point of ADR-0001 D6: a student who takes over
 * must still be told the lesson moved on, and must not be moved there. It takes
 * the content dot's slot rather than stacking with it, because it is the
 * actionable one of the two.
 */
vi.mock('@/lib/hooks/use-i18n', () => ({
  useI18n: () => ({ locale: 'en', t: (key: string) => key }),
}));

// `whiteboardElementCount` is read from the stage store rather than taken as a
// prop, so the stub has to answer that selector for the content dot to exist.
let whiteboardElementCount = 0;
vi.mock('@/lib/store', () => ({
  useStageStore: (selector: (state: unknown) => unknown) =>
    selector({
      stage: {
        id: 'stage-1',
        whiteboard: [{ elements: Array.from({ length: whiteboardElementCount }) }],
      },
      currentSceneId: 'scene-1',
    }),
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function render(overrides: {
  whiteboardOpen?: boolean;
  whiteboardRecommendedOpen?: boolean;
  elementCount?: number;
}) {
  whiteboardElementCount = overrides.elementCount ?? 0;
  const props = {
    currentSceneIndex: 0,
    scenesCount: 3,
    engineState: 'paused' as const,
    whiteboardOpen: false,
    whiteboardRecommendedOpen: false,
    onPrevSlide: vi.fn(),
    onNextSlide: vi.fn(),
    onPlayPause: vi.fn(),
    onWhiteboardClose: vi.fn(),
    ...overrides,
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(createElement(CanvasToolbar, props));
  });
  return container;
}

function recommendationDot(): Element | null {
  return container!.querySelector('[data-testid="whiteboard-recommendation-dot"]');
}

function whiteboardButton(): HTMLButtonElement {
  const button = Array.from(container!.querySelectorAll('button')).find((candidate) =>
    candidate.querySelector('svg.lucide-pencil-line, svg.lucide-pencilline'),
  );
  if (!button) throw new Error('whiteboard button not found');
  return button as HTMLButtonElement;
}

describe('CanvasToolbar whiteboard recommendation hint', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
  });

  it('shows no dot while the student is following the lesson', () => {
    // Recommendation open + following means the view already followed, so there
    // is nothing to tell the student — they are looking at the board.
    render({ whiteboardOpen: true, whiteboardRecommendedOpen: true });

    expect(recommendationDot()).toBeNull();
  });

  it('shows the recommendation dot when the lesson moved and the student did not', () => {
    render({ whiteboardOpen: false, whiteboardRecommendedOpen: true });

    expect(recommendationDot()).not.toBeNull();
    expect(whiteboardButton().getAttribute('title')).toBe('whiteboard.recommended');
  });

  it('says nothing when neither the lesson nor the student wants the board', () => {
    render({ whiteboardOpen: false, whiteboardRecommendedOpen: false });

    expect(recommendationDot()).toBeNull();
    expect(whiteboardButton().getAttribute('title')).toBe('whiteboard.open');
  });

  it('prefers the recommendation dot over the content dot', () => {
    render({
      whiteboardOpen: false,
      whiteboardRecommendedOpen: true,
      elementCount: 4,
    });

    // Exactly one dot, and it is the actionable one.
    expect(recommendationDot()).not.toBeNull();
    expect(container!.querySelectorAll('button span.rounded-full')).toHaveLength(1);
  });

  it('still shows the content dot when there is no recommendation', () => {
    render({ whiteboardOpen: false, whiteboardRecommendedOpen: false, elementCount: 4 });

    expect(recommendationDot()).toBeNull();
    expect(container!.querySelectorAll('button span.rounded-full')).toHaveLength(1);
  });

  it('shows no dot at all on an empty board with no recommendation', () => {
    render({ whiteboardOpen: false, whiteboardRecommendedOpen: false, elementCount: 0 });

    expect(recommendationDot()).toBeNull();
    expect(container!.querySelectorAll('button span.rounded-full')).toHaveLength(0);
  });
});
