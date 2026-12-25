import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultPlan } from '../packages/domain/defaults';
import type { Catalog, Plan } from '../packages/domain/types';
import catalogJson from '../packages/game-data/catalog.json';
import { AUTOSAVE_DELAY, createFactoryAutosave, type SaveOutcome, type SaveState } from '../apps/web/src/factoryAutosave';

const plan = (name: string): Plan => ({ ...createDefaultPlan(catalogJson as Catalog), name });
const a = plan('a'), b = plan('b');
const at = '2026-12-25T10:00:00.000Z';

function setup(answers: SaveOutcome[] = []) {
  const sent: string[] = [], states: SaveState[] = [];
  const waiting: ((outcome: SaveOutcome) => void)[] = [];
  let manual = false;
  const autosave = createFactoryAutosave({
    savedAt: null,
    onState: state => states.push(state),
    save: next => {
      sent.push(next.name);
      if (manual) return new Promise(resolve => waiting.push(resolve));
      return Promise.resolve(answers.shift() ?? { kind: 'saved', at });
    },
  });
  return { autosave, sent, states, waiting, kinds: () => states.map(state => state.kind), hold: () => { manual = true; } };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('автосохранение фабрики', () => {
  it('одна запись через 1500 мс после последней правки', async () => {
    const { autosave, sent, states } = setup();
    autosave.change(b);
    await vi.advanceTimersByTimeAsync(1000);
    autosave.change(a);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY - 1);
    expect(sent).toEqual([]);
    expect(states).toEqual([{ kind: 'saving' }]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual(['a']);
    expect(states).toEqual([{ kind: 'saving' }, { kind: 'saved', at }]);
  });

  it('непрерывный ввод записывается не реже раза в 10 секунд', async () => {
    const { autosave, sent } = setup();
    for (let i = 0; i < 25; i++) { autosave.change(plan(String(i))); await vi.advanceTimersByTimeAsync(1000); }
    expect(sent).toHaveLength(2);
  });

  it('правка во время записи уходит следующей записью, «сохранено» между ними не появляется', async () => {
    const { autosave, sent, waiting, kinds, hold } = setup();
    hold();
    autosave.change(a);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    autosave.change(b);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY * 2);
    expect(sent).toEqual(['a']);
    waiting[0]!({ kind: 'saved', at });
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    expect(sent).toEqual(['a', 'b']);
    expect(kinds()).toEqual(['saving']);
    waiting[1]!({ kind: 'saved', at });
    await vi.advanceTimersByTimeAsync(0);
    expect(kinds()).toEqual(['saving', 'saved']);
  });

  it('flush записывает сразу и ждёт ответа, без правок ничего не отправляет', async () => {
    const { autosave, sent } = setup();
    expect(await autosave.flush()).toEqual({ kind: 'saved', at: null });
    expect(sent).toEqual([]);
    autosave.change(a);
    expect(await autosave.flush()).toEqual({ kind: 'saved', at });
    expect(sent).toEqual(['a']);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sent).toEqual(['a']);
  });

  it('flush во время записи дожидается и её, и более новой правки', async () => {
    const { autosave, sent, waiting, hold } = setup();
    hold();
    autosave.change(a);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    autosave.change(b);
    const done = autosave.flush();
    waiting[0]!({ kind: 'saved', at: 'первая' });
    await vi.advanceTimersByTimeAsync(0);
    waiting[1]!({ kind: 'saved', at: 'вторая' });
    expect(await done).toEqual({ kind: 'saved', at: 'вторая' });
    expect(sent).toEqual(['a', 'b']);
  });

  it('сбой: сам не повторяет, retry отправляет последний план, время прошлой записи сохраняется', async () => {
    const error = new Error('нет сети');
    const { autosave, sent, states } = setup([{ kind: 'saved', at }, { kind: 'failed', error }, { kind: 'saved', at: 'позже' }]);
    autosave.change(a); await autosave.flush();
    autosave.change(b);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toEqual(['a', 'b']);
    expect(states.at(-1)).toEqual({ kind: 'failed', error, lastSavedAt: at });
    expect(await autosave.retry()).toEqual({ kind: 'saved', at: 'позже' });
    expect(sent).toEqual(['a', 'b', 'b']);
  });

  it('после сбоя и после отказа проверки следующая правка снова запускает запись', async () => {
    const { autosave, sent, kinds } = setup([{ kind: 'failed', error: 1 }, { kind: 'invalid', error: 2 }]);
    for (const next of [a, b, a]) { autosave.change(next); await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY); }
    expect(sent).toEqual(['a', 'b', 'a']);
    expect(kinds()).toEqual(['saving', 'failed', 'saving', 'invalid', 'saving', 'saved']);
  });

  it('исключение из save показывается как сбой', async () => {
    const error = new Error('упало'), states: SaveState[] = [];
    const autosave = createFactoryAutosave({ savedAt: null, onState: s => states.push(s), save: () => Promise.reject(error) });
    autosave.change(a);
    expect(await autosave.flush()).toEqual({ kind: 'failed', error, lastSavedAt: null });
  });

  it('конфликт останавливает записи', async () => {
    const { autosave, sent } = setup([{ kind: 'conflict', remote: null }]);
    autosave.change(a);
    expect(await autosave.flush()).toEqual({ kind: 'conflict', remote: null });
    autosave.change(b);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await autosave.flush()).toEqual({ kind: 'conflict', remote: null });
    expect(await autosave.retry()).toEqual({ kind: 'conflict', remote: null });
    expect(sent).toEqual(['a']);
  });

  it('dispose отменяет таймер, ответ незавершённой записи не меняет состояние', async () => {
    const { autosave, sent, waiting, kinds, hold } = setup();
    hold();
    autosave.change(a);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    autosave.change(b);
    autosave.dispose();
    waiting[0]!({ kind: 'saved', at });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sent).toEqual(['a']);
    expect(kinds()).toEqual(['saving']);
  });
});
