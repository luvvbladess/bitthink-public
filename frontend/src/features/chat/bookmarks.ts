export interface SavedBookmark {
  id: string;
  conversationId: string;
  conversationTitle: string;
  messageId?: number;
  excerpt: string;
  createdAt: number;
}

const MAX_BOOKMARKS = 40;

function storageKey(account: string): string {
  return `bt:bookmarks:${account || 'anonymous'}`;
}

export function loadBookmarks(account: string): SavedBookmark[] {
  try {
    const raw = localStorage.getItem(storageKey(account));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedBookmark =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as SavedBookmark).id === 'string' &&
        typeof (item as SavedBookmark).conversationId === 'string' &&
        typeof (item as SavedBookmark).excerpt === 'string',
    );
  } catch {
    return [];
  }
}

function saveBookmarks(account: string, items: SavedBookmark[]): void {
  try {
    localStorage.setItem(storageKey(account), JSON.stringify(items.slice(0, MAX_BOOKMARKS)));
  } catch {
    /* private mode or quota exceeded */
  }
}

export function toggleBookmark(
  account: string,
  item: Omit<SavedBookmark, 'createdAt'>,
): { items: SavedBookmark[]; saved: boolean } {
  const current = loadBookmarks(account);
  const exists = current.some((entry) => entry.id === item.id);
  const next = exists
    ? current.filter((entry) => entry.id !== item.id)
    : [{ ...item, createdAt: Date.now() }, ...current].slice(0, MAX_BOOKMARKS);
  saveBookmarks(account, next);
  return { items: next, saved: !exists };
}

export function removeBookmark(account: string, id: string): SavedBookmark[] {
  const next = loadBookmarks(account).filter((entry) => entry.id !== id);
  saveBookmarks(account, next);
  return next;
}
