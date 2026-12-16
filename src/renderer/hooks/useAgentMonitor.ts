import { effectiveSwarmMode, isPermissionPolicyPrompt } from '../lib/swarm/permission-policy';

import { useEffect } from 'react';
import type { TerminalSession } from '../../shared/types';
import { useTerminalStore } from '../stores/terminal-store';
import { useNotificationStore } from '../stores/notification-store';
import { useRunnerStore } from '../stores/runner-store';
import { useEnhancedWorkspaceStore } from '../stores/enhanced-workspace-store';
import {
  getAgentCli, permissionPatternFor, stripAnsi,
} from '../../shared/agent-clis';
import { CLAUDE_QUESTION_RE, claudeQuestion, pickAutoAcceptOption, pickOneTimeOption, promptForTail } from '../../shared/agent-prompt';
import { heuristicTurnEnd } from '../lib/pair/readiness';
import { raise } from '../lib/notify/centre';
import { oneLine, spaceAskPhrase } from '../lib/notify/phrasing';
import { permissionScreen, providerForSession, swarmAgentForSession } from '../lib/permission-context';
import { permissionWitnesses } from '../lib/permission-witness';
import { writeTerminal } from '../lib/terminal-input';

const paneWorkspace = (): string | undefined =>
  useEnhancedWorkspaceStore.getState().currentWorkspaceId ?? undefined;

export function useAgentMonitor(): void {
    useEffect(() => {
    const idleTimers: Record<string, ReturnType<typeof setTimeout>> = {};
    const chunkCounts: Record<string, number> = {};
    const bigChunkCounts: Record<string, number> = {};
    const recentData: Record<string, string> = {};
    const allData: Record<string, string> = {};
    const claudeActive: Record<string, boolean> = {};
    const ready: Record<string, boolean> = {};
    const readyTimers: Record<string, ReturnType<typeof setTimeout>> = {};
    const promptTimers: Record<string, ReturnType<typeof setTimeout>> = {};
    const offered: Record<string, string> = {};
    let disposed = false;
    const promptPending: Record<string, boolean> = {};

    const claudeSignature = /(?:claude|Claude Code|╭|╰|❯|anthropic|claude-cli|Welcome to Claude|Human:|Assistant:|\u2588)/;




    const cliOf = providerForSession;

    const identities = new Map<string, { key: string; epoch: number }>();
    let nextEpoch = 0;
    const identityKey = (session: TerminalSession) => JSON.stringify([
      session.runtimeProcessId, session.archiveId, session.pid, session.runtimeState, session.type, session.cliId,
    ]);
    const isAgentRuntime = (session: TerminalSession) => session.runtimeState !== 'shell' && session.runtimeState !== 'ended';
    const forget = (id: string) => {
      clearTimeout(readyTimers[id]); clearTimeout(promptTimers[id]);
      delete readyTimers[id]; delete promptTimers[id]; delete offered[id];
      permissionWitnesses.forget(id); useNotificationStore.getState().clearPrompts(id);
      if (idleTimers[id]) clearTimeout(idleTimers[id]);
      delete idleTimers[id];
      delete chunkCounts[id];
      delete recentData[id];
      delete allData[id];
      delete claudeActive[id];
      delete ready[id];
      delete bigChunkCounts[id];
      delete promptPending[id];

    };
    const syncIdentity = (session: TerminalSession): number => {
      const key = identityKey(session), previous = identities.get(session.id);
      if (previous?.key === key) return previous.epoch;
      if (previous) forget(session.id);
      const epoch = ++nextEpoch;
      identities.set(session.id, { key, epoch });
      return epoch;
    };
    const isCurrent = (id: string, epoch: number): boolean => {
      const session = useTerminalStore.getState().sessions.find(s => s.id === id);
      const identity = identities.get(id);
      return !disposed && !!session?.isActive && isAgentRuntime(session)
        && identity?.epoch === epoch && identity.key === identityKey(session);
    };
    for (const session of useTerminalStore.getState().sessions) syncIdentity(session);

    const unsubHook = window.spalestudio.onClaudeHookEvent?.(({ agentId, event }) => {
      const id = agentId.split('.')[0];
      const session = useTerminalStore.getState().sessions.find(s => s.id === id);
      if (!session?.isActive || !isAgentRuntime(session) || event.parent_session_id) return;
      if (!session.archiveId || event.spale_archive_id !== session.archiveId) return;
      const reportedCli = event.cli ?? event.agent ?? 'claude';
      if (reportedCli !== cliOf(id)) return;
      if (!['Stop', 'StopFailure', 'Interrupt', 'SessionEnd'].includes(String(event.hook_event_name))) return;
      syncIdentity(session);
      clearTimeout(idleTimers[id]); clearTimeout(promptTimers[id]);
      delete offered[id]; delete promptPending[id];
      bigChunkCounts[id] = 0; recentData[id] = '';
      permissionWitnesses.forget(id); useNotificationStore.getState().clearPrompts(id);
    });

    const unsubData = window.spalestudio.onTerminalData((id, data) => {
      const session = useTerminalStore.getState().sessions.find(s => s.id === id);
      if (!session) return;
      const epoch = syncIdentity(session);
      if (!isAgentRuntime(session)) return;
      permissionWitnesses.output(id);
      if (!ready[id] && !readyTimers[id]) {
        readyTimers[id] = setTimeout(() => { if (!isCurrent(id, epoch)) return; ready[id] = true; delete readyTimers[id]; }, 4000);
      }

      if (data.length <= 2 && !offered[id]) return;

      if (!claudeActive[id]) {
        const session = useTerminalStore.getState().sessions.find((s) => s.id === id);
        if (session?.type === 'agent' || cliOf(id)) {
          claudeActive[id] = true;
        } else {
          allData[id] = ((allData[id] || '') + data).slice(-2000);
          if (claudeSignature.test(allData[id])) {
            claudeActive[id] = true;
            delete allData[id];
          } else {
            return;
          }
        }
      }

      chunkCounts[id] = (chunkCounts[id] || 0) + 1;
      if (stripAnsi(data).trim().length > 10) {
        bigChunkCounts[id] = (bigChunkCounts[id] || 0) + 1;
      }



      recentData[id] = ((recentData[id] || '') + stripAnsi(data)).slice(-2000);





      const permits = !!offered[id] || permissionPatternFor(cliOf(id)).test(recentData[id] || '');
      if (permits || (cliOf(id) === 'claude' && CLAUDE_QUESTION_RE.test(recentData[id] || ''))) {
        const session = useTerminalStore.getState().sessions.find((s) => s.id === id);
        const name = session?.name || 'Terminal';

        if (promptPending[id]) return;
        promptPending[id] = true;
        if (idleTimers[id]) clearTimeout(idleTimers[id]);

        promptTimers[id] = setTimeout(() => {
          if (!isCurrent(id, epoch)) return;
          delete promptTimers[id];
          promptPending[id] = false;
          const accumulated = recentData[id] || '';
          chunkCounts[id] = 0;
          bigChunkCounts[id] = 0;
          recentData[id] = '';

          const live = useTerminalStore.getState().sessions.find((s) => s.id === id);

          if (!live?.isActive) return;
          const owned = swarmAgentForSession(id);
          const screen = permissionScreen(id) ?? accumulated;
          // Other menus of Claude Code carry the same line under them: only a question of its own is meant here.
          const prompt = permits ? promptForTail(screen, cliOf(id)) : claudeQuestion(screen);
          if (!prompt) {
            permissionWitnesses.forget(id); delete offered[id];
            useNotificationStore.getState().clearPrompts(id); return;
          }
          const promptId = permissionWitnesses.observe(id, live.pid, cliOf(id), prompt);
          if (offered[id] === promptId) return;

          if ((owned ? effectiveSwarmMode(owned.agent).autoApprove && effectiveSwarmMode(owned.agent).launchMode !== 'plan' && !isPermissionPolicyPrompt(prompt.question) : live?.autoAccept) && ready[id]) {
            const choice = owned ? pickOneTimeOption(prompt) : pickAutoAcceptOption(prompt);
            if (choice) {
              permissionWitnesses.forget(id); delete offered[id];
              writeTerminal(id, choice.keys);
              useNotificationStore.getState().clearPrompts(id);
              return;
            }
          }

          useNotificationStore.getState().clearPrompts(id);
          const ask = spaceAskPhrase({
            kind: prompt?.kind ?? 'permission',
            action: owned && prompt?.kind === 'permission' ? 'use an agent tool' : prompt?.detail ? oneLine(prompt.detail, 60) : undefined,
            question: owned && prompt?.kind === 'permission' ? 'Allow this agent tool operation?' : prompt
              ? prompt.question
              : `${getAgentCli(cliOf(id))?.name || 'The agent'} is waiting for approval`,
          });
          offered[id] = promptId;
          raise({
            source: owned ? 'swarm' : 'space',
            kind: ask.kind,
            subject: id,
            actor: owned?.agent.label ?? name,
            tone: owned?.agent.role,
            predicate: ask.predicate,
            body: ask.body,
            target: { surface: owned ? 'swarm' : 'space', sessionId: id, entityId: owned?.agent.id, workspaceId: owned?.swarm.workspaceId ?? paneWorkspace() },
            extra: { prompt: prompt ?? undefined, promptId },
          });
        }, 500);
        return;
      }

      if (idleTimers[id]) clearTimeout(idleTimers[id]);
      idleTimers[id] = setTimeout(() => {
        if (!isCurrent(id, epoch)) return;
        const bigChunks = bigChunkCounts[id] || 0;
        const recent = recentData[id] || '';
        chunkCounts[id] = 0;
        bigChunkCounts[id] = 0;
        recentData[id] = '';
        if (!heuristicTurnEnd({ cliId: cliOf(id), bigChunks, recent, claudeHooksActive: false })) return;
        permissionWitnesses.forget(id); delete offered[id];
        useNotificationStore.getState().clearPrompts(id);
      }, 2500);
    });

    const unsubExit = window.spalestudio.onTerminalExit((id, exitCode) => {
      forget(id); identities.delete(id); useRunnerStore.getState().markTaskDone(id, exitCode ?? 0);
    });
    const unsubSessions = useTerminalStore.subscribe(state => {
      const ids = new Set(state.sessions.map(s => s.id));
      for (const session of state.sessions) syncIdentity(session);
      for (const id of identities.keys()) if (!ids.has(id)) { forget(id); identities.delete(id); }
    });

    return () => {
      disposed = true; unsubData(); unsubExit(); unsubSessions(); unsubHook?.();
      for (const id of identities.keys()) forget(id);
      identities.clear();
      Object.values(idleTimers).forEach(clearTimeout);
    };
  }, []);
}
