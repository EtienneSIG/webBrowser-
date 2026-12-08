import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { importBookmarks, parseBookmarkHtml } from '../electron/bookmarks/index.js';
import type { BookmarkIcon, ManagedBookmarkNode } from '../electron/bookmarks/management.js';
import { SQLiteBookmarkStore } from '../electron/bookmarks/store.js';

function openStore(t: TestContext, persistent = false) {
  const path = persistent ? `.bookmark-management-${randomUUID()}.sqlite` : ':memory:';
  let store = new SQLiteBookmarkStore(path);
  t.after(() => {
    store.close();
    if (persistent) for (const suffix of ['', '-journal', '-shm', '-wal']) rmSync(path + suffix, { force: true });
  });
  return { path, store, reopen: () => {
    store.close();
    store = new SQLiteBookmarkStore(path);
    return store;
  } };
}

function children(node: ManagedBookmarkNode) {
  assert.ok(node.type === 'folder' || node.type === 'category');
  return node.children;
}

function link(store: SQLiteBookmarkStore, parentId: string, name: string) {
  return store.addBookmark({ parentId, type: 'bookmark', name, url: `https://example.test/${name}` });
}

test('manages nested folders, categories, links and imported separators without modifying import metadata', t => {
  const { store } = openStore(t);
  const category = store.addBookmark({ parentId: store.rootId, type: 'category', name: '  Lecture  ' });
  const folder = store.addBookmark({ parentId: category, type: 'folder', name: 'Articles' });
  const added = link(store, folder, 'Favorite');
  store.updateBookmark(category, { name: 'Lecture et recherches' });
  store.updateBookmark(added, { name: 'Best', url: ' https://EXAMPLE.test:443/path#section ' });
  const imported = parseBookmarkHtml('<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="https://read.test" ADD_DATE="42">Read</A><DT><HR></DL>');
  assert.equal(importBookmarks(store, folder, imported, { selectedFolderIds: ['root'], strategy: 'skip' }).importedSeparators, 1);

  const group = store.listManagedBookmarks().children[0];
  assert.equal(group.type, 'category');
  assert.equal(group.name, 'Lecture et recherches');
  const contents = children(children(group)[0]);
  assert.deepEqual(contents.map(node => node.type), ['bookmark', 'bookmark', 'separator']);
  assert.deepEqual(contents[0], { type: 'bookmark', id: added, name: 'Best', url: 'https://example.test/path#section' });
  store.updateBookmark(contents[1].id, { name: 'Imported' });
  const storedGroup = store.listBookmarks().children[0];
  assert.equal(storedGroup.type, 'folder');
  const storedFolder = storedGroup.children[0];
  assert.equal(storedFolder.type, 'folder');
  assert.equal(storedFolder.children[1].metadata.add_date, '42');
  assert.equal(importBookmarks(store, category, imported, { selectedFolderIds: ['root'], strategy: 'skip' }).duplicatesSkipped, 1);
  store.deleteBookmark(contents[2].id);
  assert.deepEqual(children(children(store.listManagedBookmarks().children[0])[0]).map(node => node.id), [added, contents[1].id]);
});

test('reorders same-parent siblings and moves a subtree into or out of an ordered folder', t => {
  const { store } = openStore(t);
  const root = store.rootId;
  const first = link(store, root, 'first');
  const second = link(store, root, 'second');
  const folder = store.addBookmark({ parentId: root, type: 'folder', name: 'Folder' });
  const group = store.addBookmark({ parentId: folder, type: 'category', name: 'Category' });
  const inside = link(store, group, 'inside');
  store.moveBookmark(second, root, 0);
  assert.deepEqual(store.listManagedBookmarks().children.map(node => node.id), [second, first, folder]);
  store.moveBookmark(first, folder, 0);
  store.moveBookmark(group, root, 1);
  const ordered = store.listManagedBookmarks().children;
  assert.deepEqual(ordered.map(node => node.id), [second, group, folder]);
  assert.deepEqual(children(ordered[1]).map(node => node.id), [inside]);
  assert.deepEqual(children(ordered[2]).map(node => node.id), [first]);
  store.moveBookmark(second, root);
  assert.deepEqual(store.listManagedBookmarks().children.map(node => node.id), [group, folder, second]);
});

test('rejects cycles, root changes, invalid destinations, positions and unsafe bookmark fields', t => {
  const { store } = openStore(t);
  const root = store.rootId;
  const parent = store.addBookmark({ parentId: root, type: 'folder', name: 'Parent' });
  const descendant = store.addBookmark({ parentId: parent, type: 'category', name: 'Child' });
  const saved = link(store, descendant, 'saved');
  const before = store.listManagedBookmarks();
  assert.throws(() => store.moveBookmark(parent, parent), /into itself/);
  assert.throws(() => store.moveBookmark(parent, descendant), /descendant/);
  assert.throws(() => store.moveBookmark(parent, saved), /destination folder/);
  assert.throws(() => store.moveBookmark(saved, root, -1), /position/);
  assert.throws(() => store.moveBookmark(saved, descendant, 1), /position/);
  assert.throws(() => store.moveBookmark(saved, root, 0.5), /position/);
  assert.throws(() => store.moveBookmark(root, descendant), /root/);
  assert.throws(() => store.deleteBookmark(root), /root/);
  assert.throws(() => store.updateBookmark(root, { name: 'Changed' }), /root/);
  assert.throws(() => store.deleteBookmark('missing'), /does not exist/);
  assert.throws(() => store.addBookmark({ parentId: saved, type: 'folder', name: 'Not a folder' }), /destination folder/);
  assert.throws(() => store.addBookmark({ parentId: root, type: 'category', name: '  ' }), /name/);
  assert.throws(() => store.updateBookmark(parent, { url: 'https://example.test' }), /Only bookmarks/);
  for (const url of ['javascript:alert(1)', 'file:///bookmark.html', 'https://user:pass@example.test', 'not-a-url']) {
    assert.throws(() => store.updateBookmark(saved, { name: 'Changed', url }), /URL/);
  }
  assert.deepEqual(store.listManagedBookmarks(), before);
});

test('persists home headings and editable link tiles independently of tree order', t => {
  const fixture = openStore(t, true);
  let store = fixture.store;
  const group = store.addBookmark({ parentId: store.rootId, type: 'category', name: 'Arts' });
  const one = link(store, group, 'one');
  const two = link(store, store.rootId, 'two');
  const three = link(store, group, 'three');
  const four = link(store, store.rootId, 'four');
  const defaultHeading = store.getBookmarkHome().heading;
  store.setBookmarkHomeHeading('  Mes raccourcis  ');
  store.setBookmarkPin(one, { label: '  Lire  ', icon: 'book' });
  store.setBookmarkPin(two, {});
  store.setBookmarkPin(three, { icon: 'music' });
  store.setBookmarkPin(one, { icon: 'star' });
  store.moveBookmarkPin(three, 0);
  assert.throws(() => store.setBookmarkPin(group, {}), /Only links/);
  assert.throws(() => store.setBookmarkPin(two, { icon: 'https://remote.test/icon.svg' as BookmarkIcon }), /icon/);
  assert.throws(() => store.moveBookmarkPin(four, 0), /not pinned/);
  assert.throws(() => store.moveBookmarkPin(two, 3), /position/);
  store.moveBookmark(two, store.rootId, 0);
  store.updateBookmark(three, { name: 'Renamed' });
  store = fixture.reopen();

  const { heading, tiles } = store.getBookmarkHome();
  assert.equal(heading, 'Mes raccourcis');
  assert.deepEqual(tiles.map(({ id, name, icon, label }) => ({ id, name, icon, label })), [
    { id: three, name: 'Renamed', icon: 'music', label: null },
    { id: one, name: 'one', icon: 'star', label: 'Lire' },
    { id: two, name: 'two', icon: 'auto', label: null },
  ]);
  store.setBookmarkPin(one, { label: null });
  assert.equal(store.getBookmarkHome().tiles[1].label, null);
  store.deleteBookmark(group);
  assert.deepEqual(store.getBookmarkHome().tiles.map(tile => tile.id), [two]);
  store.setBookmarkPin(two, null);
  assert.deepEqual(store.listUrls(), ['https://example.test/two', 'https://example.test/four']);
  store.setBookmarkPin(four, {});
  store.setBookmarkHomeHeading('  ');
  assert.equal(store.getBookmarkHome().heading, defaultHeading);
  assert.deepEqual(store.getBookmarkHome().tiles.map(tile => tile.id), [four]);
});

test('opens an import-only database without rewriting existing folders, metadata or order', t => {
  const fixture = openStore(t, true);
  let { store } = fixture;
  const folder = store.createFolder(store.rootId, 'Imported folder', { source: 'HTML' });
  store.createSeparator(folder, {});
  store.createBookmark(folder, 'Existing', 'https://existing.test/#section', { date_added: '42' });
  const original = store.listBookmarks();
  const sql = new DatabaseSync(fixture.path);
  try {
    sql.exec('DROP TABLE bookmark_home_settings; DROP TABLE bookmark_home_pins; DROP TABLE bookmark_categories;');
  } finally {
    sql.close();
  }
  store = fixture.reopen();
  assert.deepEqual(store.listBookmarks(), original);
  const managed = store.listManagedBookmarks().children[0];
  assert.equal(managed.type, 'folder');
  assert.equal(managed.id, folder);
  store.addBookmark({ parentId: folder, type: 'category', name: 'New child' });
  const contents = children(store.listManagedBookmarks().children[0]);
  assert.deepEqual(contents.map(node => node.type), ['separator', 'bookmark', 'category']);
  store.setBookmarkPin(contents[1].id, {});
  assert.equal(store.getBookmarkHome().tiles[0].url, 'https://existing.test/#section');
});

test('rolls back subtree removal, pin cascades and sibling changes if compaction fails', t => {
  const { store, path } = openStore(t, true);
  const group = store.addBookmark({ parentId: store.rootId, type: 'category', name: 'Group' });
  const folder = store.addBookmark({ parentId: group, type: 'folder', name: 'Inner' });
  const inner = link(store, folder, 'inner');
  const other = link(store, store.rootId, 'other');
  store.setBookmarkPin(inner, { icon: 'heart' });
  store.setBookmarkPin(other, {});
  const before = store.listManagedBookmarks();
  const home = store.getBookmarkHome();
  const sql = new DatabaseSync(path);
  try {
    sql.exec(`CREATE TRIGGER fail_compaction BEFORE UPDATE OF position ON bookmark_home_pins
      WHEN NEW.position = 0 BEGIN SELECT RAISE(ABORT, 'injected home compaction failure'); END;`);
    assert.throws(() => store.deleteBookmark(group), /injected home compaction failure/);
    assert.deepEqual(store.listManagedBookmarks(), before);
    assert.deepEqual(store.getBookmarkHome(), home);
    sql.exec('DROP TRIGGER fail_compaction');
    store.deleteBookmark(group);
    assert.deepEqual(store.listManagedBookmarks().children.map(node => node.id), [other]);
    assert.deepEqual(store.getBookmarkHome().tiles.map(tile => tile.id), [other]);
  } finally {
    sql.close();
  }
});
