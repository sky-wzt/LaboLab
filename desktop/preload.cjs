const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('labolabDesktop', {
  isDesktopApp: true,
  platform: process.platform,
  updater: {
    getState: () => ipcRenderer.invoke('updater:get-state'),
    check: () => ipcRenderer.invoke('updater:check'),
    download: () => ipcRenderer.invoke('updater:download'),
    install: () => ipcRenderer.invoke('updater:install'),
    onStatus: (cb) => {
      const listener = (_event, state) => cb(state)
      ipcRenderer.on('updater:status', listener)
      return () => ipcRenderer.removeListener('updater:status', listener)
    },
  },
  bluetooth: {
    onDevices: (cb) => {
      const listener = (_event, devices) => cb(devices)
      ipcRenderer.on('bluetooth:devices', listener)
      return () => ipcRenderer.removeListener('bluetooth:devices', listener)
    },
    select: (deviceId) => ipcRenderer.invoke('bluetooth:select', deviceId),
    cancel: () => ipcRenderer.invoke('bluetooth:cancel'),
  },
})
