import { DomainError, msg, type Message, type MessageCode } from '../../../../packages/domain/messages';
import type { Messages } from './index';
import { renderMessage } from './renderMessage';
import { LocalizedError } from './localized';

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

/** Text of a message that arrived as plain data, or nothing when a param its template needs is absent.
 * Optional params are absent legitimately, so absence counts only once it leaks into the text. */
function renderReceived(message: Message, t: Messages): string | undefined {
  let missing = false;
  try {
    const text = renderMessage(message, t, () => { missing = true; });
    return missing && /undefined|NaN/.test(text) ? undefined : text;
  } catch { return undefined; }
}

/** `DomainError.message` is its code, so a caught error is shown through this, never through `.message`. */
export function errorText(error: unknown, t: Messages, fallback: string): string {
  if (error instanceof LocalizedError) return error.render(t);
  if (error instanceof DomainError) return renderMessage(msg(error.code, error.params), t);
  const known = knownMessage(error, t);
  const text = known && renderReceived(known, t);
  if (text !== undefined) return text;
  return error instanceof Error ? error.message : fallback;
}

/** API error body `{ code?, params?, error? }`: text by a known code, otherwise the server's `error`. */
export function apiErrorText(body: unknown, t: Messages, fallback: string): string {
  const known = knownMessage(body, t);
  const text = known && renderReceived(known, t);
  if (text !== undefined) return text;
  const error = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : undefined;
  return typeof error === 'string' && error.trim() ? error : fallback;
}
