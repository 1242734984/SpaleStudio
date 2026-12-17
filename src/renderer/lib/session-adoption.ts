import type { SpvTerminalConfig, TerminalSession } from '../../shared/types';

function sameShell(a: string, b: string): boolean {
  const norm = (p: string) => p.replace(/[\\/]+/g, '/').trim().toLowerCase();
  return norm(a) === norm(b);
}

export function sessionToAdopt(input: {
  config: SpvTerminalConfig;
  savedId: string | undefined | null;
  live: ReadonlyMap<string, TerminalSession>;
  claimed: ReadonlySet<string>;
}): TerminalSession | null {
  const { config, savedId, live, claimed } = input;
  if (!savedId) return null;
  const d = live.get(savedId);
  if (!d) return null;
  if (d.isActive === false) return null;
  if (claimed.has(savedId)) return null;
  if (config.historyKey && d.historyKey !== config.historyKey) return null;
  const wantAgent = config.type === 'agent';
  const wantedCli = config.cliId || 'claude';
  const shellRootAgent = wantAgent && d.type === 'terminal'
    && !!config.historyKey && d.historyKey === config.historyKey
    && d.cliId === wantedCli && d.resourceProvider === wantedCli;
  if (wantAgent !== (d.type === 'agent' || shellRootAgent)) return null;
  if (wantAgent) {
    if ((config.cliId || 'claude') !== (d.cliId || 'claude')) return null;
  } else if (config.shell && d.shell && !sameShell(config.shell, d.shell)) {
    return null;
  }
  return d;
}

export function buildAdoptedSession(config: SpvTerminalConfig, d: TerminalSession): TerminalSession {
  const wantAgent = config.type === 'agent';
  return {
    ...d,
    type: wantAgent ? 'agent' : d.type,
    name: config.name || d.name,
    cwd: config.cwd || d.cwd,
    cliId: wantAgent ? (config.cliId || 'claude') : (d.cliId ?? undefined),
    agentId: config.agentId,
    agentAvatar: config.agentAvatar,
    conversationId: config.conversationId,
    autoAccept: config.autoAccept || false,
    permission: config.permission,
    modeRead: config.modeRead,
  };
}

export function liveSessionsHoldingHistory(input: {
  historyKey: string | undefined | null;
  sessions: readonly TerminalSession[];
  live: ReadonlyMap<string, TerminalSession> | null;
  excluded: ReadonlySet<string>;
}): TerminalSession[] {
  const { historyKey, sessions, live, excluded } = input;
  if (!historyKey) return [];
  return sessions.filter((session) => {
    if (session.historyKey !== historyKey) return false;
    if (session.chatOwned || excluded.has(session.id)) return false;
    if (session.isActive === false) return false;
    if (!live) return false;
    const native = live.get(session.id);
    if (!native || native.isActive === false) return false;
    return native.historyKey === historyKey;
  });
}

export class AmbiguousWorkspaceTerminalError extends Error {
  readonly code = 'ambiguous-workspace-terminal';
  constructor() {
    super('More than one live terminal owns this saved history. Existing terminals have been kept. Close the extra terminal before restoring this saved terminal again.');
    this.name = 'AmbiguousWorkspaceTerminalError';
  }
}

export class WorkspaceTerminalVerificationError extends Error {
  readonly code = 'workspace-terminal-verification-unavailable';
  constructor() {
    super('A matching terminal is already open, but its live session could not be verified. Existing terminals have been kept. Try opening this Space again.');
    this.name = 'WorkspaceTerminalVerificationError';
  }
}

export function ownedSessionToRestore(input: {
  config: SpvTerminalConfig;
  savedId?: string | null;
  workspaceId?: string | null;
  sessions: readonly TerminalSession[];
  live: ReadonlyMap<string, TerminalSession> | null;
  excluded: ReadonlySet<string>;
}): TerminalSession | null {
  const { config, savedId, workspaceId, sessions, live, excluded } = input;
  if (!workspaceId) return null;
  const owned = sessions.filter(session => session.workspaceId === workspaceId
    && !session.chatOwned && session.isActive !== false
    && (!session.background || session.workspaceParked) && !excluded.has(session.id));
  if (!live) {
    const exact = owned.find(session => session.id === savedId);
    if (exact && sessionToAdopt({ config, savedId: exact.id,
      live: new Map([[exact.id, exact]]), claimed: excluded })) return exact;
    if (config.historyKey && owned.some(session => session.historyKey === config.historyKey)) {
      throw new WorkspaceTerminalVerificationError();
    }
    return null;
  }
  const candidates = owned.filter(session => {
    const native = live.get(session.id);
    if (!native || (session.pid != null && native.pid !== session.pid)) return false;
    if (config.historyKey && session.historyKey !== config.historyKey) return false;
    const currentConfig = config.historyKey && session.historyKey === config.historyKey
      ? { ...config, type: session.type, cliId: session.cliId, shell: session.shell }
      : config;
    const verified = sessionToAdopt({ config: currentConfig, savedId: session.id, live, claimed: excluded }) !== null;
    if (!verified && native.isActive !== false && config.historyKey && native.historyKey === config.historyKey) {
      throw new WorkspaceTerminalVerificationError();
    }
    return verified;
  });
  const exact = candidates.filter(session => session.id === savedId);
  if (exact.length === 1) return exact[0];
  if (!config.historyKey) return null;
  const sameHistory = candidates.filter(session => session.historyKey === config.historyKey);
  if (sameHistory.length > 1) throw new AmbiguousWorkspaceTerminalError();
  return sameHistory[0] ?? null;
}
