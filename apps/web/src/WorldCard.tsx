import type { ReactNode } from 'react';
import type { Catalog } from '../../../packages/domain/types';
import type { World } from '../../../packages/domain/worlds';
import { useT } from './i18n';
import { gameName } from './i18n/gameNames';
import { worldFacts } from './worldsPage';

/** `form` раскрывается под шапкой (новая фабрика), `ask` — над подвалом (удаление мира), `children` — строки фабрик. */
export function WorldCard({ catalog, world, factories, behind, primary, saved, excess, disabled, onEdit, onNew, onDelete, form, ask, children }: {
  catalog: Catalog; world: World; factories: number; behind: number; primary: boolean; saved: string; excess: string[]; disabled: boolean;
  onEdit: (trigger: HTMLButtonElement) => void; onNew: (trigger: HTMLButtonElement) => void; onDelete: (trigger: HTMLButtonElement) => void;
  form?: ReactNode; ask?: ReactNode; children?: ReactNode;
}) {
  const t = useT().worlds, facts = worldFacts(catalog, world), titleId = `world-${world.id}`;
  const share = ([opened, total]: [number, number]) => <><span className="world-number">{opened}</span> {t.of} <span className="world-number">{total}</span></>;
  const transport = (kind: 'belt' | 'pipe', id: string) => { const found = (kind === 'belt' ? catalog.belts : catalog.pipes).find(entry => entry.id === id); return found ? gameName(kind, found.id, found.name) : id; };
  return <section className="panel world-card" aria-labelledby={titleId}>
    <div className="world-head">
      <div><h2 id={titleId} tabIndex={-1}>{world.name}</h2><p className="world-sub">{t.factoriesCount(factories, behind)}</p></div>
      <div className="world-actions">
        <button type="button" className="secondary-button" disabled={disabled} aria-label={t.editProgress(world.name)} onClick={e => onEdit(e.currentTarget)}>{t.editProgressShort}</button>
        <button type="button" className={primary ? 'primary-button' : 'secondary-button'} disabled={disabled} aria-label={t.newFactoryIn(world.name)} onClick={e => onNew(e.currentTarget)}>{t.newFactory}</button>
      </div>
    </div>
    <dl className="world-facts">
      <div><dt>{t.facts.recipes}</dt><dd>{share(facts.recipes)}</dd></div>
      <div><dt>{t.facts.alternates}</dt><dd>{share(facts.alternates)}</dd></div>
      <div><dt>{t.facts.buildings}</dt><dd>{share(facts.buildings)}</dd></div>
      <div><dt>{t.facts.belt}</dt><dd>{transport('belt', facts.beltId)}</dd></div>
      <div><dt>{t.facts.pipe}</dt><dd>{transport('pipe', facts.pipeId)}</dd></div>
      <div><dt>{t.facts.overclock}</dt><dd>{t.overclockState(facts.overclock)}</dd></div>
      {!!facts.nodes && <div><dt>{t.facts.nodes}</dt><dd><span className="world-number">{facts.nodes}</span></dd></div>}
    </dl>
    {excess.map(line => <p className="world-excess" key={line}>{line}</p>)}
    {form}
    {factories ? <ul className="factory-list">{children}</ul> : <p className="world-none">{t.awaitingFirst}</p>}
    {ask}
    <div className="world-foot"><span className="world-sub">{saved}</span>
      <button type="button" className="text-button danger" disabled={disabled} aria-label={t.deleteWorldOf(world.name)} onClick={e => onDelete(e.currentTarget)}>{t.deleteWorld}</button></div>
  </section>;
}
