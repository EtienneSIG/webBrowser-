import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { BookmarkNode, BookmarkStore, Folder, Metadata } from './index.js';
import { bookmarkWebAddress, DEFAULT_BOOKMARK_HOME_HEADING, isBookmarkIcon, normalizeUrl } from './management.js';
import type {
  AddBookmarkInput, BookmarkHome, BookmarkPinInput, BookmarkTile, FrequentBookmark, ManagedBookmarkNode, ManagedFolder, UpdateBookmarkInput,
} from './management.js';

interface Row {
  id: string;
  parent_id: string | null;
  position: number;
  type: 'folder' | 'bookmark' | 'separator';
  name: string | null;
  url: string | null;
  metadata: string;
}

type PositionedRow = Pick<Row, 'id' | 'position'>;
type ManagedRow = Omit<Row, 'metadata'> & { is_category: number };

function checkedText(value: unknown, field: string, max: number, allowEmpty = false): string {
  if (typeof value !== 'string' || value.length > max) throw new Error(`Invalid ${field}`);
  const text = value.trim();
  if (!allowEmpty && !text) throw new Error(`Invalid ${field}`);
  return text;
}

function checkedUrl(value: unknown): string {
  const parsed = bookmarkWebAddress(checkedText(value, 'bookmark URL', 8192));
  if (!parsed) throw new Error('Invalid bookmark URL: use HTTP(S) without credentials');
  return parsed.href;
}

function checkIndex(index: number, last: number): void {
  if (!Number.isSafeInteger(index) || index < 0 || index > last) throw new Error('Invalid bookmark position');
}

/** A synchronous, persistent destination for local and imported bookmarks. */
export class SQLiteBookmarkStore implements BookmarkStore {
  readonly rootId = 'root';
  private readonly db: DatabaseSync;
  private inTransaction = false;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    try {
      this.db.exec('PRAGMA foreign_keys = ON');
      this.transaction(() => {
        this.db.exec(`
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
        CREATE TABLE IF NOT EXISTS bookmark_categories (
          node_id TEXT PRIMARY KEY NOT NULL REFERENCES bookmark_nodes(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS bookmark_home_pins (
          id TEXT PRIMARY KEY NOT NULL REFERENCES bookmark_nodes(id) ON DELETE CASCADE,
          position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
          icon TEXT NOT NULL,
          label TEXT
        );
        CREATE TABLE IF NOT EXISTS bookmark_home_settings (
          id INTEGER PRIMARY KEY CHECK(id = 1),
          heading TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS bookmark_usage (
          id TEXT PRIMARY KEY NOT NULL REFERENCES bookmark_nodes(id) ON DELETE CASCADE,
          opens INTEGER NOT NULL CHECK(opens > 0),
          last_opened_at TEXT NOT NULL
        );
        `);
        const root = this.db.prepare("SELECT id FROM bookmark_nodes WHERE id = 'root' AND parent_id IS NULL AND type = 'folder'").get();
        if (!root) throw new Error('Invalid bookmark store root');
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  transaction<T>(operation: () => T): T {
    return this.runTransaction('BEGIN IMMEDIATE', operation);
  }

  private runTransaction<T>(begin: 'BEGIN' | 'BEGIN IMMEDIATE', operation: () => T): T {
    if (this.inTransaction) throw new Error('Nested bookmark transactions are not supported');
    this.db.exec(begin);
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

  listManagedBookmarks(): ManagedFolder {
    const rows = this.db.prepare(`
      SELECT n.id, n.parent_id, n.position, n.type, n.name, n.url, c.node_id IS NOT NULL AS is_category
      FROM bookmark_nodes n LEFT JOIN bookmark_categories c ON c.node_id = n.id
      ORDER BY n.parent_id, n.position
    `).all() as unknown as ManagedRow[];
    const nodes = new Map<string, ManagedBookmarkNode>();
    for (const { id, type, name, url, is_category } of rows) {
      if (type === 'folder') nodes.set(id, { id, type: is_category ? 'category' : 'folder', name: name!, children: [] });
      else if (type === 'bookmark') nodes.set(id, { id, type, name: name!, url: url! });
      else nodes.set(id, { id, type });
    }
    const root = nodes.get(this.rootId);
    if (root?.type !== 'folder') throw new Error('Invalid bookmark store root');
    for (const { id, parent_id } of rows) {
      if (parent_id === null) continue;
      const parent = nodes.get(parent_id);
      if (parent?.type !== 'folder' && parent?.type !== 'category') throw new Error('Invalid bookmark store hierarchy');
      parent.children.push(nodes.get(id)!);
    }
    return root;
  }

  addBookmark(input: AddBookmarkInput): string {
    const { parentId, type } = input;
    if (type !== 'bookmark' && type !== 'folder' && type !== 'category') throw new Error('Invalid bookmark type');
    const name = checkedText(input.name, 'bookmark name', 256);
    if (type !== 'bookmark' && input.url !== undefined) throw new Error('Only bookmarks have URLs');
    const url = type === 'bookmark' ? checkedUrl(input.url) : null;
    return this.transaction(() => {
      const id = this.insert(parentId, type === 'category' ? 'folder' : type, name, url, {});
      if (type === 'category') this.db.prepare('INSERT INTO bookmark_categories (node_id) VALUES (?)').run(id);
      return id;
    });
  }

  savePage(name: string, address: string): { id: string; created: boolean } {
    const url = checkedUrl(address);
    const title = checkedText(name.trim() || url, 'bookmark name', 8192).slice(0, 256);
    const key = normalizeUrl(url);
    return this.transaction(() => {
      const links = this.db.prepare("SELECT id, url FROM bookmark_nodes WHERE type = 'bookmark'").all() as { id: string; url: string }[];
      const existing = links.find(link => normalizeUrl(link.url) === key);
      if (existing) return { id: existing.id, created: false };
      return { id: this.insert(this.rootId, 'bookmark', title, url, {}), created: true };
    });
  }

  updateBookmark(id: string, changes: UpdateBookmarkInput): void {
    this.transaction(() => {
      const node = this.requireNode(id);
      if (node.type === 'separator') throw new Error('Bookmark separators cannot be edited');
      if (node.type !== 'bookmark' && changes.url !== undefined) throw new Error('Only bookmarks have URLs');
      const name = changes.name === undefined ? node.name : checkedText(changes.name, 'bookmark name', 256);
      const url = changes.url === undefined ? node.url : checkedUrl(changes.url);
      this.db.prepare('UPDATE bookmark_nodes SET name = ?, url = ? WHERE id = ?').run(name, url, id);
      if (url !== node.url) this.db.prepare('DELETE FROM bookmark_usage WHERE id = ?').run(id);
    });
  }

  useBookmark(id: string): string {
    return this.transaction(() => {
      const node = this.requireNode(id);
      if (node.type !== 'bookmark') throw new Error('Only links can be opened');
      const url = checkedUrl(node.url);
      this.db.prepare(`
        INSERT INTO bookmark_usage (id, opens, last_opened_at) VALUES (?, 1, ?)
        ON CONFLICT(id) DO UPDATE SET opens = opens + 1, last_opened_at = excluded.last_opened_at
      `).run(id, new Date().toISOString());
      return url;
    });
  }

  getFrequentBookmarks(): FrequentBookmark[] {
    return this.db.prepare(`
      SELECT n.id, n.name, n.url, COALESCE(p.icon, 'auto') AS icon, p.label,
        COALESCE(u.opens, 0) AS opens
      FROM bookmark_nodes n
      LEFT JOIN bookmark_usage u ON u.id = n.id
      LEFT JOIN bookmark_home_pins p ON p.id = n.id
      WHERE n.type = 'bookmark'
      ORDER BY COALESCE(u.opens, 0) DESC, u.last_opened_at DESC, n.rowid
      LIMIT 8
    `).all() as unknown as FrequentBookmark[];
  }

  clearBookmarkUsage(): void { this.db.exec('DELETE FROM bookmark_usage'); }

  moveBookmark(id: string, parentId: string, index?: number): void {
    this.transaction(() => {
      const node = this.requireNode(id);
      const parent = this.db.prepare("SELECT id FROM bookmark_nodes WHERE id = ? AND type = 'folder'").get(parentId);
      if (!parent) throw new Error('Bookmark destination folder does not exist');
      if (node.type === 'folder' && this.db.prepare(`
        WITH RECURSIVE ancestors(id, parent_id) AS (
          SELECT id, parent_id FROM bookmark_nodes WHERE id = ?
          UNION
          SELECT n.id, n.parent_id FROM bookmark_nodes n JOIN ancestors a ON n.id = a.parent_id
        )
        SELECT id FROM ancestors WHERE id = ?
      `).get(parentId, id)) throw new Error('Cannot move a folder into itself or a descendant');

      const sameParent = node.parent_id === parentId;
      const destination = this.siblings(parentId);
      const order = destination.filter(row => row.id !== id).map(row => row.id);
      const target = index === undefined ? order.length : index;
      checkIndex(target, order.length);
      order.splice(target, 0, id);
      if (!sameParent) {
        const position = (destination.at(-1)?.position ?? -1) + 1;
        this.db.prepare('UPDATE bookmark_nodes SET parent_id = ?, position = ? WHERE id = ?').run(parentId, position, id);
        destination.push({ id, position });
        const source = this.siblings(node.parent_id!);
        this.writeOrder('bookmark_nodes', source, source.map(row => row.id));
      }
      this.writeOrder('bookmark_nodes', destination, order);
    });
  }

  deleteBookmark(id: string): void {
    this.transaction(() => {
      const node = this.requireNode(id);
      this.db.prepare(`
        WITH RECURSIVE subtree(id) AS (
          SELECT id FROM bookmark_nodes WHERE id = ?
          UNION
          SELECT n.id FROM bookmark_nodes n JOIN subtree s ON n.parent_id = s.id
        )
        DELETE FROM bookmark_nodes WHERE id IN (SELECT id FROM subtree)
      `).run(id);
      const siblings = this.siblings(node.parent_id!);
      this.writeOrder('bookmark_nodes', siblings, siblings.map(row => row.id));
      const pins = this.pins();
      this.writeOrder('bookmark_home_pins', pins, pins.map(row => row.id));
    });
  }

  getBookmarkHome(): BookmarkHome {
    const read = () => {
      const settings = this.db.prepare('SELECT heading FROM bookmark_home_settings WHERE id = 1').get() as { heading: string } | undefined;
      const tiles = this.db.prepare(`
        SELECT n.id, n.name, n.url, p.icon, p.label
        FROM bookmark_home_pins p JOIN bookmark_nodes n ON p.id = n.id
        ORDER BY p.position
      `).all() as unknown as BookmarkTile[];
      return { heading: settings?.heading ?? DEFAULT_BOOKMARK_HOME_HEADING, tiles };
    };
    return this.inTransaction ? read() : this.runTransaction('BEGIN', read);
  }

  setBookmarkPin(id: string, pin: BookmarkPinInput | null): void {
    this.transaction(() => {
      const node = this.requireNode(id);
      if (node.type !== 'bookmark') throw new Error('Only links can be pinned to the home page');
      if (pin === null) {
        this.db.prepare('DELETE FROM bookmark_home_pins WHERE id = ?').run(id);
        const pins = this.pins();
        this.writeOrder('bookmark_home_pins', pins, pins.map(row => row.id));
        return;
      }
      if (typeof pin !== 'object' || Array.isArray(pin)) throw new Error('Invalid bookmark pin');
      if (!bookmarkWebAddress(node.url!)) throw new Error('Invalid bookmark URL');
      const existing = this.db.prepare('SELECT icon, label FROM bookmark_home_pins WHERE id = ?').get(id) as Pick<BookmarkTile, 'icon' | 'label'> | undefined;
      const icon = pin.icon === undefined ? (existing?.icon ?? 'auto') : pin.icon;
      if (!isBookmarkIcon(icon)) throw new Error('Invalid bookmark icon');
      const label = pin.label === undefined ? (existing?.label ?? null)
        : pin.label === null ? null : checkedText(pin.label, 'tile label', 120, true) || null;
      if (existing) {
        this.db.prepare('UPDATE bookmark_home_pins SET icon = ?, label = ? WHERE id = ?').run(icon, label, id);
      } else {
        this.db.prepare(`
          INSERT INTO bookmark_home_pins (id, position, icon, label)
          VALUES (?, (SELECT COALESCE(MAX(position) + 1, 0) FROM bookmark_home_pins), ?, ?)
        `).run(id, icon, label);
      }
    });
  }

  moveBookmarkPin(id: string, index: number): void {
    this.transaction(() => {
      const pins = this.pins();
      const order = pins.map(row => row.id);
      const from = order.indexOf(id);
      if (from === -1) throw new Error('Bookmark is not pinned');
      checkIndex(index, order.length - 1);
      order.splice(from, 1);
      order.splice(index, 0, id);
      this.writeOrder('bookmark_home_pins', pins, order);
    });
  }

  setBookmarkHomeHeading(heading: string): void {
    const text = checkedText(heading, 'home heading', 120, true) || DEFAULT_BOOKMARK_HOME_HEADING;
    this.db.prepare(`
      INSERT INTO bookmark_home_settings (id, heading) VALUES (1, ?)
      ON CONFLICT(id) DO UPDATE SET heading = excluded.heading
    `).run(text);
  }

  close(): void { this.db.close(); }

  private requireNode(id: string): Pick<Row, 'parent_id' | 'type' | 'name' | 'url'> {
    if (id === this.rootId) throw new Error('Cannot change the bookmark root');
    const row = this.db.prepare('SELECT parent_id, type, name, url FROM bookmark_nodes WHERE id = ?').get(id);
    if (!row) throw new Error('Bookmark does not exist');
    return row as Pick<Row, 'parent_id' | 'type' | 'name' | 'url'>;
  }

  private siblings(parentId: string): PositionedRow[] {
    return this.db.prepare('SELECT id, position FROM bookmark_nodes WHERE parent_id = ? ORDER BY position').all(parentId) as PositionedRow[];
  }

  private pins(): PositionedRow[] {
    return this.db.prepare('SELECT id, position FROM bookmark_home_pins ORDER BY position').all() as PositionedRow[];
  }

  private writeOrder(table: 'bookmark_nodes' | 'bookmark_home_pins', rows: PositionedRow[], order: string[]): void {
    const positions = new Map(rows.map(({ id, position }) => [id, position]));
    const changed = order.map((id, position) => ({ id, position })).filter(({ id, position }) => positions.get(id) !== position);
    if (!changed.length) return;
    const update = this.db.prepare(`UPDATE ${table} SET position = ? WHERE id = ?`);
    // Park changed rows above all old and final positions before assigning the final order.
    let temporary = Math.max((rows.at(-1)?.position ?? -1) + 1, order.length);
    for (const { id } of changed) update.run(temporary++, id);
    for (const { id, position } of changed) update.run(position, id);
  }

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
