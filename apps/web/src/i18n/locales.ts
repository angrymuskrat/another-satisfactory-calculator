export type LocaleId = 'ru' | 'en';

export const LOCALES: readonly { id: LocaleId; label: string; tag: string }[] = [
  { id: 'ru', label: 'Русский', tag: 'ru-RU' },
  { id: 'en', label: 'English', tag: 'en-US' },
];

export const LOCALE_KEY = 'planovy-otdel:locale:v1';

export function detectLocale(
  languages: readonly string[],
  stored: string | null,
  available: readonly string[],
): string {
  if (stored !== null && available.includes(stored)) return stored;
  for (const language of languages) {
    const primary = language.split('-')[0]?.toLowerCase() ?? '';
    if (available.includes(primary)) return primary;
  }
  return available.includes('en') ? 'en' : available[0] ?? 'en';
}

/** Language an account workspace switches the interface to on load, or `null` to keep the current one.
 * An unknown stored value is not a choice made in this browser, so the workspace language applies. */
export function accountLocale(
  stored: string | null,
  workspaceLocale: string | undefined,
  available: readonly string[],
): string | null {
  if (stored !== null && available.includes(stored)) return null;
  return workspaceLocale !== undefined && available.includes(workspaceLocale) ? workspaceLocale : null;
}
