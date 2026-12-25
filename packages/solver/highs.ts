import { createRequire } from 'node:module';
import type loadHighs from 'highs';
type PackageHighs = Awaited<ReturnType<typeof loadHighs>>;
/** Must name every column of the model: HiGHS fails the whole solve on a missing or unknown one. */
export type HighsStart = Record<string, number>;
export type HighsSolver = Omit<PackageHighs, 'solve'> & {
  solve: (...args: [...Parameters<PackageHighs['solve']>, start?: HighsStart]) => ReturnType<PackageHighs['solve']>;
};
const require = createRequire(import.meta.url);
/** Node loader; browser worker imports the generated ES module directly. */
export const createHighs: (...args: Parameters<typeof loadHighs>) => Promise<HighsSolver> = require('./vendor/highs.cjs');
