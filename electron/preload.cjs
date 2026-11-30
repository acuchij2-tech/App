const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronSATBridge', {
  isElectron: true,
  brand: 'Sanchez Consulting and Projections',
  getEditionInfoSync: () => ipcRenderer.sendSync('get-edition-info-sync'),
  getEditionInfo: () => ipcRenderer.invoke('get-edition-info'),
  setUpdateServerUrl: (url) => ipcRenderer.invoke('set-update-server-url', url),
  checkForUpdates: () => ipcRenderer.invoke('ota-check-updates'),
  downloadAndApplyUpdate: () => ipcRenderer.invoke('ota-apply-update'),
  rollbackUpdate: () => ipcRenderer.invoke('ota-rollback-update'),
  reloadApp: () => ipcRenderer.invoke('ota-reload-app'),
  onUpdateStatus: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_event, data) => cb(data);
    ipcRenderer.on('ota-update-status', handler);
    return () => ipcRenderer.removeListener('ota-update-status', handler);
  },
  getMachineId: () => ipcRenderer.invoke('get-machine-id'),
  sendSOAP: async (payload) => ipcRenderer.invoke('sat-soap-request', payload),
  openNativeFiles: async (options) => ipcRenderer.invoke('open-native-files', options),
  saveNativeFile: async (options) => ipcRenderer.invoke('save-native-file', options),
  exportSignedFolder: async (payload) => ipcRenderer.invoke('export-signed-folder', payload),
});
