import { requestWorkflowRoleReview } from './workflow-review';
import { prepareOperatorTask, type OperatorTaskDraft } from './operator-task';
import { writeOperatorTaskEvent } from './mailbox';
import { agentPermissionMode, effectiveSwarmMode, hasOperatorPermissionPending, automaticSwarmDeliveryAllowed, automaticSwarmProgressAllowed, loadSwarmPermissions, permissionSubscribe } from './permission-policy';

import { waitForSwarmHistory, useSwarmStore, reconcileWithLiveTerminals, assignCurrentTasks } from '../../stores/swarm-store';
import { usePairStore } from '../../stores/pair-store';
import { RESOURCE_HANDOFF_PROMPT, addedAgentConfig, appendAgentBoardSection, type AddedAgentConfig } from './prompts';
import { saveSwarm } from './history';
import { canRetireCheckpoint, parseYieldBody, initialWorkers, cliPreparationActivity, type YieldCheckpoint } from './resource-scheduling';
import { parkTerminalExecution, tryTerminalExecutionIntent, createTerminalExecutionIntent, cancelTerminalExecutionIntent, type TerminalExecutionIntent } from '../resource-client';
import { installAgentUrlWatcher, registerAgentSessionSource } from '../browser/open-url';
import { installAgentFocusRecorder } from './agent-focus';
import { plainInk, stripTerminalCodes } from './activity-text';
import { noteBoardUserAction } from '../notify';
import { BOARD_CHANGED_EVENT, recordBoardUse, resolveProjectBoard } from '../board/open-project';
import { syncPlanBoard } from './board-mirror';
import { keepSwarmMemory, MEMORY_CHECKPOINT_MS } from './memory-keeper';
import { bindSwarmDebug, installSwarmDebug, swarmDebug, unbindSwarmDebug } from './debug-log';
import { useTerminalStore, terminalInstances } from '../../stores/terminal-store';
import { terminalComposerHasDraft } from '../agent-session-input';
import { useToastStore } from '../../stores/toast-store';
import { useSubagentStore, resolveOperatorAddress, subagentDisplayLabel, subagentRelayBody } from '../../stores/subagent-store';
import { slashCommandName } from '../../../shared/cli-slash-commands';
import { getAgentCli } from '../../../shared/agent-clis';
import { cleanEntityName, duplicateEntityNameMessage, entityNamedLike, freeEntityName } from '../../../shared/entity-names';
import type {
  SwarmAgent, SwarmAgentConfig, SwarmAgentStatus, SwarmCreateRequest, SwarmDelivery, SwarmMessage, SwarmPlanEvent, SwarmRecord, SwarmRole,
  SwarmTask, SwarmTaskStatus,
} from './types';
import { OPERATOR_LABEL, ROLE_LABEL, SYSTEM_LABEL, isPairRoster, swarmShapeOf } from './types';
import { newAgentId, newMailId, newPaneId, swarmScopeId, basename, joinPath, swarmPaths } from './scope';
import { agentNamed, branchBrief, keepMerge, mergeReport, mergeState, mergesBranches, sharedFolderLine, usesBranches, writesOnOwnBranch, INTEGRATION_BRANCH } from './branches';
import type { SwarmBranchOutcome, SwarmBranchPrepared } from '../../../shared/types';
import { retractSwarmMail, rosterFingerprint, initSwarmMailbox, syncSwarmMailboxAgents, teardownSwarmMailbox, sendSwarmMail, hasNudge, clearNudge, writeTaskRemovedEvent, writeSwarmTaskNoteEvent } from './mailbox';
import { currentGoal, latestGoalRevision } from './plan-fold';
import { wakeBudget } from './wake-budget';
import type { BudgetThresholds, LifetimeWitness } from './wake-budget';
import { writeGoalCreatedEvent, writeGoalUpdatedEvent } from './goal-events';
import {
  buildSwarmBoardPromptPrefix, buildSwarmResumePrompt, buildSwarmResumeCatchUpNudge,
  buildSwarmTaskPrompt, buildSwarmTaskCatchUpNudge,
} from './prompts';
import type { SwarmSkillSelection } from './skills';
import { buildSwarmStandbyStartNote, hookInjectsInbox, swarmSkillNames } from './prompts';
import { emitSwarmEvent } from './swarm-events';
import { listDir, processHasChildren, readFile, readJson, writeFile } from './fs';
import { mailToken, newMailSecret, verifyMailSignature } from './mail-sign';
import { spawnSwarmAgentWithRetry, stopSwarmAgent, pasteInstruction, runWithConcurrency, SwarmSpawnError } from './launcher';
import { reportSwarmLaunchFailure } from './launch-failure';
import { launchFailureText } from './launch-failure-code';
import { launchLog } from './launch-log';
import { launchCarried } from '../launch-timer';
import { raise } from '../notify/centre';
import { oneLine, swarmMailPhrase, toneForRole } from '../notify/phrasing';
import { createActivityMonitor } from './activity-monitor';
import type { ActivityMonitor } from './activity-monitor';
import { createMailWatcher, createPlanWatcher, createStatusWatcher, createChoiceWatcher, captureSwarmWatcherState, repairSwarmWatchers } from './watchers';
import { parseChoiceRequest, verifyChoiceRequest, signedChoiceAnswer, type ChoiceRequest, type PendingChoice, type ChoiceAnswer } from './choice-requests';
import type { MailWatcher } from './watchers';
import {
  getBudgetMinutes, isAutoCompleteEnabled, isRespawnOnMailEnabled, isStuckAutoStopEnabled,
  newBudgetClock, nextBudgetPhase, markPhaseFired, minutesLeft, settleAction, markCoordinatorMailed, GUARDRAIL_TICK_MS,
} from './guardrails';
import type { BudgetClock } from './guardrails';
import { useResourceStore } from '../../stores/resource-store';
import {
  STANDBY_TEXT, allGoalsSettled, assignmentReaction, backChatLine, backForTaskText, lazyWorkerIds,
  mayCompleteSwarm, mayNudgeUnprompted, missionAlreadyFinished, nudgePlan, operatorStartsStandby, resumeHasNews, swarmsToWatch,
} from './lifecycle';
import {
  PAIR_REVIEW_STOP_ROUND, countReviewRounds, newestRoundNoteAt, reviewCapChatLine, reviewRequestMailBody,
  reviewRoundNoteText, writePairReviewPatch,
} from './pair-review';
import { awaitingPermissionMenu } from '../agent-gate';
import { createMenuTailKeeper, isTurnBoundary } from './menu-tail';
import { createWitnessProbe } from '../witness-probe';
import { onTerminalData, onTerminalExit } from './terminal-feed';
import { terminalArchiveId } from '../terminal-io';
import { prepareSwarmHistory, resolveSwarmHistory, swarmHistoryOwner, ownsSwarmTerminal } from './session-continuity';
import { cancelSwarmTerminalInputs } from './terminal-operator-stop';
import type { SwarmTerminalOperatorContext } from './terminal-operator';
import type { TerminalSession, TerminalStopReport } from '../../../shared/types';
import { pairCapPhrase } from '../notify/phrasing';
import { captureMemory, ensureMemoryMcp, resolveMemoryMcpCli } from '../memory/capture';
import {startReviewedLaunch,prepareReviewedLaunch} from '../automation-resume';
import {agentEnv} from './command';
import { resizePty } from '../pty-resize';
import { reportSwarmStopSurvivors } from './stop-report';
import type { StopTerminalOutcome } from './stop-facts';

const SPAWN_CONCURRENCY = 4;
function spawnConcurrency(): number {
  const threads = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined;
  return typeof threads === 'number' && threads > 0 && threads <= 4 ? 1 : SPAWN_CONCURRENCY;
}
const SLOW_CANCEL_MS = 10_000;
const BROADCAST_WAKE_MIN_INTERVAL_MS = 60_000;
const USAGE_POLL_MS = 30_000;

interface Poller { destroy(): void; setActive(a: boolean): void; pollNow(): void }

interface HeldPaste {
  agentId: string;
  line: string;
  messageId?: string;
  explicitUser?: boolean;
  operatorPrefix?: string;
  wakeWhy?: 'mail' | 'task' | 'review';
}

interface Policy {
  suppressionNotified: Set<string>;
  stuckStrikes: Map<string, number>;
  lastBroadcastWakeAt: number | null;
  respawnedForTask: Set<string>;
  reviewNotified: Set<string>;
  wakeSkipNoted: Set<string>;
}

function newPolicy(): Policy {
  return {
    suppressionNotified: new Set(),
    stuckStrikes: new Map(), lastBroadcastWakeAt: null, respawnedForTask: new Set(), reviewNotified: new Set(),
    wakeSkipNoted: new Set(),
  };
}

const key = (label: string) => label.trim().toLocaleLowerCase();
const TASK_WAITS_FOR_OWNER = (status: SwarmTaskStatus) => status === 'open' || status === 'assigned';
const TASK_HELD_BY_OWNER = (status: SwarmTaskStatus) => status !== 'done' && status !== 'cancelled' && status !== 'blocked';
const TASK_AT_REVIEW = (status: SwarmTaskStatus) => status === 'review';
const REVIEW_ROLES: readonly SwarmRole[] = ['reviewer', 'verifier'];

export interface StopOptions {
  agentIds?: Set<string>;
  mode: 'graceful' | 'hard';
  activityText?: string;
  reason: string;
  haltWorkspace?: boolean;
  destroySwarmState?: boolean;
  preserveProgress?: boolean;
}

const toast = (type: 'info' | 'success' | 'warning' | 'error', msg: string) => useToastStore.getState().addToast(type, msg);
const stopOutcomeOf = (cli: string, report: unknown): StopTerminalOutcome | undefined => {
  if (!report || typeof report !== 'object') return undefined;
  const r = report as Partial<TerminalStopReport>, n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return { cli, recorded: n(r.recorded), survivors: n(r.survivors), escaped: n(r.escaped), remaining: n(r.remaining), waitedMs: n(r.waitedMs) };
};

export function safeAgentLabel(label: string): string {
  return label.replace(/\s*[\\/:\p{Cc}]+\s*/gu, ' ').trim().slice(0, 160).replace(/[.\s]+$/, '');
}

function freeAgentLabel(wanted: string, taken: Set<string>): string {
  let label = wanted;
  for (let n = 2; taken.has(key(label)); n++) label = `${wanted.slice(0, 150).trimEnd()} ${n}`;
  taken.add(key(label));
  return label;
}

export function uniqueLabels(configs: Array<{ role: SwarmRole; label?: string }>): SwarmAgentConfig[] {
  const counts = new Map<string, number>();
  const taken = new Set<string>();
  return configs.map((c) => {
    const n = (counts.get(c.role) ?? 0) + 1;
    counts.set(c.role, n);
    const cfg = c as SwarmAgentConfig;
    return { ...cfg, label: freeAgentLabel(safeAgentLabel(cfg.label ?? '') || `${ROLE_LABEL[c.role]} ${n}`, taken) };
  });
}

export function isCurrentMissionFinished(s: SwarmRecord): boolean {
  const latest = latestGoalRevision(s.goals);
  const finishedAt = Math.max(s.completedAt ?? 0,
    ...s.messages.filter((m) => m.type === 'swarm_complete' && !m.unverified
      && mayCompleteSwarm(s.agents.find((a) => a.label === m.fromAgentLabel)?.role, s.agents)).map((m) => m.timestamp),
    ...s.tasks.filter((t) => t.status === 'done' || t.status === 'cancelled').map((t) => t.completedAt ?? t.updatedAt));
  if (latest && latest.timestamp > finishedAt && !allGoalsSettled(s.goals, s.tasks)) return false;
  return missionAlreadyFinished(s);
}

class SwarmController {
  private addingAgents = new Set<string>();
  private startPromise:Promise<void>|null=null;
  private monitor: ActivityMonitor | null = null;
  private stopReported = new Set<string>();
  private mail = new Map<string, MailWatcher>();
  private plan = new Map<string, Poller>();
  private status = new Map<string, Poller>();
  private choices = new Map<string, Poller>();
  private answeringChoices = new Set<string>();
  private policy = new Map<string, Policy>();
  private clocks = new Map<string, BudgetClock>();
  private stopping = new Set<string>();
  private halted = new Set<string>();
  private yieldCheckpoints=new Map<string,YieldCheckpoint>();
  private stoppedTurns=new Map<string,number>();
  private yieldBusy=new Set<string>();
  private waking = new Set<string>();
  private wakeAborts = new Map<string, AbortController>();
  private launchEpoch = new Map<string, number>();
  private launchAborts = new Map<string, AbortController>();
  private attached = new Set<string>();
  private watchOnly = new Set<string>();
  private reviewedRestores=new Map<string,{projectId:string|null|undefined;createdAt:number}>();
  private automationLaunchScopes=new Set<string>();
  sealAutomationLaunch(workspaceId:string){this.automationLaunchScopes.add(workspaceId);const s=this.swarm(workspaceId);if(s)useSwarmStore.getState().setAgents(workspaceId,s.agents.map(a=>({...a,autoApprove:false,launchMode:'normal'})));}
  holdReviewedRestore(record:SwarmRecord){this.reviewedRestores.set(record.workspaceId,{projectId:record.projectId,createdAt:record.createdAt});this.automationLaunchScopes.add(record.workspaceId);}
  async resumeReviewedRestore(record:SwarmRecord,launches:Array<Awaited<ReturnType<typeof prepareReviewedLaunch>>>,signal:AbortSignal,helpers:{root:string;workspaceId:string;scopeId:string;helpersRevision:string}):Promise<string[]>{
    const binding=this.reviewedRestores.get(record.workspaceId);
    if(!binding||binding.createdAt!==record.createdAt||binding.projectId!==record.projectId)throw Error('The reviewed Swarm incarnation changed.');
    await this.start();signal.throwIfAborted();
    const existing=this.swarm(record.workspaceId);
    if(existing&&existing.createdAt!==record.createdAt)throw Error('Another Swarm now owns this workspace.');
    const selected=new Set(launches.map(p=>(p.target as any).agentId as string));
    if(useTerminalStore.getState().sessions.some(t=>t.workspaceId===record.workspaceId&&record.agents.some(a=>selected.has(a.id)&&ownsSwarmTerminal(record.workspaceId,a,t))))throw Error('Selected Swarm agents already own live terminals.');
    if(record.agents.some(a=>selected.has(a.id)&&this.launching.has(a.id)))throw Error('A selected Swarm agent is already launching.');
    const base=existing&&!existing.historyCold?existing:record;
    if (record.agents.some(a => selected.has(a.id) && a.wslPlanId) || base.agents.some(a => selected.has(a.id) && a.wslPlanId)) throw Error('Saved Linux provider conversations cannot be verified here. Prepare a fresh reviewed WSL launch.');
    for(const id of selected){const current=base.agents.find(a=>a.id===id),saved=record.agents.find(a=>a.id===id);if(!current||!saved||['agentType','nativeSessionId','historyKey','archiveId','model','effort','serviceTier','cwd'].some(k=>(current as any)[k]!== (saved as any)[k]))throw Error('Selected agent launch identity changed; review its current state again.');}
    const agents=base.agents.map(a=>({...a,autoApprove:false,launchMode:'normal' as const,...(!existing||existing.historyCold||selected.has(a.id)?{sessionId:undefined,pid:undefined,status:'idle' as const,sessionSuspended:{status:a.status,at:Date.now()}}:{})}));
    const adopted={...base,agents,historyCold:false};
    this.watchOnly.add(record.workspaceId);this.attached.add(record.workspaceId);
    useSwarmStore.setState(s=>({swarms:{...s.swarms,[record.workspaceId]:adopted},view:'swarm',openedWorkspaceId:record.workspaceId,rev:s.rev+1}));
    const created:string[]=[];
    try{
      for(const prepared of launches){
        signal.throwIfAborted();const id=(prepared.target as any).agentId as string;const agent=this.agent(record.workspaceId,id);if(!agent)throw Error('Reviewed agent disappeared.');
        this.launching.add(id);
        try{
          const token=record.mailSecret?await mailToken(record.mailSecret,agent.label):undefined;
          const config={...agent,autoApprove:false,launchMode:'normal' as const,mailToken:token};
          const session=await startReviewedLaunch(prepared,signal,{env:agentEnv(config,'',helpers.scopeId),helpers,owner:'swarm:'+record.workspaceId});
          session.workspaceId=record.workspaceId;session.background=false;useTerminalStore.getState().addSession(session);
          created.push(session.id);if(prepared.target.nativeSessionId)this.nativeIds.set(session.id,prepared.target.nativeSessionId);
          useSwarmStore.getState().updateAgent(record.workspaceId,id,{sessionId:session.id,pid:session.pid,cwd:session.cwd,nativeSessionId:prepared.target.nativeSessionId,historyKey:session.historyKey,archiveId:session.archiveId,autoApprove:false,launchMode:'normal',sessionSuspended:undefined,status:'spawning',signedMail:!!token,cooperativeHandoff:false,handoffReason:'Reviewed resume does not install provider hooks.',activityText:'Resumed exact saved conversation; awaiting provider.',lastActivityAt:Date.now()});
          const live=this.agent(record.workspaceId,id);if(live)this.monitor?.registerAgent(live);
        }finally{this.launching.delete(id);}
      }
      const current=this.swarm(record.workspaceId);if(current){await saveSwarm(current);this.ensureWatchers(current);}
      return created;
    }catch(error){throw Error(`${(error as Error).message} Accepted Swarm terminal IDs: ${created.join(', ')||'none'}. No accepted terminal was closed.`);}
  }
  private activeView = new Set<string>();
  private guardrail: ReturnType<typeof setInterval> | null = null;
  private usageTimer: ReturnType<typeof setInterval> | null = null;
  private offHooks: (() => void) | null = null;
  private offBranchRequests: (() => void) | null = null;
  private branchQueue = new Map<string, Promise<unknown>>();
  private sharedNoted = new Set<string>();
  private nativeIds = new Map<string, string>();
  private knownArchives = new Map<string, string>();
  private launching = new Set<string>();
  private menuTails = createMenuTailKeeper();
  private offFeedData: (() => void) | null = null;
  private offFeedExit: (() => void) | null = null;
  private witnessProbe = createWitnessProbe({
    witnessed: (sessionId) => this.menuTails.witnessed(sessionId),
    size: (sessionId) => {
      const t = terminalInstances.get(sessionId);
      return t ? { cols: t.cols, rows: t.rows } : null;
    },
    resize: (sessionId, cols, rows) => {
      resizePty(sessionId, cols, rows, true);
    },
  });
  private heldPastes = new Map<string, HeldPaste[]>();
  private residentDeliveryIntents = new Map<string, { sessionId: string; workspaceId: string; intent: TerminalExecutionIntent; busy?: boolean; unsubscribe?: () => void }>();
  private parkedInputWitness = new Map<string, TerminalSession['runtimeProcessId']>();
  private wokenMailBatch = new Map<string, string>();
  private freshLines = new Map<string, { workspaceId: string; agentId: string; createdAt: number; projectId: string | null; historyKey: string; archiveId?: string }>();
  private flushingHeldPastes = false;

  private memoryStarted = new Set<string>();
  private memoryTaskState = new Map<string, string>();

  private pairTaskState = new Map<string, string>();
  private pairReviewBusy = new Set<string>();
  private boardSyncBusy = new Set<string>();
  private boardSyncAgain = new Set<string>();
  private pairCapNotified = new Set<string>();


  start(): Promise<void> {
    useSwarmStore.getState().hydrate();
    if (!this.startPromise) this.startPromise = this.initialize();
    return Promise.all([this.startPromise, waitForSwarmHistory()]).then(() => undefined);
  }

  private async initialize():Promise<void> {
    installSwarmDebug(id => useSwarmStore.getState().swarms[id]?.agents ?? []);
    await loadSwarmPermissions().catch(() => {});
    await waitForSwarmHistory();
    this.bindRuntime();
  }

  private bindRuntime(): void {
    if (this.monitor) return;
    this.monitor = createActivityMonitor({
      onStatusChange: (ws, agentId, status) => this.onMonitorStatus(ws, agentId, status),
      onProviderStateChange: (ws, agentId, providerState, providerReason) => {
        useSwarmStore.getState().updateAgent(ws, agentId, { providerState, providerReason });
        if (providerState) this.wakeAborts.get(agentId)?.abort();
      },
      onBatchActivity: (patches) => {
        const byWs = new Map<string, Array<{ agentId: string } & Partial<SwarmAgent>>>();
        for (const p of patches) {
          const list = byWs.get(p.workspaceId) ?? [];
          list.push({ agentId: p.agentId, lastActivityAt: p.timestamp, ...(p.activityText !== undefined ? { activityText: p.activityText } : {}) });
          byWs.set(p.workspaceId, list);
        }
        for (const [ws, list] of byWs) useSwarmStore.getState().patchAgents(ws, list);
      },
      onCliStopped: (ws, agentId, stop) => {
        const agent = this.agent(ws, agentId);
        if (!agent?.sessionId || this.stopReported.has(agent.sessionId)) return;
        const sessionId = agent.sessionId;
        setTimeout(() => {
          if (this.stopReported.has(sessionId) || !useTerminalStore.getState().sessions.some((t) => t.id === sessionId)) return;
          this.stopReported.add(sessionId);
          launchLog(agent.label, stop.uptimeMs, `CLI stopped: ${stop.message}`);
          const said = launchFailureText(stop.message, getAgentCli(agent.agentType)?.name ?? agent.agentType);
          if (said !== stop.message) useSwarmStore.getState().updateAgent(ws, agentId, { status: 'error', activityText: said, errorMessage: said });
          reportSwarmLaunchFailure(stop.message, agent.label, { uptimeMs: Math.round(stop.uptimeMs), ...(stop.shellExitCode !== undefined && stop.shellExitCode >= 0 ? { exitCode: stop.shellExitCode } : {}) });
        }, 300);
      },
      onHeartbeatStale: (ws, agentId) => void this.onHeartbeatStale(ws, agentId),
    });
    this.offHooks = window.spalestudio.onClaudeHookEvent?.(({ agentId, event }) => this.onHookEvent(agentId, event)) ?? null;
    this.offBranchRequests = window.spalestudio.onAgentWorkspaceRequest?.((r) => { if (r.action === 'merge-branch') void this.onMergeRequest(r); }) ?? null;
    this.offFeedData = onTerminalData((sessionId, data) => {
      if (!this.isSwarmSession(sessionId)) return;
      this.menuTails.feed(sessionId, data);
      this.rememberArchive(sessionId);
    });
    this.offFeedExit = onTerminalExit((sessionId) => {
      this.menuTails.retire(sessionId);
      for (const [key, pending] of this.residentDeliveryIntents) {
        if (pending.sessionId !== sessionId) continue;
        this.residentDeliveryIntents.delete(key); pending.unsubscribe?.();
        void cancelTerminalExecutionIntent(sessionId, pending.intent).catch(() => {});
      }
    });
    this.guardrail = setInterval(() => void this.guardrailTick(), GUARDRAIL_TICK_MS);
    this.usageTimer = setInterval(() => void this.refreshUsage(), USAGE_POLL_MS);
  }

  hotSnapshot(): Record<string, unknown> { return Object.fromEntries(Object.entries(this)); }

  hotRestore(snapshot: Record<string, unknown>): void { Object.assign(this, snapshot); }

  hotSuspend(): void {
    if (this.guardrail) clearInterval(this.guardrail);
    if (this.usageTimer) clearInterval(this.usageTimer);
    this.guardrail = null; this.usageTimer = null;
    this.offHooks?.(); this.offHooks = null;
    this.offBranchRequests?.(); this.offBranchRequests = null;
    this.offFeedData?.(); this.offFeedData = null;
    this.offFeedExit?.(); this.offFeedExit = null;
    this.monitor?.destroy(); this.monitor = null;
  }

  async hotResume(): Promise<void> {
    if (!this.startPromise) return;
    await this.start();
    await loadSwarmPermissions().catch(() => {});
    this.bindRuntime();
    installSwarmDebug(id => useSwarmStore.getState().swarms[id]?.agents ?? []);
    for (const ws of new Set([...this.attached, ...this.watchOnly])) {
      const s = this.swarm(ws);
      if (!s) continue;
      bindSwarmDebug(ws, s.rootPath, this.scopeOf(s));
      for (const agent of s.agents) if (agent.sessionId && agent.status !== 'done' && agent.status !== 'error') this.monitor?.registerAgent(agent);
      this.monitor?.setWorkspaceActive(ws, this.activeView.has(ws));
    }
  }

  private rememberArchive(sessionId: string): void {
    if (this.knownArchives.get(sessionId) !== undefined) return;
    const archiveId = terminalArchiveId(sessionId);
    if (!archiveId) return;
    const terminal = useTerminalStore.getState().sessions.find(t => t.id === sessionId);
    if (!terminal) return;
    for (const s of Object.values(useSwarmStore.getState().swarms)) {
      const a = s.agents.find(agent => ownsSwarmTerminal(s.workspaceId, agent, terminal));
      if (!a) continue;
      this.knownArchives.set(sessionId, archiveId);
      if (a.archiveId !== archiveId) useSwarmStore.getState().updateAgent(s.workspaceId, a.id, { archiveId });
      return;
    }
  }

  private isSwarmSession(sessionId: string): boolean {
    for (const s of Object.values(useSwarmStore.getState().swarms)) {
      if (s.agents.some((a) => a.sessionId === sessionId)) return true;
    }
    return false;
  }

  private swarmSessionIds(): Set<string> {
    const ids = new Set<string>();
    for (const s of Object.values(useSwarmStore.getState().swarms)) {
      for (const a of s.agents) if (a.sessionId) ids.add(a.sessionId);
    }
    return ids;
  }

  async attach(workspaceId: string, opts?: { resumeSessions?: boolean }): Promise<void> {
    if(this.reviewedRestores.has(workspaceId))return;
    await this.start();
    if (!this.swarm(workspaceId)) return;
    if (this.attached.has(workspaceId)) {
      const suspended = opts?.resumeSessions ? this.swarm(workspaceId)!.agents.filter(a => a.sessionSuspended && !a.sessionId).map(a => a.id) : [];
      if (suspended.length) await this.launchAgents(workspaceId, suspended, { resumeSessions: true, preserveMailbox: true, interactive: true });
      return;
    }
    if(!(await useSwarmStore.getState().ensureHistoryLoaded(workspaceId))) return;
    if(this.automationLaunchScopes.has(workspaceId))this.sealAutomationLaunch(workspaceId);
    this.watchOnly.delete(workspaceId);
    this.attached.add(workspaceId);
    const alive = await this.liveTerminalIds(workspaceId);
    const before = this.swarm(workspaceId)!;
    const suspended = opts?.resumeSessions ? before.agents.filter(a => !alive.has(a.sessionId ?? '') && (a.sessionSuspended || a.sessionId)).map(a => a.id) : [];
    for (const id of suspended) {
      const agent = before.agents.find(a => a.id === id)!;
      if (!agent.sessionSuspended) useSwarmStore.getState().updateAgent(workspaceId, id, { sessionSuspended: { status: agent.status, at: Date.now() } });
    }
    const wasRunning = before.status === 'active';
    if ((opts?.resumeSessions && wasRunning) || suspended.length) this.halted.delete(workspaceId);
    reconcileWithLiveTerminals(alive, workspaceId, this.launching);
    const s = this.swarm(workspaceId);
    if (!s) return;
    void this.ensureBoard(workspaceId).then(id => { if (id && this.attached.has(workspaceId)) void recordBoardUse(id); });
    bindSwarmDebug(workspaceId, s.rootPath, this.scopeOf(s));
    swarmDebug('attach', { name: s.name, status: s.status, wasRunning, agents: s.agents.map((a) => `${a.label}:${a.status}${a.sessionId ? '' : ' (no session)'}`) }, workspaceId);
    for (const a of s.agents) if (a.sessionId && a.status !== 'done' && a.status !== 'error') this.monitor?.registerAgent(a);
    if (s.agents.some((a) => a.sessionId)) this.ensureWatchers(s);
    else this.ensurePlanWatcher(s);
    if (suspended.length) await this.launchAgents(workspaceId, suspended, { resumeSessions: true, preserveMailbox: true, interactive: true, spawningText: 'Resuming saved session...' });
    else if (opts?.resumeSessions && wasRunning && !s.agents.some(a => a.sessionSuspended)) void this.resumeStaleAssignments(workspaceId);
  }

  async adoptLiveSwarms(): Promise<void> {
    await this.start();
    const live = await this.readLiveTerminals();
    const alive = await this.liveTerminalIds(undefined, live);
    if (alive.size === 0) return;
    const records = Object.values(useSwarmStore.getState().swarms);
    const watched = new Set([...this.attached, ...this.watchOnly]);
    for (const ws of swarmsToWatch(records, alive, watched)) {
      const ownedAlive = await this.liveTerminalIds(ws, live);
      if (!ownedAlive.size) continue;
      this.watchOnly.add(ws);
      reconcileWithLiveTerminals(ownedAlive, ws, this.launching);
      const s = this.swarm(ws);
      if (!s) continue;
      for (const a of s.agents) {
        if (a.sessionId && a.status !== 'done' && a.status !== 'error') this.monitor?.registerAgent(a);
      }
      this.ensureWatchers(s);
    }
  }

  isWatchOnly(workspaceId: string): boolean {
    return this.watchOnly.has(workspaceId);
  }

  private async readLiveTerminals(): Promise<import('../../../shared/types').TerminalSession[]> {
    try { return window.spalestudio.terminalList ? await window.spalestudio.terminalList() : useTerminalStore.getState().sessions; }
    catch { return useTerminalStore.getState().sessions; }
  }

  private async liveTerminalIds(workspaceId?: string, snapshot?: import('../../../shared/types').TerminalSession[]): Promise<Set<string>> {
    const records = Object.values(useSwarmStore.getState().swarms).filter(s => !workspaceId || s.workspaceId === workspaceId);
    const live = snapshot ?? await this.readLiveTerminals();
    return new Set(live.filter(terminal => records.some(s => s.agents.some(agent => ownsSwarmTerminal(s.workspaceId, agent, terminal)))).map(t => t.id));
  }

  private ensurePlanWatcher(s: SwarmRecord): void {
    const ws = s.workspaceId;
    if (this.plan.has(ws)) return;
    this.plan.set(ws, createPlanWatcher(this.planWatcherInput(s)));
    this.plan.get(ws)?.setActive(this.activeView.has(ws));
  }

  isAttached(workspaceId: string): boolean {
    return this.attached.has(workspaceId);
  }

  detach(workspaceId: string): void {
    this.attached.delete(workspaceId);
    this.activeView.delete(workspaceId);
    const s=this.swarm(workspaceId);
    if(!s?.agents.some(a=>a.sessionId||this.launching.has(a.id))) this.dropWatchers(workspaceId);
    if(useSwarmStore.getState().openedWorkspaceId===workspaceId) useSwarmStore.getState().showChooser();
    else void useSwarmStore.getState().releaseInactiveHistory();
  }

  setViewActive(workspaceId: string, active: boolean): void {
    if (active) this.activeView.add(workspaceId); else this.activeView.delete(workspaceId);
    this.monitor?.setWorkspaceActive(workspaceId, active);
    this.mail.get(workspaceId)?.setActive(active);
    this.plan.get(workspaceId)?.setActive(active);
    this.status.get(workspaceId)?.setActive(active);
    this.choices.get(workspaceId)?.setActive(active);
  }

  private swarm(workspaceId: string): SwarmRecord | undefined {
    return useSwarmStore.getState().swarms[workspaceId];
  }

  private agent(workspaceId: string, agentId: string): SwarmAgent | undefined {
    return this.swarm(workspaceId)?.agents.find((a) => a.id === agentId);
  }

  private async resumeNudgeFor(s: SwarmRecord, a: SwarmAgent, explicit?: string): Promise<string | undefined> {
    if (explicit) return explicit + RESOURCE_HANDOFF_PROMPT;
    const names = await this.unreadMailNames(s, a.label);
    if (names === undefined) { swarmDebug('resume-inbox-unknown', { agent: a.label }, s.workspaceId); return undefined; }
    const unread = names.length > 0;
    if (!unread && !resumeHasNews(s, a)) {
      swarmDebug('resume-silent', { agent: a.label });
      return undefined;
    }
    return buildSwarmResumeCatchUpNudge({ agentLabel: a.label, role: a.role, swarmScopeId: this.scopeOf(s), rootPath: s.rootPath, inboxInjected: hookInjectsInbox(a.agentType), ...this.skillsOf(s) }) + RESOURCE_HANDOFF_PROMPT;
  }

  private policyFor(workspaceId: string): Policy {
    let p = this.policy.get(workspaceId);
    if (!p) { p = newPolicy(); this.policy.set(workspaceId, p); }
    return p;
  }

  private scopeOf(s: SwarmRecord): string {
    return s.agents.find((a) => a.swarmScopeId)?.swarmScopeId ?? swarmScopeId(s.workspaceId);
  }


  private ownsWatcher(s: SwarmRecord): boolean {
    const current = this.swarm(s.workspaceId);
    return !!current && !current.historyCold && current.projectId === s.projectId && current.rootPath === s.rootPath;
  }

  private planWatcherInput(s: SwarmRecord) {
    return {
      rootPath: s.rootPath, scopeId: this.scopeOf(s), workspaceId: s.workspaceId, projectId: s.projectId,
      onEvents: (events: SwarmPlanEvent[]) => {
        if (!this.ownsWatcher(s)) return false;
        void this.onPlanEvents(s.workspaceId, events);
      },
      onCommit: async () => {
        if (!this.ownsWatcher(s)) throw new Error('Plan owner changed before its durable checkpoint');
        await saveSwarm(this.swarm(s.workspaceId)!);
        if (!this.ownsWatcher(s)) throw new Error('Plan owner changed while saving its checkpoint');
      },
    };
  }

  private ensureWatchers(s: SwarmRecord): void {
    const ws = s.workspaceId;
    const scope = this.scopeOf(s);
    bindSwarmDebug(ws, s.rootPath, scope);
    if (!this.mail.has(ws)) {
      this.mail.set(ws, createMailWatcher({
        rootPath: s.rootPath, scopeId: scope, workspaceId: ws, projectId: s.projectId, agentLabels: s.agents.map((a) => a.label),
        onMessage: (m) => this.ownsWatcher(s) ? this.onMail(ws, m) : false,
        onClaimRestored: (label) => {
          const a = this.swarm(ws)?.agents.find((x) => key(x.label) === key(label));
          if (a?.status === 'idle' && this.ownsWatcher(s)) this.onMonitorStatus(ws, a.id, 'idle');
        },
      }));
    } else {
      this.mail.get(ws)!.updateAgents(s.agents.map((a) => a.label));
    }
    if (!this.plan.has(ws)) {
      this.plan.set(ws, createPlanWatcher(this.planWatcherInput(s)));
    }
    if (!this.status.has(ws)) {
      this.status.set(ws, createStatusWatcher({
        rootPath: s.rootPath, scopeId: scope,
        onStatus: (st) => { if (this.ownsWatcher(s)) this.onStatusFile(ws, st.agent, st.status, st.title, st.body, st.timestamp); },
        onSession: (x) => { if (this.ownsWatcher(s)) this.onSessionFile(ws, x.agent, x.cli, x.id); },
      }));
    }
    if (!this.choices.has(ws)) {
      this.choices.set(ws, createChoiceWatcher({ rootPath: s.rootPath, scopeId: scope,
        onRequests: async (requests) => { if (this.ownsWatcher(s)) await this.onChoiceRequests(ws, requests); },
      }));
    }
    const active = this.activeView.has(ws);
    this.mail.get(ws)?.setActive(active);
    this.plan.get(ws)?.setActive(active);
    this.status.get(ws)?.setActive(active);
    this.choices.get(ws)?.setActive(active);
  }

  private dropWatchers(ws: string, unbind = true): void {
    for (const [key, pending] of this.residentDeliveryIntents) {
      if (pending.workspaceId !== ws) continue;
      this.residentDeliveryIntents.delete(key); pending.unsubscribe?.();
      void cancelTerminalExecutionIntent(pending.sessionId, pending.intent).catch(() => {});
    }
    if (unbind) unbindSwarmDebug(ws);
    this.mail.get(ws)?.destroy(); this.mail.delete(ws);
    this.plan.get(ws)?.destroy(); this.plan.delete(ws);
    this.status.get(ws)?.destroy(); this.status.delete(ws);
    this.choices.get(ws)?.destroy(); this.choices.delete(ws);
    useSwarmStore.getState().setChoiceRequests(ws, []);
  }

  private async onChoiceRequests(ws: string, requests: ChoiceRequest[]): Promise<void> {
    const s = this.swarm(ws);
    if (!s?.mailSecret) return;
    const accepted: PendingChoice[] = [];
    for (const request of requests) {
      const agent = s.agents.find((a) => a.label === request.agent && a.agentType === 'claude');
      if (!agent?.sessionId || agent.resourceNonce !== request.nonce
        || (agent.nativeSessionId && agent.nativeSessionId !== request.nativeSessionId)
        || !await verifyChoiceRequest(s.mailSecret, request)) continue;
      const live = this.agent(ws, agent.id);
      if (!this.ownsWatcher(s) || live?.sessionId !== agent.sessionId || live.resourceNonce !== request.nonce) continue;
      accepted.push({ ...request, workspaceId: ws, agentId: agent.id, sessionId: agent.sessionId });
    }
    if (!this.ownsWatcher(s)) return;
    useSwarmStore.getState().setChoiceRequests(ws, accepted);
    for (const request of accepted) {
      const agent = this.agent(ws, request.agentId);
      if (request.kind === 'permission' && agent && !this.automationLaunchScopes.has(ws) && effectiveSwarmMode(agent).autoApprove && effectiveSwarmMode(agent).launchMode !== 'plan' && !this.watchOnly.has(ws)) {
        try { await this.answerChoice(ws, request.id, { action: 'allow' }, true); }
        catch (error) { swarmDebug('choices', { error: String(error) }, ws); }
      }
    }
  }

  async answerChoice(ws: string, id: string, answer: ChoiceAnswer, automatic = false): Promise<void> {
    const key = `${ws}/${id}`;
    if (this.answeringChoices.has(key)) return;
    this.answeringChoices.add(key);
    try {
      const s = this.swarm(ws);
      const request = useSwarmStore.getState().choices.find((r) => r.workspaceId === ws && r.id === id);
      const agent = request && this.agent(ws, request.agentId);
      if (!s?.mailSecret || !request || !agent || this.watchOnly.has(ws) || request.expiresAt <= Date.now()
        || agent.sessionId !== request.sessionId || agent.resourceNonce !== request.nonce
        || (agent.nativeSessionId && agent.nativeSessionId !== request.nativeSessionId)
        || (automatic && (this.automationLaunchScopes.has(ws)||!effectiveSwarmMode(agent).autoApprove || effectiveSwarmMode(agent).launchMode === 'plan' || agent.agentType !== 'claude'))) throw new Error('This request is no longer active. Open the terminal to check it.');
      const dir = joinPath(swarmPaths(s.rootPath, this.scopeOf(s)).swarm, 'choices');
      const current = parseChoiceRequest(await readJson(joinPath(dir, `${id}.json`)));
      if (!current || current.body !== request.body || !await verifyChoiceRequest(s.mailSecret, current)) throw new Error('This request changed. Open the terminal to check it.');
      const response = await signedChoiceAnswer(s.mailSecret, current, answer);
      const live = this.agent(ws, agent.id);
      if (live?.sessionId !== request.sessionId || live.resourceNonce !== request.nonce || request.expiresAt <= Date.now()
        || live.label !== request.agent || (live.nativeSessionId && live.nativeSessionId !== request.nativeSessionId)
        || this.watchOnly.has(ws) || !this.ownsWatcher(s)
        || (automatic && (this.automationLaunchScopes.has(ws)||!effectiveSwarmMode(live).autoApprove || effectiveSwarmMode(live).launchMode === 'plan' || live.agentType !== 'claude'))) throw new Error('The agent session or permission mode changed before its answer could be sent.');
      await writeFile(joinPath(dir, `${id}.answer.json`), JSON.stringify(response));
      useSwarmStore.getState().removeChoiceRequest(ws, id);
    } finally { this.answeringChoices.delete(key); }
  }

  hasWatchers(workspaceId: string): boolean {
    return this.mail.has(workspaceId);
  }

  resumeWatchers(workspaceId: string): void {
    const s = this.swarm(workspaceId);
    if (!s) return;
    if (isCurrentMissionFinished(s)) {
      toast('info', 'This mission is already finished. Send a new message to give the agents more work.');
      return;
    }
    this.halted.delete(workspaceId);
    this.watchOnly.delete(workspaceId);
    this.ensureWatchers(s);
    for (const a of s.agents) if (a.sessionId && a.status !== 'done' && a.status !== 'error') this.monitor?.registerAgent(a);
    if (s.status !== 'active') useSwarmStore.getState().setSwarmStatus(workspaceId, 'active');
  }

  async removeTask(workspaceId: string, taskId: string): Promise<void> {
    const s = this.swarm(workspaceId);
    if (!s) return;
    try {
      const ev = await writeTaskRemovedEvent(s.rootPath, this.scopeOf(s), taskId);
      useSwarmStore.getState().applyPlanEvents(workspaceId, [{ ...ev, workspaceId }]);
      void this.syncBoard(workspaceId);
    } catch (e) {
      toast('error', `The task could not be removed: ${(e as Error)?.message ?? e}`);
    }
  }

  async createOperatorTask(workspaceId:string,draft:OperatorTaskDraft,rosterRevision:string,taskRevision:string,signal?:AbortSignal):Promise<string> {
    signal?.throwIfAborted();
    const s=this.swarm(workspaceId);
    if(!s || !this.ownsWatcher(s))throw Error('Swarm is not open in this project.');
    const task=prepareOperatorTask(s,draft,rosterRevision,taskRevision);
    signal?.throwIfAborted();
    const event=await writeOperatorTaskEvent(s.rootPath,this.scopeOf(s),task);
    if(!this.ownsWatcher(s))throw Error('Task was recorded, but the project changed; inspect its plan before retrying.');
    void this.onPlanEvents(workspaceId,[{...event,workspaceId}]);
    if(!this.swarm(workspaceId)?.tasks.some(t=>t.id===task.id))throw Error('Task was recorded but its projection is unavailable; inspect the plan before retrying.');
    return task.id;
  }


  async createSwarm(workspaceId: string, req: SwarmCreateRequest, options?: { signal?: AbortSignal }): Promise<void> {
    options?.signal?.throwIfAborted();
    const others = Object.values(useSwarmStore.getState().swarms).filter((s) => s.workspaceId !== workspaceId);
    const typed = cleanEntityName(req.name);
    let name: string;
    if (req.nameAuto || !typed) name = freeEntityName(others, typed || basename(req.rootPath) || 'Swarm', null, 'Swarm');
    else if (entityNamedLike(others, typed)) throw Error(duplicateEntityNameMessage('swarm', typed));
    else name = typed;
    const existing = this.swarm(workspaceId);
    if(existing&&this.automationLaunchScopes.has(workspaceId))throw Error('Automation cannot replace an existing Swarm; stop or remove it explicitly first.');
    if (existing) await this.stopAll(workspaceId, { mode: 'hard', reason: 'replaced', activityText: 'Replaced by a new swarm', haltWorkspace: true, destroySwarmState: true });
    const scope = swarmScopeId(workspaceId);
    const configs = uniqueLabels(req.agents);
    const now = Date.now();
    const agents: SwarmAgent[] = configs.map((c) => ({
      id: newAgentId(), workspaceId, label: c.label, role: c.role, agentType: c.agentType,
      autoApprove: this.automationLaunchScopes.has(workspaceId)?false:!!c.autoApprove, launchMode: this.automationLaunchScopes.has(workspaceId)?'normal':c.launchMode ?? 'normal', approvalMode: this.automationLaunchScopes.has(workspaceId)?undefined:c.approvalMode, status: 'idle', paneId: newPaneId(),
      model: c.model, effort: c.effort, serviceTier: c.serviceTier, roleBrief: c.roleBrief,
      wslPlanId: c.wslPlanId, wslLinuxPath: c.wslLinuxPath,
      createdAt: now, lastActivityAt: now, swarmScopeId: scope, cwd: req.rootPath,
    }));
    const record: SwarmRecord = {
      workspaceId, name, rootPath: req.rootPath, goal: req.goal,
      shape: req.shape,
      supportingKnowledge: req.supportingKnowledge, selectedSkills: req.selectedSkills,
      customSkills: req.customSkills, skillOverrides: req.skillOverrides, status: 'idle', createdAt: now,
      ...(req.agentView === 'chat' ? { agentView: 'chat' as const } : {}),
      agents, messages: [], goals: [], tasks: [], planEventIds: [],
      mailSecret: newMailSecret(),
      lazyWorkers: initialWorkers(agents).length < agents.length,
      ownBranches: !this.automationLaunchScopes.has(workspaceId) && !!(await window.spalestudio.swarmBranchStatus?.(req.rootPath).catch(() => null))?.repo,
    };
    useSwarmStore.getState().upsertSwarm(record);
    const launchedBoard = await this.ensureBoard(workspaceId);
    if (launchedBoard) await recordBoardUse(launchedBoard);
    this.policy.set(workspaceId, newPolicy());
    { const s0 = this.swarm(workspaceId); if (s0) void wakeBudget.start(workspaceId, this.scopeOf(s0)); }
    this.clocks.delete(workspaceId);
    this.halted.delete(workspaceId);
    this.attached.add(workspaceId);
    useSwarmStore.getState().openSaved(workspaceId);
    options?.signal?.throwIfAborted();
    await this.launchAgents(workspaceId, agents.map((a) => a.id), { fresh: true, lazy: record.lazyWorkers, operatorSignal: options?.signal });
  }

  private skillsOf(s: SwarmRecord): SwarmSkillSelection {
    return { selectedSkills: s.selectedSkills, customSkills: s.customSkills, skillOverrides: s.skillOverrides };
  }

  private buildPrompt(s: SwarmRecord, a: SwarmAgent): string {
    const rootPath = a.wslPlanId ? a.wslLinuxPath : s.rootPath;
    if (!rootPath) throw new Error('The reviewed WSL root is unavailable; prepare a new WSL launch plan.');
    return buildSwarmBoardPromptPrefix({
      rootPath, agentLabel: a.label, role: a.role, goal: s.goal, swarmScopeId: this.scopeOf(s),
      allAgents: s.agents,
      supportingKnowledgeCount: s.supportingKnowledge.length, shape: swarmShapeOf(s), ...this.skillsOf(s),
      lazyWorkers: !!s.lazyWorkers, roleBrief: a.roleBrief, inboxInjected: a.wslPlanId ? false : hookInjectsInbox(a.agentType),
    });
  }

  async launchAgents(workspaceId: string, agentIds: string[], opts?: { fresh?: boolean; preserveMailbox?: boolean; resumeSessions?: boolean; promptFor?: (a: SwarmAgent) => string; catchUp?: string; spawningText?: string; lazy?: boolean; operatorOnly?: boolean; operatorSignal?: AbortSignal; interactive?: boolean; automaticWhy?: 'mail' | 'task' | 'review' }): Promise<void> {
    if(this.reviewedRestores.has(workspaceId))throw Error('Use swarm_restored_resume_plan and swarm_restored_resume for the exact selected conversations. Automatic process launches are disabled for this restored Swarm.');
    opts?.operatorSignal?.throwIfAborted();
    if (opts?.automaticWhy && !this.automaticAllowed(opts.automaticWhy)) return;
    const s0 = this.swarm(workspaceId);
    if (!s0) return;
    if (s0.historyCold) {
      if (await useSwarmStore.getState().ensureHistoryLoaded(workspaceId) && this.ownsWatcher(s0))
        return this.launchAgents(workspaceId,agentIds,opts);
      return;
    }
    if (this.repairAgentLabels(workspaceId)) return this.launchAgents(workspaceId, agentIds, opts);
    if(this.automationLaunchScopes.has(workspaceId)&&s0.agents.some(a=>a.autoApprove||a.launchMode!=='normal'))this.sealAutomationLaunch(workspaceId);
    const scope = this.scopeOf(s0);
    bindSwarmDebug(workspaceId, s0.rootPath, scope);
    const wanted = new Set(agentIds);
    const standbyStarts: Promise<void>[] = [];
    const targets = s0.agents.filter((a) => {
      if (!wanted.has(a.id) || this.launching.has(a.id) || this.stopping.has(a.id)) return false;
      if (a.status !== 'standby' || a.sessionId) return true;
      const task = s0.tasks.find((t) => key(t.ownerAgentLabel ?? '') === key(a.label)
        && t.status !== 'done' && t.status !== 'cancelled');
      const review = (a.role === 'reviewer' || a.role === 'verifier')
        ? s0.tasks.find((t) => t.status === 'review' && key(t.ownerAgentLabel ?? '') !== key(a.label)) : undefined;
      if (task || review) {
        standbyStarts.push(this.startStandbyAgent(workspaceId, a, task
          ? { taskId: task.id, taskTitle: task.title, fromLabel: opts?.automaticWhy ? undefined : OPERATOR_LABEL }
          : { taskId: review!.id, taskTitle: review!.title, forReview: true, fromLabel: opts?.automaticWhy ? undefined : OPERATOR_LABEL }));
        return false;
      }
      if (a.role === 'scout' || a.role === 'reviewer' || a.role === 'verifier') {
        swarmDebug('launch-skip', { agent: a.label, reason: 'standby has no assigned task or review' }, workspaceId);
        return false;
      }
      standbyStarts.push(this.startStandbyAgent(workspaceId, a, { fromLabel: OPERATOR_LABEL }));
      return false;
    }).sort((a, b) => this.launchOrder(a) - this.launchOrder(b));
    swarmDebug('launch', { agents: targets.map((a) => a.label), inFlight: agentIds.length - targets.length, fresh: !!opts?.fresh, resume: !!opts?.resumeSessions, lazy: !!opts?.lazy, catchUp: !!opts?.catchUp }, workspaceId);
    if (targets.length === 0) { await Promise.all(standbyStarts); return; }
    const epoch = this.launchEpoch.get(workspaceId) ?? 0;
    const claims = new Map(targets.map((a) => [a.id, new AbortController()]));
    const cancelOperator = () => { for (const claim of claims.values()) claim.abort(); };
    if (opts?.operatorSignal?.aborted) { cancelOperator(); return; }
    opts?.operatorSignal?.addEventListener('abort', cancelOperator, { once: true });
    this.halted.delete(workspaceId);
    for (const a of targets) {
      this.launching.add(a.id);
      this.launchAborts.set(a.id, claims.get(a.id)!);
    }
    const store = useSwarmStore.getState();
    const initiallyUseful=new Set(initialWorkers(targets));
    const resources=useResourceStore.getState().snapshot?.settings;
    const warmCount=resources?.standbyWorkers==='custom'?resources.standbyCount:0;
    const idleCandidates=targets.filter(a=>!initiallyUseful.has(a.id));
    const warmWorkers=new Set(idleCandidates.filter(a=>a.role==='builder'||a.role==='custom').slice(0,warmCount).map(a=>a.id));
    const standby=new Set(opts?.lazy?idleCandidates.filter(a=>!a.wslPlanId&&!warmWorkers.has(a.id)).map(a=>a.id):[]);
    for (const a of targets) {
      if (!standby.has(a.id) && !a.sessionId) store.updateAgent(workspaceId, a.id, { status: 'spawning', scheduling:undefined,resourceReason:undefined, activityText: opts?.spawningText ?? 'Waiting to start…', errorMessage: undefined });
    }
    const cancelRevokedDelivery = () => {
      if (opts?.automaticWhy && !this.automaticAllowed(opts.automaticWhy)) cancelOperator();
    };
    const stopWatchingPolicy = opts?.automaticWhy ? permissionSubscribe(cancelRevokedDelivery) : undefined;
    try {
      cancelRevokedDelivery();
      if ([...claims.values()].every(claim => claim.signal.aborted)) return;
      await Promise.all([this.launchClaimed(workspaceId, s0, scope, targets, standby, epoch, claims, opts), ...standbyStarts]);
    } finally {
      stopWatchingPolicy?.();
      opts?.operatorSignal?.removeEventListener('abort', cancelOperator);
      for (const a of targets) {
        if (this.launchAborts.get(a.id) !== claims.get(a.id)) continue;
        this.launching.delete(a.id);
        this.launchAborts.delete(a.id);
        const cur = this.agent(workspaceId, a.id);
        if (cur && cur.status === 'spawning' && !cur.sessionId) store.updateAgent(workspaceId, a.id, { status: a.status, activityText: a.activityText, finishedAt: a.finishedAt });
      }
    }
  }

  private launchOrder(a: SwarmAgent): number {
    return a.role === 'coordinator' ? 0 : a.role === 'scout' ? 1 : 2;
  }

  private async launchClaimed(workspaceId: string, s0: SwarmRecord, scope: string, targets: SwarmAgent[], standby: Set<string>, epoch: number, claims: ReadonlyMap<string, AbortController>, opts?: { fresh?: boolean; preserveMailbox?: boolean; resumeSessions?: boolean; promptFor?: (a: SwarmAgent) => string; catchUp?: string; spawningText?: string; lazy?: boolean; operatorOnly?: boolean; operatorSignal?: AbortSignal; interactive?: boolean; automaticWhy?: 'mail' | 'task' | 'review' }): Promise<void> {
    const store = useSwarmStore.getState();
    const owns = (agentId: string) => !claims.get(agentId)?.signal.aborted && this.launchAborts.get(agentId) === claims.get(agentId);
    const cancelled = () => (!!opts?.automaticWhy && !this.automaticAllowed(opts.automaticWhy)) || (this.launchEpoch.get(workspaceId) ?? 0) !== epoch || this.halted.has(workspaceId) || !this.swarm(workspaceId) || !targets.some((a) => owns(a.id));
    if (cancelled()) return;
    if (!(await this.prepareMailbox(workspaceId, s0, scope, !!opts?.preserveMailbox || !opts?.fresh))) return;
    if (cancelled()) return;
    if (!this.swarm(workspaceId)!.mailSecret) store.upsertSwarm({ ...this.swarm(workspaceId)!, mailSecret: newMailSecret() });
    this.attached.add(workspaceId);
    if (!opts?.operatorOnly) this.watchOnly.delete(workspaceId);
    else if (s0.status === 'completed') this.watchOnly.add(workspaceId);
    store.setSwarmStatus(workspaceId, 'active');
    if (!this.clocks.has(workspaceId)) this.clocks.set(workspaceId, newBudgetClock(Date.now(), getBudgetMinutes() * 60_000));
    this.ensureWatchers(this.swarm(workspaceId)!);

    const clis = new Set<string>();
    for (const a of targets) {
      if (a.wslPlanId) continue;
      const which = resolveMemoryMcpCli(a.agentType);
      if (which) clis.add(which);
    }
    emitSwarmEvent({ type: 'preparing', workspaceId, step: 'memory', state: 'start' });
    if(!this.automationLaunchScopes.has(workspaceId))await Promise.all([...clis].map((cli) => ensureMemoryMcp(s0.rootPath, cli)));
    if (cancelled()) return;
    emitSwarmEvent({ type: 'preparing', workspaceId, step: 'memory', state: 'done' });

    const trustFor = this.automationLaunchScopes.has(workspaceId)?undefined:window.spalestudio.cliTrustFolder;
    if (trustFor) {
      const kinds = new Set(targets.filter(a => !a.wslPlanId).map((a) => a.agentType).filter((k) => k === 'claude' || k === 'codex' || k === 'gemini' || k === 'opencode'));
      await Promise.all([...kinds].map(async (cli) => {
        try {
          const r = await trustFor(cli, s0.rootPath);
          if (!r?.ok) console.warn('[swarm] could not pre-trust the folder for', cli, r?.error);
        } catch (e) { console.warn('[swarm] could not pre-trust the folder for', cli, e); }
      }));
    }
    if (cancelled()) return;

    if (targets.some(a => !a.wslPlanId) && !this.automationLaunchScopes.has(workspaceId)&&!this.memoryStarted.has(workspaceId)) {
      this.memoryStarted.add(workspaceId);
      const s = this.swarm(workspaceId);
      captureMemory('swarm-start', {
        cwd: s0.rootPath,
        agent: s?.name || 'SpaleSwarm',
        session: this.scopeOf(s0),
        text: s0.goal,
      });
    }

    for (const a of targets) {
      if (standby.has(a.id) && owns(a.id)) store.updateAgent(workspaceId, a.id, { status: 'standby', scheduling:undefined,resourceReason:undefined,activityText: STANDBY_TEXT, sessionId: undefined, pid: undefined, finishedAt: undefined });
    }
    const leaders = targets.filter((a) => this.launchOrder(a) < 2 && !standby.has(a.id));
    const rest = targets.filter((a) => this.launchOrder(a) === 2 && !standby.has(a.id));
    await runWithConcurrency(leaders, spawnConcurrency(), (a) => this.spawnOne(workspaceId, a.id, claims.get(a.id)!, opts));
    if (cancelled()) return;
    await runWithConcurrency(rest, spawnConcurrency(), (a) => this.spawnOne(workspaceId, a.id, claims.get(a.id)!, opts));
  }

  private async prepareMailbox(workspaceId: string, s0: SwarmRecord, scope: string, preserveExisting: boolean): Promise<boolean> {
    emitSwarmEvent({ type: 'preparing', workspaceId, step: 'folder', state: 'start' });
    const reviewedAutomation = this.automationLaunchScopes.has(workspaceId) || (s0.agents.length > 0 && s0.agents.every(a => !!a.wslPlanId));
    try {
      const staged = await initSwarmMailbox({
        rootPath: s0.rootPath, scopeId: scope, goal: s0.goal, projectName: s0.name,
        agents: s0.agents.map((a) => ({ label: a.label, role: a.role })),
        supportingKnowledge: s0.supportingKnowledge, shape: swarmShapeOf(s0), ...this.skillsOf(s0),
        preserveExisting,
        agentTypes: s0.agents.filter(a => !a.wslPlanId).map((a) => a.agentType),
        reviewedAutomation,
      });
      if (!preserveExisting && staged.length > 0) useSwarmStore.getState().upsertSwarm({ ...this.swarm(workspaceId)!, supportingKnowledge: staged });
      emitSwarmEvent({ type: 'preparing', workspaceId, step: 'folder', state: 'done' });
      return true;
    } catch (e) {
      const msg = (e as Error)?.message ?? String(e);
      emitSwarmEvent({ type: 'preparing', workspaceId, step: 'folder', state: 'failed', detail: msg });
      toast('error', `Could not prepare the swarm folder: ${msg}`);
      this.postLifecycleLine(workspaceId, 'status', `Nothing was started. ${msg}`);
      return false;
    }
  }

  private async spawnOne(workspaceId: string, agentId: string, abort: AbortController, opts?: { resumeSessions?: boolean; promptFor?: (a: SwarmAgent) => string; catchUp?: string; spawningText?: string; operatorOnly?: boolean; operatorSignal?: AbortSignal; interactive?: boolean; automaticWhy?: 'mail' | 'task' | 'review' }): Promise<void> {
    const s = this.swarm(workspaceId);
    const a = s && this.agent(workspaceId, agentId);
    if (!s || !a || this.launchAborts.get(agentId) !== abort || abort.signal.aborted || this.halted.has(workspaceId) || this.stopping.has(agentId)) return;
    if (a.wslPlanId && opts?.automaticWhy) return;
    if (a.sessionId) {
      if (a.wslPlanId && !await this.cliGone(a)) return;
      const live = useTerminalStore.getState().sessions.some(t => ownsSwarmTerminal(workspaceId, a, t));
      if (live && a.status !== 'done' && a.status !== 'error') return;
    }
    this.launching.add(agentId);
    if (a.sessionId && !await this.closeReplacedTerminal(workspaceId, a)) {
      this.launching.delete(agentId);
      useSwarmStore.getState().updateAgent(workspaceId, agentId, { errorMessage: 'The previous terminal did not confirm that it stopped. Use Stop now, then start again.' });
      return;
    }
    const store = useSwarmStore.getState();
    const index = s.agents.findIndex((x) => x.id === agentId);
    store.updateAgent(workspaceId, agentId, { startedMode: agentPermissionMode(effectiveSwarmMode(a)), status: 'spawning', activityText: opts?.spawningText ?? `Launching ${a.label}…`, errorMessage: undefined, startedAt: Date.now(), createdAt: Date.now(), lastActivityAt: Date.now() });
    emitSwarmEvent({ type: 'preparing', workspaceId, step: 'spawn', state: 'start', agentId, label: a.label });
    const nonce=crypto.randomUUID().replace(/-/g,'');
    store.updateAgent(workspaceId,agentId,{resourceNonce:nonce,scheduling:undefined,resourceReason:undefined});
    const secret = s.mailSecret;
    const config: SwarmAgentConfig = {
      resourceNonce:nonce,
      label: a.label, role: a.role, agentType: a.agentType, autoApprove: a.autoApprove, launchMode: a.launchMode, approvalMode: a.approvalMode,
      model: a.model, effort: a.effort, serviceTier: a.serviceTier, accountScope: `swarm:${a.id}`,
      wslPlanId: a.wslPlanId, wslLinuxPath: a.wslLinuxPath,
      roleBrief: a.roleBrief,
      mailToken: secret ? await mailToken(secret, a.label) : undefined,
    };
    let launchingSessionId: string | undefined;
    try {
      if (a.wslPlanId && (opts?.resumeSessions || opts?.operatorOnly)) throw new SwarmSpawnError('Reviewed WSL launches do not resume saved Linux conversations. Prepare a fresh WSL launch explicitly.', false);
      const identity = await prepareSwarmHistory(s, a, !a.wslPlanId && !!opts?.resumeSessions);
      if (abort.signal.aborted || this.launchAborts.get(agentId) !== abort || this.halted.has(workspaceId)) return;
      store.updateAgent(workspaceId, agentId, { ...identity, sessionSuspended: a.sessionSuspended ?? { status: a.status, at: Date.now() }, ...(opts?.resumeSessions ? {} : { nativeSessionId: undefined }) });
      const prepared = this.swarm(workspaceId);
      if (prepared) await saveSwarm(prepared);
      if (abort.signal.aborted || this.launchAborts.get(agentId) !== abort || this.halted.has(workspaceId)) return;
      const placed = await this.ownBranchFor(workspaceId, this.agent(workspaceId, agentId) ?? a, !!opts?.resumeSessions);
      if (abort.signal.aborted || this.launchAborts.get(agentId) !== abort || this.halted.has(workspaceId)) return;
      const brief = branchBrief(this.swarm(workspaceId) ?? s, placed);
      const mission = (opts?.promptFor ? opts.promptFor(placed) : this.buildPrompt(s, placed)) + (brief ? '\n\n' + brief : '') + (a.resourceCheckpoint ? '\n\nSAVED HANDOFF (new process, prior context is in the durable plan and inbox):\n' + a.resourceCheckpoint : '') + (a.wslPlanId ? '' : RESOURCE_HANDOFF_PROMPT);
      const r = await spawnSwarmAgentWithRetry({
        reviewedAutomation:this.automationLaunchScopes.has(workspaceId),
        signal: abort.signal,
        onPreparationProgress: progress => {
          if (abort.signal.aborted || this.launchAborts.get(agentId) !== abort || this.halted.has(workspaceId) || this.stopping.has(agentId)) return;
          const current = this.agent(workspaceId, agentId);
          if (!current || current.status !== 'spawning' || current.resourceNonce !== nonce) return;
          store.updateAgent(workspaceId, agentId, { scheduling: undefined, resourceReason: undefined,
            activityText: progress.state === 'ready' ? opts?.spawningText ?? `Launching ${a.label}...` : cliPreparationActivity(progress) });
        },
        onQueued:reason=> {if(this.launchAborts.get(agentId)===abort) { swarmDebug('scheduling', { label: a.label, scheduling: 'queued' }, workspaceId); store.updateAgent(workspaceId,agentId,{scheduling:'queued',resourceReason:reason,activityText:'Queued: '+reason}); }},
        onHookCapability: async capability => {
          if (abort.signal.aborted || this.launchAborts.get(agentId)!==abort) return;
          const current = this.agent(workspaceId,agentId);
          if (!current) return;
          const reason = capability.cooperative ? undefined : capability.reason;
          if (current.cooperativeHandoff===capability.cooperative && current.handoffReason===reason) return;
          store.updateAgent(workspaceId,agentId,{cooperativeHandoff:capability.cooperative,handoffReason:reason});
          const fresh = this.swarm(workspaceId);
          if (fresh) await saveSwarm(fresh);
          if (reason && current.handoffReason!==reason) toast('warning',a.label+': '+reason);
        },
        workspaceId, rootPath: s.rootPath, workdir: placed.branch?.cwd, scopeId: this.scopeOf(s), config, index,
        historyKey: identity.historyKey, historyArchiveId: identity.archiveId,
        knownNativeSessionId: opts?.resumeSessions ? a.nativeSessionId : undefined,
        prompt: opts?.operatorOnly ? '' : mission,
        freshWhenUnverifiable: !!opts?.resumeSessions || !!opts?.operatorOnly,
        freshPrompt: mission,
        requireVerifiedResume: !!opts?.operatorOnly,
        interactive: !!opts?.interactive || !!opts?.operatorOnly,
        resume: opts?.operatorOnly ? {} : opts?.resumeSessions ? { catchUpNudge: await this.resumeNudgeFor(s, a, opts?.catchUp) } : undefined,
        awaitVerification: !!opts?.operatorOnly,
        onSessionCreated: (session) => {
          launchingSessionId = session.sessionId;
          const cur = this.agent(workspaceId, agentId);
          if (!cur || cur.status === 'done' || abort.signal.aborted || this.launchAborts.get(agentId) !== abort || this.halted.has(workspaceId)) return;
          if (!a.wslPlanId && session.nativeSessionId) this.nativeIds.set(session.sessionId, session.nativeSessionId);
          else this.nativeIds.delete(session.sessionId);
          store.updateAgent(workspaceId, agentId, { nativeSessionId: a.wslPlanId ? undefined : session.nativeSessionId, sessionId: session.sessionId, pid: session.pid, cwd: session.cwd, historyKey: session.historyKey ?? identity.historyKey, archiveId: session.archiveId ?? identity.archiveId, scheduling:'admitted',resourceReason:undefined });
          swarmDebug('scheduling', { label: a.label, scheduling: 'admitted' }, workspaceId);
          const fresh = this.agent(workspaceId, agentId);
          if (fresh) this.monitor?.registerAgent(fresh);
        },
        onVerified: (o) => {
          if (o.kind === 'failed') {
            swarmDebug('cli-dead', { label: a.label, step: 'spawn', resume: !!opts?.resumeSessions }, workspaceId);
            const cur = this.agent(workspaceId, agentId);
            const said = launchFailureText(o.reason, getAgentCli(a.agentType)?.name ?? a.agentType);
            if (cur && launchingSessionId && cur.sessionId === launchingSessionId && cur.status !== 'done') store.updateAgent(workspaceId, agentId, { status: 'error', activityText: said, errorMessage: said });
            if (launchingSessionId) this.stopReported.add(launchingSessionId);
            reportSwarmLaunchFailure(o.reason, a.label);
          }
        },
      });
      const cur = this.agent(workspaceId, agentId);
      if (!cur || cur.status === 'done' || abort.signal.aborted || this.launchAborts.get(agentId) !== abort || this.halted.has(workspaceId)) {
        swarmDebug('spawn-cancelled', { label: a.label, sessionId: r.sessionId, status: cur?.status ?? 'gone', halted: this.halted.has(workspaceId) }, workspaceId);
        try { window.spalestudio.terminalClose(r.sessionId); } catch { }
        useTerminalStore.getState().removeSession(r.sessionId);
        emitSwarmEvent({ type: 'preparing', workspaceId, step: 'spawn', state: 'failed', agentId, label: a.label, detail: 'stopped while starting' });
        return;
      }
      store.updateAgent(workspaceId, agentId, {
        sessionId: r.sessionId, pid: r.pid, cwd: r.cwd, historyKey: r.historyKey ?? identity.historyKey, archiveId: r.archiveId ?? identity.archiveId,
        sessionSuspended: undefined, status: 'spawning', retryCount: r.attempts - 1,
        signedMail: !!config.mailToken,
        activityText: opts?.spawningText ?? '', lastActivityAt: Date.now(),
      });
      const fresh = this.agent(workspaceId, agentId);
      if (fresh) this.monitor?.registerAgent(fresh);
      if (r.freshLine && r.historyKey) this.freshLines.set(r.sessionId, { workspaceId, agentId, createdAt: s.createdAt, projectId: s.projectId ?? null, historyKey: r.historyKey, archiveId: r.archiveId });
      if (r.catchUpUndelivered) this.postLifecycleLine(workspaceId, 'status', `**${a.label} resumed, but its catch-up line was not confirmed as submitted** — the text may be sitting at its prompt; its mail stays in the inbox and its next idle wakes it.`);
      if (r.freshReason) {
        store.updateAgent(workspaceId, agentId, { nativeSessionId: undefined });
        this.postLifecycleLine(workspaceId, 'status', `**${a.label} started a new conversation** — ${r.freshReason}. The earlier one stays as its saved history; the durable handoff (checkpoint, inbox, task) briefed the new one.`);
      }
      const resumed = this.swarm(workspaceId);
      if (resumed) {
        try { await saveSwarm(resumed); }
        catch (error) {
          swarmDebug('save', { label: a.label, failed: true }, workspaceId);
          const message = `The agent is running, but its latest swarm state could not be saved: ${String(error)}`;
          store.updateAgent(workspaceId, agentId, { errorMessage: message });
          toast('warning', `${a.label}: ${message}`);
        }
      }
      emitSwarmEvent({ type: 'preparing', workspaceId, step: 'spawn', state: 'done', agentId, label: a.label });
    } catch (e) {
      if (abort.signal.aborted) {
        const carried = launchCarried(e);
        const waited = carried?.timer?.totalMs ?? 0;
        if (waited >= SLOW_CANCEL_MS) reportSwarmLaunchFailure(`Launch timed out: cancelled after ${Math.round(waited / 1000)} s`, a.label);
        return;
      }
      const msg = (e as Error)?.message ?? String(e);
      if (/CLI (stopped|did not start|not found|is not installed|not running)|exited (abnormally|with code)/.test(msg)) swarmDebug('cli-dead', { label: a.label, step: 'spawn', resume: !!opts?.resumeSessions }, workspaceId);
      else swarmDebug('launch', { label: a.label, step: 'spawn', state: 'failed', resume: !!opts?.resumeSessions }, workspaceId);
      store.updateAgent(workspaceId, agentId, { status: 'error', activityText: msg, errorMessage: msg, sessionId: undefined, pid: undefined,scheduling:undefined,resourceReason:undefined });
      emitSwarmEvent({ type: 'preparing', workspaceId, step: 'spawn', state: 'failed', agentId, label: a.label, detail: msg });
      toast('error', `${a.label}: ${msg}`);
      reportSwarmLaunchFailure(msg, a.label);
    } finally {
      if(this.launchAborts.get(agentId)===abort) this.launching.delete(agentId);
    }
  }

  async reconnectTerminalHistory(context: SwarmTerminalOperatorContext,
    selection: { nativeSessionId: string; expectedArchiveId: string }, signal?: AbortSignal): Promise<void> {
    const workspaceId = context.workspaceId;
    const initial = this.swarm(workspaceId);
    const firstAgent = initial?.agents.find(a => a.id === context.agentId);
    const epoch = this.launchEpoch.get(workspaceId) ?? 0;
    const identityOf = (a: SwarmAgent | undefined) => JSON.stringify([a?.agentType, a?.sessionId, a?.lastSessionId, a?.archiveId, a?.historyKey, a?.historyOwner, a?.cwd, a?.nativeSessionId, a?.wslPlanId, a?.wslLinuxPath]);
    let expected = identityOf(firstAgent);
    const owner = () => {
      signal?.throwIfAborted();
      const swarm = this.swarm(workspaceId), agent = swarm?.agents.find(a => a.id === context.agentId);
      if (!initial || !firstAgent || !swarm || !agent || swarm.createdAt !== context.swarmCreatedAt
        || (swarm.projectId ?? null) !== (context.projectId ?? null)
        || (useSwarmStore.getState().hydratedFor ?? null) !== (context.projectId ?? null)
        || swarm.rootPath !== initial.rootPath || agent.agentType !== firstAgent.agentType
        || identityOf(agent) !== expected || (this.launchEpoch.get(workspaceId) ?? 0) !== epoch
        || this.launching.has(agent.id) || this.stopping.has(agent.id)) {
        throw new Error('This saved agent changed. Open its history again. Your draft was kept.');
      }
      if (agent.wslPlanId) throw new Error('Saved Linux provider conversations cannot be verified here. Prepare a fresh reviewed WSL launch.');
      return { swarm, agent };
    };
    let current = owner();
    if (current.swarm.historyCold) {
      if (!await useSwarmStore.getState().ensureHistoryLoaded(workspaceId)) throw new Error('Saved agent details could not be loaded.');
      expected = identityOf(this.swarm(workspaceId)?.agents.find(a => a.id === context.agentId));
      current = owner();
    }
    let historyAgent = current.agent;
    if (!historyAgent.archiveId && !historyAgent.historyKey) {
      const sessionId = historyAgent.sessionId ?? historyAgent.lastSessionId;
      if (!sessionId) throw new Error('This saved agent has no verified terminal archive.');
      const result = await window.spalestudio.agentSessionHistory('forSession', { sessionId,
        provider: historyAgent.agentType, nativeSessionId: historyAgent.nativeSessionId, cwd: historyAgent.cwd,
        createdAfter: historyAgent.startedAt ?? historyAgent.createdAt,
        createdBefore: historyAgent.finishedAt ?? current.swarm.completedAt ?? historyAgent.lastActivityAt });
      owner();
      if (!result.ok || result.entry?.id !== selection.expectedArchiveId || result.entry.provider !== historyAgent.agentType
        || result.entry.sessionId !== sessionId) throw new Error('The displayed archive does not belong to this saved agent.');
      historyAgent = { ...historyAgent, archiveId: selection.expectedArchiveId };
    }
    const identity = await prepareSwarmHistory(current.swarm, historyAgent, true);
    owner();
    const history = await window.spalestudio.terminalContinuation(identity.historyKey, identity.archiveId);
    owner();
    if (history.latestArchiveId !== selection.expectedArchiveId || history.provider !== current.agent.agentType
      || history.historyBindingValid === false || (history.nativeSessionId && history.nativeSessionId !== selection.nativeSessionId)) {
      throw new Error('The saved conversation changed. Open its history again.');
    }
    const list = window.spalestudio.terminalList;
    if (!list) throw new Error('Native terminal identity is unavailable. Your draft was kept.');
    const terminals = await list();
    owner();
    if (terminals.some(t => t.isActive && ((!!t.archiveId && history.archiveIds.includes(t.archiveId))
      || ownsSwarmTerminal(workspaceId, current.agent, t)))) {
      throw new Error('This conversation already has a live terminal. Stop it before reconnecting its saved history.');
    }
    const connected = await window.spalestudio.terminalContinuationReconnect({ historyKey: identity.historyKey,
      expectedArchiveId: selection.expectedArchiveId, provider: current.agent.agentType, nativeSessionId: selection.nativeSessionId });
    owner();
    if (connected.latestArchiveId !== selection.expectedArchiveId || connected.historyBindingValid === false
      || connected.provider !== current.agent.agentType || connected.nativeSessionId !== selection.nativeSessionId
      || connected.resumeStatus !== 'verified') throw new Error('The selected conversation could not be verified. Your history and draft were kept.');
    useSwarmStore.getState().updateAgent(workspaceId, context.agentId, { ...identity,
      archiveId: connected.latestArchiveId, nativeSessionId: connected.nativeSessionId });
    const saved = this.swarm(workspaceId);
    if (saved) await saveSwarm(saved);
  }

  async resumeTerminalForOperator(context: SwarmTerminalOperatorContext, signal?: AbortSignal, displayedSource?: TerminalSession): Promise<TerminalSession> {
    const workspaceId = context.workspaceId;
    const original = this.swarm(workspaceId);
    const initialAgent = original?.agents.find(a => a.id === context.agentId);
    const epoch = this.launchEpoch.get(workspaceId) ?? 0;
    const identityOf = (a: SwarmAgent | undefined) => JSON.stringify([a?.sessionId, a?.archiveId, a?.historyKey, a?.historyOwner, a?.cwd, a?.nativeSessionId, a?.wslPlanId, a?.wslLinuxPath]);
    let expectedIdentity = identityOf(initialAgent), preparing = true;
    const owner = () => {
      signal?.throwIfAborted();
      const swarm = this.swarm(workspaceId);
      const agent = swarm?.agents.find(a => a.id === context.agentId);
      if (!original || !initialAgent || !swarm || !agent || swarm.createdAt !== context.swarmCreatedAt
        || (swarm.projectId ?? null) !== (context.projectId ?? null)
        || (useSwarmStore.getState().hydratedFor ?? null) !== (context.projectId ?? null) || swarm.rootPath !== original.rootPath
        || agent.agentType !== initialAgent.agentType || (preparing && identityOf(agent) !== expectedIdentity)
        || (this.launchEpoch.get(workspaceId) ?? 0) !== epoch
        || this.stopping.has(agent.id)) throw new Error('This saved agent changed. Your draft was kept.');
      return { swarm, agent };
    };
    let current = owner();
    if (current.swarm.historyCold) {
      if (!await useSwarmStore.getState().ensureHistoryLoaded(workspaceId)) throw new Error('Saved agent details could not be loaded. Your draft was kept.');
      expectedIdentity = identityOf(this.swarm(workspaceId)?.agents.find(a => a.id === context.agentId));
      current = owner();
    }
    const owned = () => {
      const { agent } = owner();
      return useTerminalStore.getState().sessions.find(t => t.isActive && ownsSwarmTerminal(workspaceId, agent, t));
    };
    const live = owned();
    if (live) return live;
    if (current.agent.wslPlanId) throw new Error('This WSL agent has no verified live terminal. Prepare a fresh reviewed WSL launch; your draft was kept.');
    if (this.launching.has(context.agentId)) throw new Error('This agent is already starting. Wait for its terminal, then send again.');
    if (current.agent.sessionId) {
      const list = window.spalestudio.terminalList;
      if (!list) throw new Error('Native terminal identity is unavailable. Your draft was kept.');
      const native = await list();
      owner();
      if (native.some(t => t.id === current.agent.sessionId && t.isActive)) throw new Error('This agent already has a terminal. Open it before sending.');
    }
    let historyAgent = current.agent;
    if (!historyAgent.archiveId && !historyAgent.historyKey && displayedSource?.archiveId) {
      const sessionId = historyAgent.sessionId ?? historyAgent.lastSessionId;
      if (!sessionId || displayedSource.cliId !== historyAgent.agentType) throw new Error('This saved agent has no verified terminal identity. Your draft was kept.');
      const result = await window.spalestudio.agentSessionHistory('forSession', { sessionId,
        provider: historyAgent.agentType, nativeSessionId: historyAgent.nativeSessionId, cwd: historyAgent.cwd,
        createdAfter: historyAgent.startedAt ?? historyAgent.createdAt,
        createdBefore: historyAgent.finishedAt ?? current.swarm.completedAt ?? historyAgent.lastActivityAt });
      owner();
      const entry = result.entry;
      if (!result.ok || !entry || entry.provider !== historyAgent.agentType || entry.sessionId !== sessionId
        || (entry.id !== displayedSource.archiveId && !displayedSource.historyArchiveIds?.includes(entry.id))) {
        throw new Error('The displayed history could not be verified for this saved agent. Your draft was kept.');
      }
      historyAgent = { ...historyAgent, historyKey: displayedSource.historyKey, archiveId: displayedSource.archiveId, historyOwner: undefined };
    }
    const identity = await prepareSwarmHistory(current.swarm, historyAgent, true);
    owner();
    const cli = getAgentCli(current.agent.agentType);
    let verified: Awaited<ReturnType<typeof resolveSwarmHistory>> | undefined;
    try {
      verified = await resolveSwarmHistory({ historyKey: identity.historyKey, archiveId: identity.archiveId,
        provider: current.agent.agentType, canResume: cli?.resumeStrategy === 'native-id' && !!cli.resumeTemplate,
        knownNativeSessionId: current.agent.nativeSessionId });
    } catch {
      verified = undefined;
    }
    owner();
    const continues = !!verified?.nativeId && verified.history.historyBindingValid !== false;
    preparing = false;
    useSwarmStore.getState().updateAgent(workspaceId, context.agentId, { ...identity, archiveId: verified?.history.latestArchiveId ?? identity.archiveId });
    await this.launchAgents(workspaceId, [context.agentId], { resumeSessions: true, preserveMailbox: true,
      operatorOnly: true, operatorSignal: signal, spawningText: continues ? 'Resuming conversation...' : 'Starting a new conversation...' });
    const resumed = owned();
    if (!resumed?.archiveId) throw new Error(owner().agent.errorMessage || 'The agent did not become ready. Your draft was kept.');
    return resumed;
  }

  startedOnNewLine(sessionId: string, archiveId?: string, historyKey?: string): boolean {
    const proof = this.freshLines.get(sessionId);
    if (!proof || !archiveId || historyKey !== proof.historyKey) return false;
    const swarm = this.swarm(proof.workspaceId);
    const agent = this.agent(proof.workspaceId, proof.agentId);
    const terminal = useTerminalStore.getState().sessions.find(t => t.id === sessionId);
    if (!swarm || swarm.createdAt !== proof.createdAt || (swarm.projectId ?? null) !== proof.projectId
      || !agent || agent.historyKey !== proof.historyKey || !terminal
      || terminal.archiveId !== archiveId || !ownsSwarmTerminal(proof.workspaceId, agent, terminal)) return false;
    if (proof.archiveId && proof.archiveId !== archiveId) return false;
    proof.archiveId = archiveId;
    return true;
  }

  async resumeMission(workspaceId: string, agentIds: string[], options?:{signal?:AbortSignal}): Promise<void> {
    options?.signal?.throwIfAborted();
    const cold = this.swarm(workspaceId);
    if (!cold) return;
    if (cold.agents.some(a => agentIds.includes(a.id) && a.wslPlanId)) throw new Error('WSL mission resume requires a fresh reviewed launch. Existing terminals were kept.');
    if (cold.historyCold) {
      if (await useSwarmStore.getState().ensureHistoryLoaded(workspaceId) && this.ownsWatcher(cold)) {
        return this.resumeMission(workspaceId, agentIds, options);
      }
    }
    const s = this.swarm(workspaceId);
    if (!s) return;
    if (isCurrentMissionFinished(s)) {
      toast('info', 'This mission is already finished. Resume was not started. Send a new message for more work.');
      return;
    }
    this.halted.delete(workspaceId);
    this.watchOnly.delete(workspaceId);
    this.continueMission(workspaceId);
    this.attached.add(workspaceId);
    if (!this.clocks.has(workspaceId)) this.clocks.set(workspaceId, newBudgetClock(Date.now(), getBudgetMinutes() * 60_000));
    this.ensureWatchers(this.swarm(workspaceId)!);
    const scope = this.scopeOf(s);
    const epoch = this.launchEpoch.get(workspaceId) ?? 0;
    const canResume = () => !options?.signal?.aborted && !!this.swarm(workspaceId) && this.swarm(workspaceId)?.status !== 'completed'
      && !this.halted.has(workspaceId) && (this.launchEpoch.get(workspaceId) ?? 0) === epoch;
    const wanted = new Set(agentIds);
    const missing: string[] = [];
    for (const a of s.agents.filter((a) => wanted.has(a.id))) {
      if (!canResume()) return;
      if (!a.sessionId) { missing.push(a.id); continue; }
      const gone = await this.cliGone(a);
      if (!canResume()) return;
      if (gone) {
        await this.stopAll(workspaceId, { agentIds: new Set([a.id]), mode: 'hard', reason: 'resume-exited-cli', activityText: 'Resuming interrupted task' });
        missing.push(a.id);
        continue;
      }
      if (a.status === 'running' || a.status === 'spawning') continue;
      const task = s.tasks.find((t) => t.id === a.currentTaskId);
      const instruction = task
        ? buildSwarmTaskCatchUpNudge({ agentLabel: a.label, role: a.role, swarmScopeId: scope, rootPath: s.rootPath, taskId: task.id, taskTitle: task.title, ...this.skillsOf(s) })
        : buildSwarmResumeCatchUpNudge({ agentLabel: a.label, role: a.role, swarmScopeId: scope, rootPath: s.rootPath, inboxInjected: hookInjectsInbox(a.agentType), ...this.skillsOf(s) });
      const result = await this.typeAtAgent(a, instruction, true);
      if (!canResume()) return;
      if (result === 'held') this.queueHeldPaste(workspaceId, a.id, instruction, undefined, true);
      else if (result === 'written') {
        this.monitor?.reportStatusBySession(a.sessionId, 'running');
        useSwarmStore.getState().setAgentStatus(workspaceId, a.id, 'running');
      } else {
        toast('warning', `${a.label}: the CLI could not be verified. Resume was not sent; check its terminal.`);
      }
    }
    if (missing.length > 0 && canResume()) await this.launchAgents(workspaceId, missing, {
      resumeSessions: true,
      operatorSignal: options?.signal,
      promptFor: (a) => this.resumePromptFor(workspaceId, a),
    });
  }

  async reengage(workspaceId: string, agentIds: string[], opts?: { resumeSessions?: boolean; newWork?: boolean }): Promise<void> {
    if (this.swarm(workspaceId)?.agents.some(a => agentIds.includes(a.id) && a.wslPlanId)) throw new Error('WSL restart requires a fresh reviewed launch. Existing terminals were kept.');
    if (!opts?.newWork && opts?.resumeSessions !== false) return this.resumeMission(workspaceId, agentIds);
    const s = this.swarm(workspaceId);
    if (!s) return;
    const store = useSwarmStore.getState();
    for (const id of agentIds) {
      const a = this.agent(workspaceId, id);
      if (!a) continue;
      if (a.status === 'standby' && !a.sessionId) continue;
      if (a.sessionId) {
        this.monitor?.unregisterAgent(a.sessionId);
        this.closeAgentTerminal(a, 'reengage');
        useTerminalStore.getState().removeSession(a.sessionId);
      }
      store.updateAgent(workspaceId, id, { status: 'idle', lastSessionId: a.sessionId ?? a.lastSessionId, sessionId: undefined, pid: undefined });
    }
    store.upsertSwarm({ ...this.swarm(workspaceId)!, status: 'idle', completedAt: undefined });
    this.policy.set(workspaceId, newPolicy());
    { const s0 = this.swarm(workspaceId); if (s0) void wakeBudget.start(workspaceId, this.scopeOf(s0)); }
    this.clocks.delete(workspaceId);
    await this.launchAgents(workspaceId, agentIds, { resumeSessions: opts?.resumeSessions });
  }

  resumableCount(workspaceId: string, agentIds: string[]): number {
    let n = 0;
    for (const id of agentIds) {
      const a = this.agent(workspaceId, id);
      const cli = a && getAgentCli(a.agentType);
      if (a && !a.wslPlanId && cli?.resumeStrategy === 'native-id' && cli.resumeTemplate && (a.nativeSessionId || (a.lastSessionId && this.nativeIds.has(a.lastSessionId)))) n += 1;
    }
    return n;
  }


  async addAgent(workspaceId: string, cfg: AddedAgentConfig, options?:{signal?:AbortSignal}): Promise<string | null> {
    options?.signal?.throwIfAborted();
    const s = this.swarm(workspaceId);
    if (!s || this.addingAgents.has(workspaceId)) return null;
    if (s.historyCold) {
      if (await useSwarmStore.getState().ensureHistoryLoaded(workspaceId) && this.ownsWatcher(s)) return this.addAgent(workspaceId, cfg, options);
      return null;
    }
    const maximum = useResourceStore.getState().snapshot?.settings.maxLogicalAgents ?? 100;
    if (s.agents.length >= maximum) { toast('warning', 'This swarm reached the logical agent limit in Performance settings.'); return null; }
    this.addingAgents.add(workspaceId);
    let added: string | null = null;
    let boardBefore: string | null = null;
    let boardAfter: string | null = null;
    let boardPath: string | null = null;
    const epoch = this.launchEpoch.get(workspaceId) ?? 0;
    const current = () => !options?.signal?.aborted && this.ownsWatcher(s) && (this.launchEpoch.get(workspaceId) ?? 0) === epoch;
    try {
      if (!getAgentCli(cfg.agentType)) throw new Error('Choose an available agent CLI.');
      const resolved = addedAgentConfig({ ...cfg, label: cfg.label && safeAgentLabel(cfg.label) }, s.agents);
      const now = Date.now();
      const agent: SwarmAgent = { ...resolved, id: newAgentId(), workspaceId, status: 'idle', paneId: newPaneId(),
        createdAt: now, lastActivityAt: now, swarmScopeId: this.scopeOf(s), cwd: s.rootPath };
      const agents = [...s.agents, agent];
      await syncSwarmMailboxAgents(s.rootPath, this.scopeOf(s), agents);
      if (!current()) throw new Error('Agent startup was cancelled because the swarm changed.');
      const path = swarmPaths(s.rootPath, this.scopeOf(s)).board;
      const board = await readFile(path);
      if (!current()) throw new Error('Agent startup was cancelled because the swarm changed.');
      if (board === null) throw new Error('The swarm board could not be read.');
      boardPath = path; boardBefore = board; boardAfter = appendAgentBoardSection(board, agent);
      await writeFile(path, boardAfter);
      if (!current()) throw new Error('Agent startup was cancelled because the swarm changed.');
      useSwarmStore.getState().addAgent(workspaceId, agent);
      added = agent.id;
      this.mail.get(workspaceId)?.updateAgents(agents.map((a) => a.label));
      this.continueMission(workspaceId);
      await this.launchAgents(workspaceId, [agent.id], { fresh: true, preserveMailbox: true, operatorSignal:options?.signal });
      const started = this.agent(workspaceId, agent.id);
      if (!current() || !started) throw new Error('Agent startup was cancelled because the swarm changed.');
      if (!started.sessionId || started.status === 'error' || started.status === 'done') {
        throw new Error(started.errorMessage || started.activityText || 'The CLI did not start.');
      }
      try {
        await this.sendOperatorMessage(workspaceId, '@all', `**Agent added to swarm: ${agent.label}**\nRole: ${agent.role}. ${agent.roleBrief ?? ''}`);
      } catch (error) {
        console.warn('[swarm] agent started but roster announcement failed', error);
      }
      return agent.id;
    } catch (error) {
      if (added && options?.signal?.aborted && this.agent(workspaceId,added)?.sessionId) throw error;
      const latest = this.swarm(workspaceId);
      if (latest?.createdAt === s.createdAt && latest?.rootPath === s.rootPath && latest?.projectId === s.projectId) {
        if (added) useSwarmStore.getState().removeAgent(workspaceId, added);
        const remaining = this.swarm(workspaceId)?.agents ?? [];
        this.mail.get(workspaceId)?.updateAgents(remaining.map(a => a.label));
        try {
          await syncSwarmMailboxAgents(s.rootPath, this.scopeOf(s), remaining);
          if (boardPath && boardAfter !== null && boardBefore !== null && await readFile(boardPath) === boardAfter) {
            await writeFile(boardPath, boardBefore);
          }
        } catch (cleanupError) {
          console.warn('[swarm] failed-agent metadata cleanup failed', cleanupError);
        }
      }
      throw error;
    } finally { this.addingAgents.delete(workspaceId); }
  }

  updateAgent(workspaceId: string, agentId: string, patch: Partial<Pick<SwarmAgent, 'autoApprove' | 'launchMode' | 'approvalMode' | 'role' | 'agentType' | 'label' | 'model' | 'effort' | 'roleBrief'>>): void {
    const before = this.agent(workspaceId, agentId);
    if (patch.role !== undefined) {
      if (before && patch.role !== before.role) requestWorkflowRoleReview(workspaceId, agentId, patch.role);
      const { role: _role, ...settings } = patch; patch = settings;
      if (!Object.keys(patch).length) return;
    }
    if (patch.label !== undefined) {
      const { label, ...settings } = patch;
      const safe = safeAgentLabel(label);
      const others = new Set(this.swarm(workspaceId)?.agents.filter((a) => a.id !== agentId).map((a) => key(a.label)));
      patch = safe ? { ...settings, label: freeAgentLabel(safe, others) } : settings;
      if (!Object.keys(patch).length) return;
    }
    const cliChanges = !!before && !!patch.agentType && patch.agentType !== before.agentType;
    useSwarmStore.getState().updateAgent(workspaceId, agentId, cliChanges ? { ...patch, nativeSessionId: undefined } : patch);
    const s = this.swarm(workspaceId);
    if (s && (patch.label || patch.role)) void syncSwarmMailboxAgents(s.rootPath, this.scopeOf(s), s.agents).catch(() => {});
    const wasLive = !!before && !!before.sessionId && before.status !== 'done' && before.status !== 'error';
    if (cliChanges && wasLive) void this.swapAgentCli(workspaceId, agentId);
  }

  async restartForPermissionMode(workspaceId: string, agentIds: string[]): Promise<void> {
    const ids = agentIds.filter((id) => !this.agent(workspaceId, id)?.wslPlanId);
    if (!ids.length) return;
    await this.stopAll(workspaceId, { agentIds: new Set(ids), mode: 'hard', preserveProgress: true, reason: 'permission-mode', activityText: 'Switching permissions' });
    await this.launchAgents(workspaceId, ids, { resumeSessions: true, preserveMailbox: true, interactive: true, spawningText: 'Resuming saved session...', promptFor: (a) => this.resumePromptFor(workspaceId, a) });
  }

  private resumePromptFor(workspaceId: string, a: SwarmAgent): string {
    const s = this.swarm(workspaceId)!;
    const swarmScopeId = this.scopeOf(s);
    const task = s.tasks.find((t) => t.id === a.currentTaskId);
    return task
      ? buildSwarmTaskPrompt({ rootPath: s.rootPath, agentLabel: a.label, role: a.role, taskId: task.id, taskTitle: task.title, swarmScopeId, ...this.skillsOf(s) })
      : buildSwarmResumePrompt({ rootPath: s.rootPath, agentLabel: a.label, role: a.role, fromLabel: OPERATOR_LABEL, swarmScopeId, ...this.skillsOf(s) });
  }

  private async swapAgentCli(workspaceId: string, agentId: string): Promise<void> {
    const a = this.agent(workspaceId, agentId);
    swarmDebug('cli-swap', { label: a?.label, to: a?.agentType }, workspaceId);
    await this.stopAgent(workspaceId, agentId, 'hard');
    await this.launchAgents(workspaceId, [agentId], { fresh: false, resumeSessions: false });
  }

  removeAgent(workspaceId: string, agentId: string): void {
    const a = this.agent(workspaceId, agentId);
    if (!a) return;
    this.launchAborts.get(agentId)?.abort();
    this.launchAborts.delete(agentId);
    this.launching.delete(agentId);
    if (a.sessionId) {
      this.monitor?.unregisterAgent(a.sessionId);
      this.closeAgentTerminal(a, 'remove-agent');
      useTerminalStore.getState().removeSession(a.sessionId);
    }
    useSwarmStore.getState().removeAgent(workspaceId, agentId);
    const s = this.swarm(workspaceId);
    if (s) {
      void syncSwarmMailboxAgents(s.rootPath, this.scopeOf(s), s.agents).catch(() => {});
      this.mail.get(workspaceId)?.updateAgents(s.agents.map((x) => x.label));
      if (a.branch) void this.dropCopy(s.rootPath, a.label, a.branch);
    }
  }

  private async dropCopy(rootPath: string, label: string, branch: NonNullable<SwarmAgent['branch']>): Promise<void> {
    const out: { ok: boolean; removed?: boolean; reason?: string; error?: string } | undefined = await window.spalestudio.swarmBranchRemove?.(rootPath, branch.path, branch.name, branch.base).catch((e: unknown) => ({ ok: false, error: String(e) }));
    if (out && !out.removed) toast('info', `${label}'s copy was kept${out.reason ? ` because ${out.reason}` : ''}. It is in ${branch.path} on ${branch.name}.`);
  }

  private serialBranches<T>(workspaceId: string, job: () => Promise<T>): Promise<T> {
    const before = this.branchQueue.get(workspaceId) ?? Promise.resolve();
    const next = before.catch(() => undefined).then(job);
    this.branchQueue.set(workspaceId, next);
    void next.finally(() => { if (this.branchQueue.get(workspaceId) === next) this.branchQueue.delete(workspaceId); }).catch(() => undefined);
    return next;
  }

  private async ownBranchFor(workspaceId: string, a: SwarmAgent, resuming: boolean): Promise<SwarmAgent> {
    const s = this.swarm(workspaceId);
    const api = window.spalestudio;
    if (!s || !api.swarmBranchPrepare) return a;
    const wanted = writesOnOwnBranch(s, a);
    if (a.branch) {
      const listed = await api.swarmBranchList?.(s.rootPath, [{ branch: a.branch.name }]).catch(() => null);
      if (!listed?.ok || listed.branches?.[0]?.exists) return a;
      useSwarmStore.getState().updateAgent(workspaceId, a.id, { branch: undefined });
      this.postLifecycleLine(workspaceId, 'status', wanted
        ? `**${a.label}'s branch \`${a.branch.name}\` is gone**, so it starts in a new copy.`
        : `**${a.label}'s branch \`${a.branch.name}\` is gone**, so it works in the project folder.`);
      if (!wanted) return this.agent(workspaceId, a.id) ?? { ...a, branch: undefined };
    } else if (!wanted || (resuming && a.nativeSessionId)) {
      return a;
    }
    const made: SwarmBranchPrepared = await api.swarmBranchPrepare(s.rootPath, a.label).catch((e: unknown) => ({ ok: false, error: String(e) }));
    if (!made.ok || !made.branch || !made.path || !made.cwd || !made.base) {
      if (!this.sharedNoted.has(a.id)) {
        this.sharedNoted.add(a.id);
        this.postLifecycleLine(workspaceId, 'status', sharedFolderLine(a.label, made.error ?? 'no copy could be made'));
      }
      return this.agent(workspaceId, a.id) ?? a;
    }
    const branch = { name: made.branch, path: made.path, cwd: made.cwd, base: made.base };
    useSwarmStore.getState().updateAgent(workspaceId, a.id, { branch });
    if (a.agentType === 'claude' || a.agentType === 'codex' || a.agentType === 'gemini') {
      await api.cliTrustFolder?.(a.agentType, branch.cwd).catch(() => undefined);
    }
    const saved = this.swarm(workspaceId);
    if (saved) await saveSwarm(saved).catch(() => undefined);
    return this.agent(workspaceId, a.id) ?? { ...a, branch };
  }

  private mergerOf(s: SwarmRecord): SwarmAgent | undefined {
    return s.agents.find((x) => mergesBranches(s, x));
  }

  private async mailAgent(workspaceId: string, target: SwarmAgent, body: string): Promise<void> {
    const s = this.swarm(workspaceId);
    if (!s) return;
    try {
      await sendSwarmMail({ rootPath: s.rootPath, scopeId: this.scopeOf(s), targets: [target.label], from: SYSTEM_LABEL, type: 'message', body });
    } catch (error) {
      console.warn('[swarm] branch mail could not be sent', error);
      return;
    }
    if (!this.ownsWatcher(s) || this.halted.has(workspaceId) || this.watchOnly.has(workspaceId)) return;
    const live = this.agent(workspaceId, target.id);
    if (!live || this.launching.has(live.id) || this.stopping.has(live.id) || live.status === 'running' || live.status === 'spawning') return;
    if (live.sessionId) await this.wakeAgent(workspaceId, live, this.mailWakeText(live, SYSTEM_LABEL), false);
  }

  private async onMergeRequest(r: { agent: string; from: string; fromArchiveId: string }): Promise<void> {
    for (const s of Object.values(useSwarmStore.getState().swarms)) {
      const asker = s.agents.find((x) => x.sessionId === r.from);
      if (!asker) continue;
      if (asker.archiveId && r.fromArchiveId && asker.archiveId !== r.fromArchiveId) return;
      const reply = (body: string) => this.mailAgent(s.workspaceId, asker, body);
      if (!usesBranches(s)) return void await reply('**Nothing was merged:** in this swarm every agent works in the project folder, so there are no branches to merge.');
      if (!mergesBranches(s, asker)) return void await reply(`**Nothing was merged:** merging is the job of ${this.mergerOf(s)?.label ?? 'the Coordinator'}. Tell them the work is ready.`);
      const target = agentNamed(s, r.agent);
      if (!target?.branch) {
        return void await reply(`**Nothing was merged:** ${target ? `${target.label} works in the project folder, not on a branch of its own` : `no agent in this swarm is called "${r.agent}"`}.`);
      }
      await this.mergeAgentBranch(s.workspaceId, target.id, asker.label);
      return;
    }
  }

  async mergeAgentBranch(workspaceId: string, agentId: string, by: string = OPERATOR_LABEL): Promise<SwarmBranchOutcome | null> {
    return this.serialBranches(workspaceId, async () => {
      const s = this.swarm(workspaceId);
      const a = this.agent(workspaceId, agentId);
      const run = window.spalestudio.swarmBranchMerge;
      if (!s || !a?.branch || !run) return null;
      const check = (s.checkCommand ?? '').trim();
      this.postLifecycleLine(workspaceId, 'status', `Merging ${a.label}'s branch \`${a.branch.name}\` into \`${INTEGRATION_BRANCH}\`${check ? ' and running the checks' : ''}…`);
      const out: SwarmBranchOutcome = await run(s.rootPath, a.branch.name, a.label, check).catch((e: unknown) => ({ ok: false, error: String(e) }));
      const fresh = this.swarm(workspaceId);
      if (fresh) {
        useSwarmStore.getState().patchSwarm(workspaceId, { merges: keepMerge(fresh.merges, {
          id: newMailId(), branch: a.branch.name, agentLabel: a.label, by, at: Date.now(), state: mergeState(out),
          commit: out.commit, files: out.files, message: out.message ?? out.error,
        }) });
      }
      const report = mergeReport(a.label, a.branch.name, out);
      this.postLifecycleLine(workspaceId, 'status', report.line);
      const told = by === OPERATOR_LABEL ? (fresh && this.mergerOf(fresh)) : fresh?.agents.find((x) => x.label === by);
      if (told) await this.mailAgent(workspaceId, told, by === OPERATOR_LABEL ? `The Operator merged ${a.label}'s work from the Git tab. ${report.mail}` : report.mail);
      return out;
    });
  }

  async takeOverMergedWork(workspaceId: string): Promise<SwarmBranchOutcome | null> {
    return this.serialBranches(workspaceId, async () => {
      const s = this.swarm(workspaceId);
      const run = window.spalestudio.swarmBranchTakeOver;
      if (!s || !run) return null;
      const out: SwarmBranchOutcome = await run(s.rootPath).catch((e: unknown) => ({ ok: false, error: String(e) }));
      if (out.ok && out.state === 'taken') {
        this.postLifecycleLine(workspaceId, 'status', `**The merged work is now on ${out.branch}.**`);
        const merger = this.mergerOf(s);
        if (merger) await this.mailAgent(workspaceId, merger, `The Operator took the merged work over onto their branch ${out.branch}. New merges start from there.`);
      }
      return out;
    });
  }

  async undoMerge(workspaceId: string, mergeId: string): Promise<SwarmBranchOutcome | null> {
    return this.serialBranches(workspaceId, async () => {
      const s = this.swarm(workspaceId);
      const m = s?.merges?.find((x) => x.id === mergeId);
      const run = window.spalestudio.swarmBranchUndo;
      if (!s || !m?.commit || m.state !== 'merged' || !run) return null;
      const out: SwarmBranchOutcome = await run(s.rootPath, m.commit, (s.checkCommand ?? '').trim()).catch((e: unknown) => ({ ok: false, error: String(e) }));
      if (out.ok && out.state === 'undone') {
        const fresh = this.swarm(workspaceId);
        if (fresh) useSwarmStore.getState().patchSwarm(workspaceId, { merges: (fresh.merges ?? []).map((x) => (x.id === mergeId ? { ...x, state: 'undone' as const } : x)) });
        this.postLifecycleLine(workspaceId, 'status', `**The Operator took ${m.agentLabel}'s merged work out of \`${INTEGRATION_BRANCH}\` again.**`);
        const merger = this.mergerOf(s);
        if (merger) await this.mailAgent(workspaceId, merger, `The Operator took ${m.agentLabel}'s merged work (\`${m.branch}\`) out of \`${INTEGRATION_BRANCH}\`. Do not merge it again unless the Operator asks.`);
      }
      return out;
    });
  }

  setOwnBranches(workspaceId: string, on: boolean): void {
    const s = this.swarm(workspaceId);
    if (!s || !!s.ownBranches === on) return;
    useSwarmStore.getState().patchSwarm(workspaceId, { ownBranches: on });
    this.postLifecycleLine(workspaceId, 'status', on
      ? 'Builders started from now on work in their own copy, on their own branch. The ones running now stay in the project folder until they are started again.'
      : 'Builders without a copy work in the project folder from now on. Those that have one keep it, and their branches can still be merged.');
    const merger = this.mergerOf(s);
    const fresh = this.swarm(workspaceId);
    if (on && merger && fresh) void this.mailAgent(workspaceId, merger, branchBrief(fresh, merger));
  }

  setCheckCommand(workspaceId: string, command: string): void {
    const s = this.swarm(workspaceId);
    const next = command.trim().slice(0, 2000);
    if (!s || (s.checkCommand ?? '') === next) return;
    useSwarmStore.getState().patchSwarm(workspaceId, { checkCommand: next || undefined });
  }


  private closeAgentTerminal(a: SwarmAgent, reason: string): void {
    if (!a.sessionId) return;
    try {
      void Promise.resolve(window.spalestudio.terminalClose(a.sessionId, { report: true }))
        .then(report => { const o = stopOutcomeOf(a.agentType, report); this.reportStop('hard', reason, o ? [o] : []); })
        .catch(() => { });
    } catch { }
  }

  private async closeReplacedTerminal(workspaceId: string, a: SwarmAgent): Promise<boolean> {
    const previous = useTerminalStore.getState().sessions.find(t => ownsSwarmTerminal(workspaceId, a, t, 'launch'));
    if (!previous) return true;
    let outcome: StopTerminalOutcome | undefined;
    const stopped = await stopSwarmAgent(previous.id, previous.pid ?? a.pid, 'hard', undefined, report => { outcome = stopOutcomeOf(a.agentType, report); });
    swarmDebug('stop', { label: a.label, mode: 'hard', reason: 'relaunch', success: stopped, leftover: previous.runtimeState ?? 'live' }, workspaceId);
    if (!stopped) return false;
    this.monitor?.unregisterAgent(previous.id);
    useTerminalStore.getState().removeStoppedSessions([previous]);
    this.reportStop('hard', 'relaunch', outcome ? [outcome] : []);
    return true;
  }

  private reportStop(mode: 'graceful' | 'hard', reason: string | undefined, outcomes: StopTerminalOutcome[]): void {
    if (!outcomes.some(o => o.survivors > 0)) return;
    try { reportSwarmStopSurvivors({ mode, reason, outcomes }); } catch (error) { console.warn('[swarm] stop report failed', error); }
  }

  async stopAgent(workspaceId: string, agentId: string, mode: 'graceful' | 'hard' = 'graceful'): Promise<void> {
    await this.stopAll(workspaceId, { agentIds: new Set([agentId]), mode, activityText: 'You stopped this agent', reason: 'agent-stop' });
  }

  async stopAll(workspaceId: string, opts: StopOptions): Promise<void> {
    const s = this.swarm(workspaceId);
    if (!s) return;
    const store = useSwarmStore.getState();
    const targets = s.agents.filter((a) => !opts.agentIds || opts.agentIds.has(a.id));
    cancelSwarmTerminalInputs({ workspaceId, swarmCreatedAt: s.createdAt, projectId: s.projectId }, targets.map(a => a.id));
    const stoppedSessions = new Set(targets.map(a => a.sessionId));
    for (const [key, pending] of this.residentDeliveryIntents ?? []) {
      if (pending.workspaceId !== workspaceId || !stoppedSessions.has(pending.sessionId)) continue;
      this.residentDeliveryIntents.delete(key);
      pending.unsubscribe?.();
      void cancelTerminalExecutionIntent(pending.sessionId, pending.intent).catch(() => {});
    }
    const text = opts.activityText ?? 'Stopped';
    if (opts.haltWorkspace) {
      this.halted.add(workspaceId);
      this.continuedAt.delete(workspaceId);
      this.launchEpoch.set(workspaceId, (this.launchEpoch.get(workspaceId) ?? 0) + 1);
      this.dropWatchers(workspaceId, false);
      this.heldPastes.delete(workspaceId);
    }
    const launching = new Set(targets.filter(a => this.launching.has(a.id)).map(a => a.id));
    const live = useTerminalStore.getState().sessions;
    const owned = new Map(targets.flatMap(a => { const terminal = live.find(t => ownsSwarmTerminal(workspaceId, a, t)); return terminal ? [[a.id, terminal] as const] : []; }));
    const leftover = new Map(targets.flatMap(a => {
      if (owned.has(a.id)) return [];
      const terminal = live.find(t => ownsSwarmTerminal(workspaceId, a, t, 'launch'));
      return terminal ? [[a.id, terminal] as const] : [];
    }));
    for (const a of targets) {
      this.yieldCheckpoints.delete(a.id);
      this.wakeAborts.get(a.id)?.abort();
      this.stopping.add(a.id);
      this.launchAborts.get(a.id)?.abort();
      this.launchAborts.delete(a.id);
      this.launching.delete(a.id);
    }
    if (targets.some(a => a.sessionId && !owned.has(a.id) && !leftover.has(a.id)) && (this.attached.has(workspaceId) || this.watchOnly.has(workspaceId))) {
      const native = await this.readLiveTerminals();
      for (const a of targets) {
        const terminal = native.find(t => ownsSwarmTerminal(workspaceId, a, t));
        if (terminal) { owned.set(a.id, terminal); leftover.delete(a.id); continue; }
        const rest = owned.has(a.id) || leftover.has(a.id) ? undefined : native.find(t => ownsSwarmTerminal(workspaceId, a, t, 'launch'));
        if (rest) leftover.set(a.id, rest);
      }
    }
    const detach = () => {
      this.attached.delete(workspaceId); this.activeView.delete(workspaceId); this.policy.delete(workspaceId);
      void wakeBudget.drop(workspaceId, this.scopeOf(s));
      this.clocks.delete(workspaceId); this.watchOnly.delete(workspaceId);
    };
    if (opts.preserveProgress && s.historyCold && !owned.size && !leftover.size && !launching.size) {
      for (const a of targets) this.stopping.delete(a.id);
      detach();
      return;
    }
    const patches = new Map<string, Partial<SwarmAgent>>();
    const failures = new Map<string, Partial<SwarmAgent>>();
    const stoppedAgentIds = new Set<string>();
    const stopReports = new Map<string, StopTerminalOutcome>();
    const collect = (a: SwarmAgent) => (report: TerminalStopReport) => { const o = stopOutcomeOf(a.agentType, report); if (o) stopReports.set(a.id, o); };
    let stopFailed = false;
    const asksFirst = (a: SwarmAgent) => opts.mode === 'graceful' && a.status !== 'idle' && a.status !== 'done' && a.status !== 'error';
    await Promise.all(targets.map(async (a) => {
      const terminal = owned.get(a.id);
      const rest = terminal ? undefined : leftover.get(a.id);
      const patch: Partial<SwarmAgent> = {
        status: opts.preserveProgress ? a.status : 'done', activityText: text,
        lastSessionId: a.sessionId ?? a.lastSessionId, sessionId: undefined, pid: undefined, scheduling: undefined,
        ...(!opts.preserveProgress ? { sessionSuspended: undefined } : terminal || launching.has(a.id) ? {
          sessionSuspended: { status: a.status, at: Date.now() },
          historyKey: terminal?.historyKey ?? a.historyKey, historyOwner: swarmHistoryOwner(s, a),
          archiveId: (terminal ? terminalArchiveId(terminal.id) : undefined) ?? terminal?.archiveId ?? a.archiveId,
        } : {}),
      };
      try {
        if (terminal) {
          const graceful = asksFirst(a);
          const stopped = await stopSwarmAgent(terminal.id, terminal.pid ?? a.pid, graceful ? 'graceful' : 'hard', undefined, collect(a));
          swarmDebug('stop', { label: a.label, mode: graceful ? 'graceful' : 'hard', reason: opts.reason, success: stopped }, workspaceId);
          if (!stopped) throw new Error('The terminal did not confirm that it stopped. Use Stop now.');
          stoppedAgentIds.add(a.id);
        } else if (rest) {
          const bare = rest.runtimeState === 'shell' || rest.runtimeState === 'ended';
          const graceful = !bare && asksFirst(a);
          const stopped = await stopSwarmAgent(rest.id, rest.pid ?? a.pid, graceful ? 'graceful' : 'hard', undefined, collect(a));
          swarmDebug('stop', { label: a.label, mode: graceful ? 'graceful' : 'hard', reason: opts.reason, success: stopped, leftover: rest.runtimeState ?? 'changed' }, workspaceId);
          if (!stopped) throw new Error('The terminal did not confirm that it stopped. Use Stop now.');
          stoppedAgentIds.add(a.id);
        }
        const finished = patch.status === 'done' || patch.status === 'error';
        patches.set(a.id, { ...patch, finishedAt: finished ? a.finishedAt ?? Date.now() : undefined });
      } catch (e) {
        stopFailed = true;
        failures.set(a.id, { errorMessage: String((e as Error)?.message ?? e), activityText: 'Could not stop this agent. Use Stop now.' });
        console.warn('[swarm] Failed to stop agent', { workspaceId, label: a.label, reason: opts.reason, error: e });
      }
    }));
    try {
      const retired = targets.flatMap(a => { const terminal = owned.get(a.id) ?? leftover.get(a.id); return stoppedAgentIds.has(a.id) && terminal ? [terminal] : []; });
      for (const terminal of retired) this.monitor?.unregisterAgent(terminal.id);
      if (retired.length) useTerminalStore.getState().removeStoppedSessions(retired);
      if (!s.historyCold) store.patchAgents(workspaceId, targets.flatMap(a => {
        const patch = patches.get(a.id) ?? failures.get(a.id);
        return patch ? [{ agentId: a.id, ...patch }] : [];
      }));
    } finally {
      for (const a of targets) this.stopping.delete(a.id);
    }
    this.reportStop(opts.mode, opts.reason, targets.flatMap(a => { const o = stopReports.get(a.id); return o ? [o] : []; }));
    if (stopFailed) {
      const error = 'Some Swarm terminals could not be stopped. Their sessions were kept, so Stop now can try again.';
      toast('error', error);
      throw new Error(error);
    }
    if (opts.haltWorkspace) {
      if (!opts.preserveProgress) void this.keepMemoryNow(workspaceId);
      this.dropWatchers(workspaceId);
      this.clocks.delete(workspaceId);
      this.halted.add(workspaceId);
      this.watchOnly.delete(workspaceId);
      void wakeBudget.drop(workspaceId, this.scopeOf(s));
      const scope = this.scopeOf(s);
      await teardownSwarmMailbox(s.rootPath, scope).catch((e) => console.warn('[swarm] teardown failed', e));
      if (opts.preserveProgress) {
        this.attached.delete(workspaceId);
        this.activeView.delete(workspaceId);
        this.policy.delete(workspaceId);
        let saved = this.swarm(workspaceId);
        if (saved?.historyCold) {
          if (!await store.ensureHistoryLoaded(workspaceId)) throw new Error('The stopped swarm history could not be loaded for saving.');
          store.patchAgents(workspaceId, Array.from(patches, ([agentId, patch]) => ({ agentId, ...patch })));
          saved = this.swarm(workspaceId);
        }
        if (saved) await saveSwarm(saved);
        return;
      }
      if (opts.destroySwarmState) {
        const gone = this.swarm(workspaceId);
        await useSwarmStore.getState().destroySwarm(workspaceId);
        for (const x of gone?.agents ?? []) if (gone && x.branch) void this.dropCopy(gone.rootPath, x.label, x.branch);
        this.policy.delete(workspaceId);
        this.attached.delete(workspaceId);
        this.memoryStarted.delete(workspaceId);
        for (const k of Array.from(this.memoryTaskState.keys())) {
          if (k.startsWith(`${workspaceId}:`)) this.memoryTaskState.delete(k);
        }
      } else {
        useSwarmStore.getState().markCompleted(workspaceId);
        const still = this.swarm(workspaceId);
        if (still && this.attached.has(workspaceId)) this.ensurePlanWatcher(still);
      }
    }
  }

  async destroySwarm(workspaceId: string): Promise<void> {
    await this.stopAll(workspaceId, { mode: 'hard', reason: 'destroy', activityText: 'Closed', haltWorkspace: true, destroySwarmState: true });
  }


  /** Types one command of the agents' own CLI at them, exactly as written: a line is only a command when "/" opens it,
   *  so nothing is put in front and nothing goes to the inbox. An agent that cannot take input now is reported, not queued. */
  async sendOperatorCommand(workspaceId: string, target: string, text: string): Promise<{ typed: SwarmAgent[]; missed: SwarmAgent[] }> {
    const s = this.swarm(workspaceId);
    const body = text.trim();
    const address = s && slashCommandName(body) ? resolveOperatorAddress(target, s.agents, useSubagentStore.getState().byParent) : null;
    if (!s || !address || address.kind !== 'roster') return { typed: [], missed: [] };
    const recipients = s.agents.filter((a) => address.labels.includes(a.label));
    this.watchOnly.delete(workspaceId);
    const typed: SwarmAgent[] = [];
    const missed: SwarmAgent[] = [];
    for (const a of recipients) {
      const r = !a.sessionId || this.yieldBusy.has(a.id) ? 'held' : await this.typeAtAgent(a, body, true);
      (r === 'written' ? typed : missed).push(a);
    }
    if (typed.length) {
      const id = `op-command-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      await useSwarmStore.getState().addMessage({
        id, workspaceId, fromAgentId: OPERATOR_LABEL, fromAgentLabel: OPERATOR_LABEL,
        toAgentId: target, toAgentLabel: target, content: body, timestamp: Date.now(), type: 'message', read: true,
      });
      useSwarmStore.getState().setMessageDelivery(workspaceId, id, typed.map((a) => ({ label: a.label, state: 'typed' as const })));
    }
    swarmDebug('send', { target, bytes: body.length, command: true, typed: typed.length, missed: missed.length }, workspaceId);
    return { typed, missed };
  }

  async sendOperatorMessage(workspaceId: string, target: string, text: string): Promise<SwarmDelivery[]> {
    const s = this.swarm(workspaceId);
    const body = text.trim();
    if (!s || !body) return [];
    this.watchOnly.delete(workspaceId);
    const address = resolveOperatorAddress(target, s.agents, useSubagentStore.getState().byParent);
    if (!address) return [];
    const forSub = address.kind === 'subagent' ? address.sub : null;
    const recipients = address.kind === 'subagent'
      ? s.agents.filter((a) => a.id === address.parent.id)
      : s.agents.filter((a) => address.labels.includes(a.label));
    if (recipients.length === 0) return [];
    this.continueMission(workspaceId);
    const wire = forSub ? subagentRelayBody(forSub.label, body) : body;
    const shown = address.kind === 'subagent' ? subagentDisplayLabel(address.parent.label, address.sub.label) : target;
    const scope = this.scopeOf(s);
    const id = await sendSwarmMail({ rootPath: s.rootPath, scopeId: scope, targets: recipients.map((a) => a.label), body: wire, from: OPERATOR_LABEL });
    const respawn: string[] = [];
    const starts: SwarmAgent[] = [];
    const delivery: SwarmDelivery[] = [];
    for (const a of recipients) {
      this.yieldCheckpoints.delete(a.id);
      if (!a.sessionId) {
        if(a.scheduling==='parked') {respawn.push(a.id);delivery.push({label:a.label,state:'respawned'});}
        else if (a.status === 'standby' && operatorStartsStandby(target, a.label)) { starts.push(a); delivery.push({ label: a.label, state: 'started' }); }
        else if (a.status === 'done' && isRespawnOnMailEnabled()) { respawn.push(a.id); delivery.push({ label: a.label, state: 'respawned' }); }
        else delivery.push({ label: a.label, state: 'inbox' });
        continue;
      }
      const operatorPrefix = forSub ? `[Operator -> ${a.label}, for your sub-agent ${forSub.label}]: ` : `[Operator -> ${a.label}]: `;
      const line = operatorPrefix + (forSub ? wire : body);
      const r = this.yieldBusy.has(a.id)?'held':await this.typeAtAgent(a, line, true, operatorPrefix);
      if (r === 'written') {
        this.monitor?.reportStatusBySession(a.sessionId, 'running');
        useSwarmStore.getState().setAgentStatus(workspaceId, a.id, 'running');
      }
      if (r === 'held') { this.queueHeldPaste(workspaceId, a.id, line, id, true, operatorPrefix); delivery.push({ label: a.label, state: 'held' }); }
      else if (r === 'skipped' && a.status === 'done' && isRespawnOnMailEnabled()) { respawn.push(a.id); delivery.push({ label: a.label, state: 'respawned' }); }
      else if (r === 'skipped') delivery.push({ label: a.label, state: 'inbox' });
      else if (a.status === 'running' || a.status === 'spawning') delivery.push({ label: a.label, state: 'busy' });
      else delivery.push({ label: a.label, state: 'typed' });
    }
    await useSwarmStore.getState().addMessage({
      id, workspaceId, fromAgentId: OPERATOR_LABEL, fromAgentLabel: OPERATOR_LABEL,
      toAgentId: target, toAgentLabel: shown, content: body, timestamp: Date.now(), type: 'message', read: true,
    });
    useSwarmStore.getState().setMessageDelivery(workspaceId, id, delivery);
    if (respawn.length > 0) void this.reengage(workspaceId, respawn, { resumeSessions: true, newWork: true });
    for (const a of starts) void this.startStandbyAgent(workspaceId, a, { fromLabel: OPERATOR_LABEL });
    swarmDebug('send', { target, bytes: body.length, delivery }, workspaceId);
    return delivery;
  }

  async retractOperatorMessage(workspaceId: string, id: string): Promise<string | null> {
    const s = this.swarm(workspaceId);
    const message = s?.messages.find((m) => m.id === id);
    if (!s || !message?.delivery?.every((d) => d.state === 'held' || d.state === 'inbox')) return null;
    const before = this.heldPastes.get(workspaceId) ?? [];
    const without = before.filter((h) => h.messageId !== id);
    if (without.length) this.heldPastes.set(workspaceId, without); else this.heldPastes.delete(workspaceId);
    const taken = await retractSwarmMail(s.rootPath, this.scopeOf(s), id, message.delivery.map((d) => d.label));
    if (!taken) {
      this.heldPastes.set(workspaceId, [...without, ...before.filter((h) => h.messageId === id)]);
      return null;
    }
    useSwarmStore.getState().removeMessage(workspaceId, id);
    return message.content;
  }

  async rebrief(workspaceId: string, text: string): Promise<void> {
    const s = this.swarm(workspaceId);
    const goal = text.trim();
    if (!s || !goal) return;
    const latest = currentGoal(s.goals);
    let event: SwarmPlanEvent;
    try { event = latest ? await writeGoalUpdatedEvent(s, goal, latest.id) : await writeGoalCreatedEvent(s, goal); }
    catch (e) { toast('error', `The goal could not be saved: ${String(e)}`); return; }
    if (!this.ownsWatcher(s)) return;
    useSwarmStore.getState().applyPlanEvents(workspaceId, [event]);
    useSwarmStore.getState().setSwarmGoal(workspaceId, goal);
    this.plan.get(workspaceId)?.pollNow();
    await this.sendOperatorMessage(workspaceId, '@all', `[Brief changed] ${goal}`);
    this.scheduleMemoryKeep(workspaceId);
  }

  async nudge(workspaceId: string): Promise<void> {
    const s = this.swarm(workspaceId);
    if (!s) return;
    const plan = nudgePlan(s.agents, s.tasks);
    await this.sendOperatorMessage(workspaceId, plan.target, plan.message);
  }


  private onMail(workspaceId: string, m: SwarmMessage): Promise<void> {
    return this.verifyThenHandleMail(workspaceId, m);
  }

  private async verifyThenHandleMail(workspaceId: string, m: SwarmMessage): Promise<void> {
    const s0 = this.swarm(workspaceId);
    const sender = s0?.agents.find((a) => a.label === m.fromAgentLabel);
    if (s0?.mailSecret && sender?.signedMail && m.fromAgentLabel !== OPERATOR_LABEL && m.fromAgentLabel !== SYSTEM_LABEL) {
      const fields = { id: m.id, from: m.fromAgentLabel, to: m.toAgentLabel ?? '', type: m.type, body: m.content };
      const ok = await verifyMailSignature(s0.mailSecret, fields, m.sig).catch(() => false);
      if (!ok) m = { ...m, unverified: true };
    }
    if (!s0 || !this.ownsWatcher(s0)) throw new Error('Mail owner changed before delivery');
    await this.handleMail(workspaceId, m);
    if (!this.ownsWatcher(s0)) throw new Error('Mail owner changed during delivery');
  }

  private async handleMail(workspaceId: string, m: SwarmMessage): Promise<void> {
    const store = useSwarmStore.getState();
    if (!(await store.addMessage(m))) return;
    swarmDebug('mail', { id: m.id, from: m.fromAgentLabel, to: m.toAgentLabel, type: m.type, unverified: !!m.unverified, bytes: (m.content ?? '').length }, workspaceId);
    if (!m.unverified && (m.type === 'worker_done' || m.type === 'escalation' || m.type === 'swarm_complete')) this.scheduleMemoryKeep(workspaceId);
    const s = this.swarm(workspaceId);
    if (!s) return;
    if(m.type==='resource_yield') {if(!m.unverified) await this.acceptYield(workspaceId,m);return;}
    if (m.unverified) {
      console.warn('[swarm] mail from a token-launched sender did not verify; shown, not acted on', { workspaceId, from: m.fromAgentLabel, id: m.id });
      return;
    }
    const fromOperator = m.fromAgentLabel === OPERATOR_LABEL;
    const fromSystem = m.fromAgentLabel === SYSTEM_LABEL;
    if (!fromOperator && !fromSystem && (m.type === 'message' || m.type === 'escalation' || m.type === 'worker_done' || m.type === 'swarm_complete')) {
      this.resetPolicyFor(workspaceId, m.fromAgentLabel);
    }
    this.notifyOnMail(s, m);
    if (this.watchOnly.has(workspaceId)) return;
    const sender = s.agents.find((a) => a.label === m.fromAgentLabel);
    if (m.type === 'swarm_complete' && mayCompleteSwarm(sender?.role, s.agents)) {
      if (s.status === 'completed' || this.halted.has(workspaceId)) return;
      const continuedAt = this.continuedAt.get(workspaceId);
      if (continuedAt && m.timestamp < Math.floor(continuedAt / 1000) * 1000) return;
      captureMemory('swarm-done', {
        cwd: s.rootPath,
        agent: s.name || 'SpaleSwarm',
        session: this.scopeOf(s),
        text: `${s.goal} — ${oneLine(m.content, 160)}`,
      });
      this.completeMission(workspaceId);
      return;
    }
    if (this.halted.has(workspaceId)) return;
    this.wakePolicy(workspaceId, m);
  }

  private notifyOnMail(s: SwarmRecord, m: SwarmMessage): void {
    if (m.type === 'worker_done') return;
    const from = m.fromAgentLabel || 'Agent';
    if (from === OPERATOR_LABEL) return;
    const to = m.toAgentLabel || '';
    const toOperator = to === OPERATOR_LABEL;
    if (!(toOperator || m.type === 'escalation' || m.type === 'swarm_complete')) return;
    const ink = plainInk(m.content).replace(/\s+/g, ' ');
    const short = ink.length > 140 ? `${ink.slice(0, 137)}…` : ink;
    const sender = s.agents.find((a) => a.label === from);
    const taskTitle = s.tasks.find(t => t.id === sender?.currentTaskId)?.title;
    const phrase = swarmMailPhrase(m.type, m.content, taskTitle);
    if (!phrase) return;
    const isComplete = m.type === 'swarm_complete';
    try {
      raise({
      source: 'swarm',
      kind: phrase.kind,
      subject: isComplete ? `${s.workspaceId}:complete` : `${m.id}:mail`,
      actor: from,
      predicate: phrase.predicate,
      body: phrase.body ?? oneLine(short, 160),
      tone: toneForRole(sender?.role),
      target: {
        surface: 'swarm',
        entityId: sender?.id,
        sessionId: sender?.sessionId,
        workspaceId: s.workspaceId,
        messageId: m.id,
      },
      });
    } catch { }
  }

  private resetPolicyFor(workspaceId: string, label: string): Promise<void> {
    const p = this.policyFor(workspaceId);
    const k = key(label);
    p.suppressionNotified.delete(k);
    p.stuckStrikes.delete(k);
    const s = this.swarm(workspaceId);
    return s ? wakeBudget.progress(workspaceId, this.scopeOf(s), label) : Promise.resolve();
  }

  private automaticAllowed(why: 'mail' | 'task' | 'catch-up' | 'review'): boolean {
    return automaticSwarmDeliveryAllowed(why === 'catch-up' ? 'mail' : why) === true;
  }

  private currentFor(workspaceId: string, scope: string, c: {
    why?: 'mail' | 'task' | 'catch-up' | 'review';
    agentId: string;
    roles?: readonly SwarmRole[];
    task?: { id: string; live: (status: SwarmTaskStatus) => boolean; ownerKey?: string; notOwnerKey?: string };
  }): { s: SwarmRecord; agent: SwarmAgent; task?: SwarmTask } | null {
    const s = this.swarm(workspaceId);
    if (!s || this.scopeOf(s) !== scope || s.status === 'completed' || this.halted.has(workspaceId) || this.watchOnly.has(workspaceId)) return null;
    if (c.why && !this.automaticAllowed(c.why)) return null;
    const agent = s.agents.find((x) => x.id === c.agentId);
    if (!agent || this.stopping.has(agent.id) || this.launching.has(agent.id)) return null;
    if (c.roles && !c.roles.includes(agent.role)) return null;
    if (!c.task) return { s, agent };
    const want = c.task;
    const task = s.tasks.find((t) => t.id === want.id);
    if (!task || !want.live(task.status)) return null;
    const owner = key(task.ownerAgentLabel ?? '');
    if (want.ownerKey !== undefined && owner !== want.ownerKey) return null;
    if (want.notOwnerKey !== undefined && owner === want.notOwnerKey) return null;
    return { s, agent, task };
  }

  private budgetAnswerLive(workspaceId: string, answer: { witness?: LifetimeWitness }): boolean {
    return wakeBudget.lifetimeLive(workspaceId, answer.witness);
  }

  private taskTitle(before: { updatedAt?: number; title?: string } | undefined, current: SwarmTask): string | undefined {
    return before && before.updatedAt === current.updatedAt ? before.title : current.title;
  }

  private async unreadMailNames(s: SwarmRecord, label: string): Promise<string[] | undefined> {
    try {
      const entries = await listDir(joinPath(swarmPaths(s.rootPath, this.scopeOf(s)).inbox, label));
      return entries.filter((e) => !e.isDirectory && e.name.endsWith('.json')).map((e) => e.name).sort();
    } catch { return undefined; }
  }

  private suppress(workspaceId: string, a: SwarmAgent, kind: 'wake' | 'respawn', thresholds?: BudgetThresholds): void {
    const p = this.policyFor(workspaceId);
    const n = kind === 'respawn' ? thresholds?.maxRespawns : thresholds?.maxWakes;
    const text = kind === 'respawn'
      ? (n !== undefined ? `Studio stopped restarting it: ${n} restarts, no progress` : 'Studio stopped restarting it: no progress')
      : (n !== undefined ? `Studio stopped waking it: ${n} nudges, no progress` : 'Studio stopped waking it: no progress');
    useSwarmStore.getState().updateAgent(workspaceId, a.id, { activityText: text });
    emitSwarmEvent({ type: 'suppressed', workspaceId, agentId: a.id, label: a.label, what: kind });
    if (!p.suppressionNotified.has(key(a.label))) {
      p.suppressionNotified.add(key(a.label));
      toast('warning', `Studio has quit waking ${a.label}: none of its wake-ups moved a task along. Write to it if there is still work for it.`);
    }
  }

  private async typeAtAgent(a: SwarmAgent, line: string, explicitUser = false, operatorPrefix?: string, wakeWhy?: HeldPaste['wakeWhy'], budgetLive: () => boolean = () => true): Promise<'written' | 'skipped' | 'held' | 'unknown'> {
    if (!a.sessionId) return 'skipped';
    const deliveryAllowed = () => explicitUser || !wakeWhy || this.automaticAllowed(wakeWhy);
    if (!deliveryAllowed()) return 'held';
    if (this.yieldBusy.has(a.id) || this.stopping.has(a.id)) return 'held';
    const processId = useTerminalStore.getState().sessions.find(t => t.id === a.sessionId)?.runtimeProcessId;
    const ownsCurrent = () => {
      const current = this.agent(a.workspaceId, a.id);
      const terminal = useTerminalStore.getState().sessions.find(t => t.id === a.sessionId);
      return !!current && current.sessionId === a.sessionId && !!terminal
        && terminal.runtimeProcessId === processId && ownsSwarmTerminal(a.workspaceId, current, terminal);
    };
    if (!ownsCurrent()) return 'held';
    if (a.providerState && !explicitUser) return 'held';
    if (this.waking.has(a.id)) return 'held';
    const parked = this.agent(a.workspaceId, a.id)?.scheduling === 'parked'
      || (this.parkedInputWitness.has(a.sessionId) && this.parkedInputWitness.get(a.sessionId) === processId);
    if (parked) this.parkedInputWitness.set(a.sessionId, processId);
    const intentKey = JSON.stringify([a.sessionId, processId, line, operatorPrefix]);
    this.residentDeliveryIntents ??= new Map();
    let pending = this.residentDeliveryIntents.get(intentKey);
    if (pending?.busy) return 'held';
    if (!pending) {
      if (this.residentDeliveryIntents.size >= 256) return 'held';
      pending = { sessionId: a.sessionId, workspaceId: a.workspaceId,
        intent: createTerminalExecutionIntent('paste', line, operatorPrefix) };
      this.residentDeliveryIntents.set(intentKey, pending);
      if (!explicitUser && wakeWhy) {
        const held = pending;
        held.unsubscribe = permissionSubscribe(() => {
          if (deliveryAllowed()) return;
          if (this.residentDeliveryIntents.get(intentKey) === held) this.residentDeliveryIntents.delete(intentKey);
          held.unsubscribe?.();
          void cancelTerminalExecutionIntent(held.sessionId, held.intent).catch(() => {});
        });
      }
    }
    pending.busy = true;
    const intent = pending.intent;
    let keepQueued = false;
    try {
      const admission = await tryTerminalExecutionIntent(a.sessionId, intent);
      if (!admission.ok) {
        keepQueued = admission.queued === true && ownsCurrent() && deliveryAllowed();
        const reason = admission.reason || 'Waiting for a safe execution slot; the CLI remains open.';
        useSwarmStore.getState().updateAgent(a.workspaceId, a.id, {
          scheduling: 'queued', resourceReason: reason, activityText: 'Queued: ' + reason,
        });
        swarmDebug('scheduling', { label: a.label, scheduling: 'queued' }, a.workspaceId);
        if (!admission.queued) console.warn('[swarm] resident instruction retained:', reason);
        return 'held';
      }
    if (!ownsCurrent() || !deliveryAllowed()) return 'held';
    useSwarmStore.getState().updateAgent(a.workspaceId, a.id, { scheduling: 'admitted', resourceReason: undefined });
    swarmDebug('scheduling', { label: a.label, scheduling: 'admitted' }, a.workspaceId);
    if (!parked && (await this.witnessProbe.probe(a.sessionId)) === 'silent') return 'held';
    if (!ownsCurrent() || this.yieldBusy.has(a.id) || this.stopping.has(a.id)) return 'held';
    if (awaitingPermissionMenu(a.sessionId, this.menuTails.tail(a.sessionId), a.agentType)) return 'held';
    if (terminalComposerHasDraft(terminalInstances?.get?.(a.sessionId))) return 'held';
    const result = await pasteInstruction(a.sessionId, a.pid, line, {
      intent, lease: admission.lease,
      operatorPrefix,
      canPaste: () => !terminalComposerHasDraft(terminalInstances?.get?.(a.sessionId!)),
      canWrite: () => ownsCurrent() && deliveryAllowed() && budgetLive()
        && !this.halted.has(a.workspaceId) && !this.watchOnly.has(a.workspaceId)
        && !this.yieldBusy.has(a.id) && !this.stopping.has(a.id)
        && (explicitUser || !this.agent(a.workspaceId, a.id)?.providerState),
      onQueued: reason => { if (ownsCurrent()) useSwarmStore.getState().updateAgent(a.workspaceId, a.id, {
        scheduling: 'queued', resourceReason: reason, activityText: 'Queued: ' + reason,
      }); },
    });
    if (result === 'unknown') { this.parkedInputWitness.delete(a.sessionId); return 'unknown'; }
    if (result !== 'written' && (!ownsCurrent() || !deliveryAllowed())) return 'held';
    if (result === 'written') this.parkedInputWitness.delete(a.sessionId);
    if (result === 'written' && explicitUser && ownsCurrent()) {
      this.monitor?.clearProviderStateBySession(a.sessionId);
      useSwarmStore.getState().updateAgent(a.workspaceId, a.id, { providerState: null, providerReason: undefined });
    }
    return result;
    } catch (error) {
      console.warn('[swarm] resident instruction admission failed; retaining its mail:', error);
      return 'held';
    } finally {
      pending.busy = false;
      if (!keepQueued) {
        this.residentDeliveryIntents.delete(intentKey);
        pending.unsubscribe?.();
        await cancelTerminalExecutionIntent(a.sessionId, intent).catch(error => console.warn('[swarm] exact instruction cancellation failed:', error));
      }
    }
  }

  private queueHeldPaste(workspaceId: string, agentId: string, line: string, messageId?: string, explicitUser = false, operatorPrefix?: string, wakeWhy?: 'mail' | 'task' | 'review'): void {
    const held = this.heldPastes.get(workspaceId) ?? [];
    if (wakeWhy && !explicitUser && held.some(h => !h.explicitUser && h.agentId === agentId && h.wakeWhy === wakeWhy && h.line === line)) return;
    held.push({ agentId, line, messageId, explicitUser, operatorPrefix, wakeWhy });
    this.heldPastes.set(workspaceId, held);
  }

  private async flushHeldPastes(): Promise<void> {
    if (this.flushingHeldPastes) return;
    this.flushingHeldPastes = true;
    try {
      for (const [workspaceId, held] of Array.from(this.heldPastes)) {
        if (!this.swarm(workspaceId) || this.halted.has(workspaceId)) { this.heldPastes.delete(workspaceId); continue; }
        const scope = this.scopeOf(this.swarm(workspaceId)!);
        const keep: HeldPaste[] = [];
        for (const h of held) {
          const a = this.agent(workspaceId, h.agentId);
          if (!a?.sessionId) continue;
          if (h.wakeWhy && !h.explicitUser && !this.automaticAllowed(h.wakeWhy)) {
            swarmDebug('wake-skip', { label: a.label, why: h.wakeWhy, reason: 'automatic delivery is off in Swarm permissions', state: 'held' }, workspaceId);
            keep.push(h); continue;
          }
          let heldToken: string | undefined;
          if (h.wakeWhy && !h.explicitUser) {
            const dec = await wakeBudget.reserveWake(workspaceId, scope, a.label);
            if (!dec.allowed) {
              if (!this.budgetAnswerLive(workspaceId, dec)) { keep.push(h); continue; }
              this.noteWakeSkip(workspaceId, a, h.wakeWhy, 'the automatic wake limit was reached without task progress'); continue;
            }
            heldToken = dec.token;
            const cur = this.currentFor(workspaceId, scope, { why: h.wakeWhy, agentId: a.id });
            if (!cur || cur.agent.sessionId !== a.sessionId) {
              if (heldToken) void wakeBudget.cancel(heldToken);
              if (this.agent(workspaceId, a.id)?.sessionId) keep.push(h);
              continue;
            }
          }
          if (h.wakeWhy) swarmDebug('wake', { label: a.label, why: h.wakeWhy, state: 'held' }, workspaceId);
          const r = await this.typeAtAgent(a, h.line, h.explicitUser, h.operatorPrefix, h.wakeWhy, () => !heldToken || wakeBudget.tokenLive(heldToken));
          if (h.wakeWhy && r !== 'written') swarmDebug('wake-skip', { label: a.label, why: h.wakeWhy, state: r === 'held' ? 'held' : 'skipped' }, workspaceId);
          if (r === 'held') { if (heldToken) void wakeBudget.cancel(heldToken); keep.push(h); }
          else if (r === 'unknown') { }
          else if (r === 'skipped') { if (heldToken) void wakeBudget.cancel(heldToken); if (a.status === 'done' && isRespawnOnMailEnabled()) void this.reengage(workspaceId, [a.id], { resumeSessions: true, newWork: true }); }
          else if (r === 'written') {
            if (heldToken) void wakeBudget.commit(heldToken);
            if (h.wakeWhy && !h.explicitUser) {
              const p = this.policyFor(workspaceId);
              for (const k of Array.from(p.wakeSkipNoted)) if (k.startsWith(key(a.label) + ':')) p.wakeSkipNoted.delete(k);
              emitSwarmEvent({ type: 'wake', workspaceId, agentId: a.id, label: a.label, why: h.wakeWhy });
            }
            this.continueMission(workspaceId);
            if (h.messageId) useSwarmStore.getState().setMessageDelivery(workspaceId, h.messageId, [{ label: a.label, state: a.status === 'running' || a.status === 'spawning' ? 'busy' : 'typed' }]);
            this.monitor?.reportStatusBySession(a.sessionId, 'running');
            useSwarmStore.getState().setAgentStatus(workspaceId, a.id, 'running');
          }
        }
        if (keep.length === 0) this.heldPastes.delete(workspaceId);
        else this.heldPastes.set(workspaceId, keep);
      }
    } finally {
      this.flushingHeldPastes = false;
    }
  }

  private async wakeAgent(workspaceId: string, a: SwarmAgent, text: string, countIt = true, why: 'mail' | 'task' | 'catch-up' | 'review' = 'mail', explicit = false): Promise<boolean> {
    if (!a.sessionId) return this.noteWakeSkip(workspaceId, a, why, 'the agent has no live terminal');
    if (a.providerState) return this.noteWakeSkip(workspaceId, a, why, 'its provider requires attention');
    if (this.waking.has(a.id)) return this.noteWakeSkip(workspaceId, a, why, 'another wake is already in progress');
    if (!explicit && !this.automaticAllowed(why)) return this.noteWakeSkip(workspaceId, a, why, 'automatic delivery is off in Swarm permissions');
    this.waking.add(a.id);
    swarmDebug('wake', { label: a.label, why }, workspaceId);
    const abort = new AbortController();
    this.wakeAborts.set(a.id, abort);
    try {
      const processId = useTerminalStore.getState().sessions.find(t => t.id === a.sessionId)?.runtimeProcessId;
      const blockedReason = (): string | undefined => {
        const current = this.agent(workspaceId, a.id);
        const terminal = useTerminalStore.getState().sessions.find(t => t.id === a.sessionId);
        const swarm = this.swarm(workspaceId);
        if (!swarm || swarm.status === 'completed' || this.halted.has(workspaceId)) return 'the swarm is stopped';
        if (this.watchOnly.has(workspaceId)) return 'the swarm is open for observation only';
        if (this.yieldBusy.has(a.id) || this.stopping.has(a.id)) return 'the agent is parking or stopping';
        if (!explicit && !this.automaticAllowed(why)) return 'automatic delivery was switched off in Swarm permissions';
        if (current?.providerState) return 'its provider requires attention';
        if (!current || current.sessionId !== a.sessionId || !terminal || terminal.runtimeProcessId !== processId
          || !ownsSwarmTerminal(workspaceId, current, terminal)) return 'its terminal ownership or runtime changed';
        return undefined;
      };
      const canAct = () => blockedReason() === undefined;
      const noteBlocked = () => this.noteWakeSkip(workspaceId, a, why, blockedReason() ?? 'its terminal changed during the wake');
      if (!canAct()) return noteBlocked();
      const record = this.swarm(workspaceId);
      const mailWake = !explicit && (why === 'mail' || why === 'catch-up');
      const names = mailWake && record ? await this.unreadMailNames(record, a.label) : undefined;
      if (!canAct()) return noteBlocked();
      if (mailWake && names === undefined) return this.noteWakeSkip(workspaceId, a, why, 'the unread inbox could not be verified');
      const batch = names?.join('|');
      if (batch !== undefined && (batch === '' || this.wokenMailBatch.get(a.id) === batch)) return false;
      if (await this.cliGone(a)) {
        this.noteWakeSkip(workspaceId, a, why, 'its CLI process has exited');
        if (canAct()) await this.retireDeadCli(workspaceId, a);
        return false;
      }
      if (!canAct()) return noteBlocked();
      const parked = this.agent(workspaceId, a.id)?.scheduling === 'parked';
      if (!parked) {
        if ((await this.witnessProbe.probe(a.sessionId)) === 'silent') return this.noteWakeSkip(workspaceId, a, why, 'its CLI did not repaint for the probe');
        if (!canAct()) return noteBlocked();
      }
      if (awaitingPermissionMenu(a.sessionId, this.menuTails.tail(a.sessionId), a.agentType)) return this.noteWakeSkip(workspaceId, a, why, 'a permission menu is open in its terminal');
      if (terminalComposerHasDraft(terminalInstances?.get?.(a.sessionId))) return this.noteWakeSkip(workspaceId, a, why, 'the CLI input already contains a draft');
      const p = this.policyFor(workspaceId);
      const sw = this.swarm(workspaceId);
      const scope = sw ? this.scopeOf(sw) : swarmScopeId(workspaceId);
      let wakeToken: string | undefined;
      const budgetLive = () => !wakeToken || wakeBudget.tokenLive(wakeToken);
      if (countIt) {
        const dec = await wakeBudget.reserveWake(workspaceId, scope, a.label);
        if (!dec.allowed) {
          if (!this.budgetAnswerLive(workspaceId, dec)) return this.noteWakeSkip(workspaceId, a, why, 'the wake budget gave no answer for the live Swarm lifetime');
          this.suppress(workspaceId, a, 'wake', dec.thresholds);
          return this.noteWakeSkip(workspaceId, a, why, 'the automatic wake limit was reached without task progress');
        }
        wakeToken = dec.token;
        if (!canAct() || !budgetLive()) { if (wakeToken) void wakeBudget.cancel(wakeToken); return noteBlocked(); }
      }
      const r = await pasteInstruction(a.sessionId, a.pid, text, {
        signal: abort.signal,
        canPaste: () => !terminalComposerHasDraft(terminalInstances?.get?.(a.sessionId!)),
        canWrite: () => canAct() && budgetLive(),
        onQueued: reason => { if (canAct()) { swarmDebug('scheduling', { label: a.label, scheduling: 'queued' }, workspaceId); useSwarmStore.getState().updateAgent(workspaceId, a.id, {
          scheduling: 'queued', resourceReason: reason, activityText: 'Queued: ' + reason,
        }); } },
      });
      if (r === 'unknown') return this.noteWakeSkip(workspaceId, a, why, 'the write outcome could not be confirmed; its budget stays reserved');
      if (r !== 'written') { if (wakeToken) void wakeBudget.cancel(wakeToken); return this.noteWakeSkip(workspaceId, a, why, 'the instruction could not be written to its terminal'); }
      for (const k of Array.from(p.wakeSkipNoted)) if (k.startsWith(key(a.label) + ':')) p.wakeSkipNoted.delete(k);
      if (wakeToken) void wakeBudget.commit(wakeToken);
      if (batch !== undefined) this.wokenMailBatch.set(a.id, batch);
      emitSwarmEvent({ type: 'wake', workspaceId, agentId: a.id, label: a.label, why });
      useSwarmStore.getState().setAgentStatus(workspaceId, a.id, 'running');
      useSwarmStore.getState().updateAgent(workspaceId, a.id, { scheduling: 'admitted', resourceReason: undefined });
      swarmDebug('scheduling', { label: a.label, scheduling: 'admitted' }, workspaceId);
      const fresh = this.agent(workspaceId, a.id);
      if (fresh) this.monitor?.registerAgent(fresh);
      return true;
    } finally {
      this.waking.delete(a.id);
      if (this.wakeAborts.get(a.id) === abort) this.wakeAborts.delete(a.id);
    }
  }

  private noteWakeSkip(workspaceId: string, a: SwarmAgent, why: 'mail' | 'task' | 'catch-up' | 'review', reason: string): false {
    swarmDebug('wake-skip', { label: a.label, why, reason }, workspaceId);
    if (why !== 'task' && why !== 'review') return false;
    const p = this.policyFor(workspaceId);
    const k = `${key(a.label)}:${reason}`;
    if (p.wakeSkipNoted.has(k)) return false;
    p.wakeSkipNoted.add(k);
    this.postLifecycleLine(workspaceId, 'status', `**${a.label} not woken** for its ${why === 'task' ? 'task' : 'review'}: ${reason}. The nudge stays in its inbox and the next wake tries again.`);
    return false;
  }

  private wakePolicy(workspaceId: string, m: SwarmMessage): void {
    const s = this.swarm(workspaceId);
    if (!s || s.status === 'completed' || this.halted.has(workspaceId)) return;
    const fromOperator = m.fromAgentLabel === OPERATOR_LABEL;
    const fromSystem = m.fromAgentLabel === SYSTEM_LABEL;
    const privileged = fromOperator || fromSystem;
    if (!(fromOperator || m.type === 'message' || m.type === 'escalation' || m.type === 'worker_done')) return;
    const from = m.fromAgentLabel || 'another agent';
    const p = this.policyFor(workspaceId);
    const scope = this.scopeOf(s);

    const handle = async (a: SwarmAgent) => {
      if (a.providerState || (!fromOperator && !this.automaticAllowed('mail'))) return;
      if(this.yieldBusy.has(a.id)) {this.yieldCheckpoints.delete(a.id);this.queueHeldPaste(workspaceId,a.id,this.mailWakeText(a,from),m.id,fromOperator,undefined,'mail');return;}
      if (this.stopping.has(a.id) || this.launching.has(a.id)) return;
      if(a.scheduling==='parked' && !a.sessionId) {void this.launchAgents(workspaceId,[a.id],{resumeSessions:true,catchUp:this.mailWakeText(a,from),automaticWhy:fromOperator?undefined:'mail'});return;}
      this.yieldCheckpoints.delete(a.id);
      if (a.status === 'running' || a.status === 'spawning') { this.monitor?.requestImmediateAudit(); return; }
      if (a.status === 'idle') {
        if (!a.sessionId) return;
        await this.wakeAgent(workspaceId, a, this.mailWakeText(a, from), !privileged, 'mail', fromOperator);
        return;
      }
      if (a.status === 'standby') {
        const sender = fromOperator ? 'operator' : s.agents.find((x) => key(x.label) === key(from))?.role;
        if (sender && operatorStartsStandby(m.toAgentLabel, a.label, sender, a.role) && (fromOperator || this.automaticAllowed('mail')))
          await this.startStandbyAgent(workspaceId, a, { fromLabel: from });
        return;
      }
      if (a.status === 'done') {
        if (fromSystem) return;
        let chargeWitness: LifetimeWitness | undefined;
        if (!fromOperator) {
          if (!isRespawnOnMailEnabled() || !this.automaticAllowed('mail')) return;
          const dec = await wakeBudget.charge(workspaceId, scope, a.label, 'respawn-mail');
          if (!dec.allowed) { if (this.budgetAnswerLive(workspaceId, dec)) this.suppress(workspaceId, a, 'respawn', dec.thresholds); return; }
          chargeWitness = dec.witness;
          if (!this.budgetAnswerLive(workspaceId, { witness: chargeWitness })) return;
          const cur = this.currentFor(workspaceId, scope, { why: 'mail', agentId: a.id });
          if (!cur || cur.agent.status !== 'done') return;
          await this.respawnDoneAgent(workspaceId, cur.agent, from);
          return;
        }
        const liveSwarm = this.swarm(workspaceId);
        if (!liveSwarm || liveSwarm.status === 'completed' || this.halted.has(workspaceId)) return;
        if (this.agent(workspaceId, a.id)?.status !== 'done') return;
        await this.respawnDoneAgent(workspaceId, a, from);
      }
    };

    const to = m.toAgentLabel;
    if (to && to !== OPERATOR_LABEL && to !== '@all') {
      const matches = s.agents.filter((a) => key(a.label) === key(to));
      if (matches.length > 1) { console.warn('[swarm] Ambiguous message target label, refusing to wake the wrong terminal', { workspaceId, to }); return; }
      if (matches[0]) void handle(matches[0]);
      return;
    }
    if (to === '@all' && !fromOperator) {
      const now = Date.now();
      if (p.lastBroadcastWakeAt !== null && now - p.lastBroadcastWakeAt < BROADCAST_WAKE_MIN_INTERVAL_MS) return;
      p.lastBroadcastWakeAt = now;
      for (const a of s.agents) {
        if (a.label === m.fromAgentLabel || a.status !== 'idle') continue;
        if (!mayNudgeUnprompted({ role: a.role, hasLiveTask: !!a.currentTaskId })) continue;
        void handle(a);
      }
    }
  }

  private async respawnDoneAgent(workspaceId: string, a: SwarmAgent, fromLabel: string): Promise<void> {
    const s = this.swarm(workspaceId);
    if (!s) return;
    const scope = this.scopeOf(s);
    useSwarmStore.getState().updateAgent(workspaceId, a.id, { status: 'idle', activityText: `Respawning for a message from ${fromLabel}…`, lastSessionId: a.sessionId ?? a.lastSessionId, sessionId: undefined, pid: undefined });
    emitSwarmEvent({ type: 'respawn', workspaceId, agentId: a.id, label: a.label, why: 'mail' });
    if (a.sessionId) { try { window.spalestudio.terminalClose(a.sessionId); } catch { } useTerminalStore.getState().removeSession(a.sessionId); }
    if (s.status === 'completed') useSwarmStore.getState().upsertSwarm({ ...this.swarm(workspaceId)!, status: 'active', completedAt: undefined });
    await this.launchAgents(workspaceId, [a.id], {
      automaticWhy: fromLabel === OPERATOR_LABEL ? undefined : 'mail',
      promptFor: (x) => buildSwarmResumePrompt({ rootPath: s.rootPath, agentLabel: x.label, role: x.role, fromLabel, swarmScopeId: scope, ...this.skillsOf(s) }),
    });
  }

  private recordPlanInMemory(workspaceId: string, events: SwarmPlanEvent[]): void {
    const s = this.swarm(workspaceId);
    if (!s?.rootPath) return;
    const scope = this.scopeOf(s);
    for (const ev of events) {
      if (ev.type === 'task_note_added') {
        const author = s.agents.find((a) => key(a.label) === key(ev.note?.agentLabel ?? ev.actorLabel ?? ''));
        if (author?.role !== 'reviewer') continue;
        const task = s.tasks.find((t) => t.id === ev.taskId);
        const text = (ev.note?.text ?? '').trim();
        if (!text) continue;
        captureMemory('note', {
          cwd: s.rootPath,
          agent: author.label,
          session: scope,
          text: task ? `review of "${task.title}": ${text}` : `review: ${text}`,
        });
        continue;
      }
      if (ev.type !== 'task_created' && ev.type !== 'task_updated') continue;
      const id = ev.task?.id;
      const status = ev.task?.status;
      if (!id || !status) continue;
      const seenKey = `${workspaceId}:${id}`;
      if (this.memoryTaskState.get(seenKey) === status) continue;
      this.memoryTaskState.set(seenKey, status);
      const title = ev.task?.title ?? s.tasks.find((t) => t.id === id)?.title ?? id;
      captureMemory('swarm-task', {
        cwd: s.rootPath,
        agent: ev.task?.ownerAgentLabel ?? ev.actorLabel ?? 'SpaleSwarm',
        session: scope,
        text: `${title} — ${status}`,
      });
    }
  }


  private async onPlanEvents(workspaceId: string, events: SwarmPlanEvent[]): Promise<void> {
    const store = useSwarmStore.getState();
    const before = store.swarms[workspaceId];
    if (!before || before.historyCold) return;
    const fresh = store.applyPlanEvents(workspaceId, events);
    if (fresh.length === 0) return;
    const latest = latestGoalRevision(this.swarm(workspaceId)?.goals ?? []);
    const goalChanged = !!latest && fresh.some((ev) => ev.id === latest.eventId && (ev.type === 'goal_created' || ev.type === 'goal_updated'));
    if (goalChanged) useSwarmStore.getState().setSwarmGoal(workspaceId, latest!.description || latest!.title);
    const progressResets = fresh.filter((ev) => ev.actorLabel).map((ev) => this.resetPolicyFor(workspaceId, ev.actorLabel!));
    this.recordPlanInMemory(workspaceId, fresh);
    void this.syncBoard(workspaceId);
    if (this.watchOnly.has(workspaceId)) return;
    if (this.halted.has(workspaceId)) return;
    const s = this.swarm(workspaceId);
    if (!s) return;
    if (before.status === 'completed' && latest && goalChanged && latest.timestamp > (before.completedAt ?? 0)) {
      this.continueMission(workspaceId);
      void this.notifyNewGoal(workspaceId, latest.title).catch((e) => toast('error', `The new goal was saved, but its notification failed: ${String(e)}`));
    }
    const p = this.policyFor(workspaceId);
    const scope = this.scopeOf(s);
    await Promise.all(progressResets);
    const nudged = new Set<string>();
    if (fresh.some((ev) => {
      if (ev.type !== 'task_created' && ev.type !== 'task_updated') return false;
      const task = s.tasks.find((t) => t.id === (ev.task?.id ?? ev.taskId));
      return task && !['done', 'cancelled', 'blocked'].includes(task.status);
    })) this.continueMission(workspaceId);
    for (const ev of fresh) {
      if (ev.type !== 'task_created' && ev.type !== 'task_updated') continue;
      const task = s.tasks.find((t) => t.id === (ev.task?.id ?? ev.taskId));
      const owner = task?.ownerAgentLabel;
      const status = task?.status;
      if (!owner || (status !== 'open' && status !== 'assigned')) continue;
      const k = key(owner);
      if (nudged.has(k)) continue;
      nudged.add(k);
      if (ev.actorLabel && key(ev.actorLabel) === k) continue;
      const matches = s.agents.filter((a) => key(a.label) === k);
      if (matches.length !== 1) continue;
      const a = matches[0];
      const taskId = task!.id;
      if (!this.automaticAllowed('task')) { this.noteWakeSkip(workspaceId, a, 'task', 'automatic delivery is off in Swarm permissions'); continue; }
      if (this.yieldBusy.has(a.id)) {
        this.yieldCheckpoints.delete(a.id);
        this.queueHeldPaste(workspaceId, a.id, this.taskWakeText(a, taskId, ev.task?.title), undefined, false, undefined, 'task');
        continue;
      }
      if (a.scheduling === 'parked' && !a.sessionId) { void this.launchAgents(workspaceId, [a.id], { resumeSessions: true, catchUp: this.taskWakeText(a, taskId, ev.task?.title), automaticWhy: 'task' }); continue; }
      const answer = await wakeBudget.view(workspaceId, scope, a.label);
      const cur = this.currentFor(workspaceId, scope, { why: 'task', agentId: a.id, task: { id: taskId, live: TASK_WAITS_FOR_OWNER, ownerKey: k } });
      if (!cur) continue;
      const liveA = cur.agent;
      const seen = { updatedAt: task?.updatedAt, title: ev.task?.title };
      const title = this.taskTitle(seen, cur.task!);
      const canWakeNow = answer.canWake;
      const reaction = assignmentReaction({
        owner: { status: liveA.status, hasSession: !!liveA.sessionId, busy: this.stopping.has(a.id) || this.launching.has(a.id) },
        alreadyRespawnedForTask: p.respawnedForTask.has(taskId),
        canWake: canWakeNow,
      });
      if (reaction !== 'start' && !this.budgetAnswerLive(workspaceId, answer)) continue;
      if (liveA.status === 'idle' && liveA.sessionId && !canWakeNow) {
        this.noteWakeSkip(workspaceId, liveA, 'task', 'the automatic wake limit was reached without task progress');
        continue;
      }
      if (reaction === 'skip' && !canWakeNow) { this.noteWakeSkip(workspaceId, liveA, 'task', 'the automatic wake limit was reached without task progress'); continue; }
      if (reaction === 'nudge') {
        void this.wakeAgent(workspaceId, liveA, this.taskWakeText(liveA, taskId, title), true, 'task');
      } else if (reaction === 'start') {
        this.markRespawned(p, cur.s, a.label, taskId);
        void this.startStandbyAgent(workspaceId, liveA, { taskId, taskTitle: title });
      } else if (reaction === 'respawn') {
        const dec = await wakeBudget.charge(workspaceId, scope, a.label, 'respawn-wake');
        const after = this.currentFor(workspaceId, scope, { why: 'task', agentId: a.id, task: { id: taskId, live: TASK_WAITS_FOR_OWNER, ownerKey: k } });
        const stillRespawn = !!after && assignmentReaction({
          owner: { status: after.agent.status, hasSession: !!after.agent.sessionId, busy: this.stopping.has(a.id) || this.launching.has(a.id) },
          alreadyRespawnedForTask: p.respawnedForTask.has(taskId),
          canWake: dec.allowed,
        }) === 'respawn';
        if (dec.allowed && this.budgetAnswerLive(workspaceId, dec) && after && stillRespawn) {
          this.markRespawned(p, after.s, a.label, taskId);
          void this.respawnForTask(workspaceId, after.agent, taskId, this.taskTitle(seen, after.task!));
        }
      }
    }
    if (!isPairRoster(s.agents)) {
      for (const ev of fresh) {
        const t = ev.task;
        if (ev.type !== 'task_updated' || !t || t.status !== 'review' || p.reviewNotified.has(t.id)) continue;
        p.reviewNotified.add(t.id);
        for (const r of s.agents) {
          if ((r.role !== 'reviewer' && r.role !== 'verifier') || key(r.label) === key(t.ownerAgentLabel ?? '') || this.stopping.has(r.id) || this.launching.has(r.id)) continue;
          if (!this.automaticAllowed('review')) { this.noteWakeSkip(workspaceId, r, 'review', 'automatic delivery is off in Swarm permissions'); continue; }
          if (this.yieldBusy.has(r.id)) {
            this.yieldCheckpoints.delete(r.id);
            this.queueHeldPaste(workspaceId, r.id, this.reviewWakeText(r, t.id, t.title), undefined, false, undefined, 'review');
            continue;
          }
          if (r.scheduling === 'parked' && !r.sessionId) { void this.launchAgents(workspaceId, [r.id], { resumeSessions: true, catchUp: this.reviewWakeText(r, t.id, t.title), automaticWhy: 'review' }); continue; }
          if (r.status === 'standby') { void this.startStandbyAgent(workspaceId, r, { taskId: t.id, taskTitle: t.title, forReview: true }); continue; }
          const seen = { updatedAt: this.swarm(workspaceId)?.tasks.find((x) => x.id === t.id)?.updatedAt, title: t.title };
          const answer = await wakeBudget.view(workspaceId, scope, r.label);
          const cur = this.currentFor(workspaceId, scope, { why: 'review', agentId: r.id, roles: REVIEW_ROLES, task: { id: t.id, live: TASK_AT_REVIEW, notOwnerKey: key(r.label) } });
          if (!cur || !this.budgetAnswerLive(workspaceId, answer)) continue;
          const liveR = cur.agent;
          const title = this.taskTitle(seen, cur.task!);
          const rCanWake = answer.canWake;
          if (liveR.status === 'idle' && liveR.sessionId && rCanWake) { void this.wakeAgent(workspaceId, liveR, this.reviewWakeText(liveR, t.id, title), true, 'review'); continue; }
          if (liveR.status === 'idle' && liveR.sessionId && !rCanWake) this.noteWakeSkip(workspaceId, liveR, 'review', 'the automatic wake limit was reached without task progress');
          if (liveR.status === 'done' && !liveR.sessionId && rCanWake) {
            const dec = await wakeBudget.charge(workspaceId, scope, r.label, 'respawn-wake');
            const after = this.currentFor(workspaceId, scope, { why: 'review', agentId: r.id, roles: REVIEW_ROLES, task: { id: t.id, live: TASK_AT_REVIEW, notOwnerKey: key(r.label) } });
            if (dec.allowed && this.budgetAnswerLive(workspaceId, dec) && after
                && after.agent.status === 'done' && !after.agent.sessionId) {
              void this.respawnReviewer(workspaceId, after.agent, t.id, this.taskTitle(seen, after.task!));
            }
          }
        }
      }
    }
    if (isPairRoster(s.agents)) this.onPairPlanEvents(workspaceId, fresh);
    void this.resumeStaleAssignments(workspaceId);
  }

  private async notifyNewGoal(workspaceId: string, title: string): Promise<void> {
    const s = this.swarm(workspaceId);
    if (!s || this.halted.has(workspaceId) || this.watchOnly.has(workspaceId)) return;
    const coordinator = s.agents.find((a) => a.role === 'coordinator');
    if (!coordinator) return;
    await sendSwarmMail({ rootPath: s.rootPath, scopeId: this.scopeOf(s), targets: [coordinator.label], from: SYSTEM_LABEL,
      type: 'status', body: `**Novi cilj ponovo otvara misiju**\n${title}\nPročitaj plan i nastavi koordinaciju za ovaj cilj.` });
    if (!this.ownsWatcher(s) || this.halted.has(workspaceId) || this.watchOnly.has(workspaceId)) return;
    const live = this.agent(workspaceId, coordinator.id);
    if (!live || this.launching.has(live.id) || this.stopping.has(live.id) || live.status === 'running' || live.status === 'spawning') return;
    if (live.sessionId) await this.wakeAgent(workspaceId, live, this.mailWakeText(live, SYSTEM_LABEL), false);
    else await this.launchAgents(workspaceId, [live.id], { resumeSessions: true, catchUp: this.mailWakeText(live, SYSTEM_LABEL), automaticWhy: 'mail' });
  }

  private onPairPlanEvents(workspaceId: string, events: SwarmPlanEvent[]): void {
    const started = new Set<string>();
    for (const ev of events) {
      if (ev.type !== 'task_created' && ev.type !== 'task_updated') continue;
      const id = ev.task?.id;
      const status = ev.task?.status;
      if (!id || !status) continue;
      const k = `${workspaceId}:${id}`;
      const prev = this.pairTaskState.get(k);
      this.pairTaskState.set(k, status);
      if (status !== 'review' || prev === 'review' || started.has(k)) continue;
      started.add(k);
      void this.relayPairReview(workspaceId, id, ev.timestamp);
    }
  }

  private async relayPairReview(workspaceId: string, taskId: string, transitionAt: number): Promise<void> {
    const busyKey = `${workspaceId}:${taskId}`;
    if (this.pairReviewBusy.has(busyKey)) return;
    this.pairReviewBusy.add(busyKey);
    try {
      const s = this.swarm(workspaceId);
      if (!s || this.halted.has(workspaceId)) return;
      const scope = this.scopeOf(s);
      const task = s.tasks.find((t) => t.id === taskId);
      if (!task || task.status !== 'review') return;
      const lastRelayedAt = newestRoundNoteAt(task.notes);
      if (lastRelayedAt !== null && lastRelayedAt >= transitionAt) return;
      const reviewer = s.agents.find((a) => a.role === 'reviewer')
        ?? s.agents.find((a) => !task.ownerAgentLabel || key(a.label) !== key(task.ownerAgentLabel));
      if (!reviewer) return;
      const n = countReviewRounds(task.notes) + 1;
      if (n >= PAIR_REVIEW_STOP_ROUND) {
        if (this.pairCapNotified.has(busyKey)) return;
        this.pairCapNotified.add(busyKey);
        this.postLifecycleLine(workspaceId, 'status', reviewCapChatLine(task.title));
        const owner = s.agents.find((a) => task.ownerAgentLabel && key(a.label) === key(task.ownerAgentLabel));
        const phrase = pairCapPhrase(task.title);
        try {
          raise({
            source: 'swarm', kind: phrase.kind, subject: `${taskId}:review-cap`,
            actor: owner?.label ?? task.ownerAgentLabel ?? 'The pair', predicate: phrase.predicate, body: phrase.body,
            tone: toneForRole(owner?.role),
            target: { surface: 'swarm', entityId: owner?.id, sessionId: owner?.sessionId, workspaceId },
          });
        } catch { }
        return;
      }
      let review;
      try {
        review = await window.spalestudio.gitReviewDiffs(s.rootPath, { includeUntracked: true });
      } catch (e) {
        console.warn('[swarm] pair review: gitReviewDiffs failed, round not relayed', e);
        return;
      }
      if (!review || review.error) return;
      const diffText = review.sections.map((x) => x.diff).filter(Boolean).join('\n');
      const patch = await writePairReviewPatch(s.rootPath, scope, taskId, n, diffText, review.truncated);
      if (!patch) return;
      try {
        const ev = await writeSwarmTaskNoteEvent(s.rootPath, scope, taskId, reviewRoundNoteText(n, patch.relPath));
        useSwarmStore.getState().applyPlanEvents(workspaceId, [{ ...ev, workspaceId }]);
        void this.syncBoard(workspaceId);
      } catch (e) {
        console.warn('[swarm] pair review: round note not written', e);
      }
      sendSwarmMail({
        rootPath: s.rootPath, scopeId: scope, targets: [reviewer.label], from: SYSTEM_LABEL, type: 'message',
        body: reviewRequestMailBody({ taskTitle: task.title, taskId, round: n, patchRelPath: patch.relPath }),
      }).catch((e) => console.warn('[swarm] pair review: mail not sent', e));
    } finally {
      this.pairReviewBusy.delete(busyKey);
    }
  }


  private onSessionFile(workspaceId: string, label: string, cli: string, id: string): void {
    const s = this.swarm(workspaceId);
    const a = s?.agents.find((x) => x.label === label);
    if (!s || !a || a.wslPlanId || !a.sessionId || a.agentType !== cli) return;
    const root = this.nativeIds.get(a.sessionId) ?? a.nativeSessionId;
    if (root && root !== id) return;
    this.nativeIds.set(a.sessionId, id);
    if (a.nativeSessionId !== id) useSwarmStore.getState().updateAgent(workspaceId, a.id, { nativeSessionId: id });
  }

  private reconcileMonitorTracking(): void {
    if (!this.monitor) return;
    const live = new Set(useTerminalStore.getState().sessions.filter(t => t.isActive).map(t => t.id));
    for (const s of Object.values(useSwarmStore.getState().swarms)) {
      if (s.historyCold || this.halted.has(s.workspaceId)) continue;
      for (const a of s.agents) {
        if (!a.sessionId || a.status === 'done' || a.status === 'error' || a.status === 'standby' || a.status === 'spawning') continue;
        if (!live.has(a.sessionId) || this.stopping.has(a.id) || this.launching.has(a.id) || this.monitor.isTracked(a.sessionId)) continue;
        swarmDebug('monitor-rebind', { label: a.label, sessionId: a.sessionId, status: a.status }, s.workspaceId);
        this.monitor.registerAgent(a);
      }
    }
  }

  private onStatusFile(workspaceId: string, label: string, status: string, title: string, body: string, evidenceAt?: number): void {
    const s = this.swarm(workspaceId);
    const a = s?.agents.find((x) => x.label === label);
    if (!s || !a || a.wslPlanId || !a.sessionId) return;
    const st = status.toLowerCase();
    swarmDebug('notify', { label: a.label, status: st }, workspaceId);
    if (this.monitor && !this.monitor.isTracked(a.sessionId) && a.status !== 'done' && a.status !== 'error' && !this.stopping.has(a.id)) this.monitor.registerAgent(a);
    if (st === 'running') {
      this.stoppedTurns.delete(a.sessionId);
      this.monitor?.reportStatusBySession(a.sessionId, 'running', evidenceAt);
      this.reconcileRunningScheduling(workspaceId, a.id);
      return;
    }
    const applied = this.monitor ? this.monitor.reportStatusBySession(a.sessionId, 'idle', evidenceAt) : true;
    if (st === 'idle' && applied) {
      const at = Math.min(Date.now(), evidenceAt ?? Date.now());
      this.menuTails.retire(a.sessionId);
      this.stoppedTurns.set(a.sessionId, at);
      const current = this.agent(workspaceId, a.id);
      if (applied && current?.status === 'running' && !current.providerState && !this.stopping.has(a.id)) this.onMonitorStatus(workspaceId, a.id, 'idle');
      void this.tryYield(workspaceId, a.id);
      return;
    }
    if (st === 'needs-input') {
      useSwarmStore.getState().updateAgent(workspaceId, a.id, { activityText: title || 'Waiting on you' });
      toast('warning', `${a.label} needs you${body ? `: ${body.slice(0, 120)}` : ''}`);
    } else if (st === 'error') {
      useSwarmStore.getState().updateAgent(workspaceId, a.id, { activityText: title || 'Error' });
    }
  }

  private onHookEvent(stampedId: string, event: Record<string, unknown>): void {
    const sessionId = stampedId.split('.')[0];
    const name = String(event?.hook_event_name ?? '');
    const owner = Object.values(useSwarmStore.getState().swarms).flatMap(s => s.agents).find(a => a.sessionId === sessionId);
    if (!owner || owner.wslPlanId) return;
    swarmDebug('hook', { label: owner.label, hook: name }, owner.workspaceId);
    if (name === 'SubagentStart' || name === 'SubagentStop' || name === 'SessionEnd') {
      this.onSubagentEvent(stampedId, name, event); return;
    }
    if (event.parent_session_id) return;
    const reportedCli = event.cli ?? event.agent;
    if (typeof reportedCli === 'string' && reportedCli !== owner.agentType) return;
    const reportedId = typeof event.session_id === 'string' ? event.session_id : '';
    const rootId = this.nativeIds.get(sessionId) ?? owner.nativeSessionId;
    const realId = reportedId && !reportedId.endsWith(`:${stampedId}`) && !reportedId.endsWith(`:${sessionId}`);
    const newConversation = name === 'SessionStart' && (this.stoppedTurns.has(sessionId) || owner.scheduling === 'parked');
    if (realId && rootId && reportedId !== rootId && !newConversation) return;
    if (name==='Stop') {
      for (const swarm of Object.values(useSwarmStore.getState().swarms)) {
        const owner=swarm.agents.find(agent=>agent.sessionId===sessionId);
        if (!owner) continue;
        if (owner.agentType==='opencode') {
          const native=typeof event.session_id==='string' ? event.session_id : '';
          const root=owner.nativeSessionId ?? this.nativeIds.get(sessionId);
          if (!root || !native || native!==root || native.endsWith(`:${stampedId}`) || native.endsWith(`:${sessionId}`)) {
            swarmDebug('handoff-stop-rejected',{label:owner.label,reason:'OpenCode completion did not identify its known root session; active work remains pinned'},swarm.workspaceId);
            return;
          }
        }
        break;
      }
    }
    if (isTurnBoundary(name)) this.menuTails.retire(sessionId);
    const native = typeof event?.session_id === 'string' ? event.session_id : '';
    const synthetic = !native || native.endsWith(`:${stampedId}`) || native.endsWith(`:${sessionId}`);
    if (!synthetic) this.nativeIds.set(sessionId, native);
    for (const s of Object.values(useSwarmStore.getState().swarms)) {
      const a = s.agents.find((x) => x.sessionId === sessionId);
      if (!a) continue;
      const userAttempt = name === 'UserPromptSubmit' && !synthetic && !event.parent_session_id
        && (!a.nativeSessionId || a.nativeSessionId === native);
      if (!synthetic && a.nativeSessionId !== native) useSwarmStore.getState().updateAgent(s.workspaceId, a.id, { nativeSessionId: native });
      if(name==='UserPromptSubmit'||name==='SessionStart') {this.stoppedTurns.delete(sessionId);this.yieldCheckpoints.delete(a.id);}
      if(name==='Stop') {this.stoppedTurns.set(sessionId,Date.now());void this.tryYield(s.workspaceId,a.id);}
      if (userAttempt) {
        this.monitor?.clearProviderStateBySession(sessionId);
        useSwarmStore.getState().updateAgent(s.workspaceId, a.id, { providerState: null, providerReason: undefined });
      }
      if (name === 'UserPromptSubmit' || name === 'SessionStart') {
        this.monitor?.reportStatusBySession(sessionId, 'running');
        this.reconcileRunningScheduling(s.workspaceId, a.id);
      }
      else if (name === 'Stop' || name === 'Notification') this.monitor?.reportStatusBySession(sessionId, 'idle');
      return;
    }
  }

  private onSubagentEvent(agentId: string, name: string, event: Record<string, unknown>): void {
    const bare = agentId.split('.')[0];
    let parentId: string | undefined;
    for (const s of Object.values(useSwarmStore.getState().swarms)) {
      const a = s.agents.find((x) => x.sessionId === agentId || x.sessionId === bare);
      if (a && !a.wslPlanId) { parentId = a.id; break; }
    }
    if (!parentId) return;
    const subs = useSubagentStore.getState();
    if (name === 'SessionEnd') { subs.clearForWorkspace([parentId]); return; }
    const subId = typeof event.agent_id === 'string' ? event.agent_id : '';
    if (!subId) return;
    if (name === 'SubagentStart') subs.start(parentId, subId, typeof event.agent_type === 'string' ? event.agent_type : '');
    else subs.stop(parentId, subId);
  }


  private reconcileRunningScheduling(workspaceId: string, agentId: string): void {
    const a = this.agent(workspaceId, agentId);
    if (!a?.sessionId || a.status !== 'running' || a.providerState || this.stopping.has(agentId)) return;
    if (a.scheduling !== 'queued' && a.scheduling !== 'parked') return;
    this.parkedInputWitness.delete(a.sessionId);
    swarmDebug('scheduling', { label: a.label, scheduling: 'admitted' }, workspaceId);
    useSwarmStore.getState().updateAgent(workspaceId, agentId, {
      scheduling: 'admitted', resourceReason: undefined,
      ...(/^(Queued:|Waiting for a safe|Waiting to resume)/.test(a.activityText ?? '') ? { activityText: undefined } : {}),
    });
  }

  private repairAgentLabels(workspaceId: string): boolean {
    const agents = this.swarm(workspaceId)?.agents ?? [];
    const unsafe = agents.filter((a) => safeAgentLabel(a.label) !== a.label);
    const taken = new Set(agents.filter((a) => !unsafe.includes(a)).map((a) => key(a.label)));
    for (const a of unsafe) {
      useSwarmStore.getState().updateAgent(workspaceId, a.id, { label: freeAgentLabel(safeAgentLabel(a.label) || ROLE_LABEL[a.role], taken) });
    }
    return unsafe.length > 0;
  }

  private onMonitorStatus(workspaceId: string, agentId: string, status: SwarmAgentStatus): void {
    if (this.stopping.has(agentId)) return;
    const store = useSwarmStore.getState();
    const before = this.agent(workspaceId, agentId);
    if (before?.status !== status) swarmDebug('status', { label: before?.label ?? agentId, previousStatus: before?.status ?? null, status }, workspaceId);
    if (status === 'error' && before?.status !== 'error') this.scheduleMemoryKeep(workspaceId);
    store.setAgentStatus(workspaceId, agentId, status);
    if (status === 'running') this.reconcileRunningScheduling(workspaceId, agentId);
    const s = this.swarm(workspaceId);
    const a = this.agent(workspaceId, agentId);
    if (!s || !a) return;
    if (status === 'error' && before?.status !== 'error') toast('error', `${a.label} exited with an error.`);
    if (a.wslPlanId) return;
    if (a.providerState || status !== 'idle' || s.status === 'completed' || this.halted.has(workspaceId) || this.watchOnly.has(workspaceId) || !a.sessionId) return;
    if (!mayNudgeUnprompted({ role: a.role, hasLiveTask: !!a.currentTaskId })) return;
    const scope = this.scopeOf(s);
    void (async () => {
      const names = await this.unreadMailNames(s, a.label);
      if (names === undefined) { swarmDebug('nudge-inbox-unknown', { agent: a.label }, workspaceId); return; }
      const unread = names.length > 0;
      const pending = await hasNudge(s.rootPath, scope, a.label);
      if (!unread) {
        if (pending) { swarmDebug('nudge-stale', { agent: a.label }, workspaceId); await clearNudge(s.rootPath, scope, a.label); }
        return;
      }
      if (this.swarm(workspaceId)?.status === 'completed' || this.halted.has(workspaceId) || this.watchOnly.has(workspaceId)) return;
      const answer = await wakeBudget.view(workspaceId, scope, a.label);
      const current = () => {
        const c = this.currentFor(workspaceId, scope, { agentId: a.id });
        const ag = c?.agent;
        return ag && ag.status === 'idle' && !!ag.sessionId && !ag.providerState && !ag.wslPlanId
          && mayNudgeUnprompted({ role: ag.role, hasLiveTask: !!ag.currentTaskId }) && this.budgetAnswerLive(workspaceId, answer) ? ag : undefined;
      };
      const live = current();
      if (!live) return;
      if (!answer.canWake) {
        const thresholds = (await wakeBudget.snapshot(workspaceId, scope)).thresholds;
        const still = current();
        if (!still) return;
        this.suppress(workspaceId, still, 'wake', thresholds);
        await clearNudge(s.rootPath, scope, a.label);
        return;
      }
      const ok = await this.wakeAgent(workspaceId, live, this.catchUpWakeText(live), true, 'catch-up');
      if (ok) await clearNudge(s.rootPath, scope, a.label);
    })().catch(() => {});
  }

  private async onHeartbeatStale(workspaceId: string, agentId: string): Promise<void> {
    const s = this.swarm(workspaceId);
    const a = this.agent(workspaceId, agentId);
    if (a?.wslPlanId) return;
    if (!s || s.status === 'completed' || !a || a.providerState || a.scheduling === 'parked' || a.scheduling === 'queued' || !a.currentTaskId || !a.sessionId || this.stopping.has(agentId) || this.halted.has(workspaceId) || this.watchOnly.has(workspaceId)) return;
    if (!automaticSwarmProgressAllowed()) return;
    const movable = s.tasks.filter((t) => key(t.ownerAgentLabel ?? '') === key(a.label)
      && t.status !== 'done' && t.status !== 'cancelled' && t.status !== 'review' && t.status !== 'blocked');
    if (movable.length === 0) { this.policyFor(workspaceId).stuckStrikes.delete(key(a.label)); return; }
    const task = movable.find((t) => t.id === a.currentTaskId)?.id ?? movable[0].id;
    const processId = useTerminalStore.getState().sessions.find(t => t.id === a.sessionId)?.runtimeProcessId;
    const ownsCurrent = () => {
      const current = this.agent(workspaceId, agentId);
      const terminal = useTerminalStore.getState().sessions.find(t => t.id === a.sessionId);
      return !!current && current.sessionId === a.sessionId && !!terminal
        && terminal.runtimeProcessId === processId && ownsSwarmTerminal(workspaceId, current, terminal);
    };
    if (!ownsCurrent()) return;
    if (hasOperatorPermissionPending(a.sessionId)) {
      this.policyFor(workspaceId).stuckStrikes.delete(key(a.label));
      return;
    }
    if (awaitingPermissionMenu(a.sessionId, this.menuTails.tail(a.sessionId), a.agentType) || !this.menuTails.witnessed(a.sessionId)) return;
    const p = this.policyFor(workspaceId);
    if (await this.cliGone(a)) { if (ownsCurrent()) await this.retireDeadCli(workspaceId, a); return; }
    if (!ownsCurrent() || this.agent(workspaceId, agentId)?.providerState) return;
    const strikes = (p.stuckStrikes.get(key(a.label)) ?? 0) + 1;
    p.stuckStrikes.set(key(a.label), strikes);
    emitSwarmEvent({ type: 'stuck', workspaceId, agentId, label: a.label, taskId: task, strikes });
    if (strikes <= 2) {
      const result = await pasteInstruction(a.sessionId, a.pid, `Task ${task} has not moved for a while. If you are on it, leave a line with sp-swarm task update --id ${task} --note "...". If you cannot go on, set it to blocked and tell the Coordinator why.`, {
        canWrite: () => ownsCurrent()
          && !this.agent(workspaceId, agentId)?.providerState
          && !this.halted.has(workspaceId) && !this.watchOnly.has(workspaceId),
      });
      if (result !== 'written') return;
      useSwarmStore.getState().updateAgent(workspaceId, agentId, { activityText: 'Looks stuck, asked for a status note' });
    }
    if (strikes === 2) {
      toast('warning', `${a.label} has gone quiet on task ${task}. Studio told the coordinator, who can free it up or move the work.`);
      const coord = s.agents.find((x) => x.role === 'coordinator')?.label;
      if (coord && coord !== a.label) {
        sendSwarmMail({ rootPath: s.rootPath, scopeId: this.scopeOf(s), targets: [coord], from: SYSTEM_LABEL, type: 'message',
          body: `${a.label} has been silent on task ${task} for several minutes, even after nudges. Clear what is blocking it, give the task to someone else, or split it up.` }).catch(() => {});
      }
    }
    if (strikes >= 3) {
      if (isStuckAutoStopEnabled()) {
        toast('info', `Studio closed ${a.label}: task ${task} sat still through every nudge. The coordinator can hand that task to another agent.`);
        await this.stopAll(workspaceId, { agentIds: new Set([agentId]), mode: 'graceful', activityText: 'Stopped after nudges brought no progress', reason: 'swarm-stuck-agent' });
      } else if (strikes === 3) {
        toast('warning', `Task ${task} is not moving and ${a.label} has ignored every nudge. Close it yourself, or turn on "Close agents that go silent" under Agents in Settings.`);
      }
    }
  }


  private busyAgentIds(): Set<string> {
    return new Set([...this.launching, ...this.stopping]);
  }


  private async ensureBoard(workspaceId: string): Promise<string | undefined> {
    const s = this.swarm(workspaceId);
    if (!s) return undefined;
    try {
      const res = await resolveProjectBoard({ rootPath: s.rootPath, projectId: s.projectId });
      if (!res.ok || !res.project) { console.warn('[swarm] project board unresolved', res.error); return undefined; }
      const now = this.swarm(workspaceId);
      if (!now || now.rootPath !== s.rootPath || now.projectId !== s.projectId) return undefined;
      if (now.boardProjectId !== res.project.id) useSwarmStore.getState().upsertSwarm({ ...now, boardProjectId: res.project.id, boardTaskIds: {} });
      return res.project.id;
    } catch (error) {
      console.warn('[swarm] project board resolution failed', error);
      return undefined;
    }
  }

  private async syncBoard(workspaceId: string): Promise<void> {
    if (this.boardSyncBusy.has(workspaceId)) { this.boardSyncAgain.add(workspaceId); return; }
    this.boardSyncBusy.add(workspaceId);
    try {
      const requested = this.swarm(workspaceId);
      if (!requested) return;
      const projectId = await this.ensureBoard(workspaceId);
      const s = this.swarm(workspaceId);
      if (!projectId || !s) return;
      if (s.boardProjectId !== projectId || s.rootPath !== requested.rootPath
        || s.projectId !== requested.projectId || s.createdAt !== requested.createdAt) {
        this.boardSyncAgain.add(workspaceId);
        return;
      }
      const { map, changed, changedCardIds } = await syncPlanBoard(s, projectId, window.spalestudio);
      const now = this.swarm(workspaceId);
      if (!now) return;
      if (now.boardProjectId !== projectId || now.rootPath !== s.rootPath
        || now.projectId !== s.projectId || now.createdAt !== s.createdAt) {
        this.boardSyncAgain.add(workspaceId);
        return;
      }
      for (const id of changedCardIds) noteBoardUserAction(id);
      if (JSON.stringify(now.boardTaskIds ?? {}) !== JSON.stringify(map)) useSwarmStore.getState().upsertSwarm({ ...now, boardTaskIds: map });
      if (changed) {
        swarmDebug('board', { changedCardIds }, workspaceId);
        await recordBoardUse(projectId);
        window.dispatchEvent(new CustomEvent(BOARD_CHANGED_EVENT, { detail: projectId }));
      }
    } catch (e) {
      console.warn('[swarm] board sync failed', e);
    } finally {
      this.boardSyncBusy.delete(workspaceId);
      if (this.boardSyncAgain.delete(workspaceId)) void this.syncBoard(workspaceId);
    }
  }

  private memoryKeepTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private memoryKeptAt = new Map<string, number>();

  scheduleMemoryKeep(workspaceId: string): void {
    const t = this.memoryKeepTimers.get(workspaceId);
    if (t) clearTimeout(t);
    this.memoryKeepTimers.set(workspaceId, setTimeout(() => {
      this.memoryKeepTimers.delete(workspaceId);
      void this.keepMemoryNow(workspaceId);
    }, 8_000));
  }

  private memoryKeeping = new Set<string>();

  private async keepMemoryNow(workspaceId: string): Promise<void> {
    const s = this.swarm(workspaceId);
    if (!s) return;
    if (this.memoryKeeping.has(workspaceId)) return;
    this.memoryKeeping.add(workspaceId);
    this.memoryKeptAt.set(workspaceId, Date.now());
    try {
      const r = await keepSwarmMemory(this.swarm(workspaceId) ?? s);
      if (r === 'written') this.postLifecycleLine(workspaceId, 'status', `Swarm note kept in SpaleMemory.`);
    } catch (error) {
      swarmDebug('memory', { failed: error instanceof Error ? error.message : 'checkpoint failed' }, workspaceId);
    } finally {
      this.memoryKeeping.delete(workspaceId);
    }
  }

  private memoryCheckpointTick(now: number): void {
    for (const ws of this.attached) {
      const s = this.swarm(ws);
      if (!s || s.status !== 'active') continue;
      const last = this.memoryKeptAt.get(ws) ?? s.createdAt;
      if (now - last < MEMORY_CHECKPOINT_MS) continue;
      this.memoryKeptAt.set(ws, now);
      void this.keepMemoryNow(ws);
    }
  }

  private postLifecycleLine(workspaceId:string,type:'worker_done'|'status',content:string):void {
    const s=this.swarm(workspaceId);
    if(!s) return;
    void sendSwarmMail({rootPath:s.rootPath,scopeId:this.scopeOf(s),targets:[OPERATOR_LABEL],from:SYSTEM_LABEL,type,body:content})
      .then(async id=>{await useSwarmStore.getState().addMessage({id,workspaceId,fromAgentId:SYSTEM_LABEL,fromAgentLabel:SYSTEM_LABEL,toAgentId:OPERATOR_LABEL,toAgentLabel:OPERATOR_LABEL,content,timestamp:Date.now(),type,read:true});})
      .catch(error=>{console.warn('[swarm] lifecycle note could not be saved',error);toast('error','A swarm history entry could not be saved. Check available disk space.');});
  }

  private markRespawned(p: Policy, s: SwarmRecord, label: string, taskId: string): void {
    p.respawnedForTask.add(taskId);
    for (const t of s.tasks) {
      if (!t.ownerAgentLabel || key(t.ownerAgentLabel) !== key(label)) continue;
      if (t.status === 'done' || t.status === 'cancelled' || t.status === 'blocked') continue;
      p.respawnedForTask.add(t.id);
    }
  }

  private completeMission(workspaceId: string): void {
    const s = this.swarm(workspaceId);
    if (!s || this.halted.has(workspaceId) || s.status === 'completed') return;
    this.clocks.delete(workspaceId);
    useSwarmStore.getState().markCompleted(workspaceId);
    this.scheduleMemoryKeep(workspaceId);
  }

  private continuedAt = new Map<string, number>();

  private continueMission(workspaceId: string): void {
    const s = this.swarm(workspaceId);
    if (!s || s.status !== 'completed' || this.halted.has(workspaceId)) return;
    const now = Date.now();
    this.continuedAt.set(workspaceId, now);
    this.clocks.set(workspaceId, newBudgetClock(now, getBudgetMinutes() * 60_000));
    useSwarmStore.getState().upsertSwarm({ ...s, status: 'active', completedAt: undefined });
    this.ensureWatchers(this.swarm(workspaceId)!);
  }

  private async respawnForTask(workspaceId: string, a: SwarmAgent, taskId: string, taskTitle?: string): Promise<void> {
    const s = this.swarm(workspaceId);
    if (!s) return;
    const scope = this.scopeOf(s);
    const back = backForTaskText(taskTitle, taskId);
    useSwarmStore.getState().updateAgent(workspaceId, a.id, {
      status: 'idle', activityText: back, lastSessionId: a.sessionId ?? a.lastSessionId, sessionId: undefined, pid: undefined,
    });
    emitSwarmEvent({ type: 'respawn', workspaceId, agentId: a.id, label: a.label, why: 'task' });
    if (a.sessionId) {
      try { window.spalestudio.terminalClose(a.sessionId); } catch { }
      useTerminalStore.getState().removeSession(a.sessionId);
    }
    if (s.status === 'completed') useSwarmStore.getState().upsertSwarm({ ...this.swarm(workspaceId)!, status: 'active', completedAt: undefined });
    this.postLifecycleLine(workspaceId, 'status', backChatLine(a.label, taskTitle, taskId));
    await this.launchAgents(workspaceId, [a.id], {
      resumeSessions: true,
      automaticWhy: 'task',
      spawningText: back,
      catchUp: buildSwarmTaskCatchUpNudge({ agentLabel: a.label, role: a.role, swarmScopeId: scope, rootPath: s.rootPath, taskId, taskTitle, ...this.skillsOf(s) }),
      promptFor: (x) => buildSwarmTaskPrompt({ rootPath: s.rootPath, agentLabel: x.label, role: x.role, taskId, taskTitle, swarmScopeId: scope, ...this.skillsOf(s) }),
    });
  }

  private async resumeStaleAssignments(workspaceId: string): Promise<void> {
    if (this.halted.has(workspaceId)) return;
    const s = this.swarm(workspaceId);
    if (!s || s.status === 'completed') return;
    const p = this.policyFor(workspaceId);
    const scope = this.scopeOf(s);
    const handled = new Set<string>();
    for (const t of s.tasks) {
      if (!t.ownerAgentLabel || t.status === 'done' || t.status === 'cancelled' || t.status === 'blocked') continue;
      const k = key(t.ownerAgentLabel);
      if (handled.has(k)) continue;
      const matches = s.agents.filter((a) => key(a.label) === k);
      if (matches.length !== 1) continue;
      const a = matches[0];
      if (a.wslPlanId) continue;
      if (!this.automaticAllowed('task')) continue;
      const seen = { updatedAt: this.swarm(workspaceId)?.tasks.find((x) => x.id === t.id)?.updatedAt, title: t.title };
      const answer = await wakeBudget.view(workspaceId, scope, a.label);
      const cur = this.currentFor(workspaceId, scope, { why: 'task', agentId: a.id, task: { id: t.id, live: TASK_HELD_BY_OWNER, ownerKey: k } });
      if (!cur) continue;
      const reaction = assignmentReaction({
        owner: { status: cur.agent.status, hasSession: !!cur.agent.sessionId, busy: this.busyAgentIds().has(a.id) },
        alreadyRespawnedForTask: p.respawnedForTask.has(t.id),
        canWake: answer.canWake,
      });
      if (reaction === 'start') {
        handled.add(k);
        this.markRespawned(p, cur.s, a.label, t.id);
        await this.startStandbyAgent(workspaceId, cur.agent, { taskId: t.id, taskTitle: this.taskTitle(seen, cur.task!) });
        continue;
      }
      if (reaction !== 'respawn' || !this.budgetAnswerLive(workspaceId, answer)) continue;
      handled.add(k);
      const dec = await wakeBudget.charge(workspaceId, scope, a.label, 'respawn-wake');
      const after = this.currentFor(workspaceId, scope, { why: 'task', agentId: a.id, task: { id: t.id, live: TASK_HELD_BY_OWNER, ownerKey: k } });
      const stillRespawn = !!after && assignmentReaction({
        owner: { status: after.agent.status, hasSession: !!after.agent.sessionId, busy: this.busyAgentIds().has(a.id) },
        alreadyRespawnedForTask: p.respawnedForTask.has(t.id),
        canWake: dec.allowed,
      }) === 'respawn';
      if (dec.allowed && this.budgetAnswerLive(workspaceId, dec) && after && stillRespawn) {
        this.markRespawned(p, after.s, a.label, t.id);
        await this.respawnForTask(workspaceId, after.agent, t.id, this.taskTitle(seen, after.task!));
      }
    }
  }


  private permissionClockPause = new Map<string, number>();

  private async guardrailTick(): Promise<void> {
    this.memoryCheckpointTick(Date.now());
    if (this.attached.size > 0 || this.watchOnly.size > 0) {
      const live = await this.readLiveTerminals();
      const busy = this.busyAgentIds();
      for (const ws of new Set([...this.attached, ...this.watchOnly])) reconcileWithLiveTerminals(await this.liveTerminalIds(ws, live), ws, busy);
    }
    this.reconcileMonitorTracking();
    const sessionIds = this.swarmSessionIds();
    this.menuTails.prune(sessionIds);
    for (const sessionId of this.parkedInputWitness.keys()) if (!sessionIds.has(sessionId)) this.parkedInputWitness.delete(sessionId);
    for (const sessionId of this.freshLines.keys()) if (!sessionIds.has(sessionId)) this.freshLines.delete(sessionId);
    await this.flushHeldPastes();
    for (const ws of this.attached) {
      for (const a of this.swarm(ws)?.agents ?? []) {
        if(this.yieldCheckpoints.has(a.id)) void this.tryYield(ws,a.id);
      }
    }
    const now = Date.now();
    for (const [ws, clock] of this.clocks) {
      const s = this.swarm(ws);
      const configuredBudget = getBudgetMinutes() * 60_000;
      if (clock.lastFiredPhase !== 'graceful-stop' && clock.budgetMs !== configuredBudget) {
        clock.budgetMs = configuredBudget;
        clock.lastFiredPhase = 'none';
      }
      const waitingForOperator = s?.agents.some(a => hasOperatorPermissionPending(a.sessionId))
        || useSwarmStore.getState().choices.some(r => r.workspaceId === ws && r.expiresAt > now);
      if (waitingForOperator && clock.lastFiredPhase !== 'graceful-stop') {
        if (!this.permissionClockPause.has(ws)) this.permissionClockPause.set(ws, now);
        continue;
      }
      const pausedAt = this.permissionClockPause.get(ws);
      if (pausedAt !== undefined) {
        clock.launchedAt += Math.max(0, now - pausedAt);
        this.permissionClockPause.delete(ws);
      }
      if (clock.lastFiredPhase === 'graceful-stop') {
        if (nextBudgetPhase(clock, now) === 'hard-stop') {
          for (const sid of clock.gracefulStoppedSessionIds) { try { window.spalestudio.terminalClose(sid); } catch { } }
          markPhaseFired(clock, 'hard-stop', now);
          this.clocks.delete(ws);
        }
        continue;
      }
      if (!s || s.status === 'completed' || !s.agents.some((a) => a.sessionId && a.status !== 'done' && a.status !== 'error')) {
        if (!s || s.status === 'completed') this.clocks.delete(ws);
        continue;
      }
      const scope = this.scopeOf(s);
      const coord = s.agents.find((a) => a.role === 'coordinator')?.label;
      const phase = nextBudgetPhase(clock, now);
      if (phase === 'warn') {
        if (coord) sendSwarmMail({ rootPath: s.rootPath, scopeId: scope, targets: [coord], from: SYSTEM_LABEL, type: 'message',
          body: `This swarm has about ${minutesLeft(clock, now)} minutes left. Assign nothing new. Take every open task to done or blocked, and get ready to send swarm_complete.` }).catch(() => {});
        markPhaseFired(clock, 'warn', now);
        continue;
      }
      if (phase === 'wrap-up') {
        sendSwarmMail({ rootPath: s.rootPath, scopeId: scope, targets: s.agents.map((a) => a.label), from: SYSTEM_LABEL, type: 'message',
          body: 'Time is nearly up. Finish the step you are on and pick up nothing new. Coordinator: close the mission now with swarm_complete, saying what is finished and what is not.' }).catch(() => {});
        markPhaseFired(clock, 'wrap-up', now);
        continue;
      }
      if (phase === 'graceful-stop') {
        clock.gracefulStoppedSessionIds = s.agents.map((a) => a.sessionId).filter((x): x is string => !!x);
        toast('info', 'This swarm reached its run time limit and is closing its agents. Resume the mission for a new run, or raise the limit in Settings → Agents.');
        markPhaseFired(clock, 'graceful-stop', now);
        await this.stopAll(ws, { mode: 'graceful', haltWorkspace: true, activityText: 'Stopped at the run time limit', reason: 'swarm-budget-exhausted' });
        continue;
      }
      const cur = this.swarm(ws);
      if (!cur) continue;
      if (!isAutoCompleteEnabled()) continue;
      const allTasksDone = cur.tasks.length > 0 && cur.tasks.every((t) => t.status === 'done' || t.status === 'cancelled');
      const allGoalsDone = allGoalsSettled(cur.goals, cur.tasks);
      const allAgentsQuiet = cur.agents.every((a) => a.status === 'idle' || a.status === 'done' || a.status === 'error' || a.status === 'standby');
      const allAgentsDone = cur.agents.length > 0 && cur.agents.every((a) => a.status === 'done' || a.status === 'error' || a.status === 'standby');
      const action = settleAction(clock, { allTasksDone, allGoalsDone, allAgentsQuiet, allAgentsDone, taskCount: cur.tasks.length, now });
      if (action === 'mail-coordinator') {
        if (coord) sendSwarmMail({ rootPath: s.rootPath, scopeId: scope, targets: [coord], from: SYSTEM_LABEL, type: 'message',
          body: 'Every task is closed and no agent is working. If the mission still needs work, create and assign it. If not, check the acceptance criteria and send swarm_complete to @all and to @operator now.' }).catch(() => {});
        markCoordinatorMailed(clock, now);
      } else if (action === 'auto-complete') {
        toast('success', 'All tasks are done. The agents remain ready for your next message.');
        this.completeMission(ws);
      }
    }
  }

  private async respawnReviewer(workspaceId: string, r: SwarmAgent, taskId: string, taskTitle?: string): Promise<void> {
    const s = this.swarm(workspaceId);
    if (!s) return;
    const scope = this.scopeOf(s);
    const back = `Back to review: ${taskTitle ?? taskId}`;
    useSwarmStore.getState().updateAgent(workspaceId, r.id, { status: 'idle', activityText: back, lastSessionId: r.sessionId ?? r.lastSessionId, sessionId: undefined, pid: undefined });
    emitSwarmEvent({ type: 'respawn', workspaceId, agentId: r.id, label: r.label, why: 'task' });
    if (s.status === 'completed') useSwarmStore.getState().upsertSwarm({ ...this.swarm(workspaceId)!, status: 'active', completedAt: undefined });
    this.postLifecycleLine(workspaceId, 'status', `**${r.label} is back** to review ${taskTitle ? `"${taskTitle}"` : taskId}.`);
    const title = taskTitle?.trim() ? `: "${taskTitle.trim()}"` : '';
    await this.launchAgents(workspaceId, [r.id], {
      resumeSessions: true,
      automaticWhy: 'review',
      spawningText: back,
      catchUp: `[SpaleStudio] ${r.label}: you are back because task ${taskId}${title} is waiting for review. \`sp-swarm task list\` shows what is waiting. Check each one against its acceptance criteria the way your role says to, and skip whatever you have already reviewed.${this.skillsNudge(s, r)}`,
      promptFor: (x) => this.buildPrompt(s, x) + buildSwarmStandbyStartNote({ agentLabel: x.label, taskTitle, forReview: true }),
    });
  }

  private skillsNudge(s: SwarmRecord, a: SwarmAgent): string {
    const names = swarmSkillNames(this.skillsOf(s), a.role);
    return names.length > 0 ? ` The active swarm skills still bind this work: ${names.join(', ')}.` : '';
  }


  private async cliGone(a: SwarmAgent): Promise<boolean> {
    if (a.wslPlanId) {
      const terminal = useTerminalStore.getState().sessions.find(t => t.id === a.sessionId);
      return !!terminal && !!a.archiveId && terminal.archiveId === a.archiveId
        && terminal.workspaceId === a.workspaceId && terminal.pid === a.pid
        && terminal.cwd === a.cwd && terminal.runtimeState === 'ended';
    }
    if (!a.sessionId || !a.pid || a.status === 'spawning') return false;
    return (await processHasChildren(a.pid)) === false;
  }

  private async retireDeadCli(workspaceId: string, a: SwarmAgent): Promise<void> {
    if (this.stopping.has(a.id) || this.launching.has(a.id)) return;
    if (a.wslPlanId) {
      if (!await this.cliGone(a)) return;
      const reason = 'WSL process exited; prepare a fresh reviewed launch to start again';
      if (a.activityText !== reason) {
        useSwarmStore.getState().updateAgent(workspaceId, a.id, { status: a.status === 'error' ? 'error' : 'done', activityText: reason });
        this.postLifecycleLine(workspaceId, 'status', `**${a.label}'s WSL process exited** — a fresh reviewed launch is required to start again.`);
      }
      return;
    }
    const terminal = useTerminalStore.getState().sessions.find(t => t.id === a.sessionId);
    if (terminal && !ownsSwarmTerminal(workspaceId, a, terminal)) return;
    swarmDebug('cli-dead', { label: a.label }, workspaceId);
    const s = this.swarm(workspaceId);
    if (!s) return;
    const p = this.policyFor(workspaceId);
    for (const t of s.tasks) if (t.ownerAgentLabel && key(t.ownerAgentLabel) === key(a.label)) p.respawnedForTask.delete(t.id);
    await this.stopAll(workspaceId, { agentIds: new Set([a.id]), mode: 'hard', activityText: 'CLI exited — comes back with its next task', reason: 'cli-gone' });
    this.postLifecycleLine(workspaceId, 'status', `**${a.label}'s CLI exited** — its terminal was closed; it comes back when a task is assigned to it.`);
    const s1 = this.swarm(workspaceId);
    if (s1 && a.role === 'coordinator' && s1.status !== 'completed' && !this.halted.has(workspaceId)) {
      const scope = this.scopeOf(s1);
      const dec = await wakeBudget.charge(workspaceId, scope, a.label, 'respawn-wake');
      const cur = this.currentFor(workspaceId, scope, { agentId: a.id, roles: ['coordinator'] });
      const coordRelaunchable = !!cur && !cur.agent.sessionId && cur.agent.status !== 'running' && cur.agent.status !== 'spawning';
      if (dec.allowed && this.budgetAnswerLive(workspaceId, dec) && cur && coordRelaunchable) {
        const back = cur.agent;
        useSwarmStore.getState().updateAgent(workspaceId, a.id, { status: 'idle', activityText: 'Back after its CLI exited' });
        emitSwarmEvent({ type: 'respawn', workspaceId, agentId: a.id, label: a.label, why: 'mail' });
        this.postLifecycleLine(workspaceId, 'status', `**${a.label} is back** after its CLI exited.`);
        await this.launchAgents(workspaceId, [a.id], {
          resumeSessions: true,
          spawningText: 'Back after its CLI exited',
          catchUp: buildSwarmResumeCatchUpNudge({ agentLabel: back.label, role: back.role, swarmScopeId: scope, rootPath: s1.rootPath, inboxInjected: hookInjectsInbox(back.agentType), ...this.skillsOf(s1) }),
          promptFor: (x) => buildSwarmResumePrompt({ rootPath: s1.rootPath, agentLabel: x.label, role: x.role, fromLabel: SYSTEM_LABEL, swarmScopeId: scope, inboxInjected: hookInjectsInbox(x.agentType), ...this.skillsOf(s1) }),
        });
        return;
      }
      if (!dec.allowed && this.budgetAnswerLive(workspaceId, dec)) this.suppress(workspaceId, a, 'respawn', dec.thresholds);
    }
    void this.resumeStaleAssignments(workspaceId);
  }


  private async acceptYield(workspaceId:string,m:SwarmMessage):Promise<void> {
    const s=this.swarm(workspaceId),a=s?.agents.find(a=>a.label===m.fromAgentLabel);
    const parsed=parseYieldBody(m.content);
    if(!s || !a?.signedMail || !a.sessionId || !parsed || parsed.nonce!==a.resourceNonce || m.unverified || this.watchOnly.has(workspaceId)) return;
    if(parsed.at<(a.startedAt??0) || parsed.at>Date.now()+1000) return;
    this.yieldCheckpoints.set(a.id,{nonce:parsed.nonce,sessionId:a.sessionId,messageId:m.id,at:parsed.at,body:parsed.checkpoint});
    await this.tryYield(workspaceId,a.id);
  }

  private async tryYield(workspaceId:string,agentId:string):Promise<void> {
    if(this.yieldBusy.has(agentId)) return;
    const s=this.swarm(workspaceId),a=this.agent(workspaceId,agentId),c=this.yieldCheckpoints.get(agentId);
    if(!s || !a?.sessionId || a.cooperativeHandoff!==true || !c || this.launching.has(agentId) || this.waking.has(agentId)) return;
    const sessionId=a.sessionId;
    const processId = useTerminalStore.getState().sessions.find(t => t.id === sessionId)?.runtimeProcessId;
    const eligible=(ownStop=false)=> {
      if(this.yieldCheckpoints.get(agentId)!==c) return false;
      const current=this.agent(workspaceId,agentId),term=terminalInstances.get(sessionId);
      return canRetireCheckpoint({checkpoint:this.yieldCheckpoints.get(agentId),nonce:current?.resourceNonce,sessionId:current?.sessionId,
        turnStoppedAt:this.stoppedTurns.get(sessionId),focused:!!term?.element?.contains(document.activeElement),
        promptOpen:awaitingPermissionMenu(sessionId,this.menuTails.tail(sessionId),a.agentType)||!!useSubagentStore.getState().byParent?.[agentId]?.some(sub=>sub.endedAt===undefined),
        lastInteractionAt:Math.max(0,...(this.swarm(workspaceId)?.tasks??[]).filter(t=>t.ownerAgentLabel===a.label).map(t=>t.updatedAt)),
        cancelled:this.halted.has(workspaceId)||this.watchOnly.has(workspaceId)||(!ownStop&&this.stopping.has(agentId)),persisted:true});
    };
    if(!eligible()) return;
    this.yieldBusy.add(agentId);
    try {
      if(!eligible()) return;
      await saveSwarm({...s,agents:s.agents.map(x=>x.id===agentId?{...x,resourceCheckpoint:c.body}:x)});
      if(!eligible()) return;
      useSwarmStore.getState().updateAgent(workspaceId,agentId,{resourceCheckpoint:c.body});
      const stoppedAt = this.stoppedTurns.get(sessionId)!;
      const parked = await parkTerminalExecution(sessionId, c.at, stoppedAt);
      if (!parked.ok) {
        if (eligible()) useSwarmStore.getState().updateAgent(workspaceId, agentId, {
          resourceReason: parked.reason, activityText: parked.reason || 'Waiting in the existing CLI',
        });
        return;
      }
      const current = this.agent(workspaceId, agentId);
      const terminal = useTerminalStore.getState().sessions.find(t => t.id === sessionId);
      if (current?.sessionId !== sessionId || current.resourceNonce !== a.resourceNonce
        || !terminal || terminal.runtimeProcessId !== processId || this.halted.has(workspaceId)) return;
      useSwarmStore.getState().updateAgent(workspaceId,agentId,{status:'idle',scheduling:'parked',resourceReason:undefined,
        activityText:'Waiting in the existing CLI; assigned work resumes when resources allow'});
      swarmDebug('scheduling', { label: a.label, scheduling: 'parked' }, workspaceId);
      if (this.yieldCheckpoints.get(agentId) === c) this.yieldCheckpoints.delete(agentId);
      if (this.stoppedTurns.get(sessionId) === stoppedAt) this.stoppedTurns.delete(sessionId);
    } catch(error) {console.warn('[swarm] handoff retained its live session',error);}
    finally {this.yieldBusy.delete(agentId);this.stopping.delete(agentId);}
  }

  private async startStandbyAgent(workspaceId: string, a: SwarmAgent, why: { taskId?: string; taskTitle?: string; fromLabel?: string; forReview?: boolean }): Promise<void> {
    const s = this.swarm(workspaceId);
    if (!s || this.launching.has(a.id) || this.stopping.has(a.id) || this.halted.has(workspaceId)) return;
    if (this.agent(workspaceId, a.id)?.status !== 'standby') return;
    const reason: 'task' | 'mail' | 'review' = why.forReview ? 'review' : why.taskId ? 'task' : 'mail';
    const explicit = why.fromLabel === OPERATOR_LABEL;
    if (!explicit && !this.automaticAllowed(reason)) return;
    const text = why.forReview
      ? `Starting to review${why.taskTitle ? `: ${why.taskTitle}` : ''}`
      : why.taskId ? `Starting for: ${why.taskTitle ?? why.taskId}` : `Starting for a message from ${why.fromLabel ?? 'the operator'}`;
    useSwarmStore.getState().updateAgent(workspaceId, a.id, { status: 'idle', activityText: text });
    await this.launchAgents(workspaceId, [a.id], {
      spawningText: text,
      automaticWhy: explicit ? undefined : reason,
      promptFor: (x) => this.buildPrompt(s, x) + buildSwarmStandbyStartNote({ agentLabel: x.label, taskId: why.taskId, taskTitle: why.taskTitle, fromLabel: why.fromLabel, forReview: why.forReview }),
    });
    const current = this.agent(workspaceId, a.id);
    if (!current?.sessionId) {
      if (current?.status === 'idle' && current.activityText === text && !this.launching.has(a.id)) {
        useSwarmStore.getState().updateAgent(workspaceId, a.id, {
          status: 'standby', activityText: a.activityText,
          scheduling: a.scheduling, resourceReason: a.resourceReason,
        });
      }
      return;
    }
    if (current.status === 'error' || current.status === 'done') return;
    emitSwarmEvent({ type: 'start', workspaceId, agentId: a.id, label: a.label, why: reason });
    this.postLifecycleLine(workspaceId, 'status', `**${a.label} started** ${text.replace(/^Starting /, '')}.`);
  }


  private mailWakeText(a: SwarmAgent, from: string): string {
    return hookInjectsInbox(a.agentType)
      ? `Mail from ${from}: follow the inbox above.`
      : `Mail from ${from}: run sp-mail check --consume and act on it.`;
  }

  private taskWakeText(a: SwarmAgent, taskId: string, taskTitle?: string): string {
    const title = taskTitle ? `: "${taskTitle}"` : '';
    return hookInjectsInbox(a.agentType)
      ? `You have task ${taskId}${title}. Its acceptance is in sp-swarm task list --owner "${a.label}". Read any mail above and start.`
      : `You have task ${taskId}${title}. Its acceptance is in sp-swarm task list --owner "${a.label}", and your mail in sp-mail check --consume. Read both and start.`;
  }

  private catchUpWakeText(a: SwarmAgent): string {
    return hookInjectsInbox(a.agentType)
      ? 'New mail: follow the inbox above.'
      : 'New mail: run sp-mail check --consume and act on it.';
  }

  private reviewWakeText(a: SwarmAgent, taskId: string, taskTitle?: string): string {
    const title = taskTitle ? `: "${taskTitle}"` : '';
    return `Task ${taskId}${title} is waiting for review. sp-swarm task list shows what is waiting. Check each one against its acceptance criteria the way your role says to.${hookInjectsInbox(a.agentType) ? '' : ' Anything written to you is in sp-mail check --consume, so read that first.'}`;
  }


  private async refreshUsage(): Promise<void> {
    const read = window.spalestudio.agentUsageBatch;
    if (!read) return;
    for (const ws of Array.from(this.activeView)) {
      const s = this.swarm(ws);
      if (!s) continue;
      const agents = s.agents.filter((a) => !a.wslPlanId && (a.startedAt || a.usage || a.nativeSessionId));
      if (agents.length === 0) continue;
      try {
        const out = await read(s.rootPath, agents.map((a) => ({
          agentId: a.id, cli: a.agentType, startedAt: a.startedAt ?? a.createdAt,
          since: s.createdAt,
          nativeId: a.nativeSessionId ?? (a.sessionId ? this.nativeIds.get(a.sessionId) : undefined) ?? (a.lastSessionId ? this.nativeIds.get(a.lastSessionId) : undefined),
        })));
        if (!out?.ok) continue;
        const store = useSwarmStore.getState();
        for (const r of out.agents) {
          const a = this.agent(ws, r.agentId);
          if (!a || a.wslPlanId) continue;
          const patch: Partial<SwarmAgent> = {};
          if (r.usage) patch.usage = { ...r.usage, at: Date.now() };
          if (r.nativeId && !a.nativeSessionId) {
            patch.nativeSessionId = r.nativeId;
            if (a.sessionId) this.nativeIds.set(a.sessionId, r.nativeId);
          }
          if (Object.keys(patch).length > 0) store.updateAgent(ws, a.id, patch);
        }
      } catch (e) {
        console.warn('[swarm] usage read failed', e);
      }
    }
  }

  refreshTasks(workspaceId: string): void {
    const s = this.swarm(workspaceId);
    if (!s) return;
    const agents = assignCurrentTasks(s.agents, s.tasks);
    if (agents !== s.agents) useSwarmStore.getState().setAgents(workspaceId, agents);
  }
}

export const swarmController = hotController(new SwarmController());


declare global {
  interface ImportMeta {
    readonly hot?: {
      data: Record<string, unknown>;
      dispose(callback: (data: Record<string, unknown>) => void): void;
      accept(): void;
    };
  }
}

function hotController(next: SwarmController): SwarmController {
  const hot = import.meta.hot;
  if (!hot) return next;
  type Cell = { current: SwarmController; facade: SwarmController; generation: number; repairing: Promise<void> };
  const previous = hot.data.controllerCell as Cell | undefined;
  const cell = previous ?? { current: next, facade: next, generation: 0, repairing: Promise.resolve() };
  if (previous) next.hotRestore(previous.current.hotSnapshot());
  cell.current = next;
  if (!previous) cell.facade = new Proxy(next, {
    get: (_target, property, receiver) => Reflect.get(cell.current, property, receiver),
    set: (_target, property, value) => Reflect.set(cell.current, property, value),
  });
  const generation = ++cell.generation;
  if (previous) {
    const watcherState = hot.data.watcherState as ReturnType<typeof captureSwarmWatcherState> ?? null;
    cell.repairing = cell.repairing.then(async () => {
      await repairSwarmWatchers(watcherState);
      if (cell.generation === generation) await cell.facade.hotResume();
    });
    void cell.repairing.catch(error => console.error('[swarm] hot repair failed; sessions retained', error));
  }
  hot.dispose(data => {
    cell.facade.hotSuspend();
    offSwarmSource(); offPairSource();
    data.controllerCell = cell;
    data.watcherState = captureSwarmWatcherState();
  });
  if (import.meta.hot) import.meta.hot.accept();
  return cell.facade;
}
installAgentFocusRecorder(onTerminalData, stripTerminalCodes);
const offSwarmSource = registerAgentSessionSource((sessionId) => {
  for (const s of Object.values(useSwarmStore.getState().swarms)) {
    const a = s.agents.find((x) => x.sessionId === sessionId);
    if (a) return a.label;
  }
  return null;
});
const offPairSource = registerAgentSessionSource((sessionId) => {
  for (const p of Object.values(usePairStore.getState().pairs)) {
    if (!p) continue;
    if (p.mainSessionId === sessionId) return 'SpaleSpace main';
    if (p.reviewerSessionId === sessionId) return 'SpaleSpace reviewer';
  }
  return null;
});
installAgentUrlWatcher();

const rosterPrints = new Map<string, string>();
useSwarmStore.subscribe((state) => {
  for (const [ws, s] of Object.entries(state.swarms)) {
    if (!s?.rootPath || !s.agents?.length) { rosterPrints.delete(ws); continue; }
    const print = rosterFingerprint(s.agents);
    if (rosterPrints.get(ws) === print) continue;
    const first = !rosterPrints.has(ws);
    rosterPrints.set(ws, print);
    if (first) continue;
    const scope = s.agents.find((a) => a.swarmScopeId)?.swarmScopeId ?? swarmScopeId(s.workspaceId);
    void syncSwarmMailboxAgents(s.rootPath, scope, s.agents).catch(() => { });
  }
});
