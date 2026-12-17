import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { showSwarmAgent, showTerminal } from '../layout/open-items';
import { useAgentStatusStore } from '../../stores/agent-status-store';
import { useDestinationStore } from '../../stores/destination-store';
import { useDockStore } from '../../stores/dock-store';
import { useEnhancedWorkspaceStore } from '../../stores/enhanced-workspace-store';
import { useFloatingStore } from '../../stores/floating-store';
import { toolPresent, useOpenWorkspacesStore } from '../../stores/open-workspaces-store';
import { useProjectStore } from '../../stores/project-store';
import { useSwarmStore } from '../../stores/swarm-store';
import { useTerminalStore } from '../../stores/terminal-store';
import { useCliNames } from '../../lib/cli-names';
import { openBoardProject } from '../../lib/board/open-project';
import { openMemoryNote } from '../../lib/memory/open-note';
import { DashboardAgents } from './DashboardAgents';
import { SshSessions } from '../workspace/SshSessions';
import { RemoteComputers } from '../workspace/RemoteComputers';
import { useSshComputers } from '../../stores/ssh-computers-store';
import { useTerminalRemoteStore } from '../../stores/terminal-remote-store';
import {
  BoardCard, DashboardHero, MemoryCard, PlanLimitsCard, WeekCard, type RailAgent,
} from './DashboardPanels';
import { acquireSpaceLive, useSpaceLiveStore } from './space-live';
import { useWorkspaceAccents } from './workspace-accent';
import {
  DASHBOARD_WINDOW_MS, boardRows, openDashboardModel, dashboardPanels, openTasksWord,
  recentMemories, usageStrip,
  type DashBoardProject, type DashBoardTask, type DashMemoryNote, type DashSwarm,
  type DashWorkspace, type UsageStripModel,
} from './dashboard-model';
import {
  dashboardRoster, filterRoster, rosterHeadline, rosterSummary, type RosterFilter,
} from './dashboard-roster';
import './dashboard-bridge';
import './dashboard.css';


const CLOCK_MS = 1_000;
const REFRESH_MS = 60_000;
const BOARD_PROJECTS = 8;
const RAIL_ROWS = 6;

const FILTERS: Array<{ id: RosterFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'needs', label: 'Needs you' },
  { id: 'working', label: 'Working' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'finished', label: 'Finished' },
];

function useClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

function useShellReads(projectId: string | null, sinceMs: number) {
  const [usage, setUsage] = useState<Record<string, number> | null>(null);
  const [tiles, setTiles] = useState<Record<string, number>>({});
  const [memory, setMemory] = useState<DashMemoryNote[] | null>(null);
  const [hubNames, setHubNames] = useState<Record<string, string>>({});
  const [boards, setBoards] = useState<DashBoardProject[] | null>(null);
  const [boardTasks, setBoardTasks] = useState<DashBoardTask[] | null>(null);
  const [boardOpen, setBoardOpen] = useState<number | null>(null);
  const sinceRef = useRef(sinceMs);
  sinceRef.current = sinceMs;

  useEffect(() => {
    let alive = true;
    const ask = async () => {
      const api = window.spalestudio;
      try {
        const rows = await api.usageSummary?.(sinceRef.current);
        if (!alive) return;
        if (Array.isArray(rows)) {
          const next: Record<string, number> = {};
          for (const r of rows) {
            if (!r || typeof r.source !== 'string') continue;
            next[r.source] = Number(r.count) || 0;
          }
          setUsage(next);
        }
      } catch { }
      try {
        const rows = await api.workspaceAgentCounts?.(projectId);
        if (!alive) return;
        if (Array.isArray(rows)) {
          const next: Record<string, number> = {};
          for (const r of rows) {
            if (!r || typeof r.id !== 'string') continue;
            next[r.id] = Number(r.agents) || 0;
          }
          setTiles(next);
        }
      } catch { }
      try {
        const notes = await api.memoryNotesGet?.();
        if (!alive) return;
        if (Array.isArray(notes)) {
          setMemory(notes.map((n) => ({
            id: n.id, hub: n.hub, title: n.title, preview: n.preview, updatedAtMs: n.updatedAtMs,
          })));
        }
      } catch { }
      try {
        const hubs = await api.memoryHubsGet?.();
        if (!alive) return;
        if (Array.isArray(hubs)) {
          const next: Record<string, string> = {};
          for (const h of hubs) {
            if (!h || typeof h.path !== 'string') continue;
            if (h.name) next[h.path] = h.name;
          }
          setHubNames(next);
        }
      } catch { }
      try {
        const projects = await api.boardProjectsGet?.();
        if (!alive) return;
        if (Array.isArray(projects)) {
          setBoards(projects);
          const wanted = projects
            .filter((p) => (Number(p.taskCount) || 0) > 0)
            .slice(0, BOARD_PROJECTS);
          const lists = await Promise.all(wanted.map((p): Promise<DashBoardTask[]> => (
            api.boardTasksGet
              ? api.boardTasksGet(p.id).catch(() => [] as DashBoardTask[])
              : Promise.resolve([] as DashBoardTask[])
          )));
          if (!alive) return;
          setBoardTasks(lists.flat().filter(Boolean));
        }
      } catch { }
      try {
        const summary = await api.boardSummary?.();
        if (!alive) return;
        if (summary && typeof summary.open === 'number') setBoardOpen(summary.open);
      } catch { }
    };
    void ask();
    const id = window.setInterval(() => { void ask(); }, REFRESH_MS);
    return () => { alive = false; window.clearInterval(id); };
  }, [projectId]);

  return { usage, tiles, memory, hubNames, boards, boardTasks, boardOpen };
}

export const DashboardPane: React.FC = () => {
  const now = useClock();
  const sinceMs = now - DASHBOARD_WINDOW_MS;

  const workspaceList = useEnhancedWorkspaceStore((s) => s.workspaceList);
  const currentWorkspaceId = useEnhancedWorkspaceStore((s) => s.currentWorkspaceId);
  const currentWorkspaceName = useEnhancedWorkspaceStore((s) => s.currentWorkspace?.name);
  const projectId = useProjectStore((s) => s.currentProject?.metadata.id ?? null);

  const openRows = useOpenWorkspacesStore(s => s.entries);
  const sessions = useTerminalStore((s) => s.sessions);
  const activeSessionId = useTerminalStore((s) => s.activeId);
  const sessionStatus = useAgentStatusStore((s) => s.activeAgents);

  useLayoutEffect(() => acquireSpaceLive(), []);
  const spaceLive = useSpaceLiveStore((s) => s.bySession);
  const asks = useSpaceLiveStore((s) => s.asks);

  const swarmRev = useSwarmStore((s) => s.rev);
  const swarmView = useSwarmStore((s) => s.view);
  const swarmOpenedId = useSwarmStore((s) => s.openedWorkspaceId);
  const dockVersion = useDockStore((s) => s._version);
  const floatingPanels = useFloatingStore((s) => s.floatingPanels);
  const swarmPanelOpen = useMemo(
    () => toolPresent('swarm'),
    [dockVersion, floatingPanels],
  );
  const openedSwarmWorkspaceId = swarmView === 'swarm' && swarmPanelOpen ? swarmOpenedId : null;
  useEffect(() => { useSwarmStore.getState().hydrate(); }, []);
  const cliNames = useCliNames();
  const accents = useWorkspaceAccents();
  const {
    usage, tiles, memory, hubNames, boards, boardTasks, boardOpen,
  } = useShellReads(projectId, sinceMs);

  const swarms = useMemo<DashSwarm[]>(() => {
    void swarmRev;
    const state = useSwarmStore.getState();
    if (state.hydratedFor !== projectId) return [];
    return Object.values(state.swarms).map((r) => ({
      workspaceId: r.workspaceId,
      name: r.name,
      status: r.status,
      agents: r.agents,
      tasks: r.tasks,
    }));
  }, [swarmRev, projectId]);

  const liveSessionIds = useMemo(() => new Set(sessions.map((s) => s.id)), [sessions]);

  const workspaces = useMemo<DashWorkspace[]>(() => workspaceList.map((w) => ({
    id: w.id,
    name: w.name,
    lastActiveMs: Date.parse(w.lastOpened) || 0,
    agentTiles: Object.prototype.hasOwnProperty.call(tiles, w.id) ? tiles[w.id] : null,
    accent: accents[w.id],
  })), [workspaceList, tiles, accents]);

  const model = useMemo(() => openDashboardModel({
    now,
    currentWorkspaceId,
    currentWorkspaceName,
    workspaces,
    sessions,
    sessionStatus,
    spaceLive,
    asks,
    activeSessionId,
    liveSessionIds,
    swarms,
    openedSwarmWorkspaceId,
    cliNames,
  }, openRows), [
    now, currentWorkspaceId, currentWorkspaceName, workspaces, sessions,
    sessionStatus, spaceLive, asks, activeSessionId, liveSessionIds, swarms,
    openedSwarmWorkspaceId, cliNames, openRows,
  ]);

  const panels = useMemo(() => dashboardPanels(model), [model]);

  const roster = useMemo(() => dashboardRoster(panels), [panels]);
  const summary = useMemo(() => rosterSummary(roster), [roster]);
  const [filter, setFilter] = useState<RosterFilter>('all');
  const [query, setQuery] = useState('');
  const findRef = useRef<HTMLInputElement | null>(null);
  const filterNow: RosterFilter = filter !== 'all' && summary[filter] === 0 ? 'all' : filter;
  const shown = useMemo(() => filterRoster(roster, filterNow, query), [roster, filterNow, query]);
  const narrowed = filterNow !== 'all' || query.trim().length > 0;

  const memoryRows = useMemo(() => recentMemories(memory, hubNames, now, RAIL_ROWS), [memory, hubNames, now]);
  const showHub = useMemo(
    () => new Set(memoryRows.map((m) => m.hubName ?? '')).size > 1,
    [memoryRows],
  );

  const tasks = useMemo(() => boardRows(boards, boardTasks, RAIL_ROWS), [boards, boardTasks]);

  const strip = useMemo<UsageStripModel>(
    () => usageStrip({ now, sinceMs, bySource: usage, swarms, liveSessionIds }),
    [now, sinceMs, usage, swarms, liveSessionIds],
  );

  const railAgents = useMemo<RailAgent[]>(() => {
    const out: RailAgent[] = [];
    for (const group of roster) {
      for (const row of group.rows) {
        if (row.tone === 'done' || row.tone === 'stopped') continue;
        const busy = row.tone === 'running' || row.tone === 'starting';
        if (row.kind === 'space') {
          if (row.cliId) out.push({ id: row.id, label: row.label, cli: row.cliId, busy });
          continue;
        }
        const agent = swarms.find((s) => s.workspaceId === row.workspaceId)?.agents.find((a) => a.id === row.id);
        if (agent) out.push({ id: row.id, label: row.label, cli: agent.agentType, busy, scope: `swarm:${row.id}` });
      }
    }
    return out;
  }, [roster, swarms]);

  const onSelectAgent = useCallback((workspaceId: string, agentId: string) => {
    useDestinationStore.getState().close();
    showSwarmAgent(workspaceId, agentId);
  }, []);
  const onFocusTerminal = useCallback((sessionId: string) => {
    useDestinationStore.getState().close();
    showTerminal(sessionId);
  }, []);
  const onOpenMemory = useCallback((hub: string, title: string) => {
    useDestinationStore.getState().close();
    openMemoryNote(hub, title);
  }, []);
  const onOpenBoard = useCallback((boardProjectId: string) => {
    useDestinationStore.getState().close();
    openBoardProject(boardProjectId);
  }, []);
  const openWord = openTasksWord(boardOpen ?? 0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (!findRef.current || findRef.current.getClientRects().length === 0) return;
      e.preventDefault();
      findRef.current.focus();
      findRef.current.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const headline = rosterHeadline(summary);
  const sshOpen = useTerminalRemoteStore((state) => Object.keys(state.byId).length);
  const savedComputers = useSshComputers().length;

  return (
    <div className="dsh-root">
      <div className="dsh-page">
        <div className="dsh-area dsh-area-hero">
          <DashboardHero
            headline={headline}
            summary={summary}
            filter={filterNow}
            onFilter={setFilter}
            query={query}
            onQuery={setQuery}
            findRef={findRef}
          />
        </div>
        <div className="dsh-area dsh-area-limits">
          <PlanLimitsCard agents={railAgents} now={now} />
        </div>

        {summary.total > 0 && (
          <div className="dsh-area dsh-area-agents">
            <DashboardAgents
              groups={shown}
              projectId={projectId}
              narrowed={narrowed}
              onOpenTerminal={onFocusTerminal}
              onOpenSwarmAgent={onSelectAgent}
            />
            {shown.length === 0 && (
              <div className="dsh-nomatch">
                <p className="dsh-nomatch-line">No agent matches {query.trim() ? `\u201c${query.trim()}\u201d` : 'that'}.</p>
                <button type="button" className="dsh-nomatch-reset" onClick={() => { setQuery(''); setFilter('all'); }}>Show every agent</button>
              </div>
            )}
          </div>
        )}

        {(sshOpen > 0 || savedComputers > 0) && (
          <div className="dsh-area dsh-area-agents dsh-card dsh-ssh">
            <SshSessions onShow={onFocusTerminal} />
            <RemoteComputers />
          </div>
        )}

        <div className="dsh-area dsh-area-context">
          <BoardCard tasks={boardTasks !== null ? tasks : null} openWord={openWord} onOpenBoard={onOpenBoard} />
          <MemoryCard memories={memory !== null ? memoryRows : null} showHub={showHub} onOpenMemory={onOpenMemory} />
          <WeekCard strip={strip} />
        </div>
      </div>
    </div>
  );
};
