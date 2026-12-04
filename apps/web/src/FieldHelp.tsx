import type { ReactNode } from 'react';
import { CircleHelp } from 'lucide-react';
import { useT } from './i18n';

/** Пояснение по запросу. Предупреждение о введённых данных сюда не кладётся: свёрнутым его никто не увидит. */
export function FieldHelp({ label, children }: { label: string; children: ReactNode }) {
  const t = useT();
  return <details className="field-help">
    <summary className="field-help-toggle"><CircleHelp size={14} aria-hidden="true" /><span>{t.controls.help}</span><span className="sr-only">: {label}</span></summary>
    <div className="field-help-body">{children}</div>
  </details>;
}
