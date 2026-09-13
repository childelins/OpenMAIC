// @vitest-environment jsdom

import { act, createElement, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  roundtableProps: undefined as Record<string, unknown> | undefined,
  proactiveCardProps: undefined as Record<string, unknown> | undefined,
  skipDiscussionCalls: 0,
  confirmDiscussionCalls: 0,
  canvasProps: undefined as Record<string, unknown> | undefined,
  sidebarProps: undefined as Record<string, unknown> | undefined,
  chatProps: undefined as Record<string, unknown> | undefined,
  piEnabled: true,
  coursewareReferenceEnabled: true,
  topicActive: false,
  engineMode: 'idle' as 'idle' | 'playing' | 'paused',
  engineOptions: undefined as
    | {
        onModeChange?: (mode: 'idle' | 'playing' | 'paused') => void;
        onUserInterrupt?: (text: string) => void;
        onComplete?: () => void;
        onProactiveShow?: (trigger: {
          id: string;
          question: string;
          prompt?: string;
          agentId?: string;
        }) => void;
      }
    | undefined,
  handleUserInterrupt: vi.fn(),
  setWhiteboardOpenManually: vi.fn(),
}));

const textElement = {
  id: 'text-1',
  type: 'text',
  content: '<p>First grounded fact</p>',
  defaultFontName: 'Arial',
  defaultColor: '#000',
  left: 0,
  top: 0,
  width: 100,
  height: 40,
  rotate: 0,
};
const shapeElement = {
  id: 'shape-1',
  type: 'shape',
  viewBox: [100, 100],
  path: 'M0 0',
  fixedRatio: false,
  fill: '#fff',
  left: 0,
  top: 0,
  width: 100,
  height: 40,
  rotate: 0,
};
const scene = {
  id: 'scene-1',
  stageId: 'stage-1',
  title: 'Slide',
  order: 0,
  type: 'slide',
  actions: [],
  content: {
    type: 'slide',
    canvas: { elements: [textElement, shapeElement] },
  },
};
const secondScene = {
  ...scene,
  id: 'scene-2',
  title: 'Second slide',
  order: 1,
};
const interactiveScene = {
  id: 'scene-interactive',
  stageId: 'stage-1',
  title: 'Projectile simulation',
  order: 0,
  type: 'interactive',
  actions: [],
  content: {
    type: 'interactive',
    widgetType: 'simulation',
    html: '<label for="angle-slider">Angle</label><input id="angle-slider" type="range" min="0" max="90" value="45">',
  },
};

const stageState = {
  mode: 'playback',
  stage: { id: 'stage-1', whiteboard: [] },
  getCurrentScene: () =>
    stageState.scenes.find((candidate) => candidate.id === stageState.currentSceneId),
  scenes: [scene, secondScene] as Array<typeof scene | typeof interactiveScene>,
  currentSceneId: scene.id,
  setCurrentSceneId: vi.fn((sceneId: string) => {
    stageState.currentSceneId = sceneId;
  }),
  generatingOutlines: [],
  outlines: [],
};

vi.mock('@/lib/store', () => {
  const useStageStore = Object.assign(() => stageState, {
    use: {
      failedOutlines: () => [],
      generationComplete: () => true,
    },
    getState: () => stageState,
  });
  return { useStageStore };
});

vi.mock('@/lib/store/canvas', () => ({
  useCanvasStore: {
    use: {
      whiteboardOpen: () => false,
      // The whiteboard surface is two states, not one; the view is the student's
      // and the recommendation is the lesson's. Both are read here.
      whiteboardRecommendedOpen: () => false,
      setWhiteboardOpenManually: () => mocks.setWhiteboardOpenManually,
    },
    getState: () => ({ whiteboardOpen: false, whiteboardRecommendedOpen: false }),
  },
}));

const settingsState = {
  sidebarCollapsed: false,
  setSidebarCollapsed: vi.fn(),
  chatAreaWidth: 320,
  setChatAreaWidth: vi.fn(),
  chatAreaCollapsed: false,
  setChatAreaCollapsed: vi.fn(),
  setTTSMuted: vi.fn(),
  setTTSVolume: vi.fn(),
  selectedAgentIds: [],
  ttsMuted: false,
  ttsEnabled: false,
  ttsVolume: 1,
  playbackSpeed: 1,
  autoPlayLecture: false,
};
vi.mock('@/lib/store/settings', () => ({
  useSettingsStore: Object.assign(
    (selector: (state: typeof settingsState) => unknown) => selector(settingsState),
    { getState: () => settingsState },
  ),
}));

vi.mock('@/lib/hooks/use-i18n', () => ({
  useI18n: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (key === 'chat.lectureNotes.pageLabel') return `Page ${options?.n}`;
      const summaries: Record<string, string> = {
        'chat.elementReference.summary.noText': 'No text',
        'chat.elementReference.summary.emptyContent': 'No content',
        'chat.elementReference.summary.code': 'Code',
        'chat.elementReference.summary.line': 'Line',
        'chat.elementReference.summary.imageMetadata': 'Image (metadata only)',
        'chat.elementReference.summary.videoMetadata': 'Video (metadata only)',
        'chat.elementReference.summary.audioMetadata': 'Audio (metadata only)',
        'edit.element.text': 'Text',
        'edit.element.image': 'Image',
        'edit.element.shape': 'Shape',
        'edit.element.line': 'Line',
        'edit.element.chart': 'Chart',
        'edit.element.table': 'Table',
        'edit.element.latex': 'Formula',
        'edit.element.video': 'Video',
        'edit.element.audio': 'Audio',
        'edit.element.code': 'Code',
        'edit.sceneType.interactive': 'Interactive',
      };
      return summaries[key] ?? key;
    },
  }),
}));

vi.mock('@/components/stage/scene-sidebar', () => ({
  SceneSidebar: (props: Record<string, unknown>) => {
    mocks.sidebarProps = props;
    return null;
  },
}));
vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/canvas/canvas-area', async () => {
  const React = await import('react');
  return {
    CanvasArea: (props: Record<string, unknown>) => {
      mocks.canvasProps = props;
      return React.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'pick-text',
          onClick: () =>
            (props.onPickElement as ((element: unknown) => void) | undefined)?.(textElement),
        },
        'pick text',
      );
    },
  };
});
vi.mock('@/components/chat/proactive-card', async () => {
  const React = await import('react');
  return {
    ProactiveCard: (props: Record<string, unknown>) => {
      mocks.proactiveCardProps = props;
      return React.createElement('div', { 'data-testid': 'proactive-card' });
    },
  };
});

vi.mock('@/components/roundtable', async () => {
  const React = await import('react');
  return {
    Roundtable: (props: Record<string, unknown>) => {
      mocks.roundtableProps = props;
      const pill = props.elementReferencePill as
        | { sceneLabel: string; displaySummary: string; elementType: string }
        | undefined;
      return React.createElement(
        'div',
        null,
        props.showElementReference
          ? React.createElement(
              'button',
              {
                type: 'button',
                'data-testid': 'toggle-pick',
                onClick: () => (props.onToggleElementPick as (() => void) | undefined)?.(),
              },
              'toggle pick',
            )
          : null,
        React.createElement(
          'button',
          {
            type: 'button',
            'data-testid': 'send',
            onClick: () =>
              (props.onMessageSend as ((message: string) => void) | undefined)?.('Explain this'),
          },
          'send',
        ),
        pill
          ? React.createElement(
              'div',
              { 'data-testid': 'owner-pill' },
              `${pill.sceneLabel} · ${pill.elementType} · ${pill.displaySummary}`,
            )
          : null,
      );
    },
  };
});
vi.mock('@/components/chat/chat-area', async () => {
  const React = await import('react');
  return {
    ChatArea: React.forwardRef(function MockChatArea(props, ref) {
      // Drive-by: the only `eslint` error in the repo at the time of writing.
      // This stub calls a hook (`useImperativeHandle`), which is what makes the
      // rule treat it as a real component — and capturing the props is the
      // entire point of a test double, so the mutation stays.
      // eslint-disable-next-line react-hooks/immutability -- test double
      mocks.chatProps = props as Record<string, unknown>;
      React.useImperativeHandle(ref, () => ({
        sendMessage: mocks.sendMessage,
        endActiveSession: vi.fn().mockResolvedValue(undefined),
        endSession: vi.fn().mockResolvedValue(undefined),
        startLecture: vi.fn().mockResolvedValue('lecture-1'),
        addLectureMessage: vi.fn(),
        getLectureMessageId: vi.fn(),
        startDiscussion: vi.fn(),
        switchToTab: vi.fn(),
        resumeActiveLiveBuffer: vi.fn(),
        pauseActiveLiveBuffer: vi.fn(),
        stopActiveSession: vi.fn(),
        continueActiveSoftClosingSession: vi.fn(),
        getActiveSessionType: vi.fn(),
        pauseBuffer: vi.fn(),
        resumeBuffer: vi.fn(),
        resumeActiveSession: vi.fn(),
      }));
      return null;
    }),
  };
});

vi.mock('@/lib/playback', () => ({
  PlaybackEngine: class {
    constructor(
      _scenes: unknown,
      _actionEngine: unknown,
      _audioPlayer: unknown,
      options: {
        onModeChange?: (mode: 'idle' | 'playing' | 'paused') => void;
        onUserInterrupt?: (text: string) => void;
        onComplete?: () => void;
      },
    ) {
      mocks.engineOptions = options;
      options.onModeChange?.(mocks.engineMode);
    }
    stop() {}
    getMode() {
      return mocks.engineMode;
    }
    isExhausted() {
      return false;
    }
    canJumpToAction() {
      return false;
    }
    jumpToAction() {
      return Promise.resolve(false);
    }
    handleUserInterrupt(text: string) {
      mocks.handleUserInterrupt(text);
      mocks.engineOptions?.onUserInterrupt?.(text);
    }
    start() {}
    continuePlayback() {}
    pause() {}
    confirmDiscussion() {
      mocks.confirmDiscussionCalls += 1;
    }
    skipDiscussion() {
      mocks.skipDiscussionCalls += 1;
    }
  },
  computePlaybackView: () => ({ kind: 'idle', isTopicActive: mocks.topicActive }),
  shouldAutoResumeLecture: () => false,
}));
vi.mock('@/lib/playback/action-navigation', () => ({
  canJumpWithinReconstructablePrefix: () => false,
  isUnsafePlaybackNavigationAction: () => false,
}));
vi.mock('@/lib/playback/action-resume', () => ({
  getActionResumeRestoreCursor: () => ({ actionIndex: 0, position: null }),
  clearActionResumePosition: vi.fn(),
  createActionResumePosition: vi.fn(),
  getActionResumeStorageKey: () => 'resume-key',
  readActionResumeState: () => null,
  saveActionResumePosition: vi.fn(),
}));
vi.mock('@/lib/playback/cursor', () => ({
  loadCursor: vi.fn().mockResolvedValue(null),
  saveCursor: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/action/engine', () => ({ ActionEngine: class {} }));
vi.mock('@/lib/utils/audio-player', () => ({
  createAudioPlayer: () => ({
    destroy: vi.fn(),
    setMuted: vi.fn(),
    setVolume: vi.fn(),
    setPlaybackRate: vi.fn(),
  }),
}));
vi.mock('@/lib/hooks/use-discussion-tts', () => ({
  useDiscussionTTS: () => ({
    cleanup: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    handleSegmentSealed: vi.fn(),
    shouldHold: vi.fn(() => false),
  }),
}));
vi.mock('@/lib/store/widget-iframe', () => ({
  useWidgetIframeStore: { getState: () => ({ getSendMessage: () => undefined }) },
}));
vi.mock('@/lib/orchestration/registry/store', () => ({
  agentsToParticipants: () => [],
  useAgentRegistry: Object.assign(
    (selector: (state: { agents: Record<string, unknown> }) => unknown) => selector({ agents: {} }),
    { getState: () => ({ getAgent: () => undefined }) },
  ),
}));
vi.mock('@/lib/config/feature-flags', () => ({
  isPiChatEnabled: () => mocks.piEnabled,
  isCoursewareReferenceEnabled: () => mocks.coursewareReferenceEnabled,
}));

import {
  PlaybackChromeRoot,
  type PlaybackChromeRootHandle,
} from '@/components/edit/PlaybackChromeRoot';

describe('PlaybackChromeRoot element-reference ownership', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.sendMessage.mockReset();
    mocks.sendMessage.mockResolvedValue(undefined);
    mocks.roundtableProps = undefined;
    mocks.canvasProps = undefined;
    mocks.piEnabled = true;
    mocks.coursewareReferenceEnabled = true;
    mocks.topicActive = false;
    mocks.engineMode = 'idle';
    mocks.engineOptions = undefined;
    mocks.handleUserInterrupt.mockReset();
    stageState.scenes = [scene, secondScene];
    stageState.currentSceneId = scene.id;
    stageState.setCurrentSceneId.mockClear();
    settingsState.autoPlayLecture = false;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  function click(testId: string) {
    act(() => {
      container
        .querySelector(`[data-testid="${testId}"]`)!
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
  }

  async function renderOwner(props: Record<string, unknown> = {}) {
    await act(async () => {
      root.render(createElement(PlaybackChromeRoot, props));
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  async function rerenderOwner() {
    await act(async () => {
      root.render(createElement(PlaybackChromeRoot));
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it('owns pick state, freezes one request snapshot, and clears only on an accepted receipt', async () => {
    await renderOwner();

    click('toggle-pick');
    expect(mocks.canvasProps?.elementPickActive).toBe(true);
    click('pick-text');
    expect(container.querySelector('[data-testid="owner-pill"]')?.textContent).toContain(
      'Page 1 · Text · First grounded fact',
    );

    click('send');
    expect(mocks.sendMessage).toHaveBeenCalledOnce();
    const [, options] = mocks.sendMessage.mock.calls[0] as [
      string,
      { elementReference: unknown; onResponseAccepted: (response: Response) => void },
    ];
    expect(options.elementReference).toEqual({
      kind: 'slide_element',
      sceneId: 'scene-1',
      elementId: 'text-1',
    });
    act(() =>
      options.onResponseAccepted(
        new Response(null, { headers: { 'X-OpenMAIC-Element-Reference-Accepted': '1' } }),
      ),
    );
    expect(container.querySelector('[data-testid="owner-pill"]')).toBeNull();
  });

  it('consumes one PPT picker arm synchronously and rejects a stale second pick', async () => {
    await renderOwner();
    click('toggle-pick');

    act(() => {
      const onPickElement = mocks.canvasProps?.onPickElement as (element: unknown) => void;
      onPickElement(textElement);
      onPickElement(shapeElement);
    });

    expect(container.querySelector('[data-testid="owner-pill"]')?.textContent).toContain(
      'Page 1 · Text · First grounded fact',
    );
    click('send');
    expect(mocks.sendMessage).toHaveBeenCalledWith(
      'Explain this',
      expect.objectContaining({
        elementReference: {
          kind: 'slide_element',
          sceneId: 'scene-1',
          elementId: 'text-1',
        },
      }),
    );
  });

  it('keeps a newer owner draft when an older request receipt arrives', async () => {
    await renderOwner();
    click('toggle-pick');
    click('pick-text');
    click('send');
    const [, options] = mocks.sendMessage.mock.calls[0] as [
      string,
      { onResponseAccepted: (response: Response) => void },
    ];

    click('toggle-pick');
    act(() => {
      (mocks.canvasProps?.onPickElement as (element: unknown) => void)(shapeElement);
    });
    act(() =>
      options.onResponseAccepted(
        new Response(null, { headers: { 'X-OpenMAIC-Element-Reference-Accepted': '1' } }),
      ),
    );

    expect(container.querySelector('[data-testid="owner-pill"]')?.textContent).toContain(
      'Page 1 · Shape · No text',
    );
  });

  it.each(['playing', 'paused'] as const)(
    'freezes the draft through the synchronous %s interrupt bridge and sends exactly once',
    async (mode) => {
      mocks.engineMode = mode;
      await renderOwner();
      expect(mocks.roundtableProps?.engineMode).toBe(mode);

      click('toggle-pick');
      click('pick-text');
      click('send');

      expect(mocks.handleUserInterrupt).toHaveBeenCalledOnce();
      expect(mocks.handleUserInterrupt).toHaveBeenCalledWith('Explain this');
      expect(mocks.sendMessage).toHaveBeenCalledOnce();
      expect(mocks.sendMessage).toHaveBeenCalledWith(
        'Explain this',
        expect.objectContaining({
          elementReference: {
            kind: 'slide_element',
            sceneId: 'scene-1',
            elementId: 'text-1',
          },
        }),
      );
    },
  );

  it('hides the entry and sends an ordinary unreferenced message when Pi is off', async () => {
    mocks.piEnabled = false;
    await renderOwner();

    expect(mocks.roundtableProps).toMatchObject({
      showElementReference: false,
      canPickSlideElement: false,
      elementPickActive: false,
    });
    expect(container.querySelector('[data-testid="toggle-pick"]')).toBeNull();

    click('send');

    expect(mocks.handleUserInterrupt).not.toHaveBeenCalled();
    expect(mocks.sendMessage).toHaveBeenCalledOnce();
    expect(mocks.sendMessage).toHaveBeenCalledWith('Explain this', undefined);
  });

  it('keeps Pi messaging available while the independent reference gate clears its UI state', async () => {
    await renderOwner();
    click('toggle-pick');
    click('pick-text');
    expect(container.querySelector('[data-testid="owner-pill"]')).not.toBeNull();

    mocks.coursewareReferenceEnabled = false;
    await rerenderOwner();

    expect(mocks.roundtableProps).toMatchObject({
      showElementReference: false,
      canPickSlideElement: false,
      elementPickActive: false,
    });
    expect(container.querySelector('[data-testid="toggle-pick"]')).toBeNull();
    expect(container.querySelector('[data-testid="owner-pill"]')).toBeNull();

    click('send');
    expect(mocks.sendMessage).toHaveBeenCalledOnce();
    expect(mocks.sendMessage).toHaveBeenCalledWith('Explain this', undefined);
  });

  it('owns an Interactive identity delivered through the Stage sibling seam', async () => {
    stageState.scenes = [interactiveScene];
    stageState.currentSceneId = interactiveScene.id;
    const pickerStates: unknown[] = [];
    const ownerRef = createRef<PlaybackChromeRootHandle>();
    await renderOwner({
      ref: ownerRef,
      onInteractivePickerChange: (state: unknown) => pickerStates.push(state),
    });

    expect(mocks.roundtableProps).toMatchObject({
      showElementReference: true,
      canPickSlideElement: true,
    });
    click('toggle-pick');
    expect(pickerStates).toContainEqual({
      sceneId: interactiveScene.id,
      active: true,
      selectedSelector: undefined,
    });

    act(() => {
      expect(
        ownerRef.current?.acceptInteractivePick({
          sceneId: interactiveScene.id,
          selector: '#angle-slider',
        }),
      ).toBe(true);
      expect(
        ownerRef.current?.acceptInteractivePick({
          sceneId: interactiveScene.id,
          selector: '#stale-second-pick',
        }),
      ).toBe(false);
    });
    expect(container.querySelector('[data-testid="owner-pill"]')?.textContent).toContain(
      'Page 1 · Interactive · #angle-slider',
    );
    expect(pickerStates).toContainEqual({
      sceneId: interactiveScene.id,
      active: false,
      selectedSelector: '#angle-slider',
    });

    click('send');
    expect(mocks.sendMessage).toHaveBeenCalledWith(
      'Explain this',
      expect.objectContaining({
        elementReference: {
          kind: 'interactive_component',
          sceneId: interactiveScene.id,
          selector: '#angle-slider',
        },
      }),
    );
    const [, options] = mocks.sendMessage.mock.calls[0] as [
      string,
      { onResponseAccepted: (response: Response) => void },
    ];
    act(() =>
      options.onResponseAccepted(
        new Response(null, { headers: { 'X-OpenMAIC-Element-Reference-Accepted': '1' } }),
      ),
    );
    expect(pickerStates.at(-1)).toEqual({
      sceneId: interactiveScene.id,
      active: false,
      selectedSelector: undefined,
    });
  });

  it('rejects an Interactive pick synchronously after the owner cancels', async () => {
    stageState.scenes = [interactiveScene];
    stageState.currentSceneId = interactiveScene.id;
    const ownerRef = createRef<PlaybackChromeRootHandle>();
    await renderOwner({ ref: ownerRef });

    click('toggle-pick');
    act(() => {
      ownerRef.current?.cancelElementPick();
      expect(
        ownerRef.current?.acceptInteractivePick({
          sceneId: interactiveScene.id,
          selector: '#stale-after-cancel',
        }),
      ).toBe(false);
    });

    expect(container.querySelector('[data-testid="owner-pill"]')).toBeNull();
  });

  it('cancels an armed Interactive picker with Escape from playback chrome', async () => {
    stageState.scenes = [interactiveScene];
    stageState.currentSceneId = interactiveScene.id;
    const pickerStates: unknown[] = [];
    const ownerRef = createRef<PlaybackChromeRootHandle>();
    await renderOwner({
      ref: ownerRef,
      onInteractivePickerChange: (state: unknown) => pickerStates.push(state),
    });

    click('toggle-pick');
    expect(pickerStates.at(-1)).toEqual({
      sceneId: interactiveScene.id,
      active: true,
      selectedSelector: undefined,
    });

    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    act(() => window.dispatchEvent(escape));

    expect(escape.defaultPrevented).toBe(true);
    expect(pickerStates.at(-1)).toEqual({
      sceneId: interactiveScene.id,
      active: false,
      selectedSelector: undefined,
    });
    expect(
      ownerRef.current?.acceptInteractivePick({
        sceneId: interactiveScene.id,
        selector: '#stale-after-escape',
      }),
    ).toBe(false);
  });

  it('freezes one Interactive identity for exactly one send and preserves it without a receipt', async () => {
    stageState.scenes = [interactiveScene];
    stageState.currentSceneId = interactiveScene.id;
    const ownerRef = createRef<PlaybackChromeRootHandle>();
    await renderOwner({ ref: ownerRef });

    click('toggle-pick');
    act(() => {
      ownerRef.current?.acceptInteractivePick({
        sceneId: interactiveScene.id,
        selector: '#angle-slider',
      });
    });
    click('send');

    expect(mocks.handleUserInterrupt).not.toHaveBeenCalled();
    expect(mocks.sendMessage).toHaveBeenCalledOnce();
    const [, options] = mocks.sendMessage.mock.calls[0] as [
      string,
      {
        elementReference: unknown;
        onResponseAccepted: (response: Response) => void;
      },
    ];
    expect(options.elementReference).toEqual({
      kind: 'interactive_component',
      sceneId: interactiveScene.id,
      selector: '#angle-slider',
    });
    act(() => options.onResponseAccepted(new Response(null)));
    expect(container.querySelector('[data-testid="owner-pill"]')?.textContent).toContain(
      '#angle-slider',
    );
  });

  it('clears the owner draft after manual scene navigation settles', async () => {
    await renderOwner();
    click('toggle-pick');
    click('pick-text');
    expect(container.querySelector('[data-testid="owner-pill"]')).not.toBeNull();

    act(() => {
      (mocks.roundtableProps?.onNextSlide as (() => void) | undefined)?.();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(stageState.setCurrentSceneId).toHaveBeenCalledWith(secondScene.id);

    await rerenderOwner();
    expect(container.querySelector('[data-testid="owner-pill"]')).toBeNull();

    click('send');
    expect(mocks.sendMessage).toHaveBeenCalledWith('Explain this', undefined);
  });

  it('keeps the owner draft while a gated scene navigation has not settled', async () => {
    mocks.topicActive = true;
    await renderOwner();
    click('toggle-pick');
    click('pick-text');

    act(() => {
      (mocks.roundtableProps?.onNextSlide as (() => void) | undefined)?.();
    });

    expect(stageState.setCurrentSceneId).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="owner-pill"]')).not.toBeNull();
  });

  it('clears the owner draft after automatic playback advances the scene', async () => {
    vi.useFakeTimers();
    settingsState.autoPlayLecture = true;
    try {
      await renderOwner();
      click('toggle-pick');
      click('pick-text');
      expect(container.querySelector('[data-testid="owner-pill"]')).not.toBeNull();

      act(() => mocks.engineOptions?.onComplete?.());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1500);
      });
      expect(stageState.setCurrentSceneId).toHaveBeenCalledWith(secondScene.id);

      await rerenderOwner();
      expect(container.querySelector('[data-testid="owner-pill"]')).toBeNull();

      click('send');
      expect(mocks.sendMessage).toHaveBeenCalledWith('Explain this', undefined);
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * The iPad portrait arrangement, which is the one part of the shell that lives
 * in this component rather than in `components/classroom/ipad/`: the three
 * columns keep their positions in the tree and portrait is applied as CSS on
 * top of them, so what has to be verified here is that the arrangement actually
 * follows the orientation and the tabs.
 *
 * The tree stability is the reason it is built this way — see the comment on
 * `portrait` in the component. These tests pin the observable half of it.
 */
describe('PlaybackChromeRoot iPad portrait arrangement', () => {
  let container: HTMLDivElement;
  let root: Root;

  /** Force the orientation query the shell asks for. */
  function stubOrientation(portrait: boolean) {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: query.includes('portrait') ? portrait : false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );
  }

  const pane = (key: string) => container.querySelector(`[data-portrait-pane="${key}"]`);
  const isHidden = (key: string) => pane(key)?.classList.contains('hidden') ?? null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.sidebarProps = undefined;
    mocks.chatProps = undefined;
    // Reset here because the tests below assert its *absence* in portrait, and
    // the outer describes leave it set from their landscape renders.
    mocks.roundtableProps = undefined;
    mocks.proactiveCardProps = undefined;
    mocks.skipDiscussionCalls = 0;
    mocks.confirmDiscussionCalls = 0;
    mocks.setWhiteboardOpenManually.mockClear();
    mocks.engineMode = 'idle';
    stageState.scenes = [scene, secondScene];
    stageState.currentSceneId = scene.id;
    settingsState.autoPlayLecture = false;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  function click(testId: string) {
    act(() => {
      container
        .querySelector(`[data-testid="${testId}"]`)!
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
  }

  async function render() {
    await act(async () => {
      root.render(createElement(PlaybackChromeRoot));
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it('adds the tab bar, the flip control and the roster, and starts on the lesson', async () => {
    stubOrientation(true);
    await render();

    expect(container.querySelector('[data-testid="portrait-tab-bar"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="whiteboard-surface-switch"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="agent-roster-pane"]')).not.toBeNull();

    expect(isHidden('stage')).toBe(false);
    expect(isHidden('scenes')).toBe(true);
    expect(isHidden('talk')).toBe(true);
    expect(isHidden('agents')).toBe(true);
  });

  it('re-homes the rails as full-width panes and drops their drag handles', async () => {
    stubOrientation(true);
    await render();

    // `pane` is what removes the fixed width, the seam border and the resize
    // handle — a 220px rail cannot become a tab without it.
    expect(mocks.sidebarProps?.variant).toBe('pane');
    expect(mocks.chatProps?.variant).toBe('pane');
    // Collapsed is meaningless for a pane: it would leave an empty tab.
    expect(mocks.sidebarProps?.collapsed).toBe(false);
  });

  it('swaps panes from the tab bar without unmounting any of them', async () => {
    stubOrientation(true);
    await render();

    click('portrait-tab-scenes');
    expect(isHidden('scenes')).toBe(false);
    expect(isHidden('stage')).toBe(true);

    click('portrait-tab-talk');
    expect(isHidden('talk')).toBe(false);
    expect(isHidden('scenes')).toBe(true);

    click('portrait-tab-agents');
    expect(isHidden('agents')).toBe(false);
    expect(isHidden('talk')).toBe(true);

    // The chat pane is hidden, never removed: `chatAreaRef` is what starts
    // lectures and discussions, and it goes null on unmount.
    expect(pane('talk')).not.toBeNull();
    expect(container.querySelectorAll('[data-portrait-pane]')).toHaveLength(4);

    click('portrait-tab-stage');
    expect(isHidden('stage')).toBe(false);
  });

  it('leaves the landscape layout alone', async () => {
    stubOrientation(false);
    await render();

    expect(container.querySelector('[data-testid="portrait-tab-bar"]')).toBeNull();
    expect(container.querySelector('[data-testid="agent-roster-pane"]')).toBeNull();
    // The flip control is NOT portrait-only any more: landscape had no visible
    // sign that the lesson could move to the board, only a 24px pencil inside
    // Roundtable's toolbar.
    expect(container.querySelector('[data-testid="whiteboard-surface-switch"]')).not.toBeNull();

    // Nothing is hidden, and the rails are columns again.
    expect(isHidden('stage')).toBe(false);
    expect(isHidden('scenes')).toBe(false);
    expect(isHidden('talk')).toBe(false);
    expect(mocks.sidebarProps?.variant).toBe('column');
    expect(mocks.chatProps?.variant).toBe('column');
  });

  it('hands the transport to the dock in portrait, and back to Roundtable in landscape', async () => {
    stubOrientation(true);
    await render();

    // Portrait: the dock is the transport, and Roundtable is not mounted at all —
    // it would otherwise sit ninety pixels above the dock running the same four
    // controls at 24px.
    expect(container.querySelector('[data-testid="transport-dock"]')).not.toBeNull();
    expect(mocks.roundtableProps).toBeUndefined();

    act(() => root.unmount());
    container.remove();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    stubOrientation(false);
    await render();

    expect(container.querySelector('[data-testid="transport-dock"]')).toBeNull();
    expect(mocks.roundtableProps).toBeDefined();
  });

  it('shows where the narration is, which nothing in the classroom did before', async () => {
    stubOrientation(true);
    stageState.scenes = [
      {
        ...scene,
        actions: [
          { type: 'speech', id: 'a-1', text: 'First' },
          { type: 'speech', id: 'a-2', text: 'Second' },
          { type: 'speech', id: 'a-3', text: 'Third' },
          { type: 'speech', id: 'a-4', text: 'Fourth' },
        ],
      },
      secondScene,
    ] as never;
    await render();

    const bar = container.querySelector('[data-testid="transport-progress"]');
    // Action cursor starts at 0, so the first of four is showing.
    expect(bar?.getAttribute('aria-valuenow')).toBe('25');
    expect(container.querySelector('[data-testid="transport-dock"]')?.textContent).toContain(
      '01/04',
    );
  });

  it('flips the surface from the control, and refuses to latch on a no-op', async () => {
    stubOrientation(false);
    await render();

    // Asked for the surface that is already showing: no write at all. A write
    // would go through `setWhiteboardOpenManually`, which permanently unlatches
    // the student from following the lesson.
    click('surface-slide');
    expect(mocks.setWhiteboardOpenManually).not.toHaveBeenCalled();

    click('surface-board');
    expect(mocks.setWhiteboardOpenManually).toHaveBeenCalledWith(true);
  });

  it('arms the flip gesture in portrait only, where nothing else scrolls', async () => {
    stubOrientation(true);
    await render();
    expect(pane('stage')?.className).toContain('touch-none');

    act(() => root.unmount());
    container.remove();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    stubOrientation(false);
    await render();
    // Landscape keeps Roundtable's scrollable discussion list in this subtree.
    expect(pane('stage')?.className).not.toContain('touch-none');
  });

  it('turns the page on an upward swipe over the stage', async () => {
    stubOrientation(true);
    await render();

    const stage = pane('stage')!;
    const press = (type: string, y: number) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: 300,
        clientY: y,
      });
      Object.defineProperty(event, 'pointerType', { value: 'touch' });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      return event;
    };

    act(() => {
      stage.dispatchEvent(press('pointerdown', 500));
      stage.dispatchEvent(press('pointerup', 420));
    });

    expect(mocks.setWhiteboardOpenManually).toHaveBeenCalledWith(true);
  });

  it('keeps a triggered discussion answerable in portrait', async () => {
    // The engine pauses at a trigger until confirmDiscussion() or
    // skipDiscussion() runs, and the auto-skip timer lives inside the card —
    // so if portrait mounted no card, the lesson would wait forever.
    stubOrientation(true);
    await render();

    await act(async () => {
      mocks.engineOptions?.onProactiveShow?.({
        id: 'trigger-1',
        question: '那 1 到底算不算质数？',
        prompt: '想想看',
        agentId: 'default-2',
      });
    });

    // The card itself is portaled and positions itself from an anchor rect in a
    // requestAnimationFrame tick, so what is pinned here is the wiring: portrait
    // mounted it, and its Skip reaches the engine. Without that call the engine
    // stays paused on the trigger and the lesson never resumes.
    expect(mocks.proactiveCardProps).toBeDefined();
    expect(mocks.proactiveCardProps?.anchorRef).toBeDefined();

    act(() => (mocks.proactiveCardProps?.onSkip as (() => void) | undefined)?.());
    expect(mocks.skipDiscussionCalls).toBe(1);

    act(() => (mocks.proactiveCardProps?.onListen as (() => void) | undefined)?.());
    expect(mocks.confirmDiscussionCalls).toBe(1);
  });
});
