import type { Catalog, Plan } from './types';
import { msg, type Message } from './messages';

/**
 * Подпись источника для пользователя: предмет и имя источника; без имени —
 * номер в плане, только если у предмета несколько источников. Технический ID
 * не показывается. Источник вне плана (неявный или добавленный проверкой) —
 * только название предмета.
 */
export function sourceLabel(_catalog: Catalog, plan: Plan, sourceId: string, itemId: string): Message {
  const item = { ref: 'item' as const, id: itemId };
  const index = plan.sources.findIndex(s => s.id === sourceId);
  if (index < 0) return msg('sourceLabel.item', { item });
  const source = plan.sources[index];
  const name = source.name?.trim();
  if (name) return msg('sourceLabel.named', { item, name });
  return plan.sources.filter(s => s.itemId === source.itemId).length > 1 ? msg('sourceLabel.numbered', { item, number: index + 1 }) : msg('sourceLabel.item', { item });
}
