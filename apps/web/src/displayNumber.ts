import { formatNumber } from './i18n/format';

export const DISPLAY_DIGITS = 3;
export const METRIC_DIGITS = 2;
const SCALE = 10 ** DISPLAY_DIGITS;
const NOISE = 1e-9;
const TINY = 0.5 / SCALE;
const LIMIT_DIGITS = 6;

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
  return formatNumber(roundClockUp(clock, limit), LIMIT_DIGITS);
}

/** Variant metrics (MW, weighted raw use): two decimals; a non-zero value below the last digit keeps its magnitude in exponent form. */
export const displayMetric = (value: number) => value !== 0 && Math.abs(value) < 10 ** -METRIC_DIGITS ? value.toExponential(3) : formatNumber(value, METRIC_DIGITS);

export const shownText = (value: number, clockLimit?: number) => clockLimit === undefined ? displayNumber(value) : displayClock(value, clockLimit);

export function copyText(value: number, clockLimit?: number): string {
  if (clockLimit !== undefined) return String(roundClockUp(value, clockLimit));
  return isTiny(value) ? String(value) : String(roundDisplay(value));
}
