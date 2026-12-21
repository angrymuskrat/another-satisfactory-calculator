import type { BuildFilter } from '../../../packages/domain/buildFilter';
import { useT } from './i18n';

export function BuildFilterSwitch({ filter, onFilter }: { filter: BuildFilter; onFilter: (filter: BuildFilter) => void }) {
  const t = useT().construction;
  const options = [['all', t.filterAll], ['built', t.filterBuilt], ['next', t.filterNext]] as const;
  return <div className="segmented" role="group" aria-label={t.filterLabel}>
    {options.map(([value, label]) => <button type="button" key={value} aria-pressed={filter === value} onClick={() => onFilter(value)}>{label}</button>)}
  </div>;
}

export function BuildFilterEmpty({ filter, onFilter }: { filter: BuildFilter; onFilter: (filter: BuildFilter) => void }) {
  const t = useT().construction;
  return <p className="hint" role="status">{filter === 'built' ? t.filterEmptyBuilt : t.filterEmptyNext} <button type="button" className="text-button" onClick={() => onFilter('all')}>{t.filterShowAll}</button></p>;
}
