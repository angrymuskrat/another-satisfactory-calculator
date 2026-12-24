import type { HighsSolver } from './highs';

/** Прерванный ответ повторяется, только пока времени не больше прежнего: больший срок может закрыть ту же модель. */
export function memoizedHighs(highs: HighsSolver): HighsSolver {
  const optimal = new Map<string, ReturnType<HighsSolver['solve']>>();
  const interrupted = new Map<string, { limit: number; solution: ReturnType<HighsSolver['solve']> }>();
  return {
    ...highs,
    solve: (lp, options, start) => {
      const { time_limit: limit = Infinity, ...rest } = options ?? {};
      const key = `${JSON.stringify(rest)}\n${lp}`;
      const cached = optimal.get(key);
      if (cached) return cached;
      const stopped = interrupted.get(key);
      if (stopped && Number(limit) <= stopped.limit) return stopped.solution;
      const solution = highs.solve(lp, options, start);
      if (solution.Status === 'Optimal') optimal.set(key, solution);
      else if (solution.Status === 'Time limit reached') interrupted.set(key, { limit: Number(limit), solution });
      return solution;
    },
  };
}
