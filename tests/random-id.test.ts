import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomId } from '../apps/web/src/randomId';

const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('randomId', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('без crypto.randomUUID выдаёт уникальные UUID v4', () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const ids = Array.from({ length: 1000 }, randomId);
    for (const id of ids) expect(id).toMatch(uuidV4);
    expect(new Set(ids).size).toBe(1000);
  });

  it('с crypto.randomUUID берёт его значение', () => {
    vi.stubGlobal('crypto', { randomUUID: () => '00000000-0000-4000-8000-000000000000', getRandomValues: crypto.getRandomValues.bind(crypto) });
    expect(randomId()).toBe('00000000-0000-4000-8000-000000000000');
  });
});
