'use client';

/**
 * PROTOTYPE — three structurally different iPad classroom shells.
 *
 * Question being answered: *how should the classroom be arranged on an iPad?*
 * Not "what colour", not "what copy" — where does the chrome live, and what
 * does the student do with their hands.
 *
 * The three disagree about structure, not styling:
 *
 *   A — 沉浸舞台    One surface. The slide IS the screen; every other affordance
 *                   lives in a pull-up sheet. Portrait-friendly. Chrome is
 *                   dismissible, so the default state is "content only".
 *   B — 双栏工作台  Two panes. The slide and the conversation are both always
 *                   present; nothing is hidden behind a gesture. Landscape-
 *                   first, dense, closest to the desktop app's information
 *                   hierarchy. Portrait folds the rail into a bottom tab bar.
 *   C — 翻页书      One thing at a time, two axes of navigation. Horizontal
 *                   swipe = next scene, vertical swipe = flip between the
 *                   slide surface and the whiteboard/discussion surface. No
 *                   lists anywhere; navigation is pure direct manipulation.
 *
 * Deliberately no shared `<Layout>`: only the slide renderer and the fixture
 * data are shared. Each variant owns its own arrangement, which is the point —
 * a shared layout would make the three agree about the very thing under review.
 *
 * Stubs, called out so nobody mistakes them for implemented behaviour:
 *   - narration advances on a timer, it does not play audio
 *   - the whiteboard surface in C is a placeholder, not the real whiteboard
 *   - the discussion thread is fixture text; posting does nothing
 *   - agent avatars are plain <img>; the real app resolves them differently
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Hand,
  Layers,
  Mic,
  MonitorPlay,
  Pause,
  PenLine,
  Play,
  Send,
  Users,
} from 'lucide-react';
import { SlideCanvas } from '@openmaic/renderer';
import { cn } from '@/lib/utils';

import type { PrototypeAgent, PrototypeScene } from './fixture';

export interface VariantProps {
  scenes: PrototypeScene[];
  agents: PrototypeAgent[];
  sceneIndex: number;
  onSceneIndex: (index: number) => void;
  playing: boolean;
  onPlaying: (playing: boolean) => void;
  /** Which narration line within the scene is current. Owned by the route. */
  lineIndex: number;
}

/** Fixture discussion, so the thread has real length without a backend. */
const THREAD = [
  { agent: 'default-4', text: '那 1 到底算不算质数？定义里说“大于 1”…' },
  { agent: 'default-1', text: '对，这就是第一个规则。1 只有 1 个约数，所以它不是。' },
  { agent: 'default-6', text: '所以 2 是最小的质数，也是唯一的偶质数？' },
  { agent: 'default-1', text: '正确。这也是为什么 2 要单独记。' },
  { agent: 'default-5', text: '我把三条规则记下来了：1 不是、2 是、3 个以上约数就是合数。' },
];

function agentById(agents: PrototypeAgent[], id: string): PrototypeAgent {
  return agents.find((agent) => agent.id === id) ?? agents[0];
}

/**
 * Avatars are plain <img> on purpose: the prototype must not pull in the app's
 * media-resolution layer, which is exactly the part of the real page that is
 * NOT up for design review.
 */
function Avatar({
  agent,
  size = 36,
  speaking = false,
  dim = false,
}: {
  agent: PrototypeAgent;
  size?: number;
  speaking?: boolean;
  dim?: boolean;
}) {
  return (
    <span
      className={cn(
        'relative inline-flex shrink-0 rounded-full transition-opacity',
        dim && 'opacity-45',
      )}
      style={{ width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- prototype */}
      <img
        src={agent.avatar}
        alt={agent.name}
        className="size-full rounded-full bg-slate-200 object-cover"
      />
      {speaking && (
        <span
          className="absolute -inset-[3px] rounded-full ring-2 ring-offset-1 ring-offset-transparent"
          style={{ borderColor: agent.color, boxShadow: `0 0 0 2px ${agent.color}` }}
        />
      )}
    </span>
  );
}

/** The slide, sized to a 16:9 box that fits whatever room the variant gives it. */
function Stage({ scene, className }: { scene: PrototypeScene; className?: string }) {
  return (
    <div
      className={cn('relative w-full overflow-hidden rounded-xl bg-white shadow-2xl', className)}
    >
      <div className="aspect-video w-full">
        <SlideCanvas slide={scene.canvas} />
      </div>
    </div>
  );
}

/** Bottom-centre subtitle, positioned by each variant rather than shared. */
function Subtitle({ text, className }: { text: string; className?: string }) {
  if (!text) return null;
  return (
    <p
      className={cn(
        'rounded-xl bg-black/70 px-3 py-2 text-center text-[13px] leading-snug text-white backdrop-blur',
        className,
      )}
    >
      {text}
    </p>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// A — 沉浸舞台 : one surface, everything else in a sheet
// ═══════════════════════════════════════════════════════════════════════════

export function VariantA({
  scenes,
  agents,
  sceneIndex,
  onSceneIndex,
  playing,
  onPlaying,
  lineIndex,
}: VariantProps) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const scene = scenes[sceneIndex];
  const teacher = agents[0];

  return (
    <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-slate-950 pt-[max(0.5rem,env(safe-area-inset-top))]">
      {/* Thin, dismissible-feeling top line: identity + position, nothing else. */}
      <header className="flex shrink-0 items-center justify-between px-4 py-2 text-white">
        <span className="truncate text-sm font-medium opacity-80">Intro to Prime Numbers</span>
        <span className="shrink-0 rounded-full bg-white/10 px-2.5 py-1 font-mono text-xs">
          {sceneIndex + 1}/{scenes.length}
        </span>
      </header>

      {/* The content owns the room. */}
      <div className="flex min-h-0 flex-1 items-center justify-center px-3">
        <Stage scene={scene} className="max-h-full max-w-5xl" />
      </div>

      {/* Subtitle + transport float over the bottom, above the sheet. */}
      <div
        className="relative z-10 shrink-0 px-4 pb-3 transition-transform duration-300"
        style={{ transform: sheetOpen ? 'translateY(6rem)' : 'none' }}
      >
        <Subtitle text={scene.speech[lineIndex] ?? ''} className="mx-auto mb-3 max-w-xl" />

        <div className="mx-auto flex max-w-md items-center justify-center gap-2 rounded-full bg-white/10 p-1.5 backdrop-blur-xl">
          <button
            type="button"
            aria-label="上一页"
            onClick={() => onSceneIndex(Math.max(0, sceneIndex - 1))}
            className="flex size-11 items-center justify-center rounded-full text-white active:bg-white/20"
          >
            <ChevronLeft className="size-5" />
          </button>
          <button
            type="button"
            aria-label={playing ? '暂停' : '播放'}
            onClick={() => onPlaying(!playing)}
            className="flex size-14 items-center justify-center rounded-full bg-white text-slate-900 active:bg-slate-200"
          >
            {playing ? <Pause className="size-6" /> : <Play className="size-6" />}
          </button>
          <button
            type="button"
            aria-label="下一页"
            onClick={() => onSceneIndex(Math.min(scenes.length - 1, sceneIndex + 1))}
            className="flex size-11 items-center justify-center rounded-full text-white active:bg-white/20"
          >
            <ChevronRight className="size-5" />
          </button>
          {/* The only affordance for everything else — so the default state is
              "content only" and the student opts into chrome. */}
          <button
            type="button"
            aria-label="展开讨论"
            onClick={() => setSheetOpen((open) => !open)}
            className="ml-1 flex h-11 items-center gap-1.5 rounded-full bg-white/15 px-3 text-xs font-medium text-white active:bg-white/25"
          >
            <Users className="size-4" />
            {agents.length}
          </button>
        </div>
      </div>

      {/* The sheet. Everything secondary lives here, which is variant A's whole
          argument: one surface, one escape hatch. */}
      <section
        className={cn(
          'absolute inset-x-0 bottom-0 z-20 flex h-[62dvh] flex-col rounded-t-3xl bg-slate-900 text-white shadow-2xl transition-transform duration-300 ease-out',
          sheetOpen ? 'translate-y-0' : 'translate-y-[calc(100%-3.25rem)]',
        )}
      >
        <button
          type="button"
          onClick={() => setSheetOpen((open) => !open)}
          className="flex shrink-0 flex-col items-center pb-1 pt-2.5"
        >
          <span className="h-1.5 w-10 rounded-full bg-white/30" />
          <span className="mt-1.5 flex items-center gap-1 text-[11px] text-white/60">
            <ChevronDown className={cn('size-3 transition-transform', sheetOpen && 'rotate-180')} />
            {sheetOpen ? '收起' : '讨论与成员'}
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-3 overflow-x-auto px-4 py-2">
          {agents.map((agent) => (
            <div key={agent.id} className="flex shrink-0 flex-col items-center gap-1">
              <Avatar agent={agent} speaking={agent.role === 'teacher' && playing} />
              <span className="max-w-[3.5rem] truncate text-[10px] text-white/70">
                {agent.name}
              </span>
            </div>
          ))}
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-2">
          {THREAD.map((message, index) => {
            const agent = agentById(agents, message.agent);
            return (
              <div key={index} className="flex gap-2.5">
                <Avatar agent={agent} size={28} />
                <div className="min-w-0">
                  <div className="text-[11px] text-white/50">{agent.name}</div>
                  <p className="text-[13px] leading-snug">{message.text}</p>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-2 border-t border-white/10 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <input
            placeholder="举手发言…"
            className="h-11 min-w-0 flex-1 rounded-full bg-white/10 px-4 text-sm outline-none placeholder:text-white/40"
          />
          <button
            type="button"
            aria-label="发送"
            className="flex size-11 shrink-0 items-center justify-center rounded-full bg-blue-500"
          >
            <Send className="size-4" />
          </button>
        </div>
      </section>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// B — 双栏工作台 : slide and conversation, both always on screen
// ═══════════════════════════════════════════════════════════════════════════

// ── Shared shell pieces ────────────────────────────────────────────────────
// Variant B and variant D are DELIBERATELY identical except for the stage
// pane's content surface — that is D's whole proposition ("B's skeleton, plus
// C's vertical flip"). So the rail, the dock and the portrait tab bar are
// extracted and shared instead of copied: a hand-copy would drift, and any
// incidental difference would corrupt the single comparison D exists to make
// possible. The "don't share a Layout between variants" rule protects variants
// that disagree about layout; B and D agree about it on purpose.

function WorkspaceRail({
  scenes,
  agents,
  sceneIndex,
  onSceneIndex,
  playing,
  only,
}: Pick<VariantProps, 'scenes' | 'agents' | 'sceneIndex' | 'onSceneIndex' | 'playing'> & {
  /** Render a single section. The portrait tab bar shows one at a time; the
   *  landscape rail shows all three. */
  only?: 'scenes' | 'agents' | 'talk';
}) {
  const show = (section: 'scenes' | 'agents' | 'talk') => only === undefined || only === section;

  return (
    <div className="flex h-full min-h-0 flex-col divide-y divide-slate-200 dark:divide-slate-700">
      {show('scenes') && (
        <section className={cn('p-3', only ? 'min-h-0 flex-1 overflow-y-auto' : 'shrink-0')}>
          <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            <Layers className="size-3.5" /> 场景
          </h3>
          <ol className="space-y-1">
            {scenes.map((item, index) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onSceneIndex(index)}
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[13px]',
                    index === sceneIndex
                      ? 'bg-blue-50 font-medium text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                      : 'text-slate-600 active:bg-slate-100 dark:text-slate-300 dark:active:bg-slate-800',
                  )}
                >
                  <span
                    className={cn(
                      'flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
                      index === sceneIndex
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-200 text-slate-500 dark:bg-slate-700 dark:text-slate-400',
                    )}
                  >
                    {index + 1}
                  </span>
                  <span className="truncate">{item.title}</span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {show('agents') && (
        <section className={cn('p-3', only ? 'min-h-0 flex-1 overflow-y-auto' : 'shrink-0')}>
          <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            <Users className="size-3.5" /> 成员
          </h3>
          <div className="flex flex-wrap gap-2">
            {agents.map((agent) => (
              <div key={agent.id} className="flex w-[4.25rem] flex-col items-center gap-1">
                <Avatar agent={agent} size={40} speaking={agent.role === 'teacher' && playing} />
                <span className="w-full truncate text-center text-[10px] text-slate-500 dark:text-slate-400">
                  {agent.name}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {show('talk') && (
        <section className="flex min-h-0 flex-1 flex-col p-3">
          <h3 className="mb-2 flex shrink-0 items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            <Hand className="size-3.5" /> 讨论
          </h3>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
            {THREAD.map((message, index) => {
              const agent = agentById(agents, message.agent);
              return (
                <div key={index} className="flex gap-2.5">
                  <Avatar agent={agent} size={26} />
                  <div className="min-w-0">
                    <div className="text-[10px] text-slate-400">{agent.name}</div>
                    <p className="text-[12.5px] leading-snug text-slate-700 dark:text-slate-200">
                      {message.text}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex shrink-0 items-center gap-2">
            <input
              placeholder="发言…"
              className="h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-[13px] outline-none placeholder:text-slate-400 dark:border-slate-700 dark:bg-slate-900"
            />
            <button
              type="button"
              aria-label="发送"
              className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white"
            >
              <Send className="size-4" />
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

/**
 * The docked transport. Docked, not floating: variant B's argument is that a
 * persistent bar has room for a scrubber, and a floating pill does not.
 */
function TransportDock({
  scene,
  scenes,
  sceneIndex,
  onSceneIndex,
  playing,
  onPlaying,
  lineIndex,
}: Pick<
  VariantProps,
  'scenes' | 'sceneIndex' | 'onSceneIndex' | 'playing' | 'onPlaying' | 'lineIndex'
> & { scene: PrototypeScene }) {
  return (
    <div className="shrink-0 border-t border-slate-200 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-slate-700 dark:bg-slate-900">
      <Subtitle text={scene.speech[lineIndex] ?? ''} className="mx-auto mb-2.5 max-w-2xl" />
      <div className="mx-auto flex max-w-2xl items-center gap-3">
        <button
          type="button"
          aria-label="上一页"
          onClick={() => onSceneIndex(Math.max(0, sceneIndex - 1))}
          className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 active:bg-slate-100 dark:border-slate-700 dark:active:bg-slate-800"
        >
          <ChevronLeft className="size-5" />
        </button>
        <button
          type="button"
          aria-label={playing ? '暂停' : '播放'}
          onClick={() => onPlaying(!playing)}
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white active:bg-blue-700"
        >
          {playing ? <Pause className="size-5" /> : <Play className="size-5" />}
        </button>
        <button
          type="button"
          aria-label="下一页"
          onClick={() => onSceneIndex(Math.min(scenes.length - 1, sceneIndex + 1))}
          className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 active:bg-slate-100 dark:border-slate-700 dark:active:bg-slate-800"
        >
          <ChevronRight className="size-5" />
        </button>
        <div className="ml-1 flex min-w-0 flex-1 items-center gap-2">
          <span className="font-mono text-[11px] text-slate-400">
            {String(lineIndex + 1).padStart(2, '0')}/{scene.speech.length}
          </span>
          <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
            <div
              className="h-full rounded-full bg-blue-600 transition-all duration-500"
              style={{ width: `${((lineIndex + 1) / scene.speech.length) * 100}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Portrait navigation. Present in B and D alike — see the sharing note above. */
function PortraitTabBar({
  value,
  onChange,
}: {
  value: 'stage' | 'scenes' | 'agents' | 'talk';
  onChange: (pane: 'stage' | 'scenes' | 'agents' | 'talk') => void;
}) {
  return (
    <nav className="flex shrink-0 border-t border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
      {(
        [
          ['stage', '课堂', MonitorPlay],
          ['scenes', '场景', Layers],
          ['agents', '成员', Users],
          ['talk', '讨论', Hand],
        ] as const
      ).map(([key, label, Icon]) => (
        <button
          key={key}
          type="button"
          onClick={() => onChange(key)}
          className={cn(
            'flex min-h-[3.5rem] flex-1 flex-col items-center justify-center gap-0.5 text-[11px]',
            value === key
              ? 'text-blue-600 dark:text-blue-400'
              : 'text-slate-400 active:bg-slate-100 dark:active:bg-slate-800',
          )}
        >
          <Icon className="size-5" />
          {label}
        </button>
      ))}
    </nav>
  );
}

/** The whiteboard placeholder. STUB — see the header note. */
function BoardStub({ agents, label }: { agents: PrototypeAgent[]; label: string }) {
  return (
    <div className="flex min-h-0 w-full flex-1 flex-col rounded-sm border border-dashed border-slate-400/60 bg-white/70 p-4">
      <div className="mb-3 flex items-center gap-2 text-[11px] text-slate-400">
        <PenLine className="size-3.5" /> {label}
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
        {THREAD.map((message, index) => {
          const agent = agentById(agents, message.agent);
          return (
            <div key={index} className="flex gap-2.5">
              <Avatar agent={agent} size={26} />
              <div className="min-w-0">
                <div className="text-[10px] text-slate-400">{agent.name}</div>
                <p className="text-[13px] leading-snug text-slate-700">{message.text}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function VariantB({
  scenes,
  agents,
  sceneIndex,
  onSceneIndex,
  playing,
  onPlaying,
  lineIndex,
}: VariantProps) {
  const [portraitPane, setPortraitPane] = useState<'stage' | 'scenes' | 'agents' | 'talk'>('stage');
  const scene = scenes[sceneIndex];

  const rail = (
    <WorkspaceRail
      scenes={scenes}
      agents={agents}
      sceneIndex={sceneIndex}
      onSceneIndex={onSceneIndex}
      playing={playing}
    />
  );

  const stageColumn = (
    <div className="flex h-full min-h-0 flex-col bg-slate-100 dark:bg-slate-950">
      <div className="flex min-h-0 flex-1 items-center justify-center p-3">
        <Stage scene={scene} className="max-h-full max-w-4xl" />
      </div>
      {/* Dock, not a floating pill: variant B keeps controls permanently
          visible instead of revealing them on demand. */}
      <TransportDock
        scene={scene}
        scenes={scenes}
        sceneIndex={sceneIndex}
        onSceneIndex={onSceneIndex}
        playing={playing}
        onPlaying={onPlaying}
        lineIndex={lineIndex}
      />
    </div>
  );

  return (
    <div className="h-[100dvh] w-full bg-slate-100 dark:bg-slate-950">
      {/* Landscape (iPad 1024×768): two panes. */}
      <div className="hidden h-full landscape:flex">
        <div className="min-w-0 flex-1">{stageColumn}</div>
        <aside className="w-[21rem] shrink-0 border-l border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
          {rail}
        </aside>
      </div>

      {/* Portrait (iPad 768×1024): the rail becomes a tab bar. Nothing is
          removed, only re-arranged — that is the difference from variant A. */}
      <div className="flex h-full flex-col portrait:flex landscape:hidden">
        <div className="min-h-0 flex-1">
          {portraitPane === 'stage' && stageColumn}
          {portraitPane !== 'stage' && (
            <div className="h-full bg-white dark:bg-slate-900">
              <WorkspaceRail
                scenes={scenes}
                agents={agents}
                sceneIndex={sceneIndex}
                onSceneIndex={onSceneIndex}
                playing={playing}
                only={portraitPane}
              />
            </div>
          )}
        </div>
        <PortraitTabBar value={portraitPane} onChange={setPortraitPane} />
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// D — 双栏 + 垂直翻转 : B's skeleton with C's vertical axis bolted on
// ═══════════════════════════════════════════════════════════════════════════

/**
 * A stand-in for a real interactive scene — a simulation, a mind map, a coding
 * sandbox. Those exist in this codebase (`components/scene-renderers/
 * InteractiveIframeHost.tsx`, and the widget kinds include `simulation` and a
 * `mindmap` diagram type), and they run in an iframe that claims pointer events
 * for its own pan/zoom/draw behaviour.
 *
 * It is here to let a reviewer FEEL the objection to variant C rather than read
 * about it: with this panel on, swipe up and nothing happens. That is not a bug
 * in the prototype — it is the reason C's horizontal scene-swipe cannot be
 * adopted wholesale.
 */
function InteractiveStub() {
  const [value, setValue] = useState(42);
  return (
    <div
      className="relative flex aspect-video w-full max-w-4xl flex-col justify-center gap-4 rounded-xl border-2 border-dashed border-amber-400/80 bg-amber-50 p-6"
      // The whole point: this subtree swallows the gesture, exactly as a real
      // interactive scene would.
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
    >
      <div className="text-[12px] font-medium text-amber-700">
        交互式模拟（占位）— 试试在这里上滑或左右滑
      </div>
      <div className="space-y-2">
        <div className="flex justify-between text-[11px] text-amber-700/80">
          <span>参数</span>
          <span className="font-mono">{value}</span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          value={value}
          onChange={(event) => setValue(Number(event.target.value))}
          className="w-full"
        />
      </div>
      <p className="text-[11px] leading-snug text-amber-700/70">
        真实场景是 iframe，自带平移/缩放/绘制。滑动手势会被它吞掉 —— 关掉这个开关再滑试试。
      </p>
    </div>
  );
}

export function VariantD({
  scenes,
  agents,
  sceneIndex,
  onSceneIndex,
  playing,
  onPlaying,
  lineIndex,
}: VariantProps) {
  const [portraitPane, setPortraitPane] = useState<'stage' | 'scenes' | 'agents' | 'talk'>('stage');
  const [surface, setSurface] = useState<'slide' | 'board'>('slide');
  const [interactive, setInteractive] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const scene = scenes[sceneIndex];

  // C's vertical axis, kept. It changes the stage pane's CONTENT SURFACE, which
  // is a different axis from B's pane structure — that is why the two combine.
  // C's horizontal axis is deliberately NOT here: it would compete with the
  // scene list, and it collides with interactive scenes (see InteractiveStub).
  const onPointerDown = (event: React.PointerEvent) => {
    dragStart.current = { x: event.clientX, y: event.clientY };
  };
  const onPointerUp = (event: React.PointerEvent) => {
    const start = dragStart.current;
    dragStart.current = null;
    if (!start) return;
    const dy = event.clientY - start.y;
    const dx = event.clientX - start.x;
    if (Math.abs(dy) > 64 && Math.abs(dy) > Math.abs(dx)) {
      setSurface(dy < 0 ? 'board' : 'slide');
      setBlocked(false);
    } else if (Math.abs(dx) > 64) {
      // Horizontal swipe used to be scene navigation in C. Here it is
      // deliberately inert, and says so — otherwise a reviewer would read the
      // silence as a broken prototype rather than as the finding.
      setBlocked(true);
    }
  };

  const stagePane = (
    <div
      className="flex h-full min-h-0 flex-col bg-slate-100 dark:bg-slate-950"
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
    >
      {/* A VISIBLE control for the flip, alongside the gesture. This is the
          hybrid's real improvement over C: C's vertical flip was gesture-only,
          which is undiscoverable. Keep the gesture, add the affordance. */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 pt-3">
        <div className="flex rounded-lg bg-slate-200 p-0.5 text-[12px] dark:bg-slate-800">
          {(
            [
              ['slide', '课件'],
              ['board', '白板'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSurface(key)}
              className={cn(
                'rounded-md px-3 py-1.5 font-medium transition-colors',
                surface === key
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-slate-50'
                  : 'text-slate-500 dark:text-slate-400',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {/* The conflict demo. Not a product feature. */}
        <label className="flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-700">
          <input
            type="checkbox"
            checked={interactive}
            onChange={(event) => setInteractive(event.target.checked)}
            className="size-3.5"
          />
          模拟交互式场景
        </label>

        {blocked && (
          <span className="rounded-lg bg-slate-200 px-2.5 py-1.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            横滑翻场景已移除
          </span>
        )}
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center p-3">
        {surface === 'slide' ? (
          interactive ? (
            <InteractiveStub />
          ) : (
            <Stage scene={scene} className="max-h-full max-w-4xl" />
          )
        ) : (
          <div className="flex h-full w-full max-w-4xl items-stretch">
            <BoardStub agents={agents} label="白板占位（真实白板未接入）" />
          </div>
        )}
      </div>

      <TransportDock
        scene={scene}
        scenes={scenes}
        sceneIndex={sceneIndex}
        onSceneIndex={onSceneIndex}
        playing={playing}
        onPlaying={onPlaying}
        lineIndex={lineIndex}
      />
    </div>
  );

  const rail = (
    <WorkspaceRail
      scenes={scenes}
      agents={agents}
      sceneIndex={sceneIndex}
      onSceneIndex={onSceneIndex}
      playing={playing}
    />
  );

  return (
    <div className="h-[100dvh] w-full bg-slate-100 dark:bg-slate-950">
      <div className="hidden h-full landscape:flex">
        <div className="min-w-0 flex-1">{stagePane}</div>
        <aside className="w-[21rem] shrink-0 border-l border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
          {rail}
        </aside>
      </div>

      <div className="flex h-full flex-col portrait:flex landscape:hidden">
        <div className="min-h-0 flex-1">
          {portraitPane === 'stage' && stagePane}
          {portraitPane !== 'stage' && (
            <div className="h-full bg-white dark:bg-slate-900">
              <WorkspaceRail
                scenes={scenes}
                agents={agents}
                sceneIndex={sceneIndex}
                onSceneIndex={onSceneIndex}
                playing={playing}
                only={portraitPane}
              />
            </div>
          )}
        </div>
        <PortraitTabBar value={portraitPane} onChange={setPortraitPane} />
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// C — 翻页书 : one surface, two swipe axes, no lists at all
// ═══════════════════════════════════════════════════════════════════════════

export function VariantC({
  scenes,
  agents,
  sceneIndex,
  onSceneIndex,
  playing,
  onPlaying,
  lineIndex,
}: VariantProps) {
  const [surface, setSurface] = useState<'slide' | 'board'>('slide');
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const scene = scenes[sceneIndex];

  /**
   * Two axes, one gesture handler. Horizontal = turn the page; upward = flip to
   * the other surface. Chosen over buttons because the variant's whole claim is
   * that navigation itself can be the interface.
   */
  const onPointerDown = useCallback((event: React.PointerEvent) => {
    dragStart.current = { x: event.clientX, y: event.clientY };
  }, []);

  const onPointerUp = useCallback(
    (event: React.PointerEvent) => {
      const start = dragStart.current;
      dragStart.current = null;
      if (!start) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;

      if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy)) {
        if (dx < 0) onSceneIndex(Math.min(scenes.length - 1, sceneIndex + 1));
        else onSceneIndex(Math.max(0, sceneIndex - 1));
        return;
      }
      if (Math.abs(dy) > 64 && Math.abs(dy) > Math.abs(dx)) {
        setSurface((current) => (dy < 0 ? 'board' : 'slide'));
      }
    },
    [onSceneIndex, sceneIndex, scenes.length],
  );

  const speaker = agents.find((agent) => agent.role === 'teacher') ?? agents[0];
  const progress = (lineIndex + 1) / Math.max(1, scene.speech.length);

  return (
    <div
      className="relative flex h-[100dvh] w-full touch-none flex-col overflow-hidden bg-[#f4f1ea] select-none"
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
    >
      {/* Page stack on the trailing edge — the only hint that more pages exist.
          No list, no thumbnails, no counter: you can see there are more pages
          the way you can see a book has more pages. */}
      <div className="pointer-events-none absolute inset-y-0 right-0 z-10 flex flex-col justify-center gap-1.5 pr-2">
        {scenes.map((item, index) => (
          <span
            key={item.id}
            className={cn(
              'rounded-full transition-all',
              index === sceneIndex ? 'h-7 w-1.5 bg-slate-900' : 'h-4 w-1 bg-slate-900/25',
            )}
          />
        ))}
      </div>

      {/* Surface tab, bottom-left. The vertical swipe does the same thing. */}
      <button
        type="button"
        onClick={() => setSurface((current) => (current === 'slide' ? 'board' : 'slide'))}
        className="absolute top-[max(0.75rem,env(safe-area-inset-top))] left-3 z-20 flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-2 text-[11px] font-medium text-slate-600 shadow-sm backdrop-blur"
      >
        {surface === 'slide' ? (
          <PenLine className="size-3.5" />
        ) : (
          <MonitorPlay className="size-3.5" />
        )}
        {surface === 'slide' ? '翻到白板' : '翻回课件'}
      </button>

      {surface === 'slide' ? (
        <div className="flex min-h-0 flex-1 flex-col px-6 pt-16 pb-40">
          <p className="mx-auto mb-3 max-w-lg text-center text-[11px] tracking-wider text-slate-400 uppercase">
            {scene.title}
          </p>
          <div className="flex min-h-0 flex-1 items-center justify-center">
            {/* A paper page, not a screen — this variant is a book, so the slide
                gets a sheet edge and a shadow instead of a bevel. */}
            <Stage
              scene={scene}
              className="max-h-full max-w-3xl !rounded-sm !shadow-[0_18px_40px_-12px_rgba(15,23,42,0.35)]"
            />
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col px-6 pt-16 pb-40">
          <p className="mx-auto mb-3 max-w-lg text-center text-[11px] tracking-wider text-slate-400 uppercase">
            白板 · 讨论
          </p>
          {/* STUB: the real whiteboard is a heavy component and is not what this
              prototype is judging. The box is here for its SIZE and POSITION. */}
          <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col rounded-sm border border-dashed border-slate-400/60 bg-white/70 p-4">
            <div className="mb-3 flex items-center gap-2 text-[11px] text-slate-400">
              <PenLine className="size-3.5" /> 白板占位（真实白板未接入）
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
              {THREAD.map((message, index) => {
                const agent = agentById(agents, message.agent);
                return (
                  <div key={index} className="flex gap-2.5">
                    <Avatar agent={agent} size={26} />
                    <div className="min-w-0">
                      <div className="text-[10px] text-slate-400">{agent.name}</div>
                      <p className="text-[13px] leading-snug text-slate-700">{message.text}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Bottom: who is talking, what they are saying, and one big control. */}
      <div className="absolute inset-x-0 bottom-0 z-20 flex flex-col items-center gap-2.5 px-6 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-2 text-[11px] text-slate-500">
          <Avatar agent={speaker} size={22} speaking={playing} />
          {speaker.name}
        </div>

        <p className="max-w-xl text-center text-[13px] leading-snug text-slate-700">
          {scene.speech[lineIndex] ?? ''}
        </p>

        {/* The progress ring and the play control are the same object, so the
            variant has exactly one control on screen instead of four. */}
        <button
          type="button"
          aria-label={playing ? '暂停' : '播放'}
          onClick={() => onPlaying(!playing)}
          className="relative flex size-16 items-center justify-center rounded-full bg-slate-900 text-white shadow-xl active:bg-slate-700"
        >
          <svg viewBox="0 0 64 64" className="absolute inset-0 -rotate-90">
            <circle
              cx="32"
              cy="32"
              r="30"
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.25"
              strokeWidth="3"
            />
            <circle
              cx="32"
              cy="32"
              r="30"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={2 * Math.PI * 30}
              strokeDashoffset={2 * Math.PI * 30 * (1 - progress)}
              className="transition-all duration-500"
            />
          </svg>
          {playing ? <Pause className="size-6" /> : <Play className="size-6" />}
        </button>

        <div className="flex items-center gap-2 text-[10px] text-slate-400">
          <span className="flex items-center gap-1">
            <ChevronLeft className="size-3" />
            <ChevronRight className="size-3" /> 翻页
          </span>
          <span className="text-slate-300">·</span>
          <span>上滑翻到白板</span>
          <span className="text-slate-300">·</span>
          <span className="flex items-center gap-1">
            <Mic className="size-3" /> 长按发言
          </span>
        </div>
      </div>
    </div>
  );
}
