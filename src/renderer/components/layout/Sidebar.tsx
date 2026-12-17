import { SidebarBulkActionButton } from './SidebarBulkActionButton';
import { SidebarBrowserTabs } from './SidebarBrowserTabs';
import { closeWorkspaceBatch, workspaceCloseIdentity } from '../../lib/close-workspaces';
import { CLOSE_WORKSPACE_ROWS_EVENT, deleteSavedWorkspace, type CloseWorkspaceRowsRequest } from '../../lib/delete-workspace';
import { flushSessionSnapshot } from '../../lib/flush-session';
import { animateWorkspaceClose } from '../../lib/workspace-close-motion';
import { useClosingWorkspacesStore } from '../../stores/closing-workspaces-store';
import { swarmRowContext } from '../../lib/swarm-row-context';
import { workspaceTerminals } from '../../stores/sidebar-rows';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { workModes, openSurface } from '../../lib/surfaces';
import { createPortal } from 'react-dom';
import {
  Plus,
  X,
  Check,
  Pencil,
  Palette,
  Trash2,
  Bot,
  SlidersHorizontal,
  FolderOpen,
  Copy,
  MoreHorizontal,
  Layers,
} from 'lucide-react';
import { KindMark, type MarkKind } from './home-marks';
import { OpenMark } from './open-marks';
import {
  agentState, openItemsFor, rowHoldsCurrentGrid, rowSwarmWorkspaceId,
  sessionOfTab, showTerminal, toolOfTab,
  OPEN_STATE_LABEL, type OpenItem, type OpenItemState, type OpenThread,
} from './open-items';
import { closeViewLabel, spaceClosePrompt, swarmClosePrompt, terminalClosePrompt } from './close-view';
import { ConversationName } from './ConversationName';
import { RoleMark, roleColor } from '../swarm/SwarmMarks';
import { swarmController } from '../../lib/swarm/controller';
import type { SwarmRole } from '../../lib/swarm/types';
import { useDockStore } from '../../stores/dock-store';
import { closeSpaleChat } from '../../lib/open-spale-chat';
import { spaceNameError, useEnhancedWorkspaceStore } from '../../stores/enhanced-workspace-store';
import { entityNameError } from '../../../shared/entity-names';
import { NameTaken } from '../common/NameTaken';
import { useProjectStore } from '../../stores/project-store';
import { ensureWorkspace, suspendRowTracking, useOpenWorkspacesStore, wireOpenWorkspaces, KIND_LABEL, TOOL_KINDS, TOOL_TAB, toolPresent, type OpenEntry, type ToolKind } from '../../stores/open-workspaces-store';
import { wireEmptyWorkspaceSweep } from '../../stores/empty-workspaces';
import { useDestinationStore, type DestinationKind } from '../../stores/destination-store';
import {
  focusTarget, focusedRowKey, sidebarRows, workspaceRowKey,
  type FocusTarget, type FrontTab, type SidebarRow,
} from '../../stores/sidebar-rows';
import { useTerminalStore } from '../../stores/terminal-store';
import { useTerminalRemoteStore } from '../../stores/terminal-remote-store';
import { useSshLaunchStore } from '../../lib/ssh-launch';
import { remoteView } from '../../lib/terminal-remote';
import { useAgentStatusStore } from '../../stores/agent-status-store';
import { useSettingsStore } from '../../stores/settings-store';
import { liveAgents, useSwarmStore } from '../../stores/swarm-store';
import { useStageStore, resolveSwarmStage, resolveLegacySwarmStage } from '../../stores/stage-store';
import { CANCEL_SPACE_SETUP_EVENT, OPEN_SPACE_SETUP_EVENT, SPACE_WIZARD_ROW_KEY, spaceRowName, useSpaceStageStore } from '../../stores/space-stage-store';
import { useBrowserStore } from '../browser/browser-store';
import { confirmRightPanelClose, runRightPanelCleanup } from '../../lib/right-panel-owners';
import { useRightPanelStore } from '../right-panel/right-panel-store';
import { RightPanelViewIcon } from '../right-panel/RightPanelTabs';
import { useAndroidStore } from '../../stores/android-store';
import { emulatorSidebarLabel } from '../../lib/android/emulator-sidebar-label';
import { useFloatingStore } from '../../stores/floating-store';
import { useToastStore } from '../../stores/toast-store';
import { hasProcessProbe, processHasChildren } from '../../lib/swarm/fs';
import { changeWorkspaceFolder, duplicateWorkspace, EDIT_WORKSPACE_EVENT } from '../workspace/WorkspaceActions';
import { SidebarNotice } from './SidebarNotice';
import { SidebarUpdate } from '../update/AppUpdate';
import { SidebarFooter } from './SidebarFooter';
import { SidebarChats } from '../chat/SidebarChats';
import { Crew, OtherComputers, RunsOn, ThisComputer, useComputersShown } from './SidebarComputers';
import { useRemoteStudio } from '../../stores/remote-studio-store';
import { keepSpaceHomes, runsOn, spaceHomes, useOtherSpacesWatch } from '../../lib/other-spaces';
import { useSpaceLaunchStore } from '../../stores/space-launch-store';
import { useSshComputers } from '../../stores/ssh-computers-store';
import { dockFront } from './places';


export const SIDEBAR_RAIL_WIDTH = 56;
export const SIDEBAR_DEFAULT_WIDTH = 240;
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 400;
const SIDEBAR_COLLAPSE_BELOW = 120;

const LS_COLLAPSED = 'spale.sidebar.collapsed';
const LS_WIDTH = 'spale.sidebar.width';
const LS_COLOURS = 'spale.sidebar.colours';
const LS_ORDER = 'spale.sidebar.order';
const LS_EXPANDED = 'spale.sidebar.expanded';

export const WORKSPACE_ACCENTS = [
  '#3b82f6', '#10b981', '#8b5cf6', '#f97316', '#ec4899',
  '#06b6d4', '#f59e0b', '#22c55e', '#f43f5e', '#14b8a6',
  '#ef4444', '#0ea5e9', '#84cc16', '#eab308', '#94a3b8',
];

const RAIL_TIP_DELAY = 400;
const RENAME_MAX = 80;

const DESTINATIONS: Array<{ kind: ToolKind; label: string; mark: MarkKind }> = [
  { kind: 'dashboard', label: 'Dashboard', mark: 'dashboard' },
  { kind: 'plugins', label: 'Plugins', mark: 'plugins' },
  { kind: 'skills', label: 'Addons', mark: 'skills' },
];

const CloseMark: React.FC = () => (
  <svg
    viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor"
    strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
  >
    <path d="M7 7 L17 17" />
    <path d="M17 7 L7 17" />
  </svg>
);


function lsGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function lsSet(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { }
}

export function readSidebarCollapsed(): boolean {
  return lsGet(LS_COLLAPSED) === '1';
}
export function writeSidebarCollapsed(collapsed: boolean): void {
  lsSet(LS_COLLAPSED, collapsed ? '1' : '0');
}
export function readSidebarWidth(): number {
  const n = Number(lsGet(LS_WIDTH));
  if (!Number.isFinite(n) || n <= 0) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(n)));
}
export function writeSidebarWidth(width: number): void {
  lsSet(LS_WIDTH, String(Math.round(width)));
}

function readColours(): Record<string, string> {
  try {
    const parsed = JSON.parse(lsGet(LS_COLOURS) || '{}');
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string> = {};
    for (const [id, hex] of Object.entries(parsed)) {
      if (typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex)) out[id] = hex.toLowerCase();
    }
    return out;
  } catch { return {}; }
}
function readOrder(): string[] {
  try {
    const parsed = JSON.parse(lsGet(LS_ORDER) || '[]');
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}
function readExpanded(): Record<string, boolean> {
  try {
    const parsed = JSON.parse(lsGet(LS_EXPANDED) || '{}');
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, boolean> = {};
    for (const [key, v] of Object.entries(parsed)) if (typeof v === 'boolean') out[key] = v;
    return out;
  } catch { return {}; }
}

let rowKeysMigrated = false;
function migrateRowKeysOnce(entries: readonly OpenEntry[]): void {
  if (rowKeysMigrated) return;
  rowKeysMigrated = true;
  const moved = new Map<string, string>();
  for (const e of entries) if (e.workspaceId) moved.set(e.key, workspaceRowKey(e.workspaceId));
  if (moved.size === 0) return;

  const colours = readColours();
  let coloursChanged = false;
  for (const [from, to] of moved) {
    if (!(from in colours)) continue;
    if (!(to in colours)) colours[to] = colours[from];
    delete colours[from];
    coloursChanged = true;
  }
  if (coloursChanged) lsSet(LS_COLOURS, JSON.stringify(colours));

  const order: string[] = [];
  let orderChanged = false;
  for (const key of readOrder()) {
    const to = moved.get(key);
    if (to) orderChanged = true;
    const next = to ?? key;
    if (!order.includes(next)) order.push(next);
  }
  if (orderChanged) lsSet(LS_ORDER, JSON.stringify(order));
}


interface MenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  shortcut?: string;
  danger?: boolean;
  separator?: boolean;
  onSelect: () => void;
}

interface SwatchGrid {
  current: string;
  auto: string;
  onPick: (hex: string | null) => void;
}

interface StartChoices {
  modes: ReadonlyArray<{ id: string; title: string; tagline: string; mark: MarkKind; hue: number }>;
  onPick: (id: string) => void;
}

interface SidebarMenuProps {
  x: number;
  y: number;
  items: MenuItem[];
  swatches?: SwatchGrid;
  start?: StartChoices;
  leaving?: boolean;
  onClose: (immediate?: boolean) => void;
}

const SidebarMenu: React.FC<SidebarMenuProps> = ({ x, y, items, swatches, start, leaving, onClose }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [visible, setVisible] = useState(false);
  const [view, setView] = useState<'items' | 'colours' | 'start'>('items');

  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  const restoreFocus = useRef(true);
  useEffect(() => () => {
    if (restoreFocus.current && opener?.isConnected) opener.focus({ preventScroll: true });
  }, [opener]);
  const closeFromOutside = () => { restoreFocus.current = false; onClose(); };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    setPos({
      x: Math.max(8, Math.min(x, vw - r.width - 8)),
      y: Math.max(8, Math.min(y, vh - r.height - 8)),
    });
    const raf = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(raf);
  }, [x, y, view]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const el = ref.current;
      if (!el) return;
      const focusable = Array.from(el.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      if (focusable.length === 0) return;
      e.preventDefault();
      const i = focusable.indexOf(document.activeElement as HTMLButtonElement);
      const next = e.key === 'ArrowDown'
        ? focusable[(i + 1) % focusable.length]
        : focusable[(i - 1 + focusable.length) % focusable.length];
      next.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  useEffect(() => {
    const el = ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
    el?.focus({ preventScroll: true });
  }, [view]);

  return createPortal(
    <>
      {!leaving && <div className="sb-menu-overlay" onMouseDown={closeFromOutside} onContextMenu={(e) => { e.preventDefault(); closeFromOutside(); }} />}
      <div
        ref={ref}
        role="menu"
        className={`sb-menu${visible && !leaving ? ' is-visible' : ''}${leaving ? ' is-leaving' : ''}${view === 'start' ? ' is-start' : ''}`}
        style={{ left: pos.x, top: pos.y }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {view === 'items' ? (
          items.map((it) => (
            <React.Fragment key={it.id}>
              {it.separator && <div className="sb-menu-divider" role="separator" />}
              <button
                role="menuitem"
                className={`sb-menu-item${it.danger ? ' is-danger' : ''}`}
                onClick={() => {
                  if (it.id === 'new' && start) { setView('start'); return; }
                  if (it.id === 'colour' && swatches) { setView('colours'); return; }
                  onClose(true);
                  it.onSelect();
                }}
              >
                {it.icon && <span className="sb-menu-icon">{it.icon}</span>}
                <span className="sb-menu-label">{it.label}</span>
                {it.shortcut && <kbd className="sb-menu-kbd">{it.shortcut}</kbd>}
              </button>
            </React.Fragment>
          ))
        ) : view === 'start' && start ? (
          <div
            role="group"
            aria-label="New workspace"
            className="sb-start"
            onKeyDown={(e) => {
              const n = Number(e.key);
              if (!Number.isInteger(n) || n < 1 || n > start.modes.length) return;
              e.preventDefault();
              onClose(true);
              start.onPick(start.modes[n - 1].id);
            }}
          >
            <div className="sb-start-title">New workspace<span>Pick a surface</span></div>
            {start.modes.map((m, i) => (
              <button
                key={m.id}
                role="menuitem"
                className="sb-start-row"
                style={{ '--card-hue': m.hue, '--i': i } as React.CSSProperties}
                onClick={() => { onClose(true); start.onPick(m.id); }}
              >
                <span className="sb-start-mark"><KindMark kind={m.mark} /></span>
                <span className="sb-start-txt"><b>{m.title}</b><span>{m.tagline}</span></span>
                <kbd className="sb-menu-kbd">{i + 1}</kbd>
              </button>
            ))}
          </div>
        ) : swatches ? (
          <div className="sb-swatches" role="group" aria-label="Workspace colour">
            <div className="sb-swatches-title">Colour</div>
            <div className="sb-swatch-grid">
              {WORKSPACE_ACCENTS.map((hex) => {
                const selected = hex === swatches.current;
                return (
                  <button
                    key={hex}
                    className={`sb-swatch${selected ? ' is-selected' : ''}`}
                    style={{ ['--swatch' as string]: hex } as React.CSSProperties}
                    aria-label={hex}
                    aria-pressed={selected}
                    onClick={() => { onClose(true); swatches.onPick(hex); }}
                  >
                    {selected && <Check size={11} strokeWidth={3} />}
                  </button>
                );
              })}
            </div>
            <button
              className="sb-swatch-auto"
              onClick={() => { onClose(true); swatches.onPick(null); }}
            >
              <span className="sb-swatch-auto-dot" style={{ ['--swatch' as string]: swatches.auto } as React.CSSProperties} />
              Automatic
            </button>
          </div>
        ) : null}
      </div>
    </>,
    document.body,
  );
};


interface SidebarProps {
  collapsed: boolean;
  width: number;
  onCollapsedChange: (collapsed: boolean) => void;
  onWidthChange: (width: number) => void;
}

interface MenuState {
  x: number;
  y: number;
  forId: string | null;
  leaving?: boolean;
}

interface RailTip {
  top: number;
  name: string;
  path: string | null;
}

interface DropTarget {
  id: string;
  side: 'above' | 'below';
}

const clampWidth = (w: number) => Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(w)));

export const Sidebar: React.FC<SidebarProps> = ({ collapsed, width, onCollapsedChange, onWidthChange }) => {
  const workspaceList = useEnhancedWorkspaceStore((s) => s.workspaceList);
  const currentWorkspaceId = useEnhancedWorkspaceStore((s) => s.currentWorkspaceId);
  const hasProject = useProjectStore((s) => !!s.currentProject);
  const projectId = useProjectStore((s) => s.currentProject?.metadata.id ?? null);
  useEffect(() => {
    if (hasProject) void useEnhancedWorkspaceStore.getState().loadWorkspaceList();
  }, [hasProject, projectId]);

  const entries = useOpenWorkspacesStore((s) => s.entries);
  const activeKey = useOpenWorkspacesStore((s) => s.activeKey);
  useEffect(() => { wireOpenWorkspaces(); wireEmptyWorkspaceSweep(); }, []);
  const spaceStage = useSpaceStageStore((s) => s.stage);
  const launchOn = useSpaceLaunchStore((s) => s.launch?.computer);
  const launchRow = useSpaceLaunchStore((s) => s.launch?.ownerRowKey);
  const spaceDrafts = useSpaceStageStore((s) => s.drafts);
  const [closingAll, setClosingAll] = useState(false);
  const closingAllRef = useRef(false);
  const [closeSaveFailed, setCloseSaveFailed] = useState(false);
  const rows = useMemo(
    () => {
      const base = sidebarRows(entries, workspaceList).filter((r) => r.entryKey !== null);
      if (spaceStage?.mode !== 'create' || spaceStage.draftId) return base;
      return [...base, {
        key: SPACE_WIZARD_ROW_KEY,
        kind: 'terminals' as const,
        name: spaceRowName(spaceStage),
        entryKey: null,
        renamed: false,
      }];
    },
    [entries, workspaceList, spaceStage],
  );
  const rowByKey = useMemo(() => new Map(rows.map((r) => [r.key, r] as const)), [rows]);
  const entryByKey = useMemo(() => new Map(entries.map((e) => [e.key, e] as const)), [entries]);

  const sessions = useTerminalStore((s) => s.sessions);
  const remoteById = useTerminalRemoteStore((s) => s.byId);
  const remoteClis = useSshLaunchStore((s) => s.cliBySession);
  const remotes = useMemo(() => {
    const out: Record<string, { cli?: string; where: string }> = {};
    for (const [id, entry] of Object.entries(remoteById)) {
      const view = remoteView(entry.remote, entry.seen);
      out[id] = { cli: remoteClis[id], where: view.device || view.address || 'another computer' };
    }
    return out;
  }, [remoteById, remoteClis]);
  const savedComputers = useSshComputers();
  const showComputers = useOtherSpacesWatch();
  const computers = useComputersShown(showComputers);
  const othersOn = computers.length > 0;
  const remotePage = useRemoteStudio((s) => s.computer !== null);
  const sessionById = (id: string) => sessions.find((s) => s.id === id);
  const activeTerminalId = useTerminalStore((s) => s.activeId);
  const agentStatuses = useAgentStatusStore((s) => s.agents);
  const unread = useMemo(() => {
    let n = 0;
    for (const t of sessions) {
      if (t.background || t.type !== 'agent' || t.id === activeTerminalId) continue;
      const st = agentStatuses[t.id]?.status;
      if (st === 'done' || st === 'error') n++;
    }
    return n;
  }, [sessions, activeTerminalId, agentStatuses]);

  const newWorkspaceKeys = useSettingsStore(
    (s) => s.settings.shortcuts.find((b) => b.id === 'newWorkspace')?.keys ?? null,
  );

  const [colours, setColours] = useState<Record<string, string>>(() => {
    migrateRowKeysOnce(entries);
    return readColours();
  });
  const [order, setOrder] = useState<string[]>(readOrder);
  const [expanded, setExpanded] = useState<Record<string, boolean>>(readExpanded);
  const toggleExpanded = useCallback((key: string) => {
    setExpanded((prev) => ({ ...prev, [key]: !(prev[key] ?? true) }));
  }, []);
  useEffect(() => { lsSet(LS_EXPANDED, JSON.stringify(expanded)); }, [expanded]);

  useRightPanelStore((s) => s.displayedView);
  useRightPanelStore((s) => s.collapsed);
  useRightPanelStore((s) => s.workspaceId);
  useAndroidStore((s) => emulatorSidebarLabel(s, useRightPanelStore.getState().workspaceId));
  const browserTabs = useBrowserStore((s) => s.tabs);
  const activeBrowserTabId = useBrowserStore((s) => s.activeTabId);
  const browserWorkspaceId = useBrowserStore((s) => s.workspaceId);
  const openedSwarmWsId = useSwarmStore((s) => s.openedWorkspaceId);
  const swarmViewOn = useSwarmStore((s) => s.view === 'swarm');
  const stages = useStageStore((s) => s.stages);
  const scopedSwarmStages = useStageStore(s => s.swarmStages);
  const swarmRecords = useSwarmStore(s => s.swarms);
  const swarmHydrated = useSwarmStore(s => s.hydrated);
  const swarmStageLabels = useMemo(() => {
    const labels:Record<string,string|undefined> = {};
    if (!swarmHydrated) return labels;
    for (const row of entries) if (row.contents.includes('swarm')) {
      labels[row.key] = row.swarmWorkspaceId
        ? resolveSwarmStage(projectId,row.swarmWorkspaceId,Object.keys(swarmRecords).length > 0,!!swarmRecords[row.swarmWorkspaceId])?.label
        : resolveLegacySwarmStage(projectId,row.key,!!row.workspaceId && !!swarmRecords[row.workspaceId])?.label;
    }
    return labels;
  }, [entries,projectId,scopedSwarmStages,swarmRecords,swarmHydrated]);
  const hasSwarmRow = useMemo(() => entries.some((x) => x.contents.includes('swarm')), [entries]);
  const swarmWsId = hasSwarmRow && swarmViewOn ? openedSwarmWsId : null;
  const threadSig = useSwarmStore((s) => {
    const agents = swarmWsId ? s.swarms[swarmWsId]?.agents : undefined;
    return agents ? agents.map((a) => `${a.id}\u0001${a.label}\u0001${a.role}\u0001${agentState(a)}`).join('\u0002') : '';
  });
  const threads = useMemo<OpenThread[] | null>(() => {
    if (!swarmWsId) return null;
    if (!threadSig) return [];
    return threadSig.split('\u0002').map((part) => {
      const [id, label, role, state] = part.split('\u0001');
      return { id, label: label || id, role: role as SwarmRole, state: state as OpenItemState };
    });
  }, [swarmWsId, threadSig]);
  const swarmEntry = useMemo(() => {
    if (!swarmWsId) return null;
    return entries.find((e) => e.swarmWorkspaceId === swarmWsId)
      ?? entries.find((e) => !e.swarmWorkspaceId && e.workspaceId === swarmWsId)
      ?? entries.find((e) => !e.swarmWorkspaceId && e.contents.includes('swarm')) ?? null;
  }, [entries, swarmWsId]);

  const ordered = useMemo(() => {
    const byKey = new Map(rows.map((r) => [r.key, r] as const));
    const out: SidebarRow[] = [];
    for (const key of order) {
      const r = byKey.get(key);
      if (r) { out.push(r); byKey.delete(key); }
    }
    for (const r of rows) if (byKey.has(r.key)) out.push(r);
    return out;
  }, [rows, order]);

  const accentOf = useCallback(
    (id: string, index: number) => colours[id] ?? WORKSPACE_ACCENTS[index % WORKSPACE_ACCENTS.length],
    [colours],
  );

  const setColour = useCallback((id: string, hex: string | null) => {
    setColours((prev) => {
      const next = { ...prev };
      if (hex) next[id] = hex; else delete next[id];
      lsSet(LS_COLOURS, JSON.stringify(next));
      return next;
    });
  }, []);

  const commitOrder = useCallback((keys: string[]) => {
    setOrder(keys);
    lsSet(LS_ORDER, JSON.stringify(keys));
    const entryKeys: string[] = [];
    for (const k of keys) { const e = rowByKey.get(k)?.entryKey; if (e) entryKeys.push(e); }
    useOpenWorkspacesStore.getState().reorder(entryKeys);
  }, [rowByKey]);

  const frontCurrentTile = useCallback(() => {
    const id = useTerminalStore.getState().activeId;
    if (id) showTerminal(id);
  }, []);

  const openRow = useCallback(async (r: SidebarRow) => {
    useDestinationStore.getState().close();
    useRemoteStudio.getState().close();
    if (!r.entryKey) {
      if (!r.workspaceId) return;
      if (!(await useEnhancedWorkspaceStore.getState().openWorkspace(r.workspaceId))) return;
      frontCurrentTile();
      return;
    }
    if (!(await ensureWorkspace(r.workspaceId))) return;
    const ow = useOpenWorkspacesStore.getState();
    ow.activate(r.entryKey);
    const entry = ow.entries.find((e) => e.key === r.entryKey);
    const wsId = useEnhancedWorkspaceStore.getState().currentWorkspaceId;
    if (entry && !entry.spaceDraftId && (entry.frontView === 'workspace' || !entry.toolWindows?.length) && entry.kind === 'terminals' && rowHoldsCurrentGrid(entry, wsId)) frontCurrentTile();
  }, [frontCurrentTile]);

  const onCurrent = useCallback(async (r: SidebarRow, act: () => void) => {
    if (!(await ensureWorkspace(r.workspaceId))) return;
    act();
  }, []);

  const newWorkspace = useCallback(() => {
    openSurface('space');
  }, []);
  const newWorkspaceWithAgents = useCallback(() => {
    window.dispatchEvent(new CustomEvent('spalestudio:new-workspace-agents'));
  }, []);
  const renameProject = useCallback(async () => {
    const current = useProjectStore.getState().currentProject?.metadata.name ?? '';
    const name = await window.spalestudio.showInputDialog('Rename project', 'Project name', current);
    if (name && name.trim()) useProjectStore.getState().setProjectName(name.trim());
  }, []);

  const removeRow = useCallback(async (rowKey: string, entryKey: string, isCurrent: () => boolean = () => true) => {
    if (!isCurrent()) return;
    const entry = useOpenWorkspacesStore.getState().entries.find((e) => e.key === entryKey);
    for (const view of entry?.toolWindows ?? []) {
      if (!useFloatingStore.getState().floatingPanels[view.id]) continue;
      if (!isCurrent()) return;
      try { await window.spalestudio.floatRequestDockBack(view.id); }
      catch (error) {
        useToastStore.getState().addToast('error', `Could not close this workspace: ${String(error)}`);
        return;
      }
    }
    if (!isCurrent()) return;
    const sharedSwarmOnly = entry?.contents.length === 1 && entry.contents[0] === 'swarm'
      && useOpenWorkspacesStore.getState().entries.some(e => e.key !== entry.key && e.contents.includes('swarm'));
    if (entry && !sharedSwarmOnly) {
      await suspendRowTracking(async () => {
        const dock = useDockStore.getState();
        for (const k of entry.contents) {
          if (k === 'terminals' || k === 'windows') continue;
          if (k === 'swarm' && useOpenWorkspacesStore.getState().entries.some(e => e.key !== entry.key && e.contents.includes('swarm'))) continue;
          if (useFloatingStore.getState().floatingPanels[TOOL_TAB[k]]) continue;
          try { dock.removeTab(TOOL_TAB[k]); } catch { }
        }
        if (entry.contents.includes('terminals')) {
          const CLOSE_PASSES = 3;
          const stillOpen = () => {
            const sessions = useTerminalStore.getState().sessions;
            const wsId = useEnhancedWorkspaceStore.getState().currentWorkspaceId;
            const owned = new Set(workspaceTerminals(sessions, entry.workspaceId, wsId).map(s => s.id));
            return sessions.filter(s => !s.chatOwned
              && (owned.has(s.id) || (!!entry.workspaceId && s.workspaceId === entry.workspaceId)));
          };
          for (let pass = 0; ; pass++) {
            if (!isCurrent()) return;
            const closing = stillOpen();
            if (!closing.length) break;
            if (pass === CLOSE_PASSES) {
              throw new Error('Terminals keep being opened in this workspace while it closes. The workspace remains open.');
            }
            await useTerminalStore.getState().closeSessionsAndWait(closing.map(s => s.id));
          }
        }
      });
      if (!useOpenWorkspacesStore.getState().entries.some((e) => e.key === entryKey)) return;
    }
    if (isCurrent()) useOpenWorkspacesStore.getState().close(entryKey);
  }, []);

  const closeRow = useCallback(async (r: SidebarRow, confirmedStop = false, isCurrent: () => boolean = () => true) => {
    const entry = r.entryKey ? entryByKey.get(r.entryKey) ?? null : null;
    if (!isCurrent()) return;
    if (entry?.spaceDraftId) {
      await useOpenWorkspacesStore.getState().cancelSpaceSetupRow(entry.spaceDraftId);
      return;
    }
    if (r.key === SPACE_WIZARD_ROW_KEY) {
      window.dispatchEvent(new CustomEvent(CANCEL_SPACE_SETUP_EVENT));
      return;
    }
    if (entry && !(await confirmRightPanelClose(`row:${entry.key}`))) return;
    if (!isCurrent()) return;
    const closeOwnedViews = async () => {
      if (!isCurrent()) return false;
      if (entry && !(await runRightPanelCleanup(`row:${entry.key}`))) return false;
      if (!isCurrent()) return false;
      return !entry?.contents.includes('chat') || await closeSpaleChat();
    };
    const swarmWs = entry && entry.contents.includes('swarm')
      ? swarmRowContext(entry, currentWorkspaceId, useSwarmStore.getState().openedWorkspaceId, useOpenWorkspacesStore.getState().entries)
      : null;
    if (swarmWs) {
      const record = useSwarmStore.getState().swarms[swarmWs];
      const alive = new Set(useTerminalStore.getState().sessions.map((t) => t.id));
      const live = record ? liveAgents(record, alive).length : 0;
      const ask = swarmClosePrompt(live);
      if (ask && !confirmedStop) {
        const ok = await window.spalestudio.showConfirmDialog(ask.title, ask.body, ask.confirmLabel);
        if (!ok) return;
      }
      if (!(await closeOwnedViews()) || !isCurrent()) return;
      try {
        if (record) {
          await swarmController.stopAll(swarmWs, {
            mode: 'hard', reason: 'close', activityText: 'Closed',
            haltWorkspace: true, preserveProgress: true,
          });
          swarmController.detach(swarmWs);
        }
        await animateWorkspaceClose(r.key, async () => {
          if (r.entryKey && isCurrent()) await removeRow(r.key, r.entryKey, isCurrent);
        }, { entryKey: r.entryKey, name: r.name });
      } catch (error) {
        console.warn('[swarm] workspace kept open after failed stop', error);
      }
      return;
    }

    if (entry?.contents.includes('terminals')) {
      const live = workspaceTerminals(useTerminalStore.getState().sessions, entry.workspaceId, currentWorkspaceId);
      const ask = spaceClosePrompt(r.name, live.length, live.filter((s) => s.type === 'agent').length);
      if (ask && !confirmedStop) {
        const ok = await window.spalestudio.showConfirmDialog(ask.title, ask.body, ask.confirmLabel);
        if (!ok) return;
      }
    }

    if (!(await closeOwnedViews()) || !isCurrent()) return;
    if (r.entryKey) {
      try { await animateWorkspaceClose(r.key, () => removeRow(r.key, r.entryKey!, isCurrent), { entryKey: r.entryKey, name: r.name }); }
      catch (error) { useToastStore.getState().addToast('error', "Could not close workspace: " + String(error)); }
    }
  }, [entryByKey, currentWorkspaceId, removeRow]);

  const closeAllWorkspaces = useCallback(async () => {
    if (closingAllRef.current) return;
    if (useProjectStore.getState().isSwitchingProject) return;
    const scope = () => JSON.stringify([
      useProjectStore.getState().currentProject?.metadata.id ?? null,
      useProjectStore.getState().currentFilePath, useProjectStore.getState().isSwitchingProject,
    ]);
    const initialScope = scope();
    let scopeChanged = false;
    const observe = () => { if (scope() !== initialScope) scopeChanged = true; };
    const releaseProject = useProjectStore.subscribe(observe);
    const targets = rows.filter(row => row.entryKey !== null);
    const identities = new Map(useOpenWorkspacesStore.getState().entries.map(entry => [entry.key, workspaceCloseIdentity(entry)]));
    const sameOwner = (key: string) => {
      const entry = useOpenWorkspacesStore.getState().entries.find(row => row.key === key);
      return !!entry && identities.get(key) === workspaceCloseIdentity(entry);
    };
    const sameProject = () => !scopeChanged && scope() === initialScope;
    closingAllRef.current = true;
    setClosingAll(true);
    try {
      if (targets.length && !await window.spalestudio.showConfirmDialog(
        'Close all workspaces',
        `Close ${targets.length} open workspace${targets.length === 1 ? '' : 's'} and stop their agents, terminals, and other processes? Saved workspaces and history are kept.`,
        'Close all',
      )) return;
      if (!sameProject()) return;
      const result = await closeWorkspaceBatch(targets.map(row => row.entryKey!), {
        isCurrent: sameProject,
        isOpen: key => useOpenWorkspacesStore.getState().entries.some(entry => entry.key === key),
        close: async key => { const row = targets.find(row => row.entryKey === key); if (row) await closeRow(row, true, () => sameProject() && sameOwner(key)); },
        persist: flushSessionSnapshot,
      });
      setCloseSaveFailed(result === 'save-failed');
      if (result === 'save-failed') useToastStore.getState().addToast('error', 'Workspaces closed, but the closed state could not be saved. Press Close all again to retry saving.');
    } catch (error) {
      useToastStore.getState().addToast('error', `Could not close all workspaces: ${String(error)}`);
    } finally { releaseProject(); closingAllRef.current = false; setClosingAll(false); }
  }, [closingAll, rows, closeRow]);
  const closeItem = useCallback(async (r: SidebarRow, item: OpenItem) => {
    const target = item.closes;
    if (!target) return;
    const entry = r.entryKey ? entryByKey.get(r.entryKey) ?? null : null;
    const closesLastContent = entry && (
      (target.what === 'tool' && entry.contents.length === 1 && entry.contents[0] === target.kind
        && (!target.tabId || (entry.toolWindows?.length ?? 0) <= 1))
      || (target.what === 'terminal' && entry.contents.length === 1 && entry.contents[0] === 'terminals'
        && workspaceTerminals(useTerminalStore.getState().sessions, entry.workspaceId, currentWorkspaceId).length <= 1)
    );
    if (closesLastContent && !(await confirmRightPanelClose(`row:${entry.key}`))) return;
    const cleanupLastContent = async () => !closesLastContent || await runRightPanelCleanup(`row:${entry.key}`);
    if (target.what === 'right-panel') {
      const panel = useRightPanelStore.getState();
      if (panel.workspaceId === target.scope && (!target.view || panel.displayedView?.view === target.view)) panel.setCollapsed(true);
      return;
    }
    if (target.what === 'emulator') {
      if (await useAndroidStore.getState().closeEmulatorOwner(target.scope)) {
        useRightPanelStore.getState().closeView('emulator', target.scope);
      }
      return;
    }

    if (target.what === 'browser') {
      useBrowserStore.getState().closeTab(target.tabId);
      return;
    }

    if (target.what === 'space-setup') {
      if (target.draftId) { await useOpenWorkspacesStore.getState().cancelSpaceSetupRow(target.draftId); return; }
      window.dispatchEvent(new CustomEvent(CANCEL_SPACE_SETUP_EVENT));
      return;
    }

    if (target.what === 'terminal') {
      const busy = hasProcessProbe() ? await processHasChildren(target.pid) : false;
      const ask = terminalClosePrompt(item.label, busy);
      if (ask) {
        const ok = await window.spalestudio.showConfirmDialog(ask.title, ask.body, ask.confirmLabel);
        if (!ok) return;
      }
      if (!(await cleanupLastContent())) return;
      useTerminalStore.getState().removeSession(target.sessionId);
      return;
    }

    if (target.kind === 'swarm') {
      const swarmWs = entry ? swarmRowContext(entry, currentWorkspaceId, useSwarmStore.getState().openedWorkspaceId, useOpenWorkspacesStore.getState().entries) : null;
      const record = swarmWs ? useSwarmStore.getState().swarms[swarmWs] : undefined;
      const alive = new Set(useTerminalStore.getState().sessions.map((t) => t.id));
      const live = record ? liveAgents(record, alive).length : 0;
      const ask = swarmClosePrompt(live);
      if (ask) {
        const ok = await window.spalestudio.showConfirmDialog(ask.title, ask.body, ask.confirmLabel);
        if (!ok) return;
      }
      if (!(await cleanupLastContent())) return;
      if (record && swarmWs) {
        try {
          await swarmController.stopAll(swarmWs, {
            mode: 'hard', reason: 'close', activityText: 'Closed', haltWorkspace: true, preserveProgress: true,
          });
          swarmController.detach(swarmWs);
        } catch (error) {
          console.warn('[swarm] panel kept open after failed stop', error);
          return;
        }
      }
    }

    if (target.kind === 'memory' && !(await confirmRightPanelClose(`tool:${target.tabId ?? TOOL_TAB.memory}`))) return;
    if (target.kind !== 'swarm' && !(await cleanupLastContent())) return;
    if (target.kind === 'chat' && !(await closeSpaleChat())) return;

    if (target.kind === 'swarm' && entry && useOpenWorkspacesStore.getState().entries.some(e => e.key !== entry.key && e.contents.includes('swarm'))) {
      useOpenWorkspacesStore.getState().noteClosed('swarm', entry.key);
      return;
    }
    if (target.tabId && entry) {
      if (useFloatingStore.getState().floatingPanels[target.tabId]) {
        try { await window.spalestudio.floatRequestDockBack(target.tabId); }
        catch (error) {
          useToastStore.getState().addToast('error', `Could not close this window: ${String(error)}`);
          return;
        }
      }
      await useOpenWorkspacesStore.getState().closeToolWindow(entry.key, target.tabId);
      return;
    }
    const tab = TOOL_TAB[target.kind];
    const floating = useFloatingStore.getState();
    if (floating.floatingPanels[tab]) {
      if (target.kind === 'memory') {
        try { await window.spalestudio.floatRequestDockBack(tab); }
        catch (error) { useToastStore.getState().addToast('error', `Could not close this window: ${String(error)}`); return; }
      } else floating.dockBackPanel(tab);
    }
    if (target.kind === 'memory' && !(await confirmRightPanelClose(`tool:${tab}`))) return;
    try { useDockStore.getState().removeTab(tab); } catch { }
    if (target.kind === 'memory' && useDockStore.getState().model.getNodeById(tab)) return;
    useOpenWorkspacesStore.getState().noteClosed(target.kind, entry?.key);
  }, [entryByKey, currentWorkspaceId]);

  const deleteWorkspace = useCallback(async (r: SidebarRow) => {
    if (!r.workspaceId) { await closeRow(r); return; }
    const workspaceId = r.workspaceId;
    const entry = r.entryKey ? entryByKey.get(r.entryKey) ?? null : null;
    const live = entry?.contents.includes('terminals')
      ? workspaceTerminals(useTerminalStore.getState().sessions, entry.workspaceId, currentWorkspaceId) : [];
    const agents = live.filter((s) => s.type === 'agent').length;
    const stops = live.length
      ? ` Its ${live.length} open terminal${live.length === 1 ? '' : 's'}${agents ? ` (${agents} with an agent)` : ''} close.` : '';
    const ok = await window.spalestudio.showConfirmDialog(
      'Delete workspace',
      `Delete the saved workspace "${r.name}"? Its layout, terminals and open files are removed.${stops} This cannot be undone.`,
      'Delete',
    );
    if (!ok) return;
    if (await deleteSavedWorkspace(workspaceId) === 'failed') {
      useToastStore.getState().addToast('error', `Could not delete workspace "${r.name}".`);
    }
  }, [closeRow, entryByKey, currentWorkspaceId]);

  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const closeRowRef = useRef(closeRow);
  closeRowRef.current = closeRow;
  useEffect(() => {
    const stillOpen = (workspaceId: string) => useOpenWorkspacesStore.getState().entries.filter((e) => e.workspaceId === workspaceId);
    const onClose = (event: Event) => {
      const request = (event as CustomEvent<CloseWorkspaceRowsRequest>).detail;
      if (!request || request.taken) return;
      request.taken = true;
      void (async () => {
        for (const row of rowsRef.current.filter((r) => r.workspaceId === request.workspaceId && r.entryKey)) {
          await closeRowRef.current(row, true);
        }
        for (const e of stillOpen(request.workspaceId)) {
          if (!rowsRef.current.some((r) => r.entryKey === e.key)) useOpenWorkspacesStore.getState().close(e.key);
        }
        request.done(stillOpen(request.workspaceId).length === 0);
      })().catch(() => request.done(false));
    };
    window.addEventListener(CLOSE_WORKSPACE_ROWS_EVENT, onClose);
    return () => window.removeEventListener(CLOSE_WORKSPACE_ROWS_EVENT, onClose);
  }, []);

  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const renamingRef = useRef<{ id: string; value: string } | null>(null);
  const updateRenaming = useCallback((next: { id: string; value: string } | null) => {
    renamingRef.current = next;
    setRenaming(next);
  }, []);
  const beginRename = useCallback((r: SidebarRow) => {
    if (collapsed) onCollapsedChange(false);
    updateRenaming({ id: r.key, value: r.name });
  }, [collapsed, onCollapsedChange, updateRenaming]);
  const renameProblem = useCallback((r: SidebarRow | undefined, value: string): string | null => {
    const next = value.trim().slice(0, RENAME_MAX);
    if (!r || !next || next === r.name) return null;
    if (r.workspaceId) return spaceNameError(next, r.workspaceId);
    const entry = r.entryKey ? useOpenWorkspacesStore.getState().entries.find(e => e.key === r.entryKey) : undefined;
    if (entry?.kind !== 'swarm' || !entry.swarmWorkspaceId) return null;
    const swarms = Object.values(useSwarmStore.getState().swarms).map(s => ({ id: s.workspaceId, name: s.name }));
    return entityNameError('swarm', swarms, next, entry.swarmWorkspaceId);
  }, []);
  const commitRename = useCallback((leaving = false) => {
    const ren = renamingRef.current;
    if (!ren) return;
    const name = ren.value.trim().slice(0, RENAME_MAX);
    const r = rowByKey.get(ren.id);
    const problem = renameProblem(r, name);
    if (problem && !leaving) return;
    updateRenaming(null);
    if (problem) { useToastStore.getState().addToast('error', problem); return; }
    if (!name) return;
    if (!r || name === r.name) return;
    if (r.workspaceId) {
      const entryKey = r.entryKey;
      void useEnhancedWorkspaceStore.getState().renameWorkspace(r.workspaceId, name).then(ok => {
        if (ok && entryKey) useOpenWorkspacesStore.getState().rename(entryKey, name);
      });
      return;
    }
    if (r.entryKey) useOpenWorkspacesStore.getState().rename(r.entryKey, name);
  }, [updateRenaming, rowByKey, renameProblem]);
  const cancelRename = useCallback(() => updateRenaming(null), [updateRenaming]);

  const [menu, setMenu] = useState<MenuState | null>(null);
  const closeMenu = useCallback((immediate = false) => {
    if (immediate) { setMenu(null); return; }
    let wait = 200;
    try { if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) wait = 0; } catch { }
    if (wait === 0) { setMenu(null); return; }
    setMenu((m) => (m ? { ...m, leaving: true } : m));
    window.setTimeout(() => setMenu((m) => (m && m.leaving ? null : m)), wait);
  }, []);

  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<DropTarget | null>(null);
  const clearDrag = useCallback(() => { setDragId(null); setDrop(null); }, []);
  const reorder = useCallback((movedId: string, targetId: string, side: 'above' | 'below') => {
    if (movedId === targetId) return;
    const ids = ordered.map((r) => r.key).filter((id) => id !== movedId);
    const at = ids.indexOf(targetId);
    if (at < 0) return;
    ids.splice(side === 'above' ? at : at + 1, 0, movedId);
    commitOrder(ids);
  }, [ordered, commitOrder]);

  const [railTip, setRailTip] = useState<RailTip | null>(null);
  const railTimer = useRef<number | null>(null);
  const showRailTip = useCallback((el: HTMLElement, name: string, path: string | null) => {
    if (railTimer.current) window.clearTimeout(railTimer.current);
    railTimer.current = window.setTimeout(() => {
      const r = el.getBoundingClientRect();
      setRailTip({ top: r.top + r.height / 2, name, path });
    }, RAIL_TIP_DELAY);
  }, []);
  const hideRailTip = useCallback(() => {
    if (railTimer.current) { window.clearTimeout(railTimer.current); railTimer.current = null; }
    setRailTip(null);
  }, []);
  useEffect(() => { if (collapsed) return; hideRailTip(); }, [collapsed, hideRailTip]);
  useEffect(() => () => { if (railTimer.current) window.clearTimeout(railTimer.current); }, []);

  const asideRef = useRef<HTMLElement>(null);
  const [resizing, setResizing] = useState(false);
  const onResizeDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const aside = asideRef.current;
    if (!aside) return;
    const left = aside.getBoundingClientRect().left;
    let latest = width;
    let collapsedByDrag = false;
    setResizing(true);
    document.body.setAttribute('data-sidebar-resizing', '');

    const finish = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      document.body.removeAttribute('data-sidebar-resizing');
      setResizing(false);
      aside.style.width = '';
      if (collapsedByDrag) onCollapsedChange(true);
      else if (latest !== width) onWidthChange(latest);
    };
    const move = (ev: PointerEvent) => {
      const raw = ev.clientX - left;
      if (raw < SIDEBAR_COLLAPSE_BELOW) { collapsedByDrag = true; finish(); return; }
      latest = clampWidth(raw);
      aside.style.width = `${latest}px`;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  }, [width, onCollapsedChange, onWidthChange]);

  const menuRow = menu?.forId ? rowByKey.get(menu.forId) ?? null : null;
  const menuIndex = menuRow ? ordered.indexOf(menuRow) : -1;
  const rowMenuItems = (r: SidebarRow): MenuItem[] => {
    if (r.key === SPACE_WIZARD_ROW_KEY || (r.entryKey && entryByKey.get(r.entryKey)?.spaceDraftId)) {
      return [{
        id: 'close',
        label: 'Cancel setup',
        icon: <X size={13} />,
        onSelect: () => { void closeRow(r); },
      }];
    }
    const rename: MenuItem = { id: 'rename', label: 'Rename', icon: <Pencil size={13} />, shortcut: 'F2', onSelect: () => beginRename(r) };
    const colour: MenuItem = { id: 'colour', label: 'Change colour', icon: <Palette size={13} />, onSelect: () => {} };
    const close: MenuItem[] = r.entryKey
      ? [{ id: 'close', label: 'Close', icon: <X size={13} />, onSelect: () => { void closeRow(r); } }]
      : [];
    const isGrid = r.kind === 'terminals' || !!r.workspaceId;
    if (!isGrid) return [rename, colour, ...close];
    const live: MenuItem[] = [
      { id: 'dir', label: 'Change working folder…', icon: <FolderOpen size={13} />, onSelect: () => { void onCurrent(r, () => { void changeWorkspaceFolder(); }); } },
      { id: 'agents', label: 'Configure agents', icon: <Bot size={13} />, onSelect: () => { void onCurrent(r, () => window.dispatchEvent(new CustomEvent('spalestudio:configure-agents'))); } },
    ];
    const edit: MenuItem = { id: 'edit', label: 'Edit SpaleSpace…', icon: <SlidersHorizontal size={13} />, onSelect: () => { void onCurrent(r, () => window.dispatchEvent(new CustomEvent(EDIT_WORKSPACE_EVENT))); } };
    if (!r.workspaceId) return [edit, ...live, { ...rename, separator: true }, colour, ...close];
    return [
      edit,
      ...live,
      { id: 'duplicate', label: 'Duplicate workspace', icon: <Copy size={13} />, separator: true, onSelect: () => { void onCurrent(r, () => { void duplicateWorkspace(); }); } },
      rename,
      colour,
      ...close,
      { id: 'delete', label: 'Delete workspace', icon: <Trash2 size={13} />, danger: true, separator: true, onSelect: () => { void deleteWorkspace(r); } },
    ];
  };
  const menuItems: MenuItem[] = menuRow
    ? rowMenuItems(menuRow)
    : [
        { id: 'new', label: 'New workspace…', icon: <Plus size={13} />, shortcut: newWorkspaceKeys ?? undefined, onSelect: newWorkspace },
        { id: 'new-agents', label: 'New workspace with agents…', icon: <Bot size={13} />, onSelect: newWorkspaceWithAgents },
        ...(hasProject
          ? [{ id: 'project', label: 'Rename project…', icon: <Pencil size={13} />, separator: true, onSelect: () => { void renameProject(); } }]
          : []),
      ];
  const menuSwatches: SwatchGrid | undefined = menuRow
    ? {
        current: accentOf(menuRow.key, menuIndex),
        auto: WORKSPACE_ACCENTS[menuIndex % WORKSPACE_ACCENTS.length],
        onPick: (hex) => setColour(menuRow.key, hex),
      }
    : undefined;
  const menuStart: StartChoices | undefined = menuRow
    ? undefined
    : { modes: workModes, onPick: (id) => { const mode = workModes.find(item => item.id === id); if (mode) openSurface(mode.id, { newWorkspace: true }); } };

  const openHeaderMenu = useCallback((anchor: HTMLElement) => {
    const r = anchor.getBoundingClientRect();
    hideRailTip();
    setMenu(collapsed
      ? { x: r.right + 8, y: r.top, forId: null }
      : { x: r.left, y: r.bottom + 4, forId: null });
  }, [collapsed, hideRailTip]);
  const openRowMenuAt = useCallback((anchor: HTMLElement, key: string) => {
    const r = anchor.getBoundingClientRect();
    hideRailTip();
    setMenu({ x: r.left, y: r.bottom + 4, forId: key });
  }, [hideRailTip]);

  const leaving = useClosingWorkspacesStore((s) => s.names);
  const isLeaving = (r: SidebarRow) => r.entryKey !== null && r.entryKey in leaving;
  const count = ordered.filter((r) => !isLeaving(r)).length;
  const headerMenuOpen = !!menu && menu.forId === null;
  const addTip = 'Add or manage workspaces';

  const dockVersion = useDockStore((s) => s._version);

  const front = useMemo(() => dockFront(), [dockVersion]);
  const floatingPanels = useFloatingStore((s) => s.floatingPanels);
  const dockedTools = useMemo(
    () => TOOL_KINDS.filter((k) => toolPresent(k)),
    [dockVersion, floatingPanels],
  );
  const openDestination = useDestinationStore((st) => st.open);
  const workspaceVisible = openDestination === null && !remotePage;
  const focus = useMemo<FocusTarget>(() => {
    if (spaceStage) return { what: 'none' };
    const visibleTools: ToolKind[] = [];
    let gridOnScreen = false;
    for (const id of front.visible) {
      const tool = toolOfTab(id);
      if (tool) visibleTools.push(tool);
      else if (sessionOfTab(id)) gridOnScreen = true;
    }
    let head: FrontTab | null = null;
    if (front.front) {
      const tool = toolOfTab(front.front);
      const sessionId = tool ? null : sessionOfTab(front.front);
      head = tool ? { tool, tabId: front.front } : sessionId ? { sessionId } : null;
    }
    return focusTarget({ front: head, visibleTools, gridOnScreen, activeTerminalId });
  }, [front, activeTerminalId, spaceStage]);
  const focusedRow = useMemo(
    () => !workspaceVisible ? null : spaceStage
      ? spaceStage.mode === 'create'
        ? (spaceStage.draftId ? rows.find(row => entryByKey.get(row.entryKey ?? '')?.spaceDraftId === spaceStage.draftId)?.key ?? null : SPACE_WIZARD_ROW_KEY)
        : rows.find((r) => r.workspaceId === spaceStage.workspaceId)?.key ?? null
      : focusedRowKey(rows, entries, focus, currentWorkspaceId, activeKey),
    [rows, entries, focus, currentWorkspaceId, activeKey, spaceStage, workspaceVisible],
  );

  // A SpaleSpace made here whose terminals are all on another computer stands under that computer, while it is in the list.
  const runsOnName = new Map<string, string>();
  const homes = spaceHomes();
  const homesNow = new Map<string, string | null>();
  for (const r of ordered) {
    if (r.kind !== 'terminals') continue;
    const draft = r.entryKey ? entryByKey.get(r.entryKey)?.spaceDraftId : undefined;
    const owned = !draft && r.entryKey ? workspaceTerminals(sessions, r.workspaceId, currentWorkspaceId) : [];
    // Before its terminals stand in the list it is where it is being made, is being opened, or ran last.
    const meant = r.key === SPACE_WIZARD_ROW_KEY ? spaceStage?.computer
      : draft ? spaceDrafts.find((stage) => stage.draftId === draft)?.computer
        : r.entryKey && r.entryKey === launchRow ? launchOn
          : r.workspaceId ? homes[r.workspaceId] : undefined;
    const name = owned.length > 0 ? runsOn(owned, remoteById, savedComputers) : savedComputers.find((one) => one.id === meant)?.name;
    if (name) runsOnName.set(r.key, name);
    if (owned.length > 0 && r.workspaceId) homesNow.set(r.workspaceId, savedComputers.find((one) => one.name === name)?.id ?? null);
  }
  useEffect(() => { keepSpaceHomes(homesNow); });
  const underComputer = (r: SidebarRow): string | null => {
    const name = collapsed ? undefined : runsOnName.get(r.key);
    return name && computers.some((one) => one.name === name) ? name : null;
  };
  const rowsThere = new Map<string, React.ReactNode[]>();
  const hereCount = ordered.filter((r) => !isLeaving(r) && !underComputer(r)).length;

  return (
    <aside
      ref={asideRef}
      className={`sidebar${collapsed ? ' is-collapsed' : ''}${resizing ? ' is-resizing' : ''}`}
      style={{ width: collapsed ? SIDEBAR_RAIL_WIDTH : width }}
      aria-label="Workspaces"
    >
      <nav className="sb-nav" aria-label="Destinations">
        {DESTINATIONS.map((d) => {
          const on = openDestination === d.kind;
          return (
            <button
              key={d.kind}
              type="button"
              className={`sb-nav-row${on ? ' is-active' : ''}`}
              aria-current={on ? 'page' : undefined}
              aria-label={collapsed ? d.label : undefined}
              onClick={() => { useRemoteStudio.getState().close(); useDestinationStore.getState().show(d.kind as DestinationKind); }}
              onMouseEnter={collapsed ? (e) => showRailTip(e.currentTarget, d.label, null) : undefined}
              onMouseLeave={collapsed ? hideRailTip : undefined}
              onFocus={collapsed ? (e) => showRailTip(e.currentTarget, d.label, null) : undefined}
              onBlur={collapsed ? hideRailTip : undefined}
            >
              <span className="sb-nav-bar" aria-hidden="true" />
              {collapsed ? (
                <span className="sb-tile"><KindMark kind={d.mark} size={16} /></span>
              ) : (
                <>
                  <span className="sb-nav-icon" aria-hidden="true"><KindMark kind={d.mark} size={16} /></span>
                  <span className="sb-nav-label">{d.label}</span>
                </>
              )}
            </button>
          );
        })}
      </nav>
      <div className="sb-rule" role="presentation" />

      {collapsed ? (
        <div className="sb-head sb-head--rail">
          <button
            className={`sb-rail-add${headerMenuOpen ? ' is-open' : ''}`}
            aria-label={addTip}
            aria-haspopup="menu"
            aria-expanded={headerMenuOpen}
            onClick={(e) => openHeaderMenu(e.currentTarget)}
            onContextMenu={(e) => { e.preventDefault(); openHeaderMenu(e.currentTarget); }}
            onMouseEnter={(e) => showRailTip(e.currentTarget, addTip, null)}
            onMouseLeave={hideRailTip}
            onFocus={(e) => showRailTip(e.currentTarget, addTip, null)}
            onBlur={hideRailTip}
          >
            <Plus size={18} />
          </button>
        </div>
      ) : (
        <div className="sb-head">
          <div className="sb-head-title">
            <span className="sb-head-mark" aria-hidden="true"><Layers size={14} strokeWidth={1.9} /></span>
            <span className="sb-head-label">Workspaces</span>
            <span className="sb-head-count" aria-label={`${count} workspaces`}>{count}</span>
          </div>
          <div className="sb-head-actions">
            <SidebarBulkActionButton label="Close all workspaces" disabled={closingAll || (!rows.some(row => row.entryKey !== null) && !closeSaveFailed)} onClick={() => { void closeAllWorkspaces(); }} />
            <button
              className={`sb-head-btn sb-head-add${headerMenuOpen ? ' is-open' : ''}`}
              title={addTip}
              aria-label={addTip}
              aria-haspopup="menu"
              aria-expanded={headerMenuOpen}
              onClick={(e) => openHeaderMenu(e.currentTarget)}
              onContextMenu={(e) => { e.preventDefault(); openHeaderMenu(e.currentTarget); }}
            >
              <Plus size={14} />
            </button>
          </div>
        </div>
      )}

      <div className="sb-list" role="list">
        {othersOn && !collapsed && hereCount > 0 && <ThisComputer count={hereCount} />}
        {count > 0 && ordered.map((r, index) => {
            if (isLeaving(r)) return null;
            const setupId = r.entryKey ? entryByKey.get(r.entryKey)?.spaceDraftId : undefined;
            const setupStage = setupId ? spaceDrafts.find(stage => stage.draftId === setupId) : spaceStage;
            const active = workspaceVisible && r.entryKey !== null && r.entryKey === activeKey;
            const quiet = r.entryKey === null;
            const isCurrent = workspaceVisible && !!r.workspaceId && r.workspaceId === currentWorkspaceId;
            const isFocused = r.key === focusedRow;
            const accent = accentOf(r.key, index);
            const isRenaming = renaming?.id === r.key;
            const ownedTerminals = !setupId && r.kind === 'terminals' && r.entryKey
              ? workspaceTerminals(sessions, r.workspaceId, currentWorkspaceId) : [];
            const terminals = ownedTerminals.length;
            const elsewhere = runsOnName.get(r.key) ?? null;
            const under = underComputer(r);
            const agents = ownedTerminals.filter(s => s.type === 'agent').length;
            const countShown = terminals > 1 ? terminals : 0;
            const countTitle = agents > 0
              ? `${terminals} terminals, ${agents} of them agent${agents === 1 ? '' : 's'}`
              : `${terminals} terminals`;
            const badge = active && r.kind === 'terminals' ? unread : 0;
            const markKind: MarkKind = r.kind === 'terminals' || r.kind === 'windows' ? 'space' : r.kind;
            const Icon: React.FC<{ size?: number }> = ({ size = 16 }) => <KindMark kind={markKind} size={size} />;
            const building = !!setupId || r.key === SPACE_WIZARD_ROW_KEY;
            const path = building
              ? 'Being set up'
              : quiet
                ? 'Not open'
                : r.workspaceId
                  ? (workspaceList.find((w) => w.id === r.workspaceId)?.projectName ?? null)
                  : (r.renamed ? KIND_LABEL[r.kind] : null);
            const tooltip = [r.name, path, elsewhere && `On ${elsewhere}, over ssh`].filter(Boolean).join('\n');
            const dropSide = drop?.id === r.key && dragId && dragId !== r.key ? drop.side : null;
            const entry = r.entryKey ? entryByKey.get(r.entryKey) ?? null : null;
            const listable = !collapsed && (!!entry || building);
            const wizardItems: OpenItem[] = building && setupStage
              ? [{ id: 'stage', mark: { tool: 'space' }, label: setupStage.step,
                active: !setupId || spaceStage?.draftId === setupId, focused: !setupId || spaceStage?.draftId === setupId,
                focus: () => { if (setupId) window.dispatchEvent(new CustomEvent(OPEN_SPACE_SETUP_EVENT,{detail:{draftId:setupId}})); },
                closes: {what:'space-setup',draftId:setupId} }]
              : [];
            const items = [ ...wizardItems, ...(listable && entry
              ? openItemsFor({ entry, currentWorkspaceId, sessions, activeTerminalId, browserTabs, activeBrowserTabId, browserWorkspaceId, threads: entry === swarmEntry ? threads : null, swarmWorkspaceId: entry === swarmEntry ? swarmWsId : null, focusTarget: focus, dockedTools, stages: { ...stages, swarm: swarmStageLabels[entry.key] }, spaceStage: spaceStage?.mode === 'edit' && entry.workspaceId === spaceStage.workspaceId ? spaceStage : null, remotes })
                .filter(item => !item.browser && !('rightPanel' in item.mark))
                .map(item => item.id === 'stage' && entry.key !== activeKey ? { ...item, focused: false } : item)
              : []) ];
            const expandable = listable && items.length > 0;
            const isExpanded = expandable && (expanded[r.key] ?? true);
            const crew = items.flatMap((item) => (item.closes?.what === 'terminal' && 'open' in item.mark ? [item.mark.open] : []));

            const rowEl = (
              <div
                role="listitem"
                className={[
                  'sb-row',
                  active ? 'is-active' : '',
                  isFocused ? 'is-focused' : '',
                  quiet ? 'is-quiet' : '',
                  isCurrent ? 'is-current' : '',
                  dragId === r.key ? 'is-dragging' : '',
                  dropSide === 'above' ? 'drop-above' : '',
                  dropSide === 'below' ? 'drop-below' : '',
                  isRenaming ? 'is-renaming' : '',
                  menu?.forId === r.key ? 'has-menu' : '',
                ].filter(Boolean).join(' ')}
                style={{ ['--ws-accent' as string]: accent } as React.CSSProperties}
                tabIndex={isRenaming ? -1 : 0}
                aria-current={active ? 'true' : undefined}
                aria-label={collapsed ? tooltip : undefined}
                title={collapsed || isRenaming ? undefined : tooltip}
                draggable={!isRenaming}
                onClick={() => { if (!isRenaming) void openRow(r); }}
                onDoubleClick={(e) => { e.preventDefault(); if (!isRenaming) beginRename(r); }}
                onKeyDown={(e) => {
                  if (isRenaming) return;
                  if (e.key === 'F2') { e.preventDefault(); beginRename(r); }
                  else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void openRow(r); }
                  else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); openRowMenuAt(e.currentTarget, r.key); }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  hideRailTip();
                  setMenu({ x: e.clientX, y: e.clientY, forId: r.key });
                }}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', r.key);
                  hideRailTip();
                  setDragId(r.key);
                }}
                onDragOver={(e) => {
                  if (!dragId) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  const rect = e.currentTarget.getBoundingClientRect();
                  const side: 'above' | 'below' = e.clientY < rect.top + rect.height / 2 ? 'above' : 'below';
                  setDrop((prev) => (prev && prev.id === r.key && prev.side === side ? prev : { id: r.key, side }));
                }}
                onDragLeave={(e) => {
                  if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                  setDrop((prev) => (prev?.id === r.key ? null : prev));
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const moved = dragId || e.dataTransfer.getData('text/plain');
                  const rect = e.currentTarget.getBoundingClientRect();
                  const side: 'above' | 'below' = e.clientY < rect.top + rect.height / 2 ? 'above' : 'below';
                  if (moved) reorder(moved, r.key, side);
                  clearDrag();
                }}
                onDragEnd={clearDrag}
                onMouseEnter={collapsed ? (e) => showRailTip(e.currentTarget, r.name, path) : undefined}
                onMouseLeave={collapsed ? hideRailTip : undefined}
                onFocus={collapsed ? (e) => showRailTip(e.currentTarget, r.name, path) : undefined}
                onBlur={collapsed ? hideRailTip : undefined}
              >
                <span className="sb-row-bar" aria-hidden="true" />

                {collapsed ? (
                  <span className="sb-tile">
                    <Icon size={16} />
                    {badge > 0 && <span className="sb-badge sb-badge--unread sb-badge--float">{badge}</span>}
                    {countShown > 0 && <span className="sb-badge sb-badge--count sb-badge--float sb-badge--float-low">{countShown}</span>}
                  </span>
                ) : (
                  <>
                    <span className="sb-row-icon" aria-hidden="true"><Icon size={15} /></span>
                    {isRenaming ? (
                      <input
                        className="sb-rename"
                        value={renaming!.value}
                        maxLength={RENAME_MAX}
                        autoFocus
                        spellCheck={false}
                        aria-label="Workspace name"
                        onChange={(e) => updateRenaming({ id: r.key, value: e.target.value })}
                        onFocus={(e) => e.currentTarget.select()}
                        onBlur={() => commitRename(true)}
                        aria-invalid={!!renameProblem(r, renaming!.value) || undefined}
                        aria-describedby={renameProblem(r, renaming!.value) ? `sb-name-taken-${r.key}` : undefined}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') { e.preventDefault(); commitRename(false); }
                          else if (e.key === 'Escape') { e.preventDefault(); cancelRename(); }
                        }}
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                      />
                    ) : elsewhere && !under ? (
                      <span className="sb-row-two"><span className="sb-row-label">{r.name}</span><RunsOn computer={elsewhere} /></span>
                    ) : (
                      <span className="sb-row-label">{r.name}</span>
                    )}
                    {badge > 0 && (
                      <span className="sb-badge sb-badge--unread" title={`${badge} agent${badge === 1 ? '' : 's'} finished`}>
                        {badge}
                      </span>
                    )}
                    {!isExpanded && crew.length > 0 ? <Crew kinds={crew} title={countTitle} /> : countShown > 0 && (
                      <span className="sb-badge sb-badge--count" title={countTitle}>{countShown}</span>
                    )}
                    {expandable && (
                      <button
                        className={`sb-row-chev${isExpanded ? ' is-open' : ''}`}
                        tabIndex={-1}
                        aria-label={isExpanded ? `Hide what is open in ${r.name}` : `Show what is open in ${r.name}`}
                        aria-expanded={isExpanded}
                        title={isExpanded ? 'Hide contents' : 'Show contents'}
                        onClick={(e) => { e.stopPropagation(); toggleExpanded(r.key); }}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                      >
                        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M9 6 L15 12 L9 18" />
                        </svg>
                      </button>
                    )}
                    <button
                      className="sb-row-more"
                      tabIndex={-1}
                      aria-label={`${r.name} actions`}
                      aria-haspopup="menu"
                      aria-expanded={menu?.forId === r.key}
                      title="Actions"
                      onClick={(e) => { e.stopPropagation(); openRowMenuAt(e.currentTarget, r.key); }}
                      onDoubleClick={(e) => e.stopPropagation()}
                      onMouseDown={(e) => e.stopPropagation()}
                    >
                      <MoreHorizontal size={13} />
                    </button>
                  </>
                )}
              </div>
            );

            const whole = (
              <div className="sb-entry" data-sidebar-workspace={r.key} key={r.key}>
                {rowEl}
                {isRenaming && !collapsed && (
                  <NameTaken id={`sb-name-taken-${r.key}`} message={renameProblem(r, renaming!.value)} />
                )}
                {isExpanded && (
                  <div
                    className="sb-sub"
                    role="list"
                    aria-label={`Open in ${r.name}`}
                    style={{ ['--ws-accent' as string]: accent } as React.CSSProperties}
                  >
                    {items.length === 0 ? (
                      <div className="sb-sub-empty" role="listitem">Nothing open</div>
                    ) : items.map((it) => (
                      <div key={it.id} className={`sb-sub-row${it.browser ? ' sb-sub-browser' : ''}${it.nested ? ' is-nested' : ''}`} role="listitem">
                        <button
                          className={`sb-sub-item${workspaceVisible && it.active ? ' is-active' : ''}${workspaceVisible && it.focused ? ' is-focused' : ''}${it.state ? ' is-agent' : ''}`}
                          title={it.state ? `${it.label}\n${OPEN_STATE_LABEL[it.state]}` : it.detail ? `${it.label}\n${it.detail}` : it.label}
                          aria-label={it.state ? `${it.label} — ${OPEN_STATE_LABEL[it.state]}` : undefined}
                          aria-current={workspaceVisible && (it.focused || it.active) ? 'true' : undefined}
                          onClick={() => { useRemoteStudio.getState().close(); it.focus(); }}
                          onKeyDown={(e) => {
                            if (!it.closes) return;
                            if (e.key !== 'Delete' && e.key !== 'Backspace') return;
                            e.preventDefault();
                            e.stopPropagation();
                            void closeItem(r, it);
                          }}
                        >
                          <span
                            className={`sb-sub-mark${'role' in it.mark ? ' is-role' : ''}`}
                            aria-hidden="true"
                            style={'role' in it.mark ? ({ ['--role-tint' as string]: roleColor(it.mark.role) } as React.CSSProperties) : undefined}
                          >
                            {'open' in it.mark
                              ? <OpenMark kind={it.mark.open} size={14} />
                              : 'tool' in it.mark
                                ? <KindMark kind={it.mark.tool} size={14} />
                                : 'rightPanel' in it.mark
                                  ? <RightPanelViewIcon view={it.mark.rightPanel} size={14} />
                                  : <RoleMark role={it.mark.role} size={14} />}
                          </span>
                          <span className="sb-sub-label">{it.label}</span>
                          {'open' in it.mark && it.mark.ssh && <span className="sb-sub-ssh" title={it.detail}>ssh</span>}
                          {it.closes?.what === 'terminal' && <ConversationName session={sessionById(it.closes.sessionId)} />}
                          {it.state && <span className="sb-sub-state" data-state={it.state} aria-hidden="true" />}
                        </button>
                        {it.browser && <SidebarBrowserTabs browser={it.browser} />}
                        {it.closes && (
                          <button
                            className="sb-sub-close"
                            tabIndex={-1}
                            aria-label={closeViewLabel(it.label, it.closes.what)}
                            title={`${closeViewLabel(it.label, it.closes.what)} (Delete)`}
                            onClick={(e) => { e.stopPropagation(); void closeItem(r, it); }}
                            onMouseDown={(e) => e.stopPropagation()}
                          >
                            <CloseMark />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
               </div>
             );
            if (!under) return whole;
            rowsThere.set(under, [...(rowsThere.get(under) ?? []), whole]);
            return null;
           })}
        {othersOn && <OtherComputers computers={computers} collapsed={collapsed} accents={WORKSPACE_ACCENTS} mine={rowsThere} onTip={showRailTip} onTipGone={hideRailTip} />}
       </div>

      <SidebarChats collapsed={collapsed} computers={computers} />

      <SidebarNotice collapsed={collapsed} />

      <SidebarUpdate collapsed={collapsed} />

      <SidebarFooter collapsed={collapsed} />

      {!collapsed && (
        <div
          className="sb-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          onPointerDown={onResizeDown}
          onDoubleClick={() => onWidthChange(SIDEBAR_DEFAULT_WIDTH)}
        />
      )}

      {menu && (menu.forId === null || menuRow) && (
        <SidebarMenu
          key={menu.forId ?? 'header'}
          x={menu.x}
          y={menu.y}
          items={menuItems}
          swatches={menuSwatches}
          start={menuStart}
          leaving={menu.leaving}
          onClose={closeMenu}
        />
      )}

      {collapsed && railTip && createPortal(
        <div
          className="sb-rail-tip"
          role="tooltip"
          style={{ left: SIDEBAR_RAIL_WIDTH + 10, top: railTip.top }}
        >
          <span className="sb-rail-tip-name">{railTip.name}</span>
          {railTip.path && <span className="sb-rail-tip-path">{railTip.path}</span>}
        </div>,
        document.body,
      )}
    </aside>
  );
};
