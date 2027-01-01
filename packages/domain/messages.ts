export type MessageRef = {
  ref: 'item' | 'recipe' | 'building' | 'miner' | 'belt' | 'pipe' | 'category'
    | 'schematic' | 'researchTree' | 'gamePhase' | 'generator';
  id: string;
};

export type MessageParam = number | string | MessageRef | Message;

export type MessageCode = 'result.timeout'
  | 'solve.plainText' | 'solve.unknownError'
  | 'solve.ratioNotPositive' | 'solve.rateTooSmall' | 'solve.paretoNeedsTarget'
  | 'solve.refinementNumericFailure' | 'solve.integerMachinesUnconfirmed' | 'solve.integerToleranceFailure'
  | 'solve.timedOutWithPlan' | 'solve.numericFailureWithPlan' | 'solve.optimalFixedClock' | 'solve.autoClockApproximate'
  | 'solve.noteAveragePower' | 'solve.noteParetoApproximate' | 'solve.noteSmoothPower'
  | 'solve.smoothRecipesFirst' | 'solve.smoothMachineBudget' | 'solve.smoothResourcesFirst' | 'solve.smoothMachinesFirst'
  | 'solve.unprovenMachineMinimum' | 'solve.smoothUnprovenBudget' | 'solve.smoothUnprovenRecipesFirst'
  | 'solve.noteConservativePower' | 'solve.noteCatalogUnverified'
  | 'solve.importPowerUnknown' | 'solve.somersloopAverage' | 'solve.exportsNeedConsumer' | 'solve.estimatedPower'
  | 'solve.sinkUnavailable' | 'solve.weightedSingleProduct'
  | 'solve.batchInStock' | 'solve.noPositiveOutput' | 'solve.sourceExhausted' | 'solve.powerLimitReached'
  | 'solve.validationFailed' | 'solve.autoClockInfeasible'
  | 'solve.infeasible' | 'solve.unbounded' | 'solve.timeout' | 'solve.error'
  | 'solve.minimumsInfeasible' | 'solve.checkConstraints' | 'solve.alternativeIncomplete' | 'solve.weightRange'
  | 'variants.maximum' | 'variants.compact' | 'variants.economy' | 'variants.resources' | 'variants.simple'
  | 'variants.invalidPlan' | 'variants.outputLossUnconfirmed'
  | 'pareto.unavailable' | 'pareto.needsTarget' | 'pareto.refinementLabel' | 'pareto.minimumPower'
  | 'pareto.minimumItem' | 'pareto.itemCap' | 'pareto.timedOut'
  | 'workingPlans.resourceItem' | 'workingPlans.resources' | 'workingPlans.machines' | 'workingPlans.verified'
  | 'beltRouting.unboundedSeed' | 'beltRouting.searchIncomplete' | 'beltRouting.compositionsNotExhausted'
  | 'beltRouting.found' | 'beltRouting.routingChecked' | 'beltRouting.externalLanes' | 'beltRouting.tooManyEndpoints'
  | 'beltNetwork.searchLimit' | 'beltNetwork.unknownCapacity'
  | 'build.transportMissing' | 'build.itemMissing' | 'build.catalogVersionMismatch' | 'build.unknownRecipesOrBuildings'
  | 'build.invalidRecipe' | 'build.unknownRecipePower' | 'build.invalidRecipeIngredients'
  | 'build.minerMismatch' | 'build.waterPurity' | 'build.reserveNeedsLimit' | 'build.ratioRange'
  | 'build.selfSupplyRawOnly' | 'build.noGenerator' | 'build.buildingLimitUnknown'
  | 'fuelProvenance.pathsUnconfirmed'
  | 'diagnoseSupply.missingRaw' | 'diagnoseSupply.itemList' | 'diagnoseSupply.extraSupply'
  | 'analysis.timeBudgetExhausted' | 'residues.noRequiredOutput'
  | 'solverWorker.orderLabel' | 'solverWorker.unavailableLabel' | 'solverWorker.loadFailed'
  | 'analysis.perMinuteFluid' | 'analysis.perMinuteItems'
  | 'analysis.sourceLimit' | 'analysis.sourceAddMiner' | 'analysis.sourceAddFlow'
  | 'analysis.powerLimit' | 'analysis.peakPowerLimit' | 'analysis.buildingLimit'
  | 'analysis.enableBuilding' | 'analysis.unlockBuilding' | 'analysis.enableSink'
  | 'analysis.enableExtractor' | 'analysis.enableWell'
  | 'analysis.enableRecipe' | 'analysis.unlockRecipe'
  | 'analysis.withoutAmplifiers' | 'analysis.expansionKeep' | 'analysis.expansionAdd' | 'analysis.expansionRebuild'
  | 'analysis.objectivePower' | 'analysis.objectiveSmoothPower' | 'analysis.objectiveResources' | 'analysis.objectiveBuildings'
  | 'analysis.alternate' | 'analysis.toggleEnable' | 'analysis.toggleDisable' | 'analysis.joint'
  | 'analysis.noteExpansion' | 'analysis.noteObjectives' | 'analysis.noteAlternates' | 'analysis.noteNoAlternates'
  | 'analysis.noteAlternatesOmitted' | 'analysis.noteAlternatesTooLarge' | 'analysis.noteAlternatesFailed' | 'analysis.noteRecipes' | 'analysis.noteConstraints'
  | 'analysis.noteOtherChecksSkipped' | 'analysis.notePartial'
  | 'analysis.recipesMissing' | 'analysis.constraintsChanged'
  | 'residues.shipmentTo' | 'residues.conditionalShipment' | 'residues.withoutCompetingProcessing' | 'residues.withSink'
  | 'residues.reuse' | 'residues.recipeRoute' | 'residues.sinkRoute' | 'residues.avoidRoute'
  | 'residues.incompleteOutput' | 'residues.pickByproduct' | 'residues.finiteLimit'
  | 'fuelProvenance.certificateNotAllowed' | 'fuelProvenance.unconfirmed' | 'fuelProvenance.invalidSource'
  | 'fuelProvenance.invalidPath' | 'fuelProvenance.notEnsured'
  | 'validate.worldUnavailable' | 'validate.invalidConfiguration' | 'validate.stageClock' | 'validate.generatorMode'
  | 'validate.unavailableRecipe' | 'validate.duplicateConfiguration' | 'validate.recipeLoad' | 'validate.machineCount'
  | 'validate.lineCapacityExceeded' | 'validate.pinnedLineChanged' | 'validate.stagePower' | 'validate.machinesInsufficient'
  | 'validate.stageFlowsSwapped' | 'validate.existingLineSkipped' | 'validate.amplifierBudget'
  | 'validate.duplicateSource' | 'validate.sourceItemSwapped' | 'validate.wellCompensators' | 'validate.invalidWell'
  | 'validate.invalidNode' | 'validate.minerCount' | 'validate.minerCountMismatch' | 'validate.reserveNeedsFinite'
  | 'validate.externalSourceNotAllowed' | 'validate.sourceLimit' | 'validate.resourceLimitExceeded' | 'validate.miningPower'
  | 'validate.unknownTotalLimitItem' | 'validate.totalLimitExceeded'
  | 'validate.invalidShipment' | 'validate.productMissing' | 'validate.exportNoReceiver' | 'validate.invalidExport'
  | 'validate.invalidSink' | 'validate.sinkNeedsPhysical' | 'validate.sinksInsufficient'
  | 'validate.selfSupplyRawOnly' | 'validate.generationSummary' | 'validate.generationShort' | 'validate.generationNotAllowed'
  | 'validate.totalPower' | 'validate.balance' | 'validate.orderNotMet' | 'validate.minimumNotMet'
  | 'validate.productForbidden' | 'validate.maximumExceeded' | 'validate.proportionViolated'
  | 'validate.powerLimitExceeded' | 'validate.peakPowerLimitExceeded' | 'validate.buildingLimitExceeded'
  | 'validate.machineBudget' | 'validate.beltSchemeMissing' | 'validate.beltDepthMismatch' | 'validate.beltSinkCount'
  | 'validate.beltExtraNetwork' | 'validate.beltItemMissing' | 'validate.beltCheckFailed'
  | 'machineMultiples.buildingLimit' | 'machineMultiples.somersloops' | 'machineMultiples.blockUnavailable'
  | 'messages.errorString'
  | 'validation.invalidPlan'
  | 'validation.duplicateIds'
  | 'validation.duplicateSharedNodes'
  | 'validation.duplicateBatchItem'
  | 'validation.duplicateLine'
  | 'validation.duplicateExport'
  | 'validation.minAboveMax'
  | 'validation.duplicateTarget'
  | 'validation.duplicateSources'
  | 'validation.wellNeedsSatellites'
  | 'validation.satellitesOnlyForWell'
  | 'validation.wellResourceUnsupported'
  | 'validation.zeroRateTarget'
  | 'validation.recipesFirstConflict'
  | 'recipeSettingsFile.notRecipeSettings' | 'recipeSettingsFile.invalidFile' | 'recipeSettingsFile.unknownIds'
  | 'recipeSettingsFile.unknownGroup' | 'recipeSettingsFile.groupList'
  | 'recipeSettingsFile.kindProgress' | 'recipeSettingsFile.kindRecipes' | 'recipeSettingsFile.kindBuildings'
  | 'recipeSettingsFile.kindBuildingLimits' | 'recipeSettingsFile.kindExtractors' | 'recipeSettingsFile.kindBelt' | 'recipeSettingsFile.kindPipe'
  | 'worlds.unknownContent' | 'worlds.unknownUnlock' | 'worlds.duplicateIds' | 'worlds.worldCatalogsDiffer'
  | 'worlds.factoryMismatch' | 'worlds.factoryWorldMissing' | 'worlds.snapshotMismatch' | 'worlds.workspaceCatalogVersion'
  | 'worlds.worldChanged' | 'worlds.catalogChange' | 'worlds.previewStale'
  | 'worlds.workspaceCatalogsDiffer'
  | 'worldPlanValidation.catalogVersion' | 'worldPlanValidation.unknownSchemes' | 'worldPlanValidation.unknownLimitItem'
  | 'worldPlanValidation.unknownIds' | 'worldPlanValidation.unknownTransport' | 'worldPlanValidation.minerMismatch'
  | 'plannerCompatibility.legacyPlan' | 'plannerCompatibility.legacyCleanup'
  | 'availability.transportMissing' | 'availability.overclockLocked' | 'availability.wellsLocked'
  | 'availability.amplifiersLocked' | 'availability.unknownUnlocks'
  | 'production.lineUnavailable' | 'production.amplifierSlots' | 'production.invalidWell' | 'production.pipeMissing'
  | 'sharedResources.worldRequired' | 'sharedResources.flowOnly' | 'sharedResources.finiteQuota' | 'sharedResources.nodeMissing'
  | 'sharedResources.itemMismatch' | 'sharedResources.quotaExceedsLimit' | 'sharedResources.quotasExceedLimit'
  | 'sharedResources.workspaceQuotasExceed'
  | 'sourceCapacity.flow' | 'sourceCapacity.wellsLocked' | 'sourceCapacity.well' | 'sourceCapacity.minerLocked'
  | 'sourceCapacity.minerDisabled' | 'sourceCapacity.wellDisabled'
  | 'sourceCapacity.missing' | 'sourceCapacity.node'
  | 'beltNetwork.invalidDepth' | 'beltNetwork.invalidCapacity' | 'beltNetwork.duplicateEndpoints' | 'beltNetwork.invalidEndpointRate'
  | 'beltNetwork.duplicateNodes' | 'beltNetwork.unknownNodeEdge' | 'beltNetwork.invalidRate' | 'beltNetwork.unknownEndpoint'
  | 'beltNetwork.endpointFlow' | 'beltNetwork.endpointConnections' | 'beltNetwork.endpointExtraConnection'
  | 'beltNetwork.deviceBalance' | 'beltNetwork.splitterPorts' | 'beltNetwork.splitterUneven' | 'beltNetwork.mergerPorts'
  | 'beltNetwork.unknownDevice' | 'beltNetwork.endpointMissing' | 'beltNetwork.depthExceeded' | 'beltNetwork.loopInBlock'
  | 'beltRouting.invalidDepth' | 'beltRouting.invalidBudget'
  | 'beltRouting.distributionDuplicateIds' | 'beltRouting.distributionInvalidFraction' | 'beltRouting.distributionUnknownNode'
  | 'beltRouting.distributionInputCount' | 'beltRouting.distributionDepth' | 'beltRouting.distributionInput'
  | 'beltRouting.distributionOutput' | 'beltRouting.distributionPorts' | 'beltRouting.distributionBalance'
  | 'beltRouting.distributionUnequalOutputs' | 'beltRouting.distributionCycle' | 'beltRouting.distributionShares'
  | 'beltRouting.distributionOutputSum' | 'beltRouting.distributionTotalDepth' | 'beltRouting.distributionDeviceCount'
  | 'beltRoutingResult.invalidLaneCount'
  | 'schematic.beltCheckFailed'
  | 'api.originForbidden' | 'api.invalidFields' | 'api.internalError' | 'api.rateLimited' | 'api.usernameTaken'
  | 'api.invalidCredentials' | 'api.loginRequired' | 'api.invalidPlan' | 'api.notFound' | 'api.revisionConflict'
  | 'api.routeNotFound' | 'api.worldsLoginRequired' | 'api.ownerChanged' | 'api.invalidWorkspace' | 'api.workspaceConflict' | 'api.recordConflict'
  | 'api.bodyTooLarge' | 'api.unsupportedMediaType' | 'api.invalidRequest'
  | 'sourceLabel.item' | 'sourceLabel.named' | 'sourceLabel.numbered'
  | 'construction.name' | 'construction.wellPressurizer' | 'construction.wellSatellites'
  | 'construction.transportMissing' | 'construction.recipeMissing' | 'construction.buildingMissing' | 'construction.configurationMissing'
  | 'construction.invalidClock' | 'construction.invalidConfiguration' | 'construction.minerMissing' | 'construction.invalidSource'
  | 'construction.sinkMissing' | 'construction.invalidSinkRouting' | 'construction.invalidFlows'
  | 'schematic.building' | 'schematic.wellPressurizer' | 'schematic.wellExtractor' | 'schematic.lane'
  | 'schematic.product' | 'schematic.export' | 'schematic.splitter' | 'schematic.merger'
  | 'schematic.residueItems' | 'schematic.residueFluid'
  | 'schematic.invalidFlow' | 'schematic.invalidMachineCount' | 'schematic.tooManyMachines' | 'schematic.invalidInputLanes'
  | 'schematic.invalidOutputLanes' | 'schematic.unknownCapacity' | 'schematic.unbalanced' | 'schematic.incompleteRouting'
  | 'schematic.unknownRoutingItem' | 'schematic.unmatchedEndpoint'
  | 'constructionProgress.machine'
  | 'research.mamBranch' | 'research.mamBranchSeasonal' | 'research.alternatives' | 'research.unknownLink' | 'research.unknownLinkShort'
  | 'research.stateSatisfied' | 'research.statePending' | 'research.stateUnknown'
  | 'research.parents' | 'research.unhiddenBy' | 'research.schemeCondition' | 'research.grantedBy' | 'research.hubPhase'
  | 'research.unresolvedCoordinates' | 'research.coordinates' | 'research.coordinate' | 'research.notProjected' | 'research.disclaimer'
  | 'research.reason' | 'research.reasonCompleted' | 'research.requirements'
  | 'research.reasonParents' | 'research.reasonRequired' | 'research.reasonGrantedBy' | 'research.reasonPhase' | 'research.reasonCycle'
  | 'recipeProgress.hubSection' | 'recipeProgress.gameStart' | 'recipeProgress.mamSection' | 'recipeProgress.hardDriveSection'
  | 'recipeProgress.otherSection' | 'recipeProgress.unknownSection' | 'recipeProgress.step' | 'recipeProgress.unknownStep'
  | 'recipeProgress.invalidSelection' | 'recipeProgress.planChanged' | 'recipeProgress.worldStale' | 'recipeProgress.factoryBehind';

export type Message = { code: MessageCode; params?: Record<string, MessageParam> };

export function msg(code: MessageCode, params?: Message['params']): Message {
  return params === undefined ? { code } : { code, params };
}

export const plainText = (text: string): Message => msg('solve.plainText', { text });

/** A runtime or library `Error` has no code; its own text is shown as is. */
export function messageOf(error: unknown, fallback: Message): Message {
  if (error instanceof DomainError) return msg(error.code, error.params);
  return error instanceof Error ? plainText(error.message) : fallback;
}

/**
 * Reproduces `String(error)` of the plain `Error` a `DomainError` replaced: callers that showed
 * `String(error)` displayed the «Error: » prefix, and the visible text must stay the same.
 */
export function errorString(error: unknown): Message {
  return error instanceof DomainError ? msg('messages.errorString', { error: msg(error.code, error.params) }) : plainText(String(error));
}

export class DomainError extends Error {
  readonly code: MessageCode;
  readonly params?: Message['params'];

  constructor(code: MessageCode, params?: Message['params']) {
    super(code);
    this.name = 'DomainError';
    this.code = code;
    if (params !== undefined) this.params = params;
  }
}
