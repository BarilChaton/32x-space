import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('saveSlots', {
  list: () => ipcRenderer.invoke('saves:list'),
  read: (id) => ipcRenderer.invoke('saves:read', id),
  readBackup: (id) => ipcRenderer.invoke('saves:read-backup', id),
  write: (id, document) => ipcRenderer.invoke('saves:write', id, document),
  backup: (id) => ipcRenderer.invoke('saves:backup', id),
  remove: (id) => ipcRenderer.invoke('saves:remove', id),
});

contextBridge.exposeInMainWorld('appControls', {
  quit: () => ipcRenderer.send('app:quit'),
  toggleFullscreen: () => ipcRenderer.invoke('app:toggle-fullscreen'),
});

contextBridge.exposeInMainWorld('assetFiles', {
  open: () => ipcRenderer.invoke('assets:open'),
  save: (document) => ipcRenderer.invoke('assets:save', document),
  publishStatus: () => ipcRenderer.invoke('assets:publish-status'),
  browse: () => ipcRenderer.invoke('assets:catalogue'),
  publish: (document, settings) =>
    ipcRenderer.invoke('assets:publish', document, settings),
  retire: (request) => ipcRenderer.invoke('assets:retire', request),
});
