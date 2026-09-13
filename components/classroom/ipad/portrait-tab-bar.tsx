'use client';

import { Hand, Layers, MonitorPlay, Users } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * Which pane the portrait classroom is showing. The stage pane is the default
 * and the only one that renders the lesson; the other three are the desktop
 * columns re-homed as full-width tabs, because at 768px wide the three columns
 * left roughly 208px for the slide.
 */
export type PortraitPane = 'stage' | 'scenes' | 'agents' | 'talk';

const PANES: ReadonlyArray<{ key: PortraitPane; labelKey: string; Icon: typeof Layers }> = [
  { key: 'stage', labelKey: 'classroom.tabs.stage', Icon: MonitorPlay },
  { key: 'scenes', labelKey: 'classroom.tabs.scenes', Icon: Layers },
  { key: 'agents', labelKey: 'classroom.tabs.agents', Icon: Users },
  { key: 'talk', labelKey: 'classroom.tabs.talk', Icon: Hand },
];

/**
 * Bottom navigation for the portrait shell.
 *
 * Deliberately a tab bar rather than the drawer the rejected prototype variant A
 * used: nothing is removed in portrait, only re-arranged, so the student can
 * still see the whole course structure and reach the discussion without hunting
 * for a gesture.
 *
 * Targets are 56px tall on purpose. The desktop transport buttons are 24px,
 * which is below what a finger can hit reliably — the tab bar is the first
 * control in the classroom built for touch rather than for a cursor.
 */
export function PortraitTabBar({
  value,
  onChange,
  labels,
  badges,
}: {
  value: PortraitPane;
  onChange: (pane: PortraitPane) => void;
  /** Already-translated labels, keyed by pane. */
  labels: Record<PortraitPane, string>;
  /** Panes that have something waiting, e.g. an unseen discussion message. */
  badges?: Partial<Record<PortraitPane, boolean>>;
}) {
  return (
    <nav
      data-testid="portrait-tab-bar"
      aria-label={labels.stage}
      className="flex shrink-0 border-t border-gray-200 bg-white/95 backdrop-blur-xl dark:border-gray-800 dark:bg-gray-900/95 pb-[env(safe-area-inset-bottom)]"
    >
      {PANES.map(({ key, Icon }) => {
        const active = value === key;
        return (
          <button
            key={key}
            type="button"
            data-testid={`portrait-tab-${key}`}
            aria-current={active ? 'page' : undefined}
            onClick={() => onChange(key)}
            className={cn(
              'relative flex min-h-[3.5rem] flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors',
              active
                ? 'text-purple-600 dark:text-purple-400'
                : 'text-gray-400 active:bg-gray-100 dark:text-gray-500 dark:active:bg-gray-800',
            )}
          >
            <Icon className="size-5" />
            {labels[key]}
            {badges?.[key] && !active && (
              <span className="absolute top-2 right-1/2 mr-[-1.1rem] size-1.5 rounded-full bg-amber-500" />
            )}
          </button>
        );
      })}
    </nav>
  );
}
