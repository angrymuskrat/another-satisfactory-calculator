import { describe, expect, it } from 'vitest';
import { isCalculateShortcut } from '../apps/web/src/useCalculateShortcut';

const key = (patch: Partial<Parameters<typeof isCalculateShortcut>[0]>) => ({ key: 'Enter', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, ...patch });

describe('isCalculateShortcut', () => {
  it('Ctrl+Enter и Cmd+Enter запускают расчёт', () => {
    expect(isCalculateShortcut(key({ ctrlKey: true }))).toBe(true);
    expect(isCalculateShortcut(key({ metaKey: true }))).toBe(true);
  });
  it('простой Enter, другие модификаторы, автоповтор и набор IME — нет', () => {
    expect(isCalculateShortcut(key({}))).toBe(false);
    expect(isCalculateShortcut(key({ ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isCalculateShortcut(key({ ctrlKey: true, altKey: true }))).toBe(false);
    expect(isCalculateShortcut(key({ ctrlKey: true, repeat: true }))).toBe(false);
    expect(isCalculateShortcut(key({ ctrlKey: true, isComposing: true }))).toBe(false);
    expect(isCalculateShortcut(key({ ctrlKey: true, key: 'a' }))).toBe(false);
  });
});
