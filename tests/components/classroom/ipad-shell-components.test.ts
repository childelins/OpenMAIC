// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PortraitTabBar } from '@/components/classroom/ipad/portrait-tab-bar';
import { AgentRosterPane } from '@/components/classroom/ipad/agent-roster-pane';
import { WhiteboardSurfaceSwitch } from '@/components/classroom/ipad/whiteboard-surface-switch';

/**
 * The pieces the iPad portrait shell is assembled from. Each one is only
 * meaningful in portrait, so they are verified here rather than through the
 * classroom, which needs a loaded course to render at all.
 */
let container: HTMLDivElement | null = null;
let root: Root | null = null;

function render(node: Parameters<Root['render']>[0]) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(node);
  });
  return container;
}

function click(testId: string) {
  act(() => {
    container!
      .querySelector(`[data-testid="${testId}"]`)!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  vi.unstubAllGlobals();
});

describe('PortraitTabBar', () => {
  const labels = { stage: '课堂', scenes: '场景', agents: '成员', talk: '讨论' };

  it('renders every pane and marks only the active one', () => {
    render(createElement(PortraitTabBar, { value: 'stage', onChange: vi.fn(), labels }));

    for (const key of ['stage', 'scenes', 'agents', 'talk']) {
      expect(container!.querySelector(`[data-testid="portrait-tab-${key}"]`)).not.toBeNull();
    }
    expect(
      container!.querySelector('[data-testid="portrait-tab-stage"]')!.getAttribute('aria-current'),
    ).toBe('page');
    expect(
      container!.querySelector('[data-testid="portrait-tab-scenes"]')!.getAttribute('aria-current'),
    ).toBeNull();
  });

  it('reports the pane the student picked', () => {
    const onChange = vi.fn();
    render(createElement(PortraitTabBar, { value: 'stage', onChange, labels }));

    click('portrait-tab-talk');

    expect(onChange).toHaveBeenCalledWith('talk');
  });

  it('badges a pane with something waiting, but not while it is showing', () => {
    render(
      createElement(PortraitTabBar, {
        value: 'stage',
        onChange: vi.fn(),
        labels,
        badges: { talk: true },
      }),
    );
    expect(container!.querySelectorAll('[data-testid="portrait-tab-talk"] span')).toHaveLength(1);

    act(() => root!.unmount());
    container!.remove();
    render(
      createElement(PortraitTabBar, {
        value: 'talk',
        onChange: vi.fn(),
        labels,
        badges: { talk: true },
      }),
    );
    // No badge on the pane the student is already looking at.
    expect(container!.querySelectorAll('[data-testid="portrait-tab-talk"] span')).toHaveLength(0);
  });
});

describe('AgentRosterPane', () => {
  const labels = { title: '成员', teacher: '老师', student: '同学', you: '你' };
  const participants = [
    { id: 'a-1', name: '陈老师', role: 'teacher' as const, avatar: '👩‍🏫', isOnline: true },
    { id: 'a-2', name: '小明', role: 'student' as const, avatar: '🧑', isOnline: true },
    { id: 'user', name: '我', role: 'user' as const, avatar: '/avatars/user.png', isOnline: true },
  ];
  const agents = [
    { id: 'a-1', role: '主讲老师', color: '#a855f7' },
    { id: 'a-2', role: '同学', color: '#38bdf8' },
  ] as never;

  it('lists the cast with a role label and the agent blurb', () => {
    render(createElement(AgentRosterPane, { participants, agents, labels }));

    expect(container!.querySelector('[data-testid="roster-entry-a-1"]')?.textContent).toContain(
      '陈老师',
    );
    expect(container!.querySelector('[data-testid="roster-entry-a-1"]')?.textContent).toContain(
      '老师',
    );
    expect(container!.querySelector('[data-testid="roster-entry-a-1"]')?.textContent).toContain(
      '主讲老师',
    );
    expect(container!.querySelector('[data-testid="roster-entry-a-2"]')?.textContent).toContain(
      '同学',
    );
    expect(container!.querySelector('[data-testid="roster-entry-user"]')?.textContent).toContain(
      '你',
    );
  });

  it('renders no editing affordance', () => {
    render(createElement(AgentRosterPane, { participants, agents, labels }));

    // A student changing the cast is not a thing this screen does, so there
    // must be nothing that looks like it does.
    expect(container!.querySelectorAll('input, textarea, select, button')).toHaveLength(0);
  });

  it('survives an agent that is not in the registry', () => {
    render(
      createElement(AgentRosterPane, {
        participants: [
          { id: 'ghost', name: '未知', role: 'student' as const, avatar: '❓', isOnline: true },
        ],
        agents: [],
        labels,
      }),
    );

    expect(container!.querySelector('[data-testid="roster-entry-ghost"]')?.textContent).toContain(
      '未知',
    );
  });
});

describe('WhiteboardSurfaceSwitch', () => {
  const labels = { slide: '课件', board: '白板', group: '切换', recommended: '老师翻到白板了' };
  const dot = () => container!.querySelector('[data-testid="surface-board-recommendation-dot"]');

  it('marks the surface that is showing', () => {
    render(
      createElement(WhiteboardSurfaceSwitch, {
        surface: 'board',
        onSurface: vi.fn(),
        recommendationPending: false,
        labels,
      }),
    );

    expect(
      container!.querySelector('[data-testid="surface-board"]')!.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      container!.querySelector('[data-testid="surface-slide"]')!.getAttribute('aria-pressed'),
    ).toBe('false');
  });

  it('reports the surface the student picked', () => {
    const onSurface = vi.fn();
    render(
      createElement(WhiteboardSurfaceSwitch, {
        surface: 'slide',
        onSurface,
        recommendationPending: false,
        labels,
      }),
    );

    click('surface-board');

    expect(onSurface).toHaveBeenCalledWith('board');
  });

  it('hints that the lesson moved to the board without switching to it', () => {
    const onSurface = vi.fn();
    render(
      createElement(WhiteboardSurfaceSwitch, {
        surface: 'slide',
        onSurface,
        recommendationPending: true,
        labels,
      }),
    );

    expect(dot()).not.toBeNull();
    // The hint is a hint: rendering it must not have moved anything.
    expect(onSurface).not.toHaveBeenCalled();
    expect(
      container!.querySelector('[data-testid="surface-slide"]')!.getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('drops the hint once the student is on the board', () => {
    render(
      createElement(WhiteboardSurfaceSwitch, {
        surface: 'board',
        onSurface: vi.fn(),
        recommendationPending: true,
        labels,
      }),
    );

    expect(dot()).toBeNull();
  });

  it('shows no hint when the lesson has not moved', () => {
    render(
      createElement(WhiteboardSurfaceSwitch, {
        surface: 'slide',
        onSurface: vi.fn(),
        recommendationPending: false,
        labels,
      }),
    );

    expect(dot()).toBeNull();
  });
});
