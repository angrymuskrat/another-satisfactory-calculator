import { afterEach, describe, expect, it } from 'vitest';
import { displayNumber, roundClockUp, roundDisplay } from '../apps/web/src/displayNumber';
import { setActiveLocale } from '../apps/web/src/i18n/active';

afterEach(() => setActiveLocale({ id: 'ru', tag: 'ru-RU' }));

describe('roundDisplay', () => {
  it('округляет до трёх знаков и убирает минус у нуля', () => {
    expect(roundDisplay(3.14159)).toBe(3.142);
    expect(Object.is(roundDisplay(-0.0001), 0)).toBe(true);
  });
});

describe('roundClockUp', () => {
  it('округляет частоту вверх, не выше предела плана', () => {
    expect(roundClockUp(96.25, 100)).toBe(96.25);
    expect(roundClockUp(33.33331, 100)).toBe(33.334);
    expect(roundClockUp(75.0000000001, 100)).toBe(75);
    expect(roundClockUp(99.9996, 100)).toBe(100);
    expect(roundClockUp(133.33331, 133.3333)).toBe(133.3333);
    expect(roundClockUp(180, 100)).toBe(180);
  });
});

describe('displayNumber', () => {
  it('по-русски', () => {
    expect(displayNumber(0.0004)).toBe('< 0,001');
    expect(displayNumber(0)).toBe('0');
    expect(displayNumber(1234.5678)).toBe(new Intl.NumberFormat('ru', { maximumFractionDigits: 3 }).format(1234.568));
    expect(displayNumber(1234.5678)).toMatch(/^1\s234,568$/);
  });
  it('по-английски', () => {
    setActiveLocale({ id: 'en', tag: 'en-US' });
    expect(displayNumber(0.0004)).toBe('< 0.001');
    expect(displayNumber(1234.5678)).toBe('1,234.568');
  });
});
