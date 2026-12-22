import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { usePanelLifecycleBlocker } from '../../lib/panel-lifecycle-owners';
import { ArrowLeft, Check, Maximize2, Minus, Plus, X } from 'lucide-react';
import type { SwarmAgent, SwarmMessage, SwarmPlanEvent, SwarmRecord } from '../../lib/swarm/types';
import { OPERATOR_LABEL, SYSTEM_LABEL } from '../../lib/swarm/types';
import { swarmController } from '../../lib/swarm/controller';
import { agentPermissionPatch } from '../../lib/swarm/permission-policy';
import { rememberSkipPermissions } from '../../lib/skip-permissions-memory';
import { modeForCli } from './AgentPermissionMenu';
import { SWARM_SELECT_AGENT_EVENT, useSwarmStore } from '../../stores/swarm-store';
import { useTerminalStore } from '../../stores/terminal-store';
import { useFloatingStore } from '../../stores/floating-store';
import { endTerminalIO } from '../../lib/terminal-io';
import { forgetTerminalArchive } from '../../lib/terminal-history';
import { isAway, isWatching, markReadOn, onWindowStateChange, unreadFromAgents } from '../../lib/notify';
import { TerminalPanel } from '../terminal/TerminalPanel';
import { setSwarmAgentView } from '../../lib/swarm/agent-view';
import { SwarmHeader } from './SwarmHeader';
import { WorkflowControls } from './WorkflowControls';
import type { DockTab } from './SwarmHeader';
import { BOARD_SIZE, SwarmBoard, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from './SwarmBoard';
import { FIT_PADDING, LEAST_STAGE, useBoardCamera } from './use-board-camera';
import { boardOnScreen, freeRoom } from './board-room';
import { crowded, inScreenOrder, layoutSwarm } from './swarm-layout';
import type { LayoutRoom } from './swarm-layout';
import { isSubagentTarget, useSubagentStore } from '../../stores/subagent-store';
import { GRID_GAP, NARROW_VIEW_W, SHORT_VIEW_H, sameGridLayout, terminalGridLayout, type TerminalGridLayout } from './terminal-grid';
import { SwarmDock, AgentDetailPane, PlanPane, ChatPane, ActivityPane, RosterPane, MemoryPane, GitPane, MessageModal, useSwarmMemoryUnread } from './SwarmDock';
import type { PlanFocus } from './SwarmDock';
import { SwarmCommandBar } from './SwarmCommandBar';
import { slashCommandName, slashShowsTerminal } from '../../lib/cli-slash-commands';
import { isChatMessage } from './chat-model';
import { chatImageBody, saveChatImages, type ChatImageDraft } from '../../lib/swarm/chat-images';
import { useToastStore } from '../../stores/toast-store';
import { currentGoal, goalHistory, goalPage, latestGoalRevision } from '../../lib/swarm/plan-fold';
import { writeGoalCreatedEvent, writeGoalUpdatedEvent, type GoalCommandMode } from '../../lib/swarm/goal-events';
import { SwarmPlanChanges } from './PlanChangeCard';
import { AlertMark, CheckMark, RoleMark, roleColor } from './SwarmMarks';
import { cachedNote, compactCount, elapsed, freshTokens, isAgentLive, shownAgentStatus, sumUsage, tileStatusLabel, usageTitle } from './swarm-ui';
import { useSwarmStyles } from './swarm-styles';
import { useKeepFocus } from './use-keep-focus';
import type { TerminalContinuation, TerminalSession } from '../../../shared/types';
import { entityOwnerKey, foreignHistoryMessage } from '../../../shared/entity-names';
import { foreignHistoryKeys, isolationLog } from '../../lib/entity-isolation';
import { isDomElement, isTextEntry, useOwnerWindow } from '../../lib/owner-document';
import { Popover } from '../common/Popover';


function ownedSwarmSession(agent: SwarmAgent, sessions: TerminalSession[], workspaceId: string): TerminalSession | undefined {
  const session = agent.sessionId ? sessions.find(candidate => candidate.id === agent.sessionId) : undefined;
  if (!session || (session.workspaceId && session.workspaceId !== workspaceId)) return undefined;
  if (agent.historyKey) return session.historyKey === agent.historyKey ? session : undefined;
  if ((session.cliId || session.resourceProvider || session.resumeCliId) !== agent.agentType) return undefined;
  return agent.archiveId && session.archiveId === agent.archiveId ? session : undefined;
}

const openedHistories = new Set<string>();
const HINT_KEY = 'spale.swarm.hint-dismissed';
const FOOT_OFFSET = 20;
const FINISH_FLASH_MS = 1400;
const FIRST_ROOM: LayoutRoom = { width: 1200, height: 700, centerX: BOARD_SIZE / 2, top: BOARD_SIZE / 2 - 350 };
const MESSAGE_KEY = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform) ? '⌘K' : 'Ctrl K';
const SHORTCUTS: ReadonlyArray<{ doing: string; keys: ReadonlyArray<{ keys: string; action: string }> }> = [
  { doing: 'Tell the swarm something', keys: [
    { keys: `${MESSAGE_KEY} or /`, action: 'Go to the message box' },
  ] },
  { doing: 'Follow one agent', keys: [
    { keys: '← →', action: 'Move to the agent before or after' },
  ] },
  { doing: 'Check on the work', keys: [
    { keys: 'C', action: 'Chat' },
    { keys: 'P', action: 'Plan' },
    { keys: 'A', action: 'Activity' },
    { keys: 'R', action: 'Roster' },
  ] },
  { doing: 'Find your way around the board', keys: [
    { keys: 'Scroll', action: 'Zoom in on what the pointer is over' },
    { keys: '+ −', action: 'Zoom in or out' },
    { keys: '0', action: 'Back to full size' },
    { keys: 'F', action: 'See the whole board' },
  ] },
  { doing: 'Change the tiles', keys: [
    { keys: 'L', action: 'Swap between full and small tiles' },
    { keys: 'Shift L', action: 'Size them to fit the room' },
  ] },
  { doing: 'Get out of something', keys: [
    { keys: 'Esc', action: 'Close the top thing, or let go of the agent' },
    { keys: '?', action: 'Open or close this list' },
  ] },
];

type Density = 'auto' | 'standard' | 'compact';
const DENSITIES: ReadonlyArray<{ key: Density; word: string; note: string }> = [
  { key: 'auto', word: 'Fit the room', note: 'Small tiles only when full ones would be too small to read.' },
  { key: 'standard', word: 'Full tiles', note: 'Every tile shows its task and what it is doing now.' },
  { key: 'compact', word: 'Small tiles', note: 'Every tile shows its name and its state.' },
];

const isTyping = (t: EventTarget | null): boolean => isTextEntry(t);
const keepsArrows = (t: EventTarget | null): boolean => isDomElement(t) && !!t.closest('[role="tablist"], [role="separator"], [role="menu"], [role="listbox"]');

const DebriefCard: React.FC<{ swarm: SwarmRecord; completedAt: number; onViewTerminals?: () => void; onStopAll: () => void; onFocusBar: () => void; onOpenPlan: () => void; onDismiss: () => void; covered: object }> = ({ swarm, completedAt, onViewTerminals, onStopAll, onFocusBar, onOpenPlan, onDismiss, covered }) => {
  const history = useMemo(() => goalHistory(swarm.goals), [swarm.goals]);
  const [selectedRevision, setSelectedRevision] = useState<string>();
  const page = goalPage(history, selectedRevision);
  const latestId = history[history.length - 1]?.eventId;
  useEffect(() => setSelectedRevision(undefined), [latestId]);
  const live = swarm.tasks.filter((t) => t.status !== 'cancelled');
  const done = live.filter((t) => t.status === 'done').length;
  const blocked = live.filter((t) => t.status === 'blocked');
  const halted = swarm.agents.filter((a) => a.status === 'error');
  const hasLive = swarm.agents.some(isAgentLive);
  const spend = sumUsage(swarm.agents.map((a) => a.usage));
  const tone = halted.length > 0 ? 'error' : blocked.length > 0 ? 'blocked' : 'done';
  return (
    <div className="ssv-debrief" {...covered}>
      <div className="ssv-debrief-sheet" data-tone={tone} role="status">
        <div className="ssv-debrief-plate">
          <span className="ssv-debrief-mark">{tone === 'done' ? <CheckMark size={13} /> : <AlertMark size={13} />}</span>
          <span className="ssv-debrief-word">{halted.length > 0 ? 'Swarm stopped' : 'Swarm done'}</span>
          <span className="ssv-debrief-folio">{elapsed(swarm.createdAt, completedAt)}</span>
          <button type="button" className="ssv-icon-btn" onClick={onDismiss} aria-label="Dismiss"><X size={13} /></button>
        </div>
        <div className="ssv-debrief-body">
          <p className="ssv-debrief-brief">{page.entry?.title ?? swarm.goal}</p>
          {history.length > 1 && (
            <nav className="ssv-debrief-revs" aria-label="Mission goal history">
              <button type="button" className="ssv-icon-btn" aria-label="Previous goal" aria-disabled={page.index === 0 || undefined} onClick={() => { if (page.index > 0) setSelectedRevision(history[page.index - 1].eventId); }}>‹</button>
              <span>{page.index + 1}/{history.length}</span>
              <button type="button" className="ssv-icon-btn" aria-label="Next goal" aria-disabled={page.index === history.length - 1 || undefined} onClick={() => { if (page.index < history.length - 1) setSelectedRevision(history[page.index + 1].eventId); }}>›</button>
            </nav>
          )}
          <div className="ssv-debrief-facts">
            <span>{swarm.agents.length} {swarm.agents.length === 1 ? 'agent' : 'agents'}</span>
            {live.length > 0 && <span>{done} of {live.length} {live.length === 1 ? 'task' : 'tasks'}</span>}
            {blocked.length > 0 && <span className="is-danger">{blocked.length} blocked</span>}
            {halted.length > 0 && <span className="is-danger">{halted.map((a) => a.label).join(', ')} halted</span>}
            {spend.fresh > 0 && <span title={usageTitle(spend, 'swarm')}>{compactCount(spend.fresh)} tok</span>}
          </div>
          {blocked.length > 0 && (
            <div className="ssv-debrief-blocked">
              {blocked.slice(0, 3).map((t) => (
                <button key={t.id} type="button" className="ssv-debrief-block" onClick={onOpenPlan} title="Open this in the plan">
                  <span className="ssv-debrief-block-head"><span className="ssv-debrief-gutter"><AlertMark size={13} /></span><b>{t.title}</b></span>
                  {t.blockedReason && <span className="ssv-debrief-block-why">{t.blockedReason}</span>}
                </button>
              ))}
              {blocked.length > 3 && <button type="button" className="ssv-link" onClick={onOpenPlan}>{blocked.length - 3} more in the plan</button>}
            </div>
          )}
          <div className="ssv-debrief-ledger">
            {swarm.agents.map((a) => {
              const owned = live.filter((t) => t.ownerAgentLabel === a.label);
              const closed = owned.filter((t) => t.status === 'done').length;
              const facts: string[] = [];
              if (a.status === 'error') facts.push('halted');
              else if (a.status === 'standby') facts.push('never started');
              else if (owned.length > 0) facts.push(`${closed} of ${owned.length} ${owned.length === 1 ? 'task' : 'tasks'}`);
              const fresh = freshTokens(a.usage);
              if (fresh > 0) facts.push(`${compactCount(fresh)} tok`);
              const cached = fresh > 0 ? cachedNote(a.usage) : null;
              return (
                <div key={a.id} className="ssv-debrief-row" data-error={a.status === 'error' || undefined} style={{ '--tile-accent': roleColor(a.role) } as React.CSSProperties}>
                  <span className="ssv-debrief-gutter">{a.status === 'error' ? <AlertMark size={13} /> : <RoleMark role={a.role} size={13} />}</span>
                  <b>{a.label}</b>
                  <span title={fresh > 0 ? usageTitle(a.usage) : undefined}>{facts.length > 0 ? facts.join(' · ') : shownAgentStatus(a).replaceAll('-', ' ')}{cached && <i className="ssv-usage-cached">{cached}</i>}</span>
                </div>
              );
            })}
          </div>
        </div>
        <div className="ssv-debrief-foot">
          <span className="ssv-debrief-note">{hasLive ? 'The agents are still open, so you can keep going.' : 'Every terminal is closed.'}</span>
          {onViewTerminals && <button type="button" className="ssv-ghost" onClick={onViewTerminals}>{swarm.agentView === 'chat' ? 'Chats' : 'Terminals'}</button>}
          {hasLive && <button type="button" className="ssv-ghost danger" onClick={onStopAll} title="These agents keep a terminal open until you close them here.">Stop all</button>}
          <button type="button" className="ssv-press" onClick={() => { onDismiss(); onFocusBar(); }}>{hasLive ? 'Keep going' : 'New mission'}</button>
        </div>
      </div>
    </div>
  );
};

export interface SwarmViewProps {
  swarm: SwarmRecord;
  isActive: boolean;
}

export const SwarmView: React.FC<SwarmViewProps> = ({ swarm, isActive }) => {
  const ownerWindow = useOwnerWindow();
  useSwarmStyles();
  const ws = swarm.workspaceId;
  const sessions = useTerminalStore((s) => s.sessions);
  const floatingPanels = useFloatingStore(s => s.floatingPanels);
  const detachedSessions = useMemo(() => new Set(Object.values(floatingPanels)
    .filter(panel => panel.component === 'terminal' || panel.component === 'agent')
    .map(panel => panel.config?.sessionId ?? panel.config?.session?.id).filter(Boolean)), [floatingPanels]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panel, setPanel] = useState<DockTab | 'none'>('none');
  const [focusMsg, setFocusMsg] = useState<string | undefined>();
  const [focusTask, setFocusTask] = useState<PlanFocus | undefined>();
  const [modal, setModal] = useState<SwarmMessage | null>(null);
  const [density, setDensity] = useState<Density>('auto');
  const [densityOpen, setDensityOpen] = useState(false);
  const densityRef = useRef<HTMLButtonElement>(null);
  const [terminals, setTerminals] = useState(false);
  const asChats = swarm.agentView === 'chat';
  const [archiveRetry, setArchiveRetry] = useState(0);
  const historyOnOpen = useMemo(() => new Set(swarm.agents.filter(a =>
    a.sessionId || a.lastSessionId || a.archiveId || a.historyKey).map(a => a.id)), [ws, swarm.createdAt]);
  const [historyStates, setHistoryStates] = useState<Record<string, 'loading' | 'ready' | 'failed'>>({});
  const historyOpeningKey = JSON.stringify([swarm.projectId ?? '', ws, swarm.createdAt]);
  const [historyDismissed, setHistoryDismissed] = useState(() => openedHistories.has(historyOpeningKey));
  useEffect(() => { setHistoryDismissed(openedHistories.has(historyOpeningKey)); setHistoryStates({}); }, [historyOpeningKey]);
  const historyState = useCallback((id: string, phase: 'loading' | 'ready' | 'failed') => {
    setHistoryStates(current => current[id] === phase ? current : { ...current, [id]: phase });
  }, []);
  const archiveViews = useMemo(() => new Set<string>(), [ws, swarm.createdAt]);
  useEffect(() => () => {
    for (const id of archiveViews) { endTerminalIO(id); forgetTerminalArchive(id); }
    archiveViews.clear();
  }, [archiveViews]);
  const [archiveLookup, setArchiveLookup] = useState<{ key: string; sessions: Record<string, TerminalSession>; errors: Record<string, string>; empty: string[] }>({ key: '', sessions: {}, errors: {}, empty: [] });
  const [help, setHelp] = useState(false);
  useEffect(() => { if (terminals) setHelp(false); }, [terminals]);
  const [hintGone, setHintGone] = useState(() => { try { return localStorage.getItem(HINT_KEY) === '1'; } catch { return true; } });
  const [cmdText, setCmdText] = useState('');
  const [cmdImages, setCmdImages] = useState<ChatImageDraft[]>([]);
  const [cmdMode, setCmdMode] = useState<GoalCommandMode>('message');
  const pendingGoal = useRef<{ mode: GoalCommandMode; text: string; event: SwarmPlanEvent }>();
  const [cmdTarget, setCmdTarget] = useState('@all');
  useEffect(() => {
    if (cmdTarget === '@all' || isSubagentTarget(cmdTarget)) return;
    if (!swarm.agents.some((a) => a.label === cmdTarget)) setCmdTarget('@all');
  }, [cmdTarget, swarm.agents]);
  const [sending, setSending] = useState(false);
  usePanelLifecycleBlocker(cmdText.trim()||cmdImages.length||sending
    ?'Send or clear this Swarm message/goal draft before hiding the view.':null);
  const [completedAt, setCompletedAt] = useState<number | null>(() => swarm.status === 'completed' ? swarm.completedAt ?? null : null);
  const [celebrate, setCelebrate] = useState(false);
  const boardRef = useRef<HTMLDivElement>(null);
  const cmdRef = useRef<HTMLTextAreaElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const keysRef = useRef<HTMLDivElement>(null);
  const sheetUp = useRef(false);
  const prevStatus = useRef(swarm.status);
  const lastGoal = useMemo(() => latestGoalRevision(swarm.goals), [swarm.goals]);
  const coordinator = swarm.agents.find(agent => agent.role === 'coordinator');
  const headerSwarm = useMemo(() => lastGoal ? { ...swarm, goal: lastGoal.title } : swarm, [swarm, lastGoal]);

  const archiveKey = useMemo(() => JSON.stringify({ workspaceId: ws, createdAt: swarm.createdAt, retry: archiveRetry,
    agents: swarm.agents.filter(a => !ownedSwarmSession(a, sessions, ws)
      && !!(a.sessionId || a.lastSessionId || a.archiveId || a.historyKey)).map(a => ({
      agentId: a.id, archiveId: a.archiveId, historyKey: a.historyKey, sessionId: a.sessionId || a.lastSessionId || '', provider: a.agentType,
      nativeSessionId: a.nativeSessionId, cwd: a.cwd,
      createdAfter: a.startedAt ?? a.createdAt,
      createdBefore: a.finishedAt ?? swarm.completedAt ?? a.lastActivityAt,
    })),
  }), [ws, swarm.createdAt, swarm.completedAt, swarm.agents, sessions, archiveRetry]);
  useEffect(() => {
    if (!isActive || archiveLookup.key === archiveKey) return;
    let cancelled = false;
    const request = JSON.parse(archiveKey) as { agents: Array<{ agentId: string; archiveId?: string; historyKey?: string; sessionId: string; provider: string; nativeSessionId?: string; cwd?: string; createdAfter: number; createdBefore: number }> };
    void Promise.all(request.agents.map(async ({ agentId, archiveId, historyKey, ...identity }) => {
      try {
        let continuation: TerminalContinuation | undefined;
        const resolveHistory = async (key: string, archive?: string) => {
          const result = await window.spalestudio.terminalContinuation(key, archive);
          if (result.historyKey !== key || (result.latestArchiveId && !result.archiveIds.includes(result.latestArchiveId))) {
            throw new Error('Saved terminal continuity did not match this agent.');
          }
          return result;
        };
        const key = historyKey || (archiveId ? `legacy-${archiveId}` : undefined);
        if (key && (await foreignHistoryKeys(entityOwnerKey('swarm', ws), [key])).size > 0) {
          isolationLog(`refused saved history ${key} of agent ${agentId} to swarm:${ws}`);
          return { agentId, error: foreignHistoryMessage('swarm') };
        }
        if (key) continuation = await resolveHistory(key, archiveId);
        if (continuation && !continuation.latestArchiveId && continuation.archiveIds.length === 0 && !archiveId && !identity.sessionId) {
          return { agentId, empty: true };
        }
        const selectedArchive = continuation?.latestArchiveId || archiveId;
        const result = selectedArchive
          ? await window.spalestudio.agentSessionHistory('get', { id: selectedArchive })
          : await window.spalestudio.agentSessionHistory('forSession', identity);
        if (!result.ok) throw new Error(result.error || 'Saved terminal history could not be located.');
        let entry = result.entry;
        if (!entry) return continuation && continuation.archiveIds.length === 0 && !archiveId
          ? { agentId, empty: true } : { agentId, error: 'No saved terminal history is available for this session.' };
        const legacyLaunchMatch = !selectedArchive && result.matchKind === 'launch-metadata'
          && !!identity.nativeSessionId && !!identity.cwd && !entry.nativeSessionId;
        if (entry.provider !== identity.provider.toLowerCase() || (selectedArchive ? entry.id !== selectedArchive
          : (!entry.id || entry.sessionId !== identity.sessionId
            || (identity.nativeSessionId && entry.nativeSessionId !== identity.nativeSessionId && !legacyLaunchMatch)
            || (identity.cwd && entry.cwd.toLowerCase() !== identity.cwd.toLowerCase())
            || entry.createdAt < identity.createdAfter || entry.createdAt > identity.createdBefore))) {
          throw new Error('Saved terminal history did not match this agent.');
        }
        if (!continuation?.latestArchiveId) continuation = await resolveHistory(key || `legacy-${entry.id}`, entry.id);
        if (continuation.latestArchiveId && continuation.latestArchiveId !== entry.id) {
          const latest = await window.spalestudio.agentSessionHistory('get', { id: continuation.latestArchiveId });
          if (!latest.ok || !latest.entry || latest.entry.id !== continuation.latestArchiveId || latest.entry.provider !== identity.provider.toLowerCase()) {
            throw new Error('Saved terminal continuity did not match this agent.');
          }
          entry = latest.entry;
        }
        const resolvedArchiveId = entry.id;
        const session: TerminalSession = { id: 'swarm-archive:' + JSON.stringify([ws, swarm.createdAt, agentId, entry.id]),
          archiveId: entry.id, historyKey: continuation.historyKey,
          historyArchiveIds: continuation.archiveIds.filter(id => id !== resolvedArchiveId), workspaceId: ws, type: 'agent',
          name: entry.title, cwd: entry.cwd, shell: '', cliId: entry.provider, createdAt: entry.createdAt, isActive: false };
        return { agentId, session };
      } catch (error) { return { agentId, error: String((error as Error)?.message ?? error) }; }
    })).then(results => {
      if (cancelled) return;
      const archived: Record<string, TerminalSession> = {}, errors: Record<string, string> = {}, empty: string[] = [];
      for (const result of results) {
        if (result.session) { archived[result.agentId] = result.session; archiveViews.add(result.session.id); }
        else if (result.empty) empty.push(result.agentId);
        else errors[result.agentId] = result.error!;
      }
      setArchiveLookup({ key: archiveKey, sessions: archived, errors, empty });
    });
    return () => { cancelled = true; };
  }, [archiveKey, isActive]);

  useEffect(() => { swarmController.setViewActive(ws, isActive); return () => swarmController.setViewActive(ws, false); }, [ws, isActive]);

  useEffect(() => {
    const before = prevStatus.current;
    prevStatus.current = swarm.status;
    if (before === 'active' && swarm.status === 'completed') {
      setCompletedAt(swarm.completedAt ?? Date.now());
      setCelebrate(true);
      const t = setTimeout(() => setCelebrate(false), FINISH_FLASH_MS);
      return () => clearTimeout(t);
    }
    if (swarm.status !== 'completed' && completedAt !== null) setCompletedAt(null);
  }, [swarm.status, swarm.completedAt, completedAt]);

  const rosterKey = swarm.agents.map((a) => `${a.id}\n${a.role}\n${a.label}`).join('\n');
  const roster = useMemo(() => swarm.agents.map(({ id, label, role }) => ({ id, label, role })), [rosterKey]);
  const subsByParent = useSubagentStore((s) => s.byParent);
  const [boardRoom, setBoardRoom] = useState<LayoutRoom>(FIRST_ROOM);
  const tight = useMemo(() => crowded(roster, boardRoom), [roster, boardRoom]);
  const compact = density === 'compact' || (density === 'auto' && tight);
  const [tileHeights, setTileHeights] = useState<Record<string, number>>({});
  const onTileHeights = useCallback((next: Record<string, number>) => {
    setTileHeights((prev) => {
      const labels = Object.keys(next);
      return labels.length === Object.keys(prev).length && labels.every((l) => prev[l] === next[l]) ? prev : next;
    });
  }, []);
  const layout = useMemo(() => layoutSwarm(roster, boardRoom, {
    compact,
    heightOf: (label) => tileHeights[label],
    subsOf: (label) => subsByParent[roster.find((a) => a.label === label)?.id ?? '']?.length ?? 0,
  }), [roster, boardRoom, compact, tileHeights, subsByParent]);
  const selected = useMemo(() => swarm.agents.find((a) => a.id === selectedId) ?? null, [swarm.agents, selectedId]);
  const escalations = useMemo(() => swarm.messages.filter((m) => m.type === 'escalation' && !m.read), [swarm.messages]);
  const launchable = useMemo(() => swarm.agents.filter((a) => !a.sessionId && a.status !== 'spawning').map((a) => a.id), [swarm.agents]);
  const hasLive = swarm.agents.some((a) => isAgentLive(a));
  const canStop = swarm.agents.some((a) => !!a.sessionId);
  const canReengage = swarm.status === 'completed' && !hasLive;
  const canResumeWatchers = swarm.status !== 'completed' && hasLive && !swarmController.hasWatchers(ws);
  const resumable = useMemo(() => swarmController.resumableCount(ws, canReengage ? swarm.agents.map((a) => a.id) : launchable), [ws, canReengage, swarm.agents, launchable]);

  const chatUnread = useMemo(
    () => unreadFromAgents(swarm.messages.filter(isChatMessage), [OPERATOR_LABEL, SYSTEM_LABEL]).length,
    [swarm.messages],
  );

  const memoryUnread = useSwarmMemoryUnread(swarm, panel === 'memory');

  const readChat = useCallback(() => {
    if (panel !== 'messages') return;
    if (!isWatching({ surface: 'swarm', workspaceId: ws }, { allowFloating: true })) return;
    markReadOn({ what: 'swarm-chat', workspaceId: ws });
  }, [panel, ws]);

  useEffect(() => {
    if (chatUnread === 0 && escalations.length === 0) return;
    readChat();
  }, [chatUnread, escalations, readChat]);

  useEffect(() => onWindowStateChange((w) => { if (!isAway(w)) readChat(); }), [readChat]);

  const camera = useBoardCamera(boardRef, `${ws}:${swarm.createdAt}`, layout, terminals);
  const zoom = camera.view.scale;
  const pan = useMemo(() => ({ x: camera.view.x, y: camera.view.y }), [camera.view.x, camera.view.y]);
  const [stepped, setStepped] = useState<{ label: string } | null>(null);
  useEffect(() => {
    if (!stepped) return undefined;
    let settled = 0;
    const measured = requestAnimationFrame(() => { settled = requestAnimationFrame(() => camera.revealTile(stepped.label)); });
    return () => { cancelAnimationFrame(measured); cancelAnimationFrame(settled); };
  }, [stepped, camera.revealTile]);
  useLayoutEffect(() => {
    const board = boardRef.current;
    const stage = board?.parentElement ?? null;
    const body = stage?.parentElement ?? null;
    const bar = stage?.querySelector<HTMLElement>('.ssv-dockbar') ?? null;
    if (!board || !stage || !body || !bar) return;
    const write = () => {
      body.style.setProperty('--ssv-foot', `${Math.round(bar.offsetHeight) + FOOT_OFFSET}px`);
      const room = freeRoom(board);
      stage.style.setProperty('--ssv-room-top', `${Math.round(room.top)}px`);
      stage.style.setProperty('--ssv-room-bottom', `${Math.round(Math.max(0, board.clientHeight - room.bottom))}px`);
      if (board.clientWidth < LEAST_STAGE || board.clientHeight < LEAST_STAGE) return;
      const next: LayoutRoom = {
        width: Math.max(1, room.right - room.left - FIT_PADDING * 2),
        height: Math.max(1, room.bottom - room.top - FIT_PADDING * 2),
        centerX: BOARD_SIZE / 2 + (room.left + room.right) / 2 - board.clientWidth / 2,
        top: BOARD_SIZE / 2 - board.clientHeight / 2 + room.top + FIT_PADDING,
      };
      setBoardRoom((prev) => (prev.width === next.width && prev.height === next.height && prev.centerX === next.centerX && prev.top === next.top ? prev : next));
    };
    const clear = () => { body.style.removeProperty('--ssv-foot'); for (const p of ['--ssv-room-top', '--ssv-room-bottom']) stage.style.removeProperty(p); };
    write();
    if (typeof ResizeObserver === 'undefined') return clear;
    const ro = new ResizeObserver(write);
    ro.observe(bar);
    ro.observe(board);
    const top = stage.querySelector<HTMLElement>('.ssv-stagebar');
    if (top) ro.observe(top);
    return () => { ro.disconnect(); clear(); };
  }, [terminals, swarm.agents.length]);
  const select = useCallback((id: string | null) => { setSelectedId(id); if (id) setPanel('agent-detail'); else setPanel((p) => (p === 'agent-detail' ? 'none' : p)); }, []);
  const togglePanel = useCallback((t: DockTab) => setPanel((p) => (p === t ? 'none' : t)), []);
  const openTask = useCallback((taskId: string) => {
    setModal(null);
    setPanel('plan');
    setFocusTask({ id: taskId, at: Date.now() });
  }, []);
  const focusBar = useCallback(() => cmdRef.current?.focus(), []);
  const replyTo = useCallback((label: string) => { if (label !== OPERATOR_LABEL) setCmdTarget(label); focusBar(); }, [focusBar]);
  const restartForMode = useCallback((ids: string[]) => { void swarmController.restartForPermissionMode(ws, ids).catch(error => console.warn('[swarm] restart for permissions did not finish', error)); }, [ws]);
  const send = useCallback(async () => {
    const t = cmdText.trim();
    if ((!t && cmdImages.length === 0) || sending) return;
    setSending(true);
    try {
      if (cmdMode !== 'message' && !t) throw new Error('Write the goal before sending.');
      if (cmdMode !== 'message' && !coordinator) throw new Error('This swarm has no coordinator to receive the goal.');
      if (cmdMode === 'message' && cmdImages.length === 0 && slashCommandName(t)) {
        const { typed, missed } = await swarmController.sendOperatorCommand(ws, cmdTarget, t);
        const names = (agents: Array<{ label: string }>) => agents.map(agent => agent.label).join(', ');
        if (!typed.length) throw new Error(missed.length ? `${names(missed)} cannot take a command right now. Send it again when the agent is idle in its terminal.` : 'A command goes to an agent, not to a sub-agent. Choose an agent and try again.');
        if (missed.length) useToastStore.getState().addToast('warning', `Not typed at ${names(missed)}: not ready for input right now.`);
        setCmdText(current => current === cmdText ? '' : current);
        if (typed.length === 1 && slashShowsTerminal({ cli: typed[0].agentType, cwd: swarm.rootPath, local: true }, t)) { setTerminals(true); setSelectedId(typed[0].id); }
        return;
      }
      const paths = await saveChatImages(swarm, cmdImages);
      let body = t;
      if (cmdMode !== 'message') {
        let saved = pendingGoal.current;
        if (!saved || saved.mode !== cmdMode || saved.text !== t) {
          const event = cmdMode === 'create' ? await writeGoalCreatedEvent(swarm, t) : await writeGoalUpdatedEvent(swarm, t, currentGoal(swarm.goals)?.id);
          saved = { mode: cmdMode, text: t, event };
          pendingGoal.current = saved;
        }
        useSwarmStore.getState().applyPlanEvents(ws, [saved.event]);
        useSwarmStore.getState().setSwarmGoal(ws, t);
        body = `${cmdMode === 'create' ? `[Novi cilj ${saved.event.goal!.id}]` : '[Brief changed]'} ${t}`;
      }
      const delivery = await swarmController.sendOperatorMessage(ws, cmdMode === 'message' ? cmdTarget : coordinator!.label, chatImageBody(paths, body));
      if (!delivery.length) throw new Error('No agent is available for this target. Choose a recipient and try again.');
      pendingGoal.current = undefined;
      setCmdText(current => current === cmdText ? '' : current);
      setCmdImages(current => current.filter(image => !cmdImages.some(sent => sent.id === image.id)));
      setCmdMode('message');
    } catch (e) { useToastStore.getState().addToast('error', `Could not send: ${e instanceof Error ? e.message : String(e)}`); }
    finally { setSending(false); }
  }, [cmdText, cmdImages, cmdMode, cmdTarget, coordinator, sending, swarm, ws]);
  const viewTerminal = useCallback((id?: string) => { setTerminals(true); if (id) setSelectedId(id); }, []);

  useEffect(() => {
    const onRestore = (e: Event) => {
      const d = (e as CustomEvent<{ workspaceId?: string; text?: string }>).detail;
      if (d?.workspaceId === ws && d.text) setCmdText(current => current ? `${d.text}\n${current}` : d.text!);
    };
    window.addEventListener('spalestudio:swarm-restore-draft', onRestore);
    return () => window.removeEventListener('spalestudio:swarm-restore-draft', onRestore);
  }, [ws]);

  useEffect(() => {
    const onSelect = (e: Event) => {
      const d = (e as CustomEvent<{ workspaceId?: string; agentId?: string; terminal?: boolean }>).detail;
      if (!d || d.workspaceId !== ws || !d.agentId) return;
      if (!swarm.agents.some((a) => a.id === d.agentId)) return;
      setTerminals(d.terminal === true);
      select(d.agentId);
    };
    window.addEventListener(SWARM_SELECT_AGENT_EVENT, onSelect);
    return () => window.removeEventListener(SWARM_SELECT_AGENT_EVENT, onSelect);
  }, [ws, swarm.agents, select]);

  const landFocus = useCallback((from?: Element | null) => {
    const shell = shellRef.current;
    if (!shell || (from && !shell.contains(from))) return;
    const doc = shell.ownerDocument;
    const find = (selector: string) => shell.querySelector<HTMLElement>(selector);
    const next = [
      keysRef.current,
      from?.closest('.ssd') ? find('.ssd-close') : null,
      find('.ssv-terminals:not(.is-parked) .ssv-terminals-back'),
      find('.ssb-tile[data-picked]'),
      find('.ssb-tile[tabindex]'),
      find('.ssd-close'),
      find('.ssv-view[aria-selected="true"]'),
      find('.ssv-view'),
    ];
    for (const control of next) {
      control?.focus({ preventScroll: true });
      if (control && doc.activeElement === control) return;
    }
  }, []);
  useKeepFocus(shellRef, landFocus);
  useLayoutEffect(() => {
    const sheet = keysRef.current;
    if (!help || !sheet) return undefined;
    const doc = sheet.ownerDocument;
    const before = doc.activeElement as HTMLElement | null;
    sheet.focus({ preventScroll: true });
    return () => {
      if (doc.activeElement && doc.activeElement !== doc.body) return;
      if (before && before !== doc.body) before.focus({ preventScroll: true });
      if (!doc.activeElement || doc.activeElement === doc.body) landFocus();
    };
  }, [help, landFocus]);

  useEffect(() => {
    if (!isActive) return undefined;
    const stepAgent = (by: 1 | -1) => {
      if (sheetUp.current) return;
      const order = inScreenOrder(swarm.agents, layout);
      const count = order.length;
      if (count === 0) return;
      const at = order.findIndex((a) => a.id === selectedId);
      const next = order[at < 0 ? (by > 0 ? 0 : count - 1) : (at + by + count) % count];
      select(next.id);
      setStepped({ label: next.label });
    };
    const closeTargets = (): boolean => {
      const targets = cmdRef.current?.closest('.ssk')?.querySelector<HTMLElement>('.ssk-target[aria-expanded="true"]');
      if (!targets) return false;
      targets.click();
      targets.focus();
      return true;
    };
    const closeTopLayer = () => {
      if (closeTargets()) return;
      if (terminals) setTerminals(false);
      else if (panel !== 'none') setPanel('none');
      else setSelectedId(null);
    };
    const closer = () => camera.zoomBy(ZOOM_STEP);
    const farther = () => camera.zoomBy(1 / ZOOM_STEP);
    const keys: Record<string, (e: KeyboardEvent) => void> = {
      '/': focusBar,
      Escape: closeTopLayer,
      ArrowLeft: () => stepAgent(-1),
      ArrowRight: () => stepAgent(1),
      c: () => togglePanel('messages'),
      p: () => togglePanel('plan'),
      a: () => togglePanel('activity'),
      r: () => togglePanel('roster'),
    };
    const boardKeys: Record<string, (e: KeyboardEvent) => void> = {
      '?': () => setHelp(true),
      f: () => camera.fit(true),
      '+': closer,
      '=': closer,
      '-': farther,
      _: farther,
      0: camera.natural,
      l: (e) => setDensity(e.shiftKey ? 'auto' : compact ? 'standard' : 'compact'),
    };
    const onKey = (e: KeyboardEvent) => {
      const command = e.metaKey || e.ctrlKey;
      if (help) {
        if (e.key === 'Tab') { e.preventDefault(); keysRef.current?.focus({ preventScroll: true }); }
        else if (!command && !e.altKey && (e.key === 'Escape' || (e.key === '?' && !isTyping(e.target)))) { e.preventDefault(); setHelp(false); }
        return;
      }
      if (command && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); focusBar(); return; }
      if (isTyping(e.target)) {
        if (e.key === 'Escape' && !closeTargets()) { (e.target as HTMLElement).blur(); landFocus(e.target as Element); }
        return;
      }
      if (command || e.altKey) return;
      if (e.key.startsWith('Arrow') && keepsArrows(e.target)) return;
      const name = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const board = boardRef.current;
      const seen = !!board && boardOnScreen(board);
      const run = keys[name] ?? (seen ? boardKeys[name] : undefined);
      if (!run) return;
      e.preventDefault();
      run(e);
    };
    ownerWindow.addEventListener('keydown', onKey);
    return () => ownerWindow.removeEventListener('keydown', onKey);
  }, [ownerWindow, isActive, help, terminals, panel, swarm.agents, layout, selectedId, select, camera.fit, camera.zoomBy, camera.natural, togglePanel, focusBar, landFocus, compact]);

  const agentSessions = useMemo(() => swarm.agents.map((a) => ({ agent: a,
    session: ownedSwarmSession(a, sessions, ws)
      ?? (archiveLookup.key === archiveKey ? archiveLookup.sessions[a.id] : undefined),
  })), [swarm.agents, sessions, ws, archiveLookup, archiveKey]);
  const liveTiles = agentSessions.filter((x) => !!x.session);
  const standbyTiles = agentSessions.filter((x) => !x.session && x.agent.status === 'standby');
  const closedTiles = agentSessions.filter(x => !x.session && x.agent.status !== 'standby' && !!(x.agent.sessionId || x.agent.lastSessionId || x.agent.archiveId || x.agent.historyKey) );
  const tiles = [...liveTiles, ...standbyTiles, ...closedTiles];
  const gridRef = useRef<HTMLDivElement>(null);
  const [gridLayout, setGridLayout] = useState<TerminalGridLayout>(() => terminalGridLayout(tiles.length, 0, 0));
  const [gridPage, setGridPage] = useState(0);
  const [jumpsCompact, setJumpsCompact] = useState(false);
  const [short, setShort] = useState(false);
  const [namesInHeader, setNamesInHeader] = useState(false);
  const tileCount = tiles.length;
  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    // A hidden view measures zero: it keeps what it had, so nothing moves when it comes back.
    const measure = () => {
      if (shell.clientHeight <= 0) return;
      const isShort = shell.clientHeight <= SHORT_VIEW_H;
      setShort(isShort);
      setNamesInHeader(isShort && shell.clientWidth > NARROW_VIEW_W);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(shell);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) { setGridLayout(current => { const next = terminalGridLayout(tileCount, 0, 0); return sameGridLayout(current, next) ? current : next; }); return; }
    let frame = 0;
    const measure = () => {
      frame = 0;
      const next = terminalGridLayout(tileCount, grid.clientWidth, grid.clientHeight);
      setGridLayout(current => (sameGridLayout(current, next) ? current : next));
      setJumpsCompact(namesInHeader ? (shellRef.current?.clientWidth ?? 0) < 460 + tileCount * 100 : grid.clientWidth < 220 + tileCount * 100);
    };
    measure();
    const ro = new ResizeObserver(() => { if (!frame) frame = requestAnimationFrame(measure); });
    ro.observe(grid);
    return () => { ro.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, [tileCount, terminals, namesInHeader]);
  const paged = gridLayout.pageRow !== null;
  const pageStride = (gridLayout.pageRow ?? 0) + GRID_GAP;
  const pageCount = paged ? Math.ceil(tileCount / gridLayout.cols) : 1;
  const tilePage = useCallback((index: number) => Math.floor(index / Math.max(1, gridLayout.cols)), [gridLayout.cols]);
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid || !paged) { setGridPage(0); return; }
    const onScroll = () => setGridPage(Math.min(pageCount - 1, Math.max(0, Math.round(grid.scrollTop / pageStride))));
    let lastTurn = 0;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      if ((event.target as Element | null)?.closest?.('.xterm, .terminal-operator-draft, textarea, input')) return;
      event.preventDefault();
      const now = Date.now();
      if (now - lastTurn < 320) return;
      lastTurn = now;
      const from = Math.round(grid.scrollTop / pageStride);
      const to = Math.min(pageCount - 1, Math.max(0, from + Math.sign(event.deltaY)));
      if (to === from) return;
      const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      grid.scrollTo({ top: to * pageStride, behavior: reduce ? 'auto' : 'smooth' });
    };
    onScroll();
    grid.addEventListener('scroll', onScroll, { passive: true });
    grid.addEventListener('wheel', onWheel, { passive: false });
    return () => { grid.removeEventListener('scroll', onScroll); grid.removeEventListener('wheel', onWheel); };
  }, [paged, pageStride, pageCount]);
  const showTilePage = useCallback((page: number, smooth: boolean) => {
    const grid = gridRef.current;
    if (!grid || !paged) return;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    grid.scrollTo({ top: page * pageStride, behavior: smooth && !reduce ? 'smooth' : 'auto' });
  }, [paged, pageStride]);
  const selectedTileIndex = tiles.findIndex(x => x.agent.id === selectedId);
  useEffect(() => {
    if (!terminals || !paged || selectedTileIndex < 0) return;
    const page = tilePage(selectedTileIndex);
    if (page !== gridPage) showTilePage(page, true);
  }, [terminals, paged, selectedTileIndex, tilePage, showTilePage]);
  const openingHistory =agentSessions.filter(({ agent }) => historyOnOpen.has(agent.id)).map(({ agent, session }) => {
    const phase = session && detachedSessions.has(session.id) ? 'detached' : session ? historyStates[session.id] ?? 'loading'
      : archiveLookup.key === archiveKey && archiveLookup.errors[agent.id] ? 'failed'
        : archiveLookup.key === archiveKey && archiveLookup.empty.includes(agent.id) ? 'ready' : 'loading';
    return { agent, phase, retryable: phase === 'failed' && !session?.isActive, detail: phase === 'detached' ? 'In a separate window' : phase === 'failed' ? 'Saved history could not open'
      : phase === 'ready' ? 'History ready' : agent.scheduling === 'queued' ? 'Loading history; waiting for resources' : 'Restoring terminal history...' };
  });
  const historyPending = openingHistory.some(row => row.phase !== 'ready' && row.phase !== 'detached');
  const historyErrors = openingHistory.some(row => row.phase === 'failed');
  const historyRetryable = openingHistory.some(row => row.retryable);
  const historyReady = openingHistory.filter(row => row.phase === 'ready').length;
  const historyLocalCount = openingHistory.filter(row => row.phase !== 'detached').length;
  useEffect(() => {
    if (isActive && !historyPending) { openedHistories.add(historyOpeningKey); setHistoryDismissed(true); }
  }, [historyOpeningKey, isActive, historyPending]);
  const showHistoryLoading = isActive && !historyDismissed && !openedHistories.has(historyOpeningKey) && historyPending;
  sheetUp.current = showHistoryLoading;
  const behindCover: object = showHistoryLoading || help ? { inert: '', 'aria-hidden': true } : {};

  const tileNav = paged ? (
    <nav className="ssv-tile-jumps" aria-label={asChats ? 'Agent chats' : 'Agent terminals'} data-compact={jumpsCompact || undefined}>
      {tiles.map(({ agent }, index) => (
        <button key={agent.id} type="button" className="ssv-tile-jump" aria-current={tilePage(index) === gridPage || undefined} title={agent.label} aria-label={agent.label}
          style={{ '--tile-accent': roleColor(agent.role) } as React.CSSProperties}
          onClick={() => { setSelectedId(agent.id); showTilePage(tilePage(index), true); }}>
          <RoleMark role={agent.role} size={11} /><span>{agent.label}</span>
        </button>
      ))}
    </nav>
  ) : (
    <span className="ssv-terminals-count">{asChats ? <>{liveTiles.filter(x => x.session?.isActive).length} live chats{liveTiles.some(x => !x.session?.isActive) ? ` · ${liveTiles.filter(x => !x.session?.isActive).length} saved` : ''}{standbyTiles.length > 0 ? ` · ${standbyTiles.length} on standby` : ''}</> : <>{liveTiles.filter(x => x.session?.isActive).length} live terminals{liveTiles.some(x => !x.session?.isActive) ? ` · ${liveTiles.filter(x => !x.session?.isActive).length} saved` : ''}{standbyTiles.length > 0 ? ` · ${standbyTiles.length} on standby` : ''}</>}</span>
  );

  return (
    <div ref={shellRef} className="ssv-shell" data-short={short || undefined}>
      <SwarmHeader
        viewsEnd={namesInHeader && terminals && !showHistoryLoading ? tileNav : undefined}
        workflowControls={<WorkflowControls swarm={swarm} onInspectAgent={id => { setSelectedId(id); setPanel('agent-detail'); }} />}
        swarm={headerSwarm} activePanel={panel} onTogglePanel={togglePanel} onShowBoard={() => { setPanel('none'); setTerminals(false); }} onViewTerminals={(view) => {
          const same = (swarm.agentView ?? 'terminal') === view;
          if (!same) setSwarmAgentView(ws, view);
          setTerminals((open) => !open || !same);
        }} terminalsOpen={terminals}
        launchableIds={launchable} resumableCount={resumable} onLaunch={(ids, resume) => { if (resume) void swarmController.resumeMission(ws, ids); else void swarmController.launchAgents(ws, ids); }}
        canResumeWatchers={canResumeWatchers} onResumeWatchers={() => swarmController.resumeWatchers(ws)}
        canReengage={canReengage} onReengage={(resume) => void swarmController.reengage(ws, swarm.agents.map((a) => a.id), { resumeSessions: resume })}
        canStop={canStop} onStopAll={(mode) => void swarmController.stopAll(ws, { mode, haltWorkspace: true, activityText: mode === 'hard' ? 'You closed it at once' : 'You stopped this agent', reason: mode === 'hard' ? 'hard-stop-all' : 'stop-all' }).catch(error => console.warn('[swarm] stop did not finish', error))}
        onRebrief={(t) => void swarmController.rebrief(ws, t)} onNudge={() => void swarmController.nudge(ws)}
        chatUnread={chatUnread} memoryUnread={memoryUnread}
        onSetRosterMode={(mode) => {
          if (mode !== 'plan') rememberSkipPermissions('swarm', mode === 'skip');
          for (const a of swarm.agents) swarmController.updateAgent(ws, a.id, agentPermissionPatch(modeForCli(a.agentType, mode)));
        }}
        onSetAgentMode={(id, mode) => swarmController.updateAgent(ws, id, agentPermissionPatch(mode))}
        onRestartForMode={restartForMode}
        escalationCount={escalations.length} onShowEscalations={() => { setPanel('messages'); const last = escalations[escalations.length - 1]; if (last) { setFocusMsg(undefined); setTimeout(() => setFocusMsg(last.id), 0); } }}
      />
      <div className="ssv-body">
        <div className="ssv-stage">
          {showHistoryLoading && <div className="ssr-frame" data-swarm-history-loading="true" style={{ position: 'absolute', inset: 0, zIndex: 20 }} aria-label={`Opening ${swarm.name}`}>
            <div className="ssr-sheet">
              <div className="ssr-head is-bare">
                <h2 className="ssr-title">Opening {swarm.name}</h2>
                <p className="ssr-phase" role="status">{historyErrors ? 'Some saved histories could not open.' : 'Restoring agent history...'}</p>
              </div>
              <div className="ssr-crew is-first">
                <ul className="ssr-roster">{openingHistory.map(({ agent, phase, detail }) => <li key={agent.id} className={`ssr-agent is-short is-${phase === 'ready' || phase === 'detached' ? 'done' : phase === 'failed' ? 'failed' : 'running'}`} data-swarm-history-agent={agent.id}>
                  <span className={`ssr-mark is-${phase === 'ready' || phase === 'detached' ? 'done' : phase === 'failed' ? 'failed' : 'running'}`} aria-hidden="true">{phase === 'detached' ? <Maximize2 size={11} /> : phase === 'ready' ? <Check size={11} /> : phase === 'failed' ? <X size={11} /> : null}</span>
                  <span className="ssr-who"><span className="ssr-label">{agent.label}</span></span><span className="ssr-cap">{detail}</span>
                </li>)}</ul>
              </div>
              <p className="ssr-tally is-foot">{historyReady} of {historyLocalCount} local histories ready</p>
              {historyRetryable && <button type="button" className="ssr-link" onClick={() => setArchiveRetry(n => n + 1)}>Retry saved history</button>}
              <button type="button" className="ssr-link" onClick={() => { openedHistories.add(historyOpeningKey); setHistoryDismissed(true); setTerminals(true); }}>View terminals</button>
            </div>
          </div>}
            <div className={`ssv-terminals${terminals ? '' : ' is-parked'}`} aria-hidden={!terminals || showHistoryLoading || undefined} {...(!terminals || showHistoryLoading ? { inert: '' } as object : {})}>
              {!namesInHeader && <div className="ssv-terminals-banner">
                <button type="button" className="ssv-ghost ssv-terminals-back" onClick={() => setTerminals(false)} title="Back to SpaleSwarm"><ArrowLeft size={12} /> <span className="ssv-back-word">Back to SpaleSwarm</span><span className="ssv-back-count"> · {swarm.agents.length} agent{swarm.agents.length === 1 ? '' : 's'}</span></button>
                {tileNav}
              </div>}
              {tiles.length === 0 ? (
                <div className="ssv-terminals-empty">{asChats ? <><b>No live chats</b><span>Launch the agents and their chats appear here.</span></> : <><b>No live terminals</b><span>Launch the agents and their terminals appear here.</span></>}</div>
              ) : (
                <div ref={gridRef} className="ssv-terminals-grid" data-count={Math.min(tiles.length, 12)} data-paged={paged || undefined}
                  style={{ '--ssv-cols': gridLayout.cols, ...(paged ? { '--ssv-page-row': `${gridLayout.pageRow}px` } : {}) } as React.CSSProperties}>
                  {tiles.map(({ agent, session }) => (
                    <div key={agent.id} className={`ssv-tile${selectedId === agent.id ? ' is-selected' : ''}${session ? '' : ' is-standby'}`} style={{ '--tile-accent': roleColor(agent.role) } as React.CSSProperties}>
                      <div className="ssv-tile-head"><RoleMark role={agent.role} size={12} /><b>{agent.label}</b><span className={session && !session.isActive ? 'ssv-tile-saved' : undefined}>{tileStatusLabel(agent, !!session && !session.isActive)}</span></div>
                      {session && detachedSessions.has(session.id) ? (
                        <div className="ssv-tile-body ssv-tile-standby"><p>In a separate window</p></div>
                      ) : session ? (
                        <div className="ssv-tile-body">{agent.status === 'error' && agent.errorMessage && <p role="alert" className="ssv-resume-error">{agent.errorMessage}</p>}{(session.isActive || isActive) && <TerminalPanel key={session.isActive ? session.id : `${session.id}:${archiveRetry}`} session={session} swarmOperator={{ workspaceId: ws, swarmCreatedAt: swarm.createdAt, agentId: agent.id, projectId: swarm.projectId }} onRequestNewTerminal={() => window.dispatchEvent(new CustomEvent('spalestudio:new-agent'))} onHistoryState={phase => historyState(session.id, phase)} embedded visible={terminals && isActive && !showHistoryLoading} followOutputOnShow />}</div>
                      ) : (
                        <div className="ssv-tile-body ssv-tile-standby">
                          {agent.status === 'standby' ? <><p>Starts with its first task from the coordinator.</p>
                            <button type="button" className="ssv-ghost" onClick={() => void swarmController.launchAgents(ws, [agent.id], { fresh: true, resumeSessions: false })}>Start now</button></>
                            : <><p>{agent.status === 'error' ? (agent.errorMessage || 'Could not resume this agent.') : agent.scheduling === 'queued' ? (agent.resourceReason || 'Waiting for resources to resume this agent.') : agent.status === 'spawning' ? 'Restoring agent session...' : archiveLookup.key === archiveKey && archiveLookup.empty.includes(agent.id) ? 'No saved terminal output yet.' : archiveLookup.key === archiveKey ? archiveLookup.errors[agent.id] : 'Loading saved terminal history...'}</p>
                              {agent.status !== 'spawning' && archiveLookup.key === archiveKey && !archiveLookup.empty.includes(agent.id) && <button type="button" className="ssv-ghost" onClick={() => setArchiveRetry(n => n + 1)}>Retry</button>}</>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          {!terminals && (
            <>
              <div className="ssv-stagebar" {...behindCover}>
                {!hintGone && swarm.agents.length > 0 && (
                  <div className="ssv-tip">
                    <span>Pick a tile to see its work. <kbd>?</kbd> lists every key.</span>
                    <button type="button" className="ssv-icon-btn" onClick={() => { setHintGone(true); try { localStorage.setItem(HINT_KEY, '1'); } catch { } }} aria-label="Hide this tip"><X size={11} /></button>
                  </div>
                )}
                <div className="ssv-camera">
                  <button type="button" className="ssv-icon-btn" onClick={() => camera.zoomBy(1 / ZOOM_STEP)} title="Zoom out" aria-label="Zoom out" aria-disabled={zoom <= ZOOM_MIN || undefined}><Minus size={12} /></button>
                  <button type="button" className="ssv-readout" onClick={camera.natural} title="Reset zoom">{Math.round(zoom * 100)}%</button>
                  <button type="button" className="ssv-icon-btn" onClick={() => camera.zoomBy(ZOOM_STEP)} title="Zoom in" aria-label="Zoom in" aria-disabled={zoom >= ZOOM_MAX || undefined}><Plus size={12} /></button>
                  <span className="ssv-camera-rule" />
                  <button type="button" className="ssv-icon-btn" onClick={() => camera.fit(true)} title="Fit to content" aria-label="Fit to content"><Maximize2 size={12} /></button>
                  <button ref={densityRef} type="button" className={`ssv-icon-btn text${density !== 'auto' ? ' is-on' : ''}`} aria-haspopup="menu" aria-expanded={densityOpen} onClick={() => setDensityOpen((open) => !open)} title="Tile size" aria-label="Tile size">{compact ? 'S' : 'L'}</button>
                  {densityOpen && (
                    <Popover anchorRef={densityRef} align="right" className="ssv-pop ssv-pop-menu" aria-label="Tile size options" onClose={() => setDensityOpen(false)}>
                      {DENSITIES.map((d) => (
                        <button key={d.key} type="button" role="menuitem" className="ssv-pop-row" aria-current={density === d.key || undefined} onClick={() => { setDensity(d.key); setDensityOpen(false); }}><b>{d.word}</b><em>{d.note}</em></button>
                      ))}
                    </Popover>
                  )}
                </div>
              </div>
              <SwarmBoard swarm={swarm} selectedId={selectedId} onSelect={select} zoom={zoom} pan={pan} settling={camera.settling} onSettled={camera.settled} onPan={camera.panTo} onReveal={camera.reveal} compact={compact} layout={layout} onTileHeights={onTileHeights} boardRef={boardRef} asChats={asChats} onViewTerminal={(id) => viewTerminal(id)} onOpenGit={() => setPanel('git')} onOpenMessage={(id) => { setPanel('messages'); setFocusMsg(undefined); setTimeout(() => setFocusMsg(id), 0); }} celebrate={celebrate} covered={behindCover} />
              {completedAt !== null && swarm.status === 'completed' && (lastGoal?.timestamp ?? 0) <= (swarm.completedAt ?? completedAt) && <DebriefCard swarm={swarm} completedAt={completedAt} onViewTerminals={() => setTerminals(true)} onStopAll={() => void swarmController.stopAll(ws, { mode: 'graceful', haltWorkspace: true, activityText: 'You stopped this agent', reason: 'stop-all' }).catch(error => console.warn('[swarm] stop did not finish', error))} onFocusBar={focusBar} onOpenPlan={() => setPanel('plan')} onDismiss={() => setCompletedAt(null)} covered={behindCover} />}
              {help && (
                <div className="ssv-keys" onClick={() => setHelp(false)}>
                  <div ref={keysRef} className="ssv-keys-sheet" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" tabIndex={0} onClick={(e) => e.stopPropagation()}>
                    <div className="ssv-keys-head">Keyboard shortcuts</div>
                    {SHORTCUTS.map((group) => (
                      <section key={group.doing} className="ssv-keys-group">
                        <h3 className="ssv-keys-doing">{group.doing}</h3>
                        {group.keys.map((s) => <div key={s.keys} className="ssv-keys-row"><kbd>{s.keys}</kbd><span>{s.action}</span></div>)}
                      </section>
                    ))}
                  </div>
                </div>
              )}
              <div className="ssv-plan-changes" {...behindCover}><SwarmPlanChanges workspaceId={ws} onOpenPlan={() => setPanel('plan')} /></div>
              <div className="ssv-dockbar" {...behindCover}>
                <SwarmCommandBar workspaceId={ws} agents={swarm.agents} rootPath={swarm.rootPath} target={cmdMode === 'message' ? cmdTarget : coordinator?.label ?? cmdTarget} onTarget={setCmdTarget} text={cmdText} onText={setCmdText} sending={sending} onSend={() => void send()} inputRef={cmdRef} images={cmdImages} onImages={setCmdImages} mode={cmdMode} onMode={setCmdMode} />
              </div>
            </>
          )}
        </div>
        {panel !== 'none' && (
          <SwarmDock tab={panel} onSelectTab={setPanel} onClose={() => setPanel('none')}>
            {panel === 'agent-detail' && (selected ? (
              <AgentDetailPane swarm={swarm} agent={selected} onViewTerminal={selected.sessionId ? () => viewTerminal(selected.id) : undefined} onStop={selected.sessionId ? () => void swarmController.stopAgent(ws, selected.id).catch(error => console.warn('[swarm] agent stop did not finish', error)) : undefined} onReplyTo={replyTo} onOpenTask={openTask} onSetMode={(mode) => swarmController.updateAgent(ws, selected.id, agentPermissionPatch(mode))} onRestart={() => restartForMode([selected.id])} />
            ) : (
              <div className="ssd-empty tall"><b>Nobody picked yet</b><span>Pick a tile on the board to read what that agent is doing.</span></div>
            ))}
            {panel === 'roster' && <RosterPane swarm={swarm} onRestart={restartForMode} onAdd={(cfg) => swarmController.addAgent(ws, cfg)} onUpdate={(id, patch) => swarmController.updateAgent(ws, id, patch)} onRemove={(id) => swarmController.removeAgent(ws, id)} onLaunch={(ids) => void swarmController.launchAgents(ws, ids)} onStop={(id) => void swarmController.stopAgent(ws, id).catch(error => console.warn('[swarm] agent stop did not finish', error))} />}
            {panel === 'plan' && <PlanPane swarm={swarm} onSelectAgent={(id) => select(id)} focusTask={focusTask} />}
            {panel === 'messages' && <ChatPane swarm={swarm} focusId={focusMsg} onReplyTo={replyTo} onOpen={setModal} onOpenTask={openTask} />}
            {panel === 'activity' && <ActivityPane swarm={swarm} onSelectAgent={(id) => select(id)} onOpenTab={setPanel} />}
            {panel === 'memory' && <MemoryPane swarm={swarm} />}
            {panel === 'git' && <GitPane swarm={swarm} />}
          </SwarmDock>
        )}
      </div>
      <MessageModal msg={modal} swarm={swarm} onOpenTask={openTask} onClose={() => setModal(null)} />
    </div>
  );
};
