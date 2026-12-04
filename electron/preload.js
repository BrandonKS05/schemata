'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('schemata', {
  platform: process.platform,   // the page leaves room for the macOS traffic lights
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  testKey: (key, model) => ipcRenderer.invoke('settings:testKey', key, model),
  revealConfig: () => ipcRenderer.invoke('settings:reveal'),
  info: () => ipcRenderer.invoke('app:info'),
  deskView: {
    check: () => ipcRenderer.invoke('deskview:check'),
    lastError: () => ipcRenderer.invoke('deskview:lastError'),
    open: () => ipcRenderer.invoke('deskview:open'),
    relaunch: () => ipcRenderer.invoke('app:relaunch'),
  },
  // The camera path: frames (JPEG bytes) and status objects from the helper, commands back to it.
  camera: {
    start: (opts) => ipcRenderer.invoke('camera:start', opts),
    stop: () => ipcRenderer.invoke('camera:stop'),
    send: (obj) => ipcRenderer.invoke('camera:send', obj),
    list: () => ipcRenderer.invoke('camera:list'),
    permission: () => ipcRenderer.invoke('camera:permission'),
    onFrame: (cb) => { ipcRenderer.on('cam:frame', (event, bytes) => cb(bytes)); },
    onStatus: (cb) => { ipcRenderer.on('cam:status', (event, status) => cb(status)); },
    onStill: (cb) => { ipcRenderer.on('cam:still', (event, meta, bytes) => cb(meta, bytes)); },
  },
  openPrivacy: (pane) => ipcRenderer.invoke('app:openPrivacy', pane),
  savePng: (name, bytes) => ipcRenderer.invoke('files:savePng', name, bytes),
  exportPdf: (html, landscape) => ipcRenderer.invoke('files:pdf', html, landscape),
});
