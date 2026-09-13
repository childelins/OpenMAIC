import { describe, expect, it } from 'vitest';

import { resolveEntryView } from '@/lib/classroom/entry-view';
import type { StageListItem } from '@/lib/utils/stage-storage';

const course = { id: 'c-1', name: 'Prime numbers', sceneCount: 3 } as StageListItem;

describe('resolveEntryView', () => {
  it('opens the composer for a student who has never generated anything', () => {
    expect(resolveEntryView([], 0)).toBe('create');
  });

  it('opens the library as soon as one course exists', () => {
    expect(resolveEntryView([course], 0)).toBe('library');
  });

  it('treats a folder with no courses as having been here before', () => {
    // The folder is a place the student made; the library is where it lives.
    expect(resolveEntryView([], 2)).toBe('library');
  });

  it('sends an unreadable list to the library, not to the composer', () => {
    // The rule this whole module exists for. `null` is "could not read", and an
    // empty composer at that moment reads as "all my lessons are gone"; the
    // library's own error state says what actually happened.
    expect(resolveEntryView(null, 0)).toBe('library');
    expect(resolveEntryView(null, 5)).toBe('library');
  });
});
