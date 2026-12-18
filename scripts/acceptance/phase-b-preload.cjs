const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bench', {
  agent: r => ipcRenderer.invoke('agent:invoke', r),
  command: (kind, ...args) => ipcRenderer.invoke('sample:command', kind, ...args),
  onEvent: (id, cb) => {
    const fn = (_, chat, e) => {
      if (chat === id) cb(e);
    };
    ipcRenderer.on('agent:event', fn);
    return () => ipcRenderer.off('agent:event', fn);
  },
});
