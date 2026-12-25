import { extractors } from '../../../packages/domain/extractors';
import type { Catalog } from '../../../packages/domain/types';
import type { Messages } from './i18n';
import { gameName } from './i18n/gameNames';
import { renderMessage } from './i18n/renderMessage';

export function extractorName(catalog: Catalog, id: string, t: Messages): string {
  const name = extractors(catalog).find(e => e.id === id)?.name;
  if (!name) return id;
  return 'ref' in name ? gameName(name.ref, name.id, name.id) : renderMessage(name, t);
}
