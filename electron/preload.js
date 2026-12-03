'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('schemata', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  info: () => ipcRenderer.invoke('app:info'),
  deskView: {
    check: () => ipcRenderer.invoke('deskview:check'),
    lastError: () => ipcRenderer.invoke('deskview:lastError'),
    open: () => ipcRenderer.invoke('deskview:open'),
    relaunch: () => ipcRenderer.invoke('app:relaunch'),
  },
  // Apple's Desk View app set up for the user: run (open, zoom out, press Start), whether it is switched on and allowed, and the question.
  deskAssist: {
    run: () => ipcRenderer.invoke('desk:assist'),
    allowed: () => ipcRenderer.invoke('desk:assistAllowed'),
    ask: () => ipcRenderer.invoke('desk:assistAsk'),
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
});
