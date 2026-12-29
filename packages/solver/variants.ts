import { usesPareto } from '../domain/searchDuration';
import type { Catalog, Plan, ProductionVariant, ProductionVariants, Result } from '../domain/types';
import { canRefine, hasSolution } from '../domain/types';
import { parsePlan } from '../domain/validation';
import { confirmFirstTier, emptyResult, solve } from './solve';
import { solvePareto } from './pareto';
import { findWorkingPlans } from './workingPlans';
import { memoizedHighs } from './memoizedHighs';
import { messageOf, msg, type Message } from '../domain/messages';

/**
 * Доля остатка срока на доказательство минимума машин. На крупном заказе оно не укладывается в первый проход,
 * а варианты строятся и от найденного плана. При продолжении планы уже показаны, и без большей доли
 * доказательство крупного заказа не закрылось бы ни в одном проходе.
 */
const SHARED_TIER_FRACTION = { first: 0.3, continued: 0.6 };

export type { ProductionVariant, ProductionVariants } from '../domain/types';
export type VariantProgress = (report: ProductionVariants, pending: ProductionVariant['id'][]) => void;
export interface VariantsMessage { report: ProductionVariants; pending: ProductionVariant['id'][]; done: boolean; requestId: string; error?: Message }

/** Все решения используют исходные ограничения; бюджет машин и порядок затрат не меняют максимум выпуска. */
export function solveVariants(catalog: Catalog, input: Plan, rawHighs: Parameters<typeof solve>[2], deadline = performance.now() + 25000, onProgress?: VariantProgress, previous?: ProductionVariants): ProductionVariants {
  if (usesPareto(input)) return solvePareto(catalog, input, rawHighs, deadline, onProgress && (report => onProgress(report, [])), previous);
  const highs = memoizedHighs(rawHighs);
  const maximum = structuredClone(input);
  const economy = structuredClone(input);
  const resources = structuredClone(input);
  const simple = structuredClone(input);
  const variants: ProductionVariant[] = [
    { id: 'maximum', label: msg(input.mode === 'maximize' && !input.batch ? 'variants.maximum' : 'variants.compact'), plan: maximum, result: emptyResult('timeout', msg('result.timeout')) },
    { id: 'economy', label: msg('variants.economy'), plan: economy, result: emptyResult('timeout', msg('result.timeout')) },
    { id: 'resources', label: msg('variants.resources'), plan: resources, result: emptyResult('timeout', msg('result.timeout')) },
    { id: 'simple', label: msg('variants.simple'), plan: simple, result: emptyResult('timeout', msg('result.timeout')) },
  ];
  try { parsePlan(input); }
  catch (error) {
    for (const variant of variants) variant.result = emptyResult('error', messageOf(error, msg('variants.invalidPlan')));
    return { variants, equivalent: false };
  }
  maximum.settings.objective = 'smooth-power';
  maximum.settings.outputSlack = 0;
  delete maximum.settings.smoothPowerExtraMachines;
  delete maximum.settings.resourcesFirst;
  delete maximum.settings.recipesFirst;
  economy.settings.objective = 'smooth-power';
  economy.settings.outputSlack = input.mode === 'maximize' && !input.batch ? input.settings.variantOptions?.outputLoss ?? 10 : 0;
  economy.settings.smoothPowerExtraMachines = input.settings.variantOptions?.extraMachines ?? 0;
  delete economy.settings.resourcesFirst;
  delete economy.settings.recipesFirst;
  resources.settings.objective = 'smooth-power';
  resources.settings.outputSlack = economy.settings.outputSlack;
  resources.settings.resourcesFirst = true;
  delete resources.settings.smoothPowerExtraMachines;
  delete resources.settings.recipesFirst;
  simple.settings.objective = 'smooth-power';
  simple.settings.outputSlack = economy.settings.outputSlack;
  simple.settings.recipesFirst = { extraPercent: input.settings.variantOptions?.simplerExtraPercent ?? 10 };
  delete simple.settings.smoothPowerExtraMachines;
  delete simple.settings.resourcesFirst;
  if (previous && (previous.variants.length !== variants.length || variants.some((v, i) => JSON.stringify(v.plan) !== JSON.stringify(previous!.variants[i].plan)))) previous = undefined;
  if (previous) for (const [i, v] of variants.entries()) v.result = previous.variants[i].result;
  const report: ProductionVariants = { variants, equivalent: false, pass: (previous?.pass ?? 0) + 1 };
  if (previous?.workingPlans) report.workingPlans = structuredClone(previous.workingPlans);
  const remaining = variants.filter(v => !previous || !hasSolution(v.result) || canRefine(v.result));
  const sharing = (input.mode === 'target' || !!input.batch) && !input.settings.beltRouting?.enabled
    ? remaining.filter(v => v.id !== 'resources') : [];
  const sharesFirstTier = sharing.length > 1;
  if (sharesFirstTier) remaining.splice(0, remaining.length, ...remaining.filter(v => v.id === 'resources'), ...sharing);
  const refresh = (pending: string[]) => {
    for (const [i, variant] of variants.entries()) {
      variant.sameAs = variants.slice(0, i).find(other => !other.sameAs
        && !other.result.searchProgress === !variant.result.searchProgress && equivalentResults(other.result, variant.result))?.id;
    }
    report.equivalent = !pending.length && variants.slice(1).every(v => v.sameAs === 'maximum')
      && variants.every(v => !v.result.searchProgress);
    onProgress?.(structuredClone(report), pending);
  };
  if (!report.workingPlans?.length) {
    const now = performance.now();
    findWorkingPlans(catalog, maximum, highs, now + Math.min(4500, (deadline - now) * .18), working => {
      (report.workingPlans ??= []).push(working);
      refresh(remaining.map(v => v.id));
    });
  }
  // Неиспользованное время варианта переходит следующим; ошибка одного варианта не стирает остальные.
  let queueStart = performance.now(), queued = 0;
  let machineStart: Record<string, number> | undefined;
  for (const [index, variant] of remaining.entries()) {
    if (sharesFirstTier && variant === sharing[0]) {
      // Эти варианты начинают с одной модели, минимума машин; её ответ они берут из кеша highs.
      // Без доказанного оптимума «Экономия энергии» и «Проще построить» считают бюджет от найденного плана.
      const now = performance.now();
      const first = confirmFirstTier(catalog, variant.plan, highs, now + (deadline - now) * (previous ? SHARED_TIER_FRACTION.continued : SHARED_TIER_FRACTION.first));
      if (!first.proven) machineStart = first.incumbent;
      queueStart = performance.now(); queued = 0;
    }
    // Доли считаются от всей очереди прохода и после общей ступени: доля уже решённого сырья достаётся последнему.
    const span = Math.max(0, deadline - queueStart);
    const until = index === remaining.length - 1 ? deadline : queueStart + span * ++queued / remaining.length;
    const result = solve(catalog, variant.plan, highs, until, { retainConfirmed: true, machineStart });
    const last = variant.result.searchProgress, next = result.searchProgress;
    const tighter = hasSolution(result) ? tighterBudget(variant.result, result) : undefined;
    if (!hasSolution(variant.result) || tighter === result || tighter === undefined && hasSolution(result) && (!next || !last
      || next.completedTiers > last.completedTiers
      || next.completedTiers === last.completedTiers && (next.currentCost ?? Infinity) < (last.currentCost ?? Infinity))) variant.result = result;
    else if (tighter === undefined && next?.stopped && next.completedTiers === last?.completedTiers) variant.result = stopRefinement(variant.result, result.message, next.stopped);
    if (variant.id !== 'maximum') variant.result = enforceVariantOutputLoss(input, variants[0].result, variant.result);
    refresh(remaining.slice(index + 1).map(v => v.id));
  }
  if (!remaining.length) refresh([]);
  return report;
}

/**
 * Меньший бюджет машин важнее числа пройденных ступеней, при равном минимуме доказанный важнее недоказанного.
 * Исключение: прежний недоказанный план того же минимума остаётся, если прошёл дальше нового — бюджет у них один.
 */
function tighterBudget(kept: Result, found: Result): Result | undefined {
  const a = kept.machineBudget, b = found.machineBudget;
  if (!a || !b || !a.unproven && !b.unproven) return undefined;
  if (a.minimum !== b.minimum && a.unproven && b.unproven) return a.minimum < b.minimum ? kept : found;
  if (a.unproven === b.unproven) return undefined;
  if (!a.unproven) return kept;
  // У доказанного результата в счёт ступеней входит сам минимум машин, у недоказанного — нет.
  const provenTiers = found.searchProgress ? found.searchProgress.completedTiers - 1 : Infinity;
  return a.minimum === b.minimum && kept.searchProgress!.completedTiers > provenTiers ? kept : found;
}

/** Прежний план не хуже найденного до сбоя, но дальше той же ступени поиск не продвинется. */
function stopRefinement(kept: Result, message: Message, stopped: 'numeric'): Result {
  return { ...kept, message, modelNotes: kept.modelNotes?.map(note => note.code === kept.message.code ? message : note),
    searchProgress: { ...kept.searchProgress!, stopped } };
}

export function enforceVariantOutputLoss(input: Plan, maximum: Result, economy: Result): Result {
  if (!input.settings.beltRouting?.enabled || input.mode !== 'maximize' || input.batch || !hasSolution(maximum) || !hasSolution(economy)) return economy;
  const weights = input.targets.map(target => target.weight / target.scale);
  const weightScale = Math.max(...weights), proportionScale = Math.max(...input.targets.map(target => target.rate));
  const scores = (result: Result) => {
    const rates = input.targets.map(target => result.products.find(product => product.itemId === target.itemId)?.rate ?? 0);
    if (input.policy === 'weighted') return [rates.reduce((sum, rate, i) => sum + rate * (weights[i] / weightScale), 0)];
    if (input.policy === 'proportional') return [Math.min(...rates.map((rate, i) => rate * (proportionScale / input.targets[i].rate)))];
    return rates;
  };
  const baseline = scores(maximum), actual = scores(economy), fraction = 1 - (input.settings.variantOptions?.outputLoss ?? 10) / 100;
  // Recheck against the displayed maximum, independently of any weaker baseline
  // found by a variant's bounded topology search. The tolerance follows the
  // scale of solver goal locks and cannot swallow a positive 1e-6/min output.
  if (baseline.some((value, i) => !Number.isFinite(value + actual[i]) || actual[i] < value * fraction - (1e-8 + Math.abs(value) * 1e-8))) {
    return emptyResult('timeout', msg('variants.outputLossUnconfirmed'));
  }
  return economy;
}

function equivalentResults(a: Result, b: Result): boolean {
  if (!hasSolution(a) || !hasSolution(b)) return false;
  // Сравниваем реальные конфигурации, потоки и мощности, а не только сумму МВт.
  const actual = (result: Result) => ({
    products: result.products, steps: result.steps, resources: result.resources,
    surplus: result.surplus, exports: result.exports ?? [], somersloops: result.somersloops ?? 0,
    power: result.power, installedPower: result.installedPower, sinkPower: result.sinkPower,
  });
  return close(actual(a), actual(b));
}

function close(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 + Math.max(Math.abs(a), Math.abs(b)) * 1e-8;
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => close(value, b[i]));
  const left = Object.entries(a); const right = b as Record<string, unknown>;
  return left.length === Object.keys(right).length && left.every(([key, value]) => Object.hasOwn(right, key) && close(value, right[key]));
}
