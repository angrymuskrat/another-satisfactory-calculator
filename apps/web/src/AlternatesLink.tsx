import { useContext } from 'react';
import type { Catalog } from '../../../packages/domain/types';
import { alternatesOf } from './alternateGroups';
import { ItemLink } from './ItemLink';
import { ItemPageContext } from './screenUrl';
import { useT } from './i18n';
import { gameName } from './i18n/gameNames';
import { AlternatesContext } from './useAlternates';

export function AlternatesLink({ catalog, itemId }: { catalog: Catalog; itemId: string }) {
  const t = useT();
  const alternates = useContext(AlternatesContext), openItem = useContext(ItemPageContext);
  const count = alternates?.kind === 'ready' ? alternatesOf(catalog, alternates.report, itemId).length : 0;
  if (!openItem || !count) return null;
  return <span className="alternates-link"><ItemLink catalog={catalog} itemId={itemId}>{t.alternatesRanking.itemLink(gameName('item', itemId, itemId), count)}</ItemLink></span>;
}
