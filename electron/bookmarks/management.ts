export const BOOKMARK_ICONS = ['auto', 'star', 'heart', 'globe', 'book', 'music', 'camera', 'shopping'] as const;
export const DEFAULT_BOOKMARK_HOME_HEADING = 'Mes favoris';

export type BookmarkIcon = (typeof BOOKMARK_ICONS)[number];
export type EditableBookmarkType = 'bookmark' | 'folder' | 'category';
export type ManagedBookmarkNode = ManagedFolder | ManagedLink | ManagedSeparator;
export interface ManagedFolder { type: 'folder' | 'category'; id: string; name: string; children: ManagedBookmarkNode[] }
export interface ManagedLink { type: 'bookmark'; id: string; name: string; url: string }
export interface ManagedSeparator { type: 'separator'; id: string }
export interface AddBookmarkInput { parentId: string; type: EditableBookmarkType; name: string; url?: string }
export interface UpdateBookmarkInput { name?: string; url?: string }
export interface BookmarkPinInput { icon?: BookmarkIcon; label?: string | null }
export interface BookmarkTile { id: string; name: string; url: string; icon: BookmarkIcon; label: string | null }
export interface BookmarkHome { heading: string; tiles: BookmarkTile[] }
export interface FrequentBookmark extends BookmarkTile { opens: number }

export function isBookmarkIcon(value: unknown): value is BookmarkIcon {
  return BOOKMARK_ICONS.some(icon => icon === value);
}

export function bookmarkWebAddress(value: string): URL | null {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function normalizeUrl(value: string): string | null {
  const url = bookmarkWebAddress(value);
  if (!url) return null;
  url.hash = '';
  return url.href;
}
