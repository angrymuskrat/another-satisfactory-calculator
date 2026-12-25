import type { ReactNode } from 'react';
import type { Catalog } from '../../../packages/domain/types';
import { AlternatesContext, useAlternates } from './useAlternates';
import type { useSolver } from './useSolver';

/** Состояние оценки живёт здесь, а не в `App`: её ход перерисовывает только читателей контекста, а не таблицы результата. */
export function AlternatesProvider({ catalog, solver, scope, children }: { catalog: Catalog; solver: ReturnType<typeof useSolver>; scope: string; children: ReactNode }) {
  return <AlternatesContext.Provider value={useAlternates(catalog, solver, scope)}>{children}</AlternatesContext.Provider>;
}
