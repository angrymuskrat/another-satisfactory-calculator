import { activeLocale } from './active';

export function formatNumber(value: number, digits = 2): string {
  return new Intl.NumberFormat(activeLocale().tag, { maximumFractionDigits: digits }).format(value);
}
