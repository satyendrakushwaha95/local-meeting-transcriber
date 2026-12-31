import { contextBridge, ipcRenderer } from 'electron';
import type { AppEvent, Bridge } from '../core/api.js';

const bridge: Bridge = {
  call: (name, input) => ipcRenderer.invoke('command', name, input),
  onEvent: (listener) => {
    const handler = (_e: unknown, event: AppEvent) => listener(event);
    ipcRenderer.on('event', handler);
    return () => { ipcRenderer.off('event', handler); };
  },
};
contextBridge.exposeInMainWorld('app', bridge);
