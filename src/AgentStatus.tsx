import { useEffect, useState } from 'react'
import type { AgentStatus as Status } from '../electron/windows-agent'
import type { PapaAPI } from './types'

const message: Record<Status['state'], string> = {
  unsupported: 'La collecte des événements système est réservée à Windows.',
  missing: 'Aucun signe de vie reçu. Démarrez l’agent Windows pour ajouter les événements système disponibles.',
  running: 'L’agent répond. Seuls les événements disponibles dans les journaux Windows sont collectés.',
  limited: 'La collecte est limitée. Certains journaux peuvent être inaccessibles à ce compte.',
  stale: 'L’agent ne répond plus. Les nouveaux événements ne sont peut-être pas collectés.',
}

export function AgentStatus({ api }: { api: PapaAPI }) {
  const [status, setStatus] = useState<Status | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    const refresh = () => api.getAgentStatus().then(value => {
      if (active) { setStatus(value); setError(false) }
    }).catch(() => { if (active) setError(true) })
    void refresh()
    const timer = setInterval(refresh, 10_000)
    return () => { active = false; clearInterval(timer) }
  }, [api])
  return <section className="panel activity-panel agent-card">
    <h2>Agent Windows</h2>
    <p>{error ? 'Impossible de vérifier l’état de l’agent.' : status ? message[status.state] : 'Vérification de l’agent…'}</p>
    {!error && status?.lastSeen && <p>Dernier signe de vie : {new Date(status.lastSeen).toLocaleString('fr-FR')}.</p>}
  </section>
}
