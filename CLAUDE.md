# SitePin — project brief

I'm a structural engineer in Singapore. I want a personal web app called SitePin for site inspections, used on my iPhone from Safari via "Add to Home Screen". I'm developing on a Windows laptop and I'm not a web developer, so explain any command or setup step simply.

## Purpose

When I inspect a building, I tag each photo to its location on a PDF floor plan, so back in the office I know where every photo was taken.

## Version 1 must

1. Let me create Projects (e.g. "Block A canopy"), each with one or more floor plan PDFs imported from the iPhone Files app. Multi-page PDFs: each page is a separate plan/level I can name.
2. Show a plan with smooth pinch-zoom and pan, sharp when zoomed in, like a drawing viewer.
3. Long-press on the plan to drop a numbered pin, then immediately take one or more photos for that pin with the rear camera. Each pin also has an optional short note and an auto date/time.
4. Pins must stay exactly on the same spot of the drawing at any zoom level or phone rotation (store positions as fractions of the PDF page, not screen pixels).
5. Tap a pin to see its photos and note; edit, add or delete photos; move or delete the pin.
6. Export a PDF report: each plan page with numbered pins drawn on it, followed by photo pages (pin number, level, note, date/time, 2-4 photos per page on A4). Share it via the iOS share sheet.
7. Work fully offline once installed. All data stays on the phone. No accounts, no servers, no analytics, no tracking.
8. Protect against data loss: request persistent storage, and provide a one-tap backup export/import of a whole project.

## Technical constraints

- Vite + TypeScript, mobile-first, designed for iPhone Safari as an installed home-screen web app (PWA with offline service worker).
- PDF.js to render plans, pdf-lib to build the report, IndexedDB (via Dexie) for data and photos, JSZip for backups.
- Camera via a file input with capture, photos compressed in the browser before saving.
- Hosted free on GitHub Pages with automatic deploy from GitHub Actions.
- Keep the code simple and well commented; explain any extra library you add.

## Working agreement

- Before writing code: propose the folder structure, data model and a stage-by-stage build plan matching the steps above, and wait for my OK before coding.
