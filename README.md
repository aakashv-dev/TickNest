# TickNest

<p align="center">
	<img src="src/icons/ticknest-mark.svg" alt="TickNest icon" width="96" />
</p>

<p align="center">
	<b>A tray-first desktop to-do app that stays out of your way.</b><br />
	Built with Tauri 2, Rust, and Vanilla HTML/CSS/JS.
</p>

<p align="center">
	<a href="https://apps.microsoft.com/detail/9N47LPNXH12P">
		<img src="https://get.microsoft.com/images/en-us%20dark.svg" alt="Get TickNest from the Microsoft Store" height="44" />
	</a>
</p>

<p align="center">
	<img alt="Tauri" src="https://img.shields.io/badge/Tauri-2-blue" />
	<img alt="Rust" src="https://img.shields.io/badge/Rust-stable-orange" />
	<img alt="Platform" src="https://img.shields.io/badge/Platform-Windows-lightgrey" />
	<img alt="UI" src="https://img.shields.io/badge/UI-Compact-success" />
</p>

TickNest is a lightweight productivity companion for quick task capture and completion. It opens fast, lives in the tray, and keeps your list persisted locally with zero account setup.

## Why TickNest

- Minimal, distraction-free floating window
- Fast task flow: add, reorder, complete, done
- 5-second undo after completing a task
- Rich inline editing with multiline notes and bold text
- Task history with restore, permanent delete, and configurable retention
- Local-first persistence with a simple tasks.json file
- No cloud dependency, no login, no noise

## <img src="src/icons/ticknest-mark.svg" alt="TickNest" width="18" /> Features

- Drag-and-drop reordering with a dedicated handle
- Completion animation before task removal
- 5-second undo for completed tasks
- Inline task editing with double-click or the hover pencil
- Multiline notes: Enter saves, Shift+Enter adds a line
- Bold text in titles with Ctrl+B
- Long notes clamp to five lines; click the note or the Show more bar to expand
- Task history view with daily grouping, restore, permanent delete, and a 7-day completion chart
- Configurable history retention (7, 15, 30, 60, or 90 days)
- Confirmation with the exact count before deleting older history
- Recovery banner if the task file cannot be read
- Empty-state interface when list is blank
- Local JSON persistence via Rust commands
- Single-instance app behavior
- Tray integration:
	- Left click shows and focuses the window
	- Right click opens tray menu with History, Launch at startup, and Exit
- Startup placement at bottom-right of the primary monitor

## Preview

TickNest in Action!

![TickNest main view](docs/images/vid1.gif)
![TickNest drag and reorder](docs/images/vid2.gif)

![TickNest screens: task list, completed task, drag to reorder, empty state, and history](docs/images/ticknest-screens.png)

## Tech Stack

- Tauri 2
- Rust
- Vanilla HTML, CSS, JavaScript

## Project Structure

- src: frontend assets and UI
- src-tauri: Rust backend, tray/window lifecycle, Tauri config

## Getting Started

### Prerequisites

- Node.js 18+
- Rust (stable)
- Tauri OS prerequisites: https://tauri.app/start/prerequisites/

### Install

```bash
npm install
```

### Development

```bash
npm run tauri dev
```

### Build

```bash
npm run tauri build
```

### Tests

```bash
npm test
```

Runs the undo, history, inline-editing, and note-clamp suites.

## Releases

This repository includes a GitHub Actions workflow at .github/workflows/release.yml.

How publishing works:

- Push a tag that starts with v (example: v0.2.1)
- GitHub Actions builds the Windows release artifacts
- A GitHub Release is published automatically with the installers attached

Release steps:

```bash
npm run version:bump -- 0.2.1
npm run version:check
git add .
git commit -m "Bump version to 0.2.1"
npm run release:tag -- 0.2.1 --push
```

The release body comes from `.github/release-notes.md`; update that file for the next version.

## Microsoft Store (MSIX)

TickNest is published to the Microsoft Store as an MSIX package:

https://apps.microsoft.com/detail/9N47LPNXH12P

The MSIX package is built from the same `ticknest.exe` used by the Windows installer. The Store signs the uploaded package, so the build command produces an unsigned `.msix` for submission.

### Build the Store package

```bash
winget install Microsoft.WinAppCli
npm install
npm run pack:msix
```

This creates a package in the repository root:

```
AakashVarma.TickNest_<version>_x64.msix
```

Upload that `.msix` in Partner Center -> TickNest -> Packages. Do not sign it yourself; the Microsoft Store adds the signature.

### Test the package locally

MSIX packages must be signed and trusted on the local machine before they can be installed:

```powershell
winapp cert generate --manifest .\Package.appxmanifest
winapp cert install .\devcert.pfx   # run as administrator, once
npm run pack:msix:test
Add-AppxPackage .\TickNest_test.msix
```

The development certificate is for local testing only. Never upload a dev-signed package to the Store.

### Startup behavior

- MSIX/Store build: uses the Windows `StartupTask` declared in `Package.appxmanifest`. It is enabled by default and can be toggled from the tray menu or Settings -> Apps -> Startup.
- Portable/MSI build: uses `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`.

The package identity and publisher in `Package.appxmanifest` must always match the values in Partner Center -> Product identity.


## App Behavior

### Single Instance

If TickNest is already running, launching it again will focus and reveal the existing window instead of creating a second instance.

### Tray Menu

- Left-click tray icon: reveal and focus app
- Right-click tray icon: open menu
- History menu item: open the task history view
- Launch at startup: toggle login startup
- Exit menu item: quit app cleanly

### Task Persistence

Tasks are saved to `%USERPROFILE%\TickNest\tasks.json`.

- On first run, tasks from the old app data location are migrated automatically.
- `tasks.json` is a versioned store with task IDs and timestamps; older flat lists migrate automatically, and the original is kept as `tasks.v1.bak`
- Missing file is auto-created
- Reads and writes happen through Tauri commands in Rust
- Writes are atomic: a temp file is flushed and renamed over the existing file
- An unreadable `tasks.json` is moved to `tasks.corrupt-<timestamp>.json` instead of blocking startup, and the app reports the copy in a banner

### Inline Editing

- Double-click a task title or click the pencil to edit in place.
- Enter saves, Shift+Enter adds a line, and Ctrl+B toggles bold on the selected text.
- Esc cancels and restores the previous title.
- Long notes show the first five lines. Click the note or the Show more bar to expand it; click Show less to collapse.
- The new-task field supports the same multiline editing and Ctrl+B bold shortcut.

### Task History

Completed tasks are kept in the same file with a `completedAt` timestamp.

- Open history from the expand button in the title bar or the tray menu
- History groups completions by day and shows when each task was added and completed
- Restore returns a task to the top of the active list
- Permanent delete asks for a second click before removing
- Retention defaults to 30 days and can be set to 7, 15, 30, 60, or 90 days
- Switching to a shorter retention asks for confirmation and shows the exact number of tasks that will be deleted

## Configuration

Main desktop configuration lives in src-tauri/tauri.conf.json.

Key settings include:

- Product name and app identifier
- Frameless always-on-top compact window
- App icon and bundle target settings

## Contributing

Contributions are welcome.

1. Fork the repository
2. Create a feature branch
3. Commit your changes with clear messages
4. Open a pull request with screenshots for UI changes

## License

This project is licensed under the MIT License. See the LICENSE file for details.
