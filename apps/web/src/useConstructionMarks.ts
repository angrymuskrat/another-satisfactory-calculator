import { useMemo, useState } from 'react';
import type { ConstructionModel } from '../../../packages/domain/construction';
import type { MachineSpan } from '../../../packages/domain/schematic';
import { sameMultiples, type MachineMultiples } from '../../../packages/solver/machineMultiples';
import { useT } from './i18n';
import { lazyText, type LazyText } from './i18n/localized';
import { changeMultiples, defaultScope, readState, updateState, withoutExcess, type SavedState } from './constructionStore';
import { markBuilt, markFirst, type BuiltRanges } from '../../../packages/domain/constructionProgress';

export { defaultScope };

/** Build marks and machine count edits of one configuration. The caller remounts on a new `model.fingerprint` or `scope`. */
export function useConstructionMarks(model: ConstructionModel, scope = defaultScope) {
  const t = useT();
  const [saved, setSaved] = useState(() => {
    try { return { state: readState(localStorage, model, scope), error: null as LazyText | null }; }
    catch { return { state: { ranges: {}, multiples: {} } as SavedState, error: lazyText(m => m.useConstructionMarks.loadFailed) as LazyText | null }; }
  });
  return useMemo(() => {
    // Storage is parsed anew on every write; a new `multiples` object would rebuild the model and lay the schematic out again.
    const settled = (state: SavedState): SavedState => sameMultiples(state.multiples, saved.state.multiples) ? { ...state, multiples: saved.state.multiples } : state;
    const update = (change: (state: SavedState) => SavedState) => {
      try {
        // After a failed write the unsaved state on the screen is the newer one.
        setSaved({ state: settled(updateState(localStorage, model, scope, saved.error ? () => change(saved.state) : change)), error: null });
      }
      catch { setSaved({ state: settled(withoutExcess(model, change(saved.state))), error: lazyText(m => m.useConstructionMarks.saveFailed) }); }
    };
    const updateRanges = (change: (ranges: BuiltRanges) => BuiltRanges) => update(state => ({ ...state, ranges: change(state.ranges) }));
    return {
      built: saved.state.ranges, multiples: saved.state.multiples, error: saved.error?.render(t) ?? '',
      mark: (parts: MachineSpan[], count: number) => updateRanges(ranges => markFirst(ranges, parts, count)),
      markParts: (parts: MachineSpan[]) => updateRanges(ranges => markBuilt(ranges, parts, true)),
      setMultiples: (change: (current: MachineMultiples) => MachineMultiples, accepts: (next: MachineMultiples) => boolean) => update(changeMultiples(change, accepts)),
    };
  }, [saved, model, scope, t]);
}
export type ConstructionMarks = ReturnType<typeof useConstructionMarks>;
