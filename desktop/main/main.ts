import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.ts';
import { Runtime } from './runtime.ts';
import { adapter } from './adapters.ts';
import { detectEngines, guides } from './engines.ts';
import type { Engine } from './contracts.ts';

const base = dirname(fileURLToPath(import.meta.url));
let window: BrowserWindow | undefined;
let runtime: Runtime;
let store: Store;
let quitting = false;
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance',() => {window?.show();window?.focus();});
  void app.whenReady().then(() => {
    store = new Store(join(app.getPath('userData'),'relay.sqlite'));
    const snapshot = () => ({...store.snapshot(),approvals:runtime.pending()});
    runtime = new Runtime(store,() => {
      if (window && !window.isDestroyed()) window.webContents.send('relay:changed',snapshot());
    },adapter);
    const handlers:Record<string,(...args:any[]) => unknown> = {
      snapshot,
      engines:detectEngines,
      pickDirectory:async () => {
        const result = await dialog.showOpenDialog({properties:['openDirectory']});
        return result.canceled ? undefined : result.filePaths[0];
      },
      saveAgent:input => runtime.saveAgent(input),
      saveProject:input => runtime.saveProject(input),
      saveMemory:input => runtime.saveMemory(input),
      inspect:(agent,chat,cwd) => runtime.inspect(agent,chat,cwd),
      send:input => {runtime.send(input);},
      handoff:input => {runtime.handoff(input);},
      cancel:chat => runtime.cancel(chat),
      decide:(id,option) => runtime.decide(id,option),
      resetSession:(agent,chat,cwd) => runtime.resetSession(agent,chat,cwd),
      openGuide:(engine:Engine) => {
        if (!Object.hasOwn(guides,engine)) throw new Error('未知引擎');
        return shell.openExternal(guides[engine]);
      },
    };
    for (const [method,handler] of Object.entries(handlers)) {
      ipcMain.handle('relay:'+method,(event,...args) => {
        if (event.sender !== window?.webContents || event.senderFrame !== window.webContents.mainFrame) {
          throw new Error('无效的调用来源');
        }
        return handler(...args);
      });
    }
    window = new BrowserWindow({
      width:1360,height:900,minWidth:880,minHeight:640,title:'Relay',backgroundColor:'#f6f8f2',
      webPreferences:{preload:join(base,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true},
    });
    window.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    window.webContents.on('will-navigate',event => event.preventDefault());
    void window.loadFile(join(base,'../renderer/index.html'));
  });
  app.on('window-all-closed',() => app.quit());
  app.on('before-quit',event => {
    if (quitting || !runtime) return;
    event.preventDefault();
    quitting = true;
    void runtime.shutdown().finally(() => {store.close();app.quit();});
  });
}
