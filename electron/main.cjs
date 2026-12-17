// Electron main process.
// Owns the windows and the raw TCP sockets to VNC servers. Each window is
// its own independent session; sockets, the keyboard hook and clipboard
// pushes are all tied to the window that asked for them. The renderer
// (noVNC) talks to these sockets over IPC, so no local proxy server is needed.
const { app, BrowserWindow, Menu, clipboard, ipcMain, shell, safeStorage } = require('electron');
const net = require('node:net');
const path = require('node:path');
const { AddressBook } = require('./address-book.cjs');
const { attachSystemKeys } = require('./system-keys.cjs');
const { checkForUpdatesOnStart } = require('./updater.cjs');

let addressBook = null;

// On Linux, safeStorage can fall back to a hard-coded key ("basic_text"),
// which is not real protection, so refuse to store passwords there.
// Uses the async safeStorage methods; the sync ones are deprecated in
// Electron 45 and removed in 46. Both read the same OS key store, so
// passwords saved by older versions still decrypt.
const secrets = {
  async isAvailable() {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
    if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text') return false;
    return true;
  },
  encrypt: (s) => safeStorage.encryptStringAsync(s),
  decrypt: async (b) => (await safeStorage.decryptStringAsync(b)).result,
};

// Keyed by `${webContentsId}:${socketId}`; socket ids are chosen by the renderer.
const sockets = new Map();
const key = (sender, id) => `${sender.id}:${id}`;

// System-key capture (Alt+Tab, Windows key) per window, keyed by webContents id.
const systemKeys = new Map();

// New windows open a little down and to the right of the one in front, so
// they don't land exactly on top of it.
const CASCADE = 30;
function cascadeFrom(win) {
  if (!win || win.isDestroyed() || win.isMinimized() || win.isMaximized() || win.isFullScreen()) return {};
  const [x, y] = win.getPosition();
  return { x: x + CASCADE, y: y + CASCADE };
}

function createWindow() {
  const front = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().at(-1);
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    ...cascadeFrom(front),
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

  // Tell the page when the window enters or leaves full screen, whichever
  // way it happened (toolbar button, View menu, F11, the green Mac button).
  const sendFullScreen = () => {
    if (!win.webContents.isDestroyed()) win.webContents.send('window:fullscreen', win.isFullScreen());
  };
  win.on('enter-full-screen', sendFullScreen);
  win.on('leave-full-screen', sendFullScreen);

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
  if (!sock) return;
  // Still connecting (or cancelling a connect): end() would wait for the
  // connect to finish or time out, so drop the attempt straight away.
  if (sock.connecting || sock.pending) sock.destroy();
  else sock.end(() => sock.destroy());
});

// Send Alt+Tab, the Windows key and friends to the server instead of Windows.
// Returns false if capture was asked for but couldn't start.
// Since Electron 44 these return promises; handle() waits for them.
ipcMain.handle('clipboard:read', () => clipboard.readText());
ipcMain.handle('clipboard:write', async (_event, text) => {
  if (typeof text === 'string') await clipboard.writeText(text);
});
ipcMain.on('window:new', () => createWindow());
ipcMain.on('window:toggle-fullscreen', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win) win.setFullScreen(!win.isFullScreen());
});
ipcMain.handle('window:is-fullscreen', (event) => BrowserWindow.fromWebContents(event.sender)?.isFullScreen() ?? false);
ipcMain.handle('keys:capture', (event, on) => systemKeys.get(event.sender.id)?.setEnabled(on) ?? false);

// Address book. Errors are returned as { error } so the UI can show them.
const wrap = (fn) => async (_event, ...args) => {
  try {
    return { ok: (await fn(...args)) ?? null };
  } catch (err) {
    return { error: err.message };
  }
};
// Tell the other windows the address book changed so their lists stay current.
const changes = (fn) => (event, ...args) => {
  const res = fn(event, ...args);
  Promise.resolve(res).then((r) => {
    if (r.error) return;
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.webContents.id !== event.sender.id && !w.isDestroyed()) w.webContents.send('servers:changed');
    }
  });
  return res;
};
ipcMain.handle('servers:list', wrap(async () => ({ servers: addressBook.list(), canStorePasswords: await addressBook.canStorePasswords() })));
ipcMain.handle('servers:save', changes(wrap((server, password) => addressBook.save(server, password))));
ipcMain.handle('servers:remove', changes(wrap((id) => addressBook.remove(id))));
ipcMain.handle('servers:password', wrap((id) => addressBook.getPassword(id)));
ipcMain.handle('servers:connected', changes(wrap((id) => addressBook.markConnected(id))));

// The standard menu, plus File > New Window and View > Toolbar / Full Screen.
// Menu shortcuts work even while the remote computer has the keyboard.
// Inside a session the toolbar has buttons for these too.
function buildMenu() {
  const isMac = process.platform === 'darwin';
  const newWindow = { label: 'New Window', accelerator: 'CmdOrCtrl+Shift+N', click: () => createWindow() };
  const toggleToolbar = {
    label: 'Show/Hide Toolbar',
    accelerator: 'CmdOrCtrl+Shift+M',
    click: (_item, win) => win?.webContents.send('ui:toggle-toolbar'),
  };
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [newWindow, { type: 'separator' }, isMac ? { role: 'close' } : { role: 'quit' }] },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        toggleToolbar,
        { role: 'togglefullscreen' },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// One copy of the app at a time. A second copy would share the same data
// folder, which makes Chromium log "Unable to move the cache: Access is
// denied" on Windows and could race on servers.json. Opening JVNC again
// opens a new window in the copy that is already running instead.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (app.isReady() && addressBook) createWindow();
  });
}

app.whenReady().then(() => {
  addressBook = new AddressBook(path.join(app.getPath('userData'), 'servers.json'), secrets);
  buildMenu();
  createWindow();
  checkForUpdatesOnStart();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
