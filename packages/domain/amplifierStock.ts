import type { Plan } from './types';

const AMPLIFIER_MILESTONE = 'p2:production-amplifier';

export const amplifiersLockedInWorld = (plan: Plan): boolean => !!plan.world && !plan.world.unlockedMilestoneIds.includes(AMPLIFIER_MILESTONE);

/** A stock left over from before the world locked amplifiers stays editable: the calculation refuses to run until it is zeroed. */
export const amplifierStockVisible = (plan: Plan): boolean => !amplifiersLockedInWorld(plan) || (plan.somersloopBudget ?? 0) > 0;
