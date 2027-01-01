import { useEffect, useRef } from 'react';
import type { Catalog } from '../../../packages/domain/types';
import { AMPLIFIER_MILESTONE, WELLS_MILESTONE, type SnapshotDiff } from '../../../packages/domain/factoryWorld';
import { extractorName } from './extractorName';
import { useT } from './i18n';
import { formatNumber } from './i18n/format';
import { gameName } from './i18n/gameNames';

const LONG_LIST = 8;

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
  const line = (kind: typeof kinds[number], ids: string[], short: (kind: string, list: string) => string, long: (kind: string, count: number) => string) => {
    const list = ids.map(names[kind]).join(', ');
    return ids.length > LONG_LIST ? <details key={kind} className="diff-more"><summary>{long(t.kinds[kind], ids.length)}</summary><p>{list}</p></details> : <p key={kind}>{short(t.kinds[kind], list)}</p>;
  };
  return <>
    {diff.empty && <p>{nothing}</p>}
    {opened.map(kind => line(kind, diff.added[kind], t.opens, t.opensMany))}
    {!!(diff.added.recipes.length || diff.added.buildings.length) && <p className="hint">{t.opensHint}</p>}
    {closed.map(kind => line(kind, diff.removed[kind], t.closes, t.closesMany))}
    {!!closed.length && <p className="hint">{t.closesHint}</p>}
    {diff.belt && <p>{t.belt(transport('belt', diff.belt[0]), transport('belt', diff.belt[1]))}</p>}
    {diff.pipe && <p>{t.pipe(transport('pipe', diff.pipe[0]), transport('pipe', diff.pipe[1]))}</p>}
    {diff.overclock !== undefined && <p>{diff.overclock ? t.overclockOpened : t.overclockClosed}</p>}
    {!!diff.detachedNodes.length && <p>{t.detached(diff.detachedNodes.map(node => node.name).join(', '))}</p>}
    {diff.overQuotaNodes.map(({ node, quota }) => <p key={node.id}>{t.overQuota(node.name, formatNumber(node.limit, 4), formatNumber(quota, 4))}</p>)}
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
