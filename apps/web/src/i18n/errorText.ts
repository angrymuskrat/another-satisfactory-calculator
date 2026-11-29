import { DomainError, msg, type Message, type MessageCode } from '../../../../packages/domain/messages';
import type { Messages } from './index';
import { renderMessage } from './renderMessage';

function wellFormedParam(value: unknown): boolean {
  if (typeof value === 'number' || typeof value === 'string') return true;
  if (typeof value !== 'object' || value === null) return false;
  const { ref, id, code } = value as { ref?: unknown; id?: unknown; code?: unknown };
  return typeof code === 'string' || (typeof ref === 'string' && typeof id === 'string');
}

/** Only a code this package has text for; an unknown code must not turn into «Неизвестное сообщение». */
function knownMessage(value: unknown, t: Messages): Message | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { code, params } = value as { code?: unknown; params?: unknown };
  if (typeof code !== 'string' || code === 'unknown' || !Object.hasOwn(t.core, code)) return undefined;
  if (params !== undefined && (typeof params !== 'object' || params === null || Array.isArray(params))) return undefined;
  if (params && !Object.values(params).every(wellFormedParam)) return undefined;
  return msg(code as MessageCode, params as Message['params']);
}

/** `DomainError.message` is its code, so a caught error is shown through this, never through `.message`. */
export function errorText(error: unknown, t: Messages, fallback: string): string {
  if (error instanceof DomainError) return renderMessage(msg(error.code, error.params), t);
  const known = knownMessage(error, t);
  if (known) return renderMessage(known, t);
  return error instanceof Error ? error.message : fallback;
}

/** API error body `{ code?, params?, error? }`: text by a known code, otherwise the server's `error`. */
export function apiErrorText(body: unknown, t: Messages, fallback: string): string {
  const known = knownMessage(body, t);
  if (known) try { return renderMessage(known, t); } catch { /* damaged params: fall through to the server's text */ }
  const error = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : undefined;
  return typeof error === 'string' && error.trim() ? error : fallback;
}
