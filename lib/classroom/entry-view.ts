import type { StageListItem } from '@/lib/utils/stage-storage';

/** Which of the two first screens the app opens on. */
export type EntryView = 'create' | 'library';

/**
 * Decide the landing screen from the first honest course-list read.
 *
 * The rule that matters is the first branch, and it is not about counts:
 *
 * - `null` means **the list could not be read**, which is not the same as zero
 *   courses. Editing a prompt into existence is the wrong answer for a student
 *   who has lessons — to them an empty composer reads as "all my lessons are
 *   gone". So an unreadable list lands on the library, whose own error state
 *   says what actually happened.
 * - An empty list that *was* read means exactly one thing: nothing has been
 *   generated yet. The composer is then the whole page.
 * - A folder with no courses still counts as having been here before: it is a
 *   place the student made, and the library is where it lives.
 */
export function resolveEntryView(courses: StageListItem[] | null, folderCount: number): EntryView {
  if (courses === null) return 'library';
  return courses.length > 0 || folderCount > 0 ? 'library' : 'create';
}
