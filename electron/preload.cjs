const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronSATBridge', {
  isElectron: true,
  brand: 'SCP ENTERPRISE — SANCHEZ CONSULTING AND PROJECTIONS S.A.S. DE C.V.',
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
  sendSOAP: async (payload) => ipcRenderer.invoke('sat-soap-request', payload),
  checkSatHealth: async () => ipcRenderer.invoke('sat-health-check'),
  decryptPrivateKey: async (payload) => ipcRenderer.invoke('sat-decrypt-key', payload),
  openNativeFiles: async (options) => ipcRenderer.invoke('open-native-files', options),
  saveNativeFile: async (options) => ipcRenderer.invoke('save-native-file', options),
  exportSignedFolder: async (payload) => ipcRenderer.invoke('export-signed-folder', payload),
  desktopNotify: async (payload) => ipcRenderer.invoke('desktop-notify', payload),
  detectDesktopJava: async () => ipcRenderer.invoke('desktop-java-detect'),
});
