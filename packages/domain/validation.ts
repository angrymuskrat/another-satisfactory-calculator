import { MAX_CLOCK_PERCENT, MIN_CLOCK_PERCENT, purity, well } from './gameMechanics';
import { z } from 'zod';
import type { Plan } from './types';
import { DomainError, msg, type Message, type MessageCode } from './messages';
import { validatePlanSharedResources } from './sharedResources';
const reasons = new Set<string>();
/** Zod carries only a string for a failed check, so our own checks pass their message code through it. */
const reason = (code: MessageCode) => { reasons.add(code); return code; };
const id = z.string().min(1).max(200);
const quantity = z.number().finite().min(0).max(1e9);
const positive = quantity.gt(0);
const clock = z.number().finite().min(MIN_CLOCK_PERCENT).max(MAX_CLOCK_PERCENT);
const nodePurity = z.literal([purity.impure, purity.normal, purity.pure]);
const uniqueIds = z.array(id).max(5000).refine(ids => new Set(ids).size === ids.length, reason('validation.duplicateIds'));
export const worldSnapshotSchema = z.strictObject({
  id, revision: z.number().int().min(1), unlockedRecipeIds: uniqueIds, unlockedBuildingIds: uniqueIds,
  beltId: id, pipeId: id, overclockUnlocked: z.boolean(), unlockedMilestoneIds: uniqueIds,
  resourceNodes: z.array(z.strictObject({ id, name: z.string().trim().min(1).max(120), itemId: id, limit: quantity }))
    .max(1000).refine(nodes => new Set(nodes.map(node => node.id)).size === nodes.length, reason('validation.duplicateSharedNodes')).optional(),
});
export const planSchema = z.strictObject({
  recipeProgress: z.strictObject({ unlockIds: uniqueIds }).optional(),
  batch: z.strictObject({ minutes: positive, items: z.array(z.strictObject({ itemId: id, required: quantity, stock: quantity })).min(1).max(256).refine(items => new Set(items.map(i => i.itemId)).size === items.length, reason('validation.duplicateBatchItem')) }).optional(),
  lines: z.array(z.strictObject({ id, name: z.string().max(120), recipeId: id, count: z.number().int().min(1).max(1000000), clock, somersloops: z.number().int().min(0).max(4), duty: z.number().finite().min(0).max(1), locked: z.boolean() })).max(512).refine(lines => new Set(lines.map(l => l.id)).size === lines.length, reason('validation.duplicateLine')).optional(),
  expansion: z.enum(['keep', 'add', 'rebuild']).optional(),
  somersloopBudget: z.number().int().min(0).max(1000000).optional(),
  exports: z.array(z.strictObject({ itemId: id, limit: quantity, name: z.string().max(120) })).max(256).refine(items => new Set(items.map(i => i.itemId)).size === items.length, reason('validation.duplicateExport')).optional(),
  world: worldSnapshotSchema.optional(),
  schemaVersion: z.literal(1), catalogVersion: id, name: z.string().min(1).max(120),
  mode: z.enum(['maximize', 'target']), policy: z.enum(['proportional', 'priority', 'weighted']),
  targets: z.array(z.strictObject({ itemId: id, rate: quantity, weight: positive, scale: positive,
    minRate: quantity.optional(), maxRate: quantity.nullable().optional(),
  }).refine(t => t.maxRate == null || (t.minRate ?? 0) <= t.maxRate, reason('validation.minAboveMax'))).min(1).max(256)
    .refine(targets => new Set(targets.map(t => t.itemId)).size === targets.length, reason('validation.duplicateTarget')),
  sources: z.array(z.strictObject({
    id, name: z.string().max(120).optional(), notes: z.string().max(2000).optional(), reserve: quantity.optional(), sharedNodeId: id.optional(), importPower: quantity.nullable().optional(),
    well: z.strictObject({ satellites: z.array(z.strictObject({ purity: nodePurity, count: z.number().int().min(1).max(100) })).min(1).max(32) }).optional(),
    itemId: id, kind: z.enum(['flow', 'node', 'well']), limit: quantity.nullable(),
    count: z.number().int().min(1).max(10000), purity: nodePurity,
    minerId: z.string().max(200), clock,
  })).max(512).refine(sources => new Set(sources.map(s => s.id)).size === sources.length, reason('validation.duplicateSources')),
  settings: z.strictObject({
    processFluidsOnSite: z.boolean().optional(),
    pareto: z.boolean().optional(),
    inputLimits: z.record(id, quantity.nullable()).refine(values => Object.keys(values).length <= 1000).optional(),
    selfSupply: z.enum(['coal', 'crude-oil', 'uranium']).optional(),
    beltRouting: z.strictObject({ enabled: z.boolean(), maxDepth: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]) }).optional(),
    variantOptions: z.strictObject({ outputLoss: z.number().finite().min(0).max(99), extraMachines: z.number().int().min(0).max(1000), simplerExtraPercent: z.number().int().min(0).max(1000).optional() }).optional(),
    smoothPowerExtraMachines: z.number().int().min(0).max(1000).optional(),
    resourcesFirst: z.boolean().optional(),
    recipesFirst: z.strictObject({ extraPercent: z.number().int().min(0).max(1000) }).optional(),
    enabledRecipeIds: uniqueIds, enabledBuildingIds: uniqueIds, beltId: id, pipeId: id,
    clock,
    resourcePolicy: z.enum(['listed-only', 'unlimited-unlisted']), objective: z.enum(['power', 'smooth-power', 'resources', 'buildings']),
    peakPowerLimit: quantity.nullable().optional(), powerReserve: quantity.optional(),
    buildingLimits: z.record(id, z.number().int().min(0).max(1000000)).refine(values => Object.keys(values).length <= 1000).optional(),
    disabledExtractorIds: uniqueIds.optional(),
    powerLimit: quantity.nullable(), outputSlack: z.number().finite().min(0).max(100), allowSink: z.boolean(),
    resourceWeights: z.record(id, positive).refine(values => Object.keys(values).length <= 1000),
  }),
}).superRefine((plan, context) => {
  plan.sources.forEach((source, index) => {
    if (source.kind === 'well' && !source.well) context.addIssue({ code: 'custom', path: ['sources', index, 'well'], message: reason('validation.wellNeedsSatellites') });
    if (source.kind !== 'well' && source.well) context.addIssue({ code: 'custom', path: ['sources', index, 'well'], message: reason('validation.satellitesOnlyForWell') });
    if (source.kind === 'well' && !well.resourceIds.includes(source.itemId)) context.addIssue({ code: 'custom', path: ['sources', index, 'itemId'], message: reason('validation.wellResourceUnsupported') });
  });
  if (!plan.batch) plan.targets.forEach((target, index) => {
    if (target.rate === 0) context.addIssue({ code: 'custom', path: ['targets', index, 'rate'], message: reason('validation.zeroRateTarget') });
  });
  if (plan.settings.recipesFirst && (plan.settings.resourcesFirst || plan.settings.smoothPowerExtraMachines !== undefined)) {
    context.addIssue({ code: 'custom', path: ['settings', 'recipesFirst'], message: reason('validation.recipesFirstConflict') });
  }
});
/** `detail` is the message of our own check, or the Zod issue text as is; an empty path is omitted and reads as the file structure. */
export function firstIssueParams(error: z.ZodError): NonNullable<Message['params']> {
  const first = error.issues[0];
  const path = first.path.join('.');
  const detail = reasons.has(first.message) ? msg(first.message as MessageCode) : first.message;
  return path ? { path, detail } : { detail };
}
export function parsePlan(value: unknown): Plan {
  const parsed = planSchema.safeParse(value);
  if (!parsed.success) throw new DomainError('validation.invalidPlan', firstIssueParams(parsed.error));
  validatePlanSharedResources(parsed.data);
  return parsed.data;
}
