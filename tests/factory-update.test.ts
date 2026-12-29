import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import catalogJson from '../packages/game-data/catalog.json';
import type { Catalog } from '../packages/domain/types';
import type { SnapshotDiff } from '../packages/domain/factoryWorld';
import { FactoryUpdatePreview } from '../apps/web/src/FactoryUpdate';

const catalog = catalogJson as Catalog;
const none = { recipes: [], buildings: [], milestones: [] };
const diff = (patch: Partial<SnapshotDiff>): SnapshotDiff => ({ added: none, removed: none, detachedNodes: [], overQuotaNodes: [], empty: false, behind: true, ...patch });
const text = (value: SnapshotDiff) => renderToStaticMarkup(createElement(FactoryUpdatePreview, { catalog, worldName: 'Основной мир', diff: value, busy: false, onApply: () => {}, onCancel: () => {} })).replace(/<[^>]+>/g, ' ');

describe('список изменений «Обновить по миру»', () => {
  it('скважины и усилители названы словами, а не ID', () => {
    const shown = text(diff({ added: { ...none, milestones: ['p2:resource-wells'] }, removed: { ...none, milestones: ['p2:production-amplifier'] } }));
    expect(shown).toContain('Новое в мире — этапы и исследования: скважины.');
    expect(shown).toContain('этапы и исследования: усилители производства.');
    expect(shown).not.toContain('p2:');
  });
  it('лимит узла меньше квоты плана назван вместе с числами', () => {
    const shown = text(diff({ overQuotaNodes: [{ node: { id: 'n', name: 'Северное железо', itemId: 'iron-ore', limit: 50 }, quota: 100 }] }));
    expect(shown).toContain('Лимит общего узла «Северное железо» теперь 50 — меньше квоты этого плана (100). Расчёт откажет, пока квоту не снизят.');
    expect(shown).not.toContain('Настройки и источники не изменятся');
  });
  it('список длиннее восьми названий свёрнут до числа, названия остаются внутри', () => {
    const recipes = catalog.recipes.slice(0, 9).map(r => r.id);
    const html = renderToStaticMarkup(createElement(FactoryUpdatePreview, { catalog, worldName: 'Основной мир', diff: diff({ removed: { ...none, recipes } }), busy: false, onApply: () => {}, onCancel: () => {} }));
    expect(html).toContain('<details class="diff-more"><summary>Закрыто в мире, а план этим пользуется — рецепты: 9.</summary>');
    expect(text(diff({ removed: { ...none, recipes: recipes.slice(0, 8) } }))).toContain('Закрыто в мире, а план этим пользуется — рецепты: ');
    expect(renderToStaticMarkup(createElement(FactoryUpdatePreview, { catalog, worldName: 'Основной мир', diff: diff({ removed: { ...none, recipes: recipes.slice(0, 8) } }), busy: false, onApply: () => {}, onCancel: () => {} }))).not.toContain('<details');
  });
  it('пустой список говорит, что изменится только снимок', () => {
    expect(text(diff({ empty: true }))).toContain('Настройки и источники не изменятся: обновится только снимок мира.');
  });
});
