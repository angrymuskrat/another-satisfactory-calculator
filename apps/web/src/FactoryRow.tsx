import type { ReactNode } from 'react';
import { useT } from './i18n';

/** `children` — вопрос по этой строке: он раскрывается под ней, а не в отдельном окне. */
export function FactoryRow({ titleId, name, goal, open, saved, lag, recalculate, disabled, onUpdate, onOpen, onGoToPlan, onCopy, onMove, onDelete, children }: {
  titleId?: string; name: string; goal: string; open: boolean; saved: { text: string; bad: boolean }; lag: string | null; recalculate: boolean; disabled: boolean;
  onUpdate?: (trigger: HTMLButtonElement) => void; onOpen: (trigger: HTMLButtonElement) => void; onGoToPlan: () => void;
  onCopy?: () => void; onMove: (trigger: HTMLButtonElement) => void; onDelete: (trigger: HTMLButtonElement) => void; children?: ReactNode;
}) {
  const t = useT().worlds;
  return <li>
    <div className={`factory-row${open ? ' is-open' : ''}`}>
      <div><h3 id={titleId} tabIndex={-1}>{name}{open && <>{' '}<span className="factory-tag">{t.openedTag}</span></>}</h3>{goal && <p className="factory-goal">{goal}</p>}</div>
      <div className="factory-state"><span className={saved.bad ? 'is-bad' : undefined}>{saved.text}</span>
        {lag && <div className="factory-lag">{lag}</div>}{recalculate && <div className="factory-stale">{t.needsRecalculation}</div>}</div>
      <div className="factory-actions">
        {onUpdate && <button type="button" className="secondary-button" disabled={disabled} aria-label={t.updateOf(name)} onClick={e => onUpdate(e.currentTarget)}>{t.updateShort}</button>}
        {open ? <button type="button" className="secondary-button" disabled={disabled} aria-label={t.toPlanOf(name)} onClick={onGoToPlan}>{t.toPlan}</button>
          : <button type="button" className="secondary-button" disabled={disabled} aria-label={t.openFactory(name)} onClick={e => onOpen(e.currentTarget)}>{t.openShort}</button>}
        {onCopy && <button type="button" className="text-button" disabled={disabled} aria-label={t.copyOf(name)} onClick={onCopy}>{t.copyShort}</button>}
        <button type="button" className="text-button" disabled={disabled} aria-label={t.moveOf(name)} onClick={e => onMove(e.currentTarget)}>{t.moveShort}</button>
        <button type="button" className="text-button danger" disabled={disabled} aria-label={t.deleteOf(name)} onClick={e => onDelete(e.currentTarget)}>{t.deleteShort}</button>
      </div>
    </div>
    {children}
  </li>;
}
