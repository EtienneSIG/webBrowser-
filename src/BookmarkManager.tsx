import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { BOOKMARK_ICONS, bookmarkWebAddress, DEFAULT_BOOKMARK_HOME_HEADING, isBookmarkIcon } from '../electron/bookmarks/management.js'
import type {
  AddBookmarkInput, BookmarkHome, BookmarkIcon, BookmarkPinInput, BookmarkTile, EditableBookmarkType, FrequentBookmark,
  ManagedBookmarkNode, ManagedFolder, ManagedLink, UpdateBookmarkInput,
} from '../electron/bookmarks/management.js'
import './BookmarkManager.css'

export type {
  AddBookmarkInput, BookmarkHome, BookmarkIcon, BookmarkPinInput, BookmarkTile, ManagedBookmarkNode,
  ManagedFolder, UpdateBookmarkInput,
} from '../electron/bookmarks/management.js'

export interface BookmarkManagementApi {
  listManagedBookmarks(): Promise<ManagedFolder>
  getBookmarkHome(): Promise<BookmarkHome>
  addBookmark(input: AddBookmarkInput): Promise<string>
  updateBookmark(id: string, changes: UpdateBookmarkInput): Promise<void>
  moveBookmark(id: string, parentId: string, index?: number): Promise<void>
  deleteBookmark(id: string): Promise<void>
  setBookmarkPin(id: string, pin: BookmarkPinInput | null): Promise<void>
  moveBookmarkPin(id: string, index: number): Promise<void>
  setBookmarkHomeHeading(heading: string): Promise<void>
}

interface BookmarkViewProps {
  api: BookmarkManagementApi
  onOpen: (url: string, id: string) => void
  refreshKey?: number | string
}

export interface BookmarkManagerProps extends BookmarkViewProps {
  onChange?: () => void
}

export type FavoriteTilesProps = Omit<BookmarkViewProps, 'api'> & { api: Pick<BookmarkManagementApi, 'getBookmarkHome'>; hideEmpty?: boolean }

const kindLabels = { bookmark: 'Lien', folder: 'Dossier', category: 'Catégorie', separator: 'Séparateur' }
const kindSymbols = { bookmark: '↗', folder: '▤', category: '◆', separator: '—' }
const pinIcons: Record<BookmarkIcon, { symbol: string; label: string }> = {
  auto: { symbol: '↗', label: 'Initiale automatique' },
  star: { symbol: '★', label: 'Étoile' },
  heart: { symbol: '♥', label: 'Cœur' },
  globe: { symbol: '◎', label: 'Globe' },
  book: { symbol: '▤', label: 'Livre' },
  music: { symbol: '♫', label: 'Musique' },
  camera: { symbol: '▣', label: 'Photo' },
  shopping: { symbol: '◇', label: 'Achats' },
}

function useBookmarkData<T>(read: () => Promise<T>, refreshKey: BookmarkViewProps['refreshKey']) {
  const [version, setVersion] = useState(0)
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: boolean }>({
    data: null, loading: true, error: false,
  })
  useEffect(() => {
    let active = true
    setState(previous => ({ ...previous, loading: true, error: false }))
    void Promise.resolve().then(read).then(data => {
      if (active) setState({ data, loading: false, error: false })
    }).catch(() => {
      if (active) setState(previous => ({ ...previous, loading: false, error: true }))
    })
    return () => { active = false }
  }, [read, refreshKey, version])
  function reload() {
    setState(previous => ({ ...previous, loading: true, error: false }))
    setVersion(previous => previous + 1)
  }
  return { ...state, reload }
}

function LoadStatus({ loading, error, reload }: Pick<ReturnType<typeof useBookmarkData>, 'loading' | 'error' | 'reload'>) {
  if (error) return <div className="bm-alert" role="alert">
    Impossible de charger les favoris. <button type="button" onClick={reload}>Réessayer</button>
  </div>
  return loading ? <p className="bm-muted" role="status">Chargement des favoris…</p> : null
}

function tileName(tile: BookmarkTile) {
  return tile.label || tile.name || tile.url
}

function TileIcon({ tile }: { tile: BookmarkTile }) {
  const icon = isBookmarkIcon(tile.icon) ? tile.icon : 'auto'
  const initial = tileName(tile).match(/[\p{L}\p{N}]/u)?.[0].toLocaleUpperCase()
  const accent = Array.from(tile.id).reduce((value, character) => (value + character.charCodeAt(0)) % 4, 0)
  return <span aria-hidden="true" className="bm-tile-icon" data-accent={accent}>
    {icon === 'auto' ? initial || pinIcons.auto.symbol : pinIcons[icon].symbol}
  </span>
}

function TileList({ tiles, onOpen }: { tiles: BookmarkTile[]; onOpen: BookmarkViewProps['onOpen'] }) {
  return <ul className="bm-tile-grid">
    {tiles.flatMap(tile => {
      const address = bookmarkWebAddress(tile.url)
      return address ? [<li key={tile.id}>
        <button className="bm-tile" type="button" onClick={() => onOpen(address.href, tile.id)}>
          <TileIcon tile={tile} />
          <span className="bm-tile-text"><strong>{tileName(tile)}</strong><small>{address.hostname}</small></span>
          <span aria-hidden="true" className="bm-tile-arrow">↗</span>
        </button>
      </li>] : []
    })}
  </ul>
}

export function FrequentFavorites({ api, onOpen, refreshKey }: Omit<BookmarkViewProps, 'api'> & {
  api: { getFrequentBookmarks(): Promise<FrequentBookmark[]> }
}) {
  const read = useCallback(() => api.getFrequentBookmarks(), [api])
  const { data: tiles, loading, error, reload } = useBookmarkData(read, refreshKey)
  const headingId = useId()
  return <section className="bm-favorites frequent-favorites" aria-labelledby={headingId}>
    <h2 id={headingId}>Vos favoris les plus utilisés</h2>
    <p className="bm-muted">{tiles?.some(tile => tile.opens > 0)
      ? 'Vos liens les plus ouverts, classés automatiquement sur cet appareil.'
      : 'Ouvrez vos favoris : vos liens les plus utilisés apparaîtront en premier.'}</p>
    <LoadStatus loading={loading} error={error} reload={reload} />
    {tiles && (tiles.length ? <TileList tiles={tiles} onOpen={onOpen} />
      : <p className="bm-empty">Aucun favori pour le moment. Ajoutez une page avec l’étoile d’un onglet ou importez vos liens depuis Favoris.</p>)}
  </section>
}

export function FavoriteTiles({ api, onOpen, refreshKey, hideEmpty = false }: FavoriteTilesProps) {
  const read = useCallback(() => api.getBookmarkHome(), [api])
  const { data: home, loading, error, reload } = useBookmarkData(read, refreshKey)
  const headingId = useId()
  const tiles = home?.tiles.filter(tile => bookmarkWebAddress(tile.url)) ?? []
  if (hideEmpty && home && !tiles.length && !error) return null
  return <section className="bm-favorites" aria-labelledby={headingId}>
    <h2 id={headingId}>{home?.heading ?? DEFAULT_BOOKMARK_HOME_HEADING}</h2>
    <LoadStatus loading={loading} error={error} reload={reload} />
    {home && (tiles.length ? <TileList tiles={tiles} onOpen={onOpen} /> : <p className="bm-empty">Épinglez un lien depuis vos favoris pour le retrouver ici.</p>)}
  </section>
}

function isFolder(node: ManagedBookmarkNode): node is ManagedFolder {
  return node.type === 'folder' || node.type === 'category'
}

function displayName(node: ManagedBookmarkNode) {
  if (node.type === 'separator') return kindLabels.separator
  return node.name || (node.type === 'bookmark' ? node.url : `${kindLabels[node.type]} sans nom`)
}

function indexFolders(root: ManagedFolder | undefined) {
  const folders = new Map<string, { node: ManagedFolder; parentId: string | null }>()
  if (!root) return folders
  const stack = [{ node: root, parentId: null as string | null }]
  while (stack.length) {
    const entry = stack.pop()!
    folders.set(entry.node.id, entry)
    for (const child of entry.node.children) {
      if (isFolder(child)) stack.push({ node: child, parentId: entry.node.id })
    }
  }
  return folders
}

function moveDestinations(root: ManagedFolder, excludedId: string, currentParent: string) {
  const items: { id: string; label: string }[] = []
  const stack = [{ node: root, depth: 0 }]
  while (stack.length) {
    const { node, depth } = stack.pop()!
    if (node.id === excludedId) continue
    if (node.id !== currentParent) {
      items.push({ id: node.id, label: depth === 0 ? 'Tous les favoris' : `${'  '.repeat(depth)}↳ ${displayName(node)}` })
    }
    for (let index = node.children.length - 1; index >= 0; index--) {
      const child = node.children[index]
      if (isFolder(child)) stack.push({ node: child, depth: depth + 1 })
    }
  }
  return items
}

type Editor =
  | { action: 'create'; type: EditableBookmarkType; parentId: string }
  | { action: 'edit'; node: ManagedFolder | ManagedLink }
  | { action: 'delete'; node: ManagedBookmarkNode }
  | { action: 'move'; node: ManagedBookmarkNode; parentId: string }
  | { action: 'pin'; node: ManagedLink; tile?: BookmarkTile }
  | { action: 'heading' }

function ManagerDialog({ title, children, close, submit, confirmLabel, busy, blocked, destructive, error }: {
  title: string; children: ReactNode; close: () => void; submit: (event: FormEvent<HTMLFormElement>) => void
  confirmLabel: string; busy: boolean; blocked: boolean; destructive: boolean; error: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return <dialog className="bm-dialog" ref={dialog} aria-labelledby={titleId} onCancel={event => {
    event.preventDefault()
    if (!busy) close()
  }}>
    <form onSubmit={submit} aria-busy={busy}>
      <h3 id={titleId}>{title}</h3>
      {children}
      {error && <p className="bm-alert" role="alert">{error}</p>}
      <div className="bm-actions">
        <button type="button" onClick={close} disabled={busy}>Annuler</button>
        <button className={destructive ? 'bm-danger' : 'bm-primary'} type="submit" disabled={blocked}>{confirmLabel}</button>
      </div>
    </form>
  </dialog>
}

function OrderButtons({ name, index, length, disabled, move }: {
  name: string; index: number; length: number; disabled: boolean; move: (index: number) => void
}) {
  return <>
    <button type="button" aria-label={`Monter ${name}`} disabled={disabled || index === 0} onClick={() => move(index - 1)}>↑</button>
    <button type="button" aria-label={`Descendre ${name}`} disabled={disabled || index === length - 1} onClick={() => move(index + 1)}>↓</button>
  </>
}

export function BookmarkManager({ api, onOpen, refreshKey, onChange }: BookmarkManagerProps) {
  const read = useCallback(async () => {
    const [root, home] = await Promise.all([api.listManagedBookmarks(), api.getBookmarkHome()])
    return { root, home, folders: indexFolders(root) }
  }, [api])
  const { data, loading, error, reload } = useBookmarkData(read, refreshKey)
  const [folderId, setFolderId] = useState<string | null>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [status, setStatus] = useState('')
  const titleId = useId()
  const homeTitleId = useId()
  const { root, home, folders } = data ?? {}
  const folder = (folderId && folders?.get(folderId)?.node) || root
  const pins = new Map(home?.tiles.map(tile => [tile.id, tile]))
  const blocked = loading || error || busy
  const breadcrumbs: ManagedFolder[] = []
  for (let entry = folder && folders?.get(folder.id); entry; entry = entry.parentId ? folders?.get(entry.parentId) : undefined) {
    breadcrumbs.unshift(entry.node)
  }

  function openEditor(next: Editor) {
    setActionError('')
    setEditor(next)
  }

  function closeEditor() {
    setActionError('')
    setEditor(null)
  }

  async function commit(operation: () => Promise<unknown>, close = false) {
    if (blocked) return
    setBusy(true)
    setActionError('')
    setStatus('')
    try {
      await operation()
    } catch {
      setActionError('Impossible d’enregistrer cette modification. Veuillez réessayer.')
      setBusy(false)
      return
    }
    if (close) closeEditor()
    setStatus('Modification enregistrée.')
    reload()
    setBusy(false)
    onChange?.()
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editor || blocked) return
    const form = new FormData(event.currentTarget)
    const field = (key: string) => String(form.get(key) ?? '').trim()
    const name = field('name')
    const url = field('url')
    if (editor.action === 'create' || editor.action === 'edit') {
      const original = editor.action === 'edit' ? editor.node : undefined
      if (!name && (!original || original.name.trim())) {
        setActionError('Indiquez un nom.')
        return
      }
      const type = editor.action === 'create' ? editor.type : editor.node.type
      const originalUrl = original?.type === 'bookmark' ? original.url.trim() : undefined
      if (type === 'bookmark' && url !== originalUrl && !bookmarkWebAddress(url)) {
        setActionError('Indiquez une adresse HTTP ou HTTPS sans identifiants.')
        return
      }
      if (editor.action === 'create') {
        void commit(() => api.addBookmark({ parentId: editor.parentId, type, name, ...(type === 'bookmark' ? { url } : {}) }), true)
      } else {
        const changes: UpdateBookmarkInput = {}
        if (name !== editor.node.name.trim()) changes.name = name
        if (type === 'bookmark' && url !== originalUrl) changes.url = url
        if (!Object.keys(changes).length) closeEditor()
        else void commit(() => api.updateBookmark(editor.node.id, changes), true)
      }
    } else if (editor.action === 'move') {
      void commit(() => api.moveBookmark(editor.node.id, field('parent')), true)
    } else if (editor.action === 'delete') {
      void commit(() => api.deleteBookmark(editor.node.id), true)
    } else if (editor.action === 'pin') {
      const icon = field('icon')
      if (isBookmarkIcon(icon)) void commit(() => api.setBookmarkPin(editor.node.id, { icon, label: field('label') || null }), true)
    } else {
      void commit(() => api.setBookmarkHomeHeading(field('heading')), true)
    }
  }

  let editorTitle = ''
  let editorFields: ReactNode = null
  let confirmLabel = 'Enregistrer'
  let noDestination = false
  if (editor?.action === 'create' || editor?.action === 'edit') {
    const node = editor.action === 'edit' ? editor.node : undefined
    const type = editor.action === 'create' ? editor.type : editor.node.type
    editorTitle = editor.action === 'create' ? `Ajouter · ${kindLabels[type]}` : `Modifier · ${kindLabels[type]}`
    editorFields = <>
      <label>Nom <input name="name" maxLength={256} defaultValue={node?.name} required={editor.action === 'create'} /></label>
      {type === 'bookmark' && <label>Adresse du site
        <input name="url" type="text" inputMode="url" autoComplete="url" placeholder="https://exemple.fr"
          maxLength={8192} defaultValue={node?.type === 'bookmark' ? node.url : ''} required={editor.action === 'create'} />
      </label>}
    </>
  } else if (editor?.action === 'move' && root) {
    const destinations = moveDestinations(root, editor.node.id, editor.parentId)
    noDestination = !destinations.length
    editorTitle = `Déplacer « ${displayName(editor.node)} »`
    confirmLabel = 'Déplacer'
    editorFields = noDestination ? <p>Aucun autre dossier de destination n’est disponible.</p>
      : <label>Dossier de destination <select name="parent" required>
        {destinations.map(destination => <option key={destination.id} value={destination.id}>{destination.label}</option>)}
      </select></label>
  } else if (editor?.action === 'delete') {
    editorTitle = `Supprimer « ${displayName(editor.node)} » ?`
    confirmLabel = 'Supprimer définitivement'
    editorFields = <p>{isFolder(editor.node)
      ? 'Ce dossier ou cette catégorie et tout son contenu seront supprimés, y compris les liens épinglés à l’accueil.'
      : 'Cet élément sera supprimé des favoris et retiré de l’accueil s’il y est épinglé.'}</p>
  } else if (editor?.action === 'pin') {
    editorTitle = editor.tile ? 'Modifier la tuile d’accueil' : 'Épingler sur l’accueil'
    editorFields = <>
      <p className="bm-muted">{displayName(editor.node)}</p>
      <label>Libellé de la tuile <input name="label" maxLength={120} defaultValue={editor.tile?.label ?? ''}
        placeholder="Par défaut : nom du favori" /></label>
      <label>Icône <select name="icon" defaultValue={editor.tile?.icon ?? 'auto'}>
        {BOOKMARK_ICONS.map(icon => <option key={icon} value={icon}>{pinIcons[icon].symbol} {pinIcons[icon].label}</option>)}
      </select></label>
    </>
  } else if (editor?.action === 'heading') {
    editorTitle = 'Modifier le titre de l’accueil'
    editorFields = <label>Titre des favoris épinglés <input name="heading" maxLength={120}
      defaultValue={home?.heading} placeholder={DEFAULT_BOOKMARK_HOME_HEADING} /></label>
  }

  return <section className="bm-manager" aria-labelledby={titleId}>
    <header className="bm-header">
      <div><h2 id={titleId}>Gérer les favoris</h2><p className="bm-muted">Organisez vos liens, dossiers et catégories.</p></div>
      {folder && <div className="bm-actions">
        {(['bookmark', 'folder', 'category'] as const).map(type => <button key={type} type="button"
          className={type === 'bookmark' ? 'bm-primary' : undefined} disabled={blocked}
          onClick={() => openEditor({ action: 'create', type, parentId: folder.id })}>+ {kindLabels[type]}</button>)}
      </div>}
    </header>
    <LoadStatus loading={loading} error={error} reload={reload} />
    {actionError && !editor && <p className="bm-alert" role="alert">{actionError}</p>}
    <span className="bm-status" role="status">{status}</span>
    {folder && <div className="bm-folder">
      <nav className="bm-path" aria-label="Emplacement du favori">
        {breadcrumbs.map((crumb, index) => <button type="button" key={crumb.id}
          aria-current={crumb.id === folder.id ? 'location' : undefined}
          disabled={crumb.id === folder.id} onClick={() => setFolderId(crumb.id)}>
          {index > 0 && <span aria-hidden="true">› </span>}{index === 0 ? 'Tous les favoris' : displayName(crumb)}
        </button>)}
      </nav>
      {folder.children.length ? <ul className="bm-rows">
        {folder.children.map((node, index) => {
          const name = displayName(node)
          const address = node.type === 'bookmark' ? bookmarkWebAddress(node.url) : null
          const tile = pins.get(node.id)
          return <li key={node.id} className="bm-row">
            <span aria-hidden="true" className="bm-kind" data-kind={node.type}>{kindSymbols[node.type]}</span>
            <div className="bm-row-info">
              {isFolder(node)
                ? <button className="bm-open" type="button" onClick={() => setFolderId(node.id)}>{name}</button>
                : address
                  ? <button className="bm-open" type="button" onClick={() => onOpen(address.href, node.id)}>{name}</button>
                  : <strong>{name}</strong>}
              <small>{node.type === 'bookmark' ? node.url : isFolder(node) ? `${kindLabels[node.type]} · ${node.children.length}` : ''}</small>
            </div>
            <div className="bm-actions">
              <OrderButtons name={name} index={index} length={folder.children.length} disabled={blocked}
                move={position => void commit(() => api.moveBookmark(node.id, folder.id, position))} />
              {node.type !== 'separator' && <button type="button" disabled={blocked}
                onClick={() => openEditor({ action: 'edit', node })}>Modifier</button>}
              <button type="button" disabled={blocked}
                onClick={() => openEditor({ action: 'move', node, parentId: folder.id })}>Déplacer</button>
              {node.type === 'bookmark' && <button type="button" disabled={blocked || !address}
                onClick={() => openEditor({ action: 'pin', node, tile })}>{tile ? 'Configurer la tuile' : 'Épingler'}</button>}
              <button type="button" className="bm-remove" disabled={blocked}
                onClick={() => openEditor({ action: 'delete', node })}>Supprimer</button>
            </div>
          </li>
        })}
      </ul> : <p className="bm-empty">Aucun élément ici. Ajoutez un lien, un dossier ou une catégorie.</p>}
    </div>}
    {home && <section className="bm-home-settings" aria-labelledby={homeTitleId}>
      <header className="bm-header">
        <div><h3 id={homeTitleId}>Personnaliser l’accueil</h3><p className="bm-muted">Titre actuel : {home.heading}</p></div>
        <button type="button" disabled={blocked} onClick={() => openEditor({ action: 'heading' })}>Modifier le titre</button>
      </header>
      {home.tiles.length ? <ol className="bm-rows">
        {home.tiles.map((tile, index) => <li className="bm-row" key={tile.id}>
          <TileIcon tile={tile} />
          <div className="bm-row-info"><strong>{tileName(tile)}</strong><small>{tile.url}</small></div>
          <div className="bm-actions">
            <OrderButtons name={tileName(tile)} index={index} length={home.tiles.length} disabled={blocked}
              move={position => void commit(() => api.moveBookmarkPin(tile.id, position))} />
            <button type="button" disabled={blocked}
              onClick={() => openEditor({ action: 'pin', node: { ...tile, type: 'bookmark' }, tile })}>Configurer la tuile</button>
            <button type="button" disabled={blocked} onClick={() => void commit(() => api.setBookmarkPin(tile.id, null))}>Désépingler</button>
          </div>
        </li>)}
      </ol> : <p className="bm-empty">Aucun lien épinglé pour le moment.</p>}
    </section>}
    {editor && <ManagerDialog title={editorTitle} close={closeEditor} submit={submit} confirmLabel={confirmLabel}
      busy={busy} blocked={blocked || noDestination} destructive={editor.action === 'delete'} error={actionError}>
      {editorFields}
    </ManagerDialog>}
  </section>
}
