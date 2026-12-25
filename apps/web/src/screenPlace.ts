/** Место на экране: прокрутка окна и кнопка, с которой ушли. Лежит в `history.state`, поэтому переживает и перезагрузку. */
export interface ScreenPlace { top: number; button?: ButtonPlace }
interface ButtonPlace { text: string; section: string; heading: string; index: number; count: number }

const main = () => document.getElementById('main-content');

/** Только имя карточки: в заголовках панелей и групп бывают счётчики, которые меняются, пока игрок на другом экране. */
const cardHeadingOf = (button: HTMLElement) => button.closest('article')?.querySelector('h1, h2, h3, h4, h5')?.textContent ?? '';

/** Раздел результата: такая же ссылка в другом разделе может появиться, пока игрок на другом экране. */
const sectionOf = (button: HTMLElement) => button.closest<HTMLElement>('[data-section]')?.dataset.section ?? '';

/** В Safari до 17.4 нет `checkVisibility`. */
const isShown = (button: HTMLElement) => typeof button.checkVisibility === 'function' ? button.checkVisibility() : button.getClientRects().length > 0;

const sameButtons = ({ text, section, heading }: Pick<ButtonPlace, 'text' | 'section' | 'heading'>) => [...main()?.querySelectorAll('button') ?? []]
  .filter(button => button.textContent === text && sectionOf(button) === section && cardHeadingOf(button) === heading && isShown(button));

export function placeOf(button: HTMLElement): ScreenPlace {
  const label = { text: button.textContent ?? '', section: sectionOf(button), heading: cardHeadingOf(button) };
  const same = sameButtons(label), index = same.indexOf(button as HTMLButtonElement);
  return { top: window.scrollY, ...(index >= 0 && { button: { ...label, index, count: same.length } }) };
}

/** Другое число одинаковых кнопок значит, что список изменился и номер указал бы на чужую. */
function findButton(place: ButtonPlace): HTMLButtonElement | undefined {
  const same = sameButtons(place);
  return same.length === place.count ? same[place.index] : undefined;
}

export function placeIn(state: unknown): ScreenPlace | undefined {
  const place = (state as { place?: ScreenPlace } | null)?.place;
  return typeof place?.top === 'number' ? place : undefined;
}

export const withPlace = (state: unknown, place: ScreenPlace | undefined): object => ({ ...state as object | null, place });

export function focusMainIfLost(): void {
  if (document.activeElement === document.body) main()?.focus({ preventScroll: true });
}

/** Фокус ни на чём или на контейнере, куда его поставил сам экран: такой фокус не выбирал пользователь. */
const focusIsFree = () => document.activeElement === document.body || !!document.activeElement?.matches('main, main [tabindex="-1"]:not(button)');

const USER_INPUT = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
const RESTORE_LIMIT_MS = 3000;

/** Возвращает место; пока содержимое догружается, повторяет попытку при изменении страницы — недолго и до первого действия пользователя. */
export function restorePlace(place: ScreenPlace): () => void {
  let scrolled = false;
  const attempt = () => {
    if (!scrolled) {
      window.scrollTo({ top: place.top, behavior: 'instant' });
      scrolled = Math.abs(window.scrollY - place.top) <= 1;
    }
    const button = place.button && focusIsFree() ? findButton(place.button) : undefined;
    button?.focus({ preventScroll: true });
    focusMainIfLost();
    if (scrolled && (!place.button || !focusIsFree())) stop();
  };
  const mutations = new MutationObserver(attempt);
  const resize = new ResizeObserver(attempt);
  const stop = () => {
    mutations.disconnect();
    resize.disconnect();
    clearTimeout(limit);
    for (const type of USER_INPUT) window.removeEventListener(type, stop, true);
  };
  const limit = setTimeout(stop, RESTORE_LIMIT_MS);
  for (const type of USER_INPUT) window.addEventListener(type, stop, { capture: true, passive: true });
  mutations.observe(document.body, { childList: true, subtree: true });
  resize.observe(document.body);
  attempt();
  return stop;
}
