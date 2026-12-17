// Exposes a tiny, explicit TCP API to the renderer. Nothing else from Node
// or Electron is reachable from the page.
const { contextBridge, ipcRenderer } = require('electron');

let nextId = 1;
const listeners = { open: new Map(), data: new Map(), error: new Map(), close: new Map() };

ipcRenderer.on('tcp:open', (_e, id) => listeners.open.get(id)?.());
ipcRenderer.on('tcp:data', (_e, id, data) => listeners.data.get(id)?.(data));
ipcRenderer.on('tcp:error', (_e, id, msg) => listeners.error.get(id)?.(msg));
ipcRenderer.on('tcp:close', (_e, id) => {
  listeners.close.get(id)?.();
  for (const map of Object.values(listeners)) map.delete(id);
});

let serversChangedHandler = null;
ipcRenderer.on('servers:changed', () => serversChangedHandler?.());

let fullScreenHandler = null;
ipcRenderer.on('window:fullscreen', (_e, on) => fullScreenHandler?.(Boolean(on)));
let toggleToolbarHandler = null;
ipcRenderer.on('ui:toggle-toolbar', () => toggleToolbarHandler?.());

let systemKeyHandler = null;
ipcRenderer.on('keys:system', (_e, keysym, code, down) => systemKeyHandler?.(keysym, code, down));

const call = async (channel, ...args) => {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (res.error) throw new Error(res.error);
  return res.ok;
};

contextBridge.exposeInMainWorld('jvnc', {
  platform: process.platform,
  // Opens another JVNC window with its own, independent session.
  newWindow: () => ipcRenderer.send('window:new'),
  window: {
    toggleFullScreen: () => ipcRenderer.send('window:toggle-fullscreen'),
    isFullScreen: () => ipcRenderer.invoke('window:is-fullscreen'),
    // Called whenever the window enters or leaves full screen.
    onFullScreen(handler) {
      fullScreenHandler = handler;
    },
    // Called from View > Show/Hide Toolbar.
    onToggleToolbar(handler) {
      toggleToolbarHandler = handler;
    },
  },
  keys: {
    // Only Windows needs (and has) the keyboard hook; elsewhere these keys
    // already reach the page or can't be captured at all.
    systemCaptureSupported: process.platform === 'win32',
    setSystemCapture: (on) => ipcRenderer.invoke('keys:capture', Boolean(on)),
    onSystemKey(handler) {
      systemKeyHandler = handler;
    },
  },
  servers: {
    list: () => call('servers:list'),
    save: (server, password) => call('servers:save', server, password),
    remove: (id) => call('servers:remove', id),
    password: (id) => call('servers:password', id),
    markConnected: (id) => call('servers:connected', id),
    // Called when another window changes the address book.
    onChanged(handler) {
      serversChangedHandler = handler;
    },
  },
  // The sandboxed page can't reach Electron's clipboard module directly.
  clipboard: {
    read: () => ipcRenderer.invoke('clipboard:read'),
    write: (text) => ipcRenderer.invoke('clipboard:write', String(text)),
  },
  tcp: {
    // Handlers are registered before the socket exists, so no event can be missed.
    open(host, port, handlers) {
      const id = nextId++;
      listeners.open.set(id, handlers.onOpen);
      listeners.data.set(id, handlers.onData);
      listeners.error.set(id, handlers.onError);
      listeners.close.set(id, handlers.onClose);
      ipcRenderer.send('tcp:open', id, host, port);
      return id;
    },
    send(id, data) {
      ipcRenderer.send('tcp:send', id, data);
    },
    close(id) {
      ipcRenderer.send('tcp:close', id);
    },
  },
});
