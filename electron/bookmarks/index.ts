import { closeSync, fstatSync, openSync, readSync, readdirSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { parse } from 'parse5';

export type MetadataValue = string | number | boolean | null | MetadataValue[] | { [key: string]: MetadataValue };
export type Metadata = Record<string, MetadataValue>;
export type BookmarkNode = Folder | Bookmark | Separator;
export interface Folder { type: 'folder'; id: string; name: string; metadata: Metadata; children: BookmarkNode[] }
export interface Bookmark { type: 'bookmark'; id: string; name: string; url: string; metadata: Metadata }
export interface Separator { type: 'separator'; id: string; metadata: Metadata }
export type Browser = 'chrome' | 'edge' | 'brave' | 'opera' | 'opera-gx' | 'firefox';
export interface Profile { browser: Browser; name: string; path: string; format: 'chromium' | 'firefox' }
export type DuplicateStrategy = 'skip' | 'new' | 'all';
export interface BookmarkStore {
  transaction<T>(operation: () => T): T;
  listUrls(): string[];
  createFolder(parentId: string, name: string, metadata: Metadata): string;
  createBookmark(parentId: string, name: string, url: string, metadata: Metadata): void;
  createSeparator(parentId: string, metadata: Metadata): void;
}
export interface PreviewItem { id: string; selected: boolean; valid: boolean; normalizedUrl: string | null; duplicateExisting: boolean; duplicateBatch: boolean; willImport: boolean }
export interface ImportPreview { tree: Folder; items: PreviewItem[]; counts: { selected: number; invalid: number; duplicates: number; importing: number } }
export interface ImportOptions { selectedFolderIds: string[]; strategy: DuplicateStrategy }
export interface ImportResult { importedBookmarks: number; importedFolders: number; importedSeparators: number; skippedBookmarks: number; invalid: number; duplicatesSkipped: number }

const MAX_FILE = 64 * 1024 * 1024;
const MAX_ENTRIES = 100_000;
const MAX_DEPTH = 256;

function readLimited(path: string): Buffer {
  const fd = openSync(path, 'r');
  try {
    if (fstatSync(fd).size > MAX_FILE) throw new Error('Bookmark file exceeds size limit');
    const chunks: Buffer[] = []; let total = 0;
    for (;;) {
      const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, MAX_FILE + 1 - total));
      const count = readSync(fd, chunk, 0, chunk.length, null);
      if (!count) break;
      total += count;
      if (total > MAX_FILE) throw new Error('Bookmark file exceeds size limit');
      chunks.push(chunk.subarray(0, count));
    }
    return Buffer.concat(chunks, total);
  } finally { closeSync(fd); }
}

function metadata(value: unknown, keys: string[]): Metadata {
  const result: Metadata = Object.create(null);
  if (value && typeof value === 'object') for (const key of keys) {
    const v = (value as Record<string, unknown>)[key];
    if (v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) result[key] = v;
  }
  return result;
}
function jsonMetadata(value: unknown, depth = 0): MetadataValue {
  if (depth > MAX_DEPTH) throw new Error('Bookmark metadata exceeds limits');
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return value;
  if (Array.isArray(value)) return value.map(item => jsonMetadata(item, depth + 1));
  const result: Metadata = Object.create(null);
  for (const [key, item] of Object.entries(object(value))) result[key] = jsonMetadata(item, depth + 1);
  return result;
}
function builder() {
  let count = 0;
  return (depth: number) => {
    if (++count > MAX_ENTRIES || depth > MAX_DEPTH) throw new Error('Bookmark tree exceeds limits');
    return `node-${count}`;
  };
}
function root(children: BookmarkNode[] = []): Folder { return { type: 'folder', id: 'root', name: '', metadata: {}, children }; }
function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Malformed bookmark data');
  return v as Record<string, unknown>;
}

export function parseChromium(data: string): Folder {
  if (Buffer.byteLength(data) > MAX_FILE) throw new Error('Bookmark file exceeds size limit');
  const json = object(JSON.parse(data)); const roots = object(json.roots); const next = builder();
  function convert(raw: unknown, depth: number): BookmarkNode {
    const node = object(raw); const id = next(depth);
    const meta: Metadata = Object.create(null);
    for (const [key, value] of Object.entries(node)) if (!['type', 'name', 'url', 'children'].includes(key)) meta[key] = jsonMetadata(value);
    const name = typeof node.name === 'string' ? node.name : '';
    if (node.type === 'folder') {
      if (!Array.isArray(node.children)) throw new Error('Malformed Chromium folder');
      return { type: 'folder', id, name, metadata: meta, children: node.children.map(child => convert(child, depth + 1)) };
    }
    if (node.type === 'url' && typeof node.url === 'string') return { type: 'bookmark', id, name, url: node.url, metadata: meta };
    throw new Error('Malformed Chromium bookmark');
  }
  const children: BookmarkNode[] = [];
  for (const value of Object.values(roots)) children.push(convert(value, 1));
  return root(children);
}

type HtmlNode = { nodeName: string; tagName?: string; value?: string; attrs?: { name: string; value: string }[]; childNodes?: HtmlNode[] };
function text(node: HtmlNode, depth = 0): string {
  if (depth > MAX_DEPTH) throw new Error('Bookmark tree exceeds limits');
  return node.nodeName === '#text' ? node.value ?? '' : (node.childNodes ?? []).map(child => text(child, depth + 1)).join('');
}
function attrs(node: HtmlNode): Record<string, string> { return Object.fromEntries((node.attrs ?? []).map(a => [a.name.toLowerCase(), a.value])); }
export function parseBookmarkHtml(data: string): Folder {
  if (Buffer.byteLength(data) > MAX_FILE) throw new Error('Bookmark file exceeds size limit');
  if (!/^\uFEFF?\s*<!DOCTYPE\s+NETSCAPE-Bookmark-file-1\s*>/i.test(data)) throw new Error('Not a bookmark HTML file: missing Netscape bookmark doctype');
  const document = parse(data) as unknown as HtmlNode; const next = builder();
  function findDl(node: HtmlNode, depth: number): HtmlNode | undefined {
    if (depth > MAX_DEPTH) throw new Error('Bookmark tree exceeds limits');
    if (node.tagName === 'dl') return node;
    for (const child of node.childNodes ?? []) { const found = findDl(child, depth + 1); if (found) return found; }
    return undefined;
  }
  function parseDl(dl: HtmlNode, depth: number): BookmarkNode[] {
    if (depth > MAX_DEPTH) throw new Error('Bookmark tree exceeds limits');
    const result: BookmarkNode[] = []; let pending: Folder | undefined;
    function visit(node: HtmlNode, level: number): void {
      if (level > MAX_DEPTH) throw new Error('Bookmark tree exceeds limits');
      if (node.tagName === 'dl') {
        if (pending) { pending.children = parseDl(node, depth + 1); pending = undefined; }
        else result.push(...parseDl(node, depth + 1));
        return;
      }
      if (node.tagName === 'h3') {
        const a = attrs(node); pending = { type: 'folder', id: next(depth), name: text(node), metadata: a, children: [] }; result.push(pending); return;
      }
      if (node.tagName === 'a') {
        const a = attrs(node); const url = a.href ?? ''; delete a.href;
        result.push({ type: 'bookmark', id: next(depth), name: text(node), url, metadata: a }); pending = undefined; return;
      }
      if (node.tagName === 'hr') { result.push({ type: 'separator', id: next(depth), metadata: attrs(node) }); pending = undefined; return; }
      for (const child of node.childNodes ?? []) visit(child, level + 1);
    }
    for (const child of dl.childNodes ?? []) visit(child, 0);
    return result;
  }
  const dl = findDl(document, 0);
  if (!dl) throw new Error('Not a bookmark HTML file');
  return root(parseDl(dl, 1));
}

export function discoverProfiles(env: NodeJS.ProcessEnv = process.env): Profile[] {
  const profiles: Profile[] = [];
  function missing(error: unknown): boolean {
    return ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');
  }
  function add(browser: Browser, name: string, path: string, format: Profile['format']) {
    try { if (statSync(path).isFile()) profiles.push({ browser, name, path, format }); }
    catch (error) { if (!missing(error)) throw error; }
  }
  function directories(path: string): string[] {
    try { return readdirSync(path, { withFileTypes: true }).filter(x => x.isDirectory()).map(x => x.name).sort(); }
    catch (error) { if (missing(error)) return []; throw error; }
  }
  if (env.LOCALAPPDATA) {
    for (const [browser, path] of [ ['chrome', 'Google/Chrome/User Data'], ['edge', 'Microsoft/Edge/User Data'], ['brave', 'BraveSoftware/Brave-Browser/User Data'] ] as const) {
      const base = join(env.LOCALAPPDATA, path);
      for (const name of directories(base)) if (name === 'Default' || /^Profile \d+$/.test(name)) add(browser, name, join(base, name, 'Bookmarks'), 'chromium');
    }
  }
  if (env.APPDATA) {
    const opera = join(env.APPDATA, 'Opera Software');
    add('opera', 'Opera Stable', join(opera, 'Opera Stable', 'Bookmarks'), 'chromium');
    add('opera-gx', 'Opera GX Stable', join(opera, 'Opera GX Stable', 'Bookmarks'), 'chromium');
    const firefoxBase = join(env.APPDATA, 'Mozilla', 'Firefox');
    const firefox = join(firefoxBase, 'Profiles');
    for (const name of directories(firefox)) add('firefox', name, join(firefox, name, 'places.sqlite'), 'firefox');
    try {
      const ini = readLimited(join(firefoxBase, 'profiles.ini')).toString('utf8');
      for (const section of ini.split(/^\s*\[/m).slice(1)) {
        const [header, ...lines] = section.split(/\r?\n/);
        if (!/^Profile\d+\]/i.test(header)) continue;
        const values = new Map(lines.map(line => {
          const index = line.indexOf('=');
          return index < 0 ? ['', ''] : [line.slice(0, index).trim(), line.slice(index + 1).trim()];
        }));
        const path = values.get('Path');
        if (!path) continue;
        const dir = values.get('IsRelative') === '1' ? resolve(firefoxBase, path) : path;
        if (!isAbsolute(dir)) continue;
        const file = join(dir, 'places.sqlite');
        if (!profiles.some(profile => resolve(profile.path) === resolve(file))) add('firefox', values.get('Name') || path, file, 'firefox');
      }
    } catch (error) { if (!missing(error)) throw error; }
  }
  return profiles;
}

function snapshot(path: string, stagingDir: string): { path: string; cleanup: () => void } {
  const target = join(stagingDir, `.bookmark-snapshot-${randomUUID()}.sqlite`);
  const created: string[] = [];
  const sourcePaths = [path, `${path}-wal`];
  const before = sourcePaths.map(p => { try { const s = statSync(p); return `${s.size}:${s.mtimeMs}:${s.ctimeMs}`; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT' && p !== path) return null; throw e; } });
  try {
    for (let i = 0; i < sourcePaths.length; i++) {
      if (before[i] === null) continue;
      const data = readLimited(sourcePaths[i]);
      const dest = target + (i ? '-wal' : '');
      const fd = openSync(dest, 'wx', 0o600); created.push(dest);
      try { let offset = 0; while (offset < data.length) offset += writeSync(fd, data, offset, data.length - offset); } finally { closeSync(fd); }
    }
    for (let i = 0; i < sourcePaths.length; i++) {
      let after: string | null;
      try { const s = statSync(sourcePaths[i]); after = `${s.size}:${s.mtimeMs}:${s.ctimeMs}`; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT' && i === 1) after = null; else throw e; }
      if (after !== before[i]) throw new Error('Firefox profile changed while copying; retry with browser closed');
    }
    return { path: target, cleanup: () => { for (const p of [...created, `${target}-shm`]) try { unlinkSync(p); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; } } };
  } catch (e) { for (const p of created) try { unlinkSync(p); } catch { /* preserve original error */ } throw e; }
}

export function readFirefox(path: string, stagingDir: string = process.cwd()): Folder {
  const copy = snapshot(path, stagingDir); let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(copy.path, { readOnly: true });
    db.exec('PRAGMA query_only = ON; PRAGMA trusted_schema = OFF');
    const rows = db.prepare(`SELECT b.id, b.parent, b.position, b.type, b.title, b.dateAdded, b.lastModified, b.guid, p.url FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id = b.fk ORDER BY b.parent, b.position, b.id LIMIT ${MAX_ENTRIES + 2}`).all() as Record<string, unknown>[];
    if (rows.length > MAX_ENTRIES + 1) throw new Error('Bookmark tree exceeds limits');
    const children = new Map<number, Record<string, unknown>[]>();
    for (const row of rows) { const parent = Number(row.parent); const group = children.get(parent) ?? []; group.push(row); children.set(parent, group); }
    const roots = children.get(0) ?? [];
    if (roots.length !== 1 || roots[0].type !== 2) throw new Error('Malformed Firefox bookmark root');
    const next = builder(); const visited = new Set<number>([Number(roots[0].id)]);
    function convert(row: Record<string, unknown>, depth: number): BookmarkNode {
      const rowId = Number(row.id); if (visited.has(rowId)) throw new Error('Malformed Firefox bookmark tree'); visited.add(rowId);
      const id = next(depth); const meta = metadata(row, ['dateAdded', 'lastModified', 'guid']);
      const name = typeof row.title === 'string' ? row.title : '';
      if (row.type === 2) return { type: 'folder', id, name, metadata: meta, children: (children.get(rowId) ?? []).map(child => convert(child, depth + 1)) };
      if (row.type === 1) return { type: 'bookmark', id, name, url: typeof row.url === 'string' ? row.url : '', metadata: meta };
      if (row.type === 3) return { type: 'separator', id, metadata: meta };
      throw new Error('Malformed Firefox bookmark type');
    }
    const result = root((children.get(Number(roots[0].id)) ?? []).map(child => convert(child, 1)));
    if (visited.size !== rows.length) throw new Error('Malformed Firefox bookmark tree');
    return result;
  } finally { try { db?.close(); } finally { copy.cleanup(); } }
}

export function readProfile(profile: Profile, stagingDir?: string): Folder {
  return profile.format === 'firefox' ? readFirefox(profile.path, stagingDir) : parseChromium(readLimited(profile.path).toString('utf8'));
}
export function readBookmarkHtml(path: string): Folder { return parseBookmarkHtml(readLimited(path).toString('utf8')); }
export function normalizeUrl(url: string): string | null {
  try { const parsed = new URL(url); if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) return null; parsed.hash = ''; return parsed.href; } catch { return null; }
}

function analyze(tree: Folder, existingUrls: string[], options: ImportOptions): ImportPreview {
  if (!['skip', 'new', 'all'].includes(options.strategy)) throw new Error('Invalid duplicate strategy');
  const selected = new Set(options.selectedFolderIds); const existing = new Set(existingUrls.map(normalizeUrl).filter((v): v is string => v !== null));
  const seen = new Set<string>(); const ids = new Set<string>(); const folders = new Set<string>();
  const items: PreviewItem[] = []; const counts = { selected: 0, invalid: 0, duplicates: 0, importing: 0 };
  function walk(node: BookmarkNode, parentSelected: boolean, depth: number): void {
    if (depth > MAX_DEPTH || ids.size >= MAX_ENTRIES + 1 || ids.has(node.id)) throw new Error('Invalid bookmark tree');
    ids.add(node.id);
    if (node.type === 'folder') {
      folders.add(node.id);
      if (!Array.isArray(node.children)) throw new Error('Invalid bookmark tree');
      for (const child of node.children) walk(child, selected.has(node.id), depth + 1);
    } else if (node.type === 'bookmark') {
      const normalizedUrl = normalizeUrl(node.url); const valid = normalizedUrl !== null;
      const duplicateExisting = valid && existing.has(normalizedUrl);
      const duplicateBatch = valid && seen.has(normalizedUrl);
      const duplicate = duplicateExisting || duplicateBatch;
      const willImport = parentSelected && valid && (options.strategy === 'all' || (!duplicateExisting && (options.strategy === 'new' || !duplicateBatch)));
      items.push({ id: node.id, selected: parentSelected, valid, normalizedUrl, duplicateExisting, duplicateBatch, willImport });
      if (parentSelected) {
        counts.selected++; if (!valid) counts.invalid++; if (duplicate) counts.duplicates++; if (willImport) counts.importing++;
        if (valid) seen.add(normalizedUrl);
      }
    } else if (node.type !== 'separator') throw new Error('Invalid bookmark tree');
  }
  if (tree.type !== 'folder' || tree.id !== 'root') throw new Error('Invalid bookmark root');
  walk(tree, false, 0);
  for (const id of selected) if (!folders.has(id)) throw new Error(`Unknown selected folder: ${id}`);
  return { tree, items, counts };
}

export function previewImport(tree: Folder, existingUrls: string[], options: ImportOptions): ImportPreview {
  return analyze(tree, existingUrls, options);
}

export function importBookmarks(store: BookmarkStore, destinationFolderId: string, tree: Folder, options: ImportOptions): ImportResult {
  return store.transaction(() => {
    const preview = analyze(tree, store.listUrls(), options);
    const selected = new Set(options.selectedFolderIds);
    const decisions = new Map(preview.items.map(item => [item.id, item]));
    const result: ImportResult = {
      importedBookmarks: 0, importedFolders: 0, importedSeparators: 0, skippedBookmarks: 0,
      invalid: preview.counts.invalid,
      duplicatesSkipped: preview.items.filter(item => item.selected && item.valid && !item.willImport).length,
    };
    function hasSelection(folder: Folder): boolean { return selected.has(folder.id) || folder.children.some(child => child.type === 'folder' && hasSelection(child)); }
    function copy(folder: Folder, destination: string): void {
      const active = selected.has(folder.id);
      for (const node of folder.children) {
        if (node.type === 'folder') {
          if (hasSelection(node)) { const id = store.createFolder(destination, node.name, node.metadata); result.importedFolders++; copy(node, id); }
        } else if (node.type === 'bookmark' && active) {
          if (decisions.get(node.id)?.willImport) { store.createBookmark(destination, node.name, node.url, node.metadata); result.importedBookmarks++; }
          else result.skippedBookmarks++;
        } else if (node.type === 'separator' && active) { store.createSeparator(destination, node.metadata); result.importedSeparators++; }
      }
    }
    copy(tree, destinationFolderId);
    return result;
  });
}
