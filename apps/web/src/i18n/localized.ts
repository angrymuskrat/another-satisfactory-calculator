import { messages, type Messages } from './index';

/** Text kept in state as a recipe, so it is rebuilt in the language shown when it renders. */
export type LazyText = { readonly render: (t: Messages) => string };

export const lazyText = (render: (t: Messages) => string): LazyText => ({ render });

/** `message` is the text in `t` at throw time; screens show `render(t)` through `errorText`. */
export class LocalizedError extends Error {
  constructor(readonly render: (t: Messages) => string, t: Messages = messages()) {
    super(render(t));
  }
}

/** Project-authored catalog notes and research conditions are written in Russian and have no translation. */
export const NOTES_LANGUAGE = 'ru';
