import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { ResidueMachine } from '../apps/web/src/ResidueHelp';
import { renderToStaticMarkup } from 'react-dom/server';
import { CopyNumber, ManualCopyField } from '../apps/web/src/CopyNumber';
import { copyText, displayClock, displayNumber, roundClockUp, roundDisplay, shownText } from '../apps/web/src/displayNumber';
import { setActiveLocale } from '../apps/web/src/i18n/active';
import { SchematicNodeCard } from '../apps/web/src/SchematicNodeCard';
import { QuickOrderMachine } from '../apps/web/src/QuickOrder';
import { plainText } from '../packages/domain/messages';
import type { ConstructionGroup } from '../packages/domain/construction';
import type { SchematicNode } from '../packages/domain/schematic';
import type { Catalog } from '../packages/domain/types';
import gameCatalog from '../packages/game-data/catalog.json';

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
    expect(roundClockUp(133.33325, 133.3333)).toBe(133.3333);
    expect(roundClockUp(133.33331, 133.3333)).toBe(133.334);
    expect(roundClockUp(180, 100)).toBe(180);
    expect(Object.is(roundClockUp(0, 100), 0)).toBe(true);
  });
});

describe('displayNumber', () => {
  it('по-русски', () => {
    expect(displayNumber(0.0004)).toBe('< 0,001');
    expect(displayNumber(0)).toBe('0');
    expect(displayNumber(-0.0001)).toBe('0');
    expect(displayNumber(1234.5678)).toBe(new Intl.NumberFormat('ru', { maximumFractionDigits: 3 }).format(1234.568));
    expect(displayNumber(1234.5678)).toMatch(/^1\s234,568$/);
  });
  it('по-английски', () => {
    setActiveLocale({ id: 'en', tag: 'en-US' });
    expect(displayNumber(0.0004)).toBe('< 0.001');
    expect(displayNumber(1234.5678)).toBe('1,234.568');
  });
});

describe('что показано и что скопировано', () => {
  it.each([
    ['частота вверх', 33.33331, 100, '33,334', '33.334'],
    ['предел плана целиком', 133.33325, 133.3333, '133,3333', '133.3333'],
    ['предел с седьмым знаком не поднимается выше себя', 33.3333336, 33.3333336, '33,3333336', '33.3333336'],
    ['предел с седьмым знаком не опускается ниже расчётной частоты', 33.3333334, 33.3333334, '33,3333334', '33.3333334'],
    ['обычное число', 3.14159, undefined, '3,142', '3.142'],
    ['малое положительное — точное в буфере', 0.0004, undefined, '< 0,001', '0.0004'],
    ['малое отрицательное', -0.0001, undefined, '0', '0'],
  ])('%s', (_name, value, limit, shown, copied) => {
    expect(shownText(value, limit)).toBe(shown);
    expect(copyText(value, limit)).toBe(copied);
  });

  it('частота на экране не меньше точной', () => {
    for (const clock of [33.33331, 12.0004, 99.9996, 133.33325, 75.2]) expect(Number(copyText(clock, 133.3333))).toBeGreaterThanOrEqual(clock - 1e-9);
    expect(displayClock(0.0001, 100)).toBe('0,001');
    expect(displayClock(0, 100)).toBe('0');
  });

  it('CopyNumber и ManualCopyField выводят эти значения', () => {
    const button = renderToStaticMarkup(createElement(CopyNumber, { value: 33.33331, label: 'x', suffix: '%', clockLimit: 100 }));
    expect(button).toContain('33,334 %');
    expect(renderToStaticMarkup(createElement(CopyNumber, { value: 0.0004, label: 'x' }))).toContain('&lt; 0,001');
    expect(renderToStaticMarkup(createElement(ManualCopyField, { value: 33.33331, label: 'x', clockLimit: 100 }))).toContain('value="33.334"');
    expect(renderToStaticMarkup(createElement(ManualCopyField, { value: 133.33325, label: 'x', clockLimit: 133.3333 }))).toContain('value="133.3333"');
  });
});

describe('частота групп в схеме и быстром заказе', () => {
  const catalog = gameCatalog as unknown as Catalog;
  const items = new Map(catalog.items.map(i => [i.id, i]));
  const group = (clock: number) => ({ id: `g${clock}`, kind: 'production', buildingId: 'smelter', recipeId: 'iron-ingot', name: plainText('Слитки'), count: 1, clock, activeDuty: 1,
    activeInputs: [], activeOutputs: [], averageInputs: [], averageOutputs: [], activePower: 1, averagePower: 1, peakPower: 1 }) as unknown as ConstructionGroup;
  const node = (clocks: number[], clock: number): SchematicNode => ({ id: 'n', kind: 'building', label: plainText('Плавильня'), buildingId: 'smelter', count: clocks.length, existing: 0, clock,
    averagePower: 1, peakPower: 1, inputs: [], outputs: [{ itemId: 'iron-ingot', rate: 0.0004 }], configurations: clocks.map(group), stage: 0 });
  const card = (n: SchematicNode) => renderToStaticMarkup(createElement(SchematicNodeCard, { node: n, level: 'close', rect: { x: 0, y: 0, width: 250, height: 200 }, items, built: {}, mark: () => {},
    selected: false, muted: false, detailId: 'd', buttonRef: () => {}, onSelect: () => {}, onGoTo: () => {}, clockLimit: 100 })).replace(/<[^>]+>/g, '').replaceAll('&lt;', '<');

  it('частота одной настройки в карточке схемы не ниже точной, как в инструкции', () => {
    expect(card(node([33.33331], 33.33331))).toContain('Частота 33,334%');
  });

  it('средняя частота разных настроек округляется до ближайшего', () => {
    expect(card(node([33.33331, 49.99951], 41.66641))).toContain('Средняя частота 41,666%');
  });

  it('малый поток в карточке показан как «< 0,001», а не в экспоненте', () => {
    expect(card(node([33.33331], 33.33331))).toContain('< 0,001');
  });

  it('частота группы в справке «Что мешает выпуску?» не ниже точной', () => {
    const equipment = { id: 'g', buildingId: 'smelter', name: plainText('Слитки'), count: 3, added: 3, clock: 33.33331 };
    const html = renderToStaticMarkup(createElement(ResidueMachine, { catalog, group: equipment, current: equipment, baseAdded: 0, clockLimit: 100 }));
    expect(html).toContain('частота 33,334%');
  });

  it('частота машины в быстром заказе не ниже точной', () => {
    const html = renderToStaticMarkup(createElement(QuickOrderMachine, { group: group(33.33331), catalog, flows: () => '', clockLimit: 100 }));
    expect(html).toContain('частота 33,334%');
  });
});
