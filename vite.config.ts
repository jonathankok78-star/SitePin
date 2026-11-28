// Build settings for SitePin.
// Vite is the tool that runs the app on the laptop ("npm run dev")
// and packs it into a small set of files for the phone ("npm run build").

import { cpSync } from 'node:fs';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// PDF.js needs some extra data files at run time: fonts for PDFs that do not
// embed their own, character maps for Chinese/Japanese/Korean text, colour
// profiles, and decoders for scanned drawings. They ship inside the pdfjs-dist
// library; this copies them into public/pdfjs/ so they become part of the app
// and work offline. (public/pdfjs/ is re-created on every run and is not kept in Git.)
for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(`node_modules/pdfjs-dist/${folder}`, `public/pdfjs/${folder}`, {
    recursive: true,
    // "quickjs" runs scripts embedded in PDF forms - not needed for drawings.
    filter: (path) => !path.toLowerCase().includes('quickjs'),
  });
}

export default defineConfig({
  // Note: the web address prefix (e.g. /SitePin/ on GitHub Pages) is NOT set here.
  // The deploy workflow passes it in automatically with "--base=...".

  define: {
    // Stamps the build date/time into the app so the About screen can show
    // which version is installed on the phone.
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },

  build: {
    // The PDF engine makes the app's main file about 0.6 MB. That is expected,
    // so raise the size at which Vite prints a "large file" warning.
    chunkSizeWarningLimit: 1500,
  },

  plugins: [
    // vite-plugin-pwa does two jobs at build time:
    //  1. writes the "web app manifest" (name, icon, colours) used by Add to Home Screen
    //  2. generates the service worker - the small background script that saves
    //     every app file on the phone so SitePin opens with no signal.
    VitePWA({
      // 'prompt' = when a new version is available, show an "Update" button
      // instead of reloading on its own (never interrupts work on site).
      registerType: 'prompt',

      includeAssets: ['icons/apple-touch-icon.png', 'icons/favicon.png'],

      manifest: {
        name: 'SitePin',
        short_name: 'SitePin',
        description: 'Pin site inspection photos to PDF floor plans. Offline, on-device only.',
        display: 'standalone', // no Safari address bar
        orientation: 'any', // portrait and landscape
        background_color: '#16324F',
        theme_color: '#16324F',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },

      workbox: {
        // Which built files to store on the phone for offline use: all of them.
        // (bcmap, pfb, ttf, icc and wasm are the PDF.js data files.)
        globPatterns: ['**/*.{js,mjs,css,html,png,svg,woff2,wasm,bcmap,pfb,ttf,icc}'],
        // The PDF engine is a big file (over 1 MB); allow files up to 4 MB.
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        // Remove files left over from older versions of the app.
        cleanupOutdatedCaches: true,
      },
    }),
  ],
});
