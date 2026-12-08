import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  DEFAULT_RETENTION, type EventPage, type EventQuery, type OperationsEvent, type OperationsReport,
  type ReportQuery, type RetentionSettings, type Risk,
} from './model.js';
import { buildReport } from './report.js';
import { cleanEvent, cleanRetention, eventRisk, eventType, integer, object, queryPeriod } from './validation.js';

const DAY_MS = 86_400_000;
const DEFAULT_PAGE_SIZE = 100;
const MAX_PAGE_SIZE = 500;

interface EventRow {
  id: string;
  at: string;
  type: string;
  description: string;
  source: string;
  risk: Risk;
  status: string;
  details: string | null;
}

function eventFromRow(row: EventRow): OperationsEvent {
  const { details, ...event } = row;
  return { ...event, ...(details !== null && { details: JSON.parse(details) as OperationsEvent['details'] }) };
}

function filters(query: ReportQuery & Pick<EventQuery, 'type' | 'risk'>): [string, SQLInputValue[]] {
  const clauses: string[] = [];
  const args: SQLInputValue[] = [];
  if (query.from) {
    clauses.push('at >= ?');
    args.push(query.from);
  }
  if (query.to) {
    clauses.push('at <= ?');
    args.push(query.to);
  }
  if (query.type) {
    clauses.push('(type = ? OR (type >= ? AND type < ?))');
    args.push(query.type, `${query.type}.`, `${query.type}/`);
  }
  if (query.risk) {
    clauses.push('risk = ?');
    args.push(query.risk);
  }
  return [clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', args];
}

/** Local journal. Producers must pass opaque IDs, fixed/scrubbed text and no navigation history or secrets. */
export class OperationsStore {
  private readonly db: DatabaseSync;
  private readonly pageSize: number;

  constructor(file: string, private readonly now: () => Date = () => new Date()) {
    this.db = new DatabaseSync(file);
    try {
      this.db.exec('PRAGMA busy_timeout = 3000; PRAGMA auto_vacuum = FULL; PRAGMA secure_delete = ON;');
      this.pageSize = Number(this.db.prepare('PRAGMA page_size').get()?.page_size);
      this.transaction(() => {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS operations_events (
            id TEXT PRIMARY KEY NOT NULL,
            at TEXT NOT NULL,
            type TEXT NOT NULL,
            description TEXT NOT NULL,
            source TEXT NOT NULL,
            risk TEXT NOT NULL CHECK (risk IN ('information', 'attention', 'critical')),
            status TEXT NOT NULL,
            details TEXT
          ) STRICT;
          CREATE INDEX IF NOT EXISTS operations_events_date ON operations_events (at DESC, id DESC);
          CREATE INDEX IF NOT EXISTS operations_events_type_date ON operations_events (type, at DESC, id DESC);
          CREATE INDEX IF NOT EXISTS operations_events_retention ON operations_events ((risk = 'critical'), at, id);
          CREATE TABLE IF NOT EXISTS operations_retention (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            normal_days INTEGER NOT NULL,
            critical_days INTEGER NOT NULL,
            max_bytes INTEGER NOT NULL
          ) STRICT;
        `);
        this.db.prepare('INSERT OR IGNORE INTO operations_retention VALUES (1, ?, ?, ?)')
          .run(DEFAULT_RETENTION.normalDays, DEFAULT_RETENTION.criticalDays, DEFAULT_RETENTION.maxBytes);
        this.pruneWithin(this.now(), this.getRetention());
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* SQLite may have already rolled back on error. */ }
      throw error;
    }
  }

  getRetention(): RetentionSettings {
    const row = this.db.prepare(`
      SELECT normal_days AS normalDays, critical_days AS criticalDays, max_bytes AS maxBytes
      FROM operations_retention WHERE singleton = 1
    `).get();
    return cleanRetention(row);
  }

  updateRetention(settings: RetentionSettings): RetentionSettings {
    const updated = cleanRetention(settings);
    return this.transaction(() => {
      this.db.prepare('UPDATE operations_retention SET normal_days = ?, critical_days = ?, max_bytes = ? WHERE singleton = 1')
        .run(updated.normalDays, updated.criticalDays, updated.maxBytes);
      this.pruneWithin(this.now(), updated);
      return updated;
    });
  }

  private cutoff(now: Date, days: number): string {
    return new Date(now.getTime() - days * DAY_MS).toISOString();
  }

  private pruneWithin(now: Date, settings: RetentionSettings): void {
    const expire = this.db.prepare("DELETE FROM operations_events WHERE (risk = 'critical') = ? AND at < ?");
    expire.run(0, this.cutoff(now, settings.normalDays));
    expire.run(1, this.cutoff(now, settings.criticalDays));

    // FULL auto-vacuum truncates free pages on commit. The cap covers the committed SQLite file, not its transient rollback journal.
    const pages = this.db.prepare('PRAGMA page_count');
    const free = this.db.prepare('PRAGMA freelist_count');
    const maxPages = Math.floor(settings.maxBytes / this.pageSize);
    const removeOldest = this.db.prepare(`
      DELETE FROM operations_events WHERE id IN (
        SELECT id FROM operations_events ORDER BY (risk = 'critical'), at, id LIMIT ?
      )
    `);
    for (;;) {
      const excess = Number(pages.get()?.page_count) - Number(free.get()?.freelist_count) - maxPages;
      if (excess <= 0) break;
      const removed = removeOldest.run(Math.min(256, Math.max(1, excess * 4))).changes;
      if (removed === 0) throw new Error('La taille maximale du journal ne peut pas être respectée.');
    }
  }

  prune(): void {
    this.transaction(() => this.pruneWithin(this.now(), this.getRetention()));
  }

  recordEvent(event: OperationsEvent): boolean {
    return this.recordEvents([event]) === 1;
  }

  recordEvents(events: readonly OperationsEvent[]): number {
    const cleaned = events.map(cleanEvent);
    return this.transaction(() => {
      const settings = this.getRetention();
      const now = this.now();
      const normalCutoff = this.cutoff(now, settings.normalDays);
      const criticalCutoff = this.cutoff(now, settings.criticalDays);
      const insert = this.db.prepare(`
        INSERT INTO operations_events (id, at, type, description, source, risk, status, details)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING
      `);
      const added: string[] = [];
      for (const event of cleaned) {
        if (event.at < (event.risk === 'critical' ? criticalCutoff : normalCutoff)) continue;
        const result = insert.run(event.id, event.at, event.type, event.description, event.source, event.risk,
          event.status, event.details ? JSON.stringify(event.details) : null);
        if (result.changes) added.push(event.id);
      }
      this.pruneWithin(now, settings);
      const exists = this.db.prepare('SELECT 1 FROM operations_events WHERE id = ?');
      return added.reduce((count, id) => count + Number(Boolean(exists.get(id))), 0);
    });
  }

  listEvents(query: EventQuery = {}): EventPage {
    const input = object(query);
    const period = queryPeriod(input);
    const type = input.type === undefined ? undefined : eventType(input.type);
    const risk = input.risk === undefined ? undefined : eventRisk(input.risk);
    const limit = input.limit === undefined ? DEFAULT_PAGE_SIZE :
      integer(input.limit, 1, MAX_PAGE_SIZE, 'Nombre d’événements par page invalide.');
    const offset = input.offset === undefined ? 0 :
      integer(input.offset, 0, Number.MAX_SAFE_INTEGER, 'Position dans le journal invalide.');
    const [where, args] = filters({ ...period, type, risk });
    return this.transaction(() => {
      this.pruneWithin(this.now(), this.getRetention());
      const total = Number(this.db.prepare(`SELECT COUNT(*) AS total FROM operations_events ${where}`).get(...args)?.total);
      const rows = this.db.prepare(`SELECT * FROM operations_events ${where} ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`)
        .all(...args, limit, offset) as unknown as EventRow[];
      return { total, events: rows.map(eventFromRow) };
    });
  }

  createReport(query: ReportQuery = {}): OperationsReport {
    const period = queryPeriod(object(query));
    const [where, args] = filters(period);
    const now = this.now();
    const events = this.transaction(() => {
      this.pruneWithin(now, this.getRetention());
      return this.db.prepare(`SELECT * FROM operations_events ${where} ORDER BY at, id`)
        .all(...args) as unknown as EventRow[];
    });
    return buildReport(events.map(eventFromRow), period, now.toISOString());
  }
}
