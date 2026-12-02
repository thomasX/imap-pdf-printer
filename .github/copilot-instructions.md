# Copilot instructions

## Project overview

- This is a desktop application for Windows and macOS built with Node.js and Electron. It is not a Vue application.
- `main.js` creates the Electron window and provides native printer and folder-picker operations.
- `app.js` runs the Express server, implements the IMAP and PDF-printing workflows, and currently contains the HTML, CSS, and browser-side JavaScript for the UI.
- The server listens only on `127.0.0.1` and chooses an available port at startup.
- User settings, including IMAP credentials, are stored in `~/.imap-pdf-printer/config.json`.

## Working in this codebase

- Follow the existing CommonJS JavaScript style and keep changes compatible with the project's Electron and Node.js versions.
- Keep UI/API behavior consistent: the browser UI calls the `/api/*` routes implemented in `app.js`.
- Use Electron APIs in `main.js` for native desktop operations; do not expose Node.js or Electron APIs directly to the renderer.
- Preserve Windows and macOS behavior when changing printer or filesystem code. Windows printing uses `pdf-to-printer`; macOS printing uses `/usr/bin/lp`.
- Validate request data and filesystem paths at API boundaries. Treat email content, attachment names, and all renderer input as untrusted.
- Never log, commit, or expose mailbox passwords, config contents, or PDF contents. Do not add credentials or local config files to the repository.
- Preserve temporary-file cleanup and IMAP mailbox-lock release on success and error paths when modifying the print/search workflows.
- Avoid unrelated refactors. Keep generated output (`dist/`) and dependencies (`node_modules/`) out of source changes.

## Commands and validation

- `npm start` starts the Electron application.
- `npm run build:win` builds the Windows NSIS installer.
- `npm run build:mac` builds and packages the macOS Apple Silicon application.
- There are currently no test or lint scripts in `package.json`; do not assume `npm test` or a lint command is available. For code changes, run the most relevant build that is supported on the current operating system and report any platform limitation.
- The GitHub Actions release workflow is in `.github/workflows/build.yml` and runs on version tags (`v*`) or manual dispatch.
