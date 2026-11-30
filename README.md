# SitePin

A personal site-inspection app for iPhone. Pin photos to their location on a PDF floor plan, then export a PDF report.

Everything stays on the phone: no accounts, no servers, no tracking. See [CLAUDE.md](CLAUDE.md) for the full brief.

## Build status

| Stage | What | Status |
|---|---|---|
| 0 | App skeleton, offline support, auto-deploy | Done |
| 1 | Projects and PDF plan import | Done |
| 2 | Plan viewer (pinch-zoom, pan) | Done |
| 3 | Pins and camera | Done |
| 4 | Pin details (edit, move, delete) | Done |
| 5 | PDF report | Done |
| 6 | Backup, restore, storage protection | Done |
| 7 | Field test fixes | In progress |
| 8 | Photo labels (1.1, 1.2 …) and Word report | Done |

## Running it on the laptop

Open a terminal in this folder (in File Explorer: right-click the folder → "Open in Terminal").

**First time only** — download the libraries the app is built with:

```powershell
npm install
```

**Start the app for testing:**

```powershell
npm run dev
```

Then open the address it prints (normally http://localhost:5173) in a browser. The page refreshes by itself whenever a file is saved. Press `Ctrl + C` in the terminal to stop.

Note: offline mode is switched off in this test mode. To test the real, offline-capable build:

```powershell
npm run build
```

```powershell
npm run preview
```

## Publishing to the phone

The app is hosted on GitHub Pages. Publishing is automatic: whenever the code is pushed to the `main` branch on GitHub, the workflow in [.github/workflows/deploy.yml](.github/workflows/deploy.yml) builds the app and publishes it (about one minute).

On the iPhone:

1. Open the GitHub Pages address in **Safari**.
2. Tap the Share button, then **Add to Home Screen**.
3. Open SitePin from the Home Screen icon. From then on it works with no signal.

When a newer version has been published, the app shows a "New version ready — Update" bar the next time it is opened with signal.

**Important:** the app's data is tied to the Home Screen icon. Deleting the icon deletes all projects and photos on the phone. Back the projects up first (see below).

## Photo labels

Photos can be numbered the way inspection reports number them: **prefix.number**, for example 1.5.

- Open a plan and tap the button in the bottom-left corner (**Photo labels**). Type the prefix for that plan, normally the floor level: 1 for the 1st storey, R for the roof.
- From then on every new photo on that plan takes the next number by itself: 1.1, 1.2, 1.3 … The button shows the next one ("Next: 1.7").
- Numbers run per prefix across the whole project, so two plans sharing a prefix do not clash. The prefix can be changed at any time (e.g. to 5 for a staircase) and changed back; each prefix carries on where it left off.
- Photos already on the plan when labelling is started are numbered straight away.
- Deleting the most recent photo gives its number back, so retaking a bad photo leaves no gap.

## Reports

**Report** on a project offers two kinds. Both have the same layout and the same content, in the same order (they are built from one shared step, `src/report/reportContent.ts`):

- **PDF report**: ready to send as it is; nothing in it can shift or be edited. Plans without markups go in as the original line work, so they stay sharp when zoomed.
- **Word report (.docx)**: for finishing in Microsoft Word.

The layout is that of an inspection report. First each plan with a coloured label box at every photo position (the boxes can be dragged in Word to tidy overlaps), then the photographs two to a row, each with "Photograph 1.5", its description (the pin's note), "Observation" and "Nature of defect:". The last two are left as "-" to fill in.

When a report is ready, **Preview** shows its pages on screen before anything is shared; **Zoom in** enlarges them for reading. A PDF report is shown exactly as it will print. A Word report is shown as a close likeness, because only Word itself decides where its pages break.

## Backups

Everything is stored only on the phone, so a backup is the only copy anywhere else.

- **Make a backup:** open a project and tap **Back up now**. The whole project (plans, pins, notes, photos) is packed into one `.zip` file and the share sheet opens. Save it to iCloud Drive (Save to Files) or email it to yourself.
- **Restore a backup:** on the list of projects tap **Import backup** and choose the file. This always creates a new project; nothing already on the phone is changed. It also works on a different phone.
- The project screen shows when the last backup was made, and whether anything has changed since.
- A backup is an ordinary zip file. Opened on a computer, its `photos` folder holds every photo named by pin number, and its `plans` folder holds the original PDFs.

## Reporting a problem

If something goes wrong on the phone, open **About**. "Problems recorded" shows whether the app noted any errors. Tap **Show problem log**, then **Copy**, and paste the text into your message. The log stays on the phone; it is never sent anywhere by the app.

## Privacy

No accounts, no servers, no analytics, no tracking. The built app also carries a "privacy lock" (a Content Security Policy, set in [vite.config.ts](vite.config.ts)): the browser refuses to let the app load anything from, or send anything to, any address other than its own. The app's own address is used only to fetch updates of the app itself.

## What the files are

| File / folder | Purpose |
|---|---|
| `index.html` | The single page the app lives in |
| `src/main.ts` | Runs when the app opens |
| `src/router.ts` | Decides which screen to show |
| `src/pwa.ts` | Offline support and the "Update" bar |
| `src/db/schema.ts` | What is stored on the phone (the five database tables) |
| `src/db/repo.ts` | Save, load and delete helpers |
| `src/screens/` | One file per screen (project list, project detail, plan viewer, about), plus the pin sheet and the full-size photo viewer |
| `src/viewer/pdfRender.ts` | Reads PDFs, makes preview pictures, draws parts of a page |
| `src/viewer/planView.ts` | The plan viewer: zoom, pan, redrawing sharply after each gesture, and drawing the pins |
| `src/viewer/gestures.ts` | Works out what the fingers are doing (drag, pinch, tap, double-tap, long-press) |
| `src/util/photos.ts` | Shrinks each camera photo before it is saved |
| `src/report/reportContent.ts` | Gathers what goes into a report (label boxes, photos in label order), for both kinds |
| `src/report/buildReport.ts` | Builds the PDF report, in the same layout as the Word report |
| `src/report/buildWordReport.ts` | Builds the Word report: gathers the plans and photos and packs the .docx |
| `src/report/wordXml.ts` | Writes the inner texts of the Word file (paragraphs, tables, label boxes) |
| `src/report/planPicture.ts` | Turns a plan into a picture, for the reports |
| `src/report/wordPreview.ts` | Lays the Word report out on screen for the preview, by the same rules as the real file |
| `src/screens/reportPreview.ts` | The report preview screen: pages, scrolling and zoom |
| `src/util/labels.ts` | Photo labels such as "1.5": making, reading and shortening them |
| `src/backup/backup.ts` | Packs a project into a backup zip file, and restores one |
| `src/util/share.ts` | Opens the iPhone share sheet for a finished file (or downloads it on a laptop) |
| `src/util/errorLog.ts` | Keeps a short list of things that went wrong, shown on the About screen |
| `src/ui/` | Shared parts: title bar, dialogs, "please wait" overlay |
| `src/util/` | Small shared helpers |
| `src/styles.css` | Colours, sizes, layout |
| `public/icons/` | Home Screen icons |
| `public/pdfjs/` | PDF engine data files; copied in automatically, not kept in Git |
| `vite.config.ts` | Build settings, app name and icon list |
| `package.json` | The list of libraries used |
| `node_modules/`, `dist/` | Created automatically; safe to delete and never edited by hand |

## Libraries

| Library | Why |
|---|---|
| Vite | Runs the app on the laptop and builds it for the phone |
| TypeScript | Checks the code for mistakes before it runs |
| vite-plugin-pwa (with Workbox) | Generates the offline service worker and the Home Screen manifest |
| Dexie | Stores projects, plans and photos in the phone's built-in database (IndexedDB) |
| PDF.js (pdfjs-dist) | Reads and draws the floor plan PDFs (the "legacy" build, which also runs on older iPhones) |
| JSZip | Packs a project's plans and photos into one backup `.zip` file, and reads it back. Also packs the Word report, since a `.docx` is a zip file inside |
| pdf-lib | Writes the PDF report. It can place a page of the original drawing straight into the report, so plans stay sharp |
