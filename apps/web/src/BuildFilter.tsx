import { useRef } from 'react';
import { flushSync } from 'react-dom';
import type { BuildFilter } from '../../../packages/domain/buildFilter';
import { useT } from './i18n';

const SWITCH_SELECTOR = '[data-build-filter] button[aria-pressed="true"]';

export function BuildFilterSwitch({ filter, onFilter }: { filter: BuildFilter; onFilter: (filter: BuildFilter) => void }) {
  const t = useT().construction;
  const options = [['all', t.filterAll], ['built', t.filterBuilt], ['next', t.filterNext]] as const;
  return <div className="segmented" role="group" aria-label={t.filterLabel} data-build-filter="">
    {options.map(([value, label]) => <button type="button" key={value} aria-pressed={filter === value} onClick={() => onFilter(value)}>{label}</button>)}
  </div>;
}

/** The switch serving an element: the full-screen dialog has its own, everything else uses the instruction's. */
export const filterScope = (element: Element | null) => element?.closest('dialog, .construction-panel') ?? null;
export const focusBuildFilter = (scope: Element | null) => scope?.querySelector<HTMLButtonElement>(SWITCH_SELECTOR)?.focus();

export function BuildFilterEmpty({ filter, onFilter, allBuilt, unavailable = false }: { filter: BuildFilter; onFilter: (filter: BuildFilter) => void; allBuilt: boolean; unavailable?: boolean }) {
  const t = useT().construction;
  const own = useRef<HTMLParagraphElement>(null);
  const text = filter === 'built' ? t.filterEmptyBuilt : allBuilt ? t.filterAllBuilt : unavailable ? t.filterNextUnavailable : t.filterEmptyNext;
  const showAll = () => {
    const scope = filterScope(own.current);
    flushSync(() => onFilter('all'));
    focusBuildFilter(scope);
  };
  return <p className="hint" role="status" ref={own}>{text} <button type="button" className="text-button" onClick={showAll}>{t.filterShowAll}</button></p>;
}
