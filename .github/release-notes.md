## TickNest {{VERSION}}

### Added
- Task history view, opened from the expand button in the title bar or the tray menu.
- Completed tasks grouped by day with when each task was added and completed.
- Restore a completed task to the top of your list, or delete it permanently.
- Configurable history retention: 7, 15, 30, 60, or 90 days (default 30).
- Confirmation before shrinking retention, with the exact number of tasks that will be deleted.
- Completion summary: today, last 7 days, day streak, and a 7-day chart.
- Inline task editing: double-click a title or use the hover pencil. Shift+Enter adds a line, Ctrl+B bolds the selection, and Enter or blur saves. Escape cancels.
- New tasks support the same multiline editing and Ctrl+B bold formatting as existing tasks.
- Long notes collapse to five lines with a full-width Show more bar.

### Changed
- `tasks.json` is now a versioned store with task IDs and timestamps. Existing task lists migrate automatically, and a `tasks.v1.bak` backup is kept the first time.
- An unreadable task file is moved aside instead of blocking startup, and the app now reports where the copy was saved.
- The history view and the pruner use the same rolling retention cutoff.

### Fixed
- Undo restores the exact task instead of relying on its list position.
- Shrinking retention now asks for confirmation and reports how many tasks were deleted.
- A UTF-8 BOM in `tasks.json` is accepted instead of quarantining the file.

### Downloads
- `TickNest_{{VERSION}}_x64-setup.exe` — per-user installer
- `TickNest_{{VERSION}}_x64_en-US.msi` — per-machine installer
- Microsoft Store: https://apps.microsoft.com/detail/9N47LPNXH12P

For the signed/trusted install, use the Microsoft Store version. The direct MSI/NSIS installers are unsigned, so SmartScreen/Smart App Control may warn.
