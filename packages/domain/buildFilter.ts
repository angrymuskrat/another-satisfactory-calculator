export type BuildFilter = 'all' | 'built' | 'next';

export function matchesBuildFilter(filter: BuildFilter, state: { built: number; ready: number }): boolean {
  if (filter === 'built') return state.built > 0;
  if (filter === 'next') return state.ready > 0;
  return true;
}
