import { setUserItem } from './reportCache';

const MAX_ENTRIES = 20;
type Scoped = { scope: string };

export function browserStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

/** Entries of one key, one per scope; `parse` returns null for an entry it cannot read, and that entry is dropped. */
export function readScopedEntries<T extends Scoped>(storage: Storage | null, key: string, parse: (entry: Scoped & Record<string, unknown>) => T | null): T[] {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return [];
    const stored: unknown = JSON.parse(raw);
    if (!stored || typeof stored !== 'object' || !('entries' in stored) || !Array.isArray(stored.entries)) return [];
    return stored.entries.flatMap((e): T[] => {
      const parsed = !!e && typeof e === 'object' && typeof e.scope === 'string' ? parse(e) : null;
      return parsed ? [parsed] : [];
    });
  } catch { return []; }
}

export function writeScopedEntry<T extends Scoped>(storage: Storage | null, key: string, entry: T, parse: (entry: Scoped & Record<string, unknown>) => T | null): void {
  if (!storage) return;
  const entries = [...readScopedEntries(storage, key, parse).filter(e => e.scope !== entry.scope), entry].slice(-MAX_ENTRIES);
  try { setUserItem(storage, key, JSON.stringify({ entries })); } catch { /* Закрытое хранилище: выбор живёт до перезагрузки. */ }
}
