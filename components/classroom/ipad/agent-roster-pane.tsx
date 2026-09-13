'use client';

import type { AgentConfig } from '@/lib/orchestration/registry/types';
import type { Participant } from '@/lib/types/roundtable';
import { AvatarDisplay } from '@/components/ui/avatar-display';
import { cn } from '@/lib/utils';

/**
 * The 成员 pane — the classroom's cast, as a full-width list.
 *
 * New rather than reused: the only roster in the repo is
 * `components/edit/AgentsView/AgentRosterPanel.tsx`, which is an editor by
 * construction (contentEditable names, persona textareas, reorder, add/remove)
 * and materialises from `stage.generatedAgentConfigs` rather than from the
 * playback selection this pane must reflect. The avatar row in `Roundtable` is
 * the closest rendering, but it is a horizontal hover-card strip inside the
 * footer, not a list.
 *
 * Read-only on purpose: a student changing the cast is not a thing this screen
 * does, and an affordance that looked editable would be a lie.
 */
export function AgentRosterPane({
  participants,
  agents,
  labels,
}: {
  /** Already sorted teacher-first by `agentsToParticipants`. */
  participants: Participant[];
  /** Full configs, for the role blurb and the per-agent colour. */
  agents: AgentConfig[];
  labels: { title: string; teacher: string; student: string; you: string };
}) {
  const agentById = new Map(agents.map((agent) => [agent.id, agent]));

  return (
    <div
      data-testid="agent-roster-pane"
      className="flex h-full w-full flex-col overflow-hidden bg-white dark:bg-gray-900"
    >
      <h2 className="shrink-0 px-4 pt-4 pb-2 text-[11px] font-semibold tracking-wider text-gray-400 uppercase">
        {labels.title}
      </h2>
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-4">
        {participants.map((participant) => {
          const agent = agentById.get(participant.id);
          const roleLabel =
            participant.role === 'teacher'
              ? labels.teacher
              : participant.role === 'user'
                ? labels.you
                : labels.student;

          return (
            <li
              key={participant.id}
              data-testid={`roster-entry-${participant.id}`}
              className="flex items-start gap-3 rounded-xl px-3 py-2.5"
            >
              <span
                className="mt-0.5 size-10 shrink-0 overflow-hidden rounded-full ring-2"
                // The per-agent colour is data, not a Tailwind class, so it has
                // to be inline. It is the same colour the classroom uses to mark
                // who is speaking, which is what makes the roster readable
                // against the lesson.
                style={{ boxShadow: `0 0 0 2px ${agent?.color ?? '#d1d5db'}` }}
              >
                <AvatarDisplay src={participant.avatar} alt={participant.name} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium text-gray-900 dark:text-gray-100">
                    {participant.name}
                  </span>
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium',
                      participant.role === 'teacher'
                        ? 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300'
                        : 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400',
                    )}
                  >
                    {roleLabel}
                  </span>
                </div>
                {agent?.role && (
                  <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-gray-500 dark:text-gray-400">
                    {agent.role}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
