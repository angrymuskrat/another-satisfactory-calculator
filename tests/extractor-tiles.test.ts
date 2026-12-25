import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExtractorTiles } from '../apps/web/src/ExtractorTiles';
import { Technologies } from '../apps/web/src/Technologies';
import { LocaleProvider } from '../apps/web/src/i18n';
import { activeLocale, setActiveLocale } from '../apps/web/src/i18n/active';
import { createDefaultPlan } from '../packages/domain/defaults';
import type { Catalog, Plan, Settings } from '../packages/domain/types';
import { createWorld, snapshotWorld } from '../packages/domain/worlds';
import gameCatalog from '../packages/game-data/catalog.json';

const catalog = gameCatalog as Catalog;
const initialLocale = activeLocale();
beforeEach(() => { vi.stubGlobal('navigator', { languages: ['ru-RU'] }); });
afterEach(() => { vi.unstubAllGlobals(); setActiveLocale(initialLocale); });

const withSettings = (patch: Partial<Settings> = {}): Plan => {
  const plan = createDefaultPlan(catalog);
  return { ...plan, settings: { ...plan.settings, ...patch } };
};
const inWorld = (unlockedBuildingIds: string[], unlockedMilestoneIds: string[]): Plan => {
  const plan = withSettings();
  return { ...plan, world: { ...snapshotWorld(createWorld(catalog, 'Мир', 'w', plan)), unlockedBuildingIds, unlockedMilestoneIds } };
};
const render = (component: typeof ExtractorTiles, plan: Plan) =>
  renderToStaticMarkup(createElement(LocaleProvider, null, createElement(component, { catalog, plan, setPlan: () => undefined })));
const tiles = (plan: Plan) => render(ExtractorTiles, plan).split(/(?=<div class="building-tile)/).slice(1);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const tile = (plan: Plan, name: string) => tiles(plan).find(html => html.includes(`<strong>${name}</strong>`))!;
const checkbox = (html: string) => html.match(/<input[^>]*type="checkbox"[^>]*>/)![0];
const tileClasses = (html: string) => html.match(/class="([^"]*)"/)![1].split(' ');

const NAMES = ['Буровая установка ур. 1', 'Буровая установка ур. 2', 'Буровая установка ур. 3', 'Экстрактор нефти', 'Экстрактор воды', 'Нагнетатель давления скважины', 'Экстрактор скважины'];

describe('плитки добытчиков', () => {
  it('у семи добытчиков есть включённый флажок доступности и мощность', () => {
    const all = tiles(withSettings());
    expect(all.map(html => checkbox(html).match(/aria-label="([^"]*)"/)![1])).toEqual(NAMES.map(name => `Доступно: ${name}`));
    for (const html of all) {
      expect(checkbox(html)).toContain('checked');
      expect(tileClasses(html)).toEqual(['building-tile']);
    }
    const plan = withSettings();
    expect(text(tile(plan, NAMES[0]))).toContain('5 МВт при 100%');
    expect(text(tile(plan, 'Нагнетатель давления скважины'))).toContain('150 МВт при 100%');
    expect(text(tile(plan, 'Экстрактор скважины'))).toContain('Своей энергии не потребляет');
    expect(text(tile(plan, 'Экстрактор скважины'))).not.toContain('МВт');
  });

  it('выключенный добытчик приглушён, остальные не меняются', () => {
    const plan = withSettings({ disabledExtractorIds: ['resource-well-extractor'] });
    const off = tile(plan, 'Экстрактор скважины');
    expect(checkbox(off)).not.toContain('checked');
    expect(tileClasses(off)).toContain('off');
    expect(checkbox(tile(plan, 'Нагнетатель давления скважины'))).toContain('checked');
  });

  it('ограничить количество можно только у зданий производства', () => {
    const labels = [...render(Technologies, withSettings()).matchAll(/aria-label="Ограничить количество: ([^"]*)"/g)].map(match => match[1]);
    expect(labels).toHaveLength(catalog.buildings.length);
    expect(labels.filter(label => NAMES.includes(label))).toEqual([]);
  });

  it.each([['miner-mk1', 'Буровая установка ур. 1'], ['resource-well-pressurizer', 'Нагнетатель давления скважины']])('сохранённый лимит %s виден и снимается, но не правится', (id, name) => {
    const plan = withSettings({ buildingLimits: { [id]: 0 } });
    const limited = tile(plan, name);
    expect(text(limited)).toContain('Лимит: 0 шт');
    expect(limited).toContain(`aria-label="Снять ограничение: ${name}"`);
    expect(limited.match(/<input/g)).toHaveLength(1);
    expect(tileClasses(limited)).toContain('limited');
    expect(tiles(plan).filter(html => html.includes('<button'))).toHaveLength(1);
  });

  it('без сохранённого лимита кнопки снятия нет, лимит здания производства её не добавляет', () => {
    const saved: Settings['buildingLimits'][] = [undefined, {}, { smelter: 2 }];
    for (const buildingLimits of saved) expect(render(ExtractorTiles, withSettings({ buildingLimits }))).not.toContain('<button');
  });

  it('мир без скважин закрывает обе плитки, но не флажки', () => {
    const plan = inWorld(catalog.miners.map(miner => miner.id), []);
    for (const name of ['Нагнетатель давления скважины', 'Экстрактор скважины']) {
      const locked = tile(plan, name);
      expect(text(locked)).toContain('Не открыто в мире');
      expect(tileClasses(locked)).toContain('off');
      expect(checkbox(locked)).toContain('checked');
      expect(checkbox(locked)).not.toContain('disabled');
    }
    expect(text(tile(plan, 'Экстрактор нефти'))).toContain('Открыто в мире.');
  });

  it('буровые открывает список зданий мира, скважины — их веха', () => {
    const plan = inWorld(['miner-mk1'], ['p2:resource-wells']);
    const locked = tiles(plan).filter(html => text(html).includes('Не открыто в мире')).map(html => html.match(/<strong>([^<]*)/)![1]);
    expect(locked).toEqual(NAMES.slice(1, 5));
  });

  it('подписи переведены на английский', () => {
    vi.stubGlobal('navigator', { languages: ['en-US'] });
    const html = render(ExtractorTiles, withSettings({ buildingLimits: { 'resource-well-pressurizer': 3 } }));
    for (const part of ['aria-label="Available: Resource Well Pressurizer"', 'aria-label="Remove limit: Resource Well Pressurizer"', 'Limit: 3 pcs', 'Uses no power of its own']) expect(html).toContain(part);
    expect(html).not.toMatch(/[а-яё]/i);
  });
});
