'use client';

/**
 * PROTOTYPE — variant host and shared playback state.
 *
 * The prototype skill's rule for wiring variants: keep everything that is not
 * the thing under review ABOVE the switcher, so only the rendered subtree
 * changes per variant. Here that means the playback clock, the scene cursor and
 * the narration cursor are shared — the three variants must be compared on how
 * they ARRANGE a classroom, not on how they advance one.
 *
 * Reads `?variant=` (A | B | C), defaulting to A.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { PrototypeSwitcher, type PrototypeVariant } from '@/components/prototype/PrototypeSwitcher';

import { PROTOTYPE_AGENTS, PROTOTYPE_SCENES } from './fixture';
import { VariantA, VariantB, VariantC, VariantD } from './variants';

const VARIANTS: readonly PrototypeVariant[] = [
  { key: 'A', name: '沉浸舞台 · 内容优先' },
  { key: 'B', name: '双栏工作台 · 上下文常驻' },
  { key: 'C', name: '翻页书 · 双轴直接操作' },
  // D is the hybrid the reviewer asked for: B's skeleton, plus C's vertical
  // flip. It exists to answer whether the two are actually combinable, which is
  // a different question from "which of B and C is better".
  { key: 'D', name: '双栏+垂直翻转 · B骨架+C的竖轴' },
];

/** How long each narration line is held. A stub for real TTS timing. */
const LINE_DURATION_MS = 3200;

export function PrototypeClient() {
  const searchParams = useSearchParams();
  const requested = searchParams.get('variant')?.toUpperCase();
  const variant = VARIANTS.some((item) => item.key === requested) ? requested! : 'A';

  const [sceneIndex, setSceneIndexRaw] = useState(0);
  const [lineIndex, setLineIndex] = useState(0);
  const [playing, setPlaying] = useState(false);

  const scenes = PROTOTYPE_SCENES;
  const agents = PROTOTYPE_AGENTS;

  /** Moving the scene cursor must reset the narration cursor — otherwise the
   *  new scene opens part-way through someone else's sentence. */
  const setSceneIndex = useCallback((index: number) => {
    setSceneIndexRaw(index);
    setLineIndex(0);
  }, []);

  // The stub playback clock: one timeout per line, re-armed as the cursor
  // moves. Deliberately not an interval — an interval would keep advancing while
  // a variant is mid-transition and make the three feel different for reasons
  // that have nothing to do with layout.
  useEffect(() => {
    if (!playing) return;
    const scene = scenes[sceneIndex];
    const timer = window.setTimeout(() => {
      if (lineIndex + 1 < scene.speech.length) {
        setLineIndex(lineIndex + 1);
      } else {
        setLineIndex(0);
        setSceneIndexRaw((sceneIndex + 1) % scenes.length);
      }
    }, LINE_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [playing, lineIndex, sceneIndex, scenes]);

  const props = useMemo(
    () => ({
      scenes,
      agents,
      sceneIndex,
      onSceneIndex: setSceneIndex,
      playing,
      onPlaying: setPlaying,
      lineIndex,
    }),
    [scenes, agents, sceneIndex, setSceneIndex, playing, lineIndex],
  );

  return (
    <>
      {variant === 'A' && <VariantA {...props} />}
      {variant === 'B' && <VariantB {...props} />}
      {variant === 'C' && <VariantC {...props} />}
      {variant === 'D' && <VariantD {...props} />}

      <PrototypeSwitcher
        variants={VARIANTS}
        current={variant}
        state={{
          scene: `${sceneIndex + 1}/${scenes.length}`,
          line: `${lineIndex + 1}/${scenes[sceneIndex].speech.length}`,
          playing,
        }}
      />
    </>
  );
}
