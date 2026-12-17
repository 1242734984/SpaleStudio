import type { TerminalRuntimeSnapshot, TerminalSession } from '../../shared/types';
import { useTerminalStore, terminalInstances } from '../stores/terminal-store';
import { useDockStore } from '../stores/dock-store';
import { hasPendingTerminalClose } from './terminal-close';
import { registerTerminalAncestors, registerTerminalArchive, retainedTerminalAncestors } from './terminal-history';
import { markTerminalStartupPresented, rebindTerminalArchive, terminalArchiveId } from './terminal-io';
import { agentFoundRunning, isRecoveredShellOf, reconcileTerminalRuntime } from './terminal-runtime-state';
import { startTerminalWithAdmission, type TerminalStartOptions } from './resource-command';

const recoveries = new Map<string, Promise<boolean>>();
const current = (id: string) => useTerminalStore.getState().sessions.find(session => session.id === id);

function replace(previous: TerminalSession, next: TerminalSession): boolean {
  if (previous === next || hasPendingTerminalClose(previous.id)) return false;
  let applied = false;
  useTerminalStore.setState(state => ({ sessions: state.sessions.map(session => {
    if (session !== previous) return session;
    applied = true;
    return next;
  }) }));
  if (applied && previous.name !== next.name) {
    useDockStore.getState().updateTabName('dock_agent_' + next.id, next.name);
    useDockStore.getState().updateTabName('dock_terminal_' + next.id, next.name);
  }
  return applied;
}

function adoptRecovered(previous: TerminalSession, native: TerminalSession, oldArchive: string): boolean {
  if (hasPendingTerminalClose(previous.id) || !native.archiveId) return false;
  const ancestors = [...new Set([
    ...retainedTerminalAncestors(previous.id), ...(previous.historyArchiveIds ?? []),
    ...(native.historyArchiveIds ?? []), oldArchive,
  ])].filter(id => id !== native.archiveId);
  let next: TerminalSession = {
    ...previous, ...native,
    workspaceId: previous.workspaceId, background: previous.background,
    workspaceParked: previous.workspaceParked, chatOwned: previous.chatOwned,
    historyArchiveIds: ancestors, type: 'terminal', name: 'Terminal', isActive: true,
    cliId: undefined, resumeCliId: undefined, resourceProvider: undefined,
    agentId: undefined, agentAvatar: undefined, conversationId: undefined,
    autoAccept: false, permission: undefined, modeRead: undefined, guiMode: false, restoringConversation: false, historyBindingValid: false,
    runtimeState: 'shell', runtimeProcessId: undefined, runtimeNamedProcessId: undefined,
    runtimePreviousName: previous.type === 'agent' ? previous.name : previous.runtimePreviousName,
  };
  if (native.runtimeState === 'agent' && native.cliId && native.runtimeProcessId) {
    next = reconcileTerminalRuntime(next, { id: native.id, archiveId: native.archiveId,
      state: 'agent', cliId: native.cliId, processId: native.runtimeProcessId });
  }
  if (!replace(previous, next)) return false;
  registerTerminalAncestors(previous.id, ancestors);
  registerTerminalArchive(previous.id, native.archiveId);
  rebindTerminalArchive(previous.id, native.archiveId);
  return true;
}

export async function recoverEndedAgent(id: string, known?: TerminalRuntimeSnapshot): Promise<boolean> {
  const existing = recoveries.get(id);
  if (existing) return existing;
  const original = current(id);
  const api = window.spalestudio;
  if (!original || original.type !== 'agent' || hasPendingTerminalClose(id)
    || !api.terminalRuntimeStates || !api.terminalRecoverShell) return false;
  const operation = (async () => {
    const snapshots = known ? [known] : await api.terminalRuntimeStates!();
    const snapshot = Array.isArray(snapshots) ? snapshots.find(item => item.id === id) : undefined;
    if (!snapshot || snapshot.state !== 'ended') return false;
    const oldArchive = snapshot.archiveId || original.archiveId || terminalArchiveId(id);
    if (!oldArchive || (original.archiveId && snapshot.archiveId && original.archiveId !== snapshot.archiveId)) return false;
    for (let attempt = 0; attempt < 34; attempt++) {
      const live = current(id);
      if (!live || hasPendingTerminalClose(id)) return false;
      if (live.archiveId && live.archiveId !== oldArchive) return live.type === 'terminal' && live.isActive;
      const term = terminalInstances.get(id);
      try {
        const native = await api.terminalRecoverShell!(id, oldArchive, term?.cols ?? 120, term?.rows ?? 30);
        const latest = current(id);
        if (!latest || hasPendingTerminalClose(id)) return false;
        if (latest.archiveId && latest.archiveId !== oldArchive) return latest.archiveId === native.archiveId;
        return adoptRecovered(latest, native, oldArchive);
      } catch (error) {
        const native = (await api.terminalList?.())?.find(item => item.id === id);
        const latest = current(id);
        if (!latest || hasPendingTerminalClose(id)) return false;
        if (native && isRecoveredShellOf(latest, native, oldArchive)) return adoptRecovered(latest, native, oldArchive);
        if (!String(error).includes('TERMINAL_RECOVERY_PENDING') || attempt === 33) throw error;
        await new Promise<void>(resolve => setTimeout(resolve, 150));
      }
    }
    return false;
  })();
  recoveries.set(id, operation);
  try { return await operation; }
  finally { if (recoveries.get(id) === operation) recoveries.delete(id); }
}

export async function applyTerminalRuntimeSnapshots(snapshots: TerminalRuntimeSnapshot[]): Promise<void> {
  let nativeList: TerminalSession[] | undefined;
  for (const snapshot of snapshots) {
    let session = current(snapshot.id);
    if (!session || hasPendingTerminalClose(session.id)) continue;
    if (session.archiveId && snapshot.archiveId && session.archiveId !== snapshot.archiveId) {
      nativeList ??= await window.spalestudio.terminalList?.() ?? [];
      const native = nativeList.find(item => item.id === snapshot.id && item.archiveId === snapshot.archiveId);
      session = current(snapshot.id);
      if (session && native && isRecoveredShellOf(session, native, session.archiveId!)) {
        adoptRecovered(session, native, session.archiveId!);
      }
      continue;
    }
    const next = reconcileTerminalRuntime(session, snapshot);
    if (replace(session, next) && agentFoundRunning(session, next)) markTerminalStartupPresented(next.id);
    if (snapshot.state === 'ended' && session.type === 'agent') await recoverEndedAgent(session.id, snapshot);
  }
}

export async function startTerminalOrRecover(id: string, cols: number, rows: number, options: TerminalStartOptions = {}): Promise<void> {
  try { await startTerminalWithAdmission(id, cols, rows, options); }
  catch (error) {
    if ((error as Error)?.name === 'AbortError' || options.signal?.aborted) throw error;
    if (await recoverEndedAgent(id)) return;
    throw error;
  }
}
