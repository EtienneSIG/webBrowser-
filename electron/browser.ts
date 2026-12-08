import { randomUUID } from 'node:crypto';
import type { BrowserWindow, Session, WebContents } from 'electron';
import { WebContentsView } from 'electron';
import { addressToUrl, isWebUrl } from './navigation.js';
import type { LocalPdfDocument } from './pdf.js';

interface Tab {
  id: string;
  view: WebContentsView;
  error: string;
  pdf?: LocalPdfDocument;
}

export class BrowserTabs {
  private readonly tabs: Tab[] = [];
  private active: Tab;
  private visible = false;
  private inset = 250;

  constructor(
    private readonly window: BrowserWindow,
    private readonly session: Session,
    private readonly onVisit: (url: string, title: string) => void,
    private readonly onClosePdf: (url: string) => void,
  ) {
    this.active = this.create();
    window.on('resize', () => this.resize());
    window.on('closed', () => {
      for (const tab of this.tabs) if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    });
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.setPermissionCheckHandler(() => false);
    session.webRequest.onBeforeRequest({ urls: ['file://*/*'] }, (_details, callback) => callback({ cancel: true }));
  }

  canDownload(contents: WebContents) {
    return this.visible && this.contents === contents;
  }

  get contents() { return this.active.view.webContents; }

  private create(): Tab {
    const view = new WebContentsView({
      webPreferences: {
        nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
        webviewTag: false, session: this.session, devTools: false,
        plugins: true,
      },
    });
    const tab: Tab = { id: randomUUID(), view, error: '' };
    view.setVisible(false);
    this.window.contentView.addChildView(view);
    this.tabs.push(tab);
    const contents = view.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const allowed = (url: string) => isWebUrl(url) || tab.pdf?.url === url.split('#')[0];
    contents.on('will-navigate', (event, url) => { if (!allowed(url)) event.preventDefault(); });
    contents.on('will-redirect', (event, url) => { if (!allowed(url)) event.preventDefault(); });
    contents.on('did-start-loading', () => { tab.error = ''; this.emit(); });
    contents.on('did-stop-loading', () => this.emit());
    contents.on('did-navigate', () => this.emit());
    contents.on('did-navigate-in-page', () => this.emit());
    contents.on('page-title-updated', () => this.emit());
    contents.on('did-finish-load', () => {
      if (isWebUrl(contents.getURL())) {
        try { this.onVisit(contents.getURL(), contents.getTitle()); }
        catch (error) { console.error('Échec de l’enregistrement de l’historique :', error); }
      }
      this.emit();
    });
    contents.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
      if (mainFrame && code !== -3) {
        tab.error = 'Impossible de charger cette page. Vérifiez l’adresse ou votre connexion, puis réessayez.';
        this.emit();
      }
    });
    contents.on('render-process-gone', () => {
      tab.error = 'Cette page s’est arrêtée. Vous pouvez l’actualiser.';
      this.emit();
    });
    return tab;
  }

  state() {
    const contents = this.contents;
    return {
      url: contents.getURL(), title: contents.getTitle(), isLoading: contents.isLoading(),
      canGoBack: contents.navigationHistory.canGoBack(), canGoForward: contents.navigationHistory.canGoForward(),
      activeId: this.active.id, error: this.active.error,
      localPdfName: this.localPdfName(this.active),
      tabs: this.tabs.map(tab => ({
        id: tab.id, title: this.localPdfName(tab) || tab.view.webContents.getTitle().slice(0, 160) || 'Nouvel onglet',
        url: tab.view.webContents.getURL(),
      })),
    };
  }

  emit() {
    if (this.active && !this.window.isDestroyed()) this.window.webContents.send('browser:state', this.state());
  }

  bookmarkPage(id: string) {
    const tab = this.tabs.find(candidate => candidate.id === id);
    if (!tab) throw new Error('Onglet introuvable.');
    const contents = tab.view.webContents;
    const url = contents.getURL();
    if (!isWebUrl(url)) throw new Error('Ouvrez une page Internet avant de créer un favori.');
    return { title: contents.getTitle().slice(0, 256), url };
  }

  async navigate(input: string) {
    const url = addressToUrl(input);
    this.show(true);
    try { await this.contents.loadURL(url); }
    catch (error) {
      // Stopping or replacing a navigation is not a loading error.
      if ((error as { code?: string }).code !== 'ERR_ABORTED') {
        throw new Error('Impossible de charger cette adresse.');
      }
    }
  }

  async openPdf(document: LocalPdfDocument) {
    this.newTab();
    const tab = this.active;
    tab.pdf = document;
    this.show(true);
    try { await tab.view.webContents.loadURL(document.url); }
    catch {
      if (this.tabs.includes(tab)) this.close(tab.id);
      throw new Error('Impossible de lire ce PDF. Il est peut-être endommagé.');
    }
    this.emit();
  }

  private localPdfName(tab: Tab): string | null {
    return tab.pdf && tab.view.webContents.getURL().split('#')[0] === tab.pdf.url ? tab.pdf.name : null;
  }

  newTab() {
    if (this.tabs.length >= 20) throw new Error('Fermez un onglet avant d’en ouvrir un autre.');
    this.active = this.create();
    this.resize();
    this.emit();
  }

  select(id: string) {
    const tab = this.tabs.find(candidate => candidate.id === id);
    if (!tab) throw new Error('Onglet introuvable.');
    this.active = tab;
    this.resize();
    this.emit();
  }

  close(id: string) {
    const index = this.tabs.findIndex(tab => tab.id === id);
    if (index === -1) throw new Error('Onglet introuvable.');
    const [tab] = this.tabs.splice(index, 1);
    if (tab === this.active) this.active = this.tabs[Math.min(index, this.tabs.length - 1)] ?? this.create();
    this.window.contentView.removeChildView(tab.view);
    tab.view.webContents.close();
    if (tab.pdf) this.onClosePdf(tab.pdf.url);
    this.resize();
    this.emit();
  }

  show(visible: boolean) {
    this.visible = visible;
    this.resize();
  }

  setInset(inset: number) {
    this.inset = inset;
    this.resize();
  }

  private resize() {
    if (this.window.isDestroyed()) return;
    const [width, height] = this.window.getContentSize();
    const top = Math.min(this.inset, height);
    for (const tab of this.tabs) {
      const show = tab === this.active && this.visible;
      tab.view.setVisible(show);
      if (show) tab.view.setBounds({ x: 0, y: top, width, height: height - top });
    }
  }
}
