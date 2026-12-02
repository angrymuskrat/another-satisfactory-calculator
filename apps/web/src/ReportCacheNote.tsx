import { Component, type ReactNode } from 'react';
import { useLocale, useT } from './i18n';
import type { useSolver } from './useSolver';

export function ReportCacheNote({ solver }: { solver: ReturnType<typeof useSolver> }) {
  const text = useT().reportCache;
  const locale = useLocale();
  const { restoredAt, cacheIssue, stale } = solver;
  const issues = { 'too-large': text.tooLarge, failed: text.failed, corrupt: text.corrupt };
  const restored = !stale && restoredAt ? text.restored(new Date(restoredAt).toLocaleString(locale.tag)) : '';
  const issue = !stale && cacheIssue ? issues[cacheIssue] : '';
  return <>
    <p className="sr-only" role="status">{[restored, issue].filter(Boolean).join(' ')}</p>
    {restored && <p className="hint">{restored}</p>}
    {issue && <p className="alert warning">{issue}</p>}
  </>;
}

/** Ошибка только что рассчитанного отчёта проходит дальше: её нельзя выдать за повреждение кеша. */
export class RestoredReportBoundary extends Component<{ restored: boolean; onDrop: () => void; children: ReactNode }, { failure: { error: unknown } | null }> {
  state = { failure: null as { error: unknown } | null };
  static getDerivedStateFromError(error: unknown) { return { failure: { error } }; }
  componentDidCatch() {
    if (!this.props.restored) return;
    this.props.onDrop();
    this.setState({ failure: null });
  }
  render() {
    if (!this.state.failure) return this.props.children;
    if (!this.props.restored) throw this.state.failure.error;
    return null;
  }
}
