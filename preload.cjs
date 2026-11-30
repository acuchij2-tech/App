const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronSATBridge', {
  isElectron: true,
  getMachineId: () => ipcRenderer.invoke('get-machine-id'),
  sendSOAP: async (payload) => ipcRenderer.invoke('sat-soap-request', payload),
});
