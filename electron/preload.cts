import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('papa', {
  navigate: (input: string) => ipcRenderer.invoke('browser:navigate', input),
  openBookmark: (id: string) => ipcRenderer.invoke('browser:open-bookmark', id),
  openPdf: () => ipcRenderer.invoke('browser:open-pdf'),
  back: () => ipcRenderer.invoke('browser:back'),
  forward: () => ipcRenderer.invoke('browser:forward'),
  home: () => ipcRenderer.invoke('browser:home'),
  reload: () => ipcRenderer.invoke('browser:reload'),
  stop: () => ipcRenderer.invoke('browser:stop'),
  zoom: (delta: number) => ipcRenderer.invoke('browser:zoom', delta),
  showBrowser: (visible: boolean) => ipcRenderer.invoke('browser:show', visible),
  setBrowserInset: (inset: number) => ipcRenderer.invoke('browser:inset', inset),
  browserState: () => ipcRenderer.invoke('browser:state'),
  openExternalBrowser: () => ipcRenderer.invoke('browser:open-external'),
  newTab: () => ipcRenderer.invoke('browser:new-tab'),
  selectTab: (id: string) => ipcRenderer.invoke('browser:select-tab', id),
  closeTab: (id: string) => ipcRenderer.invoke('browser:close-tab', id),
  bookmarkTab: (id: string) => ipcRenderer.invoke('browser:bookmark-tab', id),
  onBrowserState: (callback: (state: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: unknown) => callback(state);
    ipcRenderer.on('browser:state', listener);
    return () => ipcRenderer.removeListener('browser:state', listener);
  },
  listHistory: () => ipcRenderer.invoke('history:list'),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  listDownloads: () => ipcRenderer.invoke('downloads:list'),
  revealDownload: (id: string) => ipcRenderer.invoke('downloads:reveal', id),
  onDownloadsChanged: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('downloads:changed', listener);
    return () => ipcRenderer.removeListener('downloads:changed', listener);
  },
  adminStatus: () => ipcRenderer.invoke('admin:status'),
  adminSetup: (password: string) => ipcRenderer.invoke('admin:setup', password),
  adminLogin: (password: string) => ipcRenderer.invoke('admin:login', password),
  adminLogout: () => ipcRenderer.invoke('admin:logout'),
  profiles: () => ipcRenderer.invoke('bookmarks:profiles'),
  chooseHtml: () => ipcRenderer.invoke('bookmarks:html'),
  previewProfile: (id: string) => ipcRenderer.invoke('bookmarks:preview', id),
  importBookmarks: (ids: string[], mode: string) => ipcRenderer.invoke('bookmarks:import', ids, mode),
  listBookmarks: () => ipcRenderer.invoke('bookmarks:list'),
  listManagedBookmarks: () => ipcRenderer.invoke('bookmarks:tree'),
  getBookmarkHome: () => ipcRenderer.invoke('bookmarks:get-home'),
  getFrequentBookmarks: () => ipcRenderer.invoke('bookmarks:frequent'),
  addBookmark: (input: unknown) => ipcRenderer.invoke('bookmarks:add', input),
  updateBookmark: (id: string, input: unknown) => ipcRenderer.invoke('bookmarks:update', id, input),
  moveBookmark: (id: string, parentId: string, index?: number) => ipcRenderer.invoke('bookmarks:move', id, parentId, index),
  deleteBookmark: (id: string) => ipcRenderer.invoke('bookmarks:delete', id),
  setBookmarkPin: (id: string, pin: unknown) => ipcRenderer.invoke('bookmarks:pin', id, pin),
  moveBookmarkPin: (id: string, index: number) => ipcRenderer.invoke('bookmarks:move-pin', id, index),
  setBookmarkHomeHeading: (heading: string) => ipcRenderer.invoke('bookmarks:home-heading', heading),
  listEvents: (query?: unknown) => ipcRenderer.invoke('operations:events', query),
  createReport: (query?: unknown) => ipcRenderer.invoke('operations:report', query),
  exportReport: (format: string, query?: unknown) => ipcRenderer.invoke('operations:export', format, query),
  getRetention: () => ipcRenderer.invoke('operations:retention'),
  updateRetention: (settings: unknown) => ipcRenderer.invoke('operations:set-retention', settings),
  getAgentStatus: () => ipcRenderer.invoke('operations:agent'),
});
