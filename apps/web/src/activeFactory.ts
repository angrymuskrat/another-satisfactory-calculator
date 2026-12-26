import { setUserItem } from './reportCache';

export const ACTIVE_KEY = 'planovy-otdel:active-factory:v1';
interface Active { owner: string | null; factoryId: string | null }

// `sessionStorage` первым: вкладки с разными фабриками после обновления остаются каждая на своей.
const PLACES = ['sessionStorage', 'localStorage'] as const;
const nullableId = (value: unknown): value is string | null => value === null || typeof value === 'string';

function read(place: typeof PLACES[number]): Active | null {
  try {
    const value: unknown = JSON.parse(window[place].getItem(ACTIVE_KEY) ?? 'null');
    if (!value || typeof value !== 'object') return null;
    const { owner, factoryId } = value as Partial<Record<keyof Active, unknown>>;
    return nullableId(owner) && nullableId(factoryId) ? { owner, factoryId } : null;
  } catch { return null; }
}

export function rememberFactory(owner: string | null, factoryId: string | null): void {
  const value = JSON.stringify({ owner, factoryId } satisfies Active);
  try { window.sessionStorage.setItem(ACTIVE_KEY, value); } catch { /* Остаётся запасное хранилище. */ }
  try { setUserItem(window.localStorage, ACTIVE_KEY, value); } catch { /* После обновления откроется план без фабрики. */ }
}

export function rememberedFactory(owner: string | null): string | null {
  return PLACES.map(read).find(active => active?.owner === owner)?.factoryId ?? null;
}

/** `null` — ни вкладка, ни браузер не помнят аккаунт. */
export function lastOwner(): string | null {
  return PLACES.map(read).find(active => active?.owner)?.owner ?? null;
}

/** До ответа сервера владелец неизвестен: только признак, что после загрузки, вероятно, откроется фабрика. */
export function expectsFactory(): boolean {
  return !!PLACES.map(read).find(active => active)?.factoryId;
}
