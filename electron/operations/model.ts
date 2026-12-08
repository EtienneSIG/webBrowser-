export const RISKS = {
  information: 'Information',
  attention: 'Attention',
  critical: 'Critique',
} as const;

export const REPORT_CATEGORIES = {
  download: 'Téléchargements',
  executable: 'Fichiers exécutables',
  execution: 'Exécutions',
  install: 'Installations et désinstallations',
  defender: 'Microsoft Defender',
  'browser-change': 'Modifications du navigateur',
  extension: 'Extensions',
  anomaly: 'Anomalies',
} as const;

export type Risk = keyof typeof RISKS;
export type ReportCategory = keyof typeof REPORT_CATEGORIES;

export interface OperationsEvent {
  /** Stable, opaque identifier from the producer; never a path or URL. */
  id: string;
  at: string;
  type: string;
  description: string;
  source: string;
  risk: Risk;
  status: string;
  details?: Record<string, string | number | boolean>;
}

export interface ReportQuery {
  from?: string;
  to?: string;
}

export interface EventQuery extends ReportQuery {
  type?: string;
  risk?: Risk;
  limit?: number;
  offset?: number;
}

export interface EventPage {
  events: OperationsEvent[];
  total: number;
}

export interface RetentionSettings {
  normalDays: number;
  criticalDays: number;
  maxBytes: number;
}

export const MEBIBYTE = 1024 * 1024;
export const MAX_RETENTION_DAYS = 3650;
export const MAX_STORAGE_BYTES = 256 * MEBIBYTE;
export const DEFAULT_RETENTION: Readonly<RetentionSettings> = Object.freeze({
  normalDays: 30,
  criticalDays: 180,
  maxBytes: 25 * MEBIBYTE,
});

export interface ReportSection {
  category: ReportCategory;
  eventIds: string[];
}

export interface Recommendation {
  description: string;
  eventIds: string[];
}

export interface OperationsReport {
  version: 1;
  generatedAt: string;
  period: ReportQuery;
  summary: { total: number; byRisk: Record<Risk, number> };
  sections: ReportSection[];
  timeline: OperationsEvent[];
  recommendations: Recommendation[];
}

export type ReportFormat = 'html' | 'json' | 'pdf';

export interface OperationsAPI {
  listEvents(query?: EventQuery): Promise<EventPage>;
  createReport(query?: ReportQuery): Promise<OperationsReport>;
  exportReport(format: ReportFormat, query?: ReportQuery): Promise<boolean>;
  getRetention(): Promise<RetentionSettings>;
  updateRetention(settings: RetentionSettings): Promise<RetentionSettings>;
}

const statuses: Record<string, string> = {
  observed: 'Observé',
  started: 'Démarré',
  progressing: 'En cours',
  paused: 'En pause',
  completed: 'Terminé',
  cancelled: 'Annulé',
  canceled: 'Annulé',
  interrupted: 'Interrompu',
  failed: 'Échec',
  blocked: 'Bloqué',
  quarantined: 'Mis en quarantaine',
};

const detailLabels: Record<string, string> = {
  bytes: 'Taille (octets)',
  sizeBytes: 'Taille (octets)',
  received: 'Octets reçus',
  receivedBytes: 'Octets reçus',
  total: 'Total (octets)',
  totalBytes: 'Total (octets)',
  exitCode: 'Code de sortie',
  eventId: 'Identifiant source',
  extension: 'Extension',
  fileExtension: 'Extension de fichier',
  mime: 'Type de fichier',
  mimeType: 'Type de fichier',
  domain: 'Domaine du téléchargement',
  sha256: 'Empreinte SHA-256',
  antivirus: 'Analyse antivirus',
  blocked: 'Bloqué',
  quarantined: 'Mis en quarantaine',
  signed: 'Signé',
};

const antivirusLabels: Record<string, string> = {
  'not-scanned': 'Non analysé',
  unknown: 'Résultat inconnu',
  clean: 'Aucune détection signalée',
  detected: 'Détection signalée',
  quarantined: 'Mis en quarantaine',
  unavailable: 'Analyse indisponible',
  error: 'Erreur d’analyse',
  running: 'Analyse en cours',
  pending: 'Analyse en attente',
};

export function statusLabel(status: string): string {
  return Object.hasOwn(statuses, status) ? statuses[status] : status;
}

export function detailLabel(key: string): string {
  return Object.hasOwn(detailLabels, key) ? detailLabels[key] : key;
}

export function detailValue(key: string, value: string | number | boolean): string | number {
  if (typeof value === 'boolean') return value ? 'Oui' : 'Non';
  return key === 'antivirus' && typeof value === 'string' && Object.hasOwn(antivirusLabels, value)
    ? antivirusLabels[value] : value;
}

export function categoryFor(type: string): ReportCategory | undefined {
  const category = type.split('.', 1)[0];
  return Object.hasOwn(REPORT_CATEGORIES, category) ? category as ReportCategory : undefined;
}

export function eventTypeLabel(type: string): string {
  const category = categoryFor(type);
  return category ? REPORT_CATEGORIES[category] : type;
}

export const NO_EVIDENCE = 'Aucun événement consigné dans cette rubrique pour la période sélectionnée.';
export const REPORT_SCOPE = 'Ce rapport décrit uniquement les événements conservés dans le journal local. Il ne couvre pas les activités non observées ou les événements supprimés.';
