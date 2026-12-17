import type { SpvTerminalConfig, TerminalContinuation, TerminalSession } from '../../shared/types';
import { canResumeAgentHistory, type ResumableAgentHistory } from './resume-agent-history';
import { cliReportCode } from './cli-report-code';

export async function resolveSavedTerminal(config: SpvTerminalConfig,
  resolve: (key: string, archive?: string) => Promise<TerminalContinuation> = (key, archive) => window.spalestudio.terminalContinuation(key, archive),
): Promise<TerminalContinuation | undefined> {
  const key = config.historyKey || (config.archiveId ? `legacy-${config.archiveId}` : undefined);
  return key ? resolve(key, config.archiveId) : undefined;
}

export function savedAgentContinuation(config: SpvTerminalConfig, history?: TerminalContinuation): ResumableAgentHistory | undefined {
  if (config.type !== 'agent' || !history || history.historyBindingValid === false) return undefined;
  const provider = config.cliId || 'claude';
  if (history.provider !== provider) return undefined;
  const input = { provider, nativeSessionId: history.nativeSessionId, resumeStatus: history.resumeStatus, cwd: history.cwd || config.cwd, title: config.name };
  return canResumeAgentHistory(input) ? input : undefined;
}

export function applySavedTerminalIdentity(session: TerminalSession, config: SpvTerminalConfig,
  history?: TerminalContinuation, workspaceId?: string | null): void {
  session.name = config.name || session.name;
  session.historyKey = history?.historyKey || session.historyKey;
  session.historyArchiveIds = history?.archiveIds.filter(id => id !== session.archiveId);
  if (workspaceId) session.workspaceId = workspaceId;
  session.resumeCliId = session.type === 'terminal' && config.type === 'agent' ? config.cliId || 'claude' : undefined;
  session.agentId = config.agentId;
  session.agentAvatar = config.agentAvatar;
  session.conversationId = config.conversationId;
  session.autoAccept = config.autoAccept || false;
  session.permission = config.permission;
  session.modeRead = config.modeRead;
  session.guiMode = config.guiMode === true;
  if (typeof config.chatDeck === 'number' && Number.isInteger(config.chatDeck) && config.chatDeck >= 0) session.chatDeck = config.chatDeck;
  else delete session.chatDeck;
  if (history?.historyBindingValid === false) {
    session.historyBindingValid = false;
    session.resumeCliId = undefined;
    session.agentId = undefined; session.agentAvatar = undefined; session.conversationId = undefined;
    session.autoAccept = false;
    session.permission = undefined;
    session.modeRead = undefined;
    delete session.chatDeck;
    if (session.type === 'terminal') session.name = 'Terminal';
  }
}

const RESUME_STATUS: Record<string, number> = { verified: 1, missing: 2, ambiguous: 3, unsupported: 4, unpersisted: 5 };
const RESUME_EVIDENCE: Record<string, number> = { recorded: 1, unknown: 2, none: 3 };
export function continuationFacts(provider: string, history?: TerminalContinuation): Record<string, number> {
  return {
    resumeStatus: RESUME_STATUS[history?.resumeStatus || ''] ?? 0,
    resumeEvidence: RESUME_EVIDENCE[history?.conversationEvidence || ''] ?? 0,
    resumeCli: history?.provider !== provider ? 0 : cliReportCode(provider),
  };
}

export function savedAgentFallbackNeedsWarning(provider: string, history?: TerminalContinuation): boolean {
  if (history?.provider !== provider) return true;
  if (history.resumeStatus === 'unpersisted') return false;
  if (history.resumeStatus === 'unsupported') return false;
  return !(history.resumeStatus === 'missing'
    && (history.conversationEvidence === 'unknown' || history.conversationEvidence === 'none'));
}
