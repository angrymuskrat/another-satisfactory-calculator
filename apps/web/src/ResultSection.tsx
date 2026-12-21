import { createContext, useContext, type ReactNode } from 'react';
import type { OpenSections, ResultSectionId } from './resultSections';

const alwaysOpen: OpenSections = { isOpen: () => true, setOpen: () => undefined };
export const ResultSectionsContext = createContext<OpenSections>(alwaysOpen);

export function Section({ id, title, count, className = '', children, sectionRef }: { id: ResultSectionId; title: string; count?: number; className?: string; children: ReactNode; sectionRef?: React.Ref<HTMLDetailsElement> }) {
  const sections = useContext(ResultSectionsContext);
  return <details className={`result-section ${className}`} data-section={id} open={sections.isOpen(id)} onToggle={event => sections.setOpen(id, event.currentTarget.open)} ref={sectionRef}><summary><h3>{title}</h3>{count !== undefined && <span className="count-badge">{count}</span>}</summary><div className="result-section-body">{children}</div></details>;
}
