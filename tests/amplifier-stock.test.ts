import { describe, expect, it } from 'vitest';
import { amplifierStockVisible, amplifiersLockedInWorld } from '../packages/domain/amplifierStock';
import { createDefaultPlan } from '../packages/domain/defaults';
import { createWorld, snapshotWorld } from '../packages/domain/worlds';
import type { Catalog, Plan } from '../packages/domain/types';
import gameCatalog from '../packages/game-data/catalog.json';

const catalog = gameCatalog as unknown as Catalog;
const AMPLIFIER = 'p2:production-amplifier';

function planInWorld(opened: boolean, stock?: number): Plan {
  const plan = createDefaultPlan(catalog);
  plan.world = { ...snapshotWorld(createWorld(catalog, 'Мир', 'world', plan)), unlockedMilestoneIds: opened ? [AMPLIFIER] : [] };
  if (stock !== undefined) plan.somersloopBudget = stock;
  return plan;
}

describe('поле запаса петлевиков на «Технологиях»', () => {
  it('без мира поле видно и ничего не закрыто', () => {
    const plan = createDefaultPlan(catalog);
    expect(amplifierStockVisible(plan)).toBe(true);
    expect(amplifiersLockedInWorld(plan)).toBe(false);
  });
  it('мир с открытым усилителем показывает поле', () => {
    expect(amplifierStockVisible(planInWorld(true))).toBe(true);
    expect(amplifiersLockedInWorld(planInWorld(true, 3))).toBe(false);
  });
  it('мир без усилителя прячет поле при нулевом и при отсутствующем запасе', () => {
    expect(amplifierStockVisible(planInWorld(false))).toBe(false);
    expect(amplifierStockVisible(planInWorld(false, 0))).toBe(false);
  });
  it('мир без усилителя оставляет поле, пока запас не обнулён', () => {
    const plan = planInWorld(false, 3);
    expect(amplifierStockVisible(plan)).toBe(true);
    expect(amplifiersLockedInWorld(plan)).toBe(true);
  });
});
