import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { BrowserState, Item, Preview, Profile, Result } from './types'
import { DownloadsPanel, HistoryPanel } from './Activity'
import { BookmarkManager, FavoriteTiles, type ManagedBookmarkNode, type ManagedFolder } from './BookmarkManager'
import { OperationsAdmin } from './OperationsAdmin'
import { AgentStatus } from './AgentStatus'

type Page = 'home' | 'browser' | 'favorites' | 'activity' | 'admin'
type Mode = 'skip' | 'new' | 'all'
type AdminStatus = 'loading' | 'setup' | 'login' | 'authenticated' | 'unavailable'
const adminSections = {
  favorites: 'Favoris', downloads: 'Téléchargements', security: 'Sécurité', reports: 'Rapports', settings: 'Configuration',
} as const
type AdminSection = keyof typeof adminSections

const initialBrowser: BrowserState = {
  url: '', title: '', canGoBack: false, canGoForward: false, isLoading: false,
  activeId: '', error: '', tabs: [],
}

function Icon({ name, size = 22 }: { name: string; size?: number }) {
  const paths: Record<string, ReactNode> = {
    home: <><path d="m3 10 9-7 9 7" /><path d="M5 9v11h14V9M9 20v-6h6v6" /></>,
    back: <><path d="m14 5-7 7 7 7" /><path d="M7 12h13" /></>,
    forward: <><path d="m10 5 7 7-7 7" /><path d="M17 12H4" /></>,
    reload: <><path d="M20 7v5h-5" /><path d="M19 12a7 7 0 1 1-2-5l3 5" /></>,
    stop: <rect x="6" y="6" width="12" height="12" rx="1" />,
    search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></>,
    star: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9L12 3Z" />,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M19 13.5v-3l-2-.5a7 7 0 0 0-.6-1.5l1-1.8-2.1-2.1-1.8 1a7 7 0 0 0-1.5-.6l-.5-2h-3l-.5 2a7 7 0 0 0-1.5.6l-1.8-1-2.1 2.1 1 1.8A7 7 0 0 0 3 10l-2 .5v3l2 .5a7 7 0 0 0 .6 1.5l-1 1.8 2.1 2.1 1.8-1a7 7 0 0 0 1.5.6l.5 2h3l.5-2a7 7 0 0 0 1.5-.6l1.8 1 2.1-2.1-1-1.8A7 7 0 0 0 17 14Z" transform="translate(2)" /></>,
    folder: <path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />,
    upload: <><path d="M12 16V4m-5 5 5-5 5 5" /><path d="M4 16v4h16v-4" /></>,
    file: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v5h4M9 12h6M9 16h6" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    chevron: <path d="m9 18 6-6-6-6" />,
    lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" /></>,
    globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" /></>,
  }
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

function foldersIn(items: Item[]): string[] {
  return items.flatMap(item => item.type === 'folder' ? [item.id, ...foldersIn(item.children ?? [])] : [])
}

function FolderRow({ item, selected, toggle, depth = 0 }: {
  item: Item; selected: Set<string>; toggle: (ids: string[], checked: boolean) => void; depth?: number
}) {
  const ref = useRef<HTMLInputElement>(null)
  const ids = foldersIn([item])
  const count = ids.filter(id => selected.has(id)).length
  useEffect(() => { if (ref.current) ref.current.indeterminate = count > 0 && count < ids.length }, [count, ids.length])
  if (item.type !== 'folder') {
    if (item.type === 'separator') return <div className="tree-separator" aria-label="Séparateur" />
    return <div className="tree-bookmark"><Icon name="star" size={17} /><span>{item.title || item.url || 'Favori sans titre'}</span>{item.url && <span className="tree-url">{item.url}</span>}</div>
  }
  return <div className={depth ? 'tree-nested' : ''}>
    <label className="folder-row">
      <input ref={ref} type="checkbox" checked={count === ids.length} onChange={event => toggle(ids, event.target.checked)} />
      <Icon name="folder" size={21} />
      <span>{item.title || 'Dossier sans nom'}</span>
    </label>
    {item.children?.map(child => <FolderRow key={child.id} item={child} selected={selected} toggle={toggle} depth={depth + 1} />)}
  </div>
}

function FavoriteLinks({ items, onOpen }: { items: ManagedBookmarkNode[]; onOpen: (url: string) => void }) {
  return <ul className="bookmark-list">
    {items.map(item => <li key={item.id}>
      {item.type === 'bookmark' ? <button onClick={() => onOpen(item.url)}>
        <span className="small-icon"><Icon name="globe" size={19} /></span>
        <span><strong>{item.name || item.url}</strong><small>{item.url}</small></span>
        <Icon name="chevron" size={20} />
      </button> : item.type === 'separator' ? <hr /> : <details className="favorite-folder">
        <summary><Icon name="folder" size={21} /> {item.name || 'Dossier sans nom'}</summary>
        {item.children.length ? <FavoriteLinks items={item.children} onOpen={onOpen} /> : <p>Ce dossier est vide.</p>}
      </details>}
    </li>)}
  </ul>
}

function App() {
  const [page, setPage] = useState<Page>('home')
  const [activity, setActivity] = useState<'downloads' | 'history'>('downloads')
  const [browser, setBrowser] = useState(initialBrowser)
  const [address, setAddress] = useState('')
  const [error, setError] = useState('')
  const [admin, setAdmin] = useState<AdminStatus>('loading')
  const [adminSection, setAdminSection] = useState<AdminSection>('favorites')
  const [password, setPassword] = useState('')
  const [passwordConfirm, setPasswordConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [bookmarkTree, setBookmarkTree] = useState<ManagedFolder | null>(null)
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [profileId, setProfileId] = useState('')
  const [wizard, setWizard] = useState(false)
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [mode, setMode] = useState<Mode>('skip')
  const [result, setResult] = useState<Result | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const chromeRef = useRef<HTMLDivElement>(null)

  const api = window.papa
  const fail = (message: string) => setError(message)

  useEffect(() => {
    if (!api) { setAdmin('unavailable'); return }
    let active = true
    api.adminStatus().then(status => {
      if (active) setAdmin(status.authenticated ? 'authenticated' : status.configured ? 'login' : 'setup')
    }).catch(() => { if (active) setAdmin('unavailable') })
    const receive = (state: BrowserState) => { if (active) setBrowser(state) }
    const unsubscribe = api.onBrowserState(receive)
    api.browserState().then(receive).catch(() => { if (active) fail('Impossible de charger les onglets.') })
    return () => { active = false; unsubscribe() }
  }, [api])

  useEffect(() => { setAddress(browser.url) }, [browser.url, browser.activeId])

  useEffect(() => {
    const chrome = chromeRef.current
    if (!api || !chrome) return
    const resize = () => api.setBrowserInset(Math.ceil(chrome.getBoundingClientRect().bottom))
      .catch(() => fail("Impossible d’ajuster l’affichage du navigateur."))
    const observer = new ResizeObserver(resize)
    observer.observe(chrome)
    return () => observer.disconnect()
  }, [api])

  useEffect(() => {
    if (!api) return
    Promise.resolve(api.showBrowser(page === 'browser')).catch(() => fail("Impossible d’afficher le navigateur."))
  }, [api, page])

  useEffect(() => {
    if (!api || page !== 'favorites') return
    let active = true
    api.listManagedBookmarks().then(items => { if (active) setBookmarkTree(items) }).catch(() => {
      if (active) fail('Impossible de charger les favoris.')
    })
    return () => { active = false }
  }, [api, page, result])

  function changePage(next: Page) {
    setError('')
    setPage(next)
    if (next !== 'admin') { setWizard(false); setPassword(''); setPasswordConfirm('') }
  }

  function invoke(action: () => void | Promise<void>) {
    try { Promise.resolve(action()).catch(() => fail('Cette action n’a pas pu être effectuée.')) }
    catch { fail('Cette action n’a pas pu être effectuée.') }
  }

  function navigate(input: string) {
    if (!input.trim()) return
    if (!api) { fail('Le navigateur est disponible dans l’application de bureau.'); return }
    setError('')
    setPage('browser')
    invoke(() => api.navigate(input.trim()))
  }

  function goHome() {
    changePage('home')
    if (api) invoke(() => api.home())
  }

  function newTab() {
    if (!api) return
    changePage('browser')
    invoke(() => api.newTab())
    document.getElementById('address')?.focus()
  }

  async function authenticate(event: FormEvent) {
    event.preventDefault()
    if (!api || busy) return
    if (!password) { fail('Saisissez votre mot de passe.'); return }
    if (admin === 'setup' && password.length < 8) { fail('Le mot de passe doit contenir au moins 8 caractères.'); return }
    if (admin === 'setup' && password !== passwordConfirm) { fail('Les deux mots de passe ne correspondent pas.'); return }
    setBusy(true); setError('')
    try {
      if (admin === 'setup') {
        await api.adminSetup(password)
        const status = await api.adminStatus()
        setAdmin(status.authenticated ? 'authenticated' : 'login')
      } else {
        const authenticated = await api.adminLogin(password)
        if (authenticated) setAdmin('authenticated')
        else fail('Mot de passe incorrect. Réessayez.')
      }
    } catch { fail("Impossible de vérifier le mot de passe. Réessayez.") }
    finally { setPassword(''); setPasswordConfirm(''); setBusy(false) }
  }

  async function logout() {
    if (!api || busy) return
    setBusy(true); setError('')
    try { await api.adminLogout(); setAdmin('login'); setWizard(false); setPreview(null); setResult(null) }
    catch { fail('Impossible de verrouiller l’administration.') }
    finally { setBusy(false) }
  }

  async function startWizard() {
    if (!api || busy) return
    setWizard(true); setStep(1); setPreview(null); setResult(null); setProfileId(''); setError(''); setBusy(true)
    try { setProfiles(await api.profiles()) }
    catch { setProfiles([]); fail('Impossible de rechercher les profils. Vous pouvez choisir un fichier HTML.') }
    finally { setBusy(false) }
  }

  function acceptPreview(next: Preview) {
    setPreview(next); setSelected(new Set(foldersIn(next.items))); setMode('skip'); setStep(2)
    requestAnimationFrame(() => headingRef.current?.focus())
  }

  async function selectSource(source: 'profile' | 'html') {
    if (!api || busy) return
    if (source === 'profile' && !profileId) { fail('Choisissez d’abord un profil.'); return }
    setBusy(true); setError('')
    try {
      const next = source === 'html' ? await api.chooseHtml() : await api.previewProfile(profileId)
      if (next) acceptPreview(next)
    } catch { fail(source === 'html' ? 'Impossible de lire ce fichier HTML. Essayez un autre fichier.' : 'Impossible de lire ce profil. Essayez un autre profil ou un fichier HTML.') }
    finally { setBusy(false) }
  }

  function toggleFolders(ids: string[], checked: boolean) {
    setSelected(previous => {
      const next = new Set(previous)
      ids.forEach(id => checked ? next.add(id) : next.delete(id))
      return next
    })
  }

  async function confirmImport() {
    if (!api || busy || !selected.size) return
    setBusy(true); setError('')
    try {
      setResult(await api.importBookmarks([...selected], mode))
      setStep(3)
      requestAnimationFrame(() => headingRef.current?.focus())
    } catch { fail("L’importation n’a pas pu être terminée. Réessayez.") }
    finally { setBusy(false) }
  }

  return <div className="app">
    <div ref={chromeRef}>
    <header className="browser-header">
      <div className="topline">
        <button className="brand" onClick={goHome} aria-label="Papa Browser, accueil">
          <span className="brand-mark"><Icon name="globe" size={21} /></span><span>Papa<span className="brand-light"> Browser</span></span>
        </button>
        <nav className="top-nav" aria-label="Navigation principale">
          <button className={page === 'home' || page === 'browser' ? 'nav-active' : ''} onClick={goHome}><Icon name="home" size={19} /> Accueil</button>
          <button className={page === 'favorites' ? 'nav-active' : ''} onClick={() => changePage('favorites')}><Icon name="star" size={19} /> Favoris</button>
          <button className={page === 'activity' ? 'nav-active' : ''} onClick={() => changePage('activity')}>Activité</button>
          <button className={page === 'admin' ? 'nav-active' : ''} onClick={() => changePage('admin')}><Icon name="settings" size={19} /> Administration</button>
        </nav>
        <span className="header-note"><span className="online-dot" /> Votre espace personnel</span>
      </div>
      <div className="address-row">
        <div className="browser-actions">
          <button className="icon-button" aria-label="Page précédente" disabled={!api || page !== 'browser' || !browser.canGoBack} onClick={() => api && invoke(() => api.back())}><Icon name="back" /></button>
          <button className="icon-button" aria-label="Page suivante" disabled={!api || page !== 'browser' || !browser.canGoForward} onClick={() => api && invoke(() => api.forward())}><Icon name="forward" /></button>
          <button className="icon-button" aria-label={browser.isLoading ? 'Arrêter le chargement' : 'Actualiser la page'} disabled={!api || page !== 'browser'} onClick={() => api && invoke(() => browser.isLoading ? api.stop() : api.reload())}><Icon name={browser.isLoading ? 'stop' : 'reload'} /></button>
          <button className="icon-button" aria-label="Accueil" onClick={goHome}><Icon name="home" /></button>
        </div>
        <form className="address" onSubmit={event => { event.preventDefault(); navigate(address) }}>
          <Icon name="search" size={20} />
          <label className="sr-only" htmlFor="address">Adresse du site ou recherche</label>
          <input id="address" value={address} onChange={event => setAddress(event.target.value)} placeholder="Rechercher ou saisir une adresse" />
          <button type="submit">Aller <span aria-hidden="true">→</span></button>
        </form>
        <div className="zoom-controls" aria-label="Zoom de la page">
          <button className="icon-button" aria-label="Réduire le zoom" disabled={!api || page !== 'browser'} onClick={() => api && invoke(() => api.zoom(-1))}>−</button>
          <button className="icon-button" aria-label="Agrandir le zoom" disabled={!api || page !== 'browser'} onClick={() => api && invoke(() => api.zoom(1))}>+</button>
        </div>
        {page === 'browser' && <button className="secondary-button external-browser" disabled={!api || !browser.url} onClick={() => {
          if (!api) return
          api.openExternalBrowser().catch(() => fail('Impossible d’ouvrir cette page dans votre navigateur habituel.'))
        }}>Utiliser mon navigateur habituel</button>}
      </div>
      {api && <nav className="tabs-row" aria-label="Onglets Internet">
        {browser.tabs.map(tab => <div className="web-tab" key={tab.id}>
          <button className="tab-name" aria-current={page === 'browser' && browser.activeId === tab.id ? 'page' : undefined} title={tab.title} onClick={() => {
            changePage('browser')
            invoke(() => api.selectTab(tab.id))
          }}>{tab.title}</button>
          <button className="tab-close" aria-label={`Fermer ${tab.title}`} onClick={() => invoke(() => api.closeTab(tab.id))}>×</button>
        </div>)}
        <button className="tab-add" onClick={newTab} disabled={browser.tabs.length >= 20}>+ Nouvel onglet</button>
        {page === 'browser' && browser.isLoading && <span className="load-status" role="status">Chargement…</span>}
      </nav>}
    </header>

    {error && <div className="global-error" role="alert"><span>{error}</span><button aria-label="Fermer le message" onClick={() => setError('')}>×</button></div>}
    {page === 'browser' && browser.error && !error && <p className="browser-error" role="alert">{browser.error}</p>}
    </div>

    {page !== 'browser' && <main className="main">
      {page === 'home' && <div className="home-page">
        <div className="eyebrow"><span className="eyebrow-dot" /> BIENVENUE CHEZ VOUS</div>
        <h1>Bonjour, que souhaitez-vous<br className="desktop-break" /> faire aujourd’hui&nbsp;?</h1>
        <p className="lead">Naviguez sur Internet en toute simplicité, à votre rythme.</p>
        {api && <FavoriteTiles api={api} onOpen={navigate} />}
        <div className="home-grid">
          <section className="home-card">
            <div className="card-icon"><Icon name="globe" size={27} /></div>
            <h2>Aller sur Internet</h2>
            <p>Recherchez un sujet ou rendez-vous sur un site en utilisant la barre en haut de la page.</p>
            <button className="text-button" onClick={() => document.getElementById('address')?.focus()}>Faire une recherche <span>→</span></button>
          </section>
          <section className="home-card">
            <div className="card-icon amber"><Icon name="star" size={27} /></div>
            <h2>Retrouver mes favoris</h2>
            <p>Vos sites préférés sont réunis au même endroit, pour les retrouver facilement.</p>
            <button className="text-button" onClick={() => changePage('favorites')}>Voir mes favoris <span>→</span></button>
          </section>
        </div>
        <div className="home-tip"><span className="tip-icon">✦</span><div><strong>Un navigateur pensé pour vous</strong><p>Une question ou un changement à faire&nbsp;? Rendez-vous dans Administration.</p></div></div>
      </div>}

      {page === 'favorites' && <div className="content-page">
        <div className="breadcrumb">Accueil <Icon name="chevron" size={15} /> Favoris</div>
        <div className="page-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> VOS LIENS PRÉFÉRÉS</div><h1>Mes favoris</h1><p className="lead">Retrouvez ici les sites que vous aimez consulter.</p></div><div className="illustration-icon"><Icon name="star" size={35} /></div></div>
        <section className="panel favorites-panel">
          <div className="panel-heading"><h2>Vos sites enregistrés</h2></div>
          {bookmarkTree?.children.length ? <FavoriteLinks items={bookmarkTree.children} onOpen={navigate} /> : bookmarkTree ?
            <div className="empty"><Icon name="star" size={28} /><p>Aucun favori pour le moment.</p><span>Vous pouvez importer vos favoris depuis Administration.</span><button className="secondary-button" onClick={() => { setAdminSection('favorites'); changePage('admin') }}>Aller à Administration</button></div>
            : !error && <p role="status">Chargement des favoris…</p>}
        </section>
      </div>}

      {page === 'activity' && api && <div className="content-page">
        <div className="page-heading"><div><h1>Mon activité</h1><p className="lead">Retrouvez vos téléchargements et les pages récemment visitées.</p></div></div>
        <nav className="activity-actions" aria-label="Rubriques d’activité">
          <button className={activity === 'downloads' ? 'primary-button' : 'secondary-button'} aria-pressed={activity === 'downloads'} onClick={() => setActivity('downloads')}>Téléchargements</button>
          <button className={activity === 'history' ? 'primary-button' : 'secondary-button'} aria-pressed={activity === 'history'} onClick={() => setActivity('history')}>Historique</button>
        </nav>
        {activity === 'downloads' ? <DownloadsPanel api={api} /> : <HistoryPanel api={api} navigate={navigate} />}
      </div>}

      {page === 'admin' && <div className="content-page">
        {admin !== 'authenticated' ? <section className="auth-card panel">
          <div className="card-icon"><Icon name="lock" size={27} /></div>
          <div className="eyebrow">ESPACE PROTÉGÉ</div>
          <h1>Administration</h1>
          {admin === 'loading' ? <p>Vérification de l’accès…</p> : admin === 'unavailable' ? <p>L’administration est disponible dans l’application de bureau. Veuillez la redémarrer si le problème persiste.</p> : <>
            <p>{admin === 'setup' ? 'Créez un mot de passe pour protéger cet espace sur cet appareil.' : 'Saisissez votre mot de passe pour accéder à cet espace.'}</p>
            <form onSubmit={authenticate} className="auth-form">
              <label htmlFor="password">Mot de passe</label>
              <input id="password" type="password" autoComplete={admin === 'setup' ? 'new-password' : 'current-password'} aria-describedby={admin === 'setup' ? 'password-help' : undefined} minLength={admin === 'setup' ? 8 : undefined} value={password} onChange={event => setPassword(event.target.value)} required />
              {admin === 'setup' && <span id="password-help" className="field-help">Au moins 8 caractères.</span>}
              {admin === 'setup' && <><label htmlFor="password-confirm">Confirmer le mot de passe</label><input id="password-confirm" type="password" autoComplete="new-password" value={passwordConfirm} onChange={event => setPasswordConfirm(event.target.value)} required /></>}
              <button className="primary-button" disabled={busy}>{busy ? 'Veuillez patienter…' : admin === 'setup' ? 'Créer mon mot de passe' : 'Déverrouiller'}</button>
            </form>
          </>}
        </section> : <>
          <div className="breadcrumb"><button onClick={() => { setWizard(false); setError('') }} disabled={busy}>Administration</button><Icon name="chevron" size={15} /><span>{adminSections[adminSection]}</span>{wizard && <><Icon name="chevron" size={15} /><span>Importer</span></>}</div>
          <div className="admin-heading">
            <div><div className="eyebrow"><span className="eyebrow-dot" /> ESPACE ADMINISTRATION</div><h1>{wizard ? 'Importer des favoris' : adminSections[adminSection]}</h1></div>
            <button className="lock-button" onClick={logout} disabled={busy}><Icon name="lock" size={18} /> Verrouiller</button>
          </div>
          {!wizard && <nav className="activity-actions" aria-label="Rubriques d’administration">
            {(Object.keys(adminSections) as AdminSection[]).map(section => <button key={section}
              className={adminSection === section ? 'primary-button' : 'secondary-button'} aria-pressed={adminSection === section}
              onClick={() => { setAdminSection(section); setError('') }} disabled={busy}>{adminSections[section]}</button>)}
          </nav>}
          {!wizard && api && (adminSection === 'downloads' ? <DownloadsPanel api={api} admin /> :
            adminSection !== 'favorites' ? <div className="bookmark-admin">
              {adminSection === 'security' && <AgentStatus api={api} />}
              <OperationsAdmin api={api} section={adminSection} />
            </div> : <div className="bookmark-admin">
            <section className="panel manage-panel">
              <div className="panel-heading"><div><h2>Vos favoris, au même endroit</h2><p>Importez les favoris d’un autre navigateur ou d’un fichier.</p></div></div>
              <div className="import-feature"><div className="feature-icon"><Icon name="upload" size={26} /></div><div><h3>Importer des favoris</h3><p>Choisissez leur provenance, vérifiez les dossiers puis confirmez l’importation.</p></div><button className="primary-button" onClick={startWizard} disabled={busy}>Importer <span aria-hidden="true">→</span></button></div>
              <div className="reassurance"><Icon name="lock" size={19} /><span>Vos favoris restent sur cet appareil.</span></div>
            </section>
            <BookmarkManager api={api} onOpen={navigate} />
          </div>)}
          {wizard && <div className="wizard-layout">
            <aside className="steps-card" aria-label="Étapes de l’importation">
              <div className="side-label">IMPORTATION</div>
              {['Choisir la source', 'Vérifier les favoris', 'Confirmer'].map((label, index) => <div key={label} className={`step-item ${step === index + 1 ? 'current' : ''} ${step > index + 1 ? 'complete' : ''}`} aria-current={step === index + 1 ? 'step' : undefined}><span className="step-number">{step > index + 1 ? <Icon name="check" size={17} /> : index + 1}</span><span><strong>{label}</strong><small>Étape {index + 1} sur 3</small></span></div>)}
              <div className="steps-help"><span>✦</span><p>Prenez votre temps.<br />Vous pourrez vérifier avant d’importer.</p></div>
            </aside>
            <section className="panel wizard-panel">
              {step === 1 && <>
                <div className="section-kicker">ÉTAPE 1 SUR 3</div><h2 ref={headingRef} tabIndex={-1}>D’où viennent vos favoris&nbsp;?</h2><p className="section-intro">Choisissez un navigateur détecté sur cet appareil ou un fichier de favoris au format HTML.</p>
                <div className="source-card"><div className="source-icon"><Icon name="globe" size={24} /></div><div className="source-content"><h3>Depuis un navigateur</h3><p>Choisissez un profil parmi ceux disponibles sur cet appareil.</p>
                  {busy ? <p>Recherche des profils…</p> : profiles.length ? <><label className="field-label" htmlFor="profile">Profil du navigateur</label><select id="profile" value={profileId} onChange={event => setProfileId(event.target.value)}><option value="">Choisir un profil</option>{profiles.map(profile => <option value={profile.id} key={profile.id}>{profile.browser} — {profile.name}</option>)}</select><button className="secondary-button" onClick={() => selectSource('profile')} disabled={!profileId || busy}>Voir les favoris <span aria-hidden="true">→</span></button></> : <p className="muted-note">Aucun profil détecté. Vous pouvez utiliser un fichier HTML.</p>}
                </div></div>
                <div className="or-divider"><span>OU</span></div>
                <div className="source-card"><div className="source-icon warm"><Icon name="file" size={24} /></div><div className="source-content"><h3>Depuis un fichier HTML</h3><p>Vous avez déjà exporté vos favoris&nbsp;? Sélectionnez le fichier sur votre appareil.</p><button className="secondary-button" onClick={() => selectSource('html')} disabled={busy}><Icon name="upload" size={18} /> Choisir un fichier</button></div></div>
                <div className="wizard-footer"><button className="quiet-button" onClick={() => { setWizard(false); setError('') }} disabled={busy}>Annuler</button><span>Vos favoris ne seront pas modifiés à cette étape.</span></div>
              </>}
              {step === 2 && preview && <>
                <div className="section-kicker">ÉTAPE 2 SUR 3</div><h2 ref={headingRef} tabIndex={-1}>Vérifiez vos favoris</h2><p className="section-intro">Choisissez les dossiers à importer. Sélectionner un dossier sélectionne aussi ses sous-dossiers, que vous pouvez ensuite décocher.</p>
                <div className="preview-summary"><span className="source-icon"><Icon name="folder" size={23} /></span><div><strong>{preview.source}</strong><span>{preview.profile}</span></div><div className="summary-count">{preview.bookmarks} favori{preview.bookmarks !== 1 ? 's' : ''} · {preview.folders} dossier{preview.folders !== 1 ? 's' : ''}</div></div>
                <div className="tree-heading"><h3>Dossiers à importer</h3><button className="text-button compact" onClick={() => toggleFolders(foldersIn(preview.items), selected.size !== foldersIn(preview.items).length)}>{selected.size === foldersIn(preview.items).length ? 'Tout désélectionner' : 'Tout sélectionner'}</button></div>
                <div className="tree">{preview.items.length ? preview.items.map(item => <FolderRow key={item.id} item={item} selected={selected} toggle={toggleFolders} />) : <p>Aucun favori trouvé dans cette source.</p>}</div>
                {preview.invalid.length > 0 && <div className="notice" role="status"><strong>{preview.invalid.length} élément{preview.invalid.length > 1 ? 's' : ''} invalide{preview.invalid.length > 1 ? 's' : ''}</strong><p>Ces éléments ne pourront pas être importés.</p><ul>{preview.invalid.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
                <fieldset className="mode-field"><legend>Que faire des doublons&nbsp;?</legend><p>{preview.duplicates} doublon{preview.duplicates !== 1 ? 's' : ''} détecté{preview.duplicates !== 1 ? 's' : ''} dans cette source.</p><label><input type="radio" name="mode" value="skip" checked={mode === 'skip'} onChange={() => setMode('skip')} /> Ignorer tous les doublons <span>Recommandé</span></label><label><input type="radio" name="mode" value="new" checked={mode === 'new'} onChange={() => setMode('new')} /> Ignorer seulement les favoris déjà enregistrés</label><label><input type="radio" name="mode" value="all" checked={mode === 'all'} onChange={() => setMode('all')} /> Tout importer, même les doublons</label></fieldset>
                {!selected.size && <p className="selection-note">Sélectionnez au moins un dossier pour continuer.</p>}
                <div className="wizard-footer"><button className="quiet-button" onClick={() => { setStep(1); setError('') }} disabled={busy}>← Retour</button><button className="primary-button" onClick={() => { setStep(3); setError(''); requestAnimationFrame(() => headingRef.current?.focus()) }} disabled={busy || !selected.size}>Continuer <span aria-hidden="true">→</span></button></div>
              </>}
              {step === 3 && preview && !result && <>
                <div className="section-kicker">ÉTAPE 3 SUR 3</div><h2 ref={headingRef} tabIndex={-1}>Confirmez l’importation</h2><p className="section-intro">Vérifiez votre choix avant d’ajouter ces favoris. Rien n’a encore été importé.</p>
                <dl className="confirmation-summary">
                  <div><dt>Source</dt><dd>{preview.source}</dd></div>
                  <div><dt>Profil</dt><dd>{preview.profile || 'Non indiqué'}</dd></div>
                  <div><dt>Emplacements sélectionnés</dt><dd>{selected.size}</dd></div>
                  <div><dt>Doublons</dt><dd>{mode === 'skip' ? 'Ignorer tous les doublons' : mode === 'new' ? 'Ignorer seulement les favoris déjà enregistrés' : 'Tout importer, même les doublons'}</dd></div>
                </dl>
                <div className="wizard-footer"><button className="quiet-button" onClick={() => { setStep(2); setError(''); requestAnimationFrame(() => headingRef.current?.focus()) }} disabled={busy}>← Retour</button><button className="primary-button" onClick={confirmImport} disabled={busy}>{busy ? 'Importation en cours…' : 'Confirmer l’importation'} <span aria-hidden="true">→</span></button></div>
              </>}
              {step === 3 && result && <>
                <div className="success-icon"><Icon name="check" size={30} /></div><div className="section-kicker">ÉTAPE 3 SUR 3</div><h2 ref={headingRef} tabIndex={-1}>{result.errors.length ? 'Importation terminée avec des remarques' : 'Importation terminée'}</h2><p className="section-intro">Voici le résultat de votre importation.</p>
                <div className="result-grid"><div><strong>{result.imported}</strong><span>favoris importés</span></div><div><strong>{result.foldersCreated}</strong><span>dossiers créés</span></div><div><strong>{result.duplicatesSkipped}</strong><span>doublons ignorés</span></div><div><strong>{result.invalid}</strong><span>éléments invalides</span></div></div>
                {result.errors.length > 0 && <div className="notice" role="status"><strong>Certains éléments n’ont pas pu être importés&nbsp;:</strong><ul>{result.errors.map ( (item, index) => <li key={index}>{item}</li>)}</ul></div>}
                <div className="wizard-footer"><button className="quiet-button" onClick={startWizard}>Importer une autre source</button><button className="primary-button" onClick={() => changePage('favorites')}>Voir mes favoris <span aria-hidden="true">→</span></button></div>
              </>}
            </section>
          </div>}
        </>}
      </div>}
    </main>}
    {page !== 'browser' && <footer className="footer"><span>Papa Browser</span><span>Un Internet plus simple, ensemble.</span></footer>}
  </div>
}

export default App
