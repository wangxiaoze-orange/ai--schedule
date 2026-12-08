import { contextBridge, ipcRenderer } from 'electron';

const methods = ['snapshot','engines','pickDirectory','saveAgent','saveProject','saveMemory','inspect',
  'send','handoff','cancel','decide','resetSession','openGuide'];
const api = Object.fromEntries(methods.map(method => [
  method, (...args: unknown[]) => ipcRenderer.invoke('relay:' + method,...args),
]));
contextBridge.exposeInMainWorld('relay',{
  ...api,
  subscribe: (listener:(snapshot:unknown) => void) => {
    const receive = (_event:unknown,snapshot:unknown) => listener(snapshot);
    ipcRenderer.on('relay:changed',receive);
    return () => ipcRenderer.removeListener('relay:changed',receive);
  },
});
