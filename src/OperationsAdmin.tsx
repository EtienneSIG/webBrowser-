import { Fragment, useCallback, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import {
  MAX_RETENTION_DAYS, MAX_STORAGE_BYTES, MEBIBYTE, NO_EVIDENCE, REPORT_CATEGORIES, REPORT_SCOPE, RISKS,
  detailLabel, detailValue, eventTypeLabel, statusLabel, type EventQuery, type OperationsAPI, type OperationsEvent,
  type OperationsReport, type ReportFormat, type ReportQuery, type RetentionSettings, type Risk,
} from '../electron/operations/model'
import './operations-admin.css'

export type {
  EventPage, EventQuery, OperationsAPI, OperationsEvent, OperationsReport, ReportCategory, ReportFormat,
  ReportQuery, RetentionSettings, Risk,
} from '../electron/operations/model'

export interface OperationsAdminProps {
  section: 'security' | 'reports' | 'settings'
  api: OperationsAPI
}

const PAGE_SIZE = 30
const dates = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'short', timeStyle: 'medium', timeZone: 'UTC',
})
const risks = Object.keys(RISKS) as Risk[]

function useRemote<T>(load: () => Promise<T>, message: string) {
  const [state, setState] = useState<{ request: typeof load; value?: T; error?: string }>()
  useEffect(() => {
    let current = true
    Promise.resolve().then(() => current ? load() : undefined).then(
      value => { if (current) setState({ request: load, value }) },
      () => { if (current) setState({ request: load, error: message }) },
    )
    return () => { current = false }
  }, [load, message])
  return state?.request === load ? { loading: false, value: state.value, error: state.error } : { loading: true }
}

function Panel({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  const heading = useId()
  return <section className="panel operations-admin" aria-labelledby={heading} lang="fr">
    <header>
      <h2 id={heading}>{title}</h2>
      <p>{intro}</p>
    </header>
    {children}
  </section>
}

function ErrorMessage({ message }: { message?: string }) {
  return message ? <p className="operations-error" role="alert">{message}</p> : null
}

function DateFields() {
  return <>
    <label>Du (UTC)<input type="date" name="from" max="9999-12-31" /></label>
    <label>Au (UTC)<input type="date" name="to" max="9999-12-31" /></label>
  </>
}

function periodFrom(form: FormData): ReportQuery | null {
  const from = String(form.get('from') ?? '')
  const to = String(form.get('to') ?? '')
  if (from && to && from > to) return null
  return { ...(from && { from: `${from}T00:00:00.000Z` }), ...(to && { to: `${to}T23:59:59.999Z` }) }
}

function EventTable({ events, label }: { events: OperationsEvent[]; label: string }) {
  return <div className="operations-table" tabIndex={0} role="region" aria-label={label}>
    <table>
      <thead><tr>
        <th scope="col">Date (UTC)</th><th scope="col">Type</th><th scope="col">Événement</th>
        <th scope="col">Source</th><th scope="col">Risque</th><th scope="col">État</th>
      </tr></thead>
      <tbody>{events.map(event => {
        const type = eventTypeLabel(event.type)
        const details = Object.entries(event.details ?? {})
        return <tr key={event.id}>
          <td><time dateTime={event.at}>{dates.format(new Date(event.at))}</time></td>
          <td>{type}{type !== event.type && <small>{event.type}</small>}</td>
          <td>
            {event.description}
            <details>
              <summary>Détails de l’événement</summary>
              <dl>
                <dt>Identifiant</dt><dd>{event.id}</dd>
                {details.map(([key, value]) => <Fragment key={key}>
                  <dt>{detailLabel(key)}</dt>
                  <dd>{detailValue(key, value)}</dd>
                </Fragment>)}
              </dl>
            </details>
          </td>
          <td>{event.source}</td>
          <td><span className={`operations-risk ${event.risk}`}>{RISKS[event.risk]}</span></td>
          <td>{statusLabel(event.status)}</td>
        </tr>
      })}</tbody>
    </table>
  </div>
}

function SecurityPanel({ api }: { api: OperationsAPI }) {
  const [query, setQuery] = useState<EventQuery>({ limit: PAGE_SIZE, offset: 0 })
  const [validation, setValidation] = useState('')
  const load = useCallback(() => api.listEvents(query), [api, query])
  const { loading, value, error } = useRemote(load, 'Impossible de charger le journal local. Réessayez.')
  const offset = query.offset ?? 0

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const period = periodFrom(form)
    if (!period) { setValidation('La date de début doit précéder la date de fin.'); return }
    const type = String(form.get('type') ?? '')
    const risk = String(form.get('risk') ?? '') as Risk | ''
    setValidation('')
    setQuery({ ...period, ...(type && { type }), ...(risk && { risk }), limit: PAGE_SIZE, offset: 0 })
  }

  return <Panel title="Sécurité" intro="Consultez les événements consignés sur cet appareil, sans historique de navigation.">
    <form className="operations-fields" onSubmit={filter}>
      <DateFields />
      <label>Type d’événement<select name="type">
        <option value="">Tous les types</option>
        {Object.entries(REPORT_CATEGORIES).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
      </select></label>
      <label>Niveau de risque<select name="risk">
        <option value="">Tous les niveaux</option>
        {risks.map(risk => <option key={risk} value={risk}>{RISKS[risk]}</option>)}
      </select></label>
      <button type="submit" className="primary-button" disabled={loading}>Filtrer / actualiser</button>
    </form>
    <ErrorMessage message={validation || error} />
    <div aria-busy={loading}>
      {loading && <p role="status">Chargement du journal…</p>}
      {value && <>
        <p role="status">{value.total} événement{value.total === 1 ? '' : 's'} consigné{value.total === 1 ? '' : 's'}.</p>
        {value.events.length > 0 ? <EventTable events={value.events} label="Journal de sécurité" /> :
          <p>Aucun événement consigné sur cette page pour les filtres sélectionnés.</p>}
        {(offset > 0 || value.total > PAGE_SIZE) && <div className="operations-actions">
          <button type="button" className="secondary-button" disabled={offset === 0}
            onClick={() => setQuery({ ...query, offset: Math.max(0, offset - PAGE_SIZE) })}>Précédent</button>
          {value.events.length > 0 && <span>{offset + 1} à {offset + value.events.length} sur {value.total}</span>}
          <button type="button" className="secondary-button" disabled={offset + PAGE_SIZE >= value.total}
            onClick={() => setQuery({ ...query, offset: offset + PAGE_SIZE })}>Suivant</button>
        </div>}
      </>}
    </div>
  </Panel>
}

function ReportEvents({ events, count, label }: { events: OperationsEvent[]; count: number; label: string }) {
  return count ? <>
    <EventTable events={events} label={label} />
    {count > events.length && <p>Aperçu : {events.length} sur {count} événements. L’export inclut la période complète.</p>}
  </> : <p>{NO_EVIDENCE}</p>
}

function ReportPreview({ report }: { report: OperationsReport }) {
  const index = new Map(report.timeline.map(event => [event.id, event]))
  const { from, to } = report.period
  return <div className="operations-report">
    <p>Généré le <time dateTime={report.generatedAt}>{dates.format(new Date(report.generatedAt))}</time> (UTC).
      {' '}{from || to ? <>Période (UTC) : {from?.slice(0, 10) ?? 'début du journal conservé'} – {to?.slice(0, 10) ?? 'dernier événement conservé'}.</> :
        'Toute la période disponible dans le journal conservé.'}
    </p>
    <h3>Synthèse</h3>
    <dl className="operations-metrics">
      <div><dt>Total consigné</dt><dd>{report.summary.total}</dd></div>
      {risks.map(risk => <div key={risk}><dt>{RISKS[risk]}</dt><dd>{report.summary.byRisk[risk]}</dd></div>)}
    </dl>
    {report.sections.map(section => <details className="operations-report-section" key={section.category}>
      <summary>{REPORT_CATEGORIES[section.category]} ({section.eventIds.length})</summary>
      <ReportEvents events={section.eventIds.slice(0, PAGE_SIZE).flatMap(id => index.get(id) ?? [])}
        count={section.eventIds.length} label={REPORT_CATEGORIES[section.category]} />
    </details>)}
    <h3>Recommandations</h3>
    {report.recommendations.length ? <ul>
      {report.recommendations.map(recommendation => <li key={recommendation.description}>
        {recommendation.description}
        {' '}({recommendation.eventIds.length} événement{recommendation.eventIds.length === 1 ? '' : 's'} de référence.)
      </li>)}
    </ul> : <p>Aucune recommandation dérivée des événements consignés dans cette période.</p>}
    <h3>Chronologie</h3>
    <ReportEvents events={report.timeline.slice(0, PAGE_SIZE)} count={report.summary.total} label="Chronologie du rapport" />
  </div>
}

function ReportsPanel({ api }: { api: OperationsAPI }) {
  const [query, setQuery] = useState<ReportQuery>({})
  const [validation, setValidation] = useState('')
  const [exportState, setExportState] = useState<{ busy?: boolean; error?: string; message?: string }>({})
  const load = useCallback(() => api.createReport(query), [api, query])
  const { loading, value, error } = useRemote(load, 'Impossible de générer le rapport local. Réessayez.')

  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const period = periodFrom(new FormData(event.currentTarget))
    if (!period) { setValidation('La date de début doit précéder la date de fin.'); return }
    setValidation('')
    setExportState({})
    setQuery(period)
  }

  async function exportFile(format: ReportFormat) {
    if (!value) return
    setExportState({ busy: true })
    try {
      const saved = await api.exportReport(format, value.period)
      setExportState({ message: saved ? `Rapport ${format.toUpperCase()} enregistré.` : 'Export annulé.' })
    } catch {
      setExportState({ error: `Impossible d’enregistrer le rapport ${format.toUpperCase()}.` })
    }
  }

  return <Panel title="Rapports" intro={REPORT_SCOPE}>
    <form className="operations-fields" onSubmit={generate}>
      <DateFields />
      <button type="submit" className="primary-button" disabled={loading || exportState.busy}>Générer le rapport</button>
    </form>
    <ErrorMessage message={validation || error} />
    {loading && <p role="status">Génération du rapport…</p>}
    {value && <>
      <div className="operations-actions" role="group" aria-label="Formats d’export du rapport">
        {(['html', 'json', 'pdf'] as const).map(format => <button key={format} type="button" className="secondary-button"
          disabled={exportState.busy} onClick={() => void exportFile(format)}>Exporter en {format.toUpperCase()}</button>)}
      </div>
      <ErrorMessage message={exportState.error} />
      {exportState.message && <p role="status">{exportState.message}</p>}
      <ReportPreview report={value} />
    </>}
  </Panel>
}

function RetentionForm({ api, initial }: { api: OperationsAPI; initial: RetentionSettings }) {
  const [settings, setSettings] = useState(initial)
  const [state, setState] = useState<{ busy?: boolean; error?: string; saved?: boolean }>({})
  const units = settings.maxBytes / MEBIBYTE

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const normalDays = Number(form.get('normalDays'))
    const criticalDays = Number(form.get('criticalDays'))
    const maxBytes = Math.round(Number(form.get('maxMiB')) * MEBIBYTE)
    if (criticalDays < normalDays) {
      setState({ error: 'La durée de conservation critique doit être au moins égale à la durée ordinaire.' })
      return
    }
    setState({ busy: true })
    try {
      setSettings(await api.updateRetention({ normalDays, criticalDays, maxBytes }))
      setState({ saved: true })
    } catch {
      setState({ error: 'Impossible d’enregistrer les paramètres de conservation.' })
    }
  }

  return <>
    <form onSubmit={event => void save(event)} className="operations-retention"
      key={`${settings.normalDays}:${settings.criticalDays}:${settings.maxBytes}`}>
      <div className="operations-fields">
        <label>Conservation ordinaire (jours)
          <input type="number" name="normalDays" min={1} max={MAX_RETENTION_DAYS} required
            defaultValue={settings.normalDays} disabled={state.busy} />
        </label>
        <label>Conservation critique (jours)
          <input type="number" name="criticalDays" min={1} max={MAX_RETENTION_DAYS} required
            defaultValue={settings.criticalDays} disabled={state.busy} />
        </label>
        <label>Taille maximale du journal (Mio)
          <input type="number" name="maxMiB" min={1} max={MAX_STORAGE_BYTES / MEBIBYTE} step="any"
            required defaultValue={units} disabled={state.busy} />
        </label>
      </div>
      <button className="primary-button" type="submit" disabled={state.busy}>
        {state.busy ? 'Enregistrement…' : 'Enregistrer'}
      </button>
    </form>
    <ErrorMessage message={state.error} />
    {state.saved && <p role="status">Les paramètres de conservation ont été enregistrés.</p>}
  </>
}

function SettingsPanel({ api }: { api: OperationsAPI }) {
  const [attempt, setAttempt] = useState(0)
  const load = useCallback(() => api.getRetention(), [api, attempt])
  const { loading, value, error } = useRemote(load, 'Impossible de charger les paramètres de conservation.')
  return <Panel title="Configuration" intro="Définissez la durée de conservation et la taille maximale du journal de sécurité local.">
    <h3>Conservation du journal</h3>
    <p>Une réduction de ces limites peut supprimer immédiatement et définitivement des événements.
      Si la limite de taille est atteinte, les événements non critiques sont supprimés en priorité, du plus ancien au plus récent.
      Les rapports déjà exportés ne sont pas supprimés par ce réglage.</p>
    {loading && <p role="status">Chargement des paramètres…</p>}
    <ErrorMessage message={error} />
    {error && <button type="button" className="secondary-button" onClick={() => setAttempt(attempt + 1)}>Réessayer</button>}
    {value && <RetentionForm api={api} initial={value} />}
  </Panel>
}

export function OperationsAdmin({ section, api }: OperationsAdminProps) {
  if (section === 'security') return <SecurityPanel api={api} />
  if (section === 'reports') return <ReportsPanel api={api} />
  return <SettingsPanel api={api} />
}

export default OperationsAdmin
