import { contextBridge, ipcRenderer } from 'electron';

ipcRenderer.on('port', (e) => window.postMessage('port', '*', e.ports));
contextBridge.exposeInMainWorld('capture', { report: (kind: string, reason: string) => ipcRenderer.send('capture', kind, reason) });
