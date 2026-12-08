import { app, BrowserWindow, dialog, ipcMain, protocol, session, shell } from 'electron';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AdminAuth } from './admin.js';
import { BrowserTabs } from './browser.js';
import { Downloads } from './downloads.js';
import { History } from './history.js';
import { PdfDocuments, PDF_SCHEME } from './pdf.js';
import { openInExternalBrowser } from './open-external.js';
import { renderReportPdf } from './report-export.js';
import { writeLocalFile } from './local-file.js';
import { WindowsAgent, type AgentStatus } from './windows-agent.js';
import { discoverProfiles, importBookmarks, previewImport, readBookmarkHtml, readProfile } from './bookmarks/index.js';
import type { BookmarkNode, DuplicateStrategy, Folder, Profile } from './bookmarks/index.js';
import { SQLiteBookmarkStore } from './bookmarks/store.js';
import { isBookmarkIcon } from './bookmarks/management.js';
import { OperationsStore, reportHtml, reportJson } from './operations/index.js';
import type { EventQuery, ReportQuery, RetentionSettings } from './operations/model.js';
import { cleanRetention, eventRisk, eventType, integer, object, queryPeriod } from './operations/validation.js';

app.setName('papa-browser');
protocol.registerSchemesAsPrivileged([{
  scheme: PDF_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);
const here = path.dirname(fileURLToPath(import.meta.url));
let window: BrowserWindow;
let browser: BrowserTabs;
let auth: AdminAuth;
let store: SQLiteBookmarkStore;
let downloads: Downloads;
let history: History;
const pdfDocuments = new PdfDocuments();
let operations: OperationsStore;
let pruneTimer: ReturnType<typeof setInterval>;
let agentTimer: ReturnType<typeof setInterval> | undefined;
let agent: WindowsAgent | undefined;
let agentStatus: AgentStatus = { state: 'unsupported', lastSeen: null };
let profiles = new Map<string, Profile>();
let pending: { tree: Folder; source: string; profile: string } | null = null;

const browserNames: Record<Profile['browser'], string> = {
  chrome: 'Google Chrome', edge: 'Microsoft Edge', firefox: 'Mozilla Firefox',
  brave: 'Brave', opera: 'Opera', 'opera-gx': 'Opera GX'
};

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
  handle('browser:navigate', (input) => {
    if (typeof input !== 'string') throw new Error('Adresse invalide.');
    return browser.navigate(input);
  });
  handle('browser:open-bookmark', id => browser.navigate(store.useBookmark(assertId(id))));
  handle('browser:open-pdf', async () => {
    if (browser.state().tabs.length >= 20) throw new Error('Fermez un onglet avant d’ouvrir un PDF.');
    const selection = await dialog.showOpenDialog(window, {
      title: 'Ouvrir un PDF',
      properties: ['openFile'],
      filters: [{ name: 'Documents PDF', extensions: ['pdf'] }],
    });
    if (selection.canceled) return false;
    if (selection.filePaths.length !== 1) throw new Error('Sélectionnez un seul fichier PDF.');
    const document = pdfDocuments.open(selection.filePaths[0]);
    try { await browser.openPdf(document); }
    catch (error) { pdfDocuments.release(document.url); throw error; }
    return true;
  });
  handle('browser:back', () => {
    if (browser.contents.navigationHistory.canGoBack()) browser.contents.navigationHistory.goBack();
  });
  handle('browser:forward', () => {
    if (browser.contents.navigationHistory.canGoForward()) browser.contents.navigationHistory.goForward();
  });
  handle('browser:home', () => browser.show(false));
  handle('browser:reload', () => browser.contents.reload());
  handle('browser:stop', () => browser.contents.stop());
  handle('browser:zoom', (delta) => {
    if (typeof delta !== 'number' || ![-1, 1].includes(delta)) throw new Error('Zoom invalide.');
    const level = browser.contents.getZoomLevel();
    browser.contents.setZoomLevel(Math.max(-3, Math.min(3, level + delta)));
  });
  handle('browser:show', (value) => {
    if (typeof value !== 'boolean') throw new Error('Affichage invalide.');
    browser.show(value);
  });
  handle('browser:inset', value => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 800) {
      throw new Error('Dimensions invalides.');
    }
    browser.setInset(value);
  });
  handle('browser:state', () => browser.state());
  handle('browser:open-external', () => openInExternalBrowser(
    browser.contents.getURL(),
    async domain => {
      const answer = await dialog.showMessageBox(window, {
        type: 'question',
        title: 'Ouvrir dans votre navigateur habituel',
        message: `Ouvrir ${domain} dans votre navigateur habituel ?`,
        detail: 'L’adresse complète sera transmise à ce navigateur. Son gestionnaire de mots de passe pourra éventuellement vous aider à vous connecter.',
        buttons: ['Annuler', 'Ouvrir'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      return answer.response === 1;
    },
    url => shell.openExternal(url),
  ));
  handle('browser:new-tab', () => browser.newTab());
  handle('browser:select-tab', id => browser.select(assertId(id)));
  handle('browser:close-tab', id => browser.close(assertId(id)));
  handle('browser:bookmark-tab', id => {
    const page = browser.bookmarkPage(assertId(id));
    return store.savePage(page.title, page.url);
  });
  handle('history:list', () => history.list());
  handle('history:clear', () => { history.clear(); store.clearBookmarkUsage(); });
  handle('downloads:list', () => downloads.list());
  handle('downloads:reveal', id => {
    const file = downloads.revealPath(assertId(id));
    if (!lstatSync(file).isFile()) throw new Error('Ce fichier n’est plus disponible.');
    shell.showItemInFolder(file);
  });
  handle('admin:status', () => auth.status());
  handle('admin:setup', (password) => auth.setup(password));
  handle('admin:login', (password) => auth.login(password));
  handle('admin:logout', () => { auth.logout(); profiles.clear(); pending = null; });
}

function assertId(id: unknown): string {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw new Error('Identifiant invalide.');
  return id;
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
    profiles = new Map(discoverProfiles().map(profile => [randomUUID(), profile]));
    return [...profiles].map(([id, profile]) => ({ id, browser: browserNames[profile.browser], name: profile.name }));
  });
  handle('bookmarks:preview', id => {
    if (typeof id !== 'string' || !profiles.has(id)) throw new Error('Profil inconnu.');
    const profile = profiles.get(id)!;
    pending = null;
    return preparePreview(readProfile(profile, app.getPath('userData')), browserNames[profile.browser], profile.name);
  });
  handle('bookmarks:html', async () => {
    pending = null;
    const selection = await dialog.showOpenDialog(window, {
      title: 'Choisir un fichier de favoris',
      properties: ['openFile'],
      filters: [{ name: 'Fichiers de favoris HTML', extensions: ['html', 'htm'] }]
    });
    if (selection.canceled) return null;
    if (selection.filePaths.length !== 1) throw new Error('Fichier invalide.');
    return preparePreview(readBookmarkHtml(selection.filePaths[0]), 'Fichier HTML', path.basename(selection.filePaths[0]));
  });
  handle('bookmarks:import', (ids, mode) => {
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
  handle('bookmarks:tree', () => store.listManagedBookmarks());
  handle('bookmarks:get-home', () => store.getBookmarkHome());
  handle('bookmarks:frequent', () => store.getFrequentBookmarks());
  handle('bookmarks:add', input => {
    const { parentId, type, name, url } = object(input);
    if ((type !== 'bookmark' && type !== 'folder' && type !== 'category') ||
        typeof name !== 'string' || (url !== undefined && typeof url !== 'string')) throw new Error('Favori invalide.');
    return store.addBookmark({ parentId: folderId(parentId), type, name, url });
  });
  handle('bookmarks:update', (id, input) => {
    const { name, url } = object(input);
    if ((name !== undefined && typeof name !== 'string') || (url !== undefined && typeof url !== 'string')) {
      throw new Error('Favori invalide.');
    }
    store.updateBookmark(assertId(id), { name, url });
  });
  handle('bookmarks:move', (id, parentId, index) => {
    const target = index === undefined ? undefined : integer(index, 0, Number.MAX_SAFE_INTEGER, 'Position invalide.');
    store.moveBookmark(assertId(id), folderId(parentId), target);
  });
  handle('bookmarks:delete', id => store.deleteBookmark(assertId(id)));
  handle('bookmarks:pin', (id, input) => {
    if (input === null) { store.setBookmarkPin(assertId(id), null); return; }
    const { icon, label } = object(input);
    if ((icon !== undefined && !isBookmarkIcon(icon)) ||
        (label !== undefined && label !== null && typeof label !== 'string')) throw new Error('Tuile invalide.');
    store.setBookmarkPin(assertId(id), { icon, label });
  });
  handle('bookmarks:move-pin', (id, index) => {
    store.moveBookmarkPin(assertId(id), integer(index, 0, Number.MAX_SAFE_INTEGER, 'Position invalide.'));
  });
  handle('bookmarks:home-heading', heading => {
    if (typeof heading !== 'string') throw new Error('Titre invalide.');
    if (store.getBookmarkHome().heading === heading.trim()) return;
    store.setBookmarkHomeHeading(heading);
    operations.recordEvent({
      id: randomUUID(), at: new Date().toISOString(), type: 'browser-change.home',
      description: 'Le titre des favoris de la page d’accueil a été modifié.',
      source: 'Papa Browser', risk: 'information', status: 'completed',
    });
  });
}

function folderId(id: unknown) { return id === 'root' ? id : assertId(id); }

function defaultReportPeriod(): ReportQuery {
  const end = new Date();
  return { from: new Date(end.getTime() - 30 * 86_400_000).toISOString(), to: end.toISOString() };
}

function reportPeriod(input: unknown): ReportQuery {
  const period = input === undefined ? {} : queryPeriod(object(input));
  return period.from || period.to ? period : defaultReportPeriod();
}

function registerOperationsHandlers() {
  handle('operations:agent', () => { auth.require(); return agentStatus; });
  handle('operations:events', input => {
    auth.require();
    const fields = input === undefined ? {} : object(input);
    const query: EventQuery = queryPeriod(fields);
    if (fields.type !== undefined) query.type = eventType(fields.type);
    if (fields.risk !== undefined) query.risk = eventRisk(fields.risk);
    if (fields.limit !== undefined) query.limit = integer(fields.limit, 1, 500, 'Taille de page invalide.');
    if (fields.offset !== undefined) query.offset = integer(fields.offset, 0, Number.MAX_SAFE_INTEGER, 'Position invalide.');
    return operations.listEvents(query);
  });
  handle('operations:report', input => {
    auth.require();
    return operations.createReport(reportPeriod(input));
  });
  handle('operations:retention', () => { auth.require(); return operations.getRetention(); });
  handle('operations:set-retention', input => {
    auth.require();
    const settings: RetentionSettings = cleanRetention(input);
    return operations.updateRetention(settings);
  });
  handle('operations:export', async (format, input) => {
    auth.require();
    if (format !== 'pdf' && format !== 'html' && format !== 'json') throw new Error('Format de rapport invalide.');
    const report = operations.createReport(reportPeriod(input));
    const file = await dialog.showSaveDialog(window, {
      title: 'Enregistrer le rapport de sécurité',
      defaultPath: `rapport-papa-${new Date().toISOString().slice(0, 10)}.${format}`,
      filters: [{ name: format.toUpperCase(), extensions: [format] }],
    });
    auth.require();
    if (file.canceled || !file.filePath) return false;
    if (!path.isAbsolute(file.filePath) || path.extname(file.filePath).toLowerCase() !== `.${format}`) {
      throw new Error(`Le fichier doit avoir l’extension .${format}.`);
    }
    const content = format === 'json' ? reportJson(report) :
      format === 'html' ? reportHtml(report) : await renderReportPdf(reportHtml(report));
    auth.require();
    await writeLocalFile(file.filePath, content);
    return true;
  });
}

function refreshAgent() {
  if (!agent) return;
  try {
    agent.poll(events => { operations.recordEvents(events); });
    const next = agent.status();
    if (next.lastSeen && next.state !== agentStatus.state && (next.state === 'limited' || next.state === 'stale')) {
      operations.recordEvent({
        id: `agent:${next.state}:${Date.parse(next.lastSeen)}`, at: new Date().toISOString(),
        type: `anomaly.agent-${next.state}`, source: 'Agent Windows', risk: 'attention', status: 'observed',
        description: next.state === 'limited' ? 'L’agent Windows signale qu’une source de données n’a pas pu être consultée.' :
          'L’agent Windows n’a pas envoyé de signe de vie récent. La collecte peut être interrompue.',
      });
    }
    agentStatus = next;
  } catch (error) {
    console.error('Échec de la lecture de l’agent Windows :', error);
    agentStatus = { state: 'limited', lastSeen: agentStatus.lastSeen };
  }
}

function updateAgentDownloads() {
  if (!agent) return;
  agent.updateDownloads(downloads.recentPaths()).catch(error => {
    console.error('Impossible de mettre à jour les repères de téléchargement Windows :', error);
  });
}

async function createWindow() {
  const userData = app.getPath('userData');
  auth = new AdminAuth(path.join(userData, 'admin.json'));
  store = new SQLiteBookmarkStore(path.join(userData, 'bookmarks.sqlite'));
  history = new History(path.join(userData, 'history.sqlite'));
  operations = new OperationsStore(path.join(userData, 'operations.sqlite'));
  if (process.platform === 'win32' && process.env.LOCALAPPDATA && path.isAbsolute(process.env.LOCALAPPDATA)) {
    agent = new WindowsAgent(path.join(process.env.LOCALAPPDATA, 'Papa Browser'));
    refreshAgent();
    agentTimer = setInterval(refreshAgent, 10_000);
  }
  pruneTimer = setInterval(() => {
    try { operations.prune(); } catch (error) { console.error('Échec de la purge du journal :', error); }
  }, 60 * 60 * 1000);
  window = new BrowserWindow({
    width: 1280, height: 820, minWidth: 800, minHeight: 600, title: 'Papa Browser',
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      webSecurity: true, webviewTag: false
    }
  });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  const webSession = session.fromPartition('persist:papa-web');
  webSession.protocol.handle(PDF_SCHEME, request => pdfDocuments.respond(request));
  browser = new BrowserTabs(window, webSession, (url, title) => history.record(url, title),
    url => pdfDocuments.release(url));
  downloads = new Downloads(
    path.join(userData, 'downloads.sqlite'),
    () => { if (!window.isDestroyed()) window.webContents.send('downloads:changed'); },
    record => {
      const details = { extension: record.extension, mime: record.mime, domain: record.domain,
        bytes: record.received, sha256: record.sha256 ?? '', antivirus: record.antivirus };
      operations.recordEvent({
        id: `download:${record.id}`, at: record.at, type: 'download', details,
        description: record.status === 'completed' ? 'Un fichier a été téléchargé.' :
          record.status === 'interrupted' ? 'Un téléchargement a été interrompu.' : 'Un téléchargement a été annulé.',
        source: 'Papa Browser', risk: 'information', status: record.status,
      });
      if (record.status === 'completed' && record.executable) operations.recordEvent({
        id: `executable:${record.id}`, at: record.at, type: 'executable', details,
        description: 'Le type d’un fichier téléchargé peut permettre d’exécuter du code. Ce n’est pas une détection antivirus.',
        source: 'Papa Browser', risk: 'attention', status: 'observed',
      });
    },
    updateAgentDownloads,
  );
  downloads.attach(webSession, contents => browser.canDownload(contents));
  updateAgentDownloads();
  await window.loadFile(path.join(here, '../dist/index.html'));
}

const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
app.on('second-instance', () => {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.focus();
});
if (primary) app.whenReady().then(async () => {
  registerBrowserHandlers();
  registerBookmarkHandlers();
  registerOperationsHandlers();
  await createWindow();
}).catch(error => {
  console.error(error);
  app.quit();
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
  clearInterval(pruneTimer);
  clearInterval(agentTimer);
  operations?.close();
  downloads?.close();
  history?.close();
  store?.close();
  pdfDocuments.close();
});
