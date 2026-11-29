import type { Message, MessageCode, MessageParam } from '../../../../packages/domain/messages';
import { gameName } from './gameNames';
import type { Messages } from './index';

type CoreEntry = string | ((p: Record<string, string | number>) => string);

export type CoreMessages = { [K in MessageCode]: CoreEntry } & { unknown: (p: { code: string }) => string };

function renderParam(param: MessageParam, t: Messages): string | number {
  if (typeof param === 'number' || typeof param === 'string') return param;
  if ('ref' in param) return gameName(param.ref, param.id, param.id);
  return renderMessage(param, t);
}

export function renderMessage(message: Message, t: Messages): string {
  const core = t.core as unknown as Record<string, unknown>;
  const entry = Object.hasOwn(core, message.code) ? core[message.code] : undefined;
  if (typeof entry === 'string') return entry;
  if (typeof entry !== 'function') return t.core.unknown({ code: message.code });
  const params: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(message.params ?? {})) params[key] = renderParam(value, t);
  return (entry as Extract<CoreEntry, Function>)(params);
}
