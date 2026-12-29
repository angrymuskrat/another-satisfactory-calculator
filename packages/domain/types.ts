import type { Message } from './messages';
import type { ResourcePurity } from './gameMechanics';
export interface Item {
  id: string;
  name: string;
  nameEn: string;
  category: string;
  icon?: string;
  fluid: boolean;
  raw: boolean;
  sinkable: boolean;
}
export interface Building {
  buildCost?: Ingredient[];
  id: string;
  name: string;
  nameEn: string;
  power: number;
  powerMax?: number;
  powerEstimated?: boolean;
  icon?: string;
}
export interface Ingredient { itemId: string; amount: number }
export interface Recipe {
  generation?: { power: number; family: 'coal' | 'crude-oil' | 'uranium' };
  id: string;
  name: string;
  nameEn: string;
  category: string;
  buildingId: string;
  seconds: number;
  inputs: Ingredient[];
  outputs: Ingredient[];
  alternate: boolean;
  power?: number;
  powerMax?: number;
  powerEstimated?: boolean;
}
export interface Miner {
  buildCost?: Ingredient[];
  id: string; name: string; rate: number; power: number; resourceIds: string[];
  icon?: string;
}
export interface Transport { id: string; name: string; rate: number }
export interface Catalog {
  generationPaths?: Record<string, { itemIds: string[]; recipeIds: string[] }>;
  researchTrees?: ResearchTree[];
  researchNames?: Record<string, string>;
  gamePhases?: GamePhase[];
  categorySource?: 'game-assets';
  unlocks?: Unlock[];
  version: string;
  provenance: { steamBuildId?: string; versionLabel?: string; source: string; commit: string; importedAt: string; verified: boolean; notes: string[] };
  items: Item[];
  buildings: Building[];
  recipes: Recipe[];
  miners: Miner[];
  belts: Transport[];
  pipes: Transport[];
  categories: string[];
}
export interface ResearchNode {
  schematicId: string; name: string;
  /** Клетка [столбец, строка] узла в дереве MAM из assets той же сборки. */
  coordinates?: number[];
  parents: (string | null)[]; unhiddenBy: (string | null)[];
  unresolvedCoordinates: number[][]; prerequisiteGroups: string[][];
  conditions?: string[];
}
export interface ResearchTree {
  id: string; name: string; seasonal: boolean; conditions: string[]; nodes: ResearchNode[];
}
export interface GamePhase { id: string; name: string; lastTier: number }
export interface Source {
  notes?: string;
  reserve?: number;
  sharedNodeId?: string;
  importPower?: number | null;
  well?: { satellites: { purity: ResourcePurity; count: number }[] };
  name?: string;
  id: string;
  itemId: string;
  kind: 'flow' | 'node' | 'well';
  limit: number | null;
  count: number;
  purity: ResourcePurity;
  minerId: string;
  clock: number;
}
export interface Unlock {
  sourceType?: string;
  /** Все сериализованные условия схемы распознаны; не подтверждает её покупку или внешние события. */
  selectionDependenciesKnown?: boolean;
  id: string; name: string; kind: 'hub' | 'mam' | 'other'; tier?: number;
  recipeIds: string[]; buildingIds: string[]; beltIds: string[]; pipeIds: string[];
  minerIds?: string[]; schematicIds?: string[];
  prerequisiteGroups?: string[][]; prerequisitesKnown?: boolean;
  overclock: boolean; prerequisiteIds: string[];
}
export interface WorldSnapshot {
  id: string; revision: number; unlockedRecipeIds: string[]; unlockedBuildingIds: string[];
  beltId: string; pipeId: string; overclockUnlocked: boolean; unlockedMilestoneIds: string[];
  resourceNodes?: SharedResourceNode[];
}
export interface SharedResourceNode { id: string; name: string; itemId: string; limit: number }
export interface Target { itemId: string; rate: number; weight: number; scale: number; minRate?: number; maxRate?: number | null }
export interface BeltRoutingSettings {
  enabled: boolean;
  maxDepth: 1 | 2 | 3 | 4;
}
export interface Settings {
  processFluidsOnSite?: boolean;
  pareto?: boolean;
  inputLimits?: Record<string, number | null>;
  selfSupply?: 'coal' | 'crude-oil' | 'uranium';
  beltRouting?: BeltRoutingSettings;
  variantOptions?: { outputLoss: number; extraMachines: number; simplerExtraPercent?: number };
  smoothPowerExtraMachines?: number;
  resourcesFirst?: boolean;
  /** Флаг копии плана варианта «Проще построить»: минимум разных рецептов в бюджете минимум + extraPercent%. */
  recipesFirst?: { extraPercent: number };
  enabledRecipeIds: string[];
  enabledBuildingIds: string[];
  beltId: string;
  pipeId: string;
  clock: number;
  resourcePolicy: 'listed-only' | 'unlimited-unlisted';
  objective: 'power' | 'smooth-power' | 'resources' | 'buildings';
  peakPowerLimit?: number | null;
  powerReserve?: number;
  buildingLimits?: Record<string, number>;
  disabledExtractorIds?: string[];
  powerLimit: number | null;
  outputSlack: number;
  allowSink: boolean;
  resourceWeights: Record<string, number>;
}
export interface Plan {
  recipeProgress?: { unlockIds: string[] };
  batch?: { minutes: number; items: { itemId: string; required: number; stock: number }[] };
  lines?: { id: string; name: string; recipeId: string; count: number; clock: number; somersloops: number; duty: number; locked: boolean }[];
  expansion?: 'keep' | 'add' | 'rebuild';
  somersloopBudget?: number;
  exports?: { itemId: string; limit: number; name: string }[];
  world?: WorldSnapshot;
  schemaVersion: 1;
  catalogVersion: string;
  name: string;
  mode: 'maximize' | 'target';
  policy: 'proportional' | 'priority' | 'weighted';
  targets: Target[];
  sources: Source[];
  settings: Settings;
}
export interface ProductResult { itemId: string; rate: number }
export interface StepResult {
  clock?: number;
  configurationId?: string;
  recipeId: string; cycles: number; machines: number; installedMachines: number;
  power: number; powerMax: number; inputs: ProductResult[]; outputs: ProductResult[];
}
export interface ResourceResult {
  installedMachines?: number;
  sourceId: string; itemId: string; rate: number; limit: number | null; power: number;
}
export interface Result {
  searchProgress?: { completedTiers: number; currentCost?: number; machineMinimum?: number; stopped?: 'numeric' };
  fuelProvenance?: { sources: { sourceId: string; rate: number }[]; steps: { configurationId: string; cycles: number }[] };
  generation?: { power: number; localPower: number; localPeak: number; importPower: number; reserve: number };
  beltRouting?: import('./beltRoutingResult').BeltRoutingResult;
  /** `unproven`: `minimum` is the machine count of a found plan, not a proven minimum, so a plan may use fewer. */
  machineBudget?: { minimum: number; limit: number; used: number; unproven?: true };
  exports?: ProductResult[];
  somersloops?: number;
  feasibleAlternative?: { products: ProductResult[]; fraction: number; power: number; bottlenecks: Message[] };
  status: 'optimal' | 'approximate' | 'infeasible' | 'unbounded' | 'error' | 'timeout';
  message: Message;
  products: ProductResult[];
  steps: StepResult[];
  resources: ResourceResult[];
  surplus: ProductResult[];
  power: number;
  productionPower: number;
  extractionPower: number;
  sinkPower: number;
  installedPower: number;
  objectiveValue: number;
  warnings: Message[];
  modelNotes?: Message[];
  diagnostics: Message[];
  maxBalanceError: number;
}
export const hasSolution = (result: Result | null | undefined): result is Result & { status: 'optimal' | 'approximate' } => result?.status === 'optimal' || result?.status === 'approximate';
/** A numerically stopped search is final, except on a budget from a found plan: a later pass may still prove the minimum. */
export const canRefine = (result: Result) => !!result.searchProgress && (!result.searchProgress.stopped || !!result.machineBudget?.unproven);
export interface ProductionVariant { id: string; label: Message; plan: Plan; result: Result; sameAs?: ProductionVariant['id'] }
export interface ProductionVariants { variants: ProductionVariant[]; equivalent: boolean;
  supplyGaps?: import('./supplyGap').SupplyGap[];
  blockedResidues?: ProductResult[];
  workingPlans?: ProductionVariant[];
  pass?: number;
  pareto?: { attempted: number; covered: string[]; pending: string[]; complete: boolean; pass: number; searched?: string[]; failures: { label: Message; status: Result['status']; message: Message }[] };
}
