import type { MetadataRoute } from 'next';

/**
 * Web app manifest — this is what makes the app installable.
 *
 * Installability is a hard requirement rather than a nicety on iPad: iOS
 * refuses to grant durable storage to a Safari tab, and ITP deletes every
 * script-writable store (IndexedDB, localStorage, Cache, ServiceWorker) after
 * seven days without user interaction. An origin opened from the home screen is
 * exempt. So the classroom's local state has no safe home until the student
 * installs it — see `design/adr-0001-ipad-client-and-server-api.md` (D1) and
 * `design/ipad-handoff.md`.
 *
 * `orientation` is deliberately `any`: the classroom shell lays itself out per
 * orientation (two panes in landscape, a tab bar in portrait), so the OS must
 * not lock the student into one of them.
 *
 * Note there is no service worker behind this file. Installability and offline
 * caching are separate; the A2HS storage exemption above does not depend on one.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'OpenMAIC',
    short_name: 'OpenMAIC',
    description:
      'The open-source AI interactive classroom. Upload a PDF to instantly generate an immersive, multi-agent learning experience.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#ffffff',
    // The brand violet, not the page background: this is what the OS paints in
    // the task switcher, where the icon is the only other thing identifying the
    // app.
    theme_color: '#722ed1',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: '/icons/maskable-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/icons/maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
