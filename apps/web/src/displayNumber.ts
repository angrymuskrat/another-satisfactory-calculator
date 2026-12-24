import { formatNumber } from './i18n/format';

export const DISPLAY_DIGITS = 3;
export const METRIC_DIGITS = 2;
const SCALE = 10 ** DISPLAY_DIGITS;
const NOISE = 1e-9;
const TINY = 0.5 / SCALE;

const isTiny = (value: number) => value > 0 && value < TINY;

export function roundDisplay(value: number): number {
  const rounded = Math.round(value * SCALE) / SCALE;
  return rounded === 0 ? 0 : rounded;
}

export function roundClockUp(clock: number, limit: number): number {
  const up = Math.ceil((clock - NOISE) * SCALE) / SCALE || 0;
  return up > limit && clock <= limit ? limit : up;
}

export function displayNumber(value: number): string {
  if (isTiny(value)) return `< ${formatNumber(1 / SCALE, DISPLAY_DIGITS)}`;
  return formatNumber(roundDisplay(value), DISPLAY_DIGITS);
}

/** The limit itself may have more than three decimals and is shown whole: rounding it down would show a clock below the exact one. */
export function displayClock(clock: number, limit: number): string {
  const shown = roundClockUp(clock, limit);
  return formatNumber(shown, Math.max(DISPLAY_DIGITS, (String(shown).split('.')[1] ?? '').length));
}

const isTinyMetric = (value: number) => value !== 0 && Math.abs(value) < 10 ** -METRIC_DIGITS;

export const displayMetric = (value: number) => isTinyMetric(value) ? value.toExponential(3) : formatNumber(value, METRIC_DIGITS);

/** The number displayMetric prints: Intl and Math.round disagree on halves such as 1.005, so the rounding is taken from Intl. */
export const roundMetric = (value: number) => isTinyMetric(value) ? value
  : Number(new Intl.NumberFormat('en-US', { maximumFractionDigits: METRIC_DIGITS, useGrouping: false }).format(value));

export const shownText = (value: number, clockLimit?: number) => clockLimit === undefined ? displayNumber(value) : displayClock(value, clockLimit);

export function copyText(value: number, clockLimit?: number): string {
  if (clockLimit !== undefined) return String(roundClockUp(value, clockLimit));
  return isTiny(value) ? String(value) : String(roundDisplay(value));
}
