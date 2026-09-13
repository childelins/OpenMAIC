import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StageStore } from '@/lib/api/stage-api';
import { ActionEngine } from '@/lib/action/engine';
import { useCanvasStore } from '@/lib/store/canvas';
import type { Action } from '@/lib/types/action';

/**
 * The playback engine authors the lesson, so every whiteboard beat it executes
 * writes the RECOMMENDATION. A student who has flipped by hand must be able to
 * sit through a whole whiteboard segment without the engine ever moving their
 * screen — see design/adr-0001-ipad-client-and-server-api.md (D6).
 *
 * These use the real canvas store on purpose: the split only means something if
 * the real `setWhiteboardRecommendedOpen` is what the engine calls.
 */
const mocks = vi.hoisted(() => ({
  getWhiteboard: vi.fn(),
  deleteElement: vi.fn(),
  update: vi.fn(() => ({ success: true, data: { id: 'wb-1', elements: [] } })),
}));

vi.mock('@/lib/api/stage-api', () => ({
  createStageAPI: () => ({
    whiteboard: {
      get: mocks.getWhiteboard,
      deleteElement: mocks.deleteElement,
      update: mocks.update,
    },
  }),
}));

vi.mock('@/lib/store/whiteboard-history', () => ({
  useWhiteboardHistoryStore: {
    getState: () => ({ pushSnapshot: vi.fn() }),
  },
}));

vi.mock('@/lib/store/media-generation', () => ({
  isMediaPlaceholder: () => false,
  useMediaGenerationStore: {
    getState: () => ({ tasks: {}, getTask: vi.fn() }),
    subscribe: vi.fn(),
  },
}));

vi.mock('@/lib/i18n', () => ({
  getClientTranslation: () => '',
}));

async function run(action: Action): Promise<void> {
  vi.useFakeTimers();
  const engine = new ActionEngine({} as StageStore);
  const execution = engine.execute(action);
  // Past every whiteboard animation constant (open is the longest at 2000ms).
  await vi.advanceTimersByTimeAsync(5000);
  await execution;
}

/** A board that already has content, so `wb_clear` does real work. */
function seedBoardWithContent(): void {
  mocks.getWhiteboard.mockReturnValue({
    success: true,
    data: { id: 'wb-1', elements: [{ id: 'el-1' }] },
  });
}

describe('ActionEngine whiteboard actions write the recommendation, never the view', () => {
  beforeEach(() => {
    useCanvasStore.getState().resetCanvasState();
    seedBoardWithContent();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('opens the board for a following student', async () => {
    await run({ id: 'open-1', type: 'wb_open' });

    expect(useCanvasStore.getState().whiteboardRecommendedOpen).toBe(true);
    expect(useCanvasStore.getState().whiteboardOpen).toBe(true);
  });

  it('records a close as a recommendation', async () => {
    await run({ id: 'open-1', type: 'wb_open' });

    await run({ id: 'close-1', type: 'wb_close' });

    expect(useCanvasStore.getState().whiteboardRecommendedOpen).toBe(false);
    expect(useCanvasStore.getState().whiteboardOpen).toBe(false);
  });

  it('does not drag back a student who flipped to the slide', async () => {
    // The student deliberately goes back to the slide...
    useCanvasStore.getState().setWhiteboardOpenManually(false);

    // ...and the lesson opens the board, draws implicitly, and closes again.
    await run({ id: 'open-1', type: 'wb_open' });
    expect(useCanvasStore.getState().whiteboardOpen).toBe(false);
    expect(useCanvasStore.getState().whiteboardRecommendedOpen).toBe(true);

    await run({ id: 'clear-1', type: 'wb_clear' });
    expect(useCanvasStore.getState().whiteboardOpen).toBe(false);

    await run({ id: 'close-1', type: 'wb_close' });
    expect(useCanvasStore.getState().whiteboardOpen).toBe(false);
    expect(useCanvasStore.getState().whiteboardRecommendedOpen).toBe(false);
  });

  it('implicitly opens the recommendation for a draw on a closed board', async () => {
    // `wb_clear` is a `wb_*` mutation, so it must first satisfy the open beat.
    // The gate asks the recommendation — a student's own view is irrelevant to
    // whether the lesson owes that beat, which is what keeps a scene the same
    // length for everybody.
    useCanvasStore.getState().setWhiteboardOpenManually(false);

    await run({ id: 'clear-1', type: 'wb_clear' });

    expect(useCanvasStore.getState().whiteboardRecommendedOpen).toBe(true);
    expect(useCanvasStore.getState().whiteboardOpen).toBe(false);
  });

  it('rewinds the recommendation but not the student on a visual reset', async () => {
    const engine = new ActionEngine({} as StageStore);
    await run({ id: 'open-1', type: 'wb_open' });
    useCanvasStore.getState().setWhiteboardOpenManually(true);
    useCanvasStore.getState().setWhiteboardRecommendedOpen(true);

    engine.resetPlaybackVisualState();

    // The recommendation rewinds so a jump's replay re-derives it from the
    // actions in the skipped prefix...
    expect(useCanvasStore.getState().whiteboardRecommendedOpen).toBe(false);
    // ...while the student, who asked for this jump, keeps the board they chose.
    expect(useCanvasStore.getState().whiteboardOpen).toBe(true);
  });
});
