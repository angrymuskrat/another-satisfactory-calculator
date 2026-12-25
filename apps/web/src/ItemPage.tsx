import { useContext, useEffect, useId, useMemo, useRef, type ReactNode } from 'react';
import { ArrowLeft, Zap } from 'lucide-react';
import type { Catalog, Item, Recipe } from '../../../packages/domain/types';
import { ItemIcon } from './controls';
import { itemRecipes } from './itemRecipes';
import { ItemPageContext } from './screenUrl';
import { useT } from './i18n';
import { gameName } from './i18n/gameNames';

export function ItemPage({ catalog, item, onList, renderCard, children }: {
  catalog: Catalog; item: Item; onList: () => void; renderCard: (recipe: Recipe, heading: 'h4' | 'h5') => ReactNode; children: ReactNode;
}) {
  const t = useT();
  const openItem = useContext(ItemPageContext);
  const { produced, usedIn } = useMemo(() => itemRecipes(catalog, item.id), [catalog, item.id]);
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => titleRef.current?.focus({ preventScroll: true }), []);
  const producedId = useId();
  const usedInId = useId();
  const productHeading = (productId: string | null) => {
    if (productId === null) return <h4><Zap size={20} aria-hidden="true" />{t.recipes.powerGeneration}</h4>;
    const product = catalog.items.find(entry => entry.id === productId);
    const name = gameName('item', productId, product?.name ?? productId);
    return <h4><ItemIcon item={product} size={28} />{openItem && productId !== item.id ? <button type="button" className="item-link" onClick={() => openItem(productId)}>{name}</button> : name}</h4>;
  };
  return <>
    <button type="button" className="text-button" onClick={onList}><ArrowLeft size={16} aria-hidden="true" />{t.recipes.allRecipes}</button>
    <div className="item-page-heading"><ItemIcon item={item} size={48} /><h2 ref={titleRef} tabIndex={-1}>{gameName('item', item.id, item.name)}</h2></div>
    {children}
    <section className="item-page-section" aria-labelledby={producedId}>
      <h3 id={producedId}>{t.recipes.producedBy}</h3>
      {produced.length ? <div className="recipe-grid">{produced.map(recipe => renderCard(recipe, 'h4'))}</div>
        : <p className="hint">{item.raw ? t.recipes.minedOnly : t.recipes.noRecipes}</p>}
    </section>
    <section className="item-page-section" aria-labelledby={usedInId}>
      <h3 id={usedInId}>{t.recipes.usedIn}</h3>
      {usedIn.length ? usedIn.map(group => <div key={group.productId ?? ''} className="item-page-product">
        {productHeading(group.productId)}
        <div className="recipe-grid">{group.recipes.map(recipe => renderCard(recipe, 'h5'))}</div>
      </div>) : <p className="hint">{t.recipes.notUsed}</p>}
    </section>
  </>;
}
