import { beforeAll, describe, expect, it } from 'vitest';
import catalogData from '../packages/game-data/catalog.json';
import { createDefaultPlan } from '../packages/domain/defaults';
import { DomainError, errorString, messageOf, msg, plainText, type Message, type MessageCode } from '../packages/domain/messages';
import { parsePlan } from '../packages/domain/validation';
import { parseCatalogPlan } from '../packages/domain/worldPlanValidation';
import { createFactory, createWorld, emptyWorkspace, parseWorkspace, snapshotWorld } from '../packages/domain/worlds';
import { exportRecipeSettings, parseRecipeSettings } from '../packages/domain/recipeSettingsFile';
import { effectivePlan } from '../packages/domain/availability';
import { productionConfigurations } from '../packages/domain/production';
import { sourceCapacity } from '../packages/domain/sourceCapacity';
import { validateBeltNetwork } from '../packages/domain/beltNetwork';
import { DistributionSearch, validateDistribution } from '../packages/domain/beltRouting';
import { rendered } from './renderError';
import type { Catalog, Plan, Result } from '../packages/domain/types';
import { createHighs } from '../packages/solver/highs';
import { solve } from '../packages/solver/solve';
import { validateResult } from '../packages/solver/validate';
import { analyze, constraintCandidates } from '../packages/solver/analysis';
import { solveVariants } from '../packages/solver/variants';
import { attachSupplyDiagnosis } from '../packages/solver/diagnoseSupply';
import { buildConstruction } from '../packages/domain/construction';
import { buildSchematic } from '../packages/domain/schematic';
import { constructionDependencies } from '../packages/domain/constructionProgress';
import { sourceLabel } from '../packages/domain/sourceLabel';
import { recipeResearchReasons, researchDescription } from '../packages/domain/research';
import { buildRecipeProgress } from '../packages/domain/recipeProgress';
import { renderMessage } from '../apps/web/src/i18n/renderMessage';
import { ru } from '../apps/web/src/i18n/ru';

const catalog = catalogData as Catalog;
const ore = { ref: 'item', id: 'iron-ore' } as const;
const render = (message: Message) => renderMessage(message, ru);
const conditionalReceiver = 'Условный получатель для проверки';

const samples: { [K in MessageCode]: Message } = {
  'result.timeout': msg('result.timeout'),
  'solve.plainText': plainText('Готовый текст.'),
  'solve.unknownError': msg('solve.unknownError'),
  'solve.ratioNotPositive': msg('solve.ratioNotPositive'),
  'solve.rateTooSmall': msg('solve.rateTooSmall'),
  'solve.paretoNeedsTarget': msg('solve.paretoNeedsTarget'),
  'solve.refinementNumericFailure': msg('solve.refinementNumericFailure'),
  'solve.integerMachinesUnconfirmed': msg('solve.integerMachinesUnconfirmed'),
  'solve.integerToleranceFailure': msg('solve.integerToleranceFailure'),
  'solve.timedOutWithPlan': msg('solve.timedOutWithPlan', { machineMinimum: 12 }),
  'solve.optimalFixedClock': msg('solve.optimalFixedClock'),
  'solve.autoClockApproximate': msg('solve.autoClockApproximate'),
  'solve.noteAveragePower': msg('solve.noteAveragePower'),
  'solve.noteParetoApproximate': msg('solve.noteParetoApproximate'),
  'solve.noteSmoothPower': msg('solve.noteSmoothPower', { order: msg('solve.smoothMachinesFirst') }),
  'solve.smoothRecipesFirst': msg('solve.smoothRecipesFirst', { minimum: 15, limit: 17 }),
  'solve.smoothMachineBudget': msg('solve.smoothMachineBudget', { minimum: 15, limit: 15 }),
  'solve.smoothResourcesFirst': msg('solve.smoothResourcesFirst'),
  'solve.smoothMachinesFirst': msg('solve.smoothMachinesFirst'),
  'solve.noteConservativePower': msg('solve.noteConservativePower'),
  'solve.noteCatalogUnverified': msg('solve.noteCatalogUnverified'),
  'solve.importPowerUnknown': msg('solve.importPowerUnknown'),
  'solve.somersloopAverage': msg('solve.somersloopAverage'),
  'solve.exportsNeedConsumer': msg('solve.exportsNeedConsumer'),
  'solve.estimatedPower': msg('solve.estimatedPower'),
  'solve.sinkUnavailable': msg('solve.sinkUnavailable'),
  'solve.weightedSingleProduct': msg('solve.weightedSingleProduct'),
  'solve.batchInStock': msg('solve.batchInStock'),
  'solve.noPositiveOutput': msg('solve.noPositiveOutput'),
  'solve.sourceExhausted': msg('solve.sourceExhausted', { item: ore, source: 'Склад' }),
  'solve.powerLimitReached': msg('solve.powerLimitReached'),
  'solve.validationFailed': msg('solve.validationFailed'),
  'solve.autoClockInfeasible': msg('solve.autoClockInfeasible'),
  'solve.infeasible': msg('solve.infeasible'),
  'solve.unbounded': msg('solve.unbounded'),
  'solve.timeout': msg('solve.timeout'),
  'solve.error': msg('solve.error'),
  'solve.minimumsInfeasible': msg('solve.minimumsInfeasible'),
  'solve.checkConstraints': msg('solve.checkConstraints'),
  'solve.alternativeIncomplete': msg('solve.alternativeIncomplete'),
  'solve.weightRange': msg('solve.weightRange'),
  'variants.maximum': msg('variants.maximum'),
  'variants.compact': msg('variants.compact'),
  'variants.economy': msg('variants.economy'),
  'variants.resources': msg('variants.resources'),
  'variants.simple': msg('variants.simple'),
  'variants.invalidPlan': msg('variants.invalidPlan'),
  'variants.outputLossUnconfirmed': msg('variants.outputLossUnconfirmed'),
  'pareto.unavailable': msg('pareto.unavailable'),
  'pareto.needsTarget': msg('pareto.needsTarget'),
  'pareto.refinementLabel': msg('pareto.refinementLabel'),
  'pareto.minimumPower': msg('pareto.minimumPower'),
  'pareto.minimumItem': msg('pareto.minimumItem', { item: ore }),
  'pareto.itemCap': msg('pareto.itemCap', { item: ore, cap: 12.345678 }),
  'pareto.timedOut': msg('pareto.timedOut'),
  'workingPlans.resourceItem': msg('workingPlans.resourceItem', { item: ore }),
  'workingPlans.resources': msg('workingPlans.resources'),
  'workingPlans.machines': msg('workingPlans.machines'),
  'workingPlans.verified': msg('workingPlans.verified'),
  'beltRouting.unboundedSeed': msg('beltRouting.unboundedSeed'),
  'beltRouting.searchIncomplete': msg('beltRouting.searchIncomplete'),
  'beltRouting.compositionsNotExhausted': msg('beltRouting.compositionsNotExhausted'),
  'beltRouting.found': msg('beltRouting.found'),
  'beltRouting.routingChecked': msg('beltRouting.routingChecked'),
  'beltRouting.externalLanes': msg('beltRouting.externalLanes'),
  'beltRouting.tooManyEndpoints': msg('beltRouting.tooManyEndpoints'),
  'beltNetwork.searchLimit': msg('beltNetwork.searchLimit'),
  'beltNetwork.unknownCapacity': msg('beltNetwork.unknownCapacity'),
  'build.transportMissing': msg('build.transportMissing'),
  'build.itemMissing': msg('build.itemMissing', { id: 'no-such-item' }),
  'build.catalogVersionMismatch': msg('build.catalogVersionMismatch'),
  'build.unknownRecipesOrBuildings': msg('build.unknownRecipesOrBuildings'),
  'build.invalidRecipe': msg('build.invalidRecipe', { id: 'iron-plate' }),
  'build.unknownRecipePower': msg('build.unknownRecipePower', { id: 'iron-plate' }),
  'build.invalidRecipeIngredients': msg('build.invalidRecipeIngredients', { id: 'iron-plate' }),
  'build.minerMismatch': msg('build.minerMismatch'),
  'build.waterPurity': msg('build.waterPurity'),
  'build.reserveNeedsLimit': msg('build.reserveNeedsLimit'),
  'build.ratioRange': msg('build.ratioRange'),
  'build.selfSupplyRawOnly': msg('build.selfSupplyRawOnly', { sources: 'Склад, iron-plate' }),
  'build.noGenerator': msg('build.noGenerator'),
  'build.buildingLimitUnknown': msg('build.buildingLimitUnknown'),
  'fuelProvenance.pathsUnconfirmed': msg('fuelProvenance.pathsUnconfirmed'),
  'diagnoseSupply.missingRaw': msg('diagnoseSupply.missingRaw', { items: msg('diagnoseSupply.itemList', { 0: ore, 1: { ref: 'item', id: 'coal' } }) }),
  'diagnoseSupply.itemList': msg('diagnoseSupply.itemList', { 0: ore }),
  'diagnoseSupply.extraSupply': msg('diagnoseSupply.extraSupply'),
  'analysis.timeBudgetExhausted': msg('analysis.timeBudgetExhausted'),
  'residues.noRequiredOutput': msg('residues.noRequiredOutput'),
  'solverWorker.orderLabel': msg('solverWorker.orderLabel'),
  'solverWorker.unavailableLabel': msg('solverWorker.unavailableLabel'),
  'solverWorker.loadFailed': msg('solverWorker.loadFailed'),
  'analysis.perMinuteFluid': msg('analysis.perMinuteFluid'),
  'analysis.perMinuteItems': msg('analysis.perMinuteItems'),
  'analysis.sourceLimit': msg('analysis.sourceLimit', { source: 'Медная руда · Склад', limit: 30.5, value: 91, unit: msg('analysis.perMinuteItems') }),
  'analysis.sourceAddMiner': msg('analysis.sourceAddMiner', { source: 'Железная руда', count: 1, next: 2 }),
  'analysis.sourceAddFlow': msg('analysis.sourceAddFlow', { item: { ref: 'item', id: 'water' }, rate: 60, unit: msg('analysis.perMinuteFluid') }),
  'analysis.powerLimit': msg('analysis.powerLimit', { limit: 100, value: 200 }),
  'analysis.peakPowerLimit': msg('analysis.peakPowerLimit', { limit: 250.5, value: 501 }),
  'analysis.buildingLimit': msg('analysis.buildingLimit', { building: { ref: 'miner', id: 'miner-mk1' }, limit: 2, next: 3 }),
  'analysis.enableBuilding': msg('analysis.enableBuilding', { building: { ref: 'building', id: 'foundry' } }),
  'analysis.unlockBuilding': msg('analysis.unlockBuilding', { building: { ref: 'building', id: 'assembler' } }),
  'analysis.enableSink': msg('analysis.enableSink'),
  'analysis.enableRecipe': msg('analysis.enableRecipe', { recipe: { ref: 'recipe', id: 'alt-screw' } }),
  'analysis.unlockRecipe': msg('analysis.unlockRecipe', { recipe: { ref: 'recipe', id: 'iron-plate' } }),
  'analysis.expansionKeep': msg('analysis.expansionKeep'),
  'analysis.expansionAdd': msg('analysis.expansionAdd'),
  'analysis.expansionRebuild': msg('analysis.expansionRebuild'),
  'analysis.objectivePower': msg('analysis.objectivePower'),
  'analysis.objectiveSmoothPower': msg('analysis.objectiveSmoothPower'),
  'analysis.objectiveResources': msg('analysis.objectiveResources'),
  'analysis.objectiveBuildings': msg('analysis.objectiveBuildings'),
  'analysis.alternate': msg('analysis.alternate', { recipe: { ref: 'recipe', id: 'alt-screw' } }),
  'analysis.toggleEnable': msg('analysis.toggleEnable', { recipe: { ref: 'recipe', id: 'alt-screw' } }),
  'analysis.toggleDisable': msg('analysis.toggleDisable', { recipe: { ref: 'recipe', id: 'iron-plate' } }),
  'analysis.joint': msg('analysis.joint', { 0: msg('analysis.toggleDisable', { recipe: { ref: 'recipe', id: 'iron-plate' } }), 1: msg('analysis.enableSink') }),
  'analysis.noteExpansion': msg('analysis.noteExpansion'),
  'analysis.noteObjectives': msg('analysis.noteObjectives'),
  'analysis.noteAlternates': msg('analysis.noteAlternates'),
  'analysis.noteNoAlternates': msg('analysis.noteNoAlternates'),
  'analysis.noteAlternatesOmitted': msg('analysis.noteAlternatesOmitted', { checked: 24, omitted: 3 }),
  'analysis.noteRecipes': msg('analysis.noteRecipes'),
  'analysis.noteConstraints': msg('analysis.noteConstraints'),
  'analysis.noteOtherChecksSkipped': msg('analysis.noteOtherChecksSkipped', { count: 116 }),
  'analysis.notePartial': msg('analysis.notePartial'),
  'analysis.recipesMissing': msg('analysis.recipesMissing'),
  'analysis.constraintsChanged': msg('analysis.constraintsChanged'),
  'residues.shipmentTo': msg('residues.shipmentTo', { receiver: 'Соседняя фабрика' }),
  'residues.conditionalShipment': msg('residues.conditionalShipment'),
  'residues.withoutCompetingProcessing': msg('residues.withoutCompetingProcessing', { route: msg('residues.shipmentTo', { receiver: 'Соседняя фабрика' }) }),
  'residues.withSink': msg('residues.withSink', { route: msg('residues.reuse') }),
  'residues.reuse': msg('residues.reuse'),
  'residues.recipeRoute': msg('residues.recipeRoute', { recipe: { ref: 'recipe', id: 'petroleum-coke' } }),
  'residues.sinkRoute': msg('residues.sinkRoute'),
  'residues.avoidRoute': msg('residues.avoidRoute'),
  'residues.incompleteOutput': msg('residues.incompleteOutput'),
  'residues.pickByproduct': msg('residues.pickByproduct'),
  'residues.finiteLimit': msg('residues.finiteLimit'),
  'fuelProvenance.certificateNotAllowed': msg('fuelProvenance.certificateNotAllowed'),
  'fuelProvenance.unconfirmed': msg('fuelProvenance.unconfirmed'),
  'fuelProvenance.invalidSource': msg('fuelProvenance.invalidSource'),
  'fuelProvenance.invalidPath': msg('fuelProvenance.invalidPath'),
  'fuelProvenance.notEnsured': msg('fuelProvenance.notEnsured'),
  'validate.worldUnavailable': msg('validate.worldUnavailable'),
  'validate.invalidConfiguration': msg('validate.invalidConfiguration'),
  'validate.stageClock': msg('validate.stageClock'),
  'validate.generatorMode': msg('validate.generatorMode'),
  'validate.unavailableRecipe': msg('validate.unavailableRecipe'),
  'validate.duplicateConfiguration': msg('validate.duplicateConfiguration'),
  'validate.recipeLoad': msg('validate.recipeLoad'),
  'validate.machineCount': msg('validate.machineCount'),
  'validate.lineCapacityExceeded': msg('validate.lineCapacityExceeded'),
  'validate.pinnedLineChanged': msg('validate.pinnedLineChanged'),
  'validate.stagePower': msg('validate.stagePower'),
  'validate.machinesInsufficient': msg('validate.machinesInsufficient'),
  'validate.stageFlowsSwapped': msg('validate.stageFlowsSwapped'),
  'validate.existingLineSkipped': msg('validate.existingLineSkipped'),
  'validate.amplifierBudget': msg('validate.amplifierBudget'),
  'validate.duplicateSource': msg('validate.duplicateSource'),
  'validate.sourceItemSwapped': msg('validate.sourceItemSwapped'),
  'validate.wellCompensators': msg('validate.wellCompensators'),
  'validate.invalidWell': msg('validate.invalidWell'),
  'validate.invalidNode': msg('validate.invalidNode'),
  'validate.minerCount': msg('validate.minerCount'),
  'validate.minerCountMismatch': msg('validate.minerCountMismatch'),
  'validate.reserveNeedsFinite': msg('validate.reserveNeedsFinite'),
  'validate.externalSourceNotAllowed': msg('validate.externalSourceNotAllowed'),
  'validate.sourceLimit': msg('validate.sourceLimit'),
  'validate.resourceLimitExceeded': msg('validate.resourceLimitExceeded'),
  'validate.miningPower': msg('validate.miningPower'),
  'validate.unknownTotalLimitItem': msg('validate.unknownTotalLimitItem'),
  'validate.totalLimitExceeded': msg('validate.totalLimitExceeded', { id: 'iron-ore' }),
  'validate.invalidShipment': msg('validate.invalidShipment'),
  'validate.productMissing': msg('validate.productMissing'),
  'validate.exportNoReceiver': msg('validate.exportNoReceiver'),
  'validate.invalidExport': msg('validate.invalidExport'),
  'validate.invalidSink': msg('validate.invalidSink'),
  'validate.sinkNeedsPhysical': msg('validate.sinkNeedsPhysical'),
  'validate.sinksInsufficient': msg('validate.sinksInsufficient'),
  'validate.selfSupplyRawOnly': msg('validate.selfSupplyRawOnly'),
  'validate.generationSummary': msg('validate.generationSummary'),
  'validate.generationShort': msg('validate.generationShort'),
  'validate.generationNotAllowed': msg('validate.generationNotAllowed'),
  'validate.totalPower': msg('validate.totalPower'),
  'validate.balance': msg('validate.balance', { id: 'iron-ingot' }),
  'validate.orderNotMet': msg('validate.orderNotMet'),
  'validate.minimumNotMet': msg('validate.minimumNotMet'),
  'validate.productForbidden': msg('validate.productForbidden'),
  'validate.maximumExceeded': msg('validate.maximumExceeded'),
  'validate.proportionViolated': msg('validate.proportionViolated'),
  'validate.powerLimitExceeded': msg('validate.powerLimitExceeded'),
  'validate.peakPowerLimitExceeded': msg('validate.peakPowerLimitExceeded'),
  'validate.buildingLimitExceeded': msg('validate.buildingLimitExceeded', { id: 'constructor' }),
  'validate.machineBudget': msg('validate.machineBudget'),
  'validate.beltSchemeMissing': msg('validate.beltSchemeMissing'),
  'validate.beltDepthMismatch': msg('validate.beltDepthMismatch'),
  'validate.beltSinkCount': msg('validate.beltSinkCount'),
  'validate.beltExtraNetwork': msg('validate.beltExtraNetwork'),
  'validate.beltItemMissing': msg('validate.beltItemMissing'),
  'validate.beltCheckFailed': msg('validate.beltCheckFailed'),
  'messages.errorString': msg('messages.errorString', { error: msg('production.pipeMissing') }),
  'validation.invalidPlan': msg('validation.invalidPlan', { path: 'targets.0.rate', detail: 'Too small: expected number to be >=0' }),
  'recipeSettingsFile.notRecipeSettings': msg('recipeSettingsFile.notRecipeSettings'),
  'recipeSettingsFile.invalidFile': msg('recipeSettingsFile.invalidFile', { detail: 'Invalid input: expected 1' }),
  'recipeSettingsFile.unknownIds': msg('recipeSettingsFile.unknownIds', { catalogVersion: 'build-1', groups: msg('recipeSettingsFile.groupList', { 0: msg('recipeSettingsFile.unknownGroup', { kind: msg('recipeSettingsFile.kindPipe'), ids: 'warp' }) }) }),
  'recipeSettingsFile.unknownGroup': msg('recipeSettingsFile.unknownGroup', { kind: msg('recipeSettingsFile.kindBuildings'), ids: 'a, b, c', more: 4 }),
  'recipeSettingsFile.groupList': msg('recipeSettingsFile.groupList', { 0: msg('recipeSettingsFile.kindBelt'), 1: msg('recipeSettingsFile.kindPipe') }),
  'recipeSettingsFile.kindProgress': msg('recipeSettingsFile.kindProgress'),
  'recipeSettingsFile.kindRecipes': msg('recipeSettingsFile.kindRecipes'),
  'recipeSettingsFile.kindBuildings': msg('recipeSettingsFile.kindBuildings'),
  'recipeSettingsFile.kindBuildingLimits': msg('recipeSettingsFile.kindBuildingLimits'),
  'recipeSettingsFile.kindBelt': msg('recipeSettingsFile.kindBelt'),
  'recipeSettingsFile.kindPipe': msg('recipeSettingsFile.kindPipe'),
  'worlds.unknownContent': msg('worlds.unknownContent'),
  'worlds.unknownUnlock': msg('worlds.unknownUnlock', { id: 'Schematic_Ghost_C' }),
  'worlds.duplicateIds': msg('worlds.duplicateIds'),
  'worlds.worldCatalogsDiffer': msg('worlds.worldCatalogsDiffer'),
  'worlds.factoryMismatch': msg('worlds.factoryMismatch'),
  'worlds.factoryWorldMissing': msg('worlds.factoryWorldMissing'),
  'worlds.snapshotMismatch': msg('worlds.snapshotMismatch'),
  'worlds.workspaceCatalogVersion': msg('worlds.workspaceCatalogVersion'),
  'worlds.worldChanged': msg('worlds.worldChanged'),
  'worlds.catalogChange': msg('worlds.catalogChange'),
  'worlds.previewStale': msg('worlds.previewStale'),
  'worlds.factoriesChanged': msg('worlds.factoriesChanged'),
  'worlds.workspaceCatalogsDiffer': msg('worlds.workspaceCatalogsDiffer'),
  'worldPlanValidation.catalogVersion': msg('worldPlanValidation.catalogVersion'),
  'worldPlanValidation.unknownSchemes': msg('worldPlanValidation.unknownSchemes'),
  'worldPlanValidation.unknownLimitItem': msg('worldPlanValidation.unknownLimitItem'),
  'worldPlanValidation.unknownIds': msg('worldPlanValidation.unknownIds'),
  'worldPlanValidation.unknownTransport': msg('worldPlanValidation.unknownTransport'),
  'worldPlanValidation.minerMismatch': msg('worldPlanValidation.minerMismatch'),
  'plannerCompatibility.legacyPlan': msg('plannerCompatibility.legacyPlan'),
  'plannerCompatibility.legacyCleanup': msg('plannerCompatibility.legacyCleanup'),
  'availability.transportMissing': msg('availability.transportMissing'),
  'availability.overclockLocked': msg('availability.overclockLocked'),
  'availability.wellsLocked': msg('availability.wellsLocked'),
  'availability.amplifiersLocked': msg('availability.amplifiersLocked'),
  'availability.unknownUnlocks': msg('availability.unknownUnlocks'),
  'production.lineUnavailable': msg('production.lineUnavailable', { line: 'Цех' }),
  'production.amplifierSlots': msg('production.amplifierSlots'),
  'production.invalidWell': msg('production.invalidWell'),
  'production.pipeMissing': msg('production.pipeMissing'),
  'sharedResources.worldRequired': msg('sharedResources.worldRequired'),
  'sharedResources.flowOnly': msg('sharedResources.flowOnly'),
  'sharedResources.finiteQuota': msg('sharedResources.finiteQuota'),
  'sharedResources.nodeMissing': msg('sharedResources.nodeMissing', { id: 'north' }),
  'sharedResources.itemMismatch': msg('sharedResources.itemMismatch', { node: 'Северное железо' }),
  'sharedResources.quotaExceedsLimit': msg('sharedResources.quotaExceedsLimit', { node: 'Северное железо' }),
  'sharedResources.quotasExceedLimit': msg('sharedResources.quotasExceedLimit', { node: 'Северное железо' }),
  'sharedResources.workspaceQuotasExceed': msg('sharedResources.workspaceQuotasExceed', { node: 'Северное железо', allocated: 0.30000000000000004, limit: 0.2 }),
  'sourceCapacity.flow': msg('sourceCapacity.flow', { reserve: 0 }),
  'sourceCapacity.wellsLocked': msg('sourceCapacity.wellsLocked'),
  'sourceCapacity.well': msg('sourceCapacity.well', { count: 2, power: 150, reserve: 0 }),
  'sourceCapacity.minerLocked': msg('sourceCapacity.minerLocked'),
  'sourceCapacity.missing': msg('sourceCapacity.missing'),
  'sourceCapacity.node': msg('sourceCapacity.node', { miner: { ref: 'miner', id: 'oil-pump' }, minerRate: 120, purity: 0.5, clock: 100, nominal: 60, transport: { ref: 'pipe', id: 'pipe1' }, transportRate: 300, count: 2 }),
  'beltNetwork.invalidDepth': msg('beltNetwork.invalidDepth'),
  'beltNetwork.invalidCapacity': msg('beltNetwork.invalidCapacity'),
  'beltNetwork.duplicateEndpoints': msg('beltNetwork.duplicateEndpoints'),
  'beltNetwork.invalidEndpointRate': msg('beltNetwork.invalidEndpointRate'),
  'beltNetwork.duplicateNodes': msg('beltNetwork.duplicateNodes'),
  'beltNetwork.unknownNodeEdge': msg('beltNetwork.unknownNodeEdge'),
  'beltNetwork.invalidRate': msg('beltNetwork.invalidRate'),
  'beltNetwork.unknownEndpoint': msg('beltNetwork.unknownEndpoint'),
  'beltNetwork.endpointFlow': msg('beltNetwork.endpointFlow', { id: 's' }),
  'beltNetwork.endpointConnections': msg('beltNetwork.endpointConnections'),
  'beltNetwork.endpointExtraConnection': msg('beltNetwork.endpointExtraConnection'),
  'beltNetwork.deviceBalance': msg('beltNetwork.deviceBalance'),
  'beltNetwork.splitterPorts': msg('beltNetwork.splitterPorts'),
  'beltNetwork.splitterUneven': msg('beltNetwork.splitterUneven'),
  'beltNetwork.mergerPorts': msg('beltNetwork.mergerPorts'),
  'beltNetwork.unknownDevice': msg('beltNetwork.unknownDevice'),
  'beltNetwork.endpointMissing': msg('beltNetwork.endpointMissing', { id: 'c' }),
  'beltNetwork.depthExceeded': msg('beltNetwork.depthExceeded'),
  'beltNetwork.loopInBlock': msg('beltNetwork.loopInBlock'),
  'beltRouting.invalidDepth': msg('beltRouting.invalidDepth'),
  'beltRouting.invalidBudget': msg('beltRouting.invalidBudget'),
  'beltRouting.distributionDuplicateIds': msg('beltRouting.distributionDuplicateIds'),
  'beltRouting.distributionInvalidFraction': msg('beltRouting.distributionInvalidFraction'),
  'beltRouting.distributionUnknownNode': msg('beltRouting.distributionUnknownNode'),
  'beltRouting.distributionInputCount': msg('beltRouting.distributionInputCount'),
  'beltRouting.distributionDepth': msg('beltRouting.distributionDepth', { id: 'split-0' }),
  'beltRouting.distributionInput': msg('beltRouting.distributionInput', { id: 'input' }),
  'beltRouting.distributionOutput': msg('beltRouting.distributionOutput', { id: 'output-0' }),
  'beltRouting.distributionPorts': msg('beltRouting.distributionPorts', { id: 'merge-1' }),
  'beltRouting.distributionBalance': msg('beltRouting.distributionBalance', { id: 'merge-1' }),
  'beltRouting.distributionUnequalOutputs': msg('beltRouting.distributionUnequalOutputs', { id: 'split-0' }),
  'beltRouting.distributionCycle': msg('beltRouting.distributionCycle'),
  'beltRouting.distributionShares': msg('beltRouting.distributionShares'),
  'beltRouting.distributionOutputSum': msg('beltRouting.distributionOutputSum'),
  'beltRouting.distributionTotalDepth': msg('beltRouting.distributionTotalDepth'),
  'beltRouting.distributionDeviceCount': msg('beltRouting.distributionDeviceCount'),
  'beltRoutingResult.invalidLaneCount': msg('beltRoutingResult.invalidLaneCount'),
  'schematic.beltCheckFailed': msg('schematic.beltCheckFailed', { reason: msg('beltNetwork.splitterUneven') }),
  'api.originForbidden': msg('api.originForbidden'),
  'api.invalidFields': msg('api.invalidFields'),
  'api.internalError': msg('api.internalError'),
  'api.rateLimited': msg('api.rateLimited'),
  'api.usernameTaken': msg('api.usernameTaken'),
  'api.invalidCredentials': msg('api.invalidCredentials'),
  'api.loginRequired': msg('api.loginRequired'),
  'api.invalidPlan': msg('api.invalidPlan'),
  'api.notFound': msg('api.notFound'),
  'api.revisionConflict': msg('api.revisionConflict'),
  'api.routeNotFound': msg('api.routeNotFound'),
  'api.worldsLoginRequired': msg('api.worldsLoginRequired'),
  'api.ownerChanged': msg('api.ownerChanged'),
  'api.invalidWorkspace': msg('api.invalidWorkspace'),
  'api.workspaceConflict': msg('api.workspaceConflict'),
  'api.bodyTooLarge': msg('api.bodyTooLarge'),
  'api.unsupportedMediaType': msg('api.unsupportedMediaType'),
  'api.invalidRequest': msg('api.invalidRequest'),
  'sourceLabel.item': msg('sourceLabel.item', { item: ore }),
  'sourceLabel.named': msg('sourceLabel.named', { item: ore, name: 'Северный узел' }),
  'sourceLabel.numbered': msg('sourceLabel.numbered', { item: ore, number: 2 }),
  'construction.name': msg('construction.name', { name: { ref: 'recipe', id: 'iron-plate' } }),
  'construction.wellPressurizer': msg('construction.wellPressurizer', { source: msg('sourceLabel.item', { item: { ref: 'item', id: 'water' } }) }),
  'construction.wellSatellites': msg('construction.wellSatellites', { source: msg('sourceLabel.item', { item: { ref: 'item', id: 'water' } }), purity: 0.5 }),
  'construction.transportMissing': msg('construction.transportMissing'),
  'construction.recipeMissing': msg('construction.recipeMissing', { id: 'no-such-recipe' }),
  'construction.buildingMissing': msg('construction.buildingMissing', { id: 'no-such-building' }),
  'construction.configurationMissing': msg('construction.configurationMissing'),
  'construction.invalidClock': msg('construction.invalidClock'),
  'construction.invalidConfiguration': msg('construction.invalidConfiguration', { recipe: { ref: 'recipe', id: 'iron-plate' } }),
  'construction.minerMissing': msg('construction.minerMissing', { id: 'miner-mk9' }),
  'construction.invalidSource': msg('construction.invalidSource', { source: msg('sourceLabel.named', { item: ore, name: 'Склад' }) }),
  'construction.sinkMissing': msg('construction.sinkMissing'),
  'construction.invalidSinkRouting': msg('construction.invalidSinkRouting'),
  'construction.invalidFlows': msg('construction.invalidFlows', { group: msg('construction.name', { name: 'Цех «Север»' }) }),
  'schematic.building': msg('schematic.building', { building: { ref: 'building', id: 'smelter' } }),
  'schematic.wellPressurizer': msg('schematic.wellPressurizer'),
  'schematic.wellExtractor': msg('schematic.wellExtractor'),
  'schematic.lane': msg('schematic.lane', { label: msg('schematic.product', { item: ore }), lane: 2 }),
  'schematic.product': msg('schematic.product', { item: ore }),
  'schematic.export': msg('schematic.export', { receiver: 'Соседняя фабрика' }),
  'schematic.splitter': msg('schematic.splitter', { item: ore }),
  'schematic.merger': msg('schematic.merger', { item: ore }),
  'schematic.residueItems': msg('schematic.residueItems', { item: ore, difference: 1.25e-9 }),
  'schematic.residueFluid': msg('schematic.residueFluid', { item: { ref: 'item', id: 'water' }, difference: -3e-8 }),
  'schematic.invalidFlow': msg('schematic.invalidFlow'),
  'schematic.invalidMachineCount': msg('schematic.invalidMachineCount'),
  'schematic.tooManyMachines': msg('schematic.tooManyMachines'),
  'schematic.invalidInputLanes': msg('schematic.invalidInputLanes'),
  'schematic.invalidOutputLanes': msg('schematic.invalidOutputLanes'),
  'schematic.unknownCapacity': msg('schematic.unknownCapacity'),
  'schematic.unbalanced': msg('schematic.unbalanced', { item: ore, supply: 10, demand: 12.5 }),
  'schematic.incompleteRouting': msg('schematic.incompleteRouting'),
  'schematic.unknownRoutingItem': msg('schematic.unknownRoutingItem'),
  'schematic.unmatchedEndpoint': msg('schematic.unmatchedEndpoint'),
  'constructionProgress.machine': msg('constructionProgress.machine', { node: msg('schematic.building', { building: { ref: 'building', id: 'smelter' } }), configuration: msg('construction.name', { name: { ref: 'recipe', id: 'iron-ingot' } }), number: 3 }),
  'research.mamBranch': msg('research.mamBranch', { tree: { ref: 'researchTree', id: 'BPD_ResearchTree_Caterium_C' } }),
  'research.mamBranchSeasonal': msg('research.mamBranchSeasonal', { tree: { ref: 'researchTree', id: 'BPD_ResearchTree_Caterium_C' } }),
  'research.alternatives': msg('research.alternatives', { 0: { ref: 'schematic', id: 'Research_Caterium_0_C' }, 1: msg('research.unknownLink') }),
  'research.unknownLink': msg('research.unknownLink'),
  'research.unknownLinkShort': msg('research.unknownLinkShort'),
  'research.stateSatisfied': msg('research.stateSatisfied'),
  'research.statePending': msg('research.statePending'),
  'research.stateUnknown': msg('research.stateUnknown'),
  'research.parents': msg('research.parents', { names: msg('research.alternatives', { 0: { ref: 'schematic', id: 'Research_Caterium_0_C' } }), state: msg('research.statePending') }),
  'research.unhiddenBy': msg('research.unhiddenBy', { names: msg('research.alternatives', { 0: { ref: 'schematic', id: 'Research_Caterium_0_C' } }), state: msg('research.stateUnknown') }),
  'research.schemeCondition': msg('research.schemeCondition', { number: 2, names: msg('research.alternatives', { 0: { ref: 'schematic', id: 'Research_Caterium_0_C' } }), state: msg('research.stateSatisfied') }),
  'research.grantedBy': msg('research.grantedBy', { names: msg('research.alternatives', { 0: { ref: 'schematic', id: 'Research_Caterium_0_C' } }) }),
  'research.hubPhase': msg('research.hubPhase', { tier: 3, phase: { ref: 'gamePhase', id: 'GP_Project_Assembly_Phase_2' }, lastTier: 4 }),
  'research.unresolvedCoordinates': msg('research.unresolvedCoordinates', { coordinates: msg('research.coordinates', { 0: msg('research.coordinate', { 0: 3, 1: 1 }), 1: msg('research.coordinate', { 0: 4, 1: 2 }) }) }),
  'research.coordinates': msg('research.coordinates', { 0: msg('research.coordinate', { 0: 3, 1: 1 }) }),
  'research.coordinate': msg('research.coordinate', { 0: 3, 1: 1 }),
  'research.notProjected': msg('research.notProjected'),
  'research.disclaimer': msg('research.disclaimer'),
  'research.reason': msg('research.reason', { name: { ref: 'schematic', id: 'Research_Caterium_0_C' } }),
  'research.reasonCompleted': msg('research.reasonCompleted', { name: { ref: 'schematic', id: 'Research_Caterium_0_C' }, requirements: msg('research.requirements', { 0: msg('research.reasonPhase', { phase: { ref: 'gamePhase', id: 'GP_Project_Assembly_Phase_2' } }) }) }),
  'research.requirements': msg('research.requirements', { 0: msg('research.reasonParents', { names: msg('research.alternatives', { 0: msg('research.unknownLinkShort') }) }) }),
  'research.reasonParents': msg('research.reasonParents', { names: msg('research.alternatives', { 0: { ref: 'schematic', id: 'Research_Caterium_0_C' } }) }),
  'research.reasonRequired': msg('research.reasonRequired', { names: msg('research.alternatives', { 0: { ref: 'schematic', id: 'Research_Caterium_0_C' } }) }),
  'research.reasonGrantedBy': msg('research.reasonGrantedBy', { names: msg('research.alternatives', { 0: { ref: 'schematic', id: 'Research_Caterium_0_C' } }) }),
  'research.reasonPhase': msg('research.reasonPhase', { phase: { ref: 'gamePhase', id: 'GP_Project_Assembly_Phase_2' } }),
  'research.reasonCycle': msg('research.reasonCycle'),
  'recipeProgress.hubSection': msg('recipeProgress.hubSection', { phase: { ref: 'gamePhase', id: 'GP_Project_Assembly_Phase_0' }, tier: 0 }),
  'recipeProgress.gameStart': msg('recipeProgress.gameStart'),
  'recipeProgress.mamSection': msg('recipeProgress.mamSection', { tree: { ref: 'researchTree', id: 'BPD_ResearchTree_Caterium_C' } }),
  'recipeProgress.hardDriveSection': msg('recipeProgress.hardDriveSection'),
  'recipeProgress.otherSection': msg('recipeProgress.otherSection'),
  'recipeProgress.unknownSection': msg('recipeProgress.unknownSection'),
  'recipeProgress.step': msg('recipeProgress.step', { unlock: { ref: 'schematic', id: 'Research_Caterium_0_C' } }),
  'recipeProgress.unknownStep': msg('recipeProgress.unknownStep'),
  'recipeProgress.invalidSelection': msg('recipeProgress.invalidSelection'),
  'recipeProgress.planChanged': msg('recipeProgress.planChanged'),
  'recipeProgress.worldStale': msg('recipeProgress.worldStale'),
};

describe('тексты кодов ядра', () => {
  it('раздел core содержит ровно коды MessageCode и unknown', () => {
    expect(Object.keys(ru.core).sort()).toEqual([...Object.keys(samples), 'unknown'].sort());
  });

  it.each(Object.entries(samples))('%s даёт непустой текст без следов подстановки', (code, sample) => {
    expect(sample.code).toBe(code);
    const text = render(sample);
    expect(text.trim()).not.toBe('');
    for (const leak of ['undefined', 'null', 'NaN', '[object']) expect(text).not.toContain(leak);
    expect(text).not.toBe(ru.core.unknown({ code }));
  });

  it('параметры подставляются в прежнем виде', () => {
    expect(render(samples['solve.timedOutWithPlan'])).toBe('Получен проверенный план. Время уточнения по полному набору рецептов истекло. Подтверждённый минимум для этого выпуска в полной модели — 12 машин.');
    expect(render(msg('solve.timedOutWithPlan'))).toBe('Получен проверенный план. Время уточнения по полному набору рецептов истекло.');
    expect(render(samples['pareto.itemCap'])).toBe('Железная руда ≤ 12.35/мин');
    expect(render(samples['pareto.minimumItem'])).toBe('Минимум Железная руда');
    expect(render(samples['workingPlans.resourceItem'])).toBe('Рабочий план · Железная руда');
    expect(render(samples['diagnoseSupply.missingRaw'])).toBe('Для заданного выпуска недостаточно сырья: Железная руда, Уголь.');
    expect(render(samples['build.selfSupplyRawOnly'])).toBe('Самообеспечение допускает только первичное сырьё. Измените источники: Склад, iron-plate.');
    expect(render(samples['build.itemMissing'])).toBe('Предмет no-such-item отсутствует в каталоге.');
    expect(render(samples['validate.totalLimitExceeded'])).toBe('Превышен суммарный лимит iron-ore.');
    expect(render(samples['validate.balance'])).toBe('Нарушен баланс iron-ingot.');
    expect(render(samples['validate.buildingLimitExceeded'])).toBe('Превышен лимит зданий constructor.');
    expect(render(plainText(''))).toBe('');
  });

  it('фразы анализа и остатков, которые не встречаются в сценариях ниже, повторяют прежние шаблоны', () => {
    expect(render(samples['analysis.sourceLimit'])).toBe('Медная руда · Склад: лимит 30.5 → 91 шт/мин');
    expect(render(samples['analysis.sourceAddFlow'])).toBe('Добавить Вода: внешний поток 60 м³/мин; энергия поставки неизвестна и исключена');
    expect(render(samples['analysis.buildingLimit'])).toBe('Буровая установка ур. 1: лимит зданий 2 → 3');
    expect(render(samples['analysis.joint'])).toBe('Совместно: Выключить: Железная пластина; Разрешить утилизацию принимаемых твёрдых предметов в AWESOME Sink');
    expect(render(samples['analysis.noteNoAlternates'])).toBe('Нет выключенных альтернатив, доступных миру и разрешённым зданиям, которые производят предметы этой цепочки.');
    expect(render(samples['analysis.noteAlternatesOmitted'])).toBe('Проверены первые 24 альтернатив, ещё 3 пропущены. Их можно проверить в каталоге рецептов.');
    expect(render(samples['residues.withoutCompetingProcessing'])).toBe('Отгрузка — Соседняя фабрика без конкурирующей переработки');
    expect(render(samples['residues.withSink'])).toBe('Переработка доступными рецептами с ЧУДО-утилизатором');
  });

  it('messageOf сохраняет код DomainError, текст Error и подставляет запасной вариант', () => {
    expect(messageOf(new DomainError('build.itemMissing', { id: 'x' }), msg('solve.unknownError'))).toEqual(msg('build.itemMissing', { id: 'x' }));
    expect(messageOf(new Error('Готовая фраза.'), msg('solve.unknownError'))).toEqual(plainText('Готовая фраза.'));
    expect(messageOf('строка', msg('solve.unknownError'))).toEqual(msg('solve.unknownError'));
  });
});

describe('фразы реальных расчётов совпадают с прежними', () => {
  let highs: Awaited<ReturnType<typeof createHighs>>;
  beforeAll(async () => { highs = await createHighs(); });
  const noteAverage = 'Средняя мощность рассчитана по доле времени работы на заданной частоте. Простой и пусковые процессы не учитываются; установленная мощность показана отдельно.';
  const noteMachines = 'После выпуска минимизируется число машин, затем энергия. Частоты подбираются от 1% до заданного предела. Одинаковые машины группы получают равномерную нагрузку. Закреплённые линии сохраняются; ниже минимальной частоты возможны простои. Фазы циклов и фактический график сети не моделируются.';
  const noteConservative = 'Решатель использует консервативную кусочно-линейную оценку мощности. Показанные МВт пересчитаны по нелинейной формуле и проверены с исходными лимитами. Глобальный оптимум точной нелинейной модели не доказан.';
  const noteCatalog = 'Полная сверка каталога не подтверждена. Статус рецептов, мощности, локализации и группировки указан отдельно в сведениях о данных.';
  const autoClock = 'Подобраны число машин и рабочие частоты. Допустимый план с приближённой оптимизацией энергии; точные мощности проверены.';
  function order(source: Plan['sources'][number], rate: number): Plan {
    const plan = createDefaultPlan(catalog);
    plan.mode = 'target';
    plan.targets = [{ itemId: 'iron-plate', rate, scale: 1, weight: 1 }];
    plan.sources = [source];
    plan.settings.enabledRecipeIds = ['iron-ingot', 'iron-plate'];
    return plan;
  }

  it('план по умолчанию', () => {
    const result = solve(catalog, createDefaultPlan(catalog), highs);
    expect(result.status).toBe('approximate');
    expect(render(result.message)).toBe(autoClock);
    expect(result.warnings).toEqual([]);
    expect(result.modelNotes!.map(render)).toEqual([noteAverage, noteMachines, noteConservative, noteCatalog]);
    expect(result.diagnostics.map(render)).toEqual(['Исчерпан источник: Железная руда (iron-node). Это не доказывает пользу расширения — проверьте повторным расчётом.']);
    const labels = solveVariants(catalog, createDefaultPlan(catalog), highs, performance.now()).variants.map(v => render(v.label));
    expect(labels).toEqual(['Максимальный выпуск', 'Экономия энергии', 'Экономия редкого сырья', 'Проще построить']);
  });

  it('невыполнимый заказ', () => {
    const plan = order({ ...createDefaultPlan(catalog).sources[0], kind: 'flow', limit: 30 }, 40);
    const result = solve(catalog, plan, highs);
    expect(result.status).toBe('error');
    expect(render(result.message)).toBe('В консервативной модели автоподбора частот допустимый план не найден. Невыполнимость точной нелинейной модели не доказана; проверьте ресурсы и лимиты мощности.');
    const report = solveVariants(catalog, plan, highs, performance.now() + 15000);
    attachSupplyDiagnosis(catalog, plan, highs, report);
    expect(report.variants.map(v => render(v.label))).toEqual(['Компактный план', 'Экономия энергии', 'Экономия редкого сырья', 'Проще построить']);
    expect(report.variants.map(v => v.result.status)).toEqual(['infeasible', 'infeasible', 'infeasible', 'infeasible']);
    for (const variant of report.variants) expect(render(variant.result.message)).toBe('Для заданного выпуска недостаточно сырья: Железная руда.');
  }, 30000);

  it('внешняя поставка с неизвестной энергией', () => {
    const plan = order({ id: 'iron-import', name: 'Склад', itemId: 'iron-ore', kind: 'flow', limit: 30, count: 1, purity: 1, minerId: '', clock: 100 }, 20);
    const result = solve(catalog, plan, highs);
    expect(result.status).toBe('approximate');
    expect(render(result.message)).toBe(autoClock);
    expect(result.warnings.map(render)).toEqual(['Энергия получения внешних потоков с неизвестной стоимостью не включена в расчёт. Для учёта добычи укажите месторождения или стоимость импорта.']);
    expect(result.modelNotes!.map(render)).toEqual([noteAverage, noteMachines, noteConservative, noteCatalog]);
    expect(result.diagnostics.map(render)).toEqual(['Исчерпан источник: Железная руда (Склад). Это не доказывает пользу расширения — проверьте повторным расчётом.']);
  });

  it('предложения расширения ограничений', () => {
    const plan = createDefaultPlan(catalog);
    plan.world = { id: 'w', revision: 1, unlockedRecipeIds: plan.settings.enabledRecipeIds.slice(0, 5), unlockedBuildingIds: ['constructor', 'miner-mk1'], beltId: plan.settings.beltId, pipeId: plan.settings.pipeId, overclockUnlocked: false, unlockedMilestoneIds: [] };
    plan.sources = [
      { ...plan.sources[0], limit: 45.5 },
      { id: 'stock', name: 'Склад', itemId: 'copper-ore', kind: 'flow', limit: 30, count: 1, purity: 1, minerId: '', clock: 100 },
      { id: 'water1', itemId: 'water', kind: 'flow', limit: 120, count: 1, purity: 1, minerId: '', clock: 100 },
    ];
    plan.settings.powerLimit = 100; plan.settings.peakPowerLimit = 250.5;
    plan.settings.buildingLimits = { constructor: 3, 'miner-mk1': 2, 'no-such-building': 1 };
    plan.settings.resourcePolicy = 'listed-only';
    plan.settings.enabledBuildingIds = plan.settings.enabledBuildingIds.filter(id => id !== 'foundry');
    const labels = new Map(constraintCandidates(catalog, plan).map(c => [c.id, render(c.label)]));
    expect(Object.fromEntries(['source-limit:iron-node', 'source-node:iron-node', 'source-limit:stock', 'source-limit:water1', 'source-add:coal', 'source-add:crude-oil',
      'powerLimit', 'peakPowerLimit', 'building-limit:constructor', 'building-limit:miner-mk1', 'building-limit:no-such-building',
      'unlock-building:assembler', 'unlock-building:miner-mk2', 'building:foundry', 'recipe:alt-screw', 'unlock-recipe:iron-plate'].map(id => [id, labels.get(id)]))).toEqual({
      'source-limit:iron-node': 'Железная руда: лимит 45.5 → 105.5 шт/мин',
      'source-node:iron-node': 'Железная руда: добавить один добытчик (1 → 2); дополнительный лимит сохраняется',
      'source-limit:stock': 'Медная руда · Склад: лимит 30 → 90 шт/мин',
      'source-limit:water1': 'Вода: лимит 120 → 240 м³/мин',
      'source-add:coal': 'Добавить Уголь: внешний поток 60 шт/мин; энергия поставки неизвестна и исключена',
      'source-add:crude-oil': 'Добавить Сырая нефть: внешний поток 60 м³/мин; энергия поставки неизвестна и исключена',
      powerLimit: 'Средняя мощность: 100 → 200 МВт; резерв сохраняется',
      peakPowerLimit: 'Максимальная нагрузка: 250.5 → 501 МВт; резерв сохраняется',
      'building-limit:constructor': 'Конструктор: лимит зданий 3 → 4',
      'building-limit:miner-mk1': 'Буровая установка ур. 1: лимит зданий 2 → 3',
      'building-limit:no-such-building': 'no-such-building: лимит зданий 1 → 2',
      'unlock-building:assembler': 'Открыть в мире здание: Сборщик (локальный выбор сохраняется)',
      'unlock-building:miner-mk2': 'Открыть в мире здание: Буровая установка ур. 2 (локальный выбор сохраняется)',
      'building:foundry': 'Разрешить здание в плане: Литейная',
      'recipe:alt-screw': 'Разрешить рецепт в плане: Альт.: литой винт',
      'unlock-recipe:iron-plate': 'Открыть в мире рецепт: Железная пластина (локальный выбор сохраняется)',
    });
    expect(labels.size).toBe(429);
    const open = createDefaultPlan(catalog);
    open.settings.allowSink = false;
    expect(constraintCandidates(catalog, open).filter(c => c.id === 'sink').map(c => render(c.label))).toEqual(['Разрешить утилизацию принимаемых твёрдых предметов в AWESOME Sink']);
  });

  it('сравнение рецептов и исчерпанный бюджет анализа', () => {
    const plan = createDefaultPlan(catalog);
    const report = analyze(catalog, plan, highs, { kind: 'recipes', recipeIds: ['time-crystal', 'alt-dark-matter-crystal'] });
    expect(report.variants.map(v => render(v.label))).toEqual(['Выключить: Кристалл времени', 'Разрешить: Альт.: кристаллизация темной материи', 'Совместно: Выключить: Кристалл времени; Разрешить: Альт.: кристаллизация темной материи']);
    expect(report.notes.map(render)).toEqual(['Меняется только разрешение указанных рецептов. Открытия мира и здания сохраняются. Совместная польза проверяется отдельным решением.']);
    const late = analyze(catalog, plan, highs, { kind: 'constraints' }, performance.now() - 1);
    expect(render(late.baseline.message)).toBe('Бюджет времени анализа исчерпан.');
    expect(render(late.variants[0].label)).toBe('Железная руда: добавить один добытчик (1 → 2); дополнительный лимит сохраняется');
    expect(late.notes.map(render)).toEqual([
      'Заполненный источник — признак насыщения, не доказательство пользы расширения. «Нет улучшения» относится только к названному изменению и его величине. Совместный результат не доказывает необходимость каждого изменения; минимальный набор причин не установлен.',
      'Другие проверки не выполнены: 116. Выберите их отдельно. Отсутствие пользы одиночных изменений не исключает совместных ограничений или отсутствующих источников.',
      'Анализ завершён частично: тайм-аут или ошибка не доказывают отсутствие пользы.',
    ]);
    const expansion = analyze(catalog, plan, highs, { kind: 'expansion' }, performance.now() - 1);
    expect(expansion.variants.map(v => render(v.label))).toEqual(['Оставить существующее производство', 'Сохранить и добавить', 'Перестроить производство']);
    expect(render(expansion.notes[0])).toBe('Один заказ, источники и бюджет. «Оставить» использует только существующие производственные линии; «добавить» сохраняет их настройки; «перестроить» разрешает заменить все линии. Добыча и утилизация рассчитываются заново. Возврат материалов после демонтажа не моделируется.');
    const objectives = analyze(catalog, plan, highs, { kind: 'objectives' }, performance.now() - 1);
    expect(objectives.variants.map(v => render(v.label))).toEqual(['Экономия энергии', 'Ровная нагрузка с подбором частот', 'Экономия выбранного сырья', 'Меньше зданий']);
  }, 60000);

  it('маршруты побочного продукта', () => {
    const plan = createDefaultPlan(catalog);
    plan.mode = 'target';
    plan.sources = [{ id: 'oil', itemId: 'crude-oil', kind: 'flow', limit: 30, count: 1, clock: 100, purity: 1, minerId: '' }];
    plan.targets = [{ itemId: 'plastic', rate: 20, scale: 1, weight: 1 }];
    plan.settings.enabledRecipeIds = ['plastic'];
    plan.settings.enabledBuildingIds = ['oil-refinery', 'packager', 'awesome-sink'];
    const residues = analyze(catalog, plan, highs, { kind: 'residues', itemId: 'heavy-oil-residue', receiver: 'Соседняя фабрика', conditionalReceiver, limit: 10 }, performance.now() + 55000).residues!;
    expect(residues.routes.map(r => [r.id, render(r.label)])).toEqual([['export', 'Отгрузка — Соседняя фабрика'], ['recipe:petroleum-coke:sink', 'Нефтяной кокс с ЧУДО-утилизатором']]);
    expect(residues.attempts.slice(0, 3).map(a => render(a.label))).toEqual(['Переработка доступными рецептами', 'Переработка доступными рецептами с ЧУДО-утилизатором', 'Альт.: канистра разбавленного топлива']);
    expect(render(residues.attempts[0].message)).toBe('В консервативной модели автоподбора частот допустимый план не найден. Невыполнимость точной нелинейной модели не доказана; проверьте ресурсы и лимиты мощности.');
    expect(residues.attempts.map(a => render(a.label))).toContain('Другой производственный путь без остатка');
    const anonymous = analyze(catalog, plan, highs, { kind: 'residues', itemId: 'heavy-oil-residue', receiver: '', conditionalReceiver, limit: 10 }, performance.now() + 55000).residues!;
    expect(render(anonymous.routes[0].label)).toBe('Если организовать постоянную отгрузку');
    const solid = analyze(catalog, createDefaultPlan(catalog), highs, { kind: 'residues', itemId: 'iron-ingot', receiver: '', conditionalReceiver, limit: 0 }, performance.now() + 55000).residues!;
    expect(solid.routes.map(r => render(r.label))).toEqual(['Переработка доступными рецептами']);
    expect(solid.attempts.slice(0, 2).map(a => [render(a.label), render(a.message)])).toEqual([
      ['Переработка доступными рецептами с ЧУДО-утилизатором', 'Этот расчёт не дал нужный выпуск с указанным назначением остатка.'],
      ['Передать остаток в ЧУДО-утилизатор', 'Этот расчёт не дал нужный выпуск с указанным назначением остатка.'],
    ]);
  }, 180000);

  it('ошибки запроса анализа', () => {
    const plan = createDefaultPlan(catalog);
    const thrown = (request: Parameters<typeof analyze>[3]) => {
      try { analyze(catalog, plan, highs, request, performance.now() - 1); } catch (error) { return render(messageOf(error, msg('solve.unknownError'))); }
      return null;
    };
    expect(thrown({ kind: 'recipes', recipeIds: [] })).toBe('Выберите существующие рецепты для сравнения.');
    expect(thrown({ kind: 'constraints', candidateIds: ['nope'] })).toBe('Ограничения изменились. Повторите выбор проверок.');
    expect(thrown({ kind: 'residues', itemId: 'reinforced-iron-plate', receiver: '', conditionalReceiver, limit: 1 })).toBe('Выберите побочный продукт.');
    expect(thrown({ kind: 'residues', itemId: 'no-such-item', receiver: '', conditionalReceiver, limit: 1 })).toBe('Выберите побочный продукт.');
    expect(thrown({ kind: 'residues', itemId: 'iron-ingot', receiver: '', conditionalReceiver, limit: -1 })).toBe('Укажите конечный предел отгрузки.');
  });

  describe('независимый валидатор отклоняет подделку прежними фразами', () => {
    const errorsOf = (cat: Catalog, plan: Plan, result: Result) => validateResult(cat, plan, result).errors.map(render);
    function beltFixture(): { catalog: Catalog; plan: Plan } {
      const local: Catalog = { version: 'routing-test', provenance: { source: 'test', commit: '', importedAt: '', verified: true, notes: [] },
        items: ['ore', 'a', 'b'].map(id => ({ id, name: id, nameEn: id, category: 'test', raw: id === 'ore', fluid: false, sinkable: false })),
        buildings: [{ id: 'machine', name: 'machine', nameEn: 'machine', power: 4 }],
        recipes: ['a', 'b'].map(id => ({ id, name: id, nameEn: id, category: 'test', alternate: false, buildingId: 'machine', seconds: .5, inputs: [{ itemId: 'ore', amount: 1 }], outputs: [{ itemId: id, amount: 1 }] })),
        miners: [], belts: [{ id: 'belt', name: 'belt', rate: 120 }], pipes: [{ id: 'pipe', name: 'pipe', rate: 300 }], categories: ['test'] };
      const plan: Plan = { name: 'routing', schemaVersion: 1, catalogVersion: local.version, mode: 'maximize', policy: 'weighted',
        targets: [{ itemId: 'a', rate: 1, weight: 1, scale: 1, minRate: 1, maxRate: 80 }, { itemId: 'b', rate: 1, weight: 1, scale: 1, minRate: 1, maxRate: 50 }],
        sources: [{ id: 'ore', itemId: 'ore', kind: 'flow', limit: 120, count: 1, purity: 1, minerId: '', clock: 100 }],
        settings: { enabledRecipeIds: ['a', 'b'], enabledBuildingIds: ['machine'], buildingLimits: { machine: 2 }, resourcePolicy: 'listed-only', clock: 100, objective: 'smooth-power', outputSlack: 0, powerLimit: null, resourceWeights: {}, allowSink: false, beltId: 'belt', pipeId: 'pipe', beltRouting: { enabled: true, maxDepth: 1 } } };
      return { catalog: local, plan };
    }

    it('конвейерная схема, лимиты, баланс и мощность', () => {
      const { catalog: local, plan } = beltFixture();
      const result = solve(local, plan, highs);
      expect(result.status).toBe('approximate');
      expect(errorsOf(local, plan, result)).toEqual([]);
      const forged = (change: (r: Result) => void) => { const copy = structuredClone(result); change(copy); return copy; };
      const withPlan = (change: (p: Plan) => void) => { const copy = structuredClone(plan); change(copy); return copy; };

      expect(errorsOf(local, plan, forged(r => { delete r.beltRouting; }))).toEqual(['Нет проверенной конвейерной схемы.']);
      expect(errorsOf(local, plan, forged(r => { r.beltRouting!.depth += 1; }))).toEqual(['Глубина схемы не совпадает с ограничением плана.']);
      expect(errorsOf(local, plan, forged(r => { r.beltRouting!.networks[0].edges[0].rate += 1; }))).toEqual([
        'Не сходится поток конца конвейера: ["routing","supply","external:ore",0,"ore"].',
        'Нарушен баланс устройства конвейера.',
        'Разделитель не делит поток поровну.',
      ]);
      expect(errorsOf(local, plan, forged(r => { r.power = 0; }))).toEqual(['Неверная итоговая мощность.']);
      expect(errorsOf(local, plan, forged(r => { r.sinkPower += 1; }))).toEqual(['Недостаточно утилизаторов.']);
      expect(errorsOf(local, plan, forged(r => { r.steps[0].machines = 0; }))).toEqual(['Недостаточно машин для потока.']);
      expect(errorsOf(local, plan, forged(r => { r.resources.push(structuredClone(r.resources[0])); }))).toEqual([
        'Источник повторяется в результате.', 'Нарушен баланс ore.', 'Повторяющиеся физические концы конвейера.',
      ]);
      expect(errorsOf(local, plan, forged(r => { r.steps[0].cycles *= 2; }))).toEqual([
        'Неверная рабочая частота этапа.', 'Неверная мощность этапа.', 'Подменены потоки этапа.', 'Подменены потоки этапа.',
        'Неверная итоговая мощность.', 'Нарушен баланс ore.', 'Нарушен баланс a.', 'Некорректная рабочая частота этапа.',
      ]);

      expect(errorsOf(local, withPlan(p => { p.settings.buildingLimits = { machine: 0 }; }), result)).toEqual(['Превышен лимит зданий machine.']);
      expect(errorsOf(local, withPlan(p => { p.settings.inputLimits = { ore: 0 }; }), result)).toEqual(['Превышен суммарный лимит ore.']);
      expect(errorsOf(local, withPlan(p => { p.settings.inputLimits = { nothing: 1 }; }), result)).toEqual(['Неизвестный ресурс суммарного лимита.']);
      expect(errorsOf(local, withPlan(p => { p.targets.forEach(t => { t.minRate = 1e6; }); }), result)).toEqual(['Не выполнен минимум продукта.', 'Не выполнен минимум продукта.']);
      expect(errorsOf(local, withPlan(p => { p.targets.forEach(t => { t.maxRate = 0; }); }), result)).toEqual([
        'Запрещён выпуск продукта.', 'Превышен максимум продукта.', 'Запрещён выпуск продукта.', 'Превышен максимум продукта.',
      ]);
      expect(errorsOf(local, withPlan(p => { p.mode = 'target'; p.targets.forEach(t => { t.rate = 1e4; }); }), result)).toEqual(['Заказ не выполнен.', 'Заказ не выполнен.']);
      expect(errorsOf(local, withPlan(p => { p.policy = 'proportional'; p.targets[0].rate = 3; }), result)).toEqual(['Нарушена пропорция продуктов.']);
      expect(errorsOf(local, withPlan(p => { p.settings.powerLimit = 0.001; }), result)).toEqual(['Превышен лимит мощности.']);
      expect(errorsOf(local, withPlan(p => { p.settings.peakPowerLimit = 0.001; }), result)).toEqual(['Превышен лимит максимальной нагрузки с резервом.']);
    });

    it('бюджет машин, добытчики и закреплённая линия', () => {
      const budget = beltFixture(); budget.plan.settings.beltRouting = { enabled: true, maxDepth: 2 };
      budget.plan.settings.outputSlack = 10; budget.plan.settings.smoothPowerExtraMachines = 0;
      const withBudget = solve(budget.catalog, budget.plan, highs, performance.now() + 5000);
      expect(withBudget.status).toBe('approximate');
      const overBudget = structuredClone(withBudget); overBudget.machineBudget!.used += 1;
      expect(errorsOf(budget.catalog, budget.plan, overBudget)).toEqual(['Нарушен бюджет физических машин.']);

      const mined = beltFixture();
      mined.catalog.miners = [{ id: 'miner', name: 'Miner', rate: 100, power: 5, resourceIds: ['ore'] }];
      mined.plan.sources[0] = { ...mined.plan.sources[0], kind: 'node', count: 2, minerId: 'miner' };
      const minedResult = solve(mined.catalog, mined.plan, highs, performance.now() + 4000);
      expect(minedResult.status).toBe('approximate');
      const extraMiner = structuredClone(minedResult); extraMiner.resources[0].installedMachines! += 1;
      expect(errorsOf(mined.catalog, mined.plan, extraMiner)).toEqual([
        'Недопустимое число физических добытчиков.', 'Неверная итоговая мощность.',
        'Не сходится поток конца конвейера: ["routing","supply","source:ore",0,"ore"].',
        'Не сходится поток конца конвейера: ["routing","supply","source:ore",1,"ore"].',
        'Нет физического конца конвейера: ["routing","supply","source:ore",2,"ore"].',
      ]);

      const pinned = beltFixture(); pinned.plan.settings.beltRouting = { enabled: false, maxDepth: 1 };
      pinned.plan.expansion = 'add';
      pinned.plan.lines = [{ id: 'L', name: 'L', recipeId: 'a', count: 1, clock: 100, somersloops: 0, locked: true, duty: 0.5 }];
      const pinnedResult = solve(pinned.catalog, pinned.plan, highs);
      expect(pinnedResult.status).toBe('approximate');
      const doubled = structuredClone(pinnedResult); doubled.steps[0].cycles *= 2;
      expect(errorsOf(pinned.catalog, pinned.plan, doubled)).toEqual([
        'Изменена закреплённая линия.', 'Неверная мощность этапа.', 'Недостаточно машин для потока.', 'Подменены потоки этапа.',
        'Подменены потоки этапа.', 'Неверная итоговая мощность.', 'Нарушен баланс ore.', 'Нарушен баланс a.',
      ]);
    });

    it('сертификат топлива и сводка генерации', () => {
      const plan = createDefaultPlan(catalog); plan.mode = 'target'; plan.settings.pareto = true; plan.settings.selfSupply = 'coal';
      plan.targets = [{ itemId: 'iron-ingot', rate: 30, weight: 1, scale: 1 }];
      plan.settings.enabledRecipeIds = ['iron-ingot', 'generate-coal']; plan.settings.powerReserve = 10;
      plan.sources = ['iron-ore', 'coal', 'water'].map(itemId => ({ id: itemId, itemId, kind: 'flow' as const, limit: 100, count: 1, purity: 1 as const, minerId: '', clock: 100, importPower: 10 }));
      const result = solve(catalog, plan, highs);
      expect(result.status).toBe('approximate');
      expect(errorsOf(catalog, plan, result)).toEqual([]);

      const noSources = structuredClone(result); noSources.fuelProvenance!.sources = [];
      expect(errorsOf(catalog, plan, noSources)).toEqual(['Топливо не обеспечено выбранным первичным сырьём.']);
      const repeated = structuredClone(result); repeated.fuelProvenance!.sources.push(structuredClone(repeated.fuelProvenance!.sources[0]));
      expect(errorsOf(catalog, plan, repeated)).toEqual(['Недопустимый источник топлива.']);
      const summary = structuredClone(result); summary.generation!.power += 1;
      expect(errorsOf(catalog, plan, summary)).toEqual(['Неверная сводка генерации.']);
      const noFamily = structuredClone(plan); delete noFamily.settings.selfSupply;
      expect(errorsOf(catalog, noFamily, result)).toEqual([
        'Недопустимая конфигурация производства.', 'Генерация не разрешена планом.', 'Нарушен баланс coal.', 'Нарушен баланс water.', 'Не разрешён сертификат топлива.',
      ]);
      const sunk = structuredClone(result); sunk.surplus.push({ itemId: 'iron-ingot', rate: 1 });
      expect(errorsOf(catalog, plan, sunk)).toEqual([
        'Недопустимая утилизация.', 'Поток утилизации требует физического утилизатора.', 'Недостаточно утилизаторов.', 'Нарушен баланс iron-ingot.',
      ]);
    });

    it('невыполнимые обращения к каталогу сохраняют текст ошибки', () => {
      const plan = createDefaultPlan(catalog);
      plan.world = { id: 'w', revision: 1, unlockedRecipeIds: [], unlockedBuildingIds: [], beltId: 'no-belt', pipeId: 'no-pipe', overclockUnlocked: false, unlockedMilestoneIds: [] };
      const result = solve(catalog, createDefaultPlan(catalog), highs);
      expect(errorsOf(catalog, plan, result)).toEqual(['Транспорт мира отсутствует в каталоге.']);
      expect(render(messageOf('не ошибка', msg('validate.worldUnavailable')))).toBe('Недоступные технологии мира.');
    });
  });
});

describe('ошибки домена и подписи источников совпадают с прежними фразами', () => {
  const plan = () => createDefaultPlan(catalog);
  const world = () => createWorld(catalog, 'Мой мир', 'w1', plan());
  const workspace = () => ({ ...emptyWorkspace(catalog.version), worlds: [world()], factories: [createFactory(plan(), 'f1', world())] });

  it('файл плана: Zod-текст подставляется без изменений, пустой путь — «структура файла»', () => {
    expect(rendered(() => parsePlan({ ...plan(), settings: { ...plan().settings, clock: 0 } }))).toBe('Некорректный план: settings.clock. Too small: expected number to be >=1');
    expect(rendered(() => parsePlan({ ...plan(), targets: [] }))).toBe('Некорректный план: targets. Too small: expected array to have >=1 items');
    expect(rendered(() => parsePlan(null))).toBe('Некорректный план: структура файла. Invalid input: expected object, received null');
    expect(rendered(() => parsePlan({ ...plan(), targets: [{ ...plan().targets[0], rate: 0 }] }))).toBe('Некорректный план: targets.0.rate. Нулевая скорость цели разрешена только для готовой позиции партии.');
    expect(rendered(() => parseCatalogPlan({ ...plan(), catalogVersion: 'other-build' }, catalog))).toBe('Версия каталога плана отличается от текущей. Требуется миграция профиля.');
  });

  it('файл настройки рецептов', () => {
    const file = JSON.parse(JSON.stringify(exportRecipeSettings(catalog, plan())));
    expect(rendered(() => parseRecipeSettings(plan(), catalog))).toBe('Это не файл настройки рецептов. Файл плана или рабочего пространства импортируется в другом разделе.');
    expect(rendered(() => parseRecipeSettings({ ...file, version: 2 }, catalog))).toBe('Некорректный файл настройки рецептов: version. Invalid input: expected 1');
    expect(rendered(() => parseRecipeSettings({ ...file, progress: { unlockIds: ['p1'] }, recipes: { enabledRecipeIds: ['r1', 'r2', 'r3', 'r4', 'r5'] }, technologies: { ...file.technologies, beltId: 'warp-belt' } }, catalog)))
      .toBe('Файл содержит неизвестные для каталога steam-24656030-v1 этапы HUB или исследования MAM (p1); рецепты (r1, r2, r3 и ещё 2); конвейер (warp-belt). Настройка не изменена.');
  });

  it('рабочее пространство и мир', () => {
    const ws = workspace();
    expect(rendered(() => parseWorkspace({ ...ws, factories: [...ws.factories, ...ws.factories] }))).toBe('Повторяющиеся миры или фабрики.');
    const node = { id: 'n1', name: 'Северное железо', itemId: 'iron-ore', limit: 100 };
    const shared = structuredClone(ws); shared.worlds[0].resourceNodes = [node];
    shared.factories.push({ ...structuredClone(shared.factories[0]), id: 'f2' });
    for (const factory of shared.factories) {
      factory.plan.world!.resourceNodes = [{ ...node }];
      factory.plan.sources = [{ id: 'q', name: 'Квота', itemId: 'iron-ore', kind: 'flow', limit: 60.5, count: 1, purity: 1, minerId: '', clock: 100, sharedNodeId: 'n1' }];
    }
    expect(rendered(() => parseWorkspace(shared))).toBe('Сумма квот общего узла «Северное железо» (121) превышает его лимит (100).');
    const overclocked = plan(); overclocked.world = snapshotWorld(world()); overclocked.settings.clock = 150; overclocked.world.overclockUnlocked = false;
    expect(rendered(() => effectivePlan(catalog, overclocked))).toBe('Разгон не открыт в мире. Откройте исследование или установите частоты не выше 100%.');
  });

  it('String(error) прежней ошибки сохраняет префикс «Error: »', () => {
    const lined = plan(); lined.settings.enabledRecipeIds = [];
    lined.lines = [{ id: 'L1', name: 'Цех «Север»', recipeId: 'iron-plate', count: 1, clock: 100, somersloops: 0, duty: 1, locked: true }];
    let thrown: unknown;
    try { productionConfigurations(catalog, lined); } catch (error) { thrown = error; }
    expect(render(errorString(thrown))).toBe('Error: Линия «Цех «Север»»: рецепт или здание недоступны.');
    expect(render(errorString(new TypeError('x')))).toBe('TypeError: x');
  });

  it('пояснения мощности источника', () => {
    const base = plan();
    const explain = (source: Plan['sources'][number]) => render(sourceCapacity(catalog, base, source).explanation);
    expect(explain({ ...base.sources[0], limit: 45.5, reserve: 3 })).toBe('Буровая установка ур. 2: 120 × чистота 1 × 100% = 120/мин на узел. Конвейерная лента ур. 3: 270/мин на выход. Узлов: 1. Дополнительный лимит: 45.5/мин. Выход ограничен добычей.');
    expect(explain({ ...base.sources[0], minerId: 'miner-mk3', clock: 250, purity: 2 })).toBe('Буровая установка ур. 3: 240 × чистота 2 × 250% = 1200/мин на узел. Конвейерная лента ур. 3: 270/мин на выход. Узлов: 1. Выход ограничен транспортом.');
    const flow = { id: 'f', itemId: 'iron-ore', kind: 'flow', limit: 30, count: 1, purity: 1, minerId: '', clock: 100 } as const;
    expect(explain({ ...flow, importPower: 0.25, reserve: 40 })).toBe('Энергия импорта: 0.25 МВт на единицу потока в минуту. Резерв: 40/мин.');
    expect(explain(flow)).toBe('Энергия внешней поставки неизвестна и исключена. Резерв: 0/мин.');
    const well: Plan['sources'][number] = { id: 'w', itemId: 'water', kind: 'well', limit: null, count: 1, purity: 1, minerId: '', clock: 137.5, reserve: 10, well: { satellites: [{ purity: 0.5, count: 3 }, { purity: 2, count: 1 }] } };
    expect(explain(well)).toBe('4 спутников; один компенсатор 228.52 МВт. Каждая труба ограничивается отдельно. Резерв: 10/мин.');
    expect(explain({ ...well, itemId: 'iron-ore' })).toBe('Error: Скважина требует спутников и поддерживаемый ресурс: вода, нефть или азот.');
  });

  it('проверки конвейерной схемы и поиска распределений', () => {
    const graph = { itemId: 'ore', nodes: [{ id: 's', kind: 'supply' as const }, { id: 'split', kind: 'split' as const }, { id: 'a', kind: 'demand' as const }, { id: 'b', kind: 'demand' as const }], edges: [{ from: 's', to: 'split', rate: 60 }, { from: 'split', to: 'a', rate: 40 }, { from: 'split', to: 'b', rate: 20 }] };
    const endpoints = [{ id: 's', direction: 'supply' as const, rate: 50 }, { id: 'a', direction: 'demand' as const, rate: 40 }, { id: 'b', direction: 'demand' as const, rate: 20 }, { id: 'c', direction: 'demand' as const, rate: 5 }];
    expect(validateBeltNetwork(graph, endpoints, 1, 120).map(render)).toEqual(['Не сходится поток конца конвейера: s.', 'Разделитель не делит поток поровну.', 'Нет физического конца конвейера: c.']);
    expect(validateBeltNetwork(graph, endpoints, 5, 0).map(render)).toEqual(['Недопустимая максимальная глубина конвейерной схемы.', 'Недопустимая пропускная способность конвейера.']);
    expect(rendered(() => new DistributionSearch(5 as 1))).toBe('Глубина должна быть от 1 до 4');
    expect(rendered(() => new DistributionSearch(1).advance({ maxStates: -1, maxResults: 1 }))).toBe('Бюджет поиска должен быть неотрицательным целым числом');
    const [first] = new DistributionSearch(1).advance({ maxStates: 10, maxResults: 1 }).results;
    expect(validateDistribution({ ...first, depth: 3, splitters: 9 }, 1).map(render)).toEqual(['Неверная общая глубина', 'Неверное число устройств']);
  });
});

describe('подписи схемы, строительства, источников и прогресса совпадают с прежними фразами', () => {
  let highs: Awaited<ReturnType<typeof createHighs>>;
  beforeAll(async () => { highs = await createHighs(); });
  const solved = (plan: Plan) => {
    const result = solve(catalog, plan, highs, performance.now() + 30000);
    return { result, model: buildConstruction(catalog, plan, result) };
  };

  it('параметры подписей подставляются в прежнем виде', () => {
    expect(render(samples['schematic.residueItems'])).toBe('Железная руда: численный остаток подачи минус расход 1.250e-9 шт/мин.');
    expect(render(samples['schematic.residueFluid'])).toBe('Вода: численный остаток подачи минус расход -3.000e-8 м³/мин.');
    expect(render(samples['schematic.unbalanced'])).toBe('Не сходится баланс схемы: Железная руда. Подача 10, расход 12.5.');
    expect(render(samples['schematic.lane'])).toBe('Готово: Железная руда · лента 2');
    expect(render(samples['construction.wellSatellites'])).toBe('Вода · спутники ×0.5');
    expect(render(samples['constructionProgress.machine'])).toBe('Плавильня · Железный слиток №3');
    expect(render(samples['research.unresolvedCoordinates'])).toBe('Не найдены узлы по координатам 3,1; 4,2. Они не считаются выполненными.');
    expect(render(samples['research.reasonCompleted'])).toBe('Исследование «Катерий» — отмечено: фаза: Строительный док.');
    expect(render(samples['research.reason'])).toBe('Исследование «Катерий».');
    expect(render(samples['recipeProgress.hubSection'])).toBe('Инструктаж · уровень HUB 0');
    expect(render(msg('recipeProgress.hubSection', { phase: msg('recipeProgress.gameStart'), tier: 1 }))).toBe('Начало прохождения · уровень HUB 1');
  });

  it('схема с разделителями, соединителями и числовым остатком', () => {
    const plan = createDefaultPlan(catalog); plan.settings.beltRouting = { enabled: true, maxDepth: 4 };
    const { result, model } = solved(plan);
    const graph = buildSchematic(catalog, model, { products: result.products }, 'types');
    expect([...new Set(graph.nodes.map(n => render(n.label)))]).toEqual(['Буровая установка ур. 2', 'Плавильня', 'Конструктор', 'Сборщик',
      'Готово: Усиленная железная пластина', 'Разделитель: Железная руда', 'Разделитель: Железный слиток', 'Соединитель: Железная пластина',
      'Разделитель: Железная пластина', 'Соединитель: Железный прут', 'Разделитель: Железный прут', 'Соединитель: Винты', 'Разделитель: Винты',
      'Соединитель: Усиленная железная пластина']);
    expect(graph.warnings.map(render)).toEqual(['Железная пластина: численный остаток подачи минус расход -7.105e-15 шт/мин.',
      'Винты: численный остаток подачи минус расход -1.421e-14 шт/мин.']);
    const configurations = buildSchematic(catalog, model, { products: result.products }, 'configurations');
    const assembler = configurations.nodes.find(n => n.buildingId === 'assembler')!;
    expect(constructionDependencies(configurations)(assembler.parts!, {}).missing.map(m => render(m.label))).toEqual(['Разделитель: Железная пластина', 'Разделитель: Винты']);
  });

  it('внешние поставки по лентам и ожидание поставщиков без конвейерной схемы', () => {
    const plan = createDefaultPlan(catalog); plan.mode = 'target'; plan.targets[0].rate = 20;
    plan.sources = [
      { id: 'n1', itemId: 'iron-ore', kind: 'node', limit: null, count: 1, purity: 1, minerId: 'miner-mk2', clock: 100, name: 'Северный узел' },
      { id: 'f1', itemId: 'iron-ore', kind: 'flow', limit: 400, count: 1, purity: 1, minerId: '', clock: 100 },
      { id: 'f2', itemId: 'iron-ore', kind: 'flow', limit: 400, count: 1, purity: 1, minerId: '', clock: 100, name: '  Поезд  ', importPower: 2 },
    ];
    plan.settings.beltId = 'belt1'; plan.settings.beltRouting = { enabled: true, maxDepth: 3 };
    expect([...plan.sources.map(s => sourceLabel(catalog, plan, s.id, s.itemId)), sourceLabel(catalog, plan, 'implicit', 'coal')].map(render))
      .toEqual(['Железная руда · Северный узел', 'Железная руда · источник 2', 'Железная руда · Поезд', 'Уголь']);
    const { result, model } = solved(plan);
    expect(model.externalSources.map(s => render(s.name))).toEqual(['Железная руда · источник 2']);
    const sources = buildSchematic(catalog, model, { products: result.products }, 'types').nodes.filter(n => n.kind === 'source');
    expect(sources.map(n => render(n.label))).toEqual(['Железная руда · источник 2 · лента 1', 'Железная руда · источник 2 · лента 2',
      'Железная руда · источник 2 · лента 3', 'Железная руда · источник 2 · лента 4']);
    const plain = solved(createDefaultPlan(catalog));
    const graph = buildSchematic(catalog, plain.model, { products: plain.result.products }, 'configurations');
    const progress = constructionDependencies(graph);
    const missing = (buildingId: string) => progress(graph.nodes.find(n => n.buildingId === buildingId)!.parts!, {}).missing.map(m => render(m.label));
    expect(missing('assembler')).toEqual(['Конструктор · Железная пластина №1', 'Конструктор · Железная пластина №3', 'Конструктор · Винты №1', 'Конструктор · Винты №3']);
    expect(missing('smelter')).toEqual(['Буровая установка ур. 2 · Железная руда №1']);
  });

  it('строительство скважины и её карточки', () => {
    const plan = createDefaultPlan(catalog); plan.settings.objective = 'power';
    plan.sources = [{ id: 'well', itemId: 'water', kind: 'well', limit: null, count: 1, purity: 1, minerId: '', clock: 100, well: { satellites: [{ purity: 0.5, count: 1 }, { purity: 2, count: 2 }] } }];
    const result = { status: 'optimal', message: plainText(''), products: [], steps: [], resources: [{ sourceId: 'well', itemId: 'water', rate: 10, limit: 270, power: 150 }], surplus: [],
      power: 0, productionPower: 0, extractionPower: 0, sinkPower: 0, installedPower: 0, objectiveValue: 0, warnings: [], diagnostics: [], maxBalanceError: 0 } as Result;
    const model = buildConstruction(catalog, plan, result);
    expect(model.extraction.map(g => render(g.name))).toEqual(['Вода · компенсатор', 'Вода · спутники ×0.5', 'Вода · спутники ×2']);
    expect(buildSchematic(catalog, model, { products: [{ itemId: 'water', rate: 10 }] }, 'configurations').nodes.map(n => render(n.label)))
      .toEqual(['Добытчик скважины', 'Добытчик скважины', 'Компенсатор скважины', 'Готово: Вода']);
    expect(rendered(() => buildSchematic(catalog, model, { products: [] }, 'types'))).toBe('Не сходится баланс схемы: Вода. Подача 10, расход 0.');
  });

  it('описания этапа HUB и узла MAM, причины закрытого рецепта и места в прогрессе', () => {
    expect(researchDescription(catalog, 'Schematic_3-1_C', []).map(render)).toEqual([
      'Уровень HUB 3: фаза проекта «Распределительная платформа» (верхний уровень фазы 4). Достижение фазы не отслеживается.',
      'Список связей не подтверждает доступность: внешние события и выполнение исследований отмечаются пользователем.']);
    expect(researchDescription(catalog, 'Research_Quartz_2_C', []).map(render)).toEqual([
      'Ветка MAM: Кварц.',
      'Родители — достаточно любого: Кварцевые кристаллы ИЛИ неизвестная связь в данных игры; есть неизвестная связь.',
      'Показ узла после любого: Кварцевые кристаллы; не отмечено.',
      'Не найдены узлы по координатам 3,1. Они не считаются выполненными.',
      'Условие открытия ветки связано с подбором предметов: Неогранённый кварц (1). События подбора в калькуляторе не отслеживаются.',
      'Список связей не подтверждает доступность: внешние события и выполнение исследований отмечаются пользователем.']);
    expect(recipeResearchReasons(catalog, 'silica', []).slice(0, 3).map(render)).toEqual([
      'Исследование «Кварц».', 'Исследование «Кремнезём»: родители: Кварц.', 'Исследование «Обработка боксита»: фаза: Основная часть.']);
    const progress = buildRecipeProgress(catalog);
    const place = (id: string) => [render(progress.get(id)!.section), render(progress.get(id)!.step)];
    expect(place('iron-plate')).toEqual(['Инструктаж · уровень HUB 0', 'Стартовые чертежи']);
    expect(place('alt-steel-screw')).toEqual(['Распределительная платформа · уровень HUB 3', 'Альт.: стальной винт']);
    expect(place('plastic')).toEqual(['Строительный док · уровень HUB 5', 'Переработка нефти']);
    const sections = new Set([...progress.values()].map(p => render(p.section)));
    for (const section of ['MAM · Кварц', 'MAM · Инопланетные технологии', 'Жёсткие диски · независимые или неизвестные условия']) expect(sections).toContain(section);
  });
});
