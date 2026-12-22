const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('festivalAPI', {
  isElectron: true,
  listSaves: () => ipcRenderer.invoke('festival:list-saves'),
  saveFestival: (id, payload) => ipcRenderer.invoke('festival:save', { id, payload }),
  loadFestival: (id) => ipcRenderer.invoke('festival:load', id),
  deleteSave: (id) => ipcRenderer.invoke('festival:delete-save', id),
  getCustomVoiceUrl: (key) => ipcRenderer.invoke('festival:custom-voice-url', key),
  openVoiceFolder: () => ipcRenderer.invoke('festival:open-voice-folder'),
  toggleFullscreen: () => ipcRenderer.invoke('festival:toggle-fullscreen')
});
