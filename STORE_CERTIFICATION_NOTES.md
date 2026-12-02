# Microsoft Store certification notes

Copy the text below into Partner Center -> TickNest -> Submission options -> Notes for certification.

---

TickNest is a tray-first desktop to-do app. On first launch the main window appears at the bottom-right of the primary monitor. If the window is not visible, click the TickNest icon in the system tray; right-click it for the menu.

- No account, sign-in, or network connection is required.
- Tasks are stored locally in `%USERPROFILE%\TickNest\tasks.json` as JSON.
- The package is an MSIX and runs as a full-trust desktop app.
- The app registers a StartupTask named "TickNest" so it can start with Windows. It is enabled by default. Users can disable it from the tray menu or Settings -> Apps -> Startup.
- Clicking the tray icon shows/focuses the window. The compact window hides automatically when it loses focus; this is intentional.
- The expand button in the top-right of the compact window grows the same window into a larger History view. In History view the window does not auto-hide; it returns to the compact list with the X button or the Esc key.
- The app has no in-app purchases, ads, or telemetry.

How to test:

1. Install the MSIX from the Store.
2. Launch TickNest from the Start menu. The window should appear at the bottom-right.
3. Add a task, check it off, and reopen the app to confirm it persists.
4. Click the tray icon to show the window, right-click the tray icon to open History / Launch at startup / Exit.
5. Click the expand icon in the title bar to open History. Confirm the completed task is listed, then use Restore to put it back.
6. Change the "Keep" dropdown and confirm the retention label updates.
7. Confirm that "Launch at startup" is checked and that the task is listed in Settings -> Apps -> Startup.
