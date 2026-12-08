import type { DownloadRecord } from '../electron/downloads'
import type { Visit } from '../electron/history'
import type { OperationsAPI } from '../electron/operations/model'
import type { BookmarkManagementApi } from './BookmarkManager'
import type { AgentStatus } from '../electron/windows-agent'
import type { FrequentBookmark } from '../electron/bookmarks/management'

export interface Item {
  id: string
  type: 'folder' | 'bookmark' | 'separator'
  title: string
  url?: string
  children?: Item[]
}

export interface Profile {
  id: string
  browser: string
  name: string
}

export interface Preview {
  source: string
  profile: string
  items: Item[]
  bookmarks: number
  folders: number
  invalid: string[]
  duplicates: number
}

export interface Result {
  imported: number
  foldersCreated: number
  duplicatesSkipped: number
  invalid: number
  errors: string[]
}

export interface Bookmark {
  id: string
  title: string
  url: string
}

export interface BrowserState {
  url: string
  title: string
  localPdfName?: string | null
  canGoBack: boolean
  canGoForward: boolean
  isLoading: boolean
  activeId: string
  error: string
  tabs: { id: string; title: string; url: string }[]
}

export interface PapaAPI extends OperationsAPI, BookmarkManagementApi {
  navigate(input: string): void | Promise<void>
  openBookmark(id: string): Promise<void>
  openPdf(): Promise<boolean>
  getFrequentBookmarks(): Promise<FrequentBookmark[]>
  back(): void | Promise<void>
  forward(): void | Promise<void>
  home(): void | Promise<void>
  reload(): void | Promise<void>
  stop(): void | Promise<void>
  zoom(delta: number): void | Promise<void>
  showBrowser(visible: boolean): void | Promise<void>
  setBrowserInset(inset: number): Promise<void>
  browserState(): Promise<BrowserState>
  openExternalBrowser(): Promise<boolean>
  newTab(): Promise<void>
  selectTab(id: string): Promise<void>
  closeTab(id: string): Promise<void>
  bookmarkTab(id: string): Promise<{ id: string; created: boolean }>
  onBrowserState(callback: (state: BrowserState) => void): () => void
  listHistory(): Promise<Visit[]>
  clearHistory(): Promise<void>
  listDownloads(): Promise<DownloadRecord[]>
  revealDownload(id: string): Promise<void>
  onDownloadsChanged(callback: () => void): () => void
  getAgentStatus(): Promise<AgentStatus>
  profiles(): Promise<Profile[]>
  chooseHtml(): Promise<Preview | null>
  previewProfile(id: string): Promise<Preview>
  importBookmarks(selectedFolderIds: string[], mode: 'skip' | 'new' | 'all'): Promise<Result>
  listBookmarks(): Promise<Bookmark[]>
  adminStatus(): Promise<{ configured: boolean; authenticated: boolean }>
  adminSetup(password: string): Promise<void>
  adminLogin(password: string): Promise<boolean>
  adminLogout(): Promise<void>
}

declare global {
  interface Window {
    papa?: PapaAPI
  }
}
