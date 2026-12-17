import type { TerminalRuntimeSnapshot, TerminalSession } from '../../shared/types';
import { RANDOM_AGENT_NAMES } from '../../shared/constants';

function runtimeName(identity: string): string {
  let hash = 2166136261;
  for (const char of identity) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return RANDOM_AGENT_NAMES[(hash >>> 0) % RANDOM_AGENT_NAMES.length];
}

export function reconcileTerminalRuntime(session: TerminalSession, snapshot: TerminalRuntimeSnapshot): TerminalSession {
  if (session.id !== snapshot.id || snapshot.state === 'unknown'
    || (session.archiveId && snapshot.archiveId && session.archiveId !== snapshot.archiveId)) return session;
  if (snapshot.state === 'ended') {
    return session.runtimeState === 'ended' && !session.isActive ? session
      : { ...session, runtimeState: 'ended', isActive: false };
  }
  if (!snapshot.processId || (snapshot.state === 'agent' && !snapshot.cliId)) return session;
  if (session.runtimeState === snapshot.state && session.runtimeProcessId === snapshot.processId
    && (snapshot.state === 'agent' ? session.type === 'agent' && session.cliId === snapshot.cliId
      && session.runtimeNamedProcessId === snapshot.processId : session.type === 'terminal' && !session.cliId) && session.isActive) return session;
  const sameInitialAgent = snapshot.state === 'agent'
    && session.cliId === snapshot.cliId && !session.runtimeNamedProcessId
    && session.historyBindingValid !== false && session.runtimeState !== 'shell' && session.runtimeState !== 'ended';
  const sameAgent = snapshot.state === 'agent' && session.type === 'agent'
    && session.cliId === snapshot.cliId && session.runtimeNamedProcessId === snapshot.processId;
  const becomesShell = snapshot.state === 'shell' && session.type === 'agent';
  const newAgent = snapshot.state === 'agent' && !sameInitialAgent && !sameAgent;
  const previousName = session.type === 'agent' ? session.name : session.runtimePreviousName;
  const tileName = previousName && previousName !== 'Terminal' ? previousName : undefined;
  const clearAgent = becomesShell || newAgent;
  return {
    ...session,
    ...(clearAgent ? {
      agentId: undefined, agentAvatar: undefined, conversationId: undefined,
      resumeCliId: undefined, restoringConversation: false, autoAccept: false, permission: undefined, modeRead: undefined,
      resourceProvider: undefined, guiMode: false, historyBindingValid: false,
    } : {}),
    archiveId: snapshot.archiveId || session.archiveId,
    runtimeState: snapshot.state,
    runtimeProcessId: snapshot.processId,
    runtimeNamedProcessId: snapshot.state === 'agent' ? snapshot.processId : undefined,
    runtimePreviousName: previousName,
    type: snapshot.state === 'agent' ? 'agent' : 'terminal',
    cliId: snapshot.state === 'agent' ? snapshot.cliId : undefined,
    name: snapshot.state === 'agent'
      ? (newAgent ? tileName ?? runtimeName(snapshot.processId + ':' + snapshot.cliId) : session.name)
      : (becomesShell ? 'Terminal' : session.name),
    isActive: true,
  };
}

export function agentFoundRunning(previous: TerminalSession, next: TerminalSession): boolean {
  return next.type === 'agent' && !!next.runtimeNamedProcessId
    && next.runtimeNamedProcessId !== previous.runtimeNamedProcessId
    && next.historyBindingValid === false;
}

export function isRecoveredShellOf(previous: TerminalSession, native: TerminalSession, expectedArchiveId: string): boolean {
  return previous.id === native.id && native.isActive
    && (native.type === 'terminal' || native.runtimeState === 'agent')
    && !!native.archiveId && native.archiveId !== expectedArchiveId
    && !!previous.historyKey && native.historyKey === previous.historyKey
    && !!native.historyArchiveIds?.includes(expectedArchiveId);
}
