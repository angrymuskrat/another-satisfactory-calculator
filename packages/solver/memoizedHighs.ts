import type { solve } from './solve';

type Highs = Parameters<typeof solve>[2];

/** Запоминает только оптимальные ответы: ответ с лимитом времени зависит от того, сколько времени осталось. */
export function memoizedHighs(highs: Highs): Highs {
  const optimal = new Map<string, ReturnType<Highs['solve']>>();
  return {
    ...highs,
    solve: (lp, options) => {
      const { time_limit: _timeLimit, ...rest } = options ?? {};
      const key = `${JSON.stringify(rest)}\n${lp}`;
      const cached = optimal.get(key);
      if (cached) return cached;
      const solution = highs.solve(lp, options);
      if (solution.Status === 'Optimal') optimal.set(key, solution);
      return solution;
    },
  };
}
