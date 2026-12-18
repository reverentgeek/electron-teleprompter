# TODO

## Verification still needed

- [ ] Run packaged Windows and Linux builds on their native operating systems, including microphone capture and offline speech.
- [ ] Test with a physical pedal, game controller, phone on a private network and a second monitor.

## Features

- [x] Auto-scroll mode — toggleable auto-scroll at configurable speed (words-per-minute), spacebar to toggle, up/down to adjust speed
- [x] Add a basic markdown editor (CodeMirror 6, Cmd+E toggle, Save/Save As)
- [x] Custom CSS and reading preferences, including offline fonts and cue visibility
- [x] Production comments, formatted inline cues and script directives
- [x] Steady-scroll pacing, section targets and take summaries
- [x] Voice commands, word corrections and ordered phrase recovery
- [x] Clicker and pedal mappings, gamepad controls, operator pad and opt-in phone remote
- [x] Packaging checks and automated regression tests

## Completed

- [x] Font size adjustment at runtime — `Cmd/Ctrl+Plus`/`Cmd/Ctrl+Minus` to scale up/down, `Cmd/Ctrl+0` to reset
- [x] Persist last opened file — auto-load on next launch
- [x] Recently opened files — File > Open Recent submenu, persisted in `app-state.json`
- [x] Mirror/flip mode — `Cmd/Ctrl+M` to toggle horizontal flip for beam splitter setups
- [x] Opacity control — `Cmd/Ctrl+Shift+Up`/`Down` to adjust, `Cmd/Ctrl+Shift+0` to reset
- [x] Center window on screen when no saved state exists
- [x] Drag-to-resize handle — bottom-right corner grip for the frameless window
