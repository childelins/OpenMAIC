/**
 * PROTOTYPE — the iPad classroom shell, three variants.
 *
 * Question: *how should the classroom be arranged on an iPad?*
 * Three structurally different answers, switchable via `?variant=A|B|C` and the
 * floating pink pill at the bottom (arrow keys also cycle).
 *
 *   A  沉浸舞台    one surface; all chrome in a pull-up sheet
 *   B  双栏工作台  slide + conversation panes, both always present
 *   C  翻页书      one surface at a time, horizontal = scene, vertical = flip
 *
 * Sub-shape B (a throwaway route) rather than sub-shape A on the real
 * `/classroom/[id]`: that page owns a large store, media-resolution and
 * ownership-signalling stack, and mounting variants inside it would have made
 * the prototype's cost depend on machinery that is not under review. The
 * density problem sub-shape B normally has is answered instead by the fixture —
 * `fixture.ts` is extracted from a classroom the M0 spike really generated, so
 * the variants are judged against 27- and 14-element slides, not placeholders.
 *
 * Reads `?variant=` through a Suspense boundary because this route is
 * prerendered; see the neighbouring `client.tsx` for the variant host.
 *
 * DELETE THIS ROUTE (and `components/prototype/`) once a variant has won.
 * Nothing in the app links here.
 *
 * Full write-up: design/ipad-prototype.md
 */

import { Suspense } from 'react';

import { PrototypeClient } from './client';

export const dynamic = 'force-dynamic';

export default function IpadClassroomPrototypePage() {
  return (
    <Suspense fallback={null}>
      <PrototypeClient />
    </Suspense>
  );
}
