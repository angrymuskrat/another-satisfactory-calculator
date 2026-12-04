import { Component, lazy, Suspense, useState, type ComponentType, type ReactNode } from 'react';
import { useT } from './i18n';

class ScreenLoadError extends Error {}

class LoadBoundary extends Component<{ onRetry: () => void; children: ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: null };
  static getDerivedStateFromError(error: unknown) { return { error }; }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    // Ошибка отрисовки самого экрана — не сбой загрузки: показывать её как «файл не получен» было бы неправдой.
    if (!(error instanceof ScreenLoadError)) throw error;
    return <LoadFailed retry={() => { this.setState({ error: null }); this.props.onRetry(); }} />;
  }
}

function LoadFailed({ retry }: { retry: () => void }) {
  const t = useT();
  return <div role="alert" className="alert error lazy-screen-failed"><p>{t.app.screenLoadFailed}</p><button type="button" className="secondary-button" onClick={retry}>{t.app.screenRetry}</button></div>;
}

function Loading() {
  const t = useT();
  return <p className="hint lazy-screen-loading">{t.app.screenLoading}</p>;
}

export function lazyScreen<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  const create = () => lazy<ComponentType<P>>(() => load().then(screen => ({ default: screen }), (cause: unknown): never => { throw new ScreenLoadError(String(cause), { cause }); }));
  // React.lazy запоминает отклонённую загрузку навсегда, поэтому повтор подменяет общий для всех монтирований компонент.
  let Loaded = create();
  return function LazyScreen(props: P) {
    const [, setAttempt] = useState(0);
    const Current = Loaded;
    return <LoadBoundary onRetry={() => { Loaded = create(); setAttempt(attempt => attempt + 1); }}>
      <Suspense fallback={<Loading />}><Current {...props} /></Suspense>
    </LoadBoundary>;
  };
}
