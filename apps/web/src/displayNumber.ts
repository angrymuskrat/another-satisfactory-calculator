import { formatNumber } from './i18n/format';

export const DISPLAY_DIGITS = 3;
const SCALE = 10 ** DISPLAY_DIGITS;
const NOISE = 1e-9;
const LIMIT_TOLERANCE = 1e-4;
const TINY = 0.5 / SCALE;

export function roundDisplay(value: number): number {
  const rounded = Math.round(value * SCALE) / SCALE;
  return rounded === 0 ? 0 : rounded;
}

export function roundClockUp(clock: number, limit: number): number {
  const up = Math.ceil((clock - NOISE) * SCALE) / SCALE;
  return up > limit && clock <= limit + LIMIT_TOLERANCE ? limit : up;
}

export function displayNumber(value: number): string {
  if (value !== 0 && Math.abs(value) < TINY) return `< ${formatNumber(1 / SCALE, DISPLAY_DIGITS)}`;
  return formatNumber(roundDisplay(value), DISPLAY_DIGITS);
}
