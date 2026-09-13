import { beforeEach, describe, expect, it } from 'vitest';

import { useCanvasStore } from '@/lib/store/canvas';

/**
 * The whiteboard surface has two independent states, and getting them confused
 * is how a teacher ends up moving a student's screen.
 *
 *   - `whiteboardRecommendedOpen` — what the lesson asks for. Written by the
 *     playback engine and by teaching agents. Never a screen.
 *   - `whiteboardOpen` — the student's actual view. Written by the student.
 *
 * `whiteboardFollowsRecommendation` is the hinge: while it is true the view
 * mirrors the recommendation, and the first manual toggle latches it false for
 * the rest of the session. See design/adr-0001-ipad-client-and-server-api.md
 * (D6): the student is autonomous, the teacher's flip is only a recommendation.
 */
describe('canvas store — whiteboard recommendation vs student view', () => {
  beforeEach(() => {
    useCanvasStore.getState().resetCanvasState();
  });

  it('starts closed, not recommended, and following', () => {
    const state = useCanvasStore.getState();
    expect(state.whiteboardOpen).toBe(false);
    expect(state.whiteboardRecommendedOpen).toBe(false);
    expect(state.whiteboardFollowsRecommendation).toBe(true);
  });

  it('moves the view when the lesson recommends and the student is following', () => {
    useCanvasStore.getState().setWhiteboardRecommendedOpen(true);
    expect(useCanvasStore.getState().whiteboardOpen).toBe(true);

    useCanvasStore.getState().setWhiteboardRecommendedOpen(false);
    expect(useCanvasStore.getState().whiteboardOpen).toBe(false);
  });

  it('leaves the student alone once they have flipped by hand', () => {
    // The student explicitly goes back to the slide...
    useCanvasStore.getState().setWhiteboardOpenManually(false);
    expect(useCanvasStore.getState().whiteboardFollowsRecommendation).toBe(false);

    // ...and the lesson moving to the whiteboard must not drag them there.
    useCanvasStore.getState().setWhiteboardRecommendedOpen(true);
    expect(useCanvasStore.getState().whiteboardOpen).toBe(false);
    // The recommendation is still recorded — that is what raises the hint.
    expect(useCanvasStore.getState().whiteboardRecommendedOpen).toBe(true);
  });

  it('keeps a student opened board when the lesson recommends closing', () => {
    useCanvasStore.getState().setWhiteboardOpenManually(true);

    useCanvasStore.getState().setWhiteboardRecommendedOpen(false);

    expect(useCanvasStore.getState().whiteboardOpen).toBe(true);
    expect(useCanvasStore.getState().whiteboardRecommendedOpen).toBe(false);
  });

  it('keeps the recommendation across the student toggling back and forth', () => {
    useCanvasStore.getState().setWhiteboardRecommendedOpen(true);
    useCanvasStore.getState().setWhiteboardOpenManually(false);
    useCanvasStore.getState().setWhiteboardOpenManually(true);

    // Still the lesson's recommendation underneath, untouched by the toggles.
    expect(useCanvasStore.getState().whiteboardRecommendedOpen).toBe(true);
  });

  it('counts only manual toggles towards the manual revision', () => {
    const before = useCanvasStore.getState().whiteboardManualVisibilityRevision;

    useCanvasStore.getState().setWhiteboardRecommendedOpen(true);
    expect(useCanvasStore.getState().whiteboardManualVisibilityRevision).toBe(before);

    useCanvasStore.getState().setWhiteboardOpenManually(false);
    expect(useCanvasStore.getState().whiteboardManualVisibilityRevision).toBe(before + 1);
  });

  it('resets to following on a course switch, which is not a scene change', () => {
    useCanvasStore.getState().setWhiteboardOpenManually(true);
    expect(useCanvasStore.getState().whiteboardFollowsRecommendation).toBe(false);

    // `resetCanvasState` is the course/stage switch path. A student's hand-flip
    // is scoped to the course it was made in -- but NOT to a scene, which is
    // why nothing on the scene-change path touches this store.
    useCanvasStore.getState().resetCanvasState();

    const state = useCanvasStore.getState();
    expect(state.whiteboardFollowsRecommendation).toBe(true);
    expect(state.whiteboardRecommendedOpen).toBe(false);
    expect(state.whiteboardOpen).toBe(false);
  });
});
