# Bookmark import (Electron main process)

Import from `./bookmarks/index.js`. All APIs are synchronous and throw on I/O, malformed input, size limits or store errors; run them off the main event loop if needed. No function deletes or edits source bookmarks. Inputs are limited to 64 MiB per file, 100,000 nodes, and 256 nesting levels. Do not send source paths or store objects directly to an untrusted renderer: validate IPC requests and keep the store in the main process.

## Sources

- `discoverProfiles(env?: NodeJS.ProcessEnv): Profile[]` discovers Windows Chrome, Edge and Brave Default/Profile N folders, Opera and Opera GX stable, and Firefox standard and `profiles.ini` registered profiles. `env` defaults to `process.env`. Missing profiles are omitted; access failures are reported.
- `readProfile(profile: Profile, stagingDir?: string): Folder` reads a discovered Chromium or Firefox profile.
- `readFirefox(path: string, stagingDir?: string): Folder` reads a Firefox `places.sqlite` independently.
- `readBookmarkHtml(path: string): Folder`, `parseBookmarkHtml(data: string): Folder`, `parseChromium(data: string): Folder` read exported Netscape HTML or Chromium bookmark JSON. HTML must begin with the standard Netscape bookmark doctype (allowing whitespace and a BOM). Format errors throw; scripts are never executed.

Firefox reads a private, random-named copy of the database and its WAL, opened read-only, and removes the copies afterward. The staging directory defaults to `process.cwd()` and must be writable and private; pass an appropriate application-controlled directory. A changed source during copying causes an error; close Firefox for a reliable snapshot, since copying a live profile cannot guarantee atomicity. Copying is bounded per file. The SQLite runtime must include `node:sqlite` (Node 22.13+ / Electron 38).

`Profile` is `{ browser: 'chrome'|'edge'|'brave'|'opera'|'opera-gx'|'firefox'; name: string; path: string; format: 'chromium'|'firefox' }`. A `Folder` is `{ type:'folder'; id:string; name:string; metadata:Metadata; children:BookmarkNode[] }`; other nodes are `{ type:'bookmark'; id:string; name:string; url:string; metadata:Metadata }` and `{ type:'separator'; id:string; metadata:Metadata }`. Metadata is JSON-compatible and contains available source attributes. IDs are local to the parsed tree, not persistent source identifiers. The synthetic root has ID `root` and represents the destination itself.

## Preview and commit

- `previewImport(tree: Folder, existingUrls: string[], options: ImportOptions): ImportPreview`
- `importBookmarks(store: BookmarkStore, destinationFolderId: string, tree: Folder, options: ImportOptions): ImportResult`
- `normalizeUrl(url: string): string | null`

`ImportOptions` is `{ selectedFolderIds: string[]; strategy: 'skip'|'new'|'all' }`. The UI must show the tree and pass every selected folder ID explicitly. Selecting a folder includes its direct bookmarks and separators, not its descendant folders; select `root` for root-level entries. Ancestors of selected folders are created to retain paths, even when not selected themselves. Selected empty folders are created. No existing folder is removed or reused.

The preview returns the original `tree`, `items` for every bookmark, and `counts` for selected bookmarks. Each item reports `id`, `selected`, `valid`, `normalizedUrl`, `duplicateExisting`, `duplicateBatch`, and `willImport`. `counts` contains `selected`, `invalid`, `duplicates`, `importing`. Only HTTP(S) URLs without embedded username or password are valid. Normalization uses the standard URL serializer (including host case, default ports and path), removes fragments, and retains query strings. Batch duplicates are compared in tree order against earlier selected valid bookmarks. `skip` excludes URLs present in the destination or earlier in this batch; `new` excludes only URLs present at the start of the transaction, allowing batch repetitions; `all` imports all valid URLs. Invalid bookmarks are always skipped; original URLs and metadata are retained for accepted entries.

`BookmarkStore` is a synchronous adapter:

```ts
interface BookmarkStore {
  transaction<T>(operation: () => T): T;
  listUrls(): string[];
  createFolder(parentId: string, name: string, metadata: Metadata): string;
  createBookmark(parentId: string, name: string, url: string, metadata: Metadata): void;
  createSeparator(parentId: string, metadata: Metadata): void;
}
```

The adapter **must** roll back all writes when `operation` throws and provide transaction-consistent `listUrls()` for the duplicate check. `importBookmarks` recomputes decisions inside the transaction; therefore the commit may differ from an earlier preview if the destination changed. Errors propagate. Its result has `importedBookmarks`, `importedFolders`, `importedSeparators`, `skippedBookmarks`, `invalid`, and `duplicatesSkipped` counts. `invalid` and `duplicatesSkipped` are disjoint and sum to `skippedBookmarks`. A destination that cannot represent separators or metadata must explicitly decide how to handle them; this module does not silently discard them.

## SQLite destination

Import `SQLiteBookmarkStore` from `./bookmarks/store.js`. `new SQLiteBookmarkStore(path: string)` opens or creates a persistent database; `:memory:` is supported. It implements `BookmarkStore` above and exposes `readonly rootId: string` (`'root'`), `listBookmarks(): Folder`, and `close(): void`. `listBookmarks()` returns the full ordered hierarchy with persistent IDs and metadata; `listUrls()` returns all stored bookmark URLs. Creation methods append to the given folder; a missing or non-folder parent throws. The schema stores folders, bookmarks and separators together in sibling order.

`transaction<T>(operation: () => T): T` uses `BEGIN IMMEDIATE`, `COMMIT`, and `ROLLBACK`. Callbacks must be synchronous; nested transactions are rejected. Close the store when finished. Do not pass an untrusted source-profile path as the destination database path.

## Local management and home shortcuts

Management extends the existing database with category markers, ordered home pins and settings. Existing folders, bookmarks, positions and import metadata are retained. Categories behave like folders for nesting and imports, but are distinguished in the management tree. The management tree excludes source metadata.

| `SQLiteBookmarkStore` method | Behavior |
| --- | --- |
| `listManagedBookmarks(): ManagedFolder` | Returns the ordered tree, including separators and distinct `category` nodes. |
| `addBookmark({ parentId, type, name, url? }): string` | Appends a `bookmark`, `folder` or `category` and returns its ID. Only links have URLs, and must use HTTP(S) without credentials. |
| `updateBookmark(id, { name?, url? }): void` | Updates only supplied fields, leaving import metadata unchanged. |
| `moveBookmark(id, parentId, index?): void` | Moves to the zero-based index after removing the item from its old position; omit the index to append. Cycles are rejected. |
| `deleteBookmark(id): void` | Deletes the item and any descendants and removes their home pins in the same transaction. Ask for confirmation in the UI. |
| `getBookmarkHome(): BookmarkHome` | Returns `{ heading, tiles }`; tiles have `id`, `name`, `url`, `icon` and nullable `label`. |
| `useBookmark(id): string` | Validates and returns a saved HTTP(S) URL and atomically increments its local opening counter. Used by the trusted `browser:open-bookmark` handler before navigation. |
| `getFrequentBookmarks(): FrequentBookmark[]` | Returns up to eight links, ranked by opening count then last use, with saved pin styling. Unused links fill remaining slots in insertion order. |
| `clearBookmarkUsage(): void` | Resets all opening counters without deleting bookmarks; also called when clearing browsing history. Changing a bookmark URL resets its counter. |
| `setBookmarkPin(id, { icon?, label? } \| null): void` | Appends a link to Home or updates its supplied tile fields. Use `null` to unpin, `label: null` to show the bookmark's name, or `icon: 'auto'` for its initial. |
| `moveBookmarkPin(id, index): void` | Reorders an existing pin by zero-based index, independently of the tree. |
| `setBookmarkHomeHeading(heading): void` | Saves a heading; a blank value restores the default. |

`src/BookmarkManager.tsx` exports `BookmarkManager`, `FavoriteTiles`, `FrequentFavorites` and the Promise-returning `BookmarkManagementApi`. Map the methods above to dedicated, validated IPC handlers and keep the store in the main process. The manager and import wizard belong to the public Favorites page, without administrator authentication. IPC remains restricted to the trusted local interface, never visited web pages. The components accept `api`, `onOpen(url, id)` and an optional `refreshKey`; route opening through `openBookmark(id)` to update usage, and change the key after imports or external edits. `BookmarkManager` also calls `onChange()` after a successful mutation so the parent can refresh other views. The tiles use local symbols or initials and never request favicons.
