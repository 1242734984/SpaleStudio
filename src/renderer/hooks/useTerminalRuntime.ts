import { useEffect } from 'react';
import { useTerminalStore } from '../stores/terminal-store';
import { applyTerminalRuntimeSnapshots } from '../lib/terminal-runtime';
import { observeTerminalRemotes } from '../stores/terminal-remote-store';
import { observeAgentLaunches } from '../lib/agent-launch';
import { forgetAgentScreen } from '../lib/agent-screen';
import { observeAgentTurns, watchAgentScreenTurns } from '../lib/agent-turns';
import type { TerminalRuntimeSnapshot } from '../../shared/types';

// An agent on this computer that was ended from outside leaves no mark on its screen: when its terminal stops
// being an agent's, what its screen said is forgotten. Only on that change, and never for a terminal inside an
// ssh, where the agent is on the other computer and this computer's processes say nothing about it.
const lastRuntime = new Map<string, string>();
function forgetEndedAgentScreens(snapshots: TerminalRuntimeSnapshot[], live: readonly string[]): void {
  for (const snapshot of snapshots) {
    if (snapshot.state === 'unknown') continue;
    const was = lastRuntime.get(snapshot.id);
    lastRuntime.set(snapshot.id, snapshot.state);
    if (was === 'agent' && snapshot.state !== 'agent' && !snapshot.remote) forgetAgentScreen(snapshot.id);
  }
  for (const id of [...lastRuntime.keys()]) if (!live.includes(id)) lastRuntime.delete(id);
}
import { reportDiagnostic } from '../stores/diagnostic-report-store';
import { technicalDetails } from '../lib/diagnostic-details';

export function useTerminalRuntime(): void {
  useEffect(() => {
    const api = window.spalestudio;
    if (!api.terminalRuntimeStates) return;
    let disposed = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failed = false;
    const tick = async () => {
      if (disposed || running) return;
      running = true;
      try {
        if (useTerminalStore.getState().sessions.length) {
          const snapshots = await api.terminalRuntimeStates!();
          if (!disposed && Array.isArray(snapshots)) {
            const live = useTerminalStore.getState().sessions.map((session) => session.id);
            observeTerminalRemotes(snapshots, live);
            observeAgentLaunches(snapshots, live);
            forgetEndedAgentScreens(snapshots, live);
            observeAgentTurns(snapshots);
            try { await applyTerminalRuntimeSnapshots(snapshots); failed = false; }
            catch (error) {
              if (!failed) reportDiagnostic('app-error', 'Could not reopen the terminal shell',
                'The saved terminal history remains available.', undefined,
                technicalDetails(error, 'terminal', 'restore-terminal'));
              failed = true;
            }
          }
        }
      } catch { }
      finally {
        running = false;
        if (!disposed) timer = setTimeout(() => { void tick(); }, 1000);
      }
    };
    const wake = () => { if (timer) clearTimeout(timer); void tick(); };
    const offExit = api.onTerminalExit(wake);
    const offTurns = watchAgentScreenTurns();
    void tick();
    return () => { disposed = true; if (timer) clearTimeout(timer); offExit(); offTurns(); };
  }, []);
}
