'use strict'

/**
 * Reserved preload bridge with strictly scoped native directory picker and system privacy settings channels.
 * Keeps contextIsolation + sandbox + nodeIntegration=false intact.
 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('yggitDesktop', {
  runtime: 'electron',
  serviceMode: 'app',
  pickDirectory: (options) => ipcRenderer.invoke('yggit:pick-directory', options || {}),
  openPrivacySettings: (scope) => ipcRenderer.invoke('yggit:open-privacy-settings', scope),
})
