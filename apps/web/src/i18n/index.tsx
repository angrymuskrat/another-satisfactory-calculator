import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { detectLocale, LOCALE_KEY, LOCALES, type LocaleId } from './locales';
import { activeLocale, setActiveLocale } from './active';
import { ru } from './ru';
import { en } from './en';

export type Messages = typeof ru;

const PACKS: Record<LocaleId, Messages> = { ru, en };

interface LocaleValue {
  id: LocaleId;
  tag: string;
  /** Explicit choice: remembered in this browser. */
  set(id: LocaleId): void;
  /** Switch without remembering, so a later browser choice still wins. */
  adopt(id: LocaleId): void;
}

export { activeLocale };

const DEFAULT_ENTRY = LOCALES[0]!;

const LocaleContext = createContext<LocaleValue>({ ...activeLocale(), set: () => {}, adopt: () => {} });

export function storedLocale(): string | null {
  try {
    return globalThis.localStorage?.getItem(LOCALE_KEY) ?? null;
  } catch {
    return null;
  }
}

function writeStored(id: LocaleId): void {
  try {
    globalThis.localStorage?.setItem(LOCALE_KEY, id);
  } catch {
    // Хранилище может быть закрыто политикой браузера; выбор живёт до перезагрузки.
  }
}

export function browserLocale(): LocaleId {
  const languages = typeof navigator === 'undefined' ? [] : navigator.languages ?? [];
  const id = detectLocale(languages, storedLocale(), LOCALES.map((l) => l.id));
  return LOCALES.find((l) => l.id === id)?.id ?? DEFAULT_ENTRY.id;
}

export function messages(): Messages {
  return PACKS[activeLocale().id];
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [id, setId] = useState<LocaleId>(browserLocale);
  const value = useMemo<LocaleValue>(() => {
    const entry = LOCALES.find((l) => l.id === id) ?? DEFAULT_ENTRY;
    setActiveLocale({ id: entry.id, tag: entry.tag });
    return {
      id: entry.id,
      tag: entry.tag,
      set(next) {
        writeStored(next);
        setId(next);
      },
      adopt: setId,
    };
  }, [id]);
  useEffect(() => {
    const t = PACKS[value.id];
    document.documentElement.lang = value.id;
    document.title = t.app.documentTitle;
    document.querySelector('meta[name="description"]')?.setAttribute('content', t.app.documentDescription);
  }, [value.id]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleValue {
  return useContext(LocaleContext);
}

export function useT(): Messages {
  return PACKS[useContext(LocaleContext).id];
}
