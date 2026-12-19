import { useState } from 'react';
import { format } from './controls';
import { useT } from './i18n';
import { lazyText, type LazyText } from './i18n/localized';

export function CopyNumber({ value, label, suffix = '' }: { value: number; label: string; suffix?: string }) {
  const t = useT();
  const [notice, setNotice] = useState<{ text: LazyText; error: boolean } | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(String(value));
      setNotice({ text: lazyText(m => m.construction.copied), error: false });
    } catch { setNotice({ text: lazyText(m => m.construction.copyFailed), error: true }); }
  };
  return <span><button type="button" className="copy-value" title={t.construction.copyLabel(label)} aria-label={t.construction.copyLabel(label)} onClick={() => void copy()}>{value !== 0 && Math.abs(value) < 1e-6 ? value.toExponential(3) : format(value, 6)}{suffix && ` ${suffix}`}</button>{notice && <small role={notice.error ? 'alert' : 'status'}>{notice.text.render(t)}{notice.error && <input aria-label={t.construction.manualCopyLabel(label)} readOnly value={String(value)} onFocus={e => e.currentTarget.select()} />}</small>}</span>;
}
