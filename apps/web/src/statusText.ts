import type { Result } from '../../../packages/domain/types';
import type { Messages } from './i18n';

type Tone = 'ok' | 'steel' | 'warn' | 'bad';

const TONES: Record<Result['status'], Tone> = {
  optimal: 'ok',
  approximate: 'steel',
  infeasible: 'bad',
  unbounded: 'warn',
  timeout: 'warn',
  error: 'bad',
};

export function statusText(result: Pick<Result, 'status'>, t: Messages): { tone: Tone; title: string; text: string } {
  return { tone: TONES[result.status], ...t.status[result.status] };
}
