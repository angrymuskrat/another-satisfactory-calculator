import { DomainError, msg, type Message } from '../packages/domain/messages';
import { renderMessage } from '../apps/web/src/i18n/renderMessage';
import { ru } from '../apps/web/src/i18n/ru';
import { registerGameNames, type GameKind, type GameNames } from '../apps/web/src/i18n/gameNames';
import ruNames from '../packages/game-data/locales/ru.json';
import type { Catalog } from '../packages/domain/types';

export const render = (message: Message) => renderMessage(message, ru);

/**
 * A fixture catalog invents ids the game dictionaries lack, and the core now names them by id.
 * Registers the fixture's own names as Russian names, as the dictionaries do for the real catalog.
 */
export function registerFixtureNames(catalog: Partial<Pick<Catalog, 'items' | 'recipes' | 'buildings' | 'miners' | 'researchNames'>>) {
  const names = structuredClone(ruNames) as GameNames;
  const add = (kind: GameKind, entries: { id: string; name: string }[] | undefined) => {
    for (const { id, name } of entries ?? []) if (!Object.hasOwn(names[kind], id)) names[kind][id] = name;
  };
  add('item', catalog.items); add('recipe', catalog.recipes); add('building', catalog.buildings); add('miner', catalog.miners);
  add('schematic', Object.entries(catalog.researchNames ?? {}).map(([id, name]) => ({ id, name })));
  registerGameNames('ru', names);
}

function textOf(error: unknown): string {
  if (error instanceof DomainError) return renderMessage(msg(error.code, error.params), ru);
  if (error instanceof Error) return error.message;
  throw new Error(`Брошено не Error: ${String(error)}`);
}

/** The text the user sees for the error `fn` throws; fails when nothing is thrown. */
export function rendered(fn: () => unknown): string {
  try { fn(); } catch (error) { return textOf(error); }
  throw new Error('Ошибка не брошена.');
}

export async function renderedAsync(promise: Promise<unknown>): Promise<string> {
  try { await promise; } catch (error) { return textOf(error); }
  throw new Error('Ошибка не брошена.');
}
