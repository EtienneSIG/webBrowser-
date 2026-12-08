import {
  MAX_RETENTION_DAYS, MAX_STORAGE_BYTES, MEBIBYTE, RISKS,
  type OperationsEvent, type ReportQuery, type RetentionSettings, type Risk,
} from './model.js';

const TYPE = /^[a-z][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)*$/;
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const ISO_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

export function utcTimestamp(value: unknown): string {
  const match = typeof value === 'string' && ISO_TIMESTAMP.exec(value);
  if (!match) throw new Error('La date doit être au format ISO avec un fuseau horaire.');
  const [, year, month, day, hour, minute, second, zone] = match;
  const y = Number(year);
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const date = new Date(value as string);
  if (Number(day) < 1 || Number(day) > (monthDays[Number(month) - 1] ?? 0) ||
      Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59 ||
      (zone !== 'Z' && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4)) > 59)) ||
      !Number.isFinite(date.getTime()) || date.getUTCFullYear() < 0 || date.getUTCFullYear() > 9999) {
    throw new Error('La date indiquée est invalide.');
  }
  return date.toISOString();
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Paramètres invalides.');
  return value as Record<string, unknown>;
}

export function queryPeriod(value: Record<string, unknown>): ReportQuery {
  const from = value.from === undefined ? undefined : utcTimestamp(value.from);
  const to = value.to === undefined ? undefined : utcTimestamp(value.to);
  if (from && to && from > to) throw new Error('La date de début doit précéder la date de fin.');
  return { ...(from && { from }), ...(to && { to }) };
}

export function eventType(value: unknown): string {
  if (typeof value !== 'string' || value.length > 64 || !TYPE.test(value)) {
    throw new Error('Type d’événement invalide.');
  }
  return value;
}

export function eventRisk(value: unknown): Risk {
  if (typeof value !== 'string' || !Object.hasOwn(RISKS, value)) throw new Error('Niveau de risque invalide.');
  return value as Risk;
}

function scrubText(value: unknown, limit: number): string {
  if (typeof value !== 'string' || value.length > 4096) throw new Error('Texte d’événement invalide.');
  const result = value
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g, ' ')
    .replace(/\b(?:authorization|cookie|password|passwd|mot\s+de\s+passe|token|secret|api[-_ ]?key)\s*[:=]\s*(?:"[^"]*"|'[^']*'|(?:Bearer\s+)?[^\s,;]+)/gi, '[donnée masquée]')
    .replace(/\bBearer\s+[a-z0-9._~+/-]+=*/gi, '[donnée masquée]')
    .replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|(?:file|mailto|data):|www\.)[^\s<>"']+|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '[adresse masquée]')
    .replace(/\b[A-Za-z]:[\\/][^\r\n<>"|]*|\\\\[^\r\n<>"|]*|(^|[\s("'=])\/[^\r\n<>"|]*/g, '$1[chemin masqué]')
    .trim();
  if (!result) throw new Error('Texte d’événement manquant.');
  return [...result].slice(0, limit).join('');
}

function safeDetails(value: unknown): OperationsEvent['details'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const input = value as Record<string, unknown>;
  const details: NonNullable<OperationsEvent['details']> = {};
  for (const key of ['bytes', 'sizeBytes', 'received', 'receivedBytes', 'total', 'totalBytes', 'exitCode', 'eventId']) {
    const detail = input[key];
    if (typeof detail === 'number' && Number.isSafeInteger(detail) && (key === 'exitCode' || detail >= 0)) {
      details[key] = detail;
    }
  }
  for (const key of ['blocked', 'quarantined', 'signed']) {
    if (typeof input[key] === 'boolean') details[key] = input[key];
  }
  for (const key of ['extension', 'fileExtension']) {
    const detail = input[key];
    if (typeof detail === 'string' && /^\.?[a-z0-9]{1,16}$/i.test(detail)) details[key] = detail.toLowerCase();
  }
  for (const key of ['mime', 'mimeType']) {
    const detail = input[key];
    if (typeof detail === 'string' && /^[\w.+-]{1,48}\/[\w.+-]{1,64}$/.test(detail)) details[key] = detail.toLowerCase();
  }
  if (typeof input.domain === 'string' && input.domain.length <= 253 &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(input.domain)) {
    details.domain = input.domain.toLowerCase();
  }
  if (typeof input.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(input.sha256)) {
    details.sha256 = input.sha256.toLowerCase();
  }
  if (typeof input.antivirus === 'string' &&
      /^(not-scanned|unknown|clean|detected|quarantined|unavailable|error|running|pending)$/.test(input.antivirus)) {
    details.antivirus = input.antivirus;
  }
  return Object.keys(details).length ? details : undefined;
}

export function cleanEvent(value: unknown): OperationsEvent {
  const event = object(value);
  if (typeof event.id !== 'string' || !IDENTIFIER.test(event.id)) {
    throw new Error('Identifiant d’événement invalide.');
  }
  const details = safeDetails(event.details);
  return {
    id: event.id,
    at: utcTimestamp(event.at),
    type: eventType(event.type),
    description: scrubText(event.description, 320),
    source: scrubText(event.source, 80),
    risk: eventRisk(event.risk),
    status: scrubText(event.status, 64),
    ...(details && { details }),
  };
}

export function integer(value: unknown, min: number, max: number, message: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw new Error(message);
  return value;
}

export function cleanRetention(value: unknown): RetentionSettings {
  const settings = object(value);
  const normalDays = integer(settings.normalDays, 1, MAX_RETENTION_DAYS, 'La durée de conservation ordinaire est invalide.');
  const criticalDays = integer(settings.criticalDays, normalDays, MAX_RETENTION_DAYS, 'La durée de conservation critique doit être au moins égale à la durée ordinaire.');
  const maxBytes = integer(settings.maxBytes, MEBIBYTE, MAX_STORAGE_BYTES, 'La taille maximale du journal est invalide.');
  return { normalDays, criticalDays, maxBytes };
}
