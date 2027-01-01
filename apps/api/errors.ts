import { DomainError, type MessageCode } from '../../packages/domain/messages';

/** `error` keeps the Russian text for clients that do not know the code; the web renders by `code`. */
export const API_ERRORS = {
  'api.originForbidden': 'Источник запроса не разрешён.',
  'api.invalidFields': 'Некорректные поля запроса.',
  'api.internalError': 'Внутренняя ошибка сервера.',
  'api.rateLimited': 'Слишком много попыток. Повторите позже.',
  'api.usernameTaken': 'Этот логин уже занят.',
  'api.invalidCredentials': 'Неверный логин или пароль.',
  'api.loginRequired': 'Войдите, чтобы сохранить или загрузить данные.',
  'api.invalidPlan': 'Некорректные данные плана.',
  'api.notFound': 'Запись не найдена.',
  'api.revisionConflict': 'Запись изменена в другой вкладке. Загрузите актуальную версию.',
  'api.routeNotFound': 'Адрес не найден.',
  'api.worldsLoginRequired': 'Войдите, чтобы сохранить или загрузить миры.',
  'api.ownerChanged': 'Аккаунт изменился. Загрузите его рабочее пространство перед сохранением.',
  'api.invalidWorkspace': 'Некорректное рабочее пространство.',
  'api.workspaceConflict': 'Рабочее пространство изменено в другой вкладке. Экспортируйте текущие данные и загрузите актуальную версию.',
  'api.recordConflict': 'Мир или фабрика изменены в другой вкладке. Загрузите актуальную версию.',
  'api.bodyTooLarge': 'Запрос больше 1 МиБ, сервер его не принял.',
  'api.unsupportedMediaType': 'Сервер не принимает такой тип содержимого запроса.',
  'api.invalidRequest': 'Некорректный запрос.',
} as const satisfies Partial<Record<MessageCode, string>>;
export type ApiErrorCode = keyof typeof API_ERRORS;

/** Statuses the framework raises on its own, before a route runs; any other 4xx is `api.invalidRequest`. */
export const STATUS_ERRORS: Partial<Record<number, ApiErrorCode>> = {
  413: 'api.bodyTooLarge', 415: 'api.unsupportedMediaType', 429: 'api.rateLimited', 500: 'api.internalError',
};

export const apiError = (code: ApiErrorCode) => ({ code, error: API_ERRORS[code] });

/** A domain rejection carries its own code; `error` stays this endpoint's generic text. Other errors keep their message. */
export function rejection(error: unknown, fallback: ApiErrorCode) {
  if (error instanceof DomainError) return { code: error.code, ...(error.params === undefined ? {} : { params: error.params }), error: API_ERRORS[fallback] };
  return error instanceof Error ? { error: error.message } : apiError(fallback);
}
