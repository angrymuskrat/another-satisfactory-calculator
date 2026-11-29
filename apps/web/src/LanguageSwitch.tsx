import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, Languages } from 'lucide-react';
import { useLocale, useT } from './i18n';
import { LOCALES, type LocaleId } from './i18n/locales';

export function LanguageSwitch({ onChoose }: { onChoose?: (id: LocaleId) => void }) {
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const current = LOCALES.find(l => l.id === locale.id) ?? LOCALES[0]!;
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus();
  }, [open]);
  if (LOCALES.length < 2) return null;
  const close = () => { setOpen(false); trigger.current?.focus(); };
  const choose = (id: LocaleId) => {
    close();
    locale.set(id);
    onChoose?.(id);
  };
  const move = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const items = [...(list.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
      : (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };
  const code = current.id.toUpperCase();
  const buttonName = t.app.languageButton(code, current.label);
  return <div className="language-switch" onKeyDown={open ? move : undefined} onBlur={e => { if (open && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
    <button ref={trigger} type="button" className="language-trigger" aria-label={buttonName} title={buttonName}
      aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen(!open)}>
      <Languages size={15} aria-hidden="true" /><span aria-hidden="true">{code}</span>
    </button>
    {open && <ul ref={list} id={menuId} className="language-menu" aria-label={t.app.languageMenu}>
      {LOCALES.map(l => <li key={l.id}><button type="button" lang={l.id} aria-current={l.id === locale.id ? 'true' : undefined} onClick={() => choose(l.id)}>
        <span>{l.label}</span>{l.id === locale.id && <Check size={14} aria-hidden="true" />}
      </button></li>)}
    </ul>}
  </div>;
}
