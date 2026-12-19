import { useState } from 'react';
import { format } from './controls';
import { useT } from './i18n';
import { lazyText, type LazyText } from './i18n/localized';

export type CopyNotice = { text: LazyText; error: boolean; value: number; label: string };

export function ManualCopyField({ value, label }: { value: number; label: string }) {
  const t = useT();
  return <input aria-label={t.construction.manualCopyLabel(label)} readOnly value={String(value)} onFocus={e => e.currentTarget.select()} />;
}

/** With `onNotice` the caller shows the result itself, so the number's row never changes size. `tight` drops the space before the suffix. */
export function CopyNumber({ value, label, suffix = '', tight = false, onNotice }: { value: number; label: string; suffix?: string; tight?: boolean; onNotice?: (notice: CopyNotice) => void }) {
  const t = useT();
  const [notice, setNotice] = useState<CopyNotice | null>(null);
  const copy = async () => {
    let result: CopyNotice;
    try {
      await navigator.clipboard.writeText(String(value));
      result = { text: lazyText(m => m.construction.copied), error: false, value, label };
    } catch { result = { text: lazyText(m => m.construction.copyFailed), error: true, value, label }; }
    if (onNotice) onNotice(result); else setNotice(result);
  };
  return <span><button type="button" className="copy-value" title={t.construction.copyLabel(label)} aria-label={t.construction.copyLabel(label)} onClick={() => void copy()}>{value !== 0 && Math.abs(value) < 1e-6 ? value.toExponential(3) : format(value, 6)}{suffix && `${tight ? '' : ' '}${suffix}`}</button>{notice && <small role={notice.error ? 'alert' : 'status'}>{notice.text.render(t)}{notice.error && <ManualCopyField value={value} label={label} />}</small>}</span>;
}
