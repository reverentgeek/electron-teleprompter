# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Electron Teleprompter is a desktop app that displays markdown/HTML as a translucent overlay, allowing users to read scripts while seeing through to presentations or video calls. Built with Electron.js using ES modules (`"type": "module"`). Includes a built-in CodeMirror 6 markdown editor that toggles with the preview.

## Commands

- **Start app:** `npm start` (runs `build:editor` automatically via `prestart`)
- **Build:** `npm run build` (uses `@electron/packager`, outputs to `dist/`)
- **Build editor bundle:** `npm run build:editor` (esbuild bundles CodeMirror into `src/client/editor-bundle.js`)
- **Lint:** `npm run lint` (ESLint with `--fix`, uses `eslint-config-reverentgeek`)
- **Install deps:** `pnpm install` (`packageManager` in `package.json` pins the pnpm version)
- **Tests:** `pnpm test` runs Node regression tests under `test/`.

## Architecture

Main process (`src/main.js`) → preload (`src/client/teleprompter-preload.mjs`, a **pure** `contextBridge` IPC bridge with no DOM work) → renderer (`src/client/teleprompter.js` and the modules it imports, where all DOM manipulation happens). Keep that split: logic added to the preload breaks the ESM/contextBridge ordering below.

`src/client/editor-bundle.js` is an esbuild IIFE (`window.EditorModule`) built from `src/client/editor.js`. It is **gitignored and regenerated** on `npm start`/`npm run build` — never edit or commit it.

**Data flow for opening a file:** Menu or recent file click → `openScriptFile()` → `readAndConvertScript()` in `src/utils/content.js` (picks a converter by extension: showdown for markdown/text/HTML, mammoth for `.docx`, `src/utils/pdf.js` for `.pdf`, `src/utils/rtf.js` for `.rtf`; then injects `<a name="N">` anchors before H2s and appends scroll padding) → sends HTML over IPC → renderer updates `#md` innerHTML.

**Google Docs:** `src/google-docs.js` downloads a doc shared as "Anyone with the link" as a `.docx` (Google's export URL, via Electron `net`) to `<userData>/google-docs/<doc id>/<title>.docx`, with `sources.json` mapping doc IDs to copies. A download replaces the copy only if mammoth can read it, so a bad download never destroys the offline copy. The copy is then opened like any local `.docx`, so recents, the watcher and read-only handling need nothing special. `openScriptFile()` refreshes a copy in the background; when it changed, the watcher reloads it.

**Speech recognition:** voice auto-scroll has two engines, chosen by the `speechEngine` setting ("local" or "deepgram"; Script > Speech Recognition). `src/client/auto-scroll.js` opens the mic, then a source: Deepgram over a WebSocket, or on-device, where `mic-worklet.js` sends 16 kHz Float32 blocks over IPC to `src/speech.js`, which runs `src/speech-worker.js` (sherpa-onnx streaming Zipformer) in a `utilityProcess`. Recognized words from either go to the same aligner. Local messages carry a session number so a stopped session's words are ignored. The model (~73 MB) is downloaded on request by `src/model-store.js` from a pinned Hugging Face revision, checked by SHA-256, into `<userData>/speech-models/`.

**Packaging native modules:** `sherpa-onnx-node` loads a platform package (`sherpa-onnx-<platform>-<arch>`) whose `.node` file links dylibs next to it, so the build unpacks `**/node_modules/sherpa-onnx-*` from the asar (`scripts/packaging.js`). The packager needs a flat `node_modules`, so `pnpm-workspace.yaml` sets `nodeLinker: hoisted` (pnpm 11+ ignores the old `.npmrc` setting).

**Reading aids:** `src/client/sentence-highlight.js` highlights the current sentence with the CSS Custom Highlight API (no DOM changes). Its sentence index uses `buildWordIndex()` on `#md`, the same word numbering voice auto-scroll uses, so while listening `handleAutoScrollPosition()` lights the sentence after the last word heard; otherwise the scroll listener lights the sentence on the reading line. `src/client/focus-band.js` sets a window-sized `-webkit-mask-image` gradient on `#md`, moved on every scroll so the band stays at the reading line. Main keeps both settings (`sentenceHighlight`, `focusBand`) and sends `displayOptions`; `refreshReadingAids()` redraws after font size, reading line, resize, content and editor changes.

**Script presentation and controls.** `teleprompter.js` coordinates renderer modules. `reading-options.js` manages the script-scoped CSS and production comments. Decorate comments, bracketed cues and directives before indexing the rendered words. `directives.js` monitors steady scroll, and `controls.js` handles preferences, key mappings and gamepad input. Voice commands are opt-in and filtered before alignment. The optional LAN remote in `remote.js` uses a separate pad window with a restricted preload. It starts only from an explicit menu action and closes with the pad.

**Window placement:** `src/utils/window-placement.js` has pure functions (`keepOnScreen`, `centreIn`, `fitInside`, `displayLabels`). A saved position is checked against the connected displays at startup; after `display-added`/`display-removed`/`display-metrics-changed` (debounced 300 ms) the window is pulled fully inside the display it overlaps most, or centred on the primary display when it's on none. View > Move to Display centres it on the chosen display.

**Click-through:** View > Click Through calls `setIgnoreMouseEvents( true, { forward: true } )` and adds `body.click-through`, which turns off the `.content` drag region (otherwise it still catches clicks). It isn't saved. While it's on, Cmd/Ctrl+Shift+X is registered as a global shortcut so it can be turned off from another app; a 300 ms guard stops the menu accelerator and the global shortcut both toggling on one press.

**Imported files:** `.docx`, `.pdf` and `.rtf` are read-only (`isEditableFile()`). Main sends `scriptFile` (path, editable) on open; the renderer refuses Cmd+E for them, and main's `saveFile` falls back to Save As so editor text can never overwrite one.

**Editor mode:** `Cmd+E` enters edit mode → pauses file watcher → requests raw markdown via IPC → shows CodeMirror editor with opaque dark background. `Cmd+S` saves, `Cmd+Shift+S` saves as. Cancel/toggle returns to preview mode (prompts if dirty). On close with unsaved changes, native dialog offers Save/Don't Save/Cancel.

**File watching:** Main process uses `chokidar` to watch the opened script file and auto-reloads on external changes. Watcher is paused during edit mode to prevent conflicts.

**State persistence:** `app-state.json` at `~/Library/Application Support/Electron Teleprompter/` stores window geometry, recentFiles and the saved settings, including the Deepgram API key. `saveState()` in `src/main.js` has the full list. On first launch (no state file), the window centers on screen.

**Startup:** Only one instance runs (`requestSingleInstanceLock`, keyed to the user data folder); a second launch focuses the existing window. Auto-loads the most recent file from `recentFiles` and sends the saved display and scrolling settings to the renderer in `did-finish-load` IPC messages. Always starts in preview mode.

**Preload considerations:** The preload is an ESM file (`.mjs`). `sandbox: false` is required in webPreferences for ESM preloads to work. `nodeIntegration: false` is set for security. The renderer script uses `type="module"` to guarantee it runs after the preload's `contextBridge` setup.

**CSP:** `style-src 'self' 'unsafe-inline'` is required because CodeMirror injects inline styles.

## Code Style

- ES modules (`.js` and `.mjs`), except `src/client/pad-preload.cjs`: the control pad window is sandboxed, and sandboxed preloads must be CommonJS
- Tab indentation
- ESLint config splits: `node-esm` rules for main process, `browser` rules for `src/client/`
- `src/client/editor-bundle.js` is excluded from ESLint (generated file)
- Requires Node.js >= 24.15.0
- Use `??` (nullish coalescing) instead of `||` for settings where `0` or `false` are valid values (e.g., opacity)
