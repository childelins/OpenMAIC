// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSurfaceGesture } from '@/lib/hooks/use-surface-gesture';

/**
 * The vertical flip's recognition rules. Everything here is about what must
 * *not* flip the surface: a trackpad selection, a two-finger accident, a stroke
 * on the whiteboard, a horizontal swipe. The happy path is two of these tests;
 * the rest are the guards.
 *
 * Driven through real DOM events rather than by capturing the handlers a render
 * produced — React's synthetic pointer layer is part of what is being tested,
 * and it keeps this file free of the lint escape hatch that capturing would
 * need.
 */

function Probe({
  enabled,
  onFlip,
  threshold,
  exempt,
}: {
  enabled: boolean;
  onFlip: (surface: 'slide' | 'board') => void;
  threshold?: number;
  exempt?: boolean;
}) {
  const handlers = useSurfaceGesture({ enabled, onFlip, threshold });
  return createElement(
    'div',
    { 'data-testid': 'surface', ...handlers },
    exempt ? createElement('div', { 'data-testid': 'exempt', 'data-gesture-exempt': '' }) : null,
  );
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function render(node: Parameters<Root['render']>[0]) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(node);
  });
}

function press(
  type: 'pointerdown' | 'pointerup' | 'pointercancel',
  x: number,
  y: number,
  { pointerId = 1, pointerType = 'touch', testId = 'surface' }: Record<string, unknown> = {},
) {
  const selector = `[data-testid="${String(testId)}"]`;
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  act(() => {
    container!.querySelector(selector)!.dispatchEvent(event);
  });
}

/** A full press-and-release over the surface. */
function swipe(from: [number, number], to: [number, number], extra: Record<string, unknown> = {}) {
  press('pointerdown', from[0], from[1], extra);
  press('pointerup', to[0], to[1], extra);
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

describe('useSurfaceGesture', () => {
  it('flips to the board on an upward swipe and back on a downward one', () => {
    const onFlip = vi.fn();
    render(createElement(Probe, { enabled: true, onFlip }));

    swipe([100, 400], [100, 320]);
    expect(onFlip).toHaveBeenLastCalledWith('board');

    swipe([100, 320], [100, 400]);
    expect(onFlip).toHaveBeenLastCalledWith('slide');
    expect(onFlip).toHaveBeenCalledTimes(2);
  });

  it('ignores a drag shorter than the threshold', () => {
    const onFlip = vi.fn();
    render(createElement(Probe, { enabled: true, onFlip }));

    swipe([100, 400], [100, 350]);

    expect(onFlip).not.toHaveBeenCalled();
  });

  it('respects a caller-supplied threshold', () => {
    const onFlip = vi.fn();
    render(createElement(Probe, { enabled: true, onFlip, threshold: 20 }));

    swipe([100, 400], [100, 370]);

    expect(onFlip).toHaveBeenCalledWith('board');
  });

  it('stays silent on a horizontal swipe', () => {
    // There is no horizontal gesture to explain, so nothing happens — not even
    // a hint. Horizontal scene swiping was rejected precisely because
    // interactive scenes claim that axis.
    const onFlip = vi.fn();
    render(createElement(Probe, { enabled: true, onFlip }));

    swipe([100, 400], [220, 380]);

    expect(onFlip).not.toHaveBeenCalled();
  });

  it('ignores a swipe that starts on an exempt surface', () => {
    // The whiteboard and the interactive scene host both mark themselves; their
    // own pointer handling is the reason they exist.
    const onFlip = vi.fn();
    render(createElement(Probe, { enabled: true, onFlip, exempt: true }));

    swipe([100, 400], [100, 320], { testId: 'exempt' });

    expect(onFlip).not.toHaveBeenCalled();
  });

  it('ignores a mouse drag', () => {
    // A 64px trackpad drag is a text selection. Only a finger or a pencil turns
    // the page.
    const onFlip = vi.fn();
    render(createElement(Probe, { enabled: true, onFlip }));

    swipe([100, 400], [100, 320], { pointerType: 'mouse' });

    expect(onFlip).not.toHaveBeenCalled();
  });

  it('does nothing while disabled', () => {
    const onFlip = vi.fn();
    render(createElement(Probe, { enabled: false, onFlip }));

    swipe([100, 400], [100, 320]);

    expect(onFlip).not.toHaveBeenCalled();
  });

  it('lets a second finger abandon the gesture rather than vote', () => {
    const onFlip = vi.fn();
    render(createElement(Probe, { enabled: true, onFlip }));

    // Second finger lands 40px above the first. It must not move the origin, or
    // releasing the first would read as a swipe.
    press('pointerdown', 100, 400, { pointerId: 1 });
    press('pointerdown', 100, 360, { pointerId: 2 });
    press('pointerup', 100, 320, { pointerId: 2 });

    expect(onFlip).not.toHaveBeenCalled();
  });

  it('drops the gesture when the pointer is cancelled', () => {
    const onFlip = vi.fn();
    render(createElement(Probe, { enabled: true, onFlip }));

    press('pointerdown', 100, 400);
    press('pointercancel', 100, 400);
    press('pointerup', 100, 320);

    expect(onFlip).not.toHaveBeenCalled();
  });

  it('ignores a release with no matching press', () => {
    const onFlip = vi.fn();
    render(createElement(Probe, { enabled: true, onFlip }));

    press('pointerup', 100, 320);

    expect(onFlip).not.toHaveBeenCalled();
  });
});
