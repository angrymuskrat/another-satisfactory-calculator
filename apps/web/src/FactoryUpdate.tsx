import { useEffect, useRef } from 'react';
import type { Catalog } from '../../../packages/domain/types';
import { AMPLIFIER_MILESTONE, WELLS_MILESTONE, type SnapshotDiff } from '../../../packages/domain/factoryWorld';
import { extractorName } from './extractorName';
import { useT } from './i18n';
import { gameName } from './i18n/gameNames';

/** Строки списка изменений: общие для обновления по миру и переноса. `nothing` — что сказать, когда перечислять нечего. */
export function SnapshotDiffLines({ catalog, diff, nothing }: { catalog: Catalog; diff: SnapshotDiff; nothing: string }) {
  const messages = useT(), t = messages.factoryUpdate;
  const names = {
    recipes: (id: string) => { const found = catalog.recipes.find(r => r.id === id); return found ? gameName('recipe', found.id, found.name) : id; },
    buildings: (id: string) => { const found = catalog.buildings.find(b => b.id === id); return found ? gameName('building', found.id, found.name) : extractorName(catalog, id, messages); },
    milestones: (id: string) => { const found = catalog.unlocks?.find(u => u.id === id); return found ? gameName('schematic', found.id, found.name || found.id) : id === WELLS_MILESTONE ? t.wells : id === AMPLIFIER_MILESTONE ? t.amplifiers : id; },
  };
  const transport = (kind: 'belt' | 'pipe', id: string) => { const found = (kind === 'belt' ? catalog.belts : catalog.pipes).find(entry => entry.id === id); return found ? gameName(kind, found.id, found.name) : id; };
  const kinds = ['recipes', 'buildings', 'milestones'] as const;
  const opened = kinds.filter(kind => diff.added[kind].length), closed = kinds.filter(kind => diff.removed[kind].length);
  return <>
    {diff.empty && <p>{nothing}</p>}
    {opened.map(kind => <p key={kind}>{t.opens(t.kinds[kind], diff.added[kind].map(names[kind]).join(', '))}</p>)}
    {!!(diff.added.recipes.length || diff.added.buildings.length) && <p className="hint">{t.opensHint}</p>}
    {closed.map(kind => <p key={kind}>{t.closes(t.kinds[kind], diff.removed[kind].map(names[kind]).join(', '))}</p>)}
    {!!closed.length && <p className="hint">{t.closesHint}</p>}
    {diff.belt && <p>{t.belt(transport('belt', diff.belt[0]), transport('belt', diff.belt[1]))}</p>}
    {diff.pipe && <p>{t.pipe(transport('pipe', diff.pipe[0]), transport('pipe', diff.pipe[1]))}</p>}
    {diff.overclock !== undefined && <p>{diff.overclock ? t.overclockOpened : t.overclockClosed}</p>}
    {!!diff.detachedNodes.length && <p>{t.detached(diff.detachedNodes.map(node => node.name).join(', '))}</p>}
    {diff.overQuotaNodes.map(({ node, quota }) => <p key={node.id}>{t.overQuota(node.name, node.limit, quota)}</p>)}
  </>;
}

/** Список изменений всегда показывается до применения: обновление по миру включает и выключает рецепты и здания. */
export function FactoryUpdatePreview({ catalog, worldName, diff, busy, onApply, onCancel }: {
  catalog: Catalog; worldName: string; diff: SnapshotDiff; busy: boolean; onApply: () => void; onCancel: () => void;
}) {
  const t = useT().factoryUpdate;
  const region = useRef<HTMLElement>(null);
  useEffect(() => { region.current?.focus(); }, []);
  return <section className="setup-preview" tabIndex={-1} ref={region} aria-label={t.region}>
    <h2>{t.title(worldName)}</h2>
    <SnapshotDiffLines catalog={catalog} diff={diff} nothing={t.nothing} />
    <div className="setup-actions"><button type="button" className="primary-button" disabled={busy} onClick={onApply}>{t.apply}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>{t.cancel}</button></div>
  </section>;
}
