import { useContext, type ReactNode } from 'react';
import type { Catalog } from '../../../packages/domain/types';
import { ItemPageContext } from './screenUrl';
import { gameName } from './i18n/gameNames';

export function ItemLink({ catalog, itemId, children }: { catalog: Catalog; itemId: string; children?: ReactNode }) {
  const openItem = useContext(ItemPageContext);
  const item = catalog.items.find(entry => entry.id === itemId);
  const text = children ?? gameName('item', itemId, item?.name ?? itemId);
  return openItem && item ? <button type="button" className="item-link" onClick={event => openItem(itemId, event.currentTarget)}>{text}</button> : <>{text}</>;
}
