import { createHash, randomUUID } from 'node:crypto';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DownloadItem, Session, WebContents } from 'electron';

const watchedExtensions = new Set('exe msi bat cmd ps1 scr com js vbs dll zip rar 7z'.split(' '));
const archiveExtensions = new Set(['zip', 'rar', '7z']);
const retentionMs = 30 * 24 * 60 * 60 * 1000;

export interface DownloadRecord {
  id: string;
  name: string;
  at: string;
  domain: string;
  extension: string;
  mime: string;
  watched: boolean;
  executable: boolean;
  received: number;
  total: number;
  status: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
  sha256: string | null;
  antivirus: 'unavailable';
}

interface StoredDownload extends DownloadRecord { filePath: string | null; completedAt?: string }

function sourceDomain(value: string): string {
  try { return new URL(value).hostname; } catch { return ''; }
}

function filename(value: string) {
  return value.split(/[\\/]/).at(-1)?.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 260) || 'Téléchargement';
}

export function describeDownload(item: Pick<DownloadItem, 'getFilename' | 'getURL' | 'getMimeType' | 'getTotalBytes'>): DownloadRecord {
  const name = filename(item.getFilename());
  const extension = path.extname(name).slice(1).toLowerCase();
  return {
    id: randomUUID(), at: new Date().toISOString(), domain: sourceDomain(item.getURL()),
    name, extension, mime: item.getMimeType().slice(0, 128),
    watched: watchedExtensions.has(extension),
    executable: watchedExtensions.has(extension) && !archiveExtensions.has(extension),
    received: 0, total: item.getTotalBytes(), status: 'progressing', sha256: null,
    antivirus: 'unavailable',
  };
}

export async function hashDownload(file: string, expectedSize: number): Promise<string | null> {
  const handle = await open(file, 'r');
  try {
    const start = await handle.stat();
    if (!start.isFile() || start.size !== expectedSize || start.size > 2 * 1024 ** 3) return null;
    const hash = createHash('sha256');
    for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk);
    const end = await handle.stat();
    if (start.size !== end.size || start.mtimeMs !== end.mtimeMs || start.ctimeMs !== end.ctimeMs) return null;
    return hash.digest('hex');
  } finally { await handle.close(); }
}

export class Downloads {
  private readonly db: DatabaseSync;
  private readonly active = new Map<string, StoredDownload>();
  private closed = false;

  constructor(
    file: string,
    private readonly changed: () => void,
    private readonly finished: (record: DownloadRecord) => void,
    private readonly saved: () => void = () => {},
  ) {
    this.db = new DatabaseSync(file);
    this.db.exec(`CREATE TABLE IF NOT EXISTS downloads(
      id TEXT PRIMARY KEY, at TEXT NOT NULL, data TEXT NOT NULL
    ); CREATE INDEX IF NOT EXISTS downloads_date ON downloads(at);`);
    this.purge();
  }

  attach(session: Session, allowed: (contents: WebContents) => boolean) {
    session.on('will-download', (event, item, contents) => {
      if (!allowed(contents) || this.active.size >= 5) {
        event.preventDefault();
        return;
      }
      const record: StoredDownload = { ...describeDownload(item), filePath: null };
      item.setSaveDialogOptions({ title: 'Enregistrer le téléchargement' });
      this.active.set(record.id, record);
      this.changed();
      item.on('updated', () => {
        record.received = item.getReceivedBytes();
        record.total = item.getTotalBytes();
        this.changed();
      });
      item.once('done', (_event, status) => {
        record.status = status;
        record.received = item.getReceivedBytes();
        record.total = item.getTotalBytes();
        const saved = item.getSavePath();
        record.filePath = status === 'completed' && path.isAbsolute(saved) ? saved : null;
        if (record.filePath) record.completedAt = new Date().toISOString();
        void this.complete(record);
      });
    });
  }

  private async complete(record: StoredDownload) {
    try {
      if (this.closed) return;
      this.persist(record);
      this.active.delete(record.id);
      this.changed();
      if (record.filePath !== null) {
        this.saved();
        try {
          record.sha256 = await hashDownload(record.filePath, record.received);
          if (this.closed) return;
          this.persist(record);
          this.changed();
        } catch (error) {
          console.error('Empreinte du téléchargement indisponible :', (error as NodeJS.ErrnoException).code);
        }
      }
      if (!this.closed) this.finished(this.publicRecord(record));
    } catch (error) {
      console.error('Échec de l’enregistrement du téléchargement :', (error as NodeJS.ErrnoException).code);
      // Keep the visible completed item if persistence failed so an error is not
      // represented as a download that vanished.
      this.changed();
    }
  }

  private persist(record: StoredDownload) {
    this.db.prepare('INSERT OR REPLACE INTO downloads (id, at, data) VALUES (?, ?, ?)').run(record.id, record.at, JSON.stringify(record));
    this.purge();
  }

  private purge() {
    this.db.prepare('DELETE FROM downloads WHERE at < ?').run(new Date(Date.now() - retentionMs).toISOString());
  }

  private publicRecord({ filePath: _filePath, completedAt: _completedAt, ...record }: StoredDownload): DownloadRecord { return record; }

  recentPaths(): { filePath: string; at: string }[] {
    return this.db.prepare(`SELECT json_extract(data, '$.filePath') AS filePath, json_extract(data, '$.completedAt') AS at
      FROM downloads WHERE at >= ? AND json_extract(data, '$.completedAt') IS NOT NULL
      ORDER BY at DESC LIMIT 512`).all(new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString())
      .flatMap(row => typeof row.filePath === 'string' && typeof row.at === 'string' ? [{ filePath: row.filePath, at: row.at }] : []);
  }

  list(): DownloadRecord[] {
    this.purge();
    const saved = this.db.prepare('SELECT data FROM downloads ORDER BY at DESC LIMIT 1000').all();
    return [
      ...[...this.active.values()].reverse().map(record => this.publicRecord(record)),
      ...saved.flatMap(row => {
        const record = JSON.parse(String(row.data)) as StoredDownload;
        return this.active.has(record.id) ? [] : [this.publicRecord(record)];
      }),
    ];
  }

  revealPath(id: string): string {
    const row = this.db.prepare('SELECT data FROM downloads WHERE id = ?').get(id);
    if (!row) throw new Error('Téléchargement introuvable.');
    const record = JSON.parse(String(row.data)) as StoredDownload;
    if (record.status !== 'completed' || !record.filePath || !path.isAbsolute(record.filePath)) {
      throw new Error('Ce fichier n’est pas disponible.');
    }
    return record.filePath;
  }

  close() { this.closed = true; this.db.close(); }
}
