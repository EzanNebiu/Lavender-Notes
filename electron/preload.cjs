const { contextBridge, ipcRenderer } = require('electron');

function listen(channel, cb) {
  const h = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
}

contextBridge.exposeInMainWorld('lavender', {
  load: () => ipcRenderer.invoke('notes:load'),
  put: (notes) => ipcRenderer.invoke('notes:put', notes),
  onChanged: (cb) => listen('notes:changed', cb),
  onOpenNote: (cb) => listen('note:open', cb),
  onSynced: (cb) => listen('sync:info', cb),
  syncInfo: () => ipcRenderer.invoke('sync:info'),
  newCode: () => ipcRenderer.invoke('sync:newCode'),
  setOpenAtLogin: (on) => ipcRenderer.invoke('app:openAtLogin', on),
  openDataFolder: () => ipcRenderer.invoke('app:openDataFolder'),
  version: () => ipcRenderer.invoke('app:version'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: (info) => ipcRenderer.invoke('update:install', info),
  onUpdateProgress: (cb) => listen('update:progress', cb),
});
