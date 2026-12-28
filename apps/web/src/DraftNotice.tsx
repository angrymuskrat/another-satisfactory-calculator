import { useState } from 'react';
import type { Catalog, Plan } from '../../../packages/domain/types';
import { createFactory, createWorld } from '../../../packages/domain/worlds';
import { useT } from './i18n';
import { errorText } from './i18n/errorText';
import { lazyText, type LazyText } from './i18n/localized';
import { randomId } from './randomId';
import type { useWorldWorkspace } from './useWorldWorkspace';

export function DraftNotice({ catalog, plan, store, exclusive, onSaved }: {
  catalog: Catalog; plan: Plan; store: ReturnType<typeof useWorldWorkspace>;
  exclusive: <T>(action: () => Promise<T>) => Promise<T>; onSaved: (factoryId: string) => Promise<void>;
}) {
  const t = useT();
  const [chosen, setChosen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<LazyText | null>(null);
  const { worlds } = store.workspace;
  const worldId = [chosen, plan.world?.id, worlds[0]?.id].find(id => id === '' || worlds.some(w => w.id === id)) ?? '';
  const save = async () => {
    setSaving(true); setError(null);
    try {
      const id = randomId(), named = { ...plan, name: plan.name.trim() || t.app.defaultPlanName };
      const created = worldId ? null : createWorld(catalog, t.worlds.newWorldName, randomId(), named);
      await store.update(current => ({ ...current, worlds: created ? [...current.worlds, created] : current.worlds,
        factories: [...current.factories, createFactory(named, id, created ?? current.worlds.find(w => w.id === worldId))] }));
      await onSaved(id);
    } catch (e) { setError(lazyText(m => errorText(e, m, m.draftNotice.saveFailed))); setSaving(false); }
  };
  return <form className="panel draft-notice" onSubmit={e => { e.preventDefault(); void exclusive(save); }}>
    <p>{store.ownerId ? t.draftNotice.account : t.draftNotice.guest}</p>
    <label><span className="field-label">{t.draftNotice.world}</span><select aria-label={t.draftNotice.world} value={worldId} onChange={e => setChosen(e.target.value)}>
      {worlds.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}<option value="">{t.draftNotice.newWorld}</option></select></label>
    <button type="submit" className="secondary-button" disabled={saving || store.busy}>{t.draftNotice.save}</button>
    {error && <p role="alert" className="form-error">{error.render(t)}</p>}
  </form>;
}
