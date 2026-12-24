import type { HighsSolver } from './highs';

/** Запоминает только оптимальные ответы: ответ с лимитом времени зависит от того, сколько времени осталось. */
export function memoizedHighs(highs: HighsSolver): HighsSolver {
  const optimal = new Map<string, ReturnType<HighsSolver['solve']>>();
  return {
    ...highs,
    solve: (lp, options, start) => {
      const { time_limit: _timeLimit, ...rest } = options ?? {};
      const key = `${JSON.stringify(rest)}\n${lp}`;
      const cached = optimal.get(key);
      if (cached) return cached;
      const solution = highs.solve(lp, options, start);
      if (solution.Status === 'Optimal') optimal.set(key, solution);
      return solution;
    },
  };
}
