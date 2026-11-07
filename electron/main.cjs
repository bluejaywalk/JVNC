// Electron main process.
// Owns the window and the raw TCP sockets to VNC servers. The renderer
// (noVNC) talks to these sockets over IPC, so no local proxy server is needed.
const { app, BrowserWindow, ipcMain, shell, safeStorage, nativeImage } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { AddressBook } = require('./address-book.cjs');
const { attachSystemKeys } = require('./system-keys.cjs');

let addressBook = null;

// On Linux, safeStorage can fall back to a hard-coded key ("basic_text"),
// which is not real protection, so refuse to store passwords there.
const secrets = {
  isAvailable() {
    if (!safeStorage.isEncryptionAvailable()) return false;
    if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text') return false;
    return true;
  },
  encrypt: (s) => safeStorage.encryptString(s),
  decrypt: (b) => safeStorage.decryptString(b),
};

// Keyed by `${webContentsId}:${socketId}`; socket ids are chosen by the renderer.
const sockets = new Map();
const key = (sender, id) => `${sender.id}:${id}`;

// System-key capture (Alt+Tab, Windows key) per window, keyed by webContents id.
const systemKeys = new Map();

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 640,
    minHeight: 480,
    backgroundColor: '#15171c',
    title: 'JVNC',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const wcId = win.webContents.id;
  systemKeys.set(wcId, attachSystemKeys(win));
  win.on('closed', () => systemKeys.delete(wcId));

  // Open external links in the default browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    win.loadURL(devUrl);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  // Close any sockets this window opened when it goes away.
  win.webContents.on('destroyed', () => {
    for (const [k, sock] of sockets) {
      if (sock.ownerId === win.webContents.id) {
        sock.destroy();
        sockets.delete(k);
      }
    }
  });
}

ipcMain.on('tcp:open', (event, id, host, port) => {
  const sender = event.sender;
  const emit = (channel, ...args) => {
    if (!sender.isDestroyed()) sender.send(channel, id, ...args);
  };

  port = Number(port);
  if (typeof host !== 'string' || !host.trim()) {
    emit('tcp:error', 'Missing host');
    emit('tcp:close');
    return;
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    emit('tcp:error', 'Invalid port');
    emit('tcp:close');
    return;
  }

  const sock = new net.Socket();
  sock.ownerId = sender.id;
  sockets.set(key(sender, id), sock);

  sock.setNoDelay(true);
  sock.setTimeout(15000);
  sock.on('connect', () => {
    sock.setTimeout(0);
    emit('tcp:open');
  });
  sock.on('timeout', () => sock.destroy(new Error(`Timed out connecting to ${host}:${port}`)));
  sock.on('data', (buf) => emit('tcp:data', buf));
  sock.on('error', (err) => emit('tcp:error', err.message));
  sock.on('close', () => {
    sockets.delete(key(sender, id));
    emit('tcp:close');
  });

  sock.connect(port, host.trim());
});

ipcMain.on('tcp:send', (event, id, data) => {
  const sock = sockets.get(key(event.sender, id));
  if (sock && !sock.destroyed) sock.write(Buffer.from(data));
});

ipcMain.on('tcp:close', (event, id) => {
  const sock = sockets.get(key(event.sender, id));
  if (sock) sock.end(() => sock.destroy());
});

// Send Alt+Tab, the Windows key and friends to the server instead of Windows.
// Returns false if capture was asked for but couldn't start.
ipcMain.handle('keys:capture', (event, on) => systemKeys.get(event.sender.id)?.setEnabled(on) ?? false);

// TEMPORARY (cursor debugging): writes each distinct cursor shape the server
// sends to Documents/JVNC-cursor-debug as a PNG plus the exact bytes.
const seenCursors = new Set();
ipcMain.on('debug:cursor', (_event, shape) => {
  try {
    const { rgba, w, h, hotx, hoty, stage } = shape;
    const bytes = Buffer.from(rgba);
    const hash = crypto.createHash('sha1').update(bytes).update(`${w}x${h}${stage}`).digest('hex').slice(0, 10);
    if (seenCursors.has(hash) || seenCursors.size >= 60) return;
    seenCursors.add(hash);
    const dir = path.join(app.getPath('documents'), 'JVNC-cursor-debug');
    fs.mkdirSync(dir, { recursive: true });
    const name = `${Date.now()}-${stage}-${w}x${h}-${hash}`;
    // nativeImage wants BGRA.
    const bgra = Buffer.alloc(bytes.length);
    for (let i = 0; i < bytes.length; i += 4) {
      bgra[i] = bytes[i + 2]; bgra[i + 1] = bytes[i + 1]; bgra[i + 2] = bytes[i]; bgra[i + 3] = bytes[i + 3];
    }
    const png = nativeImage.createFromBitmap(bgra, { width: w, height: h }).toPNG();
    fs.writeFileSync(path.join(dir, `${name}.png`), png);
    fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify({ stage, w, h, hotx, hoty, rgba: bytes.toString('base64') }));
  } catch (err) {
    console.error('cursor debug failed', err);
  }
});

// Address book. Errors are returned as { error } so the UI can show them.
const wrap = (fn) => async (_event, ...args) => {
  try {
    return { ok: fn(...args) ?? null };
  } catch (err) {
    return { error: err.message };
  }
};
ipcMain.handle('servers:list', wrap(() => ({ servers: addressBook.list(), canStorePasswords: addressBook.canStorePasswords() })));
ipcMain.handle('servers:save', wrap((server, password) => addressBook.save(server, password)));
ipcMain.handle('servers:remove', wrap((id) => addressBook.remove(id)));
ipcMain.handle('servers:password', wrap((id) => addressBook.getPassword(id)));
ipcMain.handle('servers:connected', wrap((id) => addressBook.markConnected(id)));

// One copy of the app at a time. A second copy would share the same data
// folder, which makes Chromium log "Unable to move the cache: Access is
// denied" on Windows and could race on servers.json. Opening JVNC again
// just brings the existing window forward.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
}

app.whenReady().then(() => {
  addressBook = new AddressBook(path.join(app.getPath('userData'), 'servers.json'), secrets);
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
