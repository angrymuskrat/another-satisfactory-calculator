import { useRef } from 'react';
import { type Extractor, extractors, setExtractorEnabled } from '../../../packages/domain/extractors';
import type { Settings } from '../../../packages/domain/types';
import { extractorName } from './extractorName';
import type { PlanProps } from './Planner';
import { format, ItemIcon } from './controls';
import { useT } from './i18n';

function withoutLimit(settings: Settings, id: string): Settings {
  const { buildingLimits, ...rest } = settings;
  const others = Object.entries(buildingLimits ?? {}).filter(([other]) => other !== id);
  return others.length ? { ...settings, buildingLimits: Object.fromEntries(others) } : rest;
}

function ExtractorTile({ extractor: { id, icon, power, well }, catalog, plan, setPlan }: PlanProps & { extractor: Extractor }) {
  const t = useT();
  const checkbox = useRef<HTMLInputElement>(null);
  const { settings, world } = plan;
  const name = extractorName(catalog, id, t);
  const enabled = !settings.disabledExtractorIds?.includes(id);
  const unlocked = !world || (well ? world.unlockedMilestoneIds.includes('p2:resource-wells') : world.unlockedBuildingIds.includes(id));
  const limit = settings.buildingLimits && Object.hasOwn(settings.buildingLimits, id) ? settings.buildingLimits[id] : undefined;
  const removeLimit = () => {
    setPlan({ ...plan, settings: withoutLimit(settings, id) });
    checkbox.current?.focus();
  };
  return <div className={'building-tile' + (enabled && unlocked ? '' : ' off') + (limit !== undefined ? ' limited' : '')}>
    <label className="building-card"><ItemIcon item={{ icon, name }} size={45} /><span><strong>{name}</strong><small>{power ? t.technologies.powerAtFull(format(power)) : t.technologies.noOwnPower}</small></span><input ref={checkbox} type="checkbox" aria-label={t.technologies.availableLabel(name)} checked={enabled} onChange={e => setPlan({ ...plan, settings: setExtractorEnabled(settings, id, e.target.checked) })} /></label>
    {world && <p className="hint">{unlocked ? t.technologies.minerOpened : well ? t.technologies.wellNotOpened : t.technologies.minerNotOpened}</p>}
    {limit !== undefined && <p className="hint">{t.technologies.savedLimit(format(limit))} <button type="button" className="text-button" aria-label={t.technologies.removeLimitLabel(name)} onClick={removeLimit}>{t.technologies.removeLimit}</button></p>}
  </div>;
}

export function ExtractorTiles(props: PlanProps) {
  const t = useT();
  return <section className="panel"><h2>{t.technologies.miners}</h2><p className="hint">{t.technologies.minersHint}{!props.plan.world && t.technologies.noWorldNote}</p>
    <div className="building-grid">{extractors(props.catalog).map(extractor => <ExtractorTile key={extractor.id} extractor={extractor} {...props} />)}</div>
  </section>;
}
