import { useSyncExternalStore } from 'react';

const active = new Set<Worker>();
const listeners = new Set<() => void>();
// Синхронное оповещение слило бы первый показ с началом расчёта: live-область появилась бы сразу с текстом и не была бы прочитана.
const notify = () => queueMicrotask(() => listeners.forEach(listener => listener()));

export function solverStarted(worker: Worker) { active.add(worker); notify(); }
export function solverStopped(worker: Worker) { if (active.delete(worker)) notify(); }

/** Любой расчёт решателя на странице: личный план, быстрый заказ или проверка поставки. */
export const useSolverBusy = () => useSyncExternalStore(
  listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  () => active.size > 0,
  () => false,
);
