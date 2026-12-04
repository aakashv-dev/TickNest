# Microsoft Store listing assets

Upload these in Partner Center -> TickNest -> Store listings.

## Required

- **1:1 box art** — `BoxArt-300x300.png` (the Store also accepts 1080x1080; `BoxArt-1080x1080.png` is the high-resolution source).
- **At least one screenshot** — desktop PNG, 1366x768 or larger, under 50 MB. Five or more is recommended.

## Store screenshots

Ready-to-upload 1920x1080 screenshots:

- `screenshots/01-main.png` — “Capture tasks in seconds”
- `screenshots/02-completed.png` — “Check it off. Move on.”
- `screenshots/03-reorder.png` — “Drag to reorder.”
- `screenshots/04-empty.png` — “So empty. So ready.”
- `screenshots/05-history.png` — “Every finished task, kept.”

Regenerate them with:

```bash
npm run screenshots:store
```

The generator renders the real frontend from `src/` in Edge headless with sample tasks, then composes the branded frames. Upload these to the **Desktop** screenshots tab in Partner Center.

## Optional promotional art

- `Poster-720x1080.png` — 2:3 poster art (recommended).
- `Hero-1920x1080.png` — 16:9 super hero art.

## Screenshot tips

TickNest's window is 360x557, so take screenshots on a desktop background rather than a raw window capture:

1. Launch TickNest and add a few tasks.
2. Capture 1920x1080 screenshots showing:
   - the main task list,
   - drag-and-drop reordering,
   - the empty state,
   - the History view with completed tasks,
   - the tray menu with "Launch at startup" and "Exit".
3. Keep the TickNest window visible and leave breathing room around it.

## Notes

- `../STORE_CERTIFICATION_NOTES.md` contains copy-paste notes for the certification testers.
- The app is a tray-first app. The first launch shows the window; later launches stay in the tray.
