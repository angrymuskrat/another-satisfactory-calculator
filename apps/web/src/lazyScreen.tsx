import { Component, lazy, Suspense, useState, type ComponentType, type ReactNode } from 'react';
import { useT } from './i18n';

class ScreenLoadError extends Error {}

class LoadBoundary extends Component<{ retried: boolean; onRetry: () => void; children: ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: null };
  static getDerivedStateFromError(error: unknown) { return { error }; }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    // Ошибка отрисовки самого экрана — не сбой загрузки: показывать её как «файл не получен» было бы неправдой.
    if (!(error instanceof ScreenLoadError)) throw error;
    return <LoadFailed retried={this.props.retried} retry={() => { this.setState({ error: null }); this.props.onRetry(); }} />;
  }
}

function LoadFailed({ retried, retry }: { retried: boolean; retry: () => void }) {
  const t = useT();
  // Повтор берёт тот же адрес файла: после деплоя старый файл удалён, и помогает только загрузка новой сборки.
  const stale = retried && navigator.onLine;
  return <div role="alert" className="alert error lazy-screen-failed"><p>{t.app.screenLoadFailed}</p>{stale && <p>{t.app.screenUpdateNeeded}</p>}
    <div className="toolbar-actions"><button type="button" className="secondary-button" onClick={retry}>{t.app.screenRetry}</button>
      {stale && <button type="button" className="secondary-button" onClick={() => location.reload()}>{t.app.screenReload}</button>}</div></div>;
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
    const [attempt, setAttempt] = useState(0);
    const Current = Loaded;
    return <LoadBoundary retried={attempt > 0} onRetry={() => { Loaded = create(); setAttempt(attempt => attempt + 1); }}>
      <Suspense fallback={<Loading />}><Current {...props} /></Suspense>
    </LoadBoundary>;
  };
}
