// Electron main process.
// Owns the window and the raw TCP sockets to VNC servers. The renderer
// (noVNC) talks to these sockets over IPC, so no local proxy server is needed.
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const net = require('node:net');
const path = require('node:path');

// Keyed by `${webContentsId}:${socketId}`; socket ids are chosen by the renderer.
const sockets = new Map();
const key = (sender, id) => `${sender.id}:${id}`;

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

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
