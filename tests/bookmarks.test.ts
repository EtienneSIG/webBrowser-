import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { closeSync, existsSync, ftruncateSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { parseChromium, parseBookmarkHtml, readBookmarkHtml, readProfile, readFirefox, previewImport, importBookmarks, normalizeUrl, discoverProfiles, type BookmarkStore, type Folder } from '../electron/bookmarks/index.js';
import { SQLiteBookmarkStore } from '../electron/bookmarks/store.js';

const chrome = JSON.stringify({ roots: { bookmark_bar: { type: 'folder', name: 'Bar', date_added: '12', meta_info: { tag: 'x' }, children: [
  { type: 'url', name: 'First', url: 'https://EXAMPLE.com:443/a#part', date_added: '3' },
  { type: 'folder', name: 'Nested', children: [ { type: 'url', name: 'Second', url: 'https://example.com/a' }, { type: 'url', name: 'Bad', url: 'javascript:alert(1)' } ] }
] } } });

function allFolders(tree: Folder): string[] {
  return [tree.id, ...tree.children.flatMap(n => n.type === 'folder' ? allFolders(n) : [])];
}
function store(initial: string[] = [], fail = false): BookmarkStore & { records: string[] } {
  const records = [...initial];
  return {
    records,
    transaction(fn) { const before = [...records]; try { return fn(); } catch (e) { records.splice(0, records.length, ...before); throw e; } },
    listUrls: () => records.filter(value => normalizeUrl(value) !== null),
    createFolder(parent, name) { records.push(`folder:${parent}:${name}`); return name; },
    createBookmark(_parent, name, url) { records.push(url); if (fail && name === 'Second') throw new Error('injected failure'); },
    createSeparator(parent) { records.push(`separator:${parent}`); },
  };
}

test('Chromium tree, metadata, normalized preview and all duplicate strategies', () => {
  const tree = parseChromium(chrome); const bar = tree.children[0]; assert.equal(bar.type, 'folder');
  if (bar.type !== 'folder') return;
  assert.equal(bar.name, 'Bar'); assert.deepEqual(bar.metadata.meta_info, Object.assign(Object.create(null), { tag: 'x' }));
  const options = { selectedFolderIds: allFolders(tree), strategy: 'skip' as const };
  const preview = previewImport(tree, [], options);
  assert.deepEqual(preview.counts, { selected: 3, invalid: 1, duplicates: 1, importing: 1 });
  assert.equal(preview.items[1].duplicateBatch, true);
  assert.equal(normalizeUrl('https://EXAMPLE.com:443/a#x'), 'https://example.com/a');
  assert.equal(normalizeUrl('file:///x'), null);
  assert.equal(normalizeUrl('https://user:password@example.com/'), null);
  assert.equal(normalizeUrl('https://user@example.com/'), null);
  assert.equal(normalizeUrl('https://:password@example.com/'), null);
  for (const [strategy, expected] of [['skip', 1], ['new', 2], ['all', 2]] as const) {
    const db = store(); const result = importBookmarks(db, 'destination', tree, { ...options, strategy });
    assert.equal(result.importedBookmarks, expected);
    assert.equal(result.skippedBookmarks, 3 - expected);
    assert.equal(result.invalid, 1);
    assert.equal(result.duplicatesSkipped, 2 - expected);
    assert.deepEqual(db.records.slice(0, 2), ['folder:destination:Bar', 'https://EXAMPLE.com:443/a#part']);
  }
  for (const [strategy, expected] of [['skip', 0], ['new', 0], ['all', 2]] as const) {
    const db = store(['https://example.com/a']);
    assert.equal(importBookmarks(db, 'd', tree, { ...options, strategy }).importedBookmarks, expected);
  }
});

test('folder selection is explicit and preserves ancestors, separators and order', () => {
  const html = '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3 ADD_DATE="123">Folder &amp; one</H3><DL><p><DT><A HREF="https://one.test" ADD_DATE="42">One</A><DT><HR><DT><H3>Child</H3><DL><p><DT><A HREF="https://two.test">Two</A></DL></DL><DT><A HREF="https://root.test">Root</A></DL>';
  const tree = parseBookmarkHtml(html); const parent = tree.children[0]; assert.equal(parent.type, 'folder');
  if (parent.type !== 'folder') return;
  assert.equal(parent.name, 'Folder & one'); assert.equal(parent.metadata.add_date, '123');
  assert.deepEqual(parent.children.map(n => n.type), ['bookmark', 'separator', 'folder']);
  const child = parent.children[2]; assert.equal(child.type, 'folder'); if (child.type !== 'folder') return;
  const db = store(); const result = importBookmarks(db, 'd', tree, { selectedFolderIds: [child.id, 'root'], strategy: 'all' });
  assert.deepEqual(db.records, ['folder:d:Folder & one', 'folder:Folder & one:Child', 'https://two.test', 'https://root.test']);
  assert.equal(result.importedFolders, 2); assert.equal(result.importedSeparators, 0);
  const db2 = store(); importBookmarks(db2, 'd', tree, { selectedFolderIds: [parent.id], strategy: 'all' });
  assert.deepEqual(db2.records, ['folder:d:Folder & one', 'https://one.test', 'separator:Folder & one']);
  assert.throws(() => previewImport(tree, [], { selectedFolderIds: ['missing'], strategy: 'all' }), /Unknown selected folder/);
});

test('malformed files and invalid URLs fail safely', () => {
  assert.throws(() => parseChromium('{'));
  assert.throws(() => parseChromium('{"roots":{"x":{"type":"folder"}}}'), /Malformed/);
  assert.throws(() => parseBookmarkHtml('<html>no bookmarks</html>'), /Not a bookmark/);
  assert.throws(() => parseBookmarkHtml('<dl><dt><a href="https://example.test">Not an export</a></dl>'), /Not a bookmark/);
  const parsed = parseBookmarkHtml('<!DOCTYPE NETSCAPE-Bookmark-file-1><script>globalThis.bookmarkExecuted = true</script><DL><DT><A HREF="https://user:pass@example.com">Credentials</A></DL>');
  assert.equal((globalThis as Record<string, unknown>).bookmarkExecuted, undefined);
  const invalid = previewImport(parsed, [], { selectedFolderIds: ['root'], strategy: 'all' });
  assert.equal(invalid.counts.invalid, 1);
  assert.equal(importBookmarks(store(), 'd', parsed, { selectedFolderIds: ['root'], strategy: 'all' }).invalid, 1);
  const file = `.bookmark-html-${randomUUID()}.html`;
  try { writeFileSync(file, '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="no-url">Invalid</A></DL>');
    const tree = readBookmarkHtml(file); const preview = previewImport(tree, [], { selectedFolderIds: ['root'], strategy: 'all' });
    assert.equal(preview.counts.invalid, 1); assert.equal(preview.counts.importing, 0);
  } finally { unlinkSync(file); }
});

test('profile file limits and repeat imports', () => {
  const file = `.bookmark-chromium-${randomUUID()}.json`;
  try {
    writeFileSync(file, chrome);
    const tree = readProfile({ browser: 'chrome', name: 'Default', format: 'chromium', path: file });
    const db = store(); const options = { selectedFolderIds: allFolders(tree), strategy: 'skip' as const };
    assert.equal(importBookmarks(db, 'd', tree, options).importedBookmarks, 1);
    assert.equal(importBookmarks(db, 'd', tree, options).importedBookmarks, 0);
    const fd = openSync(file, 'w'); try { ftruncateSync(fd, 64 * 1024 * 1024 + 1); } finally { closeSync(fd); }
    assert.throws(() => readProfile({ browser: 'edge', name: 'Default', format: 'chromium', path: file }), /size limit/);
  } finally { unlinkSync(file); }
});

test('transaction rolls back folders and bookmarks on a store failure', () => {
  const tree = parseChromium(chrome); const db = store(['https://old.test'], true);
  assert.throws(() => importBookmarks(db, 'd', tree, { selectedFolderIds: allFolders(tree), strategy: 'all' }), /injected failure/);
  assert.deepEqual(db.records, ['https://old.test']);
});

test('Firefox reads a WAL snapshot without modifying source, including folders and separators', () => {
  const path = `.bookmark-firefox-${randomUUID()}.sqlite`;
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;
      CREATE TABLE moz_places (id INTEGER PRIMARY KEY, url TEXT);
      CREATE TABLE moz_bookmarks (id INTEGER PRIMARY KEY, parent INTEGER, position INTEGER, type INTEGER, title TEXT, dateAdded INTEGER, lastModified INTEGER, guid TEXT, fk INTEGER);
      INSERT INTO moz_places VALUES (1, 'https://firefox.test');
      INSERT INTO moz_bookmarks VALUES (1,0,0,2,'root',1,2,'r',NULL),(2,1,0,2,'Menu',3,4,'m',NULL),(3,2,0,1,'Page',5,6,'p',1),(4,2,1,3,NULL,7,8,'s',NULL);`);
    assert.ok(existsSync(`${path}-wal`));
    const before = readFileSync(path); const wal = readFileSync(`${path}-wal`);
    const tree = readFirefox(path, '.'); const menu = tree.children[0];
    assert.equal(menu.type, 'folder'); if (menu.type !== 'folder') return;
    assert.equal(menu.name, 'Menu'); assert.deepEqual(menu.children.map(n => n.type), ['bookmark', 'separator']);
    assert.equal(menu.children[0].metadata.guid, 'p');
    assert.deepEqual(readFileSync(path), before); assert.deepEqual(readFileSync(`${path}-wal`), wal);
  } finally { db.close(); for (const p of [path, `${path}-wal`, `${path}-shm`]) if (existsSync(p)) unlinkSync(p); }
});

test('SQLite store persists order, metadata and repeat-import duplicate decisions', () => {
  const path = `.bookmark-store-${randomUUID()}.sqlite`;
  let db = new SQLiteBookmarkStore(path);
  try {
    const tree = parseBookmarkHtml('<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><H3 ADD_DATE="123">Folder</H3><DL><DT><A HREF="https://one.test/a#x" ADD_DATE="4">One</A><DT><HR><DT><A HREF="https://two.test">Two</A></DL></DL>');
    const options = { selectedFolderIds: allFolders(tree), strategy: 'skip' as const };
    assert.deepEqual(importBookmarks(db, db.rootId, tree, options), { importedBookmarks: 2, importedFolders: 1, importedSeparators: 1, skippedBookmarks: 0, invalid: 0, duplicatesSkipped: 0 });
    const first = db.listBookmarks(); const folder = first.children[0];
    assert.equal(folder.type, 'folder'); if (folder.type !== 'folder') return;
    assert.equal(folder.metadata.add_date, '123');
    assert.deepEqual(folder.children.map(item => item.type), ['bookmark', 'separator', 'bookmark']);
    assert.equal(folder.children[0].metadata.add_date, '4');
    const folderId = folder.id;
    db.close(); db = new SQLiteBookmarkStore(path);
    assert.equal(db.listBookmarks().children[0].id, folderId);
    assert.deepEqual(db.listUrls(), ['https://one.test/a#x', 'https://two.test']);
    assert.deepEqual(importBookmarks(db, db.rootId, tree, options), { importedBookmarks: 0, importedFolders: 1, importedSeparators: 1, skippedBookmarks: 2, invalid: 0, duplicatesSkipped: 2 });
    const changed = parseChromium(chrome);
    const changedOptions = { selectedFolderIds: allFolders(changed), strategy: 'skip' as const };
    assert.equal(previewImport(changed, db.listUrls(), changedOptions).counts.importing, 1);
    db.createBookmark(db.rootId, 'Changed after preview', 'https://example.com/a', {});
    const summary = importBookmarks(db, db.rootId, changed, changedOptions);
    assert.equal(summary.importedBookmarks, 0);
    assert.equal(summary.skippedBookmarks, 3);
    assert.equal(summary.invalid, 1);
    assert.equal(summary.duplicatesSkipped, 2);
    assert.throws(() => db.createFolder('missing', 'bad', {}), /destination folder/);
    const bookmark = folder.children[0];
    assert.throws(() => db.createSeparator(bookmark.id, {}), /destination folder/);
    assert.throws(() => db.transaction(() => db.transaction(() => {})), /Nested/);
  } finally { db.close(); for (const p of [path, `${path}-wal`, `${path}-shm`, `${path}-journal`]) if (existsSync(p)) unlinkSync(p); }
});

test('real SQLite import rolls back all writes on a mid-import failure', () => {
  const path = `.bookmark-rollback-${randomUUID()}.sqlite`;
  const db = new SQLiteBookmarkStore(path);
  try {
    db.createBookmark(db.rootId, 'Existing', 'https://existing.test', { retained: true });
    const sql = new DatabaseSync(path);
    try { sql.exec("CREATE TRIGGER reject_second BEFORE INSERT ON bookmark_nodes WHEN NEW.name = 'Second' BEGIN SELECT RAISE(ABORT, 'injected SQLite failure'); END"); } finally { sql.close(); }
    const tree = parseChromium(chrome);
    assert.throws(() => importBookmarks(db, db.rootId, tree, { selectedFolderIds: allFolders(tree), strategy: 'all' }), /injected SQLite failure/);
    assert.deepEqual(db.listUrls(), ['https://existing.test']);
    assert.deepEqual(db.listBookmarks().children.map(n => n.type), ['bookmark']);
    db.transaction(() => db.createSeparator(db.rootId, { after: true }));
    assert.deepEqual(db.listBookmarks().children.map(n => n.type), ['bookmark', 'separator']);
  } finally { db.close(); for (const p of [path, `${path}-wal`, `${path}-shm`, `${path}-journal`]) if (existsSync(p)) unlinkSync(p); }
});

test('discovers and reads Windows browser profiles using a scoped virtual directory tree', () => {
  const prefix = `.bookmark-discovery-${randomUUID()}`;
  const sourceFiles = Array.from({ length: 5 }, (_, i) => `${prefix}-${i}.json`);
  const firefoxFile = `${prefix}-firefox.sqlite`;
  const local = `C:\\Users\\Test\\AppData\\Local\\${prefix}`;
  const roaming = `C:\\Users\\Test\\AppData\\Roaming\\${prefix}`;
  const chromeBase = join(local, 'Google/Chrome/User Data');
  const edgeBase = join(local, 'Microsoft/Edge/User Data');
  const braveBase = join(local, 'BraveSoftware/Brave-Browser/User Data');
  const firefoxBase = join(roaming, 'Mozilla', 'Firefox', 'Profiles');
  const paths = [
    join(chromeBase, 'Default', 'Bookmarks'), join(edgeBase, 'Profile 1', 'Bookmarks'),
    join(braveBase, 'Default', 'Bookmarks'), join(roaming, 'Opera Software', 'Opera Stable', 'Bookmarks'),
    join(roaming, 'Opera Software', 'Opera GX Stable', 'Bookmarks'), join(firefoxBase, 'example.default', 'places.sqlite'),
  ];
  const aliases = new Map(paths.map((path, i) => [path, i === 5 ? firefoxFile : sourceFiles[i]]));
  const directories = new Map([[chromeBase, ['Default']], [edgeBase, ['Profile 1']], [braveBase, ['Default']], [firefoxBase, ['example.default']]]);
  type Mutable<T> = { -readonly [K in keyof T]: T[K] };
  const fs = createRequire(import.meta.url)('node:fs') as Mutable<typeof import('node:fs')>;
  const originalOpen = fs.openSync, originalStat = fs.statSync, originalReadDir = fs.readdirSync;
  function alias(path: unknown): unknown {
    if (typeof path !== 'string') return path;
    if (aliases.has(path)) return aliases.get(path)!;
    for (const suffix of ['-wal', '-shm']) if (path.endsWith(suffix) && aliases.has(path.slice(0, -suffix.length))) return aliases.get(path.slice(0, -suffix.length))! + suffix;
    return path;
  }
  try {
    sourceFiles.forEach((path, i) => writeFileSync(path, JSON.stringify({ roots: { bar: { type: 'folder', name: `Browser ${i}`, children: [] } } })));
    const firefox = new DatabaseSync(firefoxFile);
    try { firefox.exec(`CREATE TABLE moz_places (id INTEGER PRIMARY KEY, url TEXT);
      CREATE TABLE moz_bookmarks (id INTEGER PRIMARY KEY, parent INTEGER, position INTEGER, type INTEGER, title TEXT, dateAdded INTEGER, lastModified INTEGER, guid TEXT, fk INTEGER);
      INSERT INTO moz_bookmarks VALUES (1,0,0,2,'root',1,2,'r',NULL),(2,1,0,2,'Firefox',1,2,'f',NULL);`); } finally { firefox.close(); }
    fs.openSync = ((path: unknown, ...args: unknown[]) => (originalOpen as Function)(alias(path), ...args)) as typeof fs.openSync;
    fs.statSync = ((path: unknown, ...args: unknown[]) => (originalStat as Function)(alias(path), ...args)) as typeof fs.statSync;
    fs.readdirSync = ((path: unknown, ...args: unknown[]) => {
      if (typeof path === 'string' && directories.has(path)) return directories.get(path)!.map(name => ({ name, isDirectory: () => true }));
      return (originalReadDir as Function)(path, ...args);
    }) as typeof fs.readdirSync;
    syncBuiltinESMExports();
    const profiles = discoverProfiles({ LOCALAPPDATA: local, APPDATA: roaming });
    assert.deepEqual(profiles.map(p => p.browser), ['chrome', 'edge', 'brave', 'opera', 'opera-gx', 'firefox']);
    assert.deepEqual(profiles.map(p => p.path), paths);
    assert.deepEqual(profiles.map(p => {
      const node = readProfile(p, '.').children[0];
      return node.type === 'folder' ? node.name : '';
    }), ['Browser 0', 'Browser 1', 'Browser 2', 'Browser 3', 'Browser 4', 'Firefox']);
  } finally {
    fs.openSync = originalOpen; fs.statSync = originalStat; fs.readdirSync = originalReadDir; syncBuiltinESMExports();
    for (const path of [...sourceFiles, firefoxFile, `${firefoxFile}-wal`, `${firefoxFile}-shm`, `${firefoxFile}-journal`]) if (existsSync(path)) unlinkSync(path);
  }
});
