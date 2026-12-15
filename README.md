# JVNC

A VNC viewer for Windows and macOS. The goal is a viewer that can pick a single
monitor out of a multi-monitor remote machine and stream only that monitor,
plus an address book of saved servers.

## Status

**v0.3 — viewer, address book and single-monitor mode.** Connect to a VNC
server (tested against standard VNC password auth, as used by TightVNC), view
it, and control it with mouse and keyboard. Save servers in the sidebar;
double-click one to connect. Pick one monitor of a multi-monitor machine and
only that monitor is streamed.

Roadmap:

1. ~~Basic viewer~~
2. ~~Address book with passwords encrypted by the OS keychain~~
3. ~~Single-monitor mode that asks the server for only the chosen monitor's area~~
4. ~~Windows `.exe` and macOS `.app` builds via GitHub Actions~~

## Download

Builds for Windows and macOS are on the
[Releases page](https://github.com/bluejaywalk/JVNC/releases). JVNC needs
Windows 10 or newer, or macOS 13 (Ventura) or newer:

| Platform | File |
|---|---|
| Windows | `JVNC-<version>-win-x64-setup.exe` (installer) or `-win-x64.zip` (portable) |
| Mac with Apple silicon | `JVNC-<version>-mac-arm64.dmg` |
| Mac with Intel | `JVNC-<version>-mac-x64.dmg` |

The builds aren't code-signed yet. On Windows, SmartScreen may warn: click
**More info → Run anyway**. On macOS, right-click the app and choose **Open**
the first time. If macOS says the app "is damaged", run
`xattr -cr /Applications/JVNC.app` in Terminal.

### Updates

When JVNC starts it checks the Releases page for a newer version and asks
whether to install it.

- **Windows (installed with the setup `.exe`)**: click **Install now**. JVNC
  downloads the update, closes, installs it and opens again.
- **Windows portable zip, and macOS**: JVNC offers to open the download page
  instead. Mac builds aren't code-signed, and macOS only lets signed apps
  update themselves.

If the check fails (offline, or a release whose builds haven't finished) JVNC
says nothing and starts normally.

### Making a release

Every push and pull request builds the apps; the files are attached to the
workflow run under **Actions**. To publish a release, bump `version` in
`package.json` and merge it, then on GitHub go to **Releases → Draft a new
release**, create a tag such as `0.4.0`, and publish. The workflow builds the
apps and attaches the installers, plus the update files (`latest.yml`,
`latest-mac.yml`, `*.blockmap`) that installed copies read to find updates, to
that release about five minutes later. Leave those files on the release.

To add installers to a release that doesn't have them, go to **Actions →
Build → Run workflow** and enter the release's tag.

To build locally for the computer you're on: `npm run dist` (output in
`release/`).

## Running from source

Requires Node.js 22 or newer.

```sh
npm install
npm start        # build, then launch the app
npm run dev      # live-reload while developing
npm test         # unit tests
```

In the Host field you can type `host`, `host:port`, or the VNC display form
`host:1` (which means port 5901).

## How it works

- **Electron + TypeScript + Vite.** The UI is a web page inside Electron.
- **noVNC** handles the VNC (RFB) protocol, decoding and input.
- **No proxy server.** Browser VNC clients usually need a local
  WebSocket-to-TCP proxy, because web pages can't open raw TCP connections.
  JVNC instead gives noVNC a WebSocket-shaped object
  ([`src/tcp-channel.ts`](src/tcp-channel.ts)) that forwards bytes over IPC to
  a real TCP socket in the Electron main process
  ([`electron/main.cjs`](electron/main.cjs)). Nothing listens on a local port.
- The page runs sandboxed with context isolation; the only thing exposed to it
  is the small TCP API in [`electron/preload.cjs`](electron/preload.cjs).

## Saved servers

Saved servers live in `servers.json` in the app's data folder
(`%APPDATA%\JVNC` on Windows, `~/Library/Application Support/JVNC` on macOS).
Passwords in that file are encrypted with Electron's `safeStorage`, which uses
the macOS Keychain or Windows DPAPI, so the file is useless on another machine
or user account. A password is only stored after the server accepts it. On
Linux without a real keyring, password saving is turned off.

## Several sessions at once

Each JVNC window is its own session, so you can be connected to two (or more)
computers at the same time, or to two monitors of the same computer. Open
another window with **New window** (next to the server list, or in the
toolbar while connected), **File → New Window** (Ctrl+Shift+N, Cmd+Shift+N on
a Mac), or simply by starting JVNC again. The window title shows which
computer each window is connected to. Alt+Tab capture follows whichever JVNC
window is in front, and the saved-server list stays in step across windows.

## Single-monitor mode

While connected, open the view dropdown in the toolbar and choose
**Choose monitor or area…**. You'll see the whole remote
desktop with a box over each monitor:

- If the server reports its monitors (TigerVNC and other servers with the
  ExtendedDesktopSize extension do), those are shown.
- Otherwise (TightVNC, x11vnc) JVNC guesses from the desktop's shape, for
  example 3840×1080 → two 1920×1080 monitors side by side. Change the
  **Layout** dropdown if the guess is wrong.
- Or drag anywhere to draw your own area. Give it a name and press **Save
  view** to keep it for that server, or **Just view it** for a one-off.

Saved views appear in the toolbar dropdown for one-click switching, and as
chips at the top of the picker (hover to preview, × to delete). Saving views
needs the server to be in the address book.

Pick one and JVNC shows only that area, scaled to the window, and asks the
server for updates to that area only, so the other monitors cost no bandwidth.
The toolbar shows the live download rate so you can see the difference. The
choice is remembered per saved server.

This needs small additions to noVNC (requesting a sub-rectangle, a cropped
viewport, and keeping the full monitor list). They live in
[`patches/@novnc+novnc+1.7.0.patch`](patches/@novnc+novnc+1.7.0.patch) and are
applied automatically by `npm install` via `patch-package`.

## Keyboard shortcuts on the remote computer

On Windows, **Alt+Tab**, **Alt+Shift+Tab**, the **Windows key** (including
combinations like Win+R or Win+L), **Ctrl+Esc** and **Alt+Esc** go to the
remote computer while a session window is in front. Windows normally keeps
these keys for itself, so JVNC catches them with a low-level keyboard hook
([`electron/system-keys.cjs`](electron/system-keys.cjs), using
[koffi](https://koffi.dev) to call the Windows API). The hook only runs while
the JVNC window has focus and is removed as soon as you click away. Untick
**Send Alt+Tab** in the toolbar to use Alt+Tab on your own computer again;
the choice is remembered.

Ctrl+Alt+Del can't be caught by any app, so use the **Ctrl+Alt+Del** button.
The **Win** button taps the Windows key on the remote computer (useful on a
Mac, which has no Windows key).

On a Mac, Option+Tab already reaches the remote computer as Alt+Tab.
Cmd+Tab still switches apps on the Mac.

## Copy and paste

Copied text is shared both ways while **Clipboard** is ticked in the toolbar.
Text you copy on the remote computer lands on your clipboard right away. Text
you copy on your own computer is sent to the remote one when you connect and
each time you switch back to the JVNC window, so Ctrl+V on the remote pastes
it. Untick **Clipboard** to stop sharing (remembered between sessions).

Only plain text is shared, not files or images. TightVNC's classic clipboard
only carries Latin-1, so characters outside it (emoji, most non-Latin
scripts) arrive as `?`. If nothing comes through, check that clipboard
transfer isn't turned off in the TightVNC Server configuration (it's on by
default).

## Mouse pointer

The remote computer's pointer is shown as your local mouse pointer, so it
moves without lag. Pick its size from the **Pointer** dropdown in the
toolbar: **match screen** (the default) keeps it in proportion to the remote
screen as shown, so it shrinks when **Fit to window** scales the screen
down; the percentages set a fixed size. The choice is remembered.

Windows' text I-beam inverts whatever is under it, which a VNC pointer can't
do, so JVNC shows it as a black beam with a white outline
([`src/cursor.ts`](src/cursor.ts)).
