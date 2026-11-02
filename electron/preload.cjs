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

contextBridge.exposeInMainWorld('jvnc', {
  platform: process.platform,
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
