import type { Catalog, Plan } from '../../../packages/domain/types';
import { parseCatalogPlan } from './planStorage';

/**
 * Решатель продолжает поиск, только если JSON планов прежних вариантов совпадает до порядка ключей.
 * План правки, перезагрузки и принятого варианта приводится к одному порядку: порядок чтения,
 * а настройки, которые решатель сам добавляет вариантам, стоят последними.
 */
export function solverPlan(plan: Plan, catalog: Catalog): Plan {
  let ordered: Plan;
  try { ordered = parseCatalogPlan(plan, catalog); } catch { return plan; }
  const { smoothPowerExtraMachines, resourcesFirst, recipesFirst, ...settings } = ordered.settings;
  return { ...ordered, settings: {
    ...settings,
    ...(smoothPowerExtraMachines !== undefined ? { smoothPowerExtraMachines } : {}),
    ...(resourcesFirst !== undefined ? { resourcesFirst } : {}),
    ...(recipesFirst !== undefined ? { recipesFirst } : {}),
  } };
}
