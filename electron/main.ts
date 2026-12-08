import { app, BrowserWindow, dialog, ipcMain, session, WebContentsView } from 'electron';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { AdminAuth } from './admin.js';
import { addressToUrl, isWebUrl } from './navigation.js';
import { discoverProfiles, importBookmarks, previewImport, readBookmarkHtml, readProfile } from './bookmarks/index.js';
import type { BookmarkNode, DuplicateStrategy, Folder, Profile } from './bookmarks/index.js';
import { SQLiteBookmarkStore } from './bookmarks/store.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let window: BrowserWindow;
let view: WebContentsView;
let auth: AdminAuth;
let store: SQLiteBookmarkStore;
let visible = false;
let profiles = new Map<string, Profile>();
let pending: { tree: Folder; source: string; profile: string } | null = null;

const browserNames: Record<Profile['browser'], string> = {
  chrome: 'Google Chrome', edge: 'Microsoft Edge', firefox: 'Mozilla Firefox',
  brave: 'Brave', opera: 'Opera', 'opera-gx': 'Opera GX'
};

function emitState() {
  if (!window || window.isDestroyed()) return;
  const contents = view.webContents;
  window.webContents.send('browser:state', {
    url: contents.getURL(),
    title: contents.getTitle(),
    isLoading: contents.isLoading(),
    canGoBack: contents.navigationHistory.canGoBack(),
    canGoForward: contents.navigationHistory.canGoForward()
  });
}

function resizeView() {
  if (!window || !view || window.isDestroyed()) return;
  const [width, height] = window.getContentSize();
  view.setBounds(visible
    ? { x: 0, y: Math.min(220, height), width, height: Math.max(0, height - 220) }
    : { x: 0, y: 0, width: 0, height: 0 });
}

function requireSender(event: Electron.IpcMainInvokeEvent) {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
    throw new Error('Action non autorisée.');
  }
}

function handle(channel: string, handler: (...args: unknown[]) => unknown) {
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    requireSender(event);
    return handler(...args);
  });
}

function registerBrowserHandlers() {
  handle('browser:navigate', async (input) => {
    if (typeof input !== 'string') throw new Error('Adresse invalide.');
    const url = addressToUrl(input);
    visible = true;
    resizeView();
    await view.webContents.loadURL(url);
  });
  handle('browser:back', () => {
    if (view.webContents.navigationHistory.canGoBack()) view.webContents.navigationHistory.goBack();
  });
  handle('browser:forward', () => {
    if (view.webContents.navigationHistory.canGoForward()) view.webContents.navigationHistory.goForward();
  });
  handle('browser:home', () => { visible = false; resizeView(); });
  handle('browser:reload', () => view.webContents.reload());
  handle('browser:stop', () => view.webContents.stop());
  handle('browser:zoom', (delta) => {
    if (typeof delta !== 'number' || ![-1, 1].includes(delta)) throw new Error('Zoom invalide.');
    const level = view.webContents.getZoomLevel();
    view.webContents.setZoomLevel(Math.max(-3, Math.min(3, level + delta)));
  });
  handle('browser:show', (value) => {
    if (typeof value !== 'boolean') throw new Error('Affichage invalide.');
    visible = value;
    resizeView();
  });
  handle('admin:status', () => auth.status());
  handle('admin:setup', (password) => auth.setup(password));
  handle('admin:login', (password) => auth.login(password));
  handle('admin:logout', () => { auth.logout(); profiles.clear(); pending = null; });
}

function folderIds(folder: Folder): string[] {
  return [folder.id, ...folder.children.flatMap(child => child.type === 'folder' ? folderIds(child) : [])];
}

function publicItem(node: BookmarkNode): object {
  if (node.type === 'folder') {
    return { id: node.id, type: node.type, title: node.id === 'root' ? 'Favoris à la racine' : node.name, children: node.children.map(publicItem) };
  }
  if (node.type === 'bookmark') return { id: node.id, type: node.type, title: node.name, url: node.url };
  return { id: node.id, type: node.type, title: '' };
}

function preparePreview(tree: Folder, source: string, profile: string) {
  const analysis = previewImport(tree, store.listUrls(), { selectedFolderIds: folderIds(tree), strategy: 'skip' });
  const invalidIds = new Set(analysis.items.filter(item => !item.valid).map(item => item.id));
  const invalid: string[] = [];
  function collect(node: BookmarkNode) {
    if (node.type === 'folder') node.children.forEach(collect);
    else if (node.type === 'bookmark' && invalidIds.has(node.id)) invalid.push(`${node.name || 'Sans titre'} : ${node.url || '(adresse vide)'}`);
  }
  collect(tree);
  pending = { tree, source, profile };
  return {
    source, profile, items: [publicItem(tree)], bookmarks: analysis.counts.selected,
    folders: folderIds(tree).length - 1, invalid, duplicates: analysis.counts.duplicates
  };
}

function registerBookmarkHandlers() {
  handle('bookmarks:profiles', () => {
    auth.require();
    profiles = new Map(discoverProfiles().map(profile => [randomUUID(), profile]));
    return [...profiles].map(([id, profile]) => ({ id, browser: browserNames[profile.browser], name: profile.name }));
  });
  handle('bookmarks:preview', id => {
    auth.require();
    if (typeof id !== 'string' || !profiles.has(id)) throw new Error('Profil inconnu.');
    const profile = profiles.get(id)!;
    pending = null;
    return preparePreview(readProfile(profile, app.getPath('userData')), browserNames[profile.browser], profile.name);
  });
  handle('bookmarks:html', async () => {
    auth.require();
    pending = null;
    const selection = await dialog.showOpenDialog(window, {
      title: 'Choisir un fichier de favoris',
      properties: ['openFile'],
      filters: [{ name: 'Fichiers de favoris HTML', extensions: ['html', 'htm'] }]
    });
    auth.require();
    if (selection.canceled) return null;
    if (selection.filePaths.length !== 1) throw new Error('Fichier invalide.');
    return preparePreview(readBookmarkHtml(selection.filePaths[0]), 'Fichier HTML', path.basename(selection.filePaths[0]));
  });
  handle('bookmarks:import', (ids, mode) => {
    auth.require();
    if (!pending) throw new Error('Choisissez d’abord une source.');
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100_001 ||
        !ids.every(id => typeof id === 'string' && id.length <= 128) ||
        typeof mode !== 'string' || !['skip', 'new', 'all'].includes(mode)) throw new Error('Sélection invalide.');
    const result = importBookmarks(store, store.rootId, pending.tree, {
      selectedFolderIds: ids, strategy: mode as DuplicateStrategy
    });
    pending = null;
    return {
      imported: result.importedBookmarks, foldersCreated: result.importedFolders,
      duplicatesSkipped: result.duplicatesSkipped, invalid: result.invalid, errors: []
    };
  });
  handle('bookmarks:list', () => {
    const links: { id: string; title: string; url: string }[] = [];
    function collect(node: BookmarkNode) {
      if (node.type === 'folder') node.children.forEach(collect);
      else if (node.type === 'bookmark') links.push({ id: node.id, title: node.name, url: node.url });
    }
    collect(store.listBookmarks());
    return links;
  });
}

async function createWindow() {
  auth = new AdminAuth(path.join(app.getPath('userData'), 'admin.json'));
  store = new SQLiteBookmarkStore(path.join(app.getPath('userData'), 'bookmarks.sqlite'));
  window = new BrowserWindow({
    width: 1280, height: 820, minWidth: 800, minHeight: 600, title: 'Papa Browser',
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      webSecurity: true, webviewTag: false
    }
  });
  view = new WebContentsView({
    webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      webSecurity: true, webviewTag: false, partition: 'persist:papa-web'
    }
  });
  window.contentView.addChildView(view);
  resizeView();
  window.on('resize', resizeView);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('will-navigate', (event, url) => { if (!isWebUrl(url)) event.preventDefault(); });
  view.webContents.on('will-redirect', (event, url) => { if (!isWebUrl(url)) event.preventDefault(); });
  view.webContents.on('did-start-loading', emitState);
  view.webContents.on('did-stop-loading', emitState);
  view.webContents.on('did-navigate', emitState);
  view.webContents.on('did-navigate-in-page', emitState);
  view.webContents.on('page-title-updated', emitState);
  const webSession = session.fromPartition('persist:papa-web');
  webSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  webSession.setPermissionCheckHandler(() => false);
  webSession.webRequest.onBeforeRequest({ urls: ['file://*/*'] }, (_details, callback) => callback({ cancel: true }));
  webSession.on('will-download', (event) => {
    event.preventDefault();
    void dialog.showMessageBox(window, { type: 'info', message: 'Les téléchargements ne sont pas encore disponibles.' });
  });
  await window.loadFile(path.join(here, '../dist/index.html'));
}

app.whenReady().then(async () => {
  registerBrowserHandlers();
  registerBookmarkHandlers();
  await createWindow();
}).catch(error => {
  console.error(error);
  app.quit();
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => store?.close());
