# JVNC

A VNC viewer for Windows and macOS. The goal is a viewer that can pick a single
monitor out of a multi-monitor remote machine and stream only that monitor,
plus an address book of saved servers.

## Status

**v0.1 — basic viewer.** Connect to one VNC server (tested against standard
VNC password auth, as used by TightVNC), view it, and control it with mouse
and keyboard.

Roadmap:

1. ~~Basic viewer~~
2. Address book with passwords encrypted by the OS keychain
3. Single-monitor mode that asks the server for only the chosen monitor's area
4. Windows `.exe` and macOS `.app` builds via GitHub Actions

## Running it

Requires Node.js 20 or newer.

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
