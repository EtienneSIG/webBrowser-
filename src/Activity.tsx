import { useEffect, useState } from 'react'
import type { DownloadRecord } from '../electron/downloads'
import type { Visit } from '../electron/history'
import type { PapaAPI } from './types'

const date = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })
const statusLabel: Record<DownloadRecord['status'], string> = {
  progressing: 'En cours', completed: 'Enregistré', interrupted: 'Interrompu', cancelled: 'Annulé',
}

function size(bytes: number) {
  if (!bytes) return '0 octet'
  if (bytes < 1024) return `${bytes} octets`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Ko`
  return `${(bytes / 1024 ** 2).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`
}

export function DownloadsPanel({ api }: { api: PapaAPI }) {
  const [downloads, setDownloads] = useState<DownloadRecord[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    let sequence = 0
    const refresh = () => {
      const request = ++sequence
      api.listDownloads().then(items => {
        if (active && request === sequence) setDownloads(items)
      }).catch(() => { if (active && request === sequence) setError('Impossible de consulter les téléchargements.') })
    }
    // Coalesce progress events to keep the interface responsive.
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = api.onDownloadsChanged(() => {
      if (timer) return
      timer = setTimeout(() => { timer = undefined; refresh() }, 180)
    })
    refresh()
    return () => { active = false; clearTimeout(timer); unsubscribe() }
  }, [api])
  return <section className="panel activity-panel">
    <h2>Téléchargements</h2>
    <p>Les fichiers enregistrés au cours des 30 derniers jours. Aucun fichier n’est lancé automatiquement.</p>
    {error && <p role="alert" className="notice">{error}</p>}
    {downloads === null && !error && <p role="status">Chargement…</p>}
    {downloads?.length === 0 && <p>Aucun téléchargement récent.</p>}
    <ul className="activity-list">
      {downloads?.map(item => <li key={item.id}>
        <div>
          <strong>{item.name}</strong>
          <p>{statusLabel[item.status]} · {size(item.received)}{item.domain ? ` · ${item.domain}` : ''} · {date.format(new Date(item.at))}</p>
          {item.status === 'progressing' && <progress aria-label={`Téléchargement de ${item.name}`} max={item.total || undefined} value={item.total > 0 ? Math.min(item.received, item.total) : undefined} />}
          {item.executable && <p className="file-note">Ce type de fichier peut exécuter du code. Ouvrez-le seulement si vous faites confiance à sa provenance.</p>}
          {item.watched && !item.executable && <p className="file-note">Archive : son contenu peut inclure des programmes.</p>}
          {item.watched && <p>Résultat antivirus : non disponible pour ce fichier.</p>}
          <details><summary>Détails du fichier</summary>
            <p>Type : {item.mime || 'inconnu'} · Extension : {item.extension || 'aucune'}</p>
            <p>Empreinte SHA-256 : {item.sha256 ?? 'non disponible'}</p>
          </details>
        </div>
        {item.status === 'completed' && <button className="secondary-button" onClick={() => {
          setError('')
          api.revealDownload(item.id).catch(() => setError('Impossible de retrouver ce fichier. Il a peut-être été déplacé.'))
        }}>Voir dans le dossier</button>}
      </li>)}
    </ul>
  </section>
}

export function HistoryPanel({ api, navigate }: { api: PapaAPI; navigate: (url: string) => void }) {
  const [visits, setVisits] = useState<Visit[] | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    api.listHistory().then(items => { if (active) setVisits(items) })
      .catch(() => { if (active) setError('Impossible de consulter l’historique.') })
    return () => { active = false }
  }, [api])
  return <section className="panel activity-panel">
    <h2>Historique de navigation</h2>
    <p>Les pages récentes sont enregistrées uniquement sur cet appareil et ne figurent pas dans les rapports.</p>
    {error && <p className="notice" role="alert">{error}</p>}
    {visits === null && !error && <p role="status">Chargement…</p>}
    {visits?.length === 0 && <p>Aucune page dans l’historique.</p>}
    {visits && visits.length > 0 && (confirm ? <div className="notice">
      <p>Effacer les pages enregistrées ? Le classement des favoris de l’accueil sera aussi réinitialisé. Vos favoris et connexions aux sites seront conservés.</p>
      <div className="activity-actions">
        <button className="secondary-button" disabled={busy} onClick={() => setConfirm(false)}>Annuler</button>
        <button className="primary-button" disabled={busy} onClick={async () => {
          setBusy(true)
          try { await api.clearHistory(); setVisits([]); setConfirm(false); setError('') }
          catch { setError('L’historique n’a pas pu être effacé.') }
          finally { setBusy(false) }
        }}>Confirmer l’effacement</button>
      </div>
    </div> : <button className="secondary-button" onClick={() => setConfirm(true)}>Effacer l’historique</button>)}
    <ul className="activity-list">
      {visits?.map(visit => <li key={visit.id}><div>
        <button className="text-button" onClick={() => navigate(visit.url)}>{visit.title || visit.url}</button>
        <p>{visit.url} · {date.format(new Date(visit.at))}</p>
      </div></li>)}
    </ul>
  </section>
}
