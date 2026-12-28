import type { Catalog, Plan } from '../../../packages/domain/types';
import { parseCatalogPlan } from './planStorage';
import { setUserItem } from './reportCache';
import { samePlan } from './workspaceSave';

export const UNSAVED_KEY = 'planovy-otdel:unsaved-factory:v1';
/** `sent` — планы, запись которых началась, а ответ не получен: после перезагрузки они не должны выглядеть чужой правкой. */
interface UnsavedPlan { base: Plan; plan: Plan; at: string; sent?: Plan[] }
type StoredEntry = Record<string, unknown> & { scope: string };

/** Нечитаемые планы остаются в списке: это единственная копия несохранённой правки. */
function entries(storage: Storage): StoredEntry[] {
  let stored: unknown;
  try { stored = JSON.parse(storage.getItem(UNSAVED_KEY) ?? 'null'); } catch { return []; }
  const list = stored && typeof stored === 'object' && 'entries' in stored ? stored.entries : null;
  return Array.isArray(list) ? list.filter((item): item is StoredEntry => !!item && typeof item === 'object' && typeof item.scope === 'string') : [];
}

function store(storage: Storage, list: StoredEntry[]): void {
  if (list.length) setUserItem(storage, UNSAVED_KEY, JSON.stringify({ entries: list }));
  else storage.removeItem(UNSAVED_KEY);
}

export function writeUnsaved(storage: Storage | null, entry: UnsavedPlan & { scope: string }): boolean {
  if (!storage) return false;
  try {
    store(storage, [...entries(storage).filter(item => item.scope !== entry.scope), { ...entry }]);
    return true;
  } catch { return false; }
}

export function readUnsaved(storage: Storage | null, scope: string, catalog: Catalog): UnsavedPlan | null {
  if (!storage) return null;
  try {
    const found = entries(storage).find(item => item.scope === scope);
    if (!found || typeof found.at !== 'string') return null;
    const base = parseCatalogPlan(found.base, catalog);
    const named = (plan: unknown) => parseCatalogPlan({ ...plan as Plan, name: (plan as Plan).name.trim() || base.name }, catalog);
    const sent = (Array.isArray(found.sent) ? found.sent : []).flatMap(plan => { try { return [named(plan)]; } catch { return []; } });
    return { base, plan: named(found.plan), at: found.at, ...(sent.length && { sent }) };
  } catch { return null; }
}

/** Более новую правку той же фабрики не трогает: она ещё не подтверждена. */
export function clearUnsaved(storage: Storage | null, scope: string, saved: Plan): void {
  if (!storage) return;
  try {
    const list = entries(storage);
    const kept = list.filter(item => item.scope !== scope || !item.plan || !samePlan(item.plan as Plan, saved));
    if (kept.length !== list.length) store(storage, kept);
  } catch { /* Лишняя копия совпадёт с фабрикой и уберётся при следующем открытии. */ }
}
