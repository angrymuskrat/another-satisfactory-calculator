import { LOCALES, type LocaleId } from './locales';

export type ActiveLocale = { id: LocaleId; tag: string };

const DEFAULT_ENTRY = LOCALES[0]!;
let active: ActiveLocale = { id: DEFAULT_ENTRY.id, tag: DEFAULT_ENTRY.tag };

export function activeLocale(): ActiveLocale {
  return active;
}

export function setActiveLocale(next: ActiveLocale): void {
  active = next;
}
