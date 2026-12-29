import type { Catalog, Plan } from '../packages/domain/types';

/** One constructor recipe: 30 ore/min → 20 plates/min at 4 MW; the constructor has one amplifier slot. */
export function fixture() {
  const catalog: Catalog = { version: 'test', provenance: { source: 'test', commit: '', importedAt: '', verified: true, notes: [] },
    items: ['ore', 'plate', 'water'].map(id => ({ id, name: id, nameEn: id, category: '', raw: id !== 'plate', fluid: id === 'water', sinkable: id !== 'water' })),
    buildings: [{ id: 'constructor', name: 'Конструктор', nameEn: 'Constructor', power: 4, buildCost: [{ itemId: 'plate', amount: 2 }] }],
    recipes: [{ id: 'plate', name: 'Пластина', nameEn: 'Plate', category: '', buildingId: 'constructor', seconds: 6, inputs: [{ itemId: 'ore', amount: 3 }], outputs: [{ itemId: 'plate', amount: 2 }], alternate: false }],
    miners: [], belts: [{ id: 'belt', name: 'Лента', rate: 120 }], pipes: [{ id: 'pipe', name: 'Труба', rate: 300 }], categories: [] };
  const plan: Plan = { schemaVersion: 1, catalogVersion: 'test', name: 'P2', mode: 'maximize', policy: 'proportional', targets: [{ itemId: 'plate', rate: 1, weight: 1, scale: 1 }],
    sources: [{ id: 'ore', itemId: 'ore', kind: 'flow', limit: 30, count: 1, purity: 1, minerId: '', clock: 100 }],
    settings: { enabledRecipeIds: ['plate'], enabledBuildingIds: ['constructor'], beltId: 'belt', pipeId: 'pipe', clock: 100, resourcePolicy: 'listed-only', objective: 'power', powerLimit: null, outputSlack: 0, allowSink: false, resourceWeights: {} } };
  return { catalog, plan };
}
