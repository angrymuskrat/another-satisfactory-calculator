import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { format } from './controls';
import { useT } from './i18n';
import { lazyText, type LazyText } from './i18n/localized';

export type CopyNotice = { text: LazyText; error: boolean; value: number; label: string; button: HTMLButtonElement };

/** With `onClose` the field takes the focus and reports when the player is done with it. */
export function ManualCopyField({ value, label, onClose }: { value: number; label: string; onClose?: (reason: 'escape' | 'blur') => void }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const closable = !!onClose;
  useEffect(() => { if (closable) { input.current?.focus(); input.current?.select(); } }, [closable, value, label]);
  // On a switch to another window the blurred field stays the active element of the page.
  return <input ref={input} aria-label={t.construction.manualCopyLabel(label)} readOnly value={String(value)} onFocus={e => e.currentTarget.select()}
    onKeyDown={e => { if (onClose && e.key === 'Escape') { e.preventDefault(); onClose('escape'); } }}
    onBlur={e => { if (document.activeElement !== e.currentTarget) onClose?.('blur'); }} />;
}

/** With `onNotice` the caller shows the result itself, so the number's row never changes size. `tight` drops the space before the suffix. */
export function CopyNumber({ value, label, suffix = '', tight = false, onNotice }: { value: number; label: string; suffix?: string; tight?: boolean; onNotice?: (notice: CopyNotice) => void }) {
  const t = useT();
  const [notice, setNotice] = useState<CopyNotice | null>(null);
  const copy = async (event: MouseEvent<HTMLButtonElement>) => {
    const button = event.currentTarget;
    let result: CopyNotice;
    try {
      await navigator.clipboard.writeText(String(value));
      result = { text: lazyText(m => m.construction.copied), error: false, value, label, button };
    } catch { result = { text: lazyText(m => m.construction.copyFailed), error: true, value, label, button }; }
    if (onNotice) onNotice(result); else setNotice(result);
  };
  return <span><button type="button" className="copy-value" title={t.construction.copyLabel(label)} aria-label={t.construction.copyLabel(label)} onClick={event => void copy(event)}>{value !== 0 && Math.abs(value) < 1e-6 ? value.toExponential(3) : format(value, 6)}{suffix && `${tight ? '' : ' '}${suffix}`}</button>{notice && <small role={notice.error ? 'alert' : 'status'}>{notice.text.render(t)}{notice.error && <ManualCopyField value={value} label={label} />}</small>}</span>;
}
