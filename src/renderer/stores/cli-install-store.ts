import { create } from 'zustand';
import { useTerminalStore } from './terminal-store';


export type CliInstallPhase =
  | 'starting'
  | 'resolving'
  | 'downloading'
  | 'linking'
  | 'staged'
  | 'done'
  | 'failed';

export interface CliInstall {
  cliId: string;
  cliName: string;
  sessionId: string;
  source?: 'native';
  nativeJobId?: string;
  nativeSequence?: number;
  nativeBlocksLaunch?: boolean;
  completionToken?: string;
  update?: true;
  phase: CliInstallPhase;
  progress: number;
  error?: string;
  output?: string;
  startedAt: number;
  lastOutputAt: number;
}

const PHASE_CEILING: Record<CliInstallPhase, number> = {
  starting: 0.10,
  resolving: 0.35,
  downloading: 0.80,
  linking: 0.95,
  staged: 0.95,
  done: 1,
  failed: 1,
};

export const PHASE_LABEL: Record<CliInstallPhase, string> = {
  starting: 'Starting',
  resolving: 'Resolving packages',
  downloading: 'Downloading',
  linking: 'Writing files',
  staged: 'Ready for reviewed installation',
  done: 'Installed',
  failed: 'Install failed',
};

const QUIET_MS = 8_000;
const MIN_RUN_MS = 8_000;
const CEILING_MS = 20 * 60_000;
const LINGER_MS = 2_500;
const TICK_MS = 250;

interface CliInstallStore {
  installs: Record<string, CliInstall>;
  isInstalling: (cliId: string) => boolean;
  getInstall: (cliId: string) => CliInstall | undefined;
  beginInstall: (cliId: string, cliName: string, sessionId: string, completionToken?: string, update?: boolean) => void;
  dismiss: (cliId: string) => void;
  failInstall: (cliId: string, error: string) => void;
}

export const useCliInstallStore = create<CliInstallStore>((set, get) => ({
  installs: {},

  isInstalling: (cliId) => {
    const install = get().installs[cliId];
    if (install?.source === 'native') return install.nativeBlocksLaunch === true;
    return !!install && install.phase !== 'done' && install.phase !== 'failed';
  },

  getInstall: (cliId) => get().installs[cliId],

  beginInstall: (cliId, cliName, sessionId, completionToken, update) => {
    const now = Date.now();
    set((s) => ({
      installs: {
        ...s.installs,
        [cliId]: {
          cliId,
          cliName,
          sessionId,
          completionToken,
          ...(update ? { update: true as const } : {}),
          phase: 'starting',
          progress: 0,
          startedAt: now,
          lastOutputAt: now,
        },
      },
    }));
    startWatching();
  },

  failInstall: (cliId, error) => settle(cliId, 'failed', error, 3),

  dismiss: (cliId) => {
    const install = get().installs[cliId];
    set((s) => {
      if (!s.installs[cliId]) return s;
      const { [cliId]: _gone, ...rest } = s.installs;
      return { installs: rest };
    });
    if (install?.phase === 'failed' && install.source !== 'native' && install.sessionId) {
      try { void window.spalestudio.terminalClose(install.sessionId); } catch { }
      useTerminalStore.getState().removeSession(install.sessionId);
    }
  },
}));

const OUTPUT_KEEP = 8192;
const installOutput = new Map<string, string>();
function outputTail(text: string): string {
  const lines = text.replace(/\r/g, '\n').split('\n').map(line => line.replace(/\s+$/, '')).filter(line => line.trim());
  return lines.slice(-40).join('\n').slice(-4000);
}


const ANSI = new RegExp('\\u001B\\[[0-9;?]*[A-Za-z]|\\u001B\\][^\\u0007]*\\u0007|[\\u0000-\\u0008\\u000B-\\u001F\\u007F]', 'g');

function plain(data: string): string {
  return data.replace(ANSI, ' ');
}

const PHASE_ORDER: CliInstallPhase[] = [
  'starting', 'resolving', 'downloading', 'linking', 'done', 'failed',
];

function phaseFromOutput(text: string): CliInstallPhase | null {
  const t = text.toLowerCase();
  if (/\badded \d+ package|\bchanged \d+ package|\bup to date\b|\bremoved \d+ package/.test(t)) return 'done';
  if (/npm error|npm err!|error code|command not found|is not recognized as/.test(t)) return 'failed';
  if (/reify:|extract:|unpack/.test(t)) return 'linking';
  if (/http fetch|fetch |download/.test(t)) return 'downloading';
  if (/idealtree|resolv|npm warn|audit/.test(t)) return 'resolving';
  return null;
}


let tickHandle: ReturnType<typeof setInterval> | null = null;
let unsubscribeData: (() => void) | null = null;
const dismissTimers = new Map<string, ReturnType<typeof setTimeout>>();
const completionOutput = new Map<string, string>();

type FailReason = 1 | 2 | 3;
const PHASE_CODE: Partial<Record<CliInstallPhase, number>> = { starting: 1, resolving: 2, downloading: 3, linking: 4 };

function settle(cliId: string, phase: 'done' | 'failed', error?: string, reason: FailReason = 1): void {
  const install = useCliInstallStore.getState().installs[cliId];
  if (!install || install.source === 'native' || install.phase === 'done' || install.phase === 'failed') return;

  completionOutput.delete(install.sessionId);
  const output = phase === 'failed' ? outputTail(installOutput.get(install.sessionId) ?? '') : undefined;
  installOutput.delete(install.sessionId);
  useCliInstallStore.setState((s) => ({
    installs: { ...s.installs, [cliId]: { ...install, phase, progress: 1, error, ...(output ? { output } : {}) } },
  }));

  if (phase === 'failed') {
    const facts = { installPhase: PHASE_CODE[install.phase] ?? 0, installSeconds: Math.max(0, Math.round((Date.now() - install.startedAt) / 1000)), installReason: reason };
    void Promise.all([import('./diagnostic-report-store'), import('../lib/cli-report-code')]).then(([{ recordDiagnostic }, { cliReportCode }]) =>
      recordDiagnostic('app-error', { schema: 1, component: 'provider', operation: 'unknown', errorType: 'Error',
        errorCode: 'cli-install-failed', stack: [], facts: { installCli: cliReportCode(cliId), ...facts } })).catch(() => {});
    return;
  }

  const timer = setTimeout(() => {
    dismissTimers.delete(cliId);
    const current = useCliInstallStore.getState().installs[cliId];
    if (current?.source !== 'native' && current?.sessionId === install.sessionId && current.startedAt === install.startedAt) {
      useCliInstallStore.getState().dismiss(cliId);
    }
    try { window.spalestudio.terminalClose(install.sessionId); } catch { }
    useTerminalStore.getState().removeSession(install.sessionId);
  }, LINGER_MS);
  dismissTimers.set(cliId, timer);
}

function attachOutputListener(): void {
  if (unsubscribeData || typeof window === 'undefined' || !window.spalestudio?.onTerminalData) return;
  unsubscribeData = window.spalestudio.onTerminalData((id, data) => {
    const { installs } = useCliInstallStore.getState();
    const install = Object.values(installs).find((i) => i.source !== 'native' && i.sessionId === id);
    if (!install || install.phase === 'done' || install.phase === 'failed') return;

    const text = plain(data);
    installOutput.set(id, ((installOutput.get(id) ?? '') + text).slice(-OUTPUT_KEEP));
    if (install.completionToken) {
      const output = ((completionOutput.get(id) ?? '') + text).slice(-4096);
      completionOutput.set(id, output);
      if (output.includes(`[SpaleStudio:install:${install.completionToken}:done]`)) { settle(install.cliId, 'done'); return; }
      if (output.includes(`[SpaleStudio:install:${install.completionToken}:failed]`)) { settle(install.cliId, 'failed', 'Installation failed. See the installer output.'); return; }
    }
    const seen = phaseFromOutput(text);
    if (!install.completionToken && seen === 'done') { settle(install.cliId, 'done'); return; }
    if (!install.completionToken && seen === 'failed') { settle(install.cliId, 'failed', text.trim().slice(0, 300)); return; }

    const nextPhase =
      seen && seen !== 'done' && seen !== 'failed' && PHASE_ORDER.indexOf(seen) > PHASE_ORDER.indexOf(install.phase) ? seen : install.phase;

    useCliInstallStore.setState((s) => ({
      installs: {
        ...s.installs,
        [install.cliId]: { ...install, phase: nextPhase, lastOutputAt: Date.now() },
      },
    }));
  });
}

function tick(): void {
  const { installs } = useCliInstallStore.getState();
  const sessions = useTerminalStore.getState().sessions;
  const now = Date.now();

  for (const install of Object.values(installs)) {
    if (install.source === 'native' || install.phase === 'done' || install.phase === 'failed') continue;

    if (!sessions.some((s) => s.id === install.sessionId)) {
      settle(install.cliId, install.completionToken ? 'failed' : 'done', install.completionToken ? 'Installer closed before verification completed.' : undefined, 2);
      continue;
    }
    if (now - install.startedAt > CEILING_MS) {
      settle(install.cliId, 'failed', 'The install ran for 20 minutes without finishing.', 2);
      continue;
    }
    if (!install.completionToken && now - install.startedAt > MIN_RUN_MS && now - install.lastOutputAt > QUIET_MS) {
      settle(install.cliId, 'done');
      continue;
    }

    const ceiling = PHASE_CEILING[install.phase];
    if (install.progress < ceiling) {
      const next = install.progress + (ceiling - install.progress) * 0.02;
      useCliInstallStore.setState((s) => ({
        installs: { ...s.installs, [install.cliId]: { ...install, progress: next } },
      }));
    }
  }

  if (!Object.values(useCliInstallStore.getState().installs).some(row => row.source !== 'native' && row.phase !== 'done' && row.phase !== 'failed')) stopWatching();
}

function startWatching(): void {
  attachOutputListener();
  if (tickHandle) return;
  tickHandle = setInterval(tick, TICK_MS);
}

function stopWatching(): void {
  if (tickHandle) {
    clearInterval(tickHandle);
    tickHandle = null;
  }
}
