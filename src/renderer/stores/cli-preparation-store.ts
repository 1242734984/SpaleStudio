import { create } from 'zustand';
import type { CliPreparationProgress } from '../../shared/types';

export type CliUpdatePhase = 'checking' | 'waiting' | 'downloading' | 'installing' | 'verifying';
export interface CliUpdateStep { phase: CliUpdatePhase; startedAt: number; endedAt?: number }
/** What an update of a CLI did so far, from what its updater reports: nothing here is guessed or animated. */
export interface CliUpdateLog {
  agent: string;
  from?: string;
  to?: string;
  startedAt: number;
  endedAt?: number;
  failed?: string;
  steps: CliUpdateStep[];
  downloadedBytes?: number;
  totalBytes?: number;
  bytesPerSecond?: number;
  samples: { at: number; bytes: number }[];
}

const SPEED_WINDOW_MS = 6000;
const bytes = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;

/** The log with one more report in it. A finished log stays as it was until a new check or update starts. */
export function cliUpdateLog(previous: CliUpdateLog | undefined, progress: CliPreparationProgress): CliUpdateLog | undefined {
  const at = progress.updatedAt;
  const phase = progress.phase;
  const ended = progress.state === 'ready' || progress.state === 'failed';
  if (ended || phase === 'ready' || phase === 'failed') {
    if (!previous || previous.endedAt !== undefined) return previous;
    const closed = Math.max(at, previous.startedAt);
    return { ...previous, endedAt: closed, ...(progress.state === 'failed' ? { failed: progress.message || 'The update failed.' } : {}),
      steps: previous.steps.map(step => step.endedAt === undefined ? { ...step, endedAt: closed } : step) };
  }
  if (progress.state !== 'checking' && progress.state !== 'updating') return previous;
  const log: CliUpdateLog = previous && previous.endedAt === undefined ? previous
    : { agent: progress.agent, startedAt: at, steps: [], samples: [] };
  const last = log.steps[log.steps.length - 1];
  const steps = last?.phase === phase ? log.steps
    : [...log.steps.map(step => step.endedAt === undefined ? { ...step, endedAt: at } : step), { phase, startedAt: at }];
  const next: CliUpdateLog = { ...log, steps };
  if (progress.version) {
    if (progress.state === 'checking') next.from = progress.version;
    else next.to = progress.version;
  }
  const downloaded = phase === 'downloading' ? bytes(progress.downloadedBytes) : undefined;
  if (downloaded !== undefined) {
    const known = log.samples[log.samples.length - 1];
    const samples = known && known.bytes === downloaded && known.at === at ? log.samples
      : [...log.samples, { at, bytes: downloaded }].filter(sample => at - sample.at <= SPEED_WINDOW_MS);
    const first = samples[0];
    next.samples = samples;
    next.downloadedBytes = downloaded;
    next.totalBytes = bytes(progress.totalBytes ?? undefined) || log.totalBytes;
    next.bytesPerSecond = at - first.at >= 800 ? Math.max(0, (downloaded - first.bytes) * 1000 / (at - first.at)) : log.bytesPerSecond;
  }
  return next;
}

export const useCliPreparationStore = create<{ active: Record<string, CliPreparationProgress>; logs: Record<string, CliUpdateLog> }>(() => ({ active: {}, logs: {} }));
export function publishCliPreparation(agent: string, progress: CliPreparationProgress | null): void {
  useCliPreparationStore.setState(state => {
    const active = { ...state.active };
    if (progress) active[agent] = progress;
    else delete active[agent];
    const log = progress ? cliUpdateLog(state.logs[agent], progress) : state.logs[agent];
    return { active, ...(log && log !== state.logs[agent] ? { logs: { ...state.logs, [agent]: log } } : {}) };
  });
}

/** Bytes as a person reads them: `105.4 MB`. */
export function megabytes(value: number): string {
  return `${(value / 1_000_000).toFixed(1)} MB`;
}
