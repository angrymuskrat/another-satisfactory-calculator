import { describe, expect, it } from 'vitest';
import type { ProductionVariants } from '../packages/solver/variants';
import { currentVariant, formatElapsed } from '../apps/web/src/SolveProgress';

const report = (ids: string[], extra: object = {}) => ({ variants: ids.map(id => ({ id })), ...extra }) as unknown as ProductionVariants;
const four = ['maximum', 'economy', 'simple', 'weighted'];

describe('currentVariant', () => {
  it('номер растёт с каждым решённым вариантом', () => {
    expect(currentVariant(report(four), four)).toEqual({ index: 1, total: 4 });
    expect(currentVariant(report(four), four.slice(1))).toEqual({ index: 2, total: 4 });
    expect(currentVariant(report(four), ['weighted'])).toEqual({ index: 4, total: 4 });
  });
  it('не идёт назад, если варианты решаются не в порядке карточек', () => {
    const cards = report(['maximum', 'economy', 'resources', 'simple']);
    const queue = ['resources', 'maximum', 'economy', 'simple'];
    expect(queue.map((_, solved) => currentVariant(cards, queue.slice(solved))?.index)).toEqual([1, 2, 3, 4]);
  });
  it('при продолжении засчитывает варианты, решённые прежним проходом', () => {
    const queue = ['economy', 'weighted'];
    expect(queue.map((_, solved) => currentVariant(report(four), queue.slice(solved)))).toEqual([{ index: 3, total: 4 }, { index: 4, total: 4 }]);
  });
  it('без нерешённых или с неизвестным нерешённым номера нет', () => {
    expect(currentVariant(report(four), [])).toBeNull();
    expect(currentVariant(report(four), ['unknown'])).toBeNull();
    expect(currentVariant(report(four), ['extra', ...four])).toBeNull();
  });
  it('до первого отчёта, для Парето и без вариантов номера нет', () => {
    expect(currentVariant(null, four)).toBeNull();
    expect(currentVariant(report(four, { pareto: { attempted: 1, covered: [], pending: [], failures: [] } }), four)).toBeNull();
    expect(currentVariant(report([]), [])).toBeNull();
  });
});

describe('formatElapsed', () => {
  it.each([[0, '0:00'], [59, '0:59'], [60, '1:00'], [3599, '59:59'], [3600, '60:00']])('%i с → %s', (seconds, text) => {
    expect(formatElapsed(seconds * 1000)).toBe(text);
  });
  it('отрицательное и дробное время не ломает формат', () => {
    expect(formatElapsed(-5000)).toBe('0:00');
    expect(formatElapsed(1999)).toBe('0:01');
  });
});
