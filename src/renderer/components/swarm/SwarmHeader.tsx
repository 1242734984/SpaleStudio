import { useSettingsStore } from '../../stores/settings-store';
import { agentPermissionMode, permissionView, permissionSubscribe, permissionValue, effectiveSwarmMode, type AgentPermissionMode } from '../../lib/swarm/permission-policy';
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { usePresenceStore } from '../../stores/presence-store';
import { useOpenWorkspacesStore } from '../../stores/open-workspaces-store';
import { useEnhancedWorkspaceStore } from '../../stores/enhanced-workspace-store';
import { useTerminalStore } from '../../stores/terminal-store';
import { useSwarmStore } from '../../stores/swarm-store';
import { createFocusScope } from '../../lib/presence/focus-scope';
import { useRightPanelStore } from '../right-panel/right-panel-store';
import { ChevronDown, Crosshair, MessageSquareText, Plus, Send, ShieldOff, Terminal, X } from 'lucide-react';
import { SwarmPermissionPanel } from './AgentPermissionMenu';
import { SwarmAddAgentDialog } from './SwarmAddAgentDialog';
import { BlockedTaskDialog } from './SwarmPlanPane';
import { SWARM_SELECT_AGENT_EVENT } from '../../stores/swarm-store';
import type { SwarmAgentView, SwarmRecord } from '../../lib/swarm/types';
import { effectiveGoalStatus } from '../../lib/swarm/plan-fold';
import { Popover } from '../common/Popover';
import { AlertMark } from './SwarmMarks';
import { chatGlows } from '../../lib/notify';
import { nudgePlan } from '../../lib/swarm/lifecycle';
import { SwarmPlanLimits, SwarmTokens } from './SwarmUsage';
import { elapsed, isAgentLive, shownAgentStatus, shortName } from './swarm-ui';
import { t } from '../../lib/i18n';
import { SwarmStatusTicker } from './SwarmStatusTicker';

export type DockTab = 'agent-detail' | 'roster' | 'plan' | 'messages' | 'activity' | 'memory' | 'git';

export interface SwarmHeaderProps {
  workflowControls?: React.ReactNode;
  swarm: SwarmRecord;
  activePanel: DockTab | 'none';
  onTogglePanel: (tab: DockTab) => void;
  onShowBoard: () => void;
  onViewTerminals?: (view: SwarmAgentView) => void;
  terminalsOpen?: boolean;
  /** Stands at the end of the row of views, in a window too short for a row of its own. */
  viewsEnd?: React.ReactNode;
  launchableIds: string[];
  resumableCount: number;
  onLaunch: (ids: string[], resume: boolean) => void;
  canResumeWatchers: boolean;
  onResumeWatchers: () => void;
  canReengage: boolean;
  onReengage: (resume: boolean) => void;
  canStop: boolean;
  onStopAll: (mode: 'graceful' | 'hard') => void;
  onRebrief: (text: string) => void;
  onNudge: () => void;
  escalationCount: number;
  onShowEscalations: () => void;
  chatUnread?: number;
  memoryUnread?: number;
  onSetRosterMode?: (mode: AgentPermissionMode) => void;
  onSetAgentMode?: (agentId: string, mode: AgentPermissionMode) => void;
  onRestartForMode?: (agentIds: string[]) => void;
}

const Elapsed: React.FC<{ from: number }> = ({ from }) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return <span className="ssv-elapsed">{elapsed(from, now)}</span>;
};

const Tally: React.FC<{ swarm: SwarmRecord }> = ({ swarm }) => {
  const c = useMemo(() => {
    let working = 0; let waiting = 0; let done = 0; let stopped = 0; let standby = 0; let queued = 0; let onDisk = 0; let rateLimited = 0; let awaitingInput = 0;
    for (const a of swarm.agents) {
      const status: string = shownAgentStatus(a);
      if (status === 'rate-limited') rateLimited++;
      else if (status === 'awaiting-input') awaitingInput++;
      else if (status === 'queued' || a.scheduling === 'queued') queued++;
      else if (a.scheduling === 'parked') { if (isAgentLive(a)) waiting++; else onDisk++; }
      else if (status === 'error') stopped++;
      else if (status === 'standby') standby++;
      else if (status === 'running' || status === 'spawning') working++;
      else if (status === 'done') done++;
      else waiting++;
    }
    return { working, waiting, done, stopped, standby, queued, onDisk, rateLimited, awaitingInput, total: swarm.agents.length };
  }, [swarm.agents]);
  const queuedAgents = swarm.agents.filter(a => shownAgentStatus(a) === 'queued');
  const resourceDetail = queuedAgents.map(a => `${a.label}: ${a.resourceReason?.trim() || 'Waiting for room on this PC.'}`).join('\n');
  return (
    <span className="ssv-tally" title={c.standby > 0 ? `${c.standby} not started yet. Each starts when it gets a task.` : undefined}>
      <span><b>{c.total}</b> {c.total === 1 ? 'agent' : 'agents'}</span>
      {c.queued > 0 && <span><b>{c.queued}</b> queued</span>}
      {c.queued > 0 && <SwarmStatusTicker text={`${resourceDetail || 'Waiting for room on this PC.'} Studio keeps checking. Open sessions still use memory.`} />}
      {c.onDisk > 0 && <span title="Saved to disk, no session running"><b>{c.onDisk}</b> on disk</span>}
      {c.rateLimited > 0 && <span><b>{c.rateLimited}</b> rate limited</span>}
      {c.awaitingInput > 0 && <span><b>{c.awaitingInput}</b> awaiting input</span>}
      {c.working > 0 && <span><b>{c.working}</b> working</span>}
      {c.waiting > 0 && <span><b>{c.waiting}</b> waiting</span>}
      {c.done > 0 && <span><b>{c.done}</b> done</span>}
      {c.stopped > 0 && <span><b>{c.stopped}</b> stopped</span>}
      <SwarmTokens agents={swarm.agents} />
    </span>
  );
};

const ROSTER_MODE_WORD: Record<AgentPermissionMode | 'mixed', string> = {
  manual: 'Manual',
  edits: 'Edits',
  auto: 'Auto',
  skip: 'Skip',
  plan: 'Plan',
  mixed: 'Mixed',
};

const LaunchMenu: React.FC<{
  anchorRef: React.RefObject<HTMLElement | null>; resumable: number; total: number;
  onClose: () => void; onResume: () => void; onFresh: () => void;
}> = ({ anchorRef, resumable, total, onClose, onResume, onFresh }) => (
  <Popover anchorRef={anchorRef} align="right" className="ssv-pop ssv-pop-menu" aria-label="More ways to launch" onClose={onClose}>
    <button type="button" role="menuitem" className="ssv-pop-row" disabled={resumable === 0} onClick={onResume}>
      <b>Reopen saved sessions{resumable > 0 ? ` (${resumable} of ${total})` : ''}</b>
      <em>{resumable > 0 ? 'Agents return to their saved conversations and remember everything.' : 'No saved session to reopen.'}</em>
    </button>
    <button type="button" role="menuitem" className="ssv-pop-row" onClick={onFresh}>
      <b>Open new sessions</b><em>Each agent begins a new session and reads the mission from the board.</em>
    </button>
  </Popover>
);

const VIEWS: Array<{ key: DockTab | 'board'; label: string }> = [
  { key: 'board', label: 'Board' }, { key: 'roster', label: 'Roster' }, { key: 'plan', label: 'Plan' }, { key: 'messages', label: 'Chat' }, { key: 'activity', label: 'Activity' }, { key: 'memory', label: 'Memory' }, { key: 'git', label: 'Git' },
];

export const SwarmHeader: React.FC<SwarmHeaderProps> = (p) => {
  const { swarm } = p;
  const [missionOpen, setMissionOpen] = useState(false);
  const [addAgentOpen, setAddAgentOpen] = useState(false);
  const [blockedOpen, setBlockedOpen] = useState(false);
  const blockedRef = useRef<HTMLButtonElement>(null);
  const closeBlocked = () => { setBlockedOpen(false); blockedRef.current?.focus(); };
  const closeMission = () => { setMissionOpen(false); missionButton.current?.focus(); };
  const [stopOpen, setStopOpen] = useState(false);
  const [menu, setMenu] = useState<'launch' | 'reengage' | null>(null);
  const [draft, setDraft] = useState('');
  const viewsRef = useRef<HTMLDivElement>(null);
  const missionRef = useRef<HTMLDivElement>(null);
  const missionButton = useRef<HTMLButtonElement>(null);
  const stopRef = useRef<HTMLDivElement>(null);
  const launchRef = useRef<HTMLDivElement>(null);
  const reengageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!missionOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (missionRef.current && !missionRef.current.contains(t)) setMissionOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeMission();
    };
    const doc = missionRef.current?.ownerDocument ?? document;
    doc.addEventListener('mousedown', onDown);
    doc.addEventListener('keydown', onKey);
    return () => { doc.removeEventListener('mousedown', onDown); doc.removeEventListener('keydown', onKey); };
  }, [missionOpen]);

  const goals = useMemo(() => swarm.goals.map((g) => {
    const tasks = swarm.tasks.filter((t) => t.goalId === g.id && t.status !== 'cancelled');
    return { goal: g, total: tasks.length, done: tasks.filter((t) => t.status === 'done').length, status: effectiveGoalStatus(g, tasks) };
  }), [swarm.goals, swarm.tasks]);
  const liveTasks = swarm.tasks.filter((t) => t.status !== 'cancelled');
  const doneTasks = liveTasks.filter((t) => t.status === 'done').length;
  const blocked = swarm.tasks.filter((t) => t.status === 'blocked').length;
  useEffect(() => { if (blocked === 0) setBlockedOpen(false); }, [blocked]);
  const shownStates: string[] = swarm.agents.map(shownAgentStatus);
  const spawning = shownStates.filter(status => status === 'spawning').length;
  const active = shownStates.filter(status => status === 'running' || status === 'spawning').length;
  const hasLive = swarm.agents.some((a) => isAgentLive(a));
  const runFrom = swarm.agents.reduce<number | undefined>((from, a) =>
    isAgentLive(a) && Number.isFinite(a.startedAt) && a.startedAt! <= Date.now() ? Math.min(from ?? a.startedAt!, a.startedAt!) : from, undefined);
  const mission = swarm.goal.trim() || goals.find((g) => g.status === 'active')?.goal.title || goals[0]?.goal.title || '';
  const stateWord = swarm.status === 'completed' ? (hasLive ? 'Done, agents ready' : 'Done') : swarm.status === 'error' ? 'Hit an error' : spawning > 0 ? `Spawning ${spawning}…` : active > 0 ? 'Running' : shownStates.includes('rate-limited') ? 'Waiting on provider limit' : shownStates.includes('awaiting-input') ? 'Awaiting input' : shownStates.includes('queued') ? 'Waiting for resources' : hasLive ? 'Agents idle' : 'Standby';
  const activeCount = swarm.tasks.filter((t) => t.status !== 'done' && t.status !== 'cancelled').length;
  const scale = useMemo(() => {
    const total = Math.max(1, liveTasks.length);
    let acc = 0;
    return goals.map((g) => {
      acc += g.total;
      return { id: g.goal.id, status: g.status, at: Math.min(100, (acc / total) * 100) };
    });
  }, [goals, liveTasks.length]);

  const rebrief = () => { const t = draft.trim(); if (!t) return; p.onRebrief(t); setDraft(''); closeMission(); };

  useSyncExternalStore(permissionSubscribe, permissionView);
  const rosterModes = swarm.agents.map((a) => agentPermissionMode(effectiveSwarmMode(a)));
  const rosterMode: AgentPermissionMode | 'mixed' = rosterModes.every((m) => m === rosterModes[0]) ? rosterModes[0] ?? 'manual' : 'mixed';
  const modeRef = useRef<HTMLDivElement>(null);
  const [modeOpen, setModeOpen] = useState(false);
  const activeRow = useOpenWorkspacesStore(s => s.entries.find(row => row.key === s.activeKey));
  const openedSwarmWorkspaceId = useSwarmStore(s => s.openedWorkspaceId);
  const focusScopeKey = activeRow?.contents.includes('swarm')
    && (activeRow.swarmWorkspaceId ?? openedSwarmWorkspaceId) === swarm.workspaceId ? `row:${activeRow.key}` : null;
  const globalFocus = usePresenceStore(s => !!focusScopeKey && s.scopeKey === focusScopeKey && s.followMode === 'writer' && !s.followPaused);
  const globalFocusPaused = usePresenceStore(s => !!focusScopeKey && s.scopeKey === focusScopeKey && s.followMode === 'writer' && s.followPaused);
  const chatUnread = p.chatUnread ?? 0;
  const memoryUnread = p.memoryUnread ?? 0;
  const folder = shortName(swarm.rootPath);
  const flat = (t: string) => t.trim().toLowerCase().replace(/[-_.\s]+/g, '');
  const folderIsTheName = flat(folder) === flat(swarm.name);
  const sameText = (title: string, whole: string) => {
    const a = flat(title.replace(/(\.{3}|…)\s*$/, ''));
    const b = flat(whole);
    return a.length > 0 && b.startsWith(a);
  };
  const missionSaysTheOnlyGoal = goals.length === 1 && sameText(goals[0].goal.title, mission);

  const shownView: DockTab | 'board' | null = p.activePanel === 'none' || p.activePanel === 'agent-detail' ? (p.terminalsOpen ? null : 'board') : p.activePanel;
  const pickView = (key: DockTab | 'board') => { if (key === 'board') p.onShowBoard(); else p.onTogglePanel(key); };
  const walkViews = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (by === 0) return;
    e.preventDefault();
    const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-view]')?.dataset.view;
    const at = VIEWS.findIndex((t) => t.key === (focused ?? shownView));
    const from = at < 0 ? (by > 0 ? -1 : 0) : at;
    const next = VIEWS[(from + by + VIEWS.length) % VIEWS.length].key;
    pickView(next);
    viewsRef.current?.querySelector<HTMLElement>(`[data-view="${next}"]`)?.focus();
  };

  return (
    <header className="ssv-header" data-state={swarm.status}>
      <div className="ssv-bar">
        <div className="ssv-who">
          <span className="ssv-name" title={swarm.rootPath}><span className="ssv-name-text" title={`${swarm.name}\n${swarm.rootPath}`}>{swarm.name}</span>{!folderIsTheName && <span className="ssv-path">{folder}</span>}</span>
          <div className="ssv-mission-wrap" ref={missionRef}>
            <button ref={missionButton} type="button" className="ssv-mission" onClick={() => setMissionOpen((o) => !o)} title={mission || 'Add a mission'}>
              <span className="ssv-mission-text">{mission || 'Add a mission'}</span>
            </button>
            {missionOpen && (
              <div className="ssv-pop ssv-mission-pop">
                <div className="ssv-pop-head"><span>Mission</span><button type="button" className="ssv-icon-btn" onClick={closeMission} aria-label="Close"><X size={12} /></button></div>
                {mission ? <p className="ssv-mission-body">{mission}</p> : <p className="ssv-mission-body is-empty">No mission written yet.</p>}
                {swarm.supportingKnowledge.length > 0 && (
                  <div className="ssv-chips">{swarm.supportingKnowledge.map((f) => <span key={f.sourcePath} className="ssv-chip-file" title={f.sourcePath}>{f.fileName}</span>)}</div>
                )}
                {goals.length > 0 && (
                  <div className="ssv-goals">
                    {goals.map((g) => (
                      <div key={g.goal.id} className="ssv-goal-row"><span title={g.goal.title}>{g.goal.title}</span><em>{g.done}/{g.total}</em><div className="ssv-goal-bar"><i style={{ width: g.total > 0 ? `${(g.done / g.total) * 100}%` : '0%' }} /></div></div>
                    ))}
                  </div>
                )}
                <div className="ssv-rebrief">
                  <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} placeholder="Write the new mission. Every agent gets it." onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) rebrief(); }} />
                  <button type="button" className="ssv-press" disabled={!draft.trim()} onClick={rebrief}><Send size={11} /> Send to every agent</button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="ssv-run">
          <span className="ssv-runtime" data-live={hasLive || undefined} data-state={swarm.status}>{stateWord}</span>
          {runFrom !== undefined && <span title="Time since the earliest running agent started"><Elapsed from={runFrom} /></span>}
          <Tally swarm={swarm} />
          <span className="ssv-tasks">
            <span>{liveTasks.length === 0 ? 'No tasks yet' : liveTasks.length > 12 ? `${doneTasks}/${liveTasks.length} tasks` : `${doneTasks} of ${liveTasks.length} ${liveTasks.length === 1 ? 'task' : 'tasks'}`}</span>
            {blocked > 0 ? <button ref={blockedRef} type="button" className="ssv-blocked-count" aria-haspopup="dialog" aria-expanded={blockedOpen} onClick={() => setBlockedOpen(true)}>{blocked} blocked</button> : <span>0 blocked</span>}
          </span>
          {stateWord === 'Agents idle' && <button type="button" className="ssv-nudge" onClick={p.onNudge}>{nudgePlan(swarm.agents, swarm.tasks).buttonLabel}</button>}
          <SwarmPlanLimits agents={swarm.agents} />
        </div>

        <div className="ssv-acts">
          {p.escalationCount > 0 && (
            <button type="button" className="ssv-escalations" onClick={p.onShowEscalations} title="Read the latest one in Chat"><AlertMark size={13} />{p.escalationCount} escalation{p.escalationCount === 1 ? '' : 's'}</button>
          )}
          <div className="ssv-tools">
            {p.workflowControls}
            <button
              type="button"
              className={`ssv-ghost ssv-ghost--icon${globalFocus ? ' is-on' : ''}`}
              aria-pressed={globalFocus}
              disabled={!focusScopeKey}
              onClick={() => {
                const rows = useOpenWorkspacesStore.getState();
                const row = rows.entries.find(entry => entry.key === rows.activeKey);
                const opened = useSwarmStore.getState().openedWorkspaceId;
                if (!row?.contents.includes('swarm') || (row.swarmWorkspaceId ?? opened) !== swarm.workspaceId) return;
                const key = `row:${row.key}`;
                const presence = usePresenceStore.getState();
                const wasGlobal = presence.scopeKey === key && presence.followMode === 'writer' && !presence.followPaused;
                presence.setScope(createFocusScope({ workspaceKey: key, rootPath: swarm.rootPath, row,
                  currentWorkspaceId: useEnhancedWorkspaceStore.getState().currentWorkspaceId,
                  sessions: useTerminalStore.getState().sessions, openedSwarmWorkspaceId: opened }));
                if (wasGlobal) { presence.follow(null); return; }
                const panel = useRightPanelStore.getState();
                panel.setWorkspace(key);
                panel.setEditorRootPath(swarm.rootPath, key);
                panel.setView('editor');
                panel.setCollapsed(false);
                usePresenceStore.getState().setFollowMode('writer');
              }}
              aria-label="Focus"
              title={globalFocus ? 'Stop following' : globalFocusPaused ? 'Go back to following this swarm' : 'Show what any agent here reads or writes, as it happens'}
            >
              <Crosshair size={14} />
            </button>
            {p.onViewTerminals && (
              <div className="ssv-pair" role="group" aria-label="Agents shown as">
                <button type="button" className={`ssv-ghost ssv-ghost--icon${p.terminalsOpen && swarm.agentView !== 'chat' ? ' is-on' : ''}`} aria-pressed={p.terminalsOpen && swarm.agentView !== 'chat'} aria-label="Terminals" title="Terminals: every agent as its terminal" onClick={() => p.onViewTerminals?.('terminal')}><Terminal size={14} /></button>
                <button type="button" className={`ssv-ghost ssv-ghost--icon${p.terminalsOpen && swarm.agentView === 'chat' ? ' is-on' : ''}`} aria-pressed={p.terminalsOpen && swarm.agentView === 'chat'} aria-label="Chats" title="Chats: every agent as a chat" onClick={() => p.onViewTerminals?.('chat')}><MessageSquareText size={14} /></button>
              </div>
            )}
            <button type="button" className="ssv-ghost ssv-ghost--icon" aria-label={t('swarm.add.title')} title={t('swarm.add.title')} onClick={() => setAddAgentOpen(true)}><Plus size={14} /></button>
            {p.onSetRosterMode && swarm.agents.length > 0 && (
              <div className="ssv-stop-wrap" ref={modeRef}>
                <button type="button" className={`ssv-ghost${rosterMode === 'skip' ? ' is-on' : ''}`}
                  aria-haspopup="menu" aria-expanded={modeOpen} onClick={() => { if (permissionValue('cli.mode')) useSettingsStore.getState().openSettings('ai-agents'); else setModeOpen((o) => !o); }}
                  title={permissionValue('cli.mode') ? 'Change this in Settings / Agents & AI / Swarm permissions' : 'Permissions for all agents, or for each one'}>
                  <ShieldOff size={12} /> {ROSTER_MODE_WORD[rosterMode]} <ChevronDown size={11} />
                </button>
                {modeOpen && (
                  <Popover anchorRef={modeRef} align="right" role="dialog" className="ssv-pop ssw-perm-pop" aria-label="Agent permissions" onClose={() => setModeOpen(false)}>
                    <SwarmPermissionPanel swarm={swarm} onSetAll={(mode) => p.onSetRosterMode?.(mode)} onSetAgent={(a, mode) => p.onSetAgentMode?.(a.id, mode)}
                      onRestart={(ids) => { setModeOpen(false); p.onRestartForMode?.(ids); }} />
                  </Popover>
                )}
              </div>
            )}
          </div>
          {p.canResumeWatchers && (
            <button type="button" className="ssv-action" onClick={p.onResumeWatchers} title="Watch mail and the plan again">Resume</button>
          )}
          {p.canReengage && (
            <div className="ssv-split" ref={reengageRef}>
              <button type="button" className="ssv-action" onClick={() => p.onReengage(true)} title="Picks up unfinished work. A finished mission only shows that it is finished, and no agent restarts.">
                Resume mission
              </button>
              <button type="button" className="ssv-action caret" aria-haspopup="menu" aria-expanded={menu === 'reengage'} aria-label="Resume mission options" onClick={() => setMenu((m) => (m === 'reengage' ? null : 'reengage'))}><ChevronDown size={12} /></button>
              {menu === 'reengage' && <LaunchMenu anchorRef={reengageRef} resumable={p.resumableCount} total={swarm.agents.length} onClose={() => setMenu(null)} onResume={() => { setMenu(null); p.onReengage(true); }} onFresh={() => { setMenu(null); p.onReengage(false); }} />}
            </div>
          )}
          {p.launchableIds.length > 0 && (
            <div className="ssv-split" ref={launchRef}>
              <button type="button" className="ssv-action" onClick={() => p.onLaunch(p.launchableIds, p.resumableCount > 0)} title={p.resumableCount > 0 ? 'Agents return to their saved conversations and remember everything' : undefined}>
                {p.resumableCount > 0 ? `Resume ${p.resumableCount} of ${p.launchableIds.length}` : `Launch ${p.launchableIds.length}`}
              </button>
              <button type="button" className="ssv-action caret" aria-haspopup="menu" aria-expanded={menu === 'launch'} aria-label="More ways to launch" onClick={() => setMenu((m) => (m === 'launch' ? null : 'launch'))}><ChevronDown size={12} /></button>
              {menu === 'launch' && <LaunchMenu anchorRef={launchRef} resumable={p.resumableCount} total={p.launchableIds.length} onClose={() => setMenu(null)} onResume={() => { setMenu(null); p.onLaunch(p.launchableIds, true); }} onFresh={() => { setMenu(null); p.onLaunch(p.launchableIds, false); }} />}
            </div>
          )}
          {p.canStop && (
            <div className="ssv-stop-wrap" ref={stopRef}>
              <button type="button" className="ssv-action danger" aria-haspopup="menu" aria-expanded={stopOpen} onClick={() => setStopOpen((o) => !o)}>Stop</button>
              {stopOpen && (
                <Popover anchorRef={stopRef} align="right" className="ssv-pop ssv-pop-menu" aria-label="Stop options" onClose={() => setStopOpen(false)}>
                  <button type="button" role="menuitem" className="ssv-pop-row" onClick={() => { setStopOpen(false); p.onStopAll('graceful'); }}><b>Let writes finish</b><em>Each agent saves what it is writing, then closes.</em></button>
                  <button type="button" role="menuitem" className="ssv-pop-row danger" onClick={() => { setStopOpen(false); p.onStopAll('hard'); }}><b>Stop now</b><em>Closes every terminal at once, even in the middle of a write.</em></button>
                </Popover>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="ssv-views-row">
        <div className="ssv-views" role="tablist" aria-label="Views" ref={viewsRef} onKeyDown={walkViews}>
          {VIEWS.map((t) => {
            const unread = t.key === 'memory' ? memoryUnread : chatUnread;
            const glow = (t.key === 'messages' || t.key === 'memory') && chatGlows(unread, p.activePanel === t.key);
            const count = t.key === 'plan' ? activeCount : 0;
            const on = shownView === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                data-view={t.key}
                aria-selected={on}
                className={`ssv-view${on ? ' is-on' : ''}${glow ? ' has-mail' : ''}`}
                data-unread={glow ? unread : undefined}
                aria-label={glow ? `${t.label}, ${unread} unread` : undefined}
                onClick={() => pickView(t.key)}
                title={glow ? `${t.label}, ${unread} unread` : t.label}
              >
                {t.label}
                {count > 0 && <span className="ssv-view-count" data-danger={blocked > 0 ? '' : undefined}>{count > 99 ? '99+' : count}</span>}
              </button>
            );
          })}
        </div>
        {liveTasks.length > 0 && (
          <div className="ssv-scale" data-state={swarm.status} title={goals.map((g) => `${g.goal.title}: ${g.done}/${g.total}`).join(' · ')}>
            <i className="ssv-scale-track" />
            <i className="ssv-scale-fill" style={{ ['--fill' as string]: doneTasks / liveTasks.length }} />
            {scale.map((t) => <i key={t.id} className="ssv-scale-tick" data-goal={t.status} style={{ left: `calc(${t.at.toFixed(2)}% - 0.5px)` }} />)}
          </div>
        )}
        {p.viewsEnd}
      </div>

      {!missionSaysTheOnlyGoal && goals.length > 0 && (
        <div className="ssv-goal-line">
          {goals.map((g) => <span key={g.goal.id} className="ssv-goal-title" data-goal={g.status}>{g.goal.title}</span>)}
        </div>
      )}
      {blockedOpen && blocked > 0 && <BlockedTaskDialog swarm={swarm} onClose={closeBlocked} onViewTerminal={(id) => {
        closeBlocked();
        window.dispatchEvent(new CustomEvent(SWARM_SELECT_AGENT_EVENT, { detail: { workspaceId: swarm.workspaceId, agentId: id, terminal: true } }));
      }} />}
      {addAgentOpen && <SwarmAddAgentDialog swarm={swarm} onClose={() => setAddAgentOpen(false)} />}
    </header>
  );
};
