import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { BookmarkNode, BookmarkStore, Folder, Metadata } from './index.js';

interface Row {
  id: string;
  parent_id: string | null;
  position: number;
  type: 'folder' | 'bookmark' | 'separator';
  name: string | null;
  url: string | null;
  metadata: string;
}

/** A synchronous, persistent destination for bookmark imports. */
export class SQLiteBookmarkStore implements BookmarkStore {
  readonly rootId = 'root';
  private readonly db: DatabaseSync;
  private inTransaction = false;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    try {
      this.db.exec(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS bookmark_nodes (
          id TEXT PRIMARY KEY NOT NULL,
          parent_id TEXT REFERENCES bookmark_nodes(id),
          position INTEGER NOT NULL CHECK(position >= 0),
          type TEXT NOT NULL CHECK(type IN ('folder', 'bookmark', 'separator')),
          name TEXT,
          url TEXT,
          metadata TEXT NOT NULL,
          CHECK((id = 'root' AND parent_id IS NULL AND type = 'folder') OR (id <> 'root' AND parent_id IS NOT NULL)),
          CHECK((type = 'folder' AND name IS NOT NULL AND url IS NULL) OR
                (type = 'bookmark' AND name IS NOT NULL AND url IS NOT NULL) OR
                (type = 'separator' AND name IS NULL AND url IS NULL)),
          UNIQUE(parent_id, position)
        );
        INSERT OR IGNORE INTO bookmark_nodes (id, parent_id, position, type, name, url, metadata)
          VALUES ('root', NULL, 0, 'folder', '', NULL, '{}');
      `);
      const root = this.db.prepare("SELECT id FROM bookmark_nodes WHERE id = 'root' AND parent_id IS NULL AND type = 'folder'").get();
      if (!root) throw new Error('Invalid bookmark store root');
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  transaction<T>(operation: () => T): T {
    if (this.inTransaction) throw new Error('Nested bookmark transactions are not supported');
    this.db.exec('BEGIN IMMEDIATE');
    this.inTransaction = true;
    try {
      const result = operation();
      if (result !== null && (typeof result === 'object' || typeof result === 'function') && typeof (result as { then?: unknown }).then === 'function') {
        throw new Error('Bookmark transactions must be synchronous');
      }
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* Preserve the original failure. */ }
      throw error;
    } finally {
      this.inTransaction = false;
    }
  }

  listUrls(): string[] {
    return (this.db.prepare("SELECT url FROM bookmark_nodes WHERE type = 'bookmark' ORDER BY rowid").all() as { url: string }[]).map(row => row.url);
  }

  listBookmarks(): Folder {
    const rows = this.db.prepare('SELECT id, parent_id, position, type, name, url, metadata FROM bookmark_nodes ORDER BY parent_id, position').all() as unknown as Row[];
    const folders = new Map<string, Folder>();
    const nodes = new Map<string, BookmarkNode>();
    for (const row of rows) {
      const metadata = JSON.parse(row.metadata) as Metadata;
      let node: BookmarkNode;
      if (row.type === 'folder') {
        node = { type: 'folder', id: row.id, name: row.name!, metadata, children: [] };
        folders.set(row.id, node);
      } else if (row.type === 'bookmark') {
        node = { type: 'bookmark', id: row.id, name: row.name!, url: row.url!, metadata };
      } else {
        node = { type: 'separator', id: row.id, metadata };
      }
      nodes.set(row.id, node);
    }
    const root = folders.get(this.rootId);
    if (!root) throw new Error('Invalid bookmark store root');
    for (const row of rows) {
      if (row.parent_id === null) continue;
      const parent = folders.get(row.parent_id);
      const node = nodes.get(row.id);
      if (!parent || !node) throw new Error('Invalid bookmark store hierarchy');
      parent.children.push(node);
    }
    return root;
  }

  createFolder(parentId: string, name: string, metadata: Metadata): string {
    return this.insert(parentId, 'folder', name, null, metadata);
  }

  createBookmark(parentId: string, name: string, url: string, metadata: Metadata): void {
    this.insert(parentId, 'bookmark', name, url, metadata);
  }

  createSeparator(parentId: string, metadata: Metadata): void {
    this.insert(parentId, 'separator', null, null, metadata);
  }

  close(): void { this.db.close(); }

  private insert(parentId: string, type: Row['type'], name: string | null, url: string | null, metadata: Metadata): string {
    const id = randomUUID();
    const result = this.db.prepare(`
      INSERT INTO bookmark_nodes (id, parent_id, position, type, name, url, metadata)
      SELECT ?, parent.id, COALESCE((SELECT MAX(position) + 1 FROM bookmark_nodes WHERE parent_id = parent.id), 0), ?, ?, ?, ?
      FROM bookmark_nodes parent WHERE parent.id = ? AND parent.type = 'folder'
    `).run(id, type, name, url, JSON.stringify(metadata), parentId);
    if (result.changes !== 1) throw new Error('Bookmark destination folder does not exist');
    return id;
  }
}
