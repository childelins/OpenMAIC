// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The two first screens of the app, and the rule that separates them.
 *
 * `app/page.tsx` is one component holding both the composer and the library, so
 * what is verified here is which one is showing and what the student can reach
 * from it — not how either is styled. Every leaf is stubbed; the logic under
 * test (the initial read, the landing decision, the view switch) is real.
 */
const mocks = vi.hoisted(() => ({
  listStages: vi.fn(),
  listFolders: vi.fn(),
  push: vi.fn(),
  courseClicks: 0,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock('@/lib/hooks/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'en-US', setLocale: vi.fn() }),
}));

vi.mock('@/lib/hooks/use-theme', () => ({
  useTheme: () => ({ theme: 'light', setTheme: vi.fn() }),
}));

vi.mock('@/lib/hooks/use-draft-cache', () => ({
  useDraftCache: () => ({ draft: '', setDraft: vi.fn(), clearDraft: vi.fn() }),
}));

vi.mock('@/lib/utils/stage-storage', () => ({
  listStages: mocks.listStages,
  listFolders: mocks.listFolders,
  getFirstSlideByStages: vi.fn(async () => ({})),
  revokeThumbnailSlideMediaUrls: vi.fn(),
  deleteStageData: vi.fn(),
  renameStage: vi.fn(),
  createFolder: vi.fn(),
  renameFolder: vi.fn(),
  deleteFolder: vi.fn(),
  setStageFolder: vi.fn(),
  FolderNameError: class extends Error {},
}));

vi.mock('@/lib/utils/image-storage', () => ({
  deleteDocumentBlob: vi.fn(),
  storeDocumentBlob: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

// Stores: only the slices the entry page reads.
vi.mock('@/lib/store/settings', () => {
  const state = {
    providersConfig: {},
    selectedAgentIds: [],
    sidebarCollapsed: false,
    chatAreaWidth: 320,
    chatAreaCollapsed: false,
    setSidebarCollapsed: vi.fn(),
    setChatAreaWidth: vi.fn(),
    setChatAreaCollapsed: vi.fn(),
  };
  const store = (selector: (s: typeof state) => unknown) => selector(state);
  return { useSettingsStore: Object.assign(store, { getState: () => state }) };
});

vi.mock('@/lib/store/settings-validation', () => ({ hasUsableLLMProvider: () => true }));

vi.mock('@/lib/store/user-profile', () => {
  const state = { avatar: 'a', displayName: 'Sam', setAvatar: vi.fn(), setDisplayName: vi.fn() };
  const store = (selector: (s: typeof state) => unknown) => selector(state);
  return {
    useUserProfileStore: Object.assign(store, { getState: () => state }),
    AVATAR_OPTIONS: [],
  };
});

vi.mock('@/lib/store/media-generation', () => {
  const state = { tasks: {}, revokeObjectUrls: vi.fn(), setState: vi.fn() };
  const store = Object.assign(() => state, {
    getState: () => state,
    setState: vi.fn(),
  });
  return { useMediaGenerationStore: store };
});

// Leaf UI: stubbed so the test is about which screen shows, not what is on it.
vi.mock('@/components/settings', () => ({ SettingsDialog: () => null }));
vi.mock('@/components/language-switcher', () => ({ LanguageSwitcher: () => null }));
vi.mock('@/components/generation/generation-toolbar', () => ({
  GenerationToolbar: () => createElement('div', { 'data-testid': 'generation-toolbar' }),
}));
vi.mock('@/components/agent/agent-bar', () => ({ AgentBar: () => null }));
vi.mock('@/components/generation/interactive-mode-button', () => ({
  InteractiveModeButton: () => null,
}));
vi.mock('@/components/workbench/ProBadge', () => ({ ProBadge: () => null }));
vi.mock('@/components/audio/speech-button', () => ({ SpeechButton: () => null }));
vi.mock('@/components/discovery/folder-dialogs', () => ({ NewFolderDialog: () => null }));
vi.mock('@/components/discovery/move-to-folder-menu', () => ({ MoveToFolderMenu: () => null }));
vi.mock('@/components/discovery/folder-card', () => ({ FolderCard: () => null }));
vi.mock('@/components/slide-renderer/SlideThumbnail', () => ({ SlideThumbnail: () => null }));
vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children?: unknown }) => children,
  TooltipTrigger: ({ children }: { children?: unknown }) => children,
  TooltipContent: () => null,
  TooltipProvider: ({ children }: { children?: unknown }) => children,
}));

vi.mock('@/lib/import/use-import-classroom', () => ({
  useImportClassroom: () => ({ importClassroom: vi.fn(), importing: false }),
}));
vi.mock('@/lib/import/use-import-pptx', () => ({
  useImportPptx: () => ({ importPptx: vi.fn(), importing: false }),
}));
vi.mock('@/lib/workbench/pro-swap', () => ({
  arrivedByProSwap: () => false,
  startProSwap: vi.fn(),
}));
vi.mock('@/lib/workbench/workspace-session-memory', () => ({
  readLastWorkspaceSessionId: () => null,
  workspaceResumeHref: () => '/workspace',
}));
vi.mock('@/lib/config/feature-flags', () => ({
  isProWorkbenchEnabled: () => false,
  isPptxImportEnabled: () => false,
  shouldShowVocationalTestUi: () => false,
}));

import HomePage from '@/app/page';

const course = {
  id: 'c-1',
  name: 'Prime numbers',
  sceneCount: 3,
  createdAt: 1,
  updatedAt: 2,
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function render() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(HomePage));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

const byId = (testId: string) => container!.querySelector(`[data-testid="${testId}"]`);
function click(testId: string) {
  act(() => {
    byId(testId)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  mocks.listStages.mockReset().mockResolvedValue([]);
  mocks.listFolders.mockReset().mockResolvedValue([]);
  mocks.push.mockReset();
  window.localStorage.clear();
  // jsdom logs "Not implemented" for this and the page calls it on mount.
  vi.stubGlobal('scrollTo', vi.fn());
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  vi.unstubAllGlobals();
});

describe('entry screen', () => {
  it('shows the composer for a first-time student', async () => {
    await render();

    expect(byId('entry-splash')).toBeNull();
    expect(
      container!.querySelector('[data-testid="generation-toolbar"]')!.closest('.hidden'),
    ).toBeNull();
    expect(byId('new-classroom-tile')).toBeNull();
    // The composer is present and not hidden.
    expect(container!.textContent).not.toContain('libraryLoadFailed');
    expect(container!.querySelectorAll('[data-testid="library-error"]')).toHaveLength(0);
  });

  it('shows the library when courses exist, with the composer hidden not unmounted', async () => {
    mocks.listStages.mockResolvedValue([course]);
    await render();

    expect(byId('new-classroom-tile')).not.toBeNull();
    // The composer keeps its DOM: a half-typed prompt survives the trip.
    const composer = container!.querySelector('[data-testid="generation-toolbar"]');
    expect(composer).not.toBeNull();
    expect(composer!.closest('.hidden')).not.toBeNull();
  });

  it('sends the student to the composer from the last tile in the grid', async () => {
    mocks.listStages.mockResolvedValue([course]);
    await render();

    click('new-classroom-tile');

    // The composer is no longer hidden, and the way back appeared.
    const composer = container!.querySelector('[data-testid="generation-toolbar"]')!;
    expect(composer.closest('.hidden')).toBeNull();
    expect(byId('back-to-library')).not.toBeNull();
  });

  it('leaves the way back out of the composer when there is no library', async () => {
    await render();

    expect(byId('back-to-library')).toBeNull();
  });

  it('leaves no course action reachable only by hovering', async () => {
    // iPad has no hover. Every per-course control must therefore be visible to
    // a coarse pointer, not revealed by one — `pointer-coarse:opacity-100` is
    // the mechanism this repo already used for the move-to-folder button, and
    // rename/delete had simply never been given it.
    mocks.listStages.mockResolvedValue([course]);
    await render();

    const controls = ['classroom.delete', 'classroom.rename'].map((label) =>
      container!.querySelector(`[aria-label="${label}"]`),
    );
    for (const control of controls) {
      expect(control).not.toBeNull();
      expect(control!.className).toContain('pointer-coarse:opacity-100');
      // 36px, against the 28px these were. jsdom does no layout, so this pins
      // the utility rather than a measured box.
      expect(control!.className).toContain('size-9');
    }
  });

  it('keeps the composer out of the way while the answer is unknown', async () => {
    // Nothing about "has this student been here before" is knowable on the
    // first paint, so neither screen may show — a composer that flashes and
    // then disappears is the thing the splash exists to prevent.
    let release: (courses: unknown[]) => void = () => {};
    mocks.listStages.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    await render();

    expect(byId('entry-splash')).not.toBeNull();
    expect(
      container!.querySelector('[data-testid="generation-toolbar"]')!.closest('.hidden'),
    ).not.toBeNull();

    await act(async () => {
      release([]);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(byId('entry-splash')).toBeNull();
    expect(
      container!.querySelector('[data-testid="generation-toolbar"]')!.closest('.hidden'),
    ).toBeNull();
  });

  it('reports an unreadable course list instead of an empty one', async () => {
    // The whole point of the error state: this must not look like "no courses".
    mocks.listStages.mockRejectedValue(new Error('offline'));
    await render();

    expect(byId('library-error')).not.toBeNull();
    // And the composer must not be what the student is looking at.
    const composer = container!.querySelector('[data-testid="generation-toolbar"]');
    expect(composer?.closest('.hidden')).not.toBeNull();
  });

  it('retries the same read from the error state', async () => {
    mocks.listStages.mockRejectedValueOnce(new Error('offline'));
    await render();
    expect(byId('library-error')).not.toBeNull();

    mocks.listStages.mockResolvedValue([course]);
    click('library-retry');
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(byId('library-error')).toBeNull();
    expect(byId('new-classroom-tile')).not.toBeNull();
  });
});
