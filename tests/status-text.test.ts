import { describe, expect, it } from 'vitest';
import type { Result } from '../packages/domain/types';
import { ru } from '../apps/web/src/i18n/ru';
import { statusText } from '../apps/web/src/statusText';

const EXPECTED: Record<Result['status'], { tone: string; title: string; text: string }> = {
  optimal: { tone: 'ok', title: 'Оптимум доказан', text: 'Решатель подтвердил: в этой модели лучше нельзя.' },
  approximate: { tone: 'steel', title: 'Допустимое приближение', text: 'План выполним, но оптимум не доказан: возможен вариант лучше.' },
  infeasible: { tone: 'bad', title: 'Заказ невыполним', text: 'При текущих ограничениях такого плана нет.' },
  unbounded: { tone: 'warn', title: 'Выпуск не ограничен', text: 'Ничто не ограничивает выпуск. Задайте лимит сырья, машин или энергии.' },
  timeout: { tone: 'warn', title: 'Время расчёта истекло', text: 'Решатель не успел. Упростите план или повторите расчёт.' },
  error: { tone: 'bad', title: 'Ошибка расчёта', text: 'Расчёт не завершён. План не изменён.' },
};
const statuses = Object.keys(EXPECTED) as Result['status'][];

describe('statusText', () => {
  it('даёт для каждого статуса согласованные тон, заголовок и пояснение', () => {
    for (const status of statuses) expect(statusText({ status }, ru)).toEqual(EXPECTED[status]);
  });

  it('заголовки и пояснения всех статусов попарно различны', () => {
    const results = statuses.map(status => statusText({ status }, ru));
    expect(new Set(results.map(r => r.title)).size).toBe(statuses.length);
    expect(new Set(results.map(r => r.text)).size).toBe(statuses.length);
  });

  it('«Оптимум доказан» только у optimal', () => {
    for (const status of statuses) expect(statusText({ status }, ru).title.includes('Оптимум доказан')).toBe(status === 'optimal');
  });

  it('approximate не выглядит ни ошибкой, ни предупреждением', () => {
    const { tone } = statusText({ status: 'approximate' }, ru);
    expect(tone).not.toBe('bad');
    expect(tone).not.toBe('warn');
  });

  it('пакет не содержит текстов для несуществующих статусов', () => {
    expect(Object.keys(ru.status).sort()).toEqual([...statuses].sort());
  });
});
