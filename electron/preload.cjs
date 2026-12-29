const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  initial: () => ipcRenderer.invoke('document:initial'),
  open: () => ipcRenderer.invoke('document:open'),
  nextLaunch: () => ipcRenderer.invoke('document:next-launch'),
  listenLaunches: () => ipcRenderer.send('launch:ready'),
  drop: (files) => ipcRenderer.invoke('document:drop', files.map(file => webUtils.getPathForFile(file))),
  save: (id, text, saveAs, automatic = false) => ipcRenderer.invoke('document:save', id, text, saveAs, automatic),
  readSettings: () => ipcRenderer.invoke('settings:read'),
  openWith: (action) => ipcRenderer.invoke('settings:open-with', action),
  copyText: (text) => ipcRenderer.invoke('clipboard:write-text', text),
  writeSettings: (settings) => ipcRenderer.invoke('settings:write', settings),
  print: (id, html, mode) => ipcRenderer.invoke('document:print', id, html, mode),
  chooseSearchFolder: () => ipcRenderer.invoke('search:choose-folder'),
  searchFolder: (request) => ipcRenderer.invoke('search:folder', request),
  cancelSearch: () => ipcRenderer.invoke('search:cancel'),
  openSearchFile: (filePath) => ipcRenderer.invoke('search:open-file', filePath),
  newDocument: (kind) => ipcRenderer.invoke('document:new', kind),
  confirmChanges: (id) => ipcRenderer.invoke('document:confirm', id),
  closeDocument: (id) => ipcRenderer.invoke('document:close', id),
  close: () => ipcRenderer.invoke('window:close'),
  image: (id, source) => ipcRenderer.invoke('document:image', id, source),
  onCommand: (callback) => {
    const listener = (_event, command) => callback(command);
    ipcRenderer.on('editor:command', listener);
    return () => ipcRenderer.removeListener('editor:command', listener);
  },
});
