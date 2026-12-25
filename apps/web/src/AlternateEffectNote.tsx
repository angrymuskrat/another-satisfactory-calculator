import { useContext } from 'react';
import type { Plan, Recipe } from '../../../packages/domain/types';
import { alternateEffect, alternateOutcome } from './alternateGroups';
import { useT } from './i18n';
import { AlternatesContext } from './useAlternates';

export function AlternateEffectNote({ plan, recipe }: { plan: Plan; recipe: Recipe }) {
  const t = useT();
  const text = t.alternatesRanking.effect;
  const alternates = useContext(AlternatesContext);
  const effect = alternates && alternateEffect(alternates, recipe.id);
  if (!effect || (effect.kind !== 'evaluated' && plan.settings.enabledRecipeIds.includes(recipe.id))) return null;
  if (effect.kind !== 'evaluated') return <p className="hint recipe-effect">{text[effect.kind]}{'stale' in effect && effect.stale && ` · ${text.previous}`}</p>;
  const { verdict, machines, power, weighted } = alternateOutcome(t, effect.variant);
  return <p className="hint recipe-effect"><strong>{verdict}</strong>{effect.variant.comparison && <> · {text.deltas(machines, power, weighted)}</>} · {effect.stale ? text.previous : text.current}</p>;
}
