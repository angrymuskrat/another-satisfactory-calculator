import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Message, MessageParam } from '../packages/domain/messages';
import { LocaleProvider, messages, useT } from '../apps/web/src/i18n';
import { activeLocale, setActiveLocale } from '../apps/web/src/i18n/active';
import { en } from '../apps/web/src/i18n/en';
import { ru } from '../apps/web/src/i18n/ru';
import { gameName } from '../apps/web/src/i18n/gameNames';
import { detectLocale, LOCALE_KEY, LOCALES } from '../apps/web/src/i18n/locales';
import { plural } from '../apps/web/src/i18n/plural';
import { renderMessage } from '../apps/web/src/i18n/renderMessage';
import { samples } from './coreMessageSamples';

const CYRILLIC = /[а-яё]/i;
const LEAKS = ['undefined', 'NaN', '[object Object]'];

type Entry = { path: string; value: unknown };

function entries(value: unknown, path = ''): Entry[] {
  if (typeof value !== 'object' || value === null) return [{ path, value }];
  return Object.entries(value).flatMap(([key, child]) => entries(child, path ? `${path}.${key}` : key));
}

/** Stands in for any parameter type at once: number, Latin string, list, flag or object with fields. */
function anyParam(n: number): unknown {
  const handler: ProxyHandler<object> = {
    get(_, key) {
      if (key === Symbol.toPrimitive) return (hint: string) => (hint === 'number' ? n : 'Sample');
      if (key === Symbol.iterator) return function* () { yield 'Sample'; };
      if (key === 'toString') return () => 'Sample';
      if (key === 'valueOf') return () => n;
      if (key === 'join') return (separator = ',') => ['Sample', 'Sample'].join(separator);
      if (key === 'length') return 2;
      if (typeof key === 'symbol' || key === 'then' || key === '$$typeof' || key.startsWith('@@') || key.startsWith('_')) return undefined;
      return anyParam(n);
    },
  };
  return new Proxy({}, handler);
}

function text(result: unknown): string {
  if (typeof result === 'string') return result;
  if (isValidElement(result)) return renderToStaticMarkup(result as ReactNode as Parameters<typeof renderToStaticMarkup>[0]);
  throw new Error(`unexpected result ${typeof result}`);
}

function latin(param: MessageParam): MessageParam {
  if (typeof param === 'string') return 'Sample';
  if (typeof param === 'number' || 'ref' in param) return param;
  return latinMessage(param);
}

function latinMessage(message: Message): Message {
  if (!message.params) return message;
  return { ...message, params: Object.fromEntries(Object.entries(message.params).map(([key, value]) => [key, latin(value)])) };
}

const packEntries = entries(en).filter(({ path }) => !path.startsWith('core.'));

describe('English pack: no Cyrillic', () => {
  let previous: ReturnType<typeof activeLocale>;
  beforeAll(() => { previous = activeLocale(); setActiveLocale({ id: 'en', tag: 'en-US' }); });
  afterAll(() => setActiveLocale(previous));

  it.each(packEntries.filter(({ value }) => typeof value === 'string'))('$path', ({ value }) => {
    expect(value).not.toMatch(CYRILLIC);
  });

  it.each(packEntries.filter(({ value }) => typeof value === 'function'))('$path(...)', ({ value }) => {
    const fn = value as (...args: unknown[]) => unknown;
    for (const n of [1, 2, 5]) {
      const result = text(fn(...Array.from({ length: Math.max(fn.length, 1) }, () => anyParam(n))));
      expect(result).not.toMatch(CYRILLIC);
      for (const leak of LEAKS) expect(result).not.toContain(leak);
    }
    for (const fill of [false, undefined, 0]) {
      let result: string;
      try { result = text(fn(...Array.from({ length: fn.length }, () => fill))); } catch { continue; }
      expect(result).not.toMatch(CYRILLIC);
    }
  });

  it.each(Object.entries(samples))('core %s', (code, sample) => {
    const result = renderMessage(latinMessage(sample), en);
    expect(result.trim()).not.toBe('');
    expect(result).not.toMatch(CYRILLIC);
    for (const leak of LEAKS) expect(result).not.toContain(leak);
    expect(result).not.toBe(en.core.unknown({ code }));
  });

  it('game names in parameters come from the English dictionary', () => {
    expect(gameName('item', 'iron-ore', 'iron-ore')).toBe('Iron Ore');
    expect(renderMessage(samples['solve.sourceExhausted'], en)).toContain('Iron Ore');
  });

  it('unknown code text', () => {
    expect(en.core.unknown({ code: 'x.y' })).toBe('Unknown message: x.y');
  });
});

describe('English and Russian packs have the same shape', () => {
  const shape = (value: unknown): unknown => typeof value === 'object' && value !== null
    ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, shape(child)]).sort(([a], [b]) => String(a).localeCompare(String(b))))
    : typeof value;

  it('same keys and the same kind of value everywhere', () => {
    expect(shape(en)).toEqual(shape(ru));
  });

  it('templates take the same number of parameters', () => {
    const arity = new Map(entries(ru).filter(({ value }) => typeof value === 'function').map(({ path, value }) => [path, (value as Function).length]));
    for (const { path, value } of entries(en)) if (typeof value === 'function') expect([path, (value as Function).length]).toEqual([path, arity.get(path)]);
  });
});

describe('English plural forms', () => {
  const forms = { one: 'machine', other: 'machines' };

  it('1 is one, 0, 2 and 5 are other', () => {
    expect([1, 0, 2, 5].map((n) => plural('en-US', n, forms))).toEqual(['machine', 'machines', 'machines', 'machines']);
  });

  it('pack templates agree in number', () => {
    expect(en.results.lineCount(1, false)).toBe('1 belt');
    expect(en.results.lineCount(2, true)).toBe('2 pipes');
    expect(en.profiles.planSummary(1, 5, 'Target output')).toBe('1 product · 5 sources · Target output');
  });

  it('counted nouns in templates take the singular at 1 and the plural otherwise', () => {
    const core = (code: Message['code'], params: Record<string, number>) => renderMessage({ code, params }, en);
    expect(core('solve.smoothMachineBudget', { minimum: 1, limit: 1 })).toContain('minimum of 1 physical machine was found');
    expect(core('solve.smoothMachineBudget', { minimum: 1, limit: 1 })).toContain('up to 1 machine.');
    expect(core('solve.smoothMachineBudget', { minimum: 3, limit: 4 })).toContain('3 physical machines');
    expect(core('solve.smoothRecipesFirst', { minimum: 1, limit: 1 })).toContain('up to 1 machine,');
    expect(core('solve.timedOutWithPlan', { machineMinimum: 1 })).toContain('is 1 machine.');
    expect(core('solve.unprovenMachineMinimum', { machines: 1, limit: 1 })).toBe('The machine minimum is not proven: the budget of up to 1 machine is counted from a found plan of 1 machine. Continuing the search may narrow it.');
    expect(core('solve.smoothUnprovenBudget', { machines: 3, limit: 4 })).toContain('up to 4 machines, counted from a found plan of 3 machines.');
    expect(core('solve.smoothUnprovenRecipesFirst', { machines: 1, limit: 4 })).toContain('up to 4 machines, counted from a found plan of 1 machine, the number');
    expect(core('solve.smoothUnprovenRecipesFirst', { machines: 1, limit: 4 })).toContain('A simpler plan outside the budget is not ruled out.');
    expect(core('analysis.noteAlternatesOmitted', { checked: 1, omitted: 2 })).toContain('The first 1 alternate were');
    expect(en.analysisPanel.joint(1)).toContain('1 condition was');
    expect(en.schematic.heading(1, 1)).toContain('1 building in total · 1 logistics device');
    expect(en.schematic.heading(2, undefined)).toContain('2 buildings in total');
    expect(en.schematicNodeCard.configurations(1)).toBe('1 configuration · expand members');
    expect(en.schematicNodeCard.configurations(3)).toBe('3 configurations · expand members');
    expect(en.construction.materialsSummary(1, 1, 1)).toContain('known for 1 of 1 physical machine.');
    expect(en.construction.statusCosts(1, 1, 1, 1)).toContain('1 of 1 building type and 1 of 1 extractor type');
  });
});

describe('language choice', () => {
  const ids = LOCALES.map((l) => l.id);

  it('English is in the language list', () => {
    expect(LOCALES).toContainEqual({ id: 'en', label: 'English', tag: 'en-US' });
  });

  it('browser language, then English as the fallback', () => {
    expect(detectLocale(['en-US'], null, ids)).toBe('en');
    expect(detectLocale(['ru-RU'], null, ids)).toBe('ru');
    expect(detectLocale(['de-DE'], null, ids)).toBe('en');
  });

  function renderWith(languages: string[], stored: string | null) {
    const store = new Map(stored === null ? [] : [[LOCALE_KEY, stored]]);
    const writes: string[] = [];
    vi.stubGlobal('navigator', { languages });
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { writes.push(key); store.set(key, value); } });
    const previous = activeLocale();
    try {
      let seen = '';
      const Probe = () => { seen = useT().locale.name; return null; };
      renderToStaticMarkup(createElement(LocaleProvider, null, createElement(Probe)));
      return { seen, stored: store.get(LOCALE_KEY), writes, outside: messages().locale.name, tag: activeLocale().tag };
    } finally {
      setActiveLocale(previous);
      vi.unstubAllGlobals();
    }
  }

  it('the provider gives the English pack for an English browser', () => {
    expect(renderWith(['en-US'], null)).toMatchObject({ seen: 'English', outside: 'English', tag: 'en-US', writes: [] });
  });

  it('a German browser gets English', () => {
    expect(renderWith(['de-DE'], null).seen).toBe('English');
  });

  it('a saved choice wins over the browser language', () => {
    expect(renderWith(['en-US'], 'ru').seen).toBe('Русский');
  });

  it('an unknown saved value falls back to the browser language and is not rewritten', () => {
    expect(renderWith(['ru-RU'], 'de')).toMatchObject({ seen: 'Русский', stored: 'de', writes: [] });
    expect(renderWith(['en-US'], 'de')).toMatchObject({ seen: 'English', stored: 'de', writes: [] });
  });
});
