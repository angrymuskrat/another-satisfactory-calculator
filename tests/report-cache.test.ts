import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Catalog, ProductionVariants, ProductionVariant } from '../packages/domain/types';
import { createDefaultPlan } from '../packages/domain/defaults';
import { emptyWorkspace } from '../packages/domain/worlds';
import catalogJson from '../packages/game-data/catalog.json';
import { ru } from '../apps/web/src/i18n/ru';
import { WORKSPACE_KEY, parseCatalogPlan, saveGuestWorkspace } from '../apps/web/src/planStorage';
import {
  REPORT_CACHE_KEY, canonicalJson, clearOwnerReports, readCachedReport, reportCacheScope, reportCatalogVersion, setUserItem, writeCachedReport,
  type ReportIdentity,
} from '../apps/web/src/reportCache';
import { largeOrder } from './largeOrderFixture';

const catalog = catalogJson as Catalog;
const MIB = 1_048_576;

function memory(quota = Infinity) {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      const used = [...data].reduce((sum, [k, v]) => sum + (k === key ? 0 : k.length + v.length), 0);
      if (used + key.length + value.length > quota) throw new DOMException('full', 'QuotaExceededError');
      data.set(key, value);
    },
    removeItem: (key: string) => { data.delete(key); },
  };
}

function variant(plan: ReturnType<typeof createDefaultPlan>, id = 'main', note = ''): ProductionVariant {
  return {
    id, label: { code: 'variant.main' } as unknown as ProductionVariant['label'], plan,
    result: {
      status: 'optimal', message: { code: 'status.optimal' }, products: [], steps: [], resources: [], surplus: [], power: 1,
      productionPower: 1, extractionPower: 0, sinkPower: 0, installedPower: 1, objectiveValue: 0, warnings: [],
      diagnostics: note ? [{ code: 'note', params: { note } }] : [], maxBalanceError: 0,
    } as unknown as ProductionVariant['result'],
  };
}
function report(plan = createDefaultPlan(catalog), note = ''): ProductionVariants { return { variants: [variant(plan, 'main', note)], equivalent: true }; }
function identity(plan = createDefaultPlan(catalog), scope = 'guest'): ReportIdentity {
  return { scope, planJson: JSON.stringify(plan), catalogVersion: 'cat-1', solverBuild: 'build-1' };
}
function entry(id: ReportIdentity, savedAt: string, rep = report()) { return { ...id, report: rep, savedAt }; }
const rawEntries = (storage: ReturnType<typeof memory>) => (JSON.parse(storage.data.get(REPORT_CACHE_KEY)!) as { entries: { scope: string }[] }).entries;

describe('кеш отчёта', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('запись и чтение того же плана, каталога и сборки → hit с тем же отчётом', async () => {
    const storage = memory(), id = identity(), rep = report();
    expect(await writeCachedReport(storage, entry(id, '2026-11-30T10:00:00Z', rep))).toBe('saved');
    expect(await readCachedReport(storage, id)).toEqual({ kind: 'hit', report: rep, acceptedId: null, savedAt: '2026-11-30T10:00:00Z', planHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  it('порядок ключей плана не влияет: отчёт контрольного заказа находится после parseCatalogPlan', async () => {
    const order = largeOrder(catalog), parsed = parseCatalogPlan(order, catalog);
    expect(JSON.stringify(parsed)).not.toBe(JSON.stringify(order));
    expect(canonicalJson(parsed)).toBe(canonicalJson(order));
    const storage = memory(), rep = report(order);
    await writeCachedReport(storage, entry(identity(order), '2026-11-30T10:00:00Z', rep));
    const read = await readCachedReport(storage, identity(parsed));
    expect(read.kind).toBe('hit');
  });

  it('принятый вариант: план варианта → hit и acceptedId; исходный план → hit и acceptedId null', async () => {
    const storage = memory(), sent = createDefaultPlan(catalog), accepted = structuredClone(sent);
    accepted.name = 'Принятый вариант';
    await writeCachedReport(storage, { ...entry(identity(sent), '2026-11-30T10:00:00Z'), accepted: { id: 'alt-2', planJson: JSON.stringify(accepted) } });
    const byAccepted = await readCachedReport(storage, identity(accepted));
    expect(byAccepted.kind === 'hit' && byAccepted.acceptedId).toBe('alt-2');
    const bySent = await readCachedReport(storage, identity(sent));
    expect(bySent.kind === 'hit' && bySent.acceptedId).toBeNull();
  });

  it('повторное принятие после восстановления по варианту оставляет исходный заказ находимым', async () => {
    const storage = memory();
    const plan = (name: string) => ({ ...createDefaultPlan(catalog), name });
    const [order, first, second] = [plan('A'), plan('B'), plan('C')];
    await writeCachedReport(storage, { ...entry(identity(order), '2026-11-30T10:00:00Z'), accepted: { id: 'b', planJson: JSON.stringify(first) } });
    const restored = await readCachedReport(storage, identity(first));
    if (restored.kind !== 'hit') throw new Error('expected a hit');
    await writeCachedReport(storage, { ...entry(identity(first), restored.savedAt, restored.report), planHash: restored.planHash, accepted: { id: 'c', planJson: JSON.stringify(second) } });
    expect(await readCachedReport(storage, identity(order))).toMatchObject({ kind: 'hit', acceptedId: null });
    expect(await readCachedReport(storage, identity(second))).toMatchObject({ kind: 'hit', acceptedId: 'c' });
  });

  it('принятый вариант с планом, равным отправленному, сохраняет acceptedId', async () => {
    const storage = memory(), plan = createDefaultPlan(catalog);
    await writeCachedReport(storage, { ...entry(identity(plan), '2026-11-30T10:00:00Z'), accepted: { id: 'economy', planJson: JSON.stringify(plan) } });
    const read = await readCachedReport(storage, identity(plan));
    expect(read.kind === 'hit' && read.acceptedId).toBe('economy');
  });

  it('другой план, версия каталога, сборка решателя, область → miss; ключа нет → miss', async () => {
    const storage = memory(), id = identity();
    expect(await readCachedReport(storage, id)).toEqual({ kind: 'miss' });
    await writeCachedReport(storage, entry(id, '2026-11-30T10:00:00Z'));
    const other = createDefaultPlan(catalog); other.name = 'Другой';
    expect(await readCachedReport(storage, identity(other))).toEqual({ kind: 'miss' });
    expect(await readCachedReport(storage, { ...id, catalogVersion: 'cat-2' })).toEqual({ kind: 'miss' });
    expect(await readCachedReport(storage, { ...id, solverBuild: 'build-2' })).toEqual({ kind: 'miss' });
    expect(await readCachedReport(storage, { ...id, scope: 'guest:f1' })).toEqual({ kind: 'miss' });
  });

  it('отчёт по данным прежней сборки игры не подходит, хотя версия каталога та же', async () => {
    const storage = memory(), older = { ...catalog, provenance: { ...catalog.provenance, steamBuildId: '1' } };
    const id = { ...identity(), catalogVersion: reportCatalogVersion(older) };
    await writeCachedReport(storage, entry(id, '2026-11-30T10:00:00Z'));
    expect(await readCachedReport(storage, id)).toMatchObject({ kind: 'hit' });
    expect(await readCachedReport(storage, { ...id, catalogVersion: reportCatalogVersion(catalog) })).toEqual({ kind: 'miss' });
  });

  it('ошибка чтения хранилища → miss, а не corrupt', async () => {
    const storage = { getItem: () => { throw new DOMException('denied', 'SecurityError'); } };
    expect(await readCachedReport(storage, identity())).toEqual({ kind: 'miss' });
  });

  it('повреждённый JSON и неизвестная форма контейнера → corrupt, ключ не переписан', async () => {
    const id = identity();
    for (const raw of ['{broken', '[]', '{"entries":"x"}', '{"entries":[{"scope":1}]}']) {
      const storage = memory(); storage.data.set(REPORT_CACHE_KEY, raw);
      expect(await readCachedReport(storage, id)).toEqual({ kind: 'corrupt' });
      expect(storage.data.get(REPORT_CACHE_KEY)).toBe(raw);
    }
  });

  const breakers: [string, (stored: any) => void][] = [
    ['savedAt не дата', e => { e.savedAt = 'вчера'; }],
    ['неизвестный статус', e => { e.report.variants[0].result.status = 'mystery'; }],
    ['workingPlans не массив', e => { e.report.workingPlans = 'x'; }],
    ['workingPlans с плохим вариантом', e => { e.report.workingPlans = [{ id: 'w' }]; }],
    ['нет label.code', e => { delete e.report.variants[0].label.code; }],
    ['plan не объект', e => { e.report.variants[0].plan = 5; }],
    ['нет products', e => { delete e.report.variants[0].result.products; }],
    ['нет steps', e => { delete e.report.variants[0].result.steps; }],
    ['нет resources', e => { delete e.report.variants[0].result.resources; }],
    ['нет warnings', e => { delete e.report.variants[0].result.warnings; }],
    ['нет diagnostics', e => { delete e.report.variants[0].result.diagnostics; }],
    ['пустые variants без pareto', e => { e.report.variants = []; }],
  ];
  it.each(breakers)('неизвестная форма отчёта (%s) → corrupt, ключ не переписан', async (_name, breakIt) => {
    const storage = memory(), id = identity();
    await writeCachedReport(storage, entry(id, '2026-11-30T10:00:00Z'));
    const stored = JSON.parse(storage.data.get(REPORT_CACHE_KEY)!);
    breakIt(stored.entries[0]);
    const raw = JSON.stringify(stored); storage.data.set(REPORT_CACHE_KEY, raw);
    expect(await readCachedReport(storage, id)).toEqual({ kind: 'corrupt' });
    expect(storage.data.get(REPORT_CACHE_KEY)).toBe(raw);
  });

  it('пустые variants с pareto → hit', async () => {
    const storage = memory(), id = identity();
    const pareto = { variants: [], equivalent: true, pareto: { attempted: 1, covered: [], pending: [], complete: false, pass: 1, failures: [] } } as ProductionVariants;
    await writeCachedReport(storage, entry(id, '2026-11-30T10:00:00Z', pareto));
    expect((await readCachedReport(storage, id)).kind).toBe('hit');
  });

  it('запись поверх повреждённого ключа начинает новый список', async () => {
    const storage = memory(), id = identity();
    storage.data.set(REPORT_CACHE_KEY, '{broken');
    expect(await writeCachedReport(storage, entry(id, '2026-11-30T10:00:00Z'))).toBe('saved');
    expect((await readCachedReport(storage, id)).kind).toBe('hit');
  });

  it('запись той же области заменяется, другой — добавляется', async () => {
    const storage = memory();
    await writeCachedReport(storage, entry(identity(undefined, 'guest'), '2026-11-30T10:00:00Z'));
    await writeCachedReport(storage, entry(identity(undefined, 'guest'), '2026-11-30T10:01:00Z'));
    await writeCachedReport(storage, entry(identity(undefined, 'guest:f1'), '2026-11-30T10:02:00Z'));
    expect(rawEntries(storage).map(item => item.scope).sort()).toEqual(['guest', 'guest:f1']);
  });

  it('11-я запись вытесняет самую старую', async () => {
    const storage = memory();
    for (let i = 0; i < 11; i++) await writeCachedReport(storage, entry(identity(undefined, `guest:f${i}`), `2026-11-30T10:${String(i).padStart(2, '0')}:00Z`));
    const scopes = rawEntries(storage).map(item => item.scope);
    expect(scopes).toHaveLength(10);
    expect(scopes).not.toContain('guest:f0');
    expect(scopes).toContain('guest:f10');
  });

  it('сумма больше 2 МиБ вытесняет самые старые', async () => {
    const storage = memory(), filler = 'x'.repeat(Math.floor(MIB * 0.6));
    for (let i = 0; i < 4; i++) {
      const id = identity(undefined, `guest:f${i}`);
      expect(await writeCachedReport(storage, entry(id, `2026-11-30T10:0${i}:00Z`, report(createDefaultPlan(catalog), filler)))).toBe('saved');
    }
    expect(storage.data.get(REPORT_CACHE_KEY)!.length).toBeLessThanOrEqual(2 * MIB);
    expect(rawEntries(storage).map(item => item.scope)).toEqual(['guest:f1', 'guest:f2', 'guest:f3']);
  });

  it('отчёт больше 1 МиБ → too-large, ключ не изменён', async () => {
    const storage = memory(), id = identity();
    await writeCachedReport(storage, entry(id, '2026-11-30T10:00:00Z'));
    const before = storage.data.get(REPORT_CACHE_KEY);
    const huge = report(createDefaultPlan(catalog), 'x'.repeat(MIB));
    expect(await writeCachedReport(storage, entry(identity(undefined, 'guest:big'), '2026-11-30T10:01:00Z', huge))).toBe('too-large');
    expect(storage.data.get(REPORT_CACHE_KEY)).toBe(before);
  });

  it('QuotaExceededError → failed, исключение не выходит, прежняя запись цела', async () => {
    const seed = memory();
    await writeCachedReport(seed, entry(identity(), '2026-11-30T10:00:00Z'));
    const before = seed.data.get(REPORT_CACHE_KEY)!;
    const tight = memory(REPORT_CACHE_KEY.length + before.length + 10);
    tight.data.set(REPORT_CACHE_KEY, before);
    expect(await writeCachedReport(tight, entry(identity(undefined, 'guest:f1'), '2026-11-30T10:01:00Z'))).toBe('failed');
    expect(tight.data.get(REPORT_CACHE_KEY)).toBe(before);
  });

  it('две записи подряд без ожидания → остаётся вторая, даже если хеш первой медленнее', async () => {
    const storage = memory(), first = createDefaultPlan(catalog), second = structuredClone(first);
    second.name = 'Новее';
    const real = crypto.subtle.digest.bind(crypto.subtle);
    let calls = 0;
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (algorithm, data) => {
      if (++calls === 1) await new Promise(resolve => setTimeout(resolve, 50));
      return real(algorithm, data);
    });
    const a = writeCachedReport(storage, entry(identity(first), '2026-11-30T10:00:00Z', report(first)));
    const b = writeCachedReport(storage, entry(identity(second), '2026-11-30T10:01:00Z', report(second)));
    expect(await Promise.all([a, b])).toEqual(['saved', 'saved']);
    vi.restoreAllMocks();
    expect(rawEntries(storage)).toHaveLength(1);
    expect((await readCachedReport(storage, identity(second))).kind).toBe('hit');
    expect(await readCachedReport(storage, identity(first))).toEqual({ kind: 'miss' });
  });

  it("clearOwnerReports('u1') удаляет только user:u1:*, в том числе после незавершённой записи", async () => {
    const storage = memory();
    await writeCachedReport(storage, entry(identity(undefined, reportCacheScope('u1', 'f1')), '2026-11-30T10:00:00Z'));
    await writeCachedReport(storage, entry(identity(undefined, reportCacheScope('u10', 'f1')), '2026-11-30T10:01:00Z'));
    await writeCachedReport(storage, entry(identity(undefined, reportCacheScope(null, null)), '2026-11-30T10:02:00Z'));
    const pending = writeCachedReport(storage, entry(identity(undefined, reportCacheScope('u1', null)), '2026-11-30T10:03:00Z'));
    await clearOwnerReports(storage, 'u1');
    expect(await pending).toBe('saved');
    expect(rawEntries(storage).map(item => item.scope).sort()).toEqual(['guest', 'user:u10:factory:f1']);
  });

  it('clearOwnerReports сбрасывает повреждённый ключ и не создаёт отсутствующий', async () => {
    const storage = memory();
    await clearOwnerReports(storage, 'u1');
    expect(storage.data.has(REPORT_CACHE_KEY)).toBe(false);
    storage.data.set(REPORT_CACHE_KEY, '{broken');
    await clearOwnerReports(storage, 'u1');
    expect(storage.data.get(REPORT_CACHE_KEY)).toBe('{"entries":[]}');
  });

  it('isCurrent вернул false к моменту записи → skipped, ключ не изменён', async () => {
    const storage = memory();
    await writeCachedReport(storage, entry(identity(), '2026-11-30T10:00:00Z'));
    const before = storage.data.get(REPORT_CACHE_KEY);
    let current = true;
    const pending = writeCachedReport(storage, entry(identity(undefined, 'guest:f1'), '2026-11-30T10:01:00Z'), () => current);
    current = false;
    expect(await pending).toBe('skipped');
    expect(storage.data.get(REPORT_CACHE_KEY)).toBe(before);
  });

  it('область сменилась во время хеширования → skipped, ключ не изменён', async () => {
    const storage = memory(), real = crypto.subtle.digest.bind(crypto.subtle);
    let current = true, release = () => {}, started = () => {};
    const hashing = new Promise<void>(resolve => { started = resolve; });
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (algorithm, data) => {
      started();
      await new Promise<void>(resolve => { release = resolve; });
      return real(algorithm, data);
    });
    const pending = writeCachedReport(storage, entry(identity(), '2026-11-30T10:00:00Z'), () => current);
    await hashing;
    current = false;
    release();
    expect(await pending).toBe('skipped');
    expect(storage.data.has(REPORT_CACHE_KEY)).toBe(false);
  });

  it('область кодирует части, чтобы разделитель в идентификаторе не склеивал владельцев', () => {
    expect(reportCacheScope(null, null)).toBe('guest');
    expect(reportCacheScope(null, 'a:b')).toBe('guest:factory:a%3Ab');
    expect(reportCacheScope('u:1', null)).toBe('user:u%3A1:draft');
    expect(reportCacheScope('u', 'f/1')).toBe('user:u:factory:f%2F1');
  });

  it('фабрика с ID draft не делит область с черновиком аккаунта и гостя', async () => {
    expect(reportCacheScope('u', 'draft')).not.toBe(reportCacheScope('u', null));
    expect(reportCacheScope(null, 'draft')).not.toBe(reportCacheScope(null, null));
    const storage = memory();
    await writeCachedReport(storage, entry(identity(undefined, reportCacheScope('u', null)), '2026-11-30T10:00:00Z'));
    await writeCachedReport(storage, entry(identity(undefined, reportCacheScope('u', 'draft')), '2026-11-30T10:01:00Z'));
    expect((await readCachedReport(storage, identity(undefined, reportCacheScope('u', null)))).kind).toBe('hit');
  });

  it('setUserItem: успешная запись кеш не трогает; нет места → кеш удалён, значение записано; без кеша → исключение', () => {
    const roomy = memory(1000);
    roomy.data.set(REPORT_CACHE_KEY, 'x'.repeat(100));
    setUserItem(roomy, 'draft', 'y'.repeat(100));
    expect(roomy.data.get(REPORT_CACHE_KEY)).toBe('x'.repeat(100));
    const storage = memory(300);
    storage.data.set(REPORT_CACHE_KEY, 'x'.repeat(250));
    setUserItem(storage, 'draft', 'y'.repeat(100));
    expect(storage.data.has(REPORT_CACHE_KEY)).toBe(false);
    expect(storage.data.get('draft')).toBe('y'.repeat(100));
    expect(() => setUserItem(storage, 'other', 'z'.repeat(500))).toThrow();
    expect(storage.data.get('draft')).toBe('y'.repeat(100));
  });

  it('saveGuestWorkspace уступает место кешу отчёта', () => {
    const workspace = emptyWorkspace(catalog.version);
    const storage = memory(WORKSPACE_KEY.length + JSON.stringify(workspace).length + 50);
    storage.data.set(REPORT_CACHE_KEY, 'x'.repeat(40));
    const raw = saveGuestWorkspace(storage, workspace, null, ru);
    expect(storage.data.has(REPORT_CACHE_KEY)).toBe(false);
    expect(storage.data.get(WORKSPACE_KEY)).toBe(raw);
  });
});
