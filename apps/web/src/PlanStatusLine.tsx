import type { ReactNode } from 'react';
import type { Catalog, ProductResult, Result } from '../../../packages/domain/types';
import { format, unit } from './controls';
import { displayNumber } from './displayNumber';
import { useT } from './i18n';
import { gameName } from './i18n/gameNames';
import { statusText } from './statusText';
import type { PlanStatus } from './planStatus';

const SHOWN_ITEMS = 3;
type Tone = 'met' | 'warn' | 'short';
const SOLVER_TONES = { ok: undefined, steel: undefined, warn: 'warn', bad: 'short' } as const;

export function PlanStatusLine({ catalog, status, result, variantTitle, children }: { catalog: Catalog; status: PlanStatus; result: Result; variantTitle?: string; children: ReactNode }) {
  const t = useT();
  const text = t.planStatus;
  const item = (id: string) => catalog.items.find(i => i.id === id);
  const name = (id: string) => gameName('item', id, item(id)?.name ?? id);
  const amount = (itemId: string, value: number) => `${name(itemId)} ${displayNumber(value)} ${unit(item(itemId))}`;
  const list = <T,>(entries: T[], show: (entry: T) => string) => entries.slice(0, SHOWN_ITEMS).map(show).join(', ') + (entries.length > SHOWN_ITEMS ? `, ${text.more(entries.length - SHOWN_ITEMS)}` : '');
  const short = status.outputs.filter(o => o.state === 'short');
  const over = status.outputs.filter(o => o.state === 'over');
  const ordered = status.outputs.some(o => o.state !== 'free');
  const items: { key: string; tone?: Tone; text: string }[] = [];
  if (short.length) items.push({ key: 'short', tone: 'short', text: text.outputShort(list(short, o => amount(o.itemId, o.wanted! - o.rate))) });
  if (over.length) items.push({ key: 'over', tone: 'warn', text: text.outputOver(list(over, o => amount(o.itemId, o.rate - o.wanted!))) });
  const { batch } = status;
  if (batch) {
    if (batch.minutes !== null) items.push({ key: 'batch', text: text.batchMinutes(format(batch.minutes, 2)) });
    else if (!batch.stalled.length) items.push({ key: 'batch', text: text.batchDone });
    if (batch.stalled.length) items.push({ key: 'stalled', tone: 'warn', text: text.batchStalled(list(batch.stalled, name)) });
  } else if (!short.length && !over.length) items.push({ key: 'output', text: ordered ? text.outputMet : text.outputFree });
  const { power, raw } = status;
  items.push(power.averageOver ? { key: 'average', tone: 'short', text: text.averageOver(format(power.average), format(power.averageLimit!)) } : { key: 'average', text: text.averagePower(format(power.average)) });
  items.push(power.peakOver ? { key: 'peak', tone: 'short', text: text.peakOver(format(power.peak), format(power.peakLimit!)) } : { key: 'peak', text: text.peakPower(format(power.peak)) });
  if (power.unknownImport) items.push({ key: 'import', tone: 'warn', text: text.unknownImport });
  const rawName = (source: { itemId: string }) => name(source.itemId);
  if (raw.over.length) items.push({ key: 'raw-over', tone: 'short', text: text.rawOver(list(raw.over, rawName)) });
  if (raw.full.length) items.push({ key: 'raw-full', tone: 'warn', text: text.rawFull(list(raw.full, rawName)) });
  if (!raw.over.length && !raw.full.length) items.push({ key: 'raw', text: raw.limited ? text.rawWithin : text.rawNoLimit });
  const flows = (entries: ProductResult[]) => list(entries, e => amount(e.itemId, e.rate));
  if (status.surplus.length) items.push({ key: 'surplus', tone: 'warn', text: text.surplus(flows(status.surplus)) });
  if (status.exports.length) items.push({ key: 'exports', tone: 'warn', text: text.exports(flows(status.exports)) });
  const solver = statusText(result, t);
  const solverTone = SOLVER_TONES[solver.tone];
  return <details className="plan-status">
    <summary>
      {variantTitle && <><strong className="plan-status-variant">{variantTitle}</strong>{' · '}</>}
      {[{ key: 'solver', tone: solverTone, text: solver.title }, ...items].map((entry, index) => <span key={entry.key} className={'plan-status-item' + (entry.tone ? ` is-${entry.tone}` : '')}>{index > 0 && ' · '}{entry.text}</span>)}
    </summary>
    <div className="plan-status-body">{children}</div>
  </details>;
}
