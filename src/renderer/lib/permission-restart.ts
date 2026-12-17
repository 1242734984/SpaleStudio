import { supportsNativeHistoryVerification } from './native-history-capabilities';
import { getAgentCli } from '../../shared/agent-clis';
import type { TerminalSession } from '../../shared/types';
import { useTerminalStore } from '../stores/terminal-store';
import { useCliCapsStore } from '../stores/cli-caps-store';
import { createCommandSession } from './create-terminal-session';
import { resolveAgentCli, resolvedShellCommand } from './resource-provider';
import { useEnhancedWorkspaceStore, captureWorkspaceProjectContext } from '../stores/enhanced-workspace-store';
import { agentHistoryResumeCommand, canResumeAgentHistory } from './resume-agent-history';
import { buildPermissionCommand, detectShellType, envPreamble } from './swarm/command';
import { terminalArchiveId } from './terminal-io';
import { writeTerminal } from './terminal-input';
import { keepSpaceMode } from './agent-mode-memory';

export async function preparePermissionRestart(session: TerminalSession, enabled: boolean) {
  const project = captureWorkspaceProjectContext();
  const workspaceId = useEnhancedWorkspaceStore.getState().currentWorkspaceId;
  const assertCurrent = () => {
    if (!project.isCurrent() || project.signal.aborted || workspaceId !== useEnhancedWorkspaceStore.getState().currentWorkspaceId) {
      throw new Error('The project or SpaleSpace changed. Please try again.');
    }
  };
  assertCurrent();
  const cli = getAgentCli(session.cliId);
  if (!cli || !(cli.autoApproveFlag || cli.autoApproveEnv)) {
    throw new Error('This CLI does not expose a supported permission profile.');
  }
  const resolution = await resolveAgentCli(cli.id);
  if ('error' in resolution) throw new Error('The CLI could not be found. The current session has been kept.');
  const caps = await useCliCapsStore.getState().ensureLoaded(cli.id);
  const archive = session.archiveId || terminalArchiveId(session.id);
  const history = archive ? await window.spalestudio.terminalContinuation(session.historyKey || `legacy-${archive}`, archive) : undefined;
  const target = { provider:cli.id, nativeSessionId:history?.nativeSessionId, resumeStatus:history?.resumeStatus, cwd:session.cwd };
  const canResume = history?.resumeStatus === 'verified' && history.provider === cli.id && canResumeAgentHistory(target);
  const command = (shellPath: string | undefined, resolved: typeof resolution) => {
    if (canResume) return agentHistoryResumeCommand(target,shellPath,resolved,caps,{autoApprove:enabled,launchMode:'normal'});
    const shell = detectShellType(shellPath);
    const environment = enabled ? cli.autoApproveEnv : cli.manualApproveEnv;
    return (environment ? envPreamble(environment,'',shell) : '') + buildPermissionCommand({agentType:cli.id,
      autoApprove:enabled,shell,executablePath:shell === 'wsl' ? undefined : resolved.resolvedFrom || resolved.file,
      resolvedCommand:shell === 'wsl' ? undefined : resolvedShellCommand(resolved,shellPath),choices:{caps}});
  };
  command(session.shell,resolution);
  assertCurrent();
  return { cli, caps, history, archive, canResume, enabled, session, command, assertCurrent, signal:project.signal };
}

export async function restartWithPermissions(plan: Awaited<ReturnType<typeof preparePermissionRestart>>) {
  const { session, cli, enabled, history } = plan;
  plan.assertCurrent();
  const oldIndex = useTerminalStore.getState().sessions.findIndex(row => row.id === session.id);
  const live = useTerminalStore.getState().sessions.find(row => row.id === session.id);
  if (!live || live.pid !== session.pid || !live.isActive) throw new Error('The terminal changed. Please try again.');
  await writeTerminal(session.id, '\x03');
  await new Promise(resolve => setTimeout(resolve, 250));
  await writeTerminal(session.id, '\x03');
  await new Promise(resolve => setTimeout(resolve, 950));
  plan.assertCurrent();
  const current = useTerminalStore.getState().sessions.find(row => row.id === session.id);
  if (!current || current.pid !== session.pid) throw new Error('The terminal changed. Please try again.');
  await window.spalestudio.terminalClose(session.id);
  plan.assertCurrent();
  const created = await createCommandSession({
    signal:plan.signal,
    cli: cli.id, cwd: session.cwd, shell: session.shell, name: session.name,
    resumeNativeSessionId: plan.canResume && supportsNativeHistoryVerification(cli.id) ? history?.nativeSessionId : undefined,
    historyKey: session.historyKey || history?.historyKey,
    historyArchiveId: plan.archive, requireExistingCwd: true, resourceVariant: enabled ? 'permission-auto' : 'permission-manual',
    onSessionCreated: next => {
      next.autoAccept = enabled;
      next.agentAvatar = session.agentAvatar;
      next.workspaceId = session.workspaceId;
      next.historyArchiveIds = history?.archiveIds ?? (plan.archive ? [plan.archive] : []);
    },
    command: (next, resolution) => {
      if (!resolution) throw new Error('The CLI could not be resolved. Saved terminal history has been kept.');
      plan.assertCurrent();
      return plan.command(next.shell,resolution);
    },
  }, live.background === true);
  useTerminalStore.getState().removeSession(session.id);
  useTerminalStore.setState(state => {
    const sessions = state.sessions.filter(row => row.id !== created.id);
    sessions.splice(Math.min(oldIndex,sessions.length),0,created);
    return {sessions};
  });
  keepSpaceMode(created.id);
  return created;
}
