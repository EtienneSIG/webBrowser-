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
  canGoBack: boolean
  canGoForward: boolean
  isLoading: boolean
  zoom?: number
}

export interface PapaAPI {
  navigate(input: string): void | Promise<void>
  back(): void | Promise<void>
  forward(): void | Promise<void>
  home(): void | Promise<void>
  reload(): void | Promise<void>
  stop(): void | Promise<void>
  zoom(delta: number): void | Promise<void>
  showBrowser(visible: boolean): void | Promise<void>
  onBrowserState(callback: (state: BrowserState) => void): () => void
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
