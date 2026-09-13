// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useIsPortrait, useMediaQuery } from '@/lib/hooks/use-media-query';

/**
 * `useSyncExternalStore` is what keeps the classroom from painting the wrong
 * layout first: the server has no `matchMedia`, so it declares a snapshot and
 * React re-reads the client one during hydration. These tests cover the client
 * half — that the hook reports the query and follows it when it changes.
 */
const listeners = new Set<() => void>();
let matches = false;

function stubMatchMedia() {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      get matches() {
        return matches;
      },
      media: query,
      onchange: null,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
      addListener: (listener: () => void) => listeners.add(listener),
      removeListener: (listener: () => void) => listeners.delete(listener),
      dispatchEvent: () => false,
    })),
  );
}

function setMatches(next: boolean) {
  matches = next;
  act(() => {
    listeners.forEach((listener) => listener());
  });
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function Value({ value }: { value: boolean }) {
  return createElement('span', { 'data-testid': 'value' }, String(value));
}

// Split rather than one component taking a flag: a conditional hook call is a
// lint error, and rightly so.
function QueryProbe({ query }: { query: string }) {
  return createElement(Value, { value: useMediaQuery(query) });
}

function PortraitProbe() {
  return createElement(Value, { value: useIsPortrait() });
}
function render(node: Parameters<Root['render']>[0]) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(node);
  });
  return container.querySelector('[data-testid="value"]')!.textContent;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  listeners.clear();
  matches = false;
  stubMatchMedia();
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  vi.unstubAllGlobals();
});

describe('useMediaQuery', () => {
  it('reports whether the query matches', () => {
    matches = true;
    expect(render(createElement(QueryProbe, { query: '(orientation: portrait)' }))).toBe('true');

    act(() => root!.unmount());
    container!.remove();
    matches = false;
    expect(render(createElement(QueryProbe, { query: '(orientation: portrait)' }))).toBe('false');
  });

  it('follows the query when it changes', () => {
    expect(render(createElement(QueryProbe, { query: '(orientation: portrait)' }))).toBe('false');

    setMatches(true);
    expect(container!.querySelector('[data-testid="value"]')!.textContent).toBe('true');

    setMatches(false);
    expect(container!.querySelector('[data-testid="value"]')!.textContent).toBe('false');
  });

  it('stops listening once unmounted', () => {
    render(createElement(QueryProbe, { query: '(orientation: portrait)' }));
    expect(listeners.size).toBe(1);

    act(() => root!.unmount());

    expect(listeners.size).toBe(0);
  });
});

describe('useIsPortrait', () => {
  it('asks about orientation, not width', () => {
    render(createElement(PortraitProbe));

    const queries = (
      window.matchMedia as unknown as { mock: { calls: string[][] } }
    ).mock.calls.map((call) => call[0]);
    expect(queries).toContain('(orientation: portrait)');
  });

  it('follows a rotation', () => {
    expect(render(createElement(PortraitProbe))).toBe('false');

    setMatches(true);

    expect(container!.querySelector('[data-testid="value"]')!.textContent).toBe('true');
  });
});
