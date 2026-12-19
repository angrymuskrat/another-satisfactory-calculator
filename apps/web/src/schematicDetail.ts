import { useSyncExternalStore } from 'react';

export type SchematicDetail = 'full' | 'brief';
export const SCHEMATIC_DETAIL_KEY = 'satisfactory:schematic-detail:v1';

export function readDetail(storage: Storage | null): SchematicDetail {
  try { return storage?.getItem(SCHEMATIC_DETAIL_KEY) === 'full' ? 'full' : 'brief'; } catch { return 'brief'; }
}

export function writeDetail(storage: Storage | null, detail: SchematicDetail): void {
  try { storage?.setItem(SCHEMATIC_DETAIL_KEY, detail); } catch { /* Закрытое хранилище: выбор живёт до перезагрузки. */ }
}

function browserStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}
let chosen: SchematicDetail | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function chooseDetail(detail: SchematicDetail): void {
  chosen = detail;
  writeDetail(browserStorage(), detail);
  for (const listener of listeners) listener();
}

/** One choice for every open schematic. */
export const useSchematicDetail = () => useSyncExternalStore(subscribe, () => chosen ??= readDetail(browserStorage()));
