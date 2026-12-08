import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('papa', {
  navigate: (input: string) => ipcRenderer.invoke('browser:navigate', input),
  back: () => ipcRenderer.invoke('browser:back'),
  forward: () => ipcRenderer.invoke('browser:forward'),
  home: () => ipcRenderer.invoke('browser:home'),
  reload: () => ipcRenderer.invoke('browser:reload'),
  stop: () => ipcRenderer.invoke('browser:stop'),
  zoom: (delta: number) => ipcRenderer.invoke('browser:zoom', delta),
  showBrowser: (visible: boolean) => ipcRenderer.invoke('browser:show', visible),
  onBrowserState: (callback: (state: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: unknown) => callback(state);
    ipcRenderer.on('browser:state', listener);
    return () => ipcRenderer.removeListener('browser:state', listener);
  },
  adminStatus: () => ipcRenderer.invoke('admin:status'),
  adminSetup: (password: string) => ipcRenderer.invoke('admin:setup', password),
  adminLogin: (password: string) => ipcRenderer.invoke('admin:login', password),
  adminLogout: () => ipcRenderer.invoke('admin:logout'),
  profiles: () => ipcRenderer.invoke('bookmarks:profiles'),
  chooseHtml: () => ipcRenderer.invoke('bookmarks:html'),
  previewProfile: (id: string) => ipcRenderer.invoke('bookmarks:preview', id),
  importBookmarks: (ids: string[], mode: string) => ipcRenderer.invoke('bookmarks:import', ids, mode),
  listBookmarks: () => ipcRenderer.invoke('bookmarks:list')
});
