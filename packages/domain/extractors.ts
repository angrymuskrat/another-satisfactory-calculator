import { well } from './gameMechanics';
import { msg, type Message, type MessageRef } from './messages';
import type { Catalog, Plan, Settings, Source } from './types';

export const WELL_BUILDING_IDS = ['resource-well-pressurizer', 'resource-well-extractor'] as const;
export interface Extractor { id: string; name: MessageRef | Message; icon?: string; power: number; well: boolean }

const wellIcons: Record<string, string | undefined> = well.icons;
const [pressurizerId, wellExtractorId] = WELL_BUILDING_IDS;

export function extractors(catalog: Catalog): Extractor[] {
  return [
    ...catalog.miners.map(m => ({ id: m.id, name: { ref: 'miner' as const, id: m.id }, icon: m.icon, power: m.power, well: false })),
    { id: pressurizerId, name: msg('schematic.wellPressurizer'), icon: wellIcons[pressurizerId], power: well.power, well: true },
    { id: wellExtractorId, name: msg('schematic.wellExtractor'), icon: wellIcons[wellExtractorId], power: 0, well: true },
  ];
}

export function extractorDisabled(settings: Settings, source: Pick<Source, 'kind' | 'minerId'>): boolean {
  const disabled = settings.disabledExtractorIds ?? [];
  if (source.kind === 'well') return WELL_BUILDING_IDS.some(id => disabled.includes(id));
  return source.kind === 'node' && disabled.includes(source.minerId);
}

export function setExtractorEnabled(settings: Settings, id: string, enabled: boolean): Settings {
  const others = (settings.disabledExtractorIds ?? []).filter(other => other !== id);
  const next = enabled ? others : [...others, id];
  if (next.length) return { ...settings, disabledExtractorIds: next };
  const { disabledExtractorIds: _empty, ...rest } = settings;
  return rest;
}

export function minerAvailable(plan: Plan, minerId: string): boolean {
  return !extractorDisabled(plan.settings, { kind: 'node', minerId }) && (!plan.world || plan.world.unlockedBuildingIds.includes(minerId));
}

export function defaultMinerId(catalog: Catalog, plan: Plan, itemId: string): string | undefined {
  const suitable = catalog.miners.filter(m => m.resourceIds.includes(itemId));
  return (suitable.find(m => minerAvailable(plan, m.id)) ?? suitable[0])?.id;
}
