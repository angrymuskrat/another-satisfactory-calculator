import { useSyncExternalStore } from 'react';
import type { Point } from './schematicLayout';

export const SCHEMATIC_MOTION_KEY = 'satisfactory:schematic-motion:v1';
export const MOTION_EDGE_LIMIT = 60;
const SLOWEST = 24, FASTEST_EXTRA = 72;

export function readMotion(storage: Storage | null): boolean {
  try { return storage?.getItem(SCHEMATIC_MOTION_KEY) !== 'off'; } catch { return true; }
}

export function writeMotion(storage: Storage | null, on: boolean): void {
  try { storage?.setItem(SCHEMATIC_MOTION_KEY, on ? 'on' : 'off'); } catch { /* Закрытое хранилище: выбор живёт до перезагрузки. */ }
}

export function flowSpeed(rate: number, maxRate: number): number {
  return SLOWEST + (maxRate > 0 ? FASTEST_EXTRA * Math.min(1, Math.max(0, rate / maxRate)) : 0);
}

export function flowDots(points: Point[], speed: number): { x: number; y: number; dx: number; dy: number; seconds: number }[] {
  const dots: { x: number; y: number; dx: number; dy: number; seconds: number }[] = [];
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1], dx = points[i].x - from.x, dy = points[i].y - from.y, length = Math.hypot(dx, dy);
    if (length > 0) dots.push({ x: from.x, y: from.y, dx, dy, seconds: length / speed });
  }
  return dots;
}

function browserStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}
let chosen: boolean | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function chooseMotion(on: boolean): void {
  chosen = on;
  writeMotion(browserStorage(), on);
  for (const listener of listeners) listener();
}

export const useSchematicMotion = () => useSyncExternalStore(subscribe, () => chosen ??= readMotion(browserStorage()));

const REDUCED = '(prefers-reduced-motion: reduce)';
const reducedQuery = () => typeof window === 'undefined' || !window.matchMedia ? null : window.matchMedia(REDUCED);
const subscribeReduced = (listener: () => void) => {
  const query = reducedQuery();
  query?.addEventListener('change', listener);
  return () => query?.removeEventListener('change', listener);
};

export const useReducedMotion = () => useSyncExternalStore(subscribeReduced, () => !!reducedQuery()?.matches, () => false);
