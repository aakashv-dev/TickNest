# Microsoft Store certification notes

Copy the text below into Partner Center -> TickNest -> Submission options -> Notes for certification.

---

TickNest 0.2.1 is a tray-first desktop to-do app built with Tauri 2 and Rust. It is a native Win32 application packaged as MSIX, so it requires runFullTrust to launch ticknest.exe, host its WebView2 UI, create the system tray icon, and read/write its local task file.

The compact window appears at the bottom-right of the primary monitor on first launch. If it is not visible, left-click the TickNest tray icon. Right-click the tray icon for History, Launch at startup, and Exit.

Behavior notes:
- No account, sign-in, or network connection is required or used.
- Tasks are stored locally at %USERPROFILE%\TickNest\tasks.json. No telemetry, ads, or in-app purchases.
- The compact window hides when it loses focus; this is intentional and is how a tray-first app stays out of the way.
- The expand button in the title bar grows the same window into a resizable History view. History does not auto-hide; press Esc or the X to return to the compact list.
- Double-click a task title or click the pencil to edit in place. Enter saves, Shift+Enter adds a line, Ctrl+B bolds the selected text, and Esc cancels. Long notes collapse to five lines; click the note or Show more to expand.
- Completing a task shows a five-second Undo toast.
- Completed tasks are kept according to the retention setting (7, 15, 30, 60, or 90 days; default 30). Switching to a shorter window shows a confirmation with the exact number of tasks that will be permanently deleted.
- The app registers the StartupTask "TickNest". It is enabled by default and can be toggled from the tray menu or Settings > Apps > Startup.
- If tasks.json cannot be read, a copy is kept as tasks.corrupt-<timestamp>.json and the app reports it in a banner.

How to test:
1. Install and launch TickNest from the Start menu. The compact window appears at the bottom-right.
2. Add "Test task". Double-click the title, press Shift+Enter, type a second line, select part of the text, and press Ctrl+B. Press Enter; the task keeps its multiline bold text. Add enough lines to fill more than five lines and confirm the note collapses with a Show more bar; clicking the note or the bar expands and collapses it.
3. Click the task's circle. The task animates out and a "Task completed / Undo" toast appears for five seconds. Click Undo; the task returns to the list.
4. Complete the task again, then click the expand icon in the title bar. The window grows into History and the task appears under Today with Added and Completed times.
5. Click Restore. The task returns to the compact list. Complete it again, then click the trash icon twice to permanently delete it.
6. In History, change "Keep" to a smaller value. If older completed tasks exist, a dialog shows the exact count; Cancel leaves everything unchanged. Confirm only if you intend to delete them.
7. Close History with the X or Esc. The window shrinks back to the compact view.
8. Right-click the tray icon: History opens the view, Launch at startup toggles the StartupTask, and Exit closes the app.
9. Confirm Settings > Apps > Startup lists TickNest and reflects the tray toggle.
10. Relaunch. The compact window stays hidden until the tray icon is clicked (except on first run). This is intended.

Deleting tasks.json only resets the local list and settings; the app recreates it on the next launch.
