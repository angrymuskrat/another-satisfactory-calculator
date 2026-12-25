import type { Catalog, ProductionVariants, Result } from '../../../packages/domain/types';

export const REPORT_CACHE_KEY = 'planovy-otdel:report-cache:v1';
export interface ReportIdentity { scope: string; planJson: string; catalogVersion: string; solverBuild: string }
export type CachedReport =
  | { kind: 'hit'; report: ProductionVariants; acceptedId: string | null; savedAt: string; planHash: string }
  | { kind: 'miss' } | { kind: 'corrupt' };

const MAX_ENTRIES = 10;
const MAX_ENTRY_LENGTH = 1_048_576;
const MAX_TOTAL_LENGTH = 2 * 1_048_576;
const STATUS_SET: Record<Result['status'], true> = { optimal: true, approximate: true, infeasible: true, unbounded: true, error: true, timeout: true };
const STATUSES = Object.keys(STATUS_SET);

interface StoredEntry {
  scope: string; planHash: string; catalogVersion: string; solverBuild: string;
  accepted?: { id: string; planHash: string }; report: unknown; savedAt: string;
}

/** `catalog.version` не меняется, пока планы совместимы, и сама по себе не отличает отчёт по данным прежней сборки игры. */
export const reportCatalogVersion = ({ version, provenance }: Pick<Catalog, 'version' | 'provenance'>) => `${version}@${provenance.steamBuildId ?? ''}`;

export function reportCacheScope(owner: string | null, factoryId: string | null): string {
  const place = factoryId === null ? 'draft' : `factory:${encodeURIComponent(factoryId)}`;
  if (owner === null) return factoryId === null ? 'guest' : `guest:${place}`;
  return `user:${encodeURIComponent(owner)}:${place}`;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, item]) => [key, sortKeys(item)]));
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

async function planDigest(planJson: string): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(JSON.parse(planJson)));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

function validResult(result: unknown): boolean {
  return isRecord(result) && typeof result.status === 'string' && STATUSES.includes(result.status)
    && ['products', 'steps', 'resources', 'warnings', 'diagnostics'].every(key => Array.isArray(result[key]));
}

function validVariant(variant: unknown): boolean {
  return isRecord(variant) && typeof variant.id === 'string' && isRecord(variant.label) && typeof variant.label.code === 'string'
    && isRecord(variant.plan) && validResult(variant.result);
}

function validReport(report: unknown): report is ProductionVariants {
  if (!isRecord(report) || !Array.isArray(report.variants) || !report.variants.every(validVariant)) return false;
  if (!report.variants.length && !isRecord(report.pareto)) return false;
  return report.workingPlans === undefined || (Array.isArray(report.workingPlans) && report.workingPlans.every(validVariant));
}

function validEnvelope(entry: unknown): entry is StoredEntry {
  return isRecord(entry) && ['scope', 'planHash', 'catalogVersion', 'solverBuild', 'savedAt'].every(key => typeof entry[key] === 'string')
    && 'report' in entry
    && (entry.accepted === undefined || (isRecord(entry.accepted) && typeof entry.accepted.id === 'string' && typeof entry.accepted.planHash === 'string'));
}

type Parsed = { kind: 'none' } | { kind: 'corrupt' } | { kind: 'ok'; entries: StoredEntry[] };

function parseStored(raw: string | null): Parsed {
  if (raw === null) return { kind: 'none' };
  try {
    const stored: unknown = JSON.parse(raw);
    if (!isRecord(stored) || !Array.isArray(stored.entries) || !stored.entries.every(validEnvelope)) return { kind: 'corrupt' };
    return { kind: 'ok', entries: stored.entries };
  } catch { return { kind: 'corrupt' }; }
}

export async function readCachedReport(storage: Pick<Storage, 'getItem'>, identity: ReportIdentity): Promise<CachedReport> {
  let raw: string | null;
  try { raw = storage.getItem(REPORT_CACHE_KEY); } catch { return { kind: 'miss' }; }
  const parsed = parseStored(raw);
  if (parsed.kind === 'none') return { kind: 'miss' };
  if (parsed.kind === 'corrupt') return { kind: 'corrupt' };
  let hash: string;
  try { hash = await planDigest(identity.planJson); } catch { return { kind: 'miss' }; }
  const entry = parsed.entries.find(item => item.scope === identity.scope && item.catalogVersion === identity.catalogVersion
    && item.solverBuild === identity.solverBuild && (item.planHash === hash || item.accepted?.planHash === hash));
  if (!entry) return { kind: 'miss' };
  if (!validReport(entry.report) || Number.isNaN(Date.parse(entry.savedAt))) return { kind: 'corrupt' };
  const acceptedId = entry.accepted?.planHash === hash ? entry.accepted.id : null;
  return { kind: 'hit', report: entry.report, acceptedId, savedAt: entry.savedAt, planHash: entry.planHash };
}

let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

export function writeCachedReport(storage: Pick<Storage, 'getItem' | 'setItem'>, entry: ReportIdentity & {
  report: ProductionVariants; accepted?: { id: string; planJson: string }; savedAt: string;
  /** Hash of the plan the report was calculated for, when the caller only knows it from a restored entry. */
  planHash?: string;
}, isCurrent: () => boolean = () => true): Promise<'saved' | 'too-large' | 'failed' | 'skipped'> {
  return enqueue(async () => {
    try {
      const stored: StoredEntry = {
        scope: entry.scope, planHash: entry.planHash ?? await planDigest(entry.planJson), catalogVersion: entry.catalogVersion,
        solverBuild: entry.solverBuild, report: entry.report, savedAt: entry.savedAt,
        ...(entry.accepted ? { accepted: { id: entry.accepted.id, planHash: await planDigest(entry.accepted.planJson) } } : {}),
      };
      if (JSON.stringify(stored).length > MAX_ENTRY_LENGTH) return 'too-large';
      if (!isCurrent()) return 'skipped';
      const previous = parseStored(storage.getItem(REPORT_CACHE_KEY));
      const others = (previous.kind === 'ok' ? previous.entries : []).filter(item => item.scope !== stored.scope)
        .sort((a, b) => (a.savedAt < b.savedAt ? -1 : a.savedAt > b.savedAt ? 1 : 0));
      const serialize = () => JSON.stringify({ entries: [...others, stored] });
      while (others.length >= MAX_ENTRIES) others.shift();
      let raw = serialize();
      while (raw.length > MAX_TOTAL_LENGTH && others.length) { others.shift(); raw = serialize(); }
      storage.setItem(REPORT_CACHE_KEY, raw);
      return 'saved';
    } catch { return 'failed'; }
  });
}

export function clearOwnerReports(storage: Pick<Storage, 'getItem' | 'setItem'>, owner: string): Promise<void> {
  const prefix = `user:${encodeURIComponent(owner)}:`;
  return enqueue(async () => {
    try {
      const parsed = parseStored(storage.getItem(REPORT_CACHE_KEY));
      if (parsed.kind === 'none') return;
      const kept = parsed.kind === 'ok' ? parsed.entries.filter(item => !item.scope.startsWith(prefix)) : [];
      if (parsed.kind === 'corrupt' || kept.length !== parsed.entries.length) storage.setItem(REPORT_CACHE_KEY, JSON.stringify({ entries: kept }));
    } catch { /* the cache is recomputable */ }
  });
}

export function setUserItem(storage: Pick<Storage, 'setItem' | 'removeItem'>, key: string, value: string): void {
  try { storage.setItem(key, value); }
  catch {
    storage.removeItem(REPORT_CACHE_KEY);
    storage.setItem(key, value);
  }
}
