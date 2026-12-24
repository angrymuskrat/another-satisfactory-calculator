import { useMemo, useSyncExternalStore } from 'react';

const mediaList = (query: string) => typeof window === 'undefined' || !window.matchMedia ? null : window.matchMedia(query);

export function useMediaQuery(query: string, serverValue = false): boolean {
  const subscribe = useMemo(() => (listener: () => void) => {
    const list = mediaList(query);
    list?.addEventListener('change', listener);
    return () => list?.removeEventListener('change', listener);
  }, [query]);
  return useSyncExternalStore(subscribe, () => mediaList(query)?.matches ?? serverValue, () => serverValue);
}
