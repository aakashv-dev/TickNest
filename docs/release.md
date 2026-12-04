# Release Documentation

This document covers release-related scripts only.

## Scripts

### npm run version:bump -- <version>

Script file:
- scripts/bump-version.mjs

What it does:
- Updates version in package.json
- Updates version in package-lock.json
- Updates version in src-tauri/Cargo.toml
- Updates version in src-tauri/tauri.conf.json
- Updates the 4-part version in Package.appxmanifest

Example:
```bash
npm run version:bump -- 0.2.1
```

---

### npm run version:check

Script file:
- scripts/check-versions.mjs

What it does:
- Verifies all version files are in sync:
  - package.json
  - src-tauri/Cargo.toml
  - src-tauri/tauri.conf.json
  - Package.appxmanifest (`<major>.<minor>.<patch>.0`)

Example:
```bash
npm run version:check
```

Optional tag/version check:
```bash
npm run version:check -- v0.2.1
```

---

### npm run release:tag -- <version> [--push]

Script file:
- scripts/release-tag.mjs

What it does:
- Validates version sync first (calls check-versions)
- Creates git tag in v<version> format
- Optionally pushes the tag when --push is provided

Examples:
```bash
npm run release:tag -- 0.2.1
npm run release:tag -- 0.2.1 --push
```

## Recommended Release Flow

1. Run the test suite:
```bash
npm test
```

2. Bump all version files:
```bash
npm run version:bump -- 0.2.1
```

3. Validate version sync:
```bash
npm run version:check
```

4. Commit changes:
```bash
git add .
git commit -m "Bump version to 0.2.1"
```

5. Create and push release tag:
```bash
npm run release:tag -- 0.2.1 --push
```

6. GitHub Actions runs automatically for v* tags, builds the Windows artifacts, and publishes the GitHub Release with the installers attached.

The Microsoft Store MSIX is not built by this workflow. Run `npm run pack:msix` and upload the package in Partner Center.
