# Electron Teleprompter

Desktop teleprompter app built with [Electron.js](https://www.electronjs.org/).

## Features

- Translucent overlay — see through the script to your presentation or video call
- Built-in markdown editor with syntax highlighting
- Opens Word (`.docx`), PDF, and RTF files as well as markdown, text, and HTML
- Opens Google Docs from a share link, with an offline copy
- Steady scroll — glide the script at a set words-per-minute pace, no microphone needed
- Voice-driven auto-scroll — speak your script and the prompter follows you, using speech recognition on your computer (no internet needed) or [Deepgram](https://deepgram.com/)
- Live reload — script automatically reloads when the file is modified externally
- Reading aids — highlight the sentence you're on, and a focus band that fades text away from the reading line (View > Highlight Current Sentence, View > Focus Band)
- Script cues, timed pauses, section pacing and an end-of-take summary
- Offline reading fonts, custom CSS and adjustable margins, headings and shadows
- Optional voice commands, clicker and pedal bindings, gamepad, control pad and phone remote
- Adjustable background opacity
- Font size is persisted across sessions
- Mirror/flip mode — for physical teleprompter setups with beam splitters
- Recently opened files — File > Open Recent submenu
- Auto-loads last opened file on startup
- Window position and size are persisted across sessions
- Move to Display — put the prompter on another monitor (View > Move to Display). If its monitor is unplugged, the window comes back to a screen you can see
- Always on top — keep the prompter above your slides or video call (View > Always on Top)
- Click through — clicks pass through the prompter to the window behind it (View > Click Through). While it's on, `Cmd/Ctrl+Shift+X` turns it off from any app
- Opening the app again brings the open window to the front instead of starting a second copy

## Usage

The Electron Teleprompter app can load any markdown and/or HTML syntax and display that as a translucent overlay on the screen. In this way you can load a script and still see your presentation, video conferencing, or any other applications through the script.

Use the File -> Open menu (or keyboard shortcut) to open a text file that contains markdown or HTML as a script.

### Word, PDF, and RTF scripts

You can also open a script written in Word (`.docx`), saved as a PDF, or saved as RTF (from TextEdit or WordPad, for example). Bold, italic, and paragraphs come through. In a Word document, text styled as Heading 2 becomes a navigation point, the same as `##` in markdown. In PDF and RTF files, headings are recognized from larger text (or, in RTF saved by Word, from the heading style). A PDF has to contain real text: a scanned image won't work.

### Google Docs

Use File -> Open Google Doc… and paste the doc's link. The doc has to be shared as "Anyone with the link" (in Google Docs, choose Share and change General access). There's no Google sign-in.

The teleprompter saves a copy of the doc, so it shows up in Open Recent and still opens when you're offline. Each time you open it, the latest version is fetched in the background, and the script updates if the doc changed. Use File -> Reload from Google Doc to fetch it right away. Headings styled as Heading 2 in Google Docs become navigation points.

### Editing imported scripts

Word, PDF, RTF, and Google Docs scripts open read-only. Edit them in the app you wrote them in. The teleprompter reloads a file on your computer as soon as you save it; for a Google Doc, use File -> Reload from Google Doc. To edit one in the built-in editor instead, use `Cmd/Ctrl+N`, paste the text, and save it as a markdown file.

### What is Markdown?

Markdown is a lightweight syntax for creating formatted documents. For example, headings use the `#` symbol.

```md
# This is a Main Heading
## This is a Secondary Heading
```

### Use H2 tags for navigation

Use H2 tags (`##` in markdown) to create both headings and navigation points in your script. Pressing the right arrow on your keyboard will jump the script to the next heading, left arrow to go back. You can also use a presentation remote/clicker (e.g. [Logitech presentation remotes](https://www.logitech.com/en-us/products/presenters.html)) to go navigate forward/back.

### Built-in Markdown Editor

Press `Cmd/Ctrl+E` to open the built-in editor, or `Cmd/Ctrl+N` to start a new script. The editor uses a dark theme with syntax highlighting for markdown, and the background becomes opaque so you can focus on writing.

You can freely toggle between the editor and the teleprompter preview with `Cmd/Ctrl+E` to see how your script looks — your changes are preserved as you switch back and forth. Save with `Cmd/Ctrl+S` or use `Cmd/Ctrl+Shift+S` to save as a new file. If you close the app or open a different file with unsaved changes, you'll be prompted to save first.

### Steady Scroll

Steady scroll glides the script at a set pace in words per minute. It doesn't need a microphone or an API key.

- Press `Space` (or `Script > Toggle Steady Scroll`) to start or pause. Scrolling starts from wherever the script is.
- While it's scrolling, press `Up` or `Down` to change the pace by 5 words per minute. The pace is shown in the indicator in the top-right corner, and is persisted across sessions.
- The pace follows the words on screen: a dense paragraph passes at your chosen pace, and headings and gaps pass more quickly. Changing the font size or window size keeps the pace right.
- Scroll by hand or jump between sections at any time; steady scroll pauses for a moment, then carries on from there.
- It stops by itself at the end of the script. Click the indicator to stop it.

The pace ranges from 60 to 300 words per minute and starts at 140. Steady scroll and voice-driven auto-scroll can't run at the same time: starting one stops the other.

### Reading preferences

Open **View > Reading Preferences** to change side margins, center the text, adjust heading size, add a shadow or outline, and choose a font. Atkinson Hyperlegible and OpenDyslexic are bundled for offline use. Preferences apply across scripts.

You can show, dim or hide bracketed cues, including cues with inline formatting such as `[look *left*]`. HTML comments such as `<!-- switch slides -->` appear as production notes while paused and disappear when scrolling or listening starts. Speech matching and word counts skip both kinds of notes.

Custom CSS accepts ordinary style rules scoped to the script. Use `:scope` for the script container. For example, try the following rules.

```css
:scope { line-height: 1.4 }
p { color: ivory }
strong { color: gold }
```

### Script directives and pacing

Add these instructions to the text of a script. They stay visible and are excluded from the spoken words. Steady scroll acts on each instruction at the reading line. During voice follow they serve as visual cues.

| Directive | Steady scroll behavior |
| --- | --- |
| `{pause}` or `{stop}` | Wait for Space to continue. |
| `{pause: 3s}` | Count down for three seconds, then continue. |
| `{marker: Demo}` | Label a point you can jump to using **Controls > Jump to Marker**. |
| `{target: 1:20, wpm: 140}` | Start a section with an 80-second target and a temporary speed of 140 words per minute. |

A target lasts until the next target or the end of the script. Use minutes and seconds, and optionally add a speed between 60 and 300 WPM. Enable **View > Show Pacing** for elapsed and remaining time, a pace estimate based on progress through the section, and a summary at the end of the take. Turning off the indicator leaves pauses and speed changes active.

### Voice-Driven Auto-Scroll

The teleprompter can listen to you and scroll the script automatically as you speak. No keyboard, remote, or foot pedals required! Your speech is turned into text and the recognized words are matched against your script, so the prompter follows your real cadence and tolerates ad-libs and re-reads.

#### Choosing speech recognition

Pick where your speech is recognized in `Script > Speech Recognition`:

- **On This Computer** (the default): speech recognition runs on your computer, so it works offline and nothing you say leaves your machine. The first time, it needs a one-time download of an English speech model (about 73 MB). Starting auto-scroll offers the download, or use `Script > Speech Recognition > Download Speech Model…`. `Remove Speech Model` deletes it again.
- **Deepgram (Online)**: speech is sent to [Deepgram](https://deepgram.com/) for recognition. Get an API key from [console.deepgram.com](https://console.deepgram.com/) (a free tier is available), then open `Script > Set Deepgram API Key…` and paste it in. The key is stored locally in the app's state file. If you'd saved a Deepgram key before on-device recognition was added, the teleprompter keeps using Deepgram.

The on-device model only understands English. Grant microphone access the first time you start auto-scroll.

#### Auto-Scroll Usage

- Press `Cmd/Ctrl+Shift+L` (or `Script > Toggle Auto-scroll`) to start listening. A green "Listening" pill appears in the top-right corner.
- Start reading your script. As you speak, the prompter smoothly scrolls to keep your current word on the reading line, which starts about a third of the way down the screen.
- Stage directions in square brackets, such as `[smile]` or `[pause for emphasis]`, stay on screen but are ignored when matching your speech, so the prompter doesn't wait for words you won't say.
- If you scroll manually (trackpad, arrow keys, page keys), auto-scroll yields to you for a few seconds before resuming.
- Press `Cmd/Ctrl+Shift+L` again, or click the indicator pill, to stop listening.

#### Adjusting the speed

Auto-scroll uses a smooth, critically-damped animation. If it feels too laggy or too snappy for your speaking style, tune it with:

| Shortcut             | Action                          |
| -------------------- | ------------------------------- |
| `Cmd/Ctrl+]`         | Increase auto-scroll speed      |
| `Cmd/Ctrl+[`         | Decrease auto-scroll speed      |
| `Cmd/Ctrl+\`         | Reset auto-scroll speed to 1×   |

The speed is persisted across sessions. Speed range is 0.25× to 4× in 0.1 steps.

#### Moving the reading line

If your eyes rest higher or lower on the screen (for example, to stay close to the camera), move the reading line. A dashed marker briefly shows where it is.

| Shortcut                              | Action                     |
| ------------------------------------- | -------------------------- |
| `Cmd+Option+Up` / `Ctrl+Alt+Up`       | Move the reading line up   |
| `Cmd+Option+Down` / `Ctrl+Alt+Down`   | Move the reading line down |
| `Cmd+Option+0` / `Ctrl+Alt+0`         | Reset the reading line     |

The reading line is persisted across sessions and ranges from 10% to 90% of the window height.

#### Selecting a microphone

By default, auto-scroll uses your system's default audio input. To pick a specific microphone (e.g. a USB lavalier or a podcasting mic), open `Script > Select Microphone…` and choose one from the list. The selection is saved and reused on every subsequent auto-scroll session.

A few notes:

- Device names only appear after you've granted microphone access at least once. If the dropdown shows generic IDs, start auto-scroll once to grant access, then reopen the picker.
- Plugging or unplugging a mic while the picker is open refreshes the list automatically.
- If the previously selected mic is unavailable when auto-scroll starts (unplugged, disconnected hub, etc.), it falls back to the system default and briefly shows "Saved mic unavailable — using default" in the indicator. The saved selection is kept so it picks up automatically when you reconnect.
- A microphone change takes effect the next time you start auto-scroll; it does not interrupt an active session.

### Keyboard Shortcuts

#### Shortcuts for the managing the teleprompter overlay

| Shortcut              | Action                        |
| --------------------- | ----------------------------- |
| `Right Arrow`         | Jump to next section (H2)     |
| `Left Arrow`          | Jump to previous section (H2) |
| `Up/Down Arrow`       | Scroll up/down                |
| `Cmd/Ctrl+Plus`       | Increase font size            |
| `Cmd/Ctrl+Minus`      | Decrease font size            |
| `Cmd/Ctrl+0`          | Reset font size to default    |
| `Cmd/Ctrl+M`          | Toggle mirror/flip mode       |
| `Cmd/Ctrl+Shift+Up`   | Increase background opacity   |
| `Cmd/Ctrl+Shift+Down` | Decrease background opacity   |
| `Cmd/Ctrl+Shift+0`    | Reset opacity to default      |
| `Cmd/Ctrl+Shift+T`    | Toggle always on top          |
| `Cmd/Ctrl+Shift+X`    | Toggle click through          |

#### Shortcuts for managing the editor

| Shortcut              | Action                        |
| --------------------- | ----------------------------- |
| `Cmd/Ctrl+N`          | New file                      |
| `Cmd/Ctrl+O`          | Open a script file            |
| `Cmd/Ctrl+E`          | Toggle editor / preview       |
| `Cmd/Ctrl+S`          | Save (in editor mode)         |
| `Cmd/Ctrl+Shift+S`    | Save As (in editor mode)      |

#### Shortcuts for steady scroll

| Shortcut                 | Action                                 |
| ------------------------ | -------------------------------------- |
| `Space`                  | Start or pause steady scroll           |
| `Cmd/Ctrl+Shift+Space`   | Start or pause steady scroll (menu)    |
| `Up` (while scrolling)   | Increase pace by 5 words per minute    |
| `Down` (while scrolling) | Decrease pace by 5 words per minute    |

#### Shortcuts for voice-driven auto-scroll

| Shortcut                            | Action                     |
| ----------------------------------- | -------------------------- |
| `Cmd/Ctrl+Shift+L`                  | Toggle auto-scroll         |
| `Cmd/Ctrl+]`                        | Increase auto-scroll speed |
| `Cmd/Ctrl+[`                        | Decrease auto-scroll speed |
| `Cmd/Ctrl+\`                        | Reset auto-scroll speed    |
| `Cmd+Option+Up` / `Ctrl+Alt+Up`     | Move reading line up       |
| `Cmd+Option+Down` / `Ctrl+Alt+Down` | Move reading line down     |
| `Cmd+Option+0` / `Ctrl+Alt+0`       | Reset reading line         |

## Controls

Open **Controls > Voice, Clicker and Gamepad** to configure inputs. Voice commands and gamepad controls start off.

- **Voice commands.** Enable them before starting voice follow. Say “Prompter” followed by “pause”, “resume”, “faster”, “slower”, “back”, “next”, “section three” or “resync”. Sections count from the first H2. Resync returns speech matching to the reading line. Pausing keeps the microphone on so it can hear “resume”. Use `Cmd/Ctrl+Shift+L` to stop listening.
- **Word corrections.** Enter one pair per line, with the word the recognizer hears on the left and the word in the script on the right, such as `Neal = Neil`. Changes apply the next time you start listening.
- **Clicker or pedal.** Focus an action field and press the key your device sends. Backspace clears a binding. These bindings work in preview when the prompter has focus.
- **Game controller.** Press a button to make a connected controller available. On a standard controller, A toggles steady scroll, B toggles voice follow, the shoulder buttons change speed and the D-pad scrolls or changes sections.
- **Operator window.** Choose **Controls > Toggle Control Pad** for a separate upright window. Mirroring affects only the script.

### Phone remote

On a trusted private Wi-Fi network, choose **Controls > Start Phone Remote** and scan the code on the control pad. The computer and phone must be able to reach each other. The phone can control navigation, speed and both scrolling modes, including starting microphone input.

The remote is off at launch. It uses unencrypted HTTP on a private IPv4 interface, with a new random pairing key each time it starts. Keep the QR code private. Repeated rejected keys temporarily block requests from that address. Close the control pad or choose **Stop Phone Remote** to disconnect and revoke the key. Scan a new code to reconnect.

## Developer Setup

1. Install [Node.js](https://nodejs.org/) (24.15 or newer) and the pnpm version pinned in `package.json`.
1. Clone or download the source code.
1. Open a terminal/command window, change to the source code folder, and install dependencies using `pnpm install --frozen-lockfile`.
1. Launch the app with `pnpm start`.

Run `pnpm test` for regression tests and `pnpm exec eslint .` for a read-only lint check. Run `pnpm build` to package the app for the current platform. The build checks the archive contents and the unpacked native speech libraries. Install dependencies for the target platform before packaging.

## Acknowledgments

Several features were ported or adapted from [Sightline Prompter](https://github.com/JoJo-1965/sightline-prompter) by Joanne Lockwood, SEE Change Happen Ltd, under the MIT license. These include document import, local speech recognition, window placement and reading aids. See [LICENSE](LICENSE).

## Origin Story

This app was originally built "in the open" on the [All Hands on Tech Live](https://www.twitch.tv/pluralsight_live) developer stream. You can watch past streams on Pluralsight's [YouTube](https://www.youtube.com/c/pluralsight), [LinkedIn](https://www.linkedin.com/company/pluralsight), or [Facebook](https://www.facebook.com/pluralsight).
