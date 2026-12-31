import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('convert', {
  read: (from: number, to: number) => ipcRenderer.invoke('read', from, to),
  write: (data: Uint8Array, position: number) => ipcRenderer.invoke('write', data, position),
  progress: (share: number) => ipcRenderer.send('progress', share),
});
