import { DatabaseSync } from 'node:sqlite';

export interface Visit {
  id: number;
  title: string;
  url: string;
  at: string;
}

export class History {
  private readonly db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(`CREATE TABLE IF NOT EXISTS visits(
      id INTEGER PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL, at TEXT NOT NULL
    )`);
  }

  record(value: string, title: string) {
    if (value.length > 8192) return;
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
    url.hash = '';
    url.search = '';
    const at = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT INTO visits (title, url, at) VALUES (?, ?, ?)').run(title.slice(0, 500), url.href, at);
      this.db.exec('DELETE FROM visits WHERE id <= (SELECT MAX(id) - 5000 FROM visits)');
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  list(): Visit[] {
    return this.db.prepare('SELECT id, title, url, at FROM visits ORDER BY id DESC LIMIT 500').all() as unknown as Visit[];
  }

  clear() { this.db.exec('DELETE FROM visits'); }
  close() { this.db.close(); }
}
