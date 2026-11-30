import { useEffect, useState } from 'react';
import type { SchematicModel } from '../../../packages/domain/schematic';
import { useT } from './i18n';
import { lazyText, type LazyText } from './i18n/localized';
import type { MediumLayout } from './schematicElk';
import type { SchematicLayoutResponse } from './schematicLayout.worker';

export type SchematicLayoutState = { status: 'pending' } | { status: 'ready'; layout: { medium: MediumLayout; close: MediumLayout } } | { status: 'error'; message: string };
type StoredState = Exclude<SchematicLayoutState, { status: 'error' }> | { status: 'error'; message: LazyText };
const cache = new WeakMap<SchematicModel, StoredState>();

export function useSchematicLayout(graph: SchematicModel): SchematicLayoutState {
  const t = useT();
  const [state, setState] = useState<{ graph: SchematicModel; value: StoredState } | null>(null);
  useEffect(() => {
    if (cache.has(graph)) return;
    let worker: Worker;
    const failure = (message = lazyText(m => m.useSchematicLayout.failed)): StoredState => ({ status: 'error', message });
    try { worker = new Worker(new URL('./schematicLayout.worker.ts', import.meta.url), { type: 'module' }); }
    catch { setState({ graph, value: failure() }); return; }
    const requestId = 1;
    const finish = (value: StoredState) => {
      worker.terminate();
      if (value.status === 'ready') cache.set(graph, value);
      setState({ graph, value });
    };
    worker.onmessage = (event: MessageEvent<SchematicLayoutResponse>) => {
      if (event.data.id !== requestId) return;
      const data = event.data;
      finish('layout' in data ? { status: 'ready', layout: data.layout } : failure('errorKey' in data ? lazyText(m => m.schematicLayoutWorker[data.errorKey]) : undefined));
    };
    worker.onerror = () => finish(failure());
    worker.onmessageerror = () => finish(failure());
    worker.postMessage({ id: requestId, graph });
    return () => worker.terminate();
  }, [graph]);
  const value = cache.get(graph) ?? (state?.graph === graph ? state.value : { status: 'pending' as const });
  return value.status === 'error' ? { status: 'error', message: value.message.render(t) } : value;
}
