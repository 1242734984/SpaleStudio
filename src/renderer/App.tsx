export { workspaceLanguageReady } from './lib/i18n-workspace';
import { availableLanguages } from './lib/i18n-runtime';
import { chooseLanguage } from './lib/language';
import { announceLanguageChanges } from './lib/language-notice';
import { SwarmPermissionCenter } from './components/settings/SwarmPermissionsSection';
import { autoUpdateOutdatedHooks } from './lib/addons/service';
import { FLUSH_SESSION_EVENT, type SessionFlushRequest } from './lib/flush-session';
import { confirmAllRightPanelClose, runAllRightPanelCleanup } from './lib/right-panel-owners';
import { useTerminalRuntime } from './hooks/useTerminalRuntime';
import { wireAgentBusWorkspaces } from './lib/agent-bus-workspaces';
import { wireUniqueTerminalNames } from './lib/unique-terminal-names';
import { watchSwarmAgentViews } from './lib/swarm/agent-view';
import { installFloatingTerminalLinks } from './lib/browser/floating-terminal-links';
import { installRemoteBrowserLinks } from './lib/browser/remote-browser-links';
import { pageBootSessionSweep, sweepBootSessions } from './lib/boot-session-sweep';
import { SpaceLaunchScreen } from './components/workspace/SpaceLaunchScreen';
import { CliPreparationNotice } from './components/common/CliPreparationNotice';
import { beginSpaceLaunch, bindSpaceTerminal, updateSpaceLaunchRow, updateSpaceCliPreparation, finishSpaceLaunch, dismissSpaceLaunch, useSpaceLaunchStore, waitingTileId, waitingTileTakenBy, waitingTilesKey, withWaitingTiles, inOrderOf } from './stores/space-launch-store';
import { captureApplicationError } from './lib/application-diagnostics';
import { technicalDetails } from './lib/diagnostic-details';
import { hasSavedOpenRows, restoredWorkspaceId, selectProjectWorkspace } from './lib/project-workspace-restore';
import { flushAllAgentDrafts, hasUnsavedAgentDrafts } from './components/terminal/agent-session-gui-drafts';
import { BridgeHealthBanner } from './components/layout/BridgeHealthBanner';
import { useSuppressNativeOverlay } from './components/browser/browser-store';
import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Actions, type TabNode } from 'flexlayout-react';
import { Terminal as TerminalIcon } from 'lucide-react';
import {
  Sidebar,
  readSidebarCollapsed,
  readSidebarWidth,
  writeSidebarCollapsed,
  writeSidebarWidth,
} from './components/layout/Sidebar';
import { useAgentMonitor } from './hooks/useAgentMonitor';
import { startNotifications } from './lib/notify';
import { startPairController } from './lib/pair/controller';
import { useRunnerFeed } from './hooks/useRunnerFeed';
import { TopBar } from './components/layout/TopBar';
import { useDestinationStore } from './stores/destination-store';
import { DestinationOverlay } from './components/layout/DestinationOverlay';
import { DockLayout } from './components/dock/DockLayout';
import { ClosingSpace, useClosingSpaceInFront } from './components/workspace/ClosingSpace';
import { RightPanel } from './components/right-panel/RightPanel';
import { CommandPalette } from './components/modals/CommandPalette';
import { AgentProfileModal } from './components/modals/AgentProfileModal';
import { TerminalSwitcher } from './components/terminal/TerminalSwitcher';
import { ProjectManager } from './components/modals/ProjectManager';
import { WorkspaceManager } from './components/modals/WorkspaceManager';
import { ToastContainer } from './components/common/Toast';
import { confirmUnsavedChanges } from './components/common/UnsavedChangesDialog';
import { NotificationContainer } from './components/common/NotificationToast';
import { DiagnosticReportDialog } from './components/notifications/DiagnosticReportDialog';
import { ChatDeleteConfirmation } from './components/chat/ChatDeleteConfirmation';
import { useThemeStore } from './stores/theme-store';
import { useTerminalStore, pendingScrollback, pendingAdoptionRepaint } from './stores/terminal-store';
import { useCliCapsStore } from './stores/cli-caps-store';
import { sessionToAdopt, buildAdoptedSession, ownedSessionToRestore, liveSessionsHoldingHistory, AmbiguousWorkspaceTerminalError, WorkspaceTerminalVerificationError } from './lib/session-adoption';
import { TerminalPanel } from './components/terminal/TerminalPanel';
import { workspaceTerminals } from './stores/sidebar-rows';
import { registerTerminalArchive } from './lib/terminal-history';
import { resolveSavedTerminal, savedAgentContinuation, applySavedTerminalIdentity, savedAgentFallbackNeedsWarning, continuationFacts } from './lib/saved-terminal-continuation';
import { openSshSession, openTypedSshSession } from './lib/ssh-open';
import { installRemoteControl } from './lib/remote-control';
import { RemoteStudio } from './components/workspace/RemoteStudio';
import { useRemoteStudio } from './stores/remote-studio-store';
import { SSH_PLAIN } from './lib/ssh-computers';
import { sshComputers } from './stores/ssh-computers-store';
import { resumeAgentHistory } from './lib/resume-agent-history';
import { withLastMode } from './lib/agent-mode-memory';
import { awaitPendingTerminalCloses, subscribeTerminalCloses } from './lib/terminal-close';
import { beginTerminalIO } from './lib/terminal-io';
import { useSwarmStore, reconcileWithLiveTerminals } from './stores/swarm-store';
import { swarmController } from './lib/swarm/controller';
import { installAutomation } from './lib/automation';
import { installOwnerViews } from './lib/automation-owner-views';
import { useSettingsStore } from './stores/settings-store';
import './lib/resource-activity';

const HistoryPanel = React.lazy(() => import('./components/panels/HistoryPanel').then(m => ({ default: m.HistoryPanel })));
const SnippetsPanel = React.lazy(() => import('./components/panels/SnippetsPanel').then(m => ({ default: m.SnippetsPanel })));
const SettingsModal = React.lazy(() => import('./components/modals/SettingsModal').then(m => ({ default: m.SettingsModal })));
function SettingsModalWhenOpened() {
  const isOpen = useSettingsStore(s => s.isOpen);
  const [opened, setOpened] = useState(isOpen);
  if (isOpen && !opened) setOpened(true);
  return opened ? <React.Suspense fallback={null}><SettingsModal /></React.Suspense> : null;
}
import { useResourceStore } from './stores/resource-store';
import { useCommandPaletteStore } from './stores/command-palette-store';
import { checkForUpdate, followAppUpdate } from './stores/app-update-store';
import { setAppCloser } from './lib/app-close';
import { useToastStore } from './stores/toast-store';
import { agentBusWords } from './lib/agent-bus-text';
import { claimTerminalHistory, HistoryOwnershipUnavailable, ownsHistory, SPACE_RESTORE_UNCHECKED_MESSAGE } from './lib/entity-isolation';
import { useProjectStore, buildTerminalConfigs, terminalCompositionKey } from './stores/project-store';
import { useNotificationStore } from './stores/notification-store';
import { activateNotificationRoute } from './lib/notify/activate';
import { useFileExplorerStore } from './stores/file-explorer-store';
import { useDockStore } from './stores/dock-store';
import { useOpenWorkspacesStore, parseRows, persistOpenRows, isRowTrackingSuspended, suspendRowTracking, suspendRowTrackingKeepingRows, suspendRowTrackingRestoringRows } from './stores/open-workspaces-store';
import { pruneClosedToolWindows, toolWindowRestoreFilter, remapToolWindowConfig } from './lib/tool-windows';
import { useRunnerStore } from './stores/runner-store';
import { useMediaStore, restoreMediaWorkspaceState } from './stores/media-store';
import { useFloatingStore, dockProjectFloatingPanels, restoreProjectFloatingPanels, snapshotProjectFloatingPanels, type ProjectFloatingPanel } from './stores/floating-store';
import { useGitStore } from './stores/git-store';
import { useAgentsStore } from './stores/agents-store';
import { useNotesStore } from './stores/notes-store';
import { useStudyStore } from './stores/study-store';
import { useNetworkStore } from './stores/network-store';
import { useEnhancedWorkspaceStore, beginWorkspaceProjectTransition, endWorkspaceProjectTransition, captureWorkspaceProjectContext } from './stores/enhanced-workspace-store';
import { cleanupProjectRendererResources } from './lib/project-renderer-resources';
import { useExtensionsStore } from './stores/extensions-store';
import { getAllExtensionManifests } from './extensions/registry';
import { useShortcuts } from './hooks/useShortcuts';
import { agentUpdateFinished, agentUpdateUnderway, prepareAgentCli, buildResourceProfile, resolvedTerminalLaunch } from './lib/resource-provider';
import { keptPermission, spacePermissionFor, spacePermissionLaunch } from './lib/agent-launch-options';
import { properName, createQueuedTerminal, createTerminalSession, createAgentSession as createCliAgentSession, createSplitSession, CliNotFoundError } from './lib/create-terminal-session';
import { captureMemory, rememberTile, tileAgent, tileHasMoved } from './lib/memory/capture';
import { Plus } from 'lucide-react';
import { NowPlayingBar } from './components/media/NowPlayingBar';
import { AgentSecretCard } from './components/agent-secrets/AgentSecretCard';
import { AboutModal } from './components/modals/AboutModal';
import { reportDiagnostic } from './stores/diagnostic-report-store';
import { CrashReportModal } from './components/modals/CrashReportModal';
import { SetupWizard } from './components/modals/SetupWizard';
import { openAddons } from './components/addons/addons-navigation';
import { RunNoFileDialog } from './components/ide/RunToolbar';
import { ProjectGateScreen } from './components/layout/ProjectGateScreen';
import { WindowDragStrip } from './components/common/WindowDragStrip';
import { WorkspaceRail } from './components/workspace/WorkspaceRail';
import { TerminalGridOverlay } from './components/layout/TerminalGridOverlay';
import { allToGui, allToTerminalFaces, backToGrid, openGroupRoom, showAllAsChatTabs, syncChatDeckBlock } from './lib/chat-deck';
import { FloatingApp } from './FloatingApp';
import { agentDisplayName, getAgentCli, permissionPatternFor, idlePatternFor, looksBusy, stripAnsi } from '../shared/agent-clis';
import { parseAgentPrompt, pickAutoAcceptOption } from '../shared/agent-prompt';
import { pickFolder } from './components/common/FolderPicker';
import type {
  IpcApi, SpvTerminalConfig, SpvLayoutNode, PanelNode, PendingCrash,
  SplitDirection, TerminalSession,
} from '../shared/types';
import { SwarmPopoutHost } from './components/swarm/SwarmPopoutHost';
import { toggleFullScreen } from './lib/full-screen';

const bootSweep = pageBootSessionSweep(window);
function sweepOrphanSessionsAtBoot(): Promise<void> {
  if (window.spalestudio?.isFloatingWindow?.()) return Promise.resolve();
  return sweepBootSessions(bootSweep, {
    preserveRendererSessions: () => useTerminalStore.getState().sessions.length > 0,
    captureProject: () => {
      const context = captureWorkspaceProjectContext();
      return { id: useProjectStore.getState().currentProject?.metadata.id ?? null,
        isCurrent: () => !context.signal.aborted && context.isCurrent() };
    },
    list: () => window.spalestudio.terminalList?.() ?? Promise.resolve(null),
    close: id => Promise.resolve(window.spalestudio.terminalClose(id)),
    endProject: () => window.spalestudio.projectProcessesEnd?.() ?? Promise.resolve(),
    adoptProject: id => window.spalestudio.projectCurrentSet(id),
    closeFailed: error => console.warn('[boot] Terminal history did not finish saving', error),
    swept: count => {
      useSwarmStore.getState().hydrate();
      for (const wsId of Object.keys(useSwarmStore.getState().swarms)) reconcileWithLiveTerminals(new Set<string>(), wsId);
      console.info(`[boot] ${count} terminal session(s) from before the reload were closed`);
    },
  });
}

declare global {
  interface Window {
    spalestudio: IpcApi;
  }
}

class WorkspaceErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null; errorInfo: React.ErrorInfo | null }
> {
  state: { error: Error | null; errorInfo: React.ErrorInfo | null } = { error: null, errorInfo: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    this.setState({ errorInfo });
    captureApplicationError(error, 'renderer', 'render');
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{
          position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary)',
          color: 'var(--text-primary)', padding: 40, zIndex: 99999,
        }}>
          <h2 style={{ marginBottom: 12, color: '#f87171' }}>Workspace failed to render</h2>
          <pre style={{
            background: 'rgba(0,0,0,0.3)', padding: 16, borderRadius: 8,
            maxWidth: '80vw', maxHeight: '40vh', overflow: 'auto',
            fontSize: 12, color: '#fca5a5', whiteSpace: 'pre-wrap',
          }}>
            {this.state.error.message}
            {'\n\n'}
            {this.state.error.stack}
          </pre>
          <button
            style={{
              marginTop: 16, padding: '8px 24px', borderRadius: 8,
              background: '#6366f1', color: 'white', border: 'none',
              cursor: 'pointer', fontSize: 14,
            }}
            onClick={() => {
              try {
                useDockStore.getState().resetModel();
                useDestinationStore.getState().land();
              } catch (e) {
                console.error('[SpaleStudio] Could not reset the dock after a render crash:', e);
              }
              this.setState({ error: null, errorInfo: null });
            }}
          >
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export interface WorkspaceSnapshot {
  terminals?: SpvTerminalConfig[];
  layout?: SpvLayoutNode | null;
  activeTerminalIndex?: number;
  dockLayout?: unknown;
  terminalSessionIds?: string[];
  openFilePaths?: string[];
  activeFilePath?: string | null;
  explorerRootPath?: string | null;
  explorerExpandedPaths?: string[];
  explorerShowHidden?: boolean;
  sidebarCollapsed?: boolean;
  activeView?: string;
  openRows?: { entries: unknown[]; activeKey: string | null };
  currentWorkspaceId?: string | null;
  workspaceCapturedAt?: string;
  mediaState?: unknown;
  floatingPanels?: ProjectFloatingPanel[];
  workspaceStates?: Record<string, import('../shared/types').WorkspaceData>;
  metadata?: { id?: string; updatedAt?: string };
}

function pruneDeadTerminalTabs(node: unknown, liveSessionIds: Set<string>): any {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map((n) => pruneDeadTerminalTabs(n, liveSessionIds));

  const next: any = { ...(node as Record<string, unknown>) };
  if (next.layout) next.layout = pruneDeadTerminalTabs(next.layout, liveSessionIds);
  if (Array.isArray(next.borders)) next.borders = pruneDeadTerminalTabs(next.borders, liveSessionIds);
  if (Array.isArray(next.children)) {
    next.children = next.children
      .filter((child: any) => {
        const sid = child?.config?.sessionId;
        return !(child?.type === 'tab' && typeof sid === 'string' && sid && !liveSessionIds.has(sid));
      })
      .map((child: any) => pruneDeadTerminalTabs(child, liveSessionIds))
      .filter((child: any) => !(
        (child?.type === 'tabset' || child?.type === 'row')
        && Array.isArray(child.children) && child.children.length === 0
      ));
    if (typeof next.selected === 'number') {
      next.selected = next.children.length > 0
        ? Math.min(next.selected, next.children.length - 1)
        : 0;
    }
  }
  return next;
}

function workspaceToSnapshot(ws: import('../shared/types').WorkspaceData): WorkspaceSnapshot {
  return {
    terminals: ws.terminalConfigs || [],
    layout: null,
    activeTerminalIndex: 0,
    dockLayout: ws.dockLayout,
    terminalSessionIds: ws.terminalSessionIds,
    openFilePaths: ws.openFilePaths,
    activeFilePath: ws.activeFilePath,
    explorerRootPath: ws.explorerRootPath,
    explorerExpandedPaths: ws.explorerExpandedPaths,
    explorerShowHidden: ws.explorerShowHidden,
    sidebarCollapsed: ws.sidebarCollapsed,
    activeView: ws.activeView,
    mediaState: ws.mediaState,
    floatingPanels: ws.floatingPanels,
  };
}

function countPanels(dockLayout: unknown, terminalsAreReal: boolean): number {
  let count = 0;
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const n = node as { type?: string; component?: string; children?: unknown[] };
    if (n.type === 'tab') {
      if (n.component === 'welcome') return;
      if (n.component === 'explorer') return;
      if ((n.component === 'terminal' || n.component === 'agent') && !terminalsAreReal) return;
      count++;
      return;
    }
    for (const child of Array.isArray(n.children) ? n.children : []) walk(child);
  };
  const model = dockLayout as { layout?: unknown; borders?: unknown[] } | null;
  walk(model?.layout);
  for (const border of Array.isArray(model?.borders) ? model!.borders : []) walk(border);
  return count;
}

function snapshotHasWorkspace(snap: WorkspaceSnapshot | null | undefined): boolean {
  if (!snap) return false;
  const terminals = Array.isArray(snap.terminals) ? snap.terminals.length : 0;
  if (terminals > 0) return true;
  return countPanels(snap.dockLayout, false) > 0;
}

function snapshotProjectId(snap: WorkspaceSnapshot | null | undefined): string | null {
  const meta = (snap as { metadata?: { id?: string } } | null | undefined)?.metadata;
  return (meta && meta.id) || null;
}

export const App: React.FC = () => {
  useTerminalRuntime();
  useEffect(() => wireAgentBusWorkspaces(), []);
  useEffect(() => wireUniqueTerminalNames(), []);
  useEffect(() => watchSwarmAgentViews(), []);
  useEffect(() => { void sweepOrphanSessionsAtBoot().catch(error => console.warn('[boot] Terminal cleanup failed', error)); }, []);
  useEffect(() => { const timer = setTimeout(() => { void autoUpdateOutdatedHooks(); }, 20_000); return () => clearTimeout(timer); }, []);
  if (window.spalestudio?.isFloatingWindow?.()) {
    return <FloatingApp />;
  }
  return <MainApp />;
};

const MainApp: React.FC = () => {
  const { resolved } = useThemeStore();
  const { sessions, layout, activeId, addSession, splitPanel, setLayout } = useTerminalStore();
  const { settings, loadSettings, loaded: settingsLoaded } = useSettingsStore();
  const { registerItems } = useCommandPaletteStore();
  useEffect(installFloatingTerminalLinks, []);
  useEffect(installAutomation, []);
  useEffect(installOwnerViews, []);
  const { addToast } = useToastStore();
  const {
    currentProject, isDirty, isRestoringWorkspace, currentFilePath, lastSaved,
    saveProject, saveProjectAs, saveSession, loadSession, markDirty,
    openProjectManager, startAutosave, stopAutosave,
  } = useProjectStore();
  const { openFiles, activeFilePath } = useFileExplorerStore();

  const [projectReady, setProjectReady] = useState(false);
  const projectReadyRef = useRef(projectReady);
  projectReadyRef.current = projectReady;
  const hasRestoredSession = useRef(false);
  const projectRestoreEpoch = useRef(0);
  const projectRestorePending = useRef<Promise<void> | null>(null);
  const startupRestorePending = useRef<Promise<void> | null>(null);
  const projectReadyHandlerRef = useRef<() => void>(() => {});
  const projectRestoreAbort = useRef<AbortController | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readSidebarCollapsed);
  const [sidebarWidth, setSidebarWidth] = useState<number>(readSidebarWidth);
  useEffect(() => { writeSidebarCollapsed(sidebarCollapsed); }, [sidebarCollapsed]);
  useEffect(() => { writeSidebarWidth(sidebarWidth); }, [sidebarWidth]);
  const toggleSidebar = useCallback(() => setSidebarCollapsed((v) => !v), []);
  useEffect(() => {
    void window.spalestudio.terminalHostStart?.().catch(() => undefined);
    installRemoteControl();
    installRemoteBrowserLinks();
  }, []);
  useEffect(() => {
    let disposed = false;
    const activate = (route: unknown) => { if (!disposed) activateNotificationRoute(route); };
    const off = window.spalestudio.onNotificationActivate?.(activate);
    const bridge = window.spalestudio as typeof window.spalestudio & {
      notificationTakeRoute?: () => Promise<unknown>;
    };
    void bridge.notificationTakeRoute?.().then(activate).catch(() => undefined);
    return () => { disposed = true; off?.(); };
  }, []);

  const [activeView, setActiveView] = useState('terminals');
  const [editingProfile, setEditingProfile] = useState<import('../shared/types').Agent | null>(null);
  const openTerminalRef = useRef<(() => Promise<void>) | null>(null);
  const [showTerminalSwitcher, setShowTerminalSwitcher] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [showRunNoFile, setShowRunNoFile] = useState(false);
  const sessionSaveTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolved);
  }, [resolved]);

  useEffect(() => {
    if (!projectReady) return;
    const initGit = async () => {
      try {
        const rootPath = useFileExplorerStore.getState().rootPath;
        if (rootPath) {
          useGitStore.getState().setRepoPath(rootPath);
        } else {
          const cwd = await window.spalestudio.getCwd();
          if (cwd) {
            await useFileExplorerStore.getState().setRootPath(cwd);
            useGitStore.getState().setRepoPath(cwd);
          }
        }
      } catch {}
    };
    setTimeout(initGit, 100);
  }, [projectReady]);

  useEffect(() => {
    loadSettings();
    useNetworkStore.getState().loadMode();
  }, []);

  useEffect(() => {
    let closing = false;
    const saveDrafts = async () => {
      const project = useProjectStore.getState();
      if (!projectReadyRef.current && project.isRestoringWorkspace
        && !project.isSwitchingProject && !hasRestoredSession.current) projectReadyHandlerRef.current();
      await startupRestorePending.current;
      await flushAllAgentDrafts();
      if (!(await useProjectStore.getState().saveCurrentSession())) throw new Error('Project session save failed.');
      if (hasUnsavedAgentDrafts()) throw new Error('An agent draft is still waiting to be saved.');
    };
    const unsub = window.spalestudio.onBeforeClose(() => {
      if (closing) return;
      closing = true;
      void saveDrafts().then(() => useProjectStore.getState().handleBeforeClose(saveDrafts)).catch(error => {
        useToastStore.getState().addToast('error', `The window stayed open: ${error instanceof Error ? error.message : String(error)}`);
      }).finally(() => { closing = false; });
    });
    if (window.spalestudio.isFloatingWindow?.()) return unsub;
    setAppCloser(async (beforeEnd) => {
      if (closing) return false;
      closing = true;
      try {
        await saveDrafts();
        return await useProjectStore.getState().closeToReturn(async () => { await saveDrafts(); await beforeEnd(); });
      } finally { closing = false; }
    });
    const unfollow = followAppUpdate();
    return () => { setAppCloser(null); unfollow(); unsub(); };
  }, []);

  useEffect(() => {
    void useNotesStore.getState().loadAll();
    void useStudyStore.getState().loadAll();
    void useEnhancedWorkspaceStore.getState().loadWorkspaceList();
  }, []);

  useEffect(() => {
    if (window.spalestudio.isFloatingWindow?.()) return;
    return window.spalestudio.onAgentBusMessage?.((message) => {
      useToastStore.getState().addAgentToast(message.fromName, message.toName, agentBusWords(message.text));
    });
  }, []);

  useEffect(() => {
    if (window.spalestudio.isFloatingWindow?.()) return;
    const wake = () => { void window.spalestudio.netOnline?.().catch(() => { }); };
    window.addEventListener('online', wake);
    return () => window.removeEventListener('online', wake);
  }, []);

  const [showSetup, setShowSetup] = useState(false);
  const [setupFirstRun, setSetupFirstRun] = useState(false);
  const requestedAddons = useRef(false);
  const setupBusy = useRef(false);
  const pendingAddonsOpen = useRef(false);
  const closeSetup = () => {
    setShowSetup(false);
    if (pendingAddonsOpen.current && projectReadyRef.current) { pendingAddonsOpen.current = false; openAddons('hooks'); }
  };
  useEffect(() => {
    if (window.spalestudio.isFloatingWindow?.()) return;
    const open = () => {
      requestedAddons.current = true;
      if (setupBusy.current || !projectReadyRef.current) { pendingAddonsOpen.current = true; return; }
      setShowSetup(false);
      openAddons('hooks');
    };
    const take = async () => {
      try { return await window.spalestudio.addonsTakeOpenRequest?.() === true; }
      catch { return false; }
    };
    const off = window.spalestudio.onAddonsOpen?.(() => { void take().then(requested => { if (requested) open(); }); });
    const fromRenderer = () => open();
    window.addEventListener('spalestudio:open-addons', fromRenderer);
    void Promise.all([take(), window.spalestudio.setupWasShown?.().catch(() => true)])
      .then(([requested, shown]) => {
        if (requested) open();
        if (shown === false && (!requestedAddons.current || !projectReadyRef.current)) { setSetupFirstRun(true); setShowSetup(true); }
      });
    return () => { off?.(); window.removeEventListener('spalestudio:open-addons', fromRenderer); };
  }, []);
  useEffect(() => {
    if (!projectReady || !pendingAddonsOpen.current || setupBusy.current || (showSetup && setupFirstRun)) return;
    pendingAddonsOpen.current = false;
    setShowSetup(false);
    openAddons('hooks');
  }, [projectReady, showSetup, setupFirstRun]);
  useEffect(() => {
    const open = () => { setSetupFirstRun(false); setShowSetup(true); };
    window.addEventListener('spalestudio:setup', open);
    return () => window.removeEventListener('spalestudio:setup', open);
  }, []);

  const [pendingCrash, setPendingCrash] = useState<PendingCrash | null>(null);
  useEffect(() => {
    if (window.spalestudio.isFloatingWindow?.()) return;
    if (!useSettingsStore.getState().loaded) return;
    void window.spalestudio.crashGetPending?.()
      .then((p) => { if (p?.crashed) setPendingCrash(p); })
      .catch(() => { });
  }, [settingsLoaded]);

  const performanceManaged = useResourceStore(s => s.snapshot?.managed === true);
  const lowCpu = performanceManaged && settings.performance?.lowCpu === true;
  useEffect(() => {
    const asked = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const apply = () => {
      const on = lowCpu || asked?.matches === true;
      document.documentElement.toggleAttribute('data-low-cpu', on);
    };
    apply();
    asked?.addEventListener?.('change', apply);
    return () => asked?.removeEventListener?.('change', apply);
  }, [lowCpu]);

  useEffect(() => {
    void window.spalestudio.gameModeSetEnabled?.(false);
  }, []);

  const projectFloatingSnapshot = useRef<ProjectFloatingPanel[] | null>(null);
  const clearWorkspace = useCallback(async (beforeClear?: () => Promise<boolean>, gridOnly = false, sourceWorkspaceId?: string | null): Promise<boolean> => {
    const fileStore = useFileExplorerStore.getState();
    const dirty = fileStore.openFiles.filter(f => f.isDirty);
    if (dirty.length > 0) {
      const choice = await confirmUnsavedChanges({
        message: dirty.length === 1
          ? `Do you want to save the changes you made to ${dirty[0].name}?`
          : `Do you want to save the changes you made to ${dirty.length} files?`,
        detail: dirty.length === 1
          ? "Your changes will be lost if you don't save them."
          : `${dirty.map(f => f.name).join(', ')}\n\nYour changes will be lost if you don't save them.`,
        saveLabel: dirty.length === 1 ? 'Save' : 'Save All',
      });
      if (choice === 'cancel') return false;
      if (choice === 'save') {
        for (const f of dirty) {
          if (!(await fileStore.saveFile(f.path))) return false;
        }
      }
    }

    if (beforeClear && !(await beforeClear())) return false;
    const termStore = useTerminalStore.getState();
    const gridId = sourceWorkspaceId === undefined ? useEnhancedWorkspaceStore.getState().currentWorkspaceId : sourceWorkspaceId;
    if (gridOnly) {
      const owned = new Set(workspaceTerminals(termStore.sessions, gridId, gridId).map(s => s.id));
      useTerminalStore.setState(state => ({
        sessions: state.sessions.map(s => owned.has(s.id)
          ? { ...s, workspaceId: gridId ?? s.workspaceId, background: true, workspaceParked: true } : s),
        layout: null, activeId: null, fullscreenId: null, draggingId: null,
      }));
    } else {
      const closing = termStore.sessions;
      await Promise.all(closing.map(s => window.spalestudio.terminalClose(s.id)));
      const closed = new Set(closing.map(s => s.id));
      useTerminalStore.setState(state => ({ sessions: state.sessions.filter(s => !closed.has(s.id)), layout: null, activeId: null,
        fullscreenId: state.fullscreenId && closed.has(state.fullscreenId) ? null : state.fullscreenId,
        draggingId: state.draggingId && closed.has(state.draggingId) ? null : state.draggingId,
        minimizedIds: new Set([...state.minimizedIds].filter(id => !closed.has(id))),
      }));
    }
    useDockStore.getState().resetModel();
    await cleanupProjectRendererResources();
    restoreMediaWorkspaceState(null);
    return true;
  }, []);

  async function applyWorkspaceSnapshot(snap: WorkspaceSnapshot, stillCurrent: () => boolean = () => true, signal?: AbortSignal, landIfEmpty = true, reviewedSessionIds?: string[]): Promise<void> {
    if (!stillCurrent()) return;
    if (snap.activeView) setActiveView(snap.activeView);
    restoreMediaWorkspaceState(snap.mediaState);

    let createdSessions: (string | null)[] = [];
    let terminals = snap.terminals || [];
    const workspace = useEnhancedWorkspaceStore.getState();
    if (terminals.length > 0 && !reviewedSessionIds && ownsHistory('space', workspace.currentWorkspaceId)) {
      try {
        terminals = await claimTerminalHistory('space', workspace.currentWorkspaceId, terminals, 'restore',
          message => useToastStore.getState().addToast('error', message));
      } catch (error) {
        if (!(error instanceof HistoryOwnershipUnavailable)) throw error;
        terminals = [];
        useToastStore.getState().addToast('warning', SPACE_RESTORE_UNCHECKED_MESSAGE);
      }
      if (!stillCurrent()) return;
    }
    let launchToken: number | undefined;
    const startLaunch = (firstPendingIndex: number) => launchToken ??= beginSpaceLaunch({ workspaceId: workspace.currentWorkspaceId,
      ownerRowKey: useOpenWorkspacesStore.getState().entries.find(row => row.kind === 'terminals' && row.workspaceId === workspace.currentWorkspaceId)?.key,
      projectId: useProjectStore.getState().currentProject?.metadata.id ?? null, name: workspace.currentWorkspace?.name || 'SpaleSpace',
      rows: terminals.slice(firstPendingIndex).map((terminal, index) => ({ key: String(index + firstPendingIndex), name: terminal.name || `Terminal ${index + firstPendingIndex + 1}`, cliId: terminal.type === 'agent' ? terminal.cliId : undefined })) });
    const cancelLaunch = () => { if (launchToken !== undefined) dismissSpaceLaunch(launchToken); };
    const toolWindows = () => {
      const toolRows = snap.openRows ? parseRows(snap.openRows).entries : useOpenWorkspacesStore.getState().entries;
      return { keep: toolWindowRestoreFilter(toolRows, !!snap.openRows),
        remap: (id:string,config:unknown) => remapToolWindowConfig(toolRows,id,config,reviewedSessionIds!==undefined) };
    };
    const savedLayout = (ids: Map<string, string>) => {
      const { keep, remap } = toolWindows();
      return pruneClosedToolWindows(pruneDeadTerminalTabs(remapDockLayout(snap.dockLayout, ids), new Set(ids.values())), keep, remap);
    };
    // Agents wait for an update of their CLI: the Space already shows in its own layout, each of them a tile in it.
    const waitingIn = new Map<string, number>();
    const layOutWaiting = (created: readonly (string | null)[], waiting: readonly number[]) => {
      if (!snap.dockLayout || !snap.terminalSessionIds || launchToken === undefined || !stillCurrent()) return;
      const ids = new Map<string, string>();
      snap.terminalSessionIds.forEach((saved, index) => { if (created[index]) ids.set(saved, created[index]!); });
      for (const index of waiting) {
        const saved = snap.terminalSessionIds[index];
        if (!saved) continue;
        ids.set(saved, waitingTileId(launchToken, String(index)));
        waitingIn.set(ids.get(saved)!, index);
      }
      useDockStore.getState().fromJson(savedLayout(ids));
    };
    signal?.addEventListener('abort', cancelLaunch, { once: true });
    try {
    if (terminals.length > 0) {
      if(reviewedSessionIds){
        if(reviewedSessionIds.length!==terminals.length)throw Error('Reviewed terminal slots do not match the immutable snapshot.');
        createdSessions=[...reviewedSessionIds];
      }else createdSessions = await restoreTerminals(
        terminals,
        snap.layout ?? null,
        snap.activeTerminalIndex ?? 0,
        snap.terminalSessionIds,
        signal,
        startLaunch,
        layOutWaiting,
      );
      if (!stillCurrent()) return;
    }

    if (snap.openFilePaths && snap.openFilePaths.length > 0) {
      for (const fp of snap.openFilePaths) {
        if (!stillCurrent()) return;
        try { await useFileExplorerStore.getState().openFile(fp); } catch { }
        if (!stillCurrent()) return;
      }
      if (snap.activeFilePath) {
        useFileExplorerStore.setState({ activeFilePath: snap.activeFilePath });
      }
    }

    const { keep: keepToolWindow, remap: remapToolConfig } = toolWindows();
    const idMap = new Map<string, string>();
    for (let i = 0; i < (snap.terminalSessionIds?.length ?? 0); i++) {
      if (createdSessions[i]) idMap.set(snap.terminalSessionIds![i], createdSessions[i]!);
    }
    if (snap.dockLayout && snap.terminalSessionIds) {
      if (waitingIn.size) {
        // It is in its layout since the wait began, and may have been rearranged: only the waiting tiles are filled.
        const taken = new Map([...waitingIn].flatMap(([tile, index]) => createdSessions[index] ? [[tile, createdSessions[index]!] as const] : []));
        const live = new Set(useTerminalStore.getState().sessions.map(session => session.id));
        useDockStore.getState().fromJson(pruneDeadTerminalTabs(remapDockLayout(useDockStore.getState().toJson(), taken), live));
      } else useDockStore.getState().fromJson(savedLayout(idMap));

      const dockTabsBySession = new Set<string>();
      useDockStore.getState().getModel().visitNodes((n) => {
        if (n.getType() === 'tab') {
          const cfg = (n as TabNode).getConfig() || {};
          if (cfg.sessionId) dockTabsBySession.add(cfg.sessionId);
        }
      });
      const termStore = useTerminalStore.getState();
      for (const s of termStore.sessions) {
        if (s.background) continue;
        if (!dockTabsBySession.has(s.id)) {
          useDockStore.getState().addTerminalTab(
            s.id, s.name, s.type === 'agent', s.agentAvatar,
          );
        }
      }
    } else if (landIfEmpty && !createdSessions.some((id) => !!id) && !useDockStore.getState().hasActivePanels()) {
      useDestinationStore.getState().land();
    }

    if (snap.explorerRootPath) {
      await useFileExplorerStore.getState().restoreWorkspace(
        snap.explorerRootPath,
        snap.explorerExpandedPaths || [],
        snap.explorerShowHidden ?? false
      );
    }

    if (!stillCurrent()) return;

    if (snap.openRows) useOpenWorkspacesStore.getState().importRows(snap.openRows);
    if (snap.floatingPanels?.length && stillCurrent()) {
      try { await restoreProjectFloatingPanels(snap.floatingPanels.filter(panel => keepToolWindow(panel.panelId, panel.config)).map(panel=>({...panel,config:remapToolConfig(panel.panelId,panel.config)})), Object.fromEntries(idMap)); }
      catch (error) { useToastStore.getState().addToast('warning', String(error)); }
    }
    } finally {
      signal?.removeEventListener('abort', cancelLaunch);
      if (launchToken !== undefined) {
        if (stillCurrent() && !signal?.aborted) finishSpaceLaunch(launchToken);
        else dismissSpaceLaunch(launchToken);
      }
    }
  }

  async function restoreProjectWorkspace(snap: WorkspaceSnapshot | null): Promise<void> {
    const projectId = useProjectStore.getState().currentProject?.metadata.id ?? null;
    const epoch = ++projectRestoreEpoch.current;
    projectRestoreAbort.current?.abort();
    const controller = new AbortController();
    projectRestoreAbort.current = controller;
    const current = () => !controller.signal.aborted && epoch === projectRestoreEpoch.current
      && (useProjectStore.getState().currentProject?.metadata.id ?? null) === projectId;
    const snapProject = snapshotProjectId(snap);
    const owned = !snapProject || !projectId || snapProject === projectId ? snap : null;
    const explicit = hasSavedOpenRows(owned);
    const restore = async () => {
      const rows = useOpenWorkspacesStore.getState();
      rows.importRows({ entries: [], activeKey: null });
      useEnhancedWorkspaceStore.getState().importWorkspaceRecovery(owned?.workspaceStates ?? {});
      const savedRows = explicit ? parseRows(owned!.openRows) : null;
      await useEnhancedWorkspaceStore.getState().restoreWorkspaceIdentity(
        savedRows ? restoredWorkspaceId(owned!, savedRows) : null,
      );
      if (!current()) return;
      if (savedRows && savedRows.entries.length === 0) {
        useDockStore.getState().resetModel();
        setActiveView('terminals');
        rows.importRows(savedRows);
        useDestinationStore.getState().land();
        return;
      }
      if (savedRows) {
        rows.importRows(savedRows);
        const destination = useDestinationStore.getState();
        if (savedRows.activeKey && destination.open === 'dashboard') destination.close();
      }
      if (owned) await applyWorkspaceSnapshot(owned, current, controller.signal);
      if (!current()) return;
      if (savedRows) {
        rows.importRows(savedRows);
        rows.focusRestoredRow();
      } else if (!snapshotHasWorkspace(owned)) {
        useDestinationStore.getState().land();
      }
    };
    const pending = explicit ? suspendRowTrackingRestoringRows(restore) : suspendRowTracking(restore);
    projectRestorePending.current = pending;
    try { await pending; }
    finally {
      if (projectRestorePending.current === pending) projectRestorePending.current = null;
      if (projectRestoreAbort.current === controller) projectRestoreAbort.current = null;
    }
  }

  const applySnapshotRef = useRef(applyWorkspaceSnapshot);
  applySnapshotRef.current = applyWorkspaceSnapshot;
  const restoreProjectRef = useRef(restoreProjectWorkspace);
  restoreProjectRef.current = restoreProjectWorkspace;

  const doSessionRestore = useCallback(async () => {
    const project = useProjectStore.getState().currentProject;
    const projectId = project?.metadata.id ?? null;
    let epoch = projectRestoreEpoch.current;
    const current = () => epoch === projectRestoreEpoch.current
      && (useProjectStore.getState().currentProject?.metadata.id ?? null) === projectId;
    const restoreSnapshot = async (snapshot: WorkspaceSnapshot | null) => {
      if (!current()) return;
      const pending = restoreProjectRef.current(snapshot);
      epoch = projectRestoreEpoch.current;
      await pending;
      if (current()) useProjectStore.setState({ isRestoringWorkspace: false });
    };
    try {
      await sweepOrphanSessionsAtBoot();
      if (!current()) return;
      await window.spalestudio.projectCurrentSet?.(projectId);
      if (!current()) return;
      if (useSettingsStore.getState().settings.startupBehavior === 'empty') {
        await restoreSnapshot({ openRows: { entries: [], activeKey: null } });
        return;
      }
      const recovery = await loadSession();
      if (!current()) return;
      const snapshot = selectProjectWorkspace(project, recovery);
      if (snapshot?.workspaceName && snapshot.metadata?.id === projectId) {
        const ps = useProjectStore.getState();
        if (ps.currentProject) useProjectStore.setState({ currentProject: { ...ps.currentProject, workspaceName: snapshot.workspaceName } });
      }
      await restoreSnapshot(snapshot);
    } catch (err) {
      console.error('[SpaleStudio] Session restore failed:', err);
      if (current()) await restoreSnapshot(project);
    }
  }, [loadSession]);

  const handleProjectReady = useCallback(() => {
    setProjectReady(true);
    if (hasRestoredSession.current) return;
    hasRestoredSession.current = true;
    const pending = doSessionRestore();
    startupRestorePending.current = pending;
    void pending.catch(error => {
      console.error('[SpaleStudio] Workspace restore did not finish; saved state was kept:', error);
    }).finally(() => {
      if (startupRestorePending.current === pending) startupRestorePending.current = null;
    });
  }, [doSessionRestore]);
  projectReadyHandlerRef.current = handleProjectReady;

  const endProjectProcesses = useCallback(async () => {
    for (const ws of Object.keys(useSwarmStore.getState().swarms)) {
      await swarmController.stopAll(ws, {
        mode: 'hard', reason: 'project closed', activityText: 'Project closed',
        haltWorkspace: true, preserveProgress: true,
      });
    }
    if (await window.spalestudio.projectProcessesEnd() === false) {
      throw new Error('The previous project could not release all of its processes.');
    }
  }, []);

  const handleSwitchProject = useCallback(async (openFn: (() => Promise<boolean>) | null, reviewed?: import('./stores/project-store').ReviewedProjectSwitch): Promise<boolean> => {
    if(reviewed)await reviewed.assertIdle();
    if (!await confirmAllRightPanelClose()) return false;
    projectRestoreEpoch.current++;
    projectRestoreAbort.current?.abort();
    await beginWorkspaceProjectTransition();
    const reviewedSourceId=useProjectStore.getState().currentProject?.metadata.id;
    let reviewedAdmissionPaused=false;
    try {
      await projectRestorePending.current?.catch(() => undefined);
      return await suspendRowTrackingRestoringRows(async () => {
        projectFloatingSnapshot.current = await dockProjectFloatingPanels();
        const cleared = await clearWorkspace(async () => {
          await flushAllAgentDrafts();
          if (!(await useProjectStore.getState().saveCurrentSession())) return false;
          if(reviewed){
            await reviewed.assertIdle();
            if(await window.spalestudio.projectProcessesEndIfIdle()===false)throw Error('The project must be idle before a reviewed switch.');
            reviewedAdmissionPaused=true;
            if (!await runAllRightPanelCleanup()) return false;
          }else{
            if (!await runAllRightPanelCleanup()) return false;
            await endProjectProcesses();
          }
          return true;
        });
        if (!cleared) return false;
        projectFloatingSnapshot.current = null;
        const workspaces = useEnhancedWorkspaceStore.getState();
        workspaces.clearWorkspaceRecovery();
        await workspaces.restoreWorkspaceIdentity(null);
        useProjectStore.getState().closeProject();
        await window.spalestudio.projectCurrentSet?.(null);
        useOpenWorkspacesStore.getState().importRows({ entries: [], activeKey: null });
        hasRestoredSession.current = false;
        if (!openFn) {
          useSwarmStore.getState().rehydrate();
          setProjectReady(false);
          return true;
        }
        const success = await openFn();
        if (!success) {
          setProjectReady(false);
          return false;
        }
        const opened = useProjectStore.getState().currentProject;
        await sweepOrphanSessionsAtBoot();
        await window.spalestudio.projectCurrentSet?.(opened?.metadata.id ?? null);
        useSwarmStore.getState().rehydrate();
        useDockStore.getState().resetModel();
        let restoreEpoch = projectRestoreEpoch.current;
        if(reviewed){
          const controller=new AbortController();projectRestoreAbort.current=controller;
          const isCurrent=()=>!controller.signal.aborted&&projectRestoreEpoch.current===restoreEpoch&&useProjectStore.getState().currentProject?.metadata.id===opened?.metadata.id;
          await reviewed.restore({signal:controller.signal,isCurrent});
          if(projectRestoreAbort.current===controller)projectRestoreAbort.current=null;
        }else{
          const recovery = await useProjectStore.getState().loadSession();
          const restoring=restoreProjectRef.current(selectProjectWorkspace(opened, recovery));
          restoreEpoch=projectRestoreEpoch.current;
          await restoring;
        }
        if (projectRestoreEpoch.current !== restoreEpoch
          || useProjectStore.getState().currentProject?.metadata.id !== opened?.metadata.id) return false;
        useProjectStore.setState({ isRestoringWorkspace: false });
        hasRestoredSession.current = true;
        setProjectReady(true);
        return true;
      });
    } finally {
      if(reviewedAdmissionPaused&&reviewedSourceId&&useProjectStore.getState().currentProject?.metadata.id===reviewedSourceId){
        await window.spalestudio.projectCurrentSet?.(reviewedSourceId);
      }
      projectFloatingSnapshot.current = null; endWorkspaceProjectTransition();
    }
  }, [clearWorkspace, endProjectProcesses]);

  useEffect(() => {
    const unsub = window.spalestudio.onMenuAction(async (action, payload) => {
      switch (action) {
        case 'new-project':
          openProjectManager();
          break;
        case 'open-project':
          void useProjectStore.getState().requestOpenProject();
          break;
        case 'open-recent-project':
          if (payload) {
            void useProjectStore.getState().requestOpenProjectFromPath(payload);
          }
          break;
        case 'open-folder': {
          const folder = await pickFolder({ title: 'Open a folder', confirmLabel: 'Open', key: 'openFolder' });
          if (folder) {
            await useFileExplorerStore.getState().setRootPath(folder);
          }
          break;
        }
        case 'save': {
          const fileStore = useFileExplorerStore.getState();
          if (fileStore.activeFilePath) {
            const activeFile = fileStore.openFiles.find(f => f.path === fileStore.activeFilePath);
            if (activeFile?.isDirty) {
              fileStore.saveFile(fileStore.activeFilePath);
              break;
            }
          }
          saveProject();
          break;
        }
        case 'save-project-as':
          saveProjectAs();
          break;
        case 'close-project':
          await useProjectStore.getState().requestCloseProject();
          break;
        case 'settings':
          useSettingsStore.getState().openSettings();
          break;
        case 'toggle-sidebar':
          setSidebarCollapsed(p => !p);
          break;
        case 'toggle-explorer':
          useDockStore.getState().toggleExplorer();
          break;
        case 'show-history':
          setActiveView('history');
          setSidebarCollapsed(false);
          break;
        case 'show-snippets':
          setActiveView('snippets');
          setSidebarCollapsed(false);
          break;
        case 'command-palette':
          useCommandPaletteStore.getState().toggle();
          break;
        case 'new-terminal':
          void openTerminal();
          break;
        case 'run': {
          const runner = useRunnerStore.getState();
          const fileStore = useFileExplorerStore.getState();
          if (runner.activeConfigId) {
            runner.runConfig(runner.activeConfigId);
          } else if (fileStore.activeFilePath) {
            runner.runActiveFile(fileStore.activeFilePath, fileStore.rootPath || '.');
          } else {
            setShowRunNoFile(true);
          }
          break;
        }
        case 'stop': {
          const runner = useRunnerStore.getState();
          if (runner.activeTaskId) runner.stopTask(runner.activeTaskId);
          break;
        }
        case 'restart': {
          const runner = useRunnerStore.getState();
          if (runner.activeTaskId) runner.restartTask(runner.activeTaskId);
          break;
        }
        case 'build': {
          const runner = useRunnerStore.getState();
          const fileStore = useFileExplorerStore.getState();
          if (fileStore.activeFilePath) {
            runner.buildActiveFile(fileStore.activeFilePath, fileStore.rootPath || '.');
          }
          break;
        }
        case 'toggle-problems':
          useDockStore.getState().toggleProblems();
          break;
        case 'toggle-playlists':
          useDockStore.getState().togglePlaylist();
          break;
        case 'toggle-queue':
          useDockStore.getState().toggleQueue();
          break;
        case 'media-play-pause':
          useMediaStore.getState().togglePlay();
          break;
        case 'media-next':
          useMediaStore.getState().playNext();
          break;
        case 'media-prev':
          useMediaStore.getState().playPrevious();
          break;
        case 'git-panel':
          useDockStore.getState().toggleGitPanel();
          break;
        case 'git-history':
          useDockStore.getState().toggleGitHistory();
          break;
        case 'git-branches':
          useDockStore.getState().toggleGitBranches();
          break;
        case 'git-pull':
          useGitStore.getState().doPull();
          break;
        case 'git-push':
          useGitStore.getState().doPush();
          break;
        case 'git-fetch':
          useGitStore.getState().doFetch();
          break;
        case 'git-stash':
          useGitStore.getState().doStash();
          break;
        case 'git-stash-pop':
          useGitStore.getState().doStashPop();
          break;
          break;
        case 'toggle-notes':
          useDockStore.getState().toggleNotesBrowser();
          break;
        case 'toggle-journal':
          useDockStore.getState().toggleJournal();
          break;
        case 'toggle-study-timer':
          useDockStore.getState().toggleStudyTimer();
          break;
        case 'save-workspace':
          useEnhancedWorkspaceStore.getState().saveWorkspace(gatherWorkspaceSnapshot);
          break;
        case 'load-workspace':
          useEnhancedWorkspaceStore.getState().setOpenWorkspaceManager(true);
          break;
        case 'about':
          setShowAbout(true);
          break;
        case 'setup':
          setSetupFirstRun(false);
          setShowSetup(true);
          break;
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    const handleGlobalSave = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        e.stopPropagation();
        const fileStore = useFileExplorerStore.getState();
        if (fileStore.activeFilePath) {
          const activeFile = fileStore.openFiles.find(f => f.path === fileStore.activeFilePath);
          if (activeFile?.isDirty) {
            fileStore.saveFile(fileStore.activeFilePath);
            return;
          }
        }
        saveProject();
      }
    };
    window.addEventListener('keydown', handleGlobalSave, true);
    return () => window.removeEventListener('keydown', handleGlobalSave, true);
  }, [saveProject]);

  const prevSessionIdsRef = useRef<string[]>([]);
  const detachedPanels = useFloatingStore(state => state.floatingPanels);
  const waitingTiles = useSpaceLaunchStore(state => waitingTilesKey(state.launch));
  const terminalsViewed = useSpaceLaunchStore(state => !!state.launch?.viewed);

  useEffect(() => {
    const detachedIds = new Set(Object.values(detachedPanels)
      .filter(panel => panel.component === 'terminal' || panel.component === 'agent')
      .map(panel => panel.config?.sessionId ?? panel.config?.session?.id).filter(Boolean));
    const visibleSessions = sessions.filter((s) => !s.background && !detachedIds.has(s.id) && s.chatDeck === undefined);
    const items = withWaitingTiles(visibleSessions.map((session) => ({
      sessionId: session.id,
      name: session.name,
      isAgent: session.type === 'agent',
      avatar: session.agentAvatar,
    })), useSpaceLaunchStore.getState().launch, (row, id) => ({ sessionId: id, name: row.name, isAgent: true, avatar: undefined }));
    const dock = useDockStore.getState();
    // A terminal that opened where a waiting tile stood takes its cell, at the size it has by now.
    const prevVisibleIds = prevSessionIdsRef.current.map((id) => {
      const taker = items.find((item) => item.sessionId === waitingTileTakenBy(id));
      if (taker) dock.replaceTerminalCell(id, taker);
      return taker?.sessionId ?? id;
    });
    const currentVisibleIds = items.map((item) => item.sessionId);
    const prevSet = new Set(prevVisibleIds);
    const currSet = new Set(currentVisibleIds);
    const added = currentVisibleIds.filter((id) => !prevSet.has(id));
    const removed = prevVisibleIds.filter((id) => !currSet.has(id));
    const orderOrCountChanged =
      prevVisibleIds.length !== currentVisibleIds.length ||
      prevVisibleIds.some((id, index) => id !== currentVisibleIds[index]);

    if (currentVisibleIds.length === 0) {
      if (dock.hasTerminalCells()) dock.arrangeTerminalGrid([], null);
    } else if (!dock.hasTerminalCells()) {
      dock.arrangeTerminalGrid(items, activeId);
    } else if (dock.isAutoGrid()) {
      if (orderOrCountChanged) dock.arrangeTerminalGrid(items, activeId);
    } else if (added.length === 0 && removed.length === 0 && orderOrCountChanged) {
      dock.arrangeTerminalGrid(items, activeId);
    } else {
      for (const id of removed) dock.removeTerminalCell(id);
      for (const item of items) {
        if (added.includes(item.sessionId)) dock.addTerminalToGrid(item, activeId);
      }
    }

    prevSessionIdsRef.current = currentVisibleIds;
    syncChatDeckBlock();
  }, [sessions, activeId, detachedPanels, waitingTiles]);

  const prevFilePathsRef = useRef<string[]>([]);

  const [dockSwitching, setDockSwitching] = useState(false);
  const closingSpace = useClosingSpaceInFront();
  const remoteCovering = useRemoteStudio((s) => s.computer !== null);
  const destinationCovering = useDestinationStore((s) => s.open !== null) || remoteCovering;
  useSuppressNativeOverlay(destinationCovering);

  useEffect(() => {
    const prevPaths = prevFilePathsRef.current;
    const currentPaths = openFiles.map(f => f.path);


    for (const path of prevPaths) {
      if (!currentPaths.includes(path)) {
        const tabId = `dock_editor_${path.replace(/[^a-zA-Z0-9]/g, '_')}`;
        useDockStore.getState().removeTab(tabId);
      }
    }

    for (const file of openFiles) {
      const tabId = `dock_editor_${file.path.replace(/[^a-zA-Z0-9]/g, '_')}`;
      const existing = useDockStore.getState().openTabs.get(tabId);
      if (existing && existing.isDirty !== file.isDirty) {
        useDockStore.getState().updateTabDirty(tabId, file.isDirty);
      }
    }

    prevFilePathsRef.current = currentPaths;
  }, [openFiles]);


  useEffect(() => {
    const pending = new Map<string, object>();
    let disposed = false;
    const unsub = window.spalestudio.onFileChanged((filePath, event) => {
      const { openFiles: files } = useFileExplorerStore.getState();
      const file = files.find(f => f.path === filePath);
      if (file && event === 'change' && !file.isDirty && !file.isSaving) {
        const request = {};
        pending.set(filePath, request);
        window.spalestudio.fsReadFile(filePath).then(result => {
          if (disposed || pending.get(filePath) !== request || result.isBinary) return;
          useFileExplorerStore.setState(state => {
            const current = state.openFiles.find(f => f.path === filePath);
            if (current !== file || current.isDirty || current.isSaving
              || result.content === current.originalContent) return state;
            return { openFiles: state.openFiles.map(f => f === current
              ? { ...f, content: result.content, originalContent: result.content, modifiedAt: result.modifiedAt }
              : f) };
          });
        }).catch(() => {}).finally(() => {
          if (pending.get(filePath) === request) pending.delete(filePath);
        });
      }
    });
    return () => { disposed = true; pending.clear(); unsub(); };
  }, []);

  useEffect(() => {
    if (settings.notifications) {
      useNotificationStore.getState().updateSettings(settings.notifications);
    }
  }, [settings.notifications]);

  useAgentMonitor();

  useEffect(() => startNotifications(), []);

  useEffect(() => startPairController(), []);

  useEffect(() => { void swarmController.adoptLiveSwarms(); }, []);

  const rootSetByHandAt = useRef(0);
  useEffect(() => {
    const unsub = useFileExplorerStore.subscribe(() => { rootSetByHandAt.current = Date.now(); });
    return unsub;
  }, []);
  useEffect(() => window.spalestudio.onAgentMovedTo?.(({ cwd, agentId }) => {
    if (!cwd) return;
    const stamped = agentId || '';
    const dot = stamped.lastIndexOf('.');
    const tileId = dot > 0 ? stamped.slice(0, dot) : stamped;
    const moved = useTerminalStore.getState().sessions.find((s) => s.id === tileId);
    const label = moved?.cliId || tileAgent(tileId) || 'terminal';
    if (tileHasMoved(tileId, cwd, moved?.cwd)) {
      captureMemory('tile-cwd', { cwd, agent: label, session: tileId, text: cwd });
    } else {
      rememberTile(tileId, cwd, label);
    }
    if (moved?.workspaceParked) return;
    if (Date.now() - rootSetByHandAt.current < 60_000) return;
    const explorer = useFileExplorerStore.getState();
    const same = (explorer.rootPath ?? '').replace(/[\\/]+$/, '').toLowerCase()
      === cwd.replace(/[\\/]+$/, '').toLowerCase();
    if (same) return;
    explorer.setRootPath(cwd);
    useGitStore.getState().setRepoPath(cwd);
  }), []);

  useEffect(() => window.spalestudio.onTerminalExit?.((id) => {
    const session = useTerminalStore.getState().sessions.find((s) => s.id === id);
    if (!session?.cwd) return;
    captureMemory('tile-close', {
      cwd: session.cwd,
      agent: session.cliId || 'terminal',
      session: session.id,
      text: session.name ?? '',
    });
  }), []);

  useEffect(() => window.spalestudio.onAgentWorkspaceRequest?.((r) => {
    const say = (kind: 'info' | 'success' | 'error', text: string) =>
      useToastStore.getState().addToast(kind, text);

    if (r.action === 'spawn') {
      void (async () => {
        for (let i = 0; i < r.count; i++) {
          try {
            await createCliAgentSession({ cli: r.cli });
          } catch (err) {
            say('error', err instanceof CliNotFoundError
              ? `An agent asked for ${r.cli}, which is not installed.`
              : `Could not start ${r.cli}.`);
            return;
          }
        }
        say('info', `An agent started ${r.count} × ${r.cli}.`);
        useDestinationStore.getState().close();
      })();
      return;
    }

    if (r.action === 'close') {
      useTerminalStore.getState().removeSession(r.terminalId);
      return;
    }

    if (r.action === 'layout') {
      const live = useTerminalStore.getState().sessions.filter((s) => !s.background);
      useDockStore.setState({ gridColumns: null });
      useDockStore.getState().arrangeTerminalGrid(live.slice(0, r.count).map((s) => ({
        sessionId: s.id,
        name: s.name,
        isAgent: s.type === 'agent',
        avatar: s.agentAvatar,
      })));
      return;
    }

    if (r.action === 'open') {
      useFileExplorerStore.getState().setRootPath(r.path);
      useGitStore.getState().setRepoPath(r.path);
      say('info', `An agent opened ${r.path}.`);
    }
  }), []);

  useEffect(() => {
    const handleNewTerminal = () => { void openTerminalRef.current?.(); };
    const handleNewAgent = () => { window.dispatchEvent(new CustomEvent('spalestudio:configure-agents')); };
    window.addEventListener('spalestudio:new-terminal', handleNewTerminal);
    window.addEventListener('spalestudio:new-agent', handleNewAgent);
    return () => {
      window.removeEventListener('spalestudio:new-terminal', handleNewTerminal);
      window.removeEventListener('spalestudio:new-agent', handleNewAgent);
    };
  }, []);

  useRunnerFeed();

  const fileExplorerRootPath = useFileExplorerStore(s => s.rootPath);
  const prevRootRef = useRef<string | null>(null);
  useEffect(() => {
    if (fileExplorerRootPath && fileExplorerRootPath !== prevRootRef.current) {
      prevRootRef.current = fileExplorerRootPath;
      useRunnerStore.getState().loadProjectConfigs(fileExplorerRootPath);
      useGitStore.getState().setRepoPath(fileExplorerRootPath);
    }
  }, [fileExplorerRootPath]);

  useEffect(() => {
    const interval = setInterval(() => {
      const { repoPath } = useGitStore.getState();
      if (repoPath) {
        useGitStore.getState().refreshStatus();
      }
    }, 10000);
    return () => clearInterval(interval);
  }, []);

  const gatherWorkspaceState = useCallback(() => {
    const { sessions } = useTerminalStore.getState();
    const fileStore = useFileExplorerStore.getState();
    const persisted = sessions.filter(s => !s.background);
    return {
      dockLayout: useDockStore.getState().toJson(),
      terminalSessionIds: persisted.map(s => s.id),
      openFilePaths: fileStore.openFiles.map(f => f.path),
      activeFilePath: fileStore.activeFilePath,
      explorerRootPath: fileStore.rootPath,
      explorerExpandedPaths: Array.from(fileStore.expandedPaths),
      explorerShowHidden: fileStore.showHidden,
      mediaState: useMediaStore.getState().getWorkspaceState(),
      floatingPanels: projectFloatingSnapshot.current ?? snapshotProjectFloatingPanels(),
      openRows: useOpenWorkspacesStore.getState().exportRows(),
      currentWorkspaceId: useEnhancedWorkspaceStore.getState().currentWorkspaceId,
    };
  }, []);

  const uiChromeRef = useRef({ sidebarCollapsed, activeView });
  uiChromeRef.current = { sidebarCollapsed, activeView };

  const gatherWorkspaceSnapshot = useCallback(() => {
    const { sessions } = useTerminalStore.getState();
    return {
      ...gatherWorkspaceState(),
      terminalConfigs: buildTerminalConfigs(sessions),
      sidebarCollapsed: uiChromeRef.current.sidebarCollapsed,
      activeView: uiChromeRef.current.activeView,
    };
  }, [gatherWorkspaceState]);

  useEffect(() => {
    const buildLive = () => {
      const project = useProjectStore.getState();
      if (project.isRestoringWorkspace && project.currentProject) return project.currentProject;
      const { sessions, layout, activeId } = useTerminalStore.getState();
      const ws = gatherWorkspaceState();
      const snapshot = useProjectStore
        .getState()
        .buildProjectSnapshot(sessions, layout, activeId, sidebarCollapsed, activeView);
      snapshot.dockLayout = ws.dockLayout;
      snapshot.terminalSessionIds = ws.terminalSessionIds;
      snapshot.openFilePaths = ws.openFilePaths;
      snapshot.activeFilePath = ws.activeFilePath;
      snapshot.explorerRootPath = ws.explorerRootPath;
      snapshot.explorerExpandedPaths = ws.explorerExpandedPaths;
      snapshot.explorerShowHidden = ws.explorerShowHidden;
      snapshot.openRows = ws.openRows;
      snapshot.currentWorkspaceId = ws.currentWorkspaceId;
      snapshot.workspaceStates = useEnhancedWorkspaceStore.getState().exportWorkspaceRecovery();
      snapshot.mediaState = ws.mediaState;
      snapshot.floatingPanels = ws.floatingPanels;
      snapshot.workspaceCapturedAt = new Date().toISOString();
      return snapshot;
    };
    useProjectStore.getState().setLiveSnapshotProvider(buildLive);
    return () => useProjectStore.getState().setLiveSnapshotProvider(null);
  }, [gatherWorkspaceState, sidebarCollapsed, activeView]);

  const switchProjectRef = useRef(handleSwitchProject);
  switchProjectRef.current = handleSwitchProject;
  const clearWorkspaceRef = useRef(clearWorkspace);
  clearWorkspaceRef.current = clearWorkspace;
  const gatherSnapshotRef = useRef(gatherWorkspaceSnapshot);
  gatherSnapshotRef.current = gatherWorkspaceSnapshot;

  useEffect(() => {
    const projectStore = useProjectStore.getState();
    const workspaceStore = useEnhancedWorkspaceStore.getState();

    projectStore.setProjectSwitcher((openFn,reviewed) => switchProjectRef.current(openFn,reviewed));

    workspaceStore.setWorkspaceCreator(context => suspendRowTrackingKeepingRows(async () => {
      if (!context.isCurrent()) return false;
      if (!(await clearWorkspaceRef.current(undefined, true, context?.sourceWorkspaceId))) return false;
      if (!context.isCurrent()) return false;
      await useEnhancedWorkspaceStore.getState().restoreWorkspaceIdentity(null);
      useDockStore.getState().resetModel();
      return context.isCurrent();
    }));
    workspaceStore.setWorkspaceOpenChecker(id => useOpenWorkspacesStore.getState().entries.some(row => row.workspaceId === id));
    workspaceStore.setReviewedWorkspaceApplier(async(ws,context,sessionIds)=>{
      if(!context.isCurrent())return false;
      await applySnapshotRef.current(workspaceToSnapshot(ws),context.isCurrent,context.signal,false,sessionIds);
      if(!context.isCurrent())return false;
      setProjectReady(true);return true;
    });
    workspaceStore.setWorkspaceApplier(async (ws, context) => suspendRowTrackingKeepingRows(async () => {
      if (context && !context.isCurrent()) return false;
      const rowsAtStart = useOpenWorkspacesStore.getState();
      const rowAtStart = rowsAtStart.entries.find(row => row.key === rowsAtStart.activeKey);
      setDockSwitching(!rowAtStart || (rowAtStart.kind === 'terminals'
        && (!rowAtStart.workspaceId || rowAtStart.workspaceId === ws.id)));
      const stopWatchingSelection = useOpenWorkspacesStore.subscribe(rows => {
        const selected = rows.entries.find(row => row.key === rows.activeKey);
        if (rows.activeKey !== rowsAtStart.activeKey || selected?.kind !== rowAtStart?.kind
            || selected?.swarmWorkspaceId !== rowAtStart?.swarmWorkspaceId) setDockSwitching(false);
      });
      await new Promise<void>((r) => window.setTimeout(r, 140));
      try {
        if (context && !context.isCurrent()) return false;
        if (!(await clearWorkspaceRef.current(undefined, true, context?.sourceWorkspaceId))) return false;
        if (context && !context.isCurrent()) return false;
        useDockStore.getState().resetModel();
        await applySnapshotRef.current(workspaceToSnapshot(ws), context?.isCurrent, context?.signal, false);
        if (context && !context.isCurrent()) return false;
        setProjectReady(true);
        return !ws.terminalConfigs?.length || workspaceTerminals(
          useTerminalStore.getState().sessions, ws.id, ws.id).some(s => !s.workspaceParked);
      } finally {
        stopWatchingSelection();
        setDockSwitching(false);
      }
    }));

    workspaceStore.setLiveStateProvider(() => gatherSnapshotRef.current());

    return () => {
      useProjectStore.getState().setProjectSwitcher(null);
      useEnhancedWorkspaceStore.getState().setWorkspaceApplier(null);
      useEnhancedWorkspaceStore.getState().setReviewedWorkspaceApplier(null);
      useEnhancedWorkspaceStore.getState().setWorkspaceCreator(null);
      useEnhancedWorkspaceStore.getState().setWorkspaceOpenChecker(null);
      useEnhancedWorkspaceStore.getState().setLiveStateProvider(null);
    };
  }, []);

  useEffect(() => {
    if (!projectReady) return;
    const interval = settings.autosaveEnabled
      ? Math.min(60 * 60_000, Math.max(settings.autosaveIntervalMs, 3000))
      : 15000;
    sessionSaveTimer.current = setInterval(() => {
      if (!projectReadyRef.current || useProjectStore.getState().isRestoringWorkspace) return;
      const { sessions, layout, activeId } = useTerminalStore.getState();
      if (isRowTrackingSuspended()) return;
      const ws = gatherWorkspaceState();
      void saveSession(sessions, layout, activeId, sidebarCollapsed, activeView, { ...ws, workspaceStates: useEnhancedWorkspaceStore.getState().exportWorkspaceRecovery() });
      try {
        localStorage.setItem('spale_workspace_fallback', JSON.stringify({
          projectId: useProjectStore.getState().currentProject?.metadata.id ?? null,
          openRows: ws.openRows,
          currentWorkspaceId: ws.currentWorkspaceId,
          dockLayout: ws.dockLayout,
          sidebarCollapsed,
          activeView,
          explorerRootPath: ws.explorerRootPath,
          explorerExpandedPaths: ws.explorerExpandedPaths,
          explorerShowHidden: ws.explorerShowHidden,
          openFilePaths: ws.openFilePaths,
          activeFilePath: ws.activeFilePath,
        }));
      } catch {}
    }, interval);
    return () => {
      if (sessionSaveTimer.current) clearInterval(sessionSaveTimer.current);
    };
  }, [projectReady, sidebarCollapsed, activeView, settings.autosaveEnabled, settings.autosaveIntervalMs]);

  useEffect(() => {
    let pending: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = useTerminalStore.subscribe(() => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = null;
        window.dispatchEvent(new Event('spalestudio:flush-session'));
      }, 1000);
    });
    return () => {
      if (pending) clearTimeout(pending);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const onFlush = (event?: Event) => {
      const complete = (event as CustomEvent<SessionFlushRequest> | undefined)?.detail?.complete;
      if (!projectReadyRef.current || useProjectStore.getState().isRestoringWorkspace || isRowTrackingSuspended()) { complete?.(false); return; }
      if (!useProjectStore.getState().currentProject && !persistOpenRows()) { complete?.(false); return; }
      const { sessions, layout, activeId } = useTerminalStore.getState();
      const workspace = { ...gatherWorkspaceState(), workspaceStates: useEnhancedWorkspaceStore.getState().exportWorkspaceRecovery() };
      void saveSession(sessions, layout, activeId, sidebarCollapsed, activeView, workspace)
        .then(ok => complete?.(ok !== false), () => complete?.(false));
    };
    window.addEventListener(FLUSH_SESSION_EVENT, onFlush);
    const offMain = window.spalestudio.onFlushSession?.(onFlush);
    return () => {
      window.removeEventListener(FLUSH_SESSION_EVENT, onFlush);
      offMain?.();
    };
  }, [saveSession, sidebarCollapsed, activeView, gatherWorkspaceState]);

  useEffect(() => {
    if (projectReady && !isRestoringWorkspace && settings.autosaveEnabled && currentFilePath) {
      startAutosave(settings.autosaveIntervalMs);
    }
    return () => stopAutosave();
  }, [projectReady, isRestoringWorkspace, settings.autosaveEnabled, settings.autosaveIntervalMs, currentFilePath]);

  const sessionComposition = terminalCompositionKey(sessions);
  const sessionCountRef = useRef(-1);
  useEffect(() => {
    const before = sessionCountRef.current;
    sessionCountRef.current = sessions.length;
    if (currentProject && (sessions.length > 0 || before > 0)) {
      markDirty();
    }
  }, [sessionComposition, layout]);

  const restoreTerminals = async (
    terminals: SpvTerminalConfig[],
    spvLayout: SpvLayoutNode | null,
    activeIndex: number,
    savedSessionIds?: string[],
    signal?: AbortSignal,
    launch?: number | ((firstPendingIndex: number) => number),
    onWaiting?: (created: readonly (string | null)[], waiting: readonly number[]) => void,
  ): Promise<(string | null)[]> => {
    let launchToken = typeof launch === 'number' ? launch : undefined;
    const createdSessions: (string | null)[] = terminals.map(() => null);
    await sweepOrphanSessionsAtBoot();
    await awaitPendingTerminalCloses();
    if (signal?.aborted) return createdSessions;
    let liveById: Map<string, TerminalSession> | null = null;
    try {
      const list = window.spalestudio.terminalList ? await window.spalestudio.terminalList() : null;
      if (list && Array.isArray(list)) liveById = new Map(list.map((t) => [t.id, t]));
    } catch { liveById = null; }
    if (signal?.aborted) return createdSessions;
    const claimed = new Set<string>();
    const ownedExclusions = new Set<string>();
    useSwarmStore.getState().hydrate();
    for (const s of Object.values(useSwarmStore.getState().swarms)) {
      for (const a of s.agents) if (a.sessionId) { claimed.add(a.sessionId); ownedExclusions.add(a.sessionId); }
    }
    for (const s of useTerminalStore.getState().sessions) claimed.add(s.id);

    // An agent whose CLI is being updated opens last: an update takes minutes, and the other terminals do not need it.
    const queue = terminals.map((_, index) => index);
    const waiting = new Set<number>();
    let waitingShown = false;
    for (let ti = queue.shift(); ti !== undefined; ti = queue.shift()) {
      if (signal?.aborted) break;
      const index = ti;
      const config = terminals[index];
      const launchRow = (patch: Parameters<typeof updateSpaceLaunchRow>[2]) => {
        if (launchToken === undefined && typeof launch === 'function') launchToken = launch(index);
        if (launchToken !== undefined) updateSpaceLaunchRow(launchToken, String(index), patch);
      };
      const launchSession = (session: TerminalSession) => { if (launchToken !== undefined) bindSpaceTerminal(launchToken, String(index), session); };
      const preparationProgress = (progress: Parameters<typeof updateSpaceCliPreparation>[1]) => {
        if (launchToken !== undefined && !signal?.aborted) updateSpaceCliPreparation(launchToken, progress, String(index));
      };
      if (waiting.has(index)) {
        if (!waitingShown) { waitingShown = true; onWaiting?.(createdSessions, [...waiting]); }
        await agentUpdateFinished(config.cliId || 'claude', preparationProgress);
        if (signal?.aborted) break;
      }
      if (config.name && (config.name.startsWith('▶ Build') || config.name.startsWith('🧹'))) {
        if (launchToken !== undefined) launchRow({ phase: 'closed', detail: 'Temporary terminal' });
        createdSessions[index] = null;
        continue;
      }
      try {
        const retained = ownedSessionToRestore({ config, savedId: savedSessionIds?.[index],
          workspaceId: useEnhancedWorkspaceStore.getState().currentWorkspaceId,
          sessions: useTerminalStore.getState().sessions, live: liveById, excluded: ownedExclusions });
        if (retained) {
          claimed.add(retained.id);
          ownedExclusions.add(retained.id);
          const visible = retained.workspaceParked ? { ...retained, background: false, workspaceParked: false } : retained;
          if (visible !== retained) useTerminalStore.setState(state => ({ sessions: state.sessions.map(s => s.id === retained.id ? visible : s) }));
          launchSession(visible);
          if (launchToken !== undefined) launchRow({ phase: 'ready' });
          createdSessions[index] = retained.id;
          continue;
        }
        launchRow({ phase: 'history', detail: 'Checking saved history...', cliId: config.type === 'agent' ? config.cliId || 'claude' : undefined });
        const adopted = liveById
          ? sessionToAdopt({ config, savedId: savedSessionIds?.[index], live: liveById, claimed })
          : null;
        if (adopted) {
          claimed.add(adopted.id);
          ownedExclusions.add(adopted.id);
          const session = buildAdoptedSession(config, adopted);
          const history = await resolveSavedTerminal({ ...config, historyKey: adopted.historyKey || config.historyKey });
          if (signal?.aborted) break;
          applySavedTerminalIdentity(session, config, history, useEnhancedWorkspaceStore.getState().currentWorkspaceId);
          let archived = false;
          if (config.archiveId && config.archiveId === session.archiveId) {
            try {
              await window.spalestudio.terminalArchiveRestore(config.archiveId);
              registerTerminalArchive(session.id, config.archiveId);
              archived = true;
            } catch { }
          }
          if (signal?.aborted) break;
          beginTerminalIO(session.id);
          if (!archived && config.scrollback) {
            pendingScrollback.set(session.id, config.scrollback);
          }
          pendingAdoptionRepaint.add(session.id);
          launchSession(session);
          addSession(session);
          createdSessions[index] = session.id;
          continue;
        }

        const savedComputer = config.ssh ? sshComputers().find(computer => computer.id === config.ssh!.computer) : undefined;
        if (config.ssh && savedComputer) {
          const history = await resolveSavedTerminal(config);
          if (signal?.aborted) break;
          const session = await openSshSession(savedComputer, config.ssh.cli ?? SSH_PLAIN, {
            cwd: config.cwd || undefined, signal, onPreparationProgress: preparationProgress, name: config.name || undefined,
            historyKey: history?.historyKey, historyArchiveId: history?.latestArchiveId || undefined,
          }, false, keptPermission(config), { folder: config.ssh.folder, conversation: config.ssh.conversation });
          if (signal?.aborted) break;
          const restored = { ...(useTerminalStore.getState().sessions.find(s => s.id === session.id) ?? session) };
          applySavedTerminalIdentity(restored, config, history, useEnhancedWorkspaceStore.getState().currentWorkspaceId);
          restored.name = config.name || session.name;
          useTerminalStore.setState(state => ({ sessions: state.sessions.map(s => (s.id === restored.id ? restored : s)) }));
          if (!history?.archiveIds.length && config.scrollback) pendingScrollback.set(restored.id, config.scrollback);
          launchSession(restored);
          createdSessions[index] = restored.id;
          continue;
        }

        if (config.sshTyped && !config.ssh) {
          // An ssh typed by hand, to a computer that is not saved: the terminal comes back into it the way it got there.
          const typedHistory = await resolveSavedTerminal(config);
          if (signal?.aborted) break;
          const session = await openTypedSshSession(config.sshTyped, {
            cwd: config.cwd || undefined, signal, onPreparationProgress: preparationProgress, name: config.name || undefined,
            historyKey: typedHistory?.historyKey, historyArchiveId: typedHistory?.latestArchiveId || undefined,
          }, keptPermission(config));
          if (signal?.aborted) break;
          if (session) {
            const restored = { ...(useTerminalStore.getState().sessions.find(s => s.id === session.id) ?? session) };
            applySavedTerminalIdentity(restored, config, typedHistory, useEnhancedWorkspaceStore.getState().currentWorkspaceId);
            restored.name = config.name || session.name;
            useTerminalStore.setState(state => ({ sessions: state.sessions.map(s => (s.id === restored.id ? restored : s)) }));
            if (!typedHistory?.archiveIds.length && config.scrollback) pendingScrollback.set(restored.id, config.scrollback);
            launchSession(restored);
            createdSessions[index] = restored.id;
            continue;
          }
        }

        if (config.type === 'agent' && !waiting.has(index) && await agentUpdateUnderway(config.cliId || 'claude', preparationProgress)) {
          waiting.add(index); queue.push(index);
          continue;
        }
        if (signal?.aborted) break;
        const history = await resolveSavedTerminal(config);
        if (signal?.aborted) break;
        const exact = savedAgentContinuation(config, history);
        const kept = exact ? await withLastMode(config, exact.nativeSessionId) : config;
        if (signal?.aborted) break;
        const identity = (session: TerminalSession) => {
          applySavedTerminalIdentity(session, kept, history, useEnhancedWorkspaceStore.getState().currentWorkspaceId);
          if (!history?.archiveIds.length && config.scrollback) pendingScrollback.set(session.id, config.scrollback);
          launchSession(session);
        };
        if (exact) {
          const heldElsewhere = liveSessionsHoldingHistory({
            historyKey: history?.historyKey || config.historyKey,
            sessions: useTerminalStore.getState().sessions,
            live: liveById, excluded: ownedExclusions,
          });
          if (heldElsewhere.length) {
            const facts = { restoreStage: 3, restoreLiveListed: liveById ? 1 : 0,
              restoreSavedIdSeen: savedSessionIds?.[index] ? 1 : 0,
              restoreSavedIdLive: savedSessionIds?.[index] && liveById?.has(savedSessionIds[index]) ? 1 : 0,
              restoreHistoryKeySeen: history?.historyKey || config.historyKey ? 1 : 0,
              restoreOwnedCount: Math.min(99, useTerminalStore.getState().sessions
                .filter(session => session.workspaceId === useEnhancedWorkspaceStore.getState().currentWorkspaceId).length),
              restoreHeldCount: Math.min(99, heldElsewhere.length) };
            if (heldElsewhere.length > 1) {
              reportDiagnostic('history-restore-failed', `Could not restore ${config.name || 'terminal'}`,
                'More than one running terminal already holds this conversation, so it was not opened again.',
                config.historyKey || config.name || 'terminal',
                {schema:1,component:'terminal',operation:'restore-terminal',errorType:'Error',
                 errorCode:'workspace-restore-duplicate',stack:[],facts});
              throw new AmbiguousWorkspaceTerminalError();
            }
            const owner = heldElsewhere[0];
            claimed.add(owner.id);
            ownedExclusions.add(owner.id);
            const currentWorkspaceId = useEnhancedWorkspaceStore.getState().currentWorkspaceId;
            const rebound = { ...owner, background: false, workspaceParked: false,
              ...(currentWorkspaceId ? { workspaceId: currentWorkspaceId } : {}) };
            useTerminalStore.setState(state => ({
              sessions: state.sessions.map(session => session.id === owner.id ? rebound : session) }));
            reportDiagnostic('history-restore-failed', `Reattached ${config.name || 'terminal'}`,
              'A terminal already running this conversation was brought back into this Space instead of being started a second time.',
              config.historyKey || config.name || 'terminal',
              {schema:1,component:'terminal',operation:'restore-terminal',errorType:'Error',
               errorCode:'workspace-restore-duplicate',stack:[],facts});
            launchSession(rebound);
            if (launchToken !== undefined) launchRow({ phase: 'ready' });
            createdSessions[index] = owner.id;
            continue;
          }
          const session = await resumeAgentHistory(exact, {
            signal, present: false, shell: config.shell || settings.terminal.defaultShell || undefined,
            historyKey: history!.historyKey, historyArchiveId: history!.latestArchiveId || undefined,
            autoApprove: kept.autoAccept, approvalMode: kept.permission, onSessionCreated: identity, onPreparationProgress: preparationProgress,
          });
          createdSessions[index] = session.id;
          continue;
        }

        const cliId = config.cliId || 'claude';
        const hadHistory = !!history?.archiveIds.length || !!config.scrollback;
        const freshAgent = config.type === 'agent';
        const cwd = history?.cwd || config.cwd || (await window.spalestudio.getHomePath());
        const res = freshAgent ? await prepareAgentCli(cliId, preparationProgress) : undefined;
        if (signal?.aborted) break;
        if (cliId === 'codex' && res && 'error' in res) throw new Error(`Codex could not be prepared: ${res.error}`);
        const skip = freshAgent ? spacePermissionLaunch(cliId, spacePermissionFor(cliId, keptPermission(config), useCliCapsStore.getState().caps[cliId]?.permissionModes)) : null;
        const launch = res && !('error' in res) ? resolvedTerminalLaunch(cliId, res, skip?.args) : undefined;
        const session = await createQueuedTerminal({
          cwd, name: config.name || undefined, shell: config.shell || settings.terminal.defaultShell || undefined,
          historyKey: history?.historyKey, historyArchiveId: history?.latestArchiveId || undefined,
          requireExistingCwd: !!history?.archiveIds.length,
          launch,
          ...(launch && skip ? { env: skip.env } : {}),
          resourceProfile: launch && res && !('error' in res) ? buildResourceProfile(cliId, res, cwd, 'interactive') : undefined,
          logInput: !!launch && settings.agentLog?.enabled !== false,
          agentLabel: config.name || agentDisplayName(cliId),
          cliId: config.type === 'agent' ? cliId : undefined,
          autoConfirmTrust: !!launch,
        }, { signal });
        if (signal?.aborted) {
          await Promise.resolve(window.spalestudio.terminalClose(session.id)).catch(() => {});
          break;
        }
        beginTerminalIO(session.id);
        identity(session);
        if (launch) {
          session.type = 'agent'; session.cliId = cliId; session.resumeCliId = undefined;

        }
        if (config.type === 'agent' && (!launch || (hadHistory && savedAgentFallbackNeedsWarning(cliId, history)))) {
          reportDiagnostic(hadHistory ? 'session-unavailable' : 'cli-unavailable',
            launch ? `Starting a new session for ${config.name || agentDisplayName(cliId)}` : `Could not start ${config.name || agentDisplayName(cliId)}`,
            hadHistory ? (launch ? `The saved conversation could not be continued. Starting ${agentDisplayName(cliId)} with a new conversation; previous terminal history is still available.` : 'The saved conversation could not be continued and the agent CLI is unavailable. Opening a shell; previous terminal history is still available.')
              : 'The agent CLI is unavailable. Opening a shell.', config.historyKey || config.name || cliId, {schema:1,component:'provider',operation:'resume-provider',errorType:'Error',errorCode:hadHistory?'provider-session-missing':'cli-unavailable',stack:[],facts:{archiveCount:history?.archiveIds.length || 0,...(hadHistory?continuationFacts(cliId,history):{})}});
        }
        addSession(session);
        createdSessions[index] = session.id;
      } catch (error) {
        if (signal?.aborted) break;
        if (error instanceof AmbiguousWorkspaceTerminalError || error instanceof WorkspaceTerminalVerificationError) {
          launchRow({ phase: 'failed', detail: error instanceof AmbiguousWorkspaceTerminalError
            ? 'Multiple matching terminals are already open' : 'Could not verify the existing terminal' });
          useToastStore.getState().addToast('warning', error.message);
          createdSessions[index] = null;
          continue;
        }
        launchRow({ phase: 'failed', detail: 'Could not restore terminal' });
        reportDiagnostic('history-restore-failed', `Could not restore ${config.name || 'terminal'}`,
          'The saved terminal could not be reopened. Its saved history has not been deleted.', config.historyKey || config.name || 'terminal', technicalDetails(error, 'terminal', 'restore-terminal'));
        createdSessions[index] = null;
      }
    }

    if (signal?.aborted) return createdSessions;
    if (waiting.size) useTerminalStore.setState(state => ({ sessions: inOrderOf(state.sessions, createdSessions, session => session.id) }));
    const validSessions = createdSessions.filter(Boolean) as string[];

    if (spvLayout && validSessions.length > 0) {
      const rebuilt = rebuildLayout(spvLayout, createdSessions);
      if (rebuilt) setLayout(rebuilt);
    }

    const activeSession = createdSessions[activeIndex];
    if (activeSession) {
      useTerminalStore.getState().setActive(activeSession);
    }

    return createdSessions;
  };

  function rebuildLayout(node: SpvLayoutNode, sessionIds: (string | null)[]): PanelNode | null {
    if (node.type === 'terminal') {
      const idx = node.terminalIndex ?? 0;
      const id = sessionIds[idx];
      if (!id) return null;
      return { id: `panel_${id}`, type: 'terminal', terminalId: id };
    }
    if (node.type === 'split' && node.children) {
      const children = node.children.map((c) => rebuildLayout(c, sessionIds)).filter(Boolean) as PanelNode[];
      if (children.length === 0) return null;
      if (children.length === 1) return children[0];
      return {
        id: `split_${Date.now()}_${Math.random().toString(36).slice(2)}`,
        type: 'split',
        direction: node.direction,
        children,
        ratio: node.ratio,
      };
    }
    return null;
  }

  function remapDockLayout(obj: any, idMap: Map<string, string>): any {
    if (!obj || typeof obj !== 'object') return obj;
    if (Array.isArray(obj)) return obj.map(item => remapDockLayout(item, idMap));

    const result: any = {};
    for (const [key, value] of Object.entries(obj)) {
      if (key === 'id' && typeof value === 'string') {
        let newId = value as string;
        for (const [oldId, newSid] of idMap) {
          if ((value as string).includes(oldId)) {
            newId = (value as string).replace(oldId, newSid);
            break;
          }
        }
        result[key] = newId;
      } else if (
        (key === 'sessionId' || key === 'hostSessionId')
        && typeof value === 'string' && idMap.has(value as string)
      ) {
        result[key] = idMap.get(value as string);
      } else {
        result[key] = remapDockLayout(value, idMap);
      }
    }
    return result;
  }

  useEffect(() => announceLanguageChanges(), []);

  useEffect(() => {
    registerItems([
      { id: 'new-terminal', label: 'New Terminal', icon: 'terminal', shortcut: 'Ctrl+N', category: 'Terminal', action: () => { void openTerminalRef.current?.(); } },
      { id: 'toggle-sidebar', label: 'Toggle Sidebar', shortcut: 'Ctrl+B', category: 'Layout', action: () => setSidebarCollapsed((p) => !p) },
      { id: 'show-history', label: 'Command History', icon: 'clock', category: 'Tools', action: () => setActiveView((v) => (v === 'history' ? 'terminals' : 'history')) },
      { id: 'show-snippets', label: 'Snippets', icon: 'code', category: 'Tools', action: () => setActiveView((v) => (v === 'snippets' ? 'terminals' : 'snippets')) },
      { id: 'toggle-source-control', label: 'Toggle Source Control Panel', category: 'Git', action: () => useDockStore.getState().toggleSourceControl() },
      { id: 'toggle-android', label: 'Open Emulator', category: 'Android', action: () => useDockStore.getState().toggleAndroidPreview() },
      { id: 'toggle-android-toolchain', label: 'Toggle Android Toolchain', category: 'Android', action: () => useDockStore.getState().toggleAndroidToolchain() },
      { id: 'manage-extensions', label: 'Manage Extensions', category: 'Extensions', action: () => useDockStore.getState().toggleExtensionPanel('dock_extensions', 'Extensions', 'extensions-manager') },
      ...getAllExtensionManifests().map((m) => ({
        id: `extension-${m.id}`,
        label: `Open ${m.sidebarLabel ?? m.name}`,
        category: 'Extensions',
        action: () => {
          const rec = useExtensionsStore.getState().installed[m.id];
          if (rec && rec.enabled !== false) {
            useDockStore.getState().toggleExtensionPanel(m.panel.tabId, m.panel.title, m.panel.component);
          } else {
            useDockStore.getState().toggleExtensionPanel('dock_extensions', 'Extensions', 'extensions-manager');
          }
        },
      })),
      { id: 'open-settings', label: 'Open Settings', icon: 'settings', shortcut: 'Ctrl+,', category: 'General', action: () => useSettingsStore.getState().openSettings() },
      ...availableLanguages().map((language) => ({ id: `language-${language.code}`, label: `Language: ${language.name}`, category: 'General', action: () => { void chooseLanguage(language.code); } })),
      { id: 'new-project', label: 'New Project', category: 'Project', action: () => openProjectManager() },
      { id: 'open-swarm-builder', label: 'Open SpaleSwarm builder', shortcut: 'Ctrl+Alt+S', category: 'Agents', action: () => { useDockStore.getState().toggleSwarm(); window.dispatchEvent(new CustomEvent('spalestudio:open-swarm-builder')); } },
      { id: 'open-project', label: 'Open Project', category: 'Project', action: () => useProjectStore.getState().requestOpenProject() },
      { id: 'open-folder', label: 'Open Folder', category: 'Project', action: async () => { const f = await pickFolder({ title: 'Open a folder', confirmLabel: 'Open', key: 'openFolder' }); if (f) useFileExplorerStore.getState().setRootPath(f); } },
      { id: 'save-project', label: 'Save Project', shortcut: 'Ctrl+S', category: 'Project', action: () => saveProject() },
      { id: 'save-project-as', label: 'Save Project As', shortcut: 'Ctrl+Shift+S', category: 'Project', action: () => saveProjectAs() },
      { id: 'project-manager', label: 'Project Manager', category: 'Project', action: () => openProjectManager() },
      { id: 'toggle-explorer', label: 'Toggle File Explorer', icon: 'file', shortcut: 'Ctrl+E', category: 'Files', action: () => useDockStore.getState().toggleExplorer() },
      { id: 'run-file', label: 'Run Active File', shortcut: 'F5', category: 'Run', action: () => {
        const runner = useRunnerStore.getState();
        const fileStore = useFileExplorerStore.getState();
        if (runner.activeConfigId) { runner.runConfig(runner.activeConfigId); }
        else if (fileStore.activeFilePath) { runner.runActiveFile(fileStore.activeFilePath, fileStore.rootPath || '.'); }
        else setShowRunNoFile(true);
      }},
      { id: 'stop-task', label: 'Stop Running Task', shortcut: 'Shift+F5', category: 'Run', action: () => {
        const runner = useRunnerStore.getState();
        if (runner.activeTaskId) runner.stopTask(runner.activeTaskId);
      }},
      { id: 'build-file', label: 'Build Active File', shortcut: 'Ctrl+Alt+B', category: 'Run', action: () => {
        const runner = useRunnerStore.getState();
        const fileStore = useFileExplorerStore.getState();
        if (fileStore.activeFilePath) runner.buildActiveFile(fileStore.activeFilePath, fileStore.rootPath || '.');
      }},
      { id: 'toggle-problems', label: 'Toggle Problems Panel', category: 'Run', action: () => useDockStore.getState().toggleProblems() },
      { id: 'toggle-playlist', label: 'Toggle Playlists', icon: 'music', category: 'Media', action: () => useDockStore.getState().togglePlaylist() },
      { id: 'toggle-queue', label: 'Toggle Queue', category: 'Media', action: () => useDockStore.getState().toggleQueue() },
      { id: 'media-play-pause', label: 'Play / Pause', category: 'Media', action: () => useMediaStore.getState().togglePlay() },
      { id: 'media-next', label: 'Next Track', category: 'Media', action: () => useMediaStore.getState().playNext() },
      { id: 'media-prev', label: 'Previous Track', category: 'Media', action: () => useMediaStore.getState().playPrevious() },
      { id: 'toggle-fullscreen', label: 'Toggle Fullscreen', shortcut: 'F11', category: 'Layout', action: () => {
        void toggleFullScreen();
      }},
      { id: 'all-gui', label: 'Space: All in GUI (every agent shows its GUI where it stands)', category: 'Layout', action: () => { allToGui(); } },
      { id: 'all-terminals', label: 'Space: All in terminals (every agent shows its terminal where it stands)', category: 'Layout', action: () => { allToTerminalFaces(); } },
      { id: 'chat-tabs', label: 'Space: Chat tabs (every agent as a tab)', category: 'Layout', action: () => { showAllAsChatTabs(useTerminalStore.getState().activeId); } },
      { id: 'chat-tabs-back', label: 'Space: Back to grid (every tab a tile again)', category: 'Layout', action: () => { backToGrid(); } },
      { id: 'group-chat', label: 'Space: Group chat (write once to every agent, or to the ones you name)', category: 'Layout', action: () => { openGroupRoom(); } },
      { id: 'arrange-balanced', label: 'Arrange grid: Balanced', category: 'Layout', action: () => useDockStore.getState().setGridColumns(null) },
      { id: 'arrange-2', label: 'Arrange grid: 2 columns', category: 'Layout', action: () => useDockStore.getState().setGridColumns(2) },
      { id: 'arrange-3', label: 'Arrange grid: 3 columns', category: 'Layout', action: () => useDockStore.getState().setGridColumns(3) },
      { id: 'arrange-4', label: 'Arrange grid: 4 columns', category: 'Layout', action: () => useDockStore.getState().setGridColumns(4) },
      { id: 'git-panel', label: 'Source Control', category: 'Git', action: () => useDockStore.getState().toggleGitPanel() },
      { id: 'git-history', label: 'Commit History', category: 'Git', action: () => useDockStore.getState().toggleGitHistory() },
      { id: 'git-branches', label: 'Branches', category: 'Git', action: () => useDockStore.getState().toggleGitBranches() },
      { id: 'git-diff', label: 'Diff Viewer', category: 'Git', action: () => useDockStore.getState().toggleGitDiff() },
      { id: 'git-pull', label: 'Pull', category: 'Git', action: () => useGitStore.getState().doPull() },
      { id: 'git-push', label: 'Push', category: 'Git', action: () => useGitStore.getState().doPush() },
      { id: 'git-fetch', label: 'Fetch', category: 'Git', action: () => useGitStore.getState().doFetch() },
      { id: 'git-stash', label: 'Stash Changes', category: 'Git', action: () => useGitStore.getState().doStash() },
      { id: 'git-stash-pop', label: 'Pop Stash', category: 'Git', action: () => useGitStore.getState().doStashPop() },
      { id: 'open-notes', label: 'Open Notes', category: 'Notes', action: () => useDockStore.getState().toggleNotesBrowser() },
      { id: 'new-note', label: 'New Note', category: 'Notes', action: async () => {
        const note = await useNotesStore.getState().createNote({ title: 'Untitled Note' });
        if (note) useDockStore.getState().openNoteEditor(note.id, note.title);
      }},
      { id: 'new-journal-entry', label: 'New Journal Entry', category: 'Notes', action: async () => {
        const note = await useNotesStore.getState().createJournalEntry();
        if (note) useDockStore.getState().openNoteEditor(note.id, note.title);
      }},
      { id: 'open-journal', label: 'Open Journal', category: 'Notes', action: () => useDockStore.getState().toggleJournal() },
      { id: 'open-study-timer', label: 'Open Study Timer', category: 'Notes', action: () => useDockStore.getState().toggleStudyTimer() },
      { id: 'start-focus-session', label: 'Start Focus Session', category: 'Notes', action: () => {
        useDockStore.getState().toggleStudyTimer();
        useStudyStore.getState().startFocus();
      }},
      { id: 'save-workspace', label: 'Save Workspace', category: 'Workspace', action: () => useEnhancedWorkspaceStore.getState().saveWorkspace(gatherWorkspaceSnapshot) },
      { id: 'save-workspace-as', label: 'Save Workspace As...', category: 'Workspace', action: async () => {
        const name = await window.spalestudio.showInputDialog('Save workspace as', 'Enter a workspace name', '');
        if (name && name.trim()) useEnhancedWorkspaceStore.getState().saveWorkspaceAs(name.trim(), gatherWorkspaceSnapshot);
      }},
      { id: 'load-last-workspace', label: 'Open Last Workspace', category: 'Workspace', action: () => useEnhancedWorkspaceStore.getState().openLastWorkspace() },
      { id: 'switch-workspace', label: 'Switch Workspace...', category: 'Workspace', action: () => useEnhancedWorkspaceStore.getState().setOpenWorkspaceManager(true) },
      { id: 'new-workspace', label: 'New Workspace...', category: 'Workspace', action: () => window.dispatchEvent(new CustomEvent('spalestudio:new-workspace')) },
      {
        id: 'claude-sessions',
        label: 'Claude Sessions',
        icon: 'message-square',
        category: 'General',
        action: () => {
          useDestinationStore.getState().close();
          useDockStore.getState().addDockTab('dock_claude_sessions', 'Claude Sessions', 'claude-sessions');
        },
      },
      { id: 'new-agent', label: 'New Agent', category: 'Terminal', action: () => window.dispatchEvent(new CustomEvent('spalestudio:new-agent')) },
      {
        id: 'agent-session-history', label: 'Agent Session History', icon: 'history', category: 'General',
        action: () => {
          const id = 'dock_agent_history';
          const dock = useDockStore.getState();
          useDestinationStore.getState().close();
          dock.addDockTab(id, 'Agent Session History', 'agent-history');
          const parent = dock.model.getNodeById(id)?.getParent();
          const maximized = dock.model.getMaximizedTabset();
          if (parent && maximized && maximized.getId() !== parent.getId()) {
            dock.model.doAction(Actions.maximizeToggle(maximized.getId()));
          }
          dock.activateTab(id);
        },
      },
      { id: 'check-for-updates', label: 'Check for updates', category: 'General', action: () => { useSettingsStore.getState().openSettings('general'); void checkForUpdate(); } },
      { id: 'about', label: 'About SpaleStudio', category: 'General', action: () => setShowAbout(true) },
    ]);
  }, []);

  const handleTerminalClick = useCallback(() => {
    const { sessions: allSessions, activeId, minimizedIds, restoreSession, setActive } = useTerminalStore.getState();
    const sessions = allSessions.filter(s => !s.background);
    if (sessions.length === 0) {
      void openTerminalRef.current?.();
    } else if (sessions.length === 1) {
      const s = sessions[0];
      if (minimizedIds.has(s.id)) {
        restoreSession(s.id);
      } else {
        setActive(s.id);
      }
      setActiveView('terminals');
      const tabId = `dock_terminal_${s.id}`;
      useDockStore.getState().activateTab(tabId);
    } else {
      setShowTerminalSwitcher(true);
    }
  }, []);

  const handleSwitcherSelect = useCallback((id: string) => {
    const { minimizedIds, restoreSession, setActive } = useTerminalStore.getState();
    if (minimizedIds.has(id)) {
      restoreSession(id);
    } else {
      setActive(id);
    }
    setActiveView('terminals');
    const tabId = `dock_terminal_${id}`;
    useDockStore.getState().activateTab(tabId);
  }, []);

  const openTerminal = useCallback(async () => {
    const cwd = useFileExplorerStore.getState().rootPath?.trim() || undefined;
    try {
      await createTerminalSession(cwd ? { cwd } : {});
      setActiveView('terminals');
      useDestinationStore.getState().close();
    } catch (err) {
      addToast('error', (err as Error)?.message || 'Failed to create terminal');
    }
  }, [addToast]);

  openTerminalRef.current = openTerminal;

  const handleEditAgent = useCallback((agentId: number) => {
    const { agents } = useAgentsStore.getState();
    const agent = agents.find(a => a.id === agentId);
    if (agent) { setEditingProfile(agent); return; }
    void useAgentsStore.getState().loadAgents().then(() => {
      const a = useAgentsStore.getState().agents.find(x => x.id === agentId);
      if (a) setEditingProfile(a);
      else addToast('error', 'Agent not found');
    });
  }, [addToast]);

  const handleAgentUpdated = useCallback((updated: import('../shared/types').Agent) => {
    const { sessions } = useTerminalStore.getState();
    const { renameSession } = useTerminalStore.getState();
    for (const s of sessions) {
      if (s.type === 'agent' && s.agentId === updated.id) {
        renameSession(s.id, updated.name);
        s.agentAvatar = updated.avatar;

        const { openTabs, updateTabName } = useDockStore.getState();
        for (const [tabId, tab] of openTabs) {
          if (tab.sessionId === s.id) {
            updateTabName(tabId, updated.name);
          }
        }
      }
    }
    setEditingProfile(null);
  }, []);

  const splitActiveTerminal = useCallback(async (direction: SplitDirection) => {
    const { activeId, sessions } = useTerminalStore.getState();
    const target = activeId ?? sessions.find((t) => !t.background)?.id;
    if (!target) { void openTerminalRef.current?.(); return; }
    try {
      await createSplitSession(target, direction);
    } catch (err) {
      useToastStore.getState().addToast('error', `Could not split: ${(err as Error)?.message ?? 'unknown error'}`);
    }
  }, []);

  useShortcuts({
    onNewTerminal: () => { void openTerminalRef.current?.(); },
    onSplitRight: () => { void splitActiveTerminal('horizontal'); },
    onSplitDown: () => { void splitActiveTerminal('vertical'); },
    onToggleSidebar: () => setSidebarCollapsed((p) => !p),
  });

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (hasUnsavedAgentDrafts()) {
        event.preventDefault(); event.returnValue = '';
        void flushAllAgentDrafts().catch(() => { });
      }
      if (!projectReadyRef.current || useProjectStore.getState().isRestoringWorkspace) return;
      const { sessions, layout, activeId } = useTerminalStore.getState();
      if (isRowTrackingSuspended()) return;
      const ws = gatherWorkspaceState();
      void saveSession(sessions, layout, activeId, sidebarCollapsed, activeView, { ...ws, workspaceStates: useEnhancedWorkspaceStore.getState().exportWorkspaceRecovery() });
      try {
        localStorage.setItem('spale_workspace_fallback', JSON.stringify({
          projectId: useProjectStore.getState().currentProject?.metadata.id ?? null,
          openRows: ws.openRows,
          currentWorkspaceId: ws.currentWorkspaceId,
          dockLayout: ws.dockLayout,
          sidebarCollapsed,
          activeView,
          explorerRootPath: ws.explorerRootPath,
          explorerExpandedPaths: ws.explorerExpandedPaths,
          explorerShowHidden: ws.explorerShowHidden,
          openFilePaths: ws.openFilePaths,
          activeFilePath: ws.activeFilePath,
        }));
      } catch {}
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [sidebarCollapsed, activeView]);

  const closeSidePanel = useCallback(() => {
    setActiveView('terminals');
  }, []);

  if (!projectReady) {
    return (
      <>
        <WindowDragStrip />
        <ProjectGateScreen onProjectReady={handleProjectReady} />
        {showSetup && (
          <SetupWizard firstRun={setupFirstRun} onBusyChange={busy => { setupBusy.current = busy; }} onClose={closeSetup} />
        )}
        {pendingCrash && (
          <CrashReportModal pending={pendingCrash} onClose={() => setPendingCrash(null)} />
        )}
        <ToastContainer />
      </>
    );
  }

  const showSidePanel = activeView === 'history' || activeView === 'snippets';

  const renderSidePanel = () => {
    switch (activeView) {
      case 'history': return <React.Suspense fallback={null}><HistoryPanel onClose={closeSidePanel} /></React.Suspense>;
      case 'snippets': return <React.Suspense fallback={null}><SnippetsPanel onClose={closeSidePanel} /></React.Suspense>;
      default: return null;
    }
  };

  return (
    <WorkspaceErrorBoundary>
    <div className="app-layout">
      <TerminalGridOverlay />
      <div hidden aria-hidden="true" data-parked-spaces>
        {sessions.filter(s => s.workspaceParked).map(session => (
          <TerminalPanel key={session.id} session={session} visible={false} embedded onRequestNewTerminal={() => {}} />
        ))}
      </div>
      <Sidebar
        collapsed={sidebarCollapsed}
        width={sidebarWidth}
        onCollapsedChange={setSidebarCollapsed}
        onWidthChange={setSidebarWidth}
      />

      {showSidePanel && (
        <div className="app-side-panel">
          {renderSidePanel()}
        </div>
      )}

      <div className="app-main">
        <TopBar
          onAbout={() => setShowAbout(true)}
          onToggleSidebar={toggleSidebar}
          sidebarCollapsed={sidebarCollapsed}
        />
        <BridgeHealthBanner />

        <div className={`app-content${dockSwitching && !terminalsViewed ? ' is-switching' : ''}${closingSpace !== null ? ' is-closing-space' : ''}`}>
          <DockLayout
            onRequestNewTerminal={() => { void openTerminal(); }}
            onRequestCreateAgent={() => window.dispatchEvent(new CustomEvent('spalestudio:configure-agents'))}
            onEditAgent={handleEditAgent}
          />
          <RightPanel />
          <SpaceLaunchScreen />
          <ClosingSpace name={closingSpace} />
          <CliPreparationNotice />
          <WorkspaceRail />
        </div>

        <NowPlayingBar />
      </div>

      <CommandPalette />
      <SettingsModalWhenOpened />
      <SwarmPermissionCenter />
      <AgentSecretCard />
      <AgentProfileModal
        agent={editingProfile}
        onClose={() => setEditingProfile(null)}
        onSaved={handleAgentUpdated}
      />
      <ProjectManager />
      <WorkspaceManager />
      <AboutModal isOpen={showAbout} onClose={() => setShowAbout(false)} />
      {pendingCrash && (
        <CrashReportModal pending={pendingCrash} onClose={() => setPendingCrash(null)} />
      )}
      {showSetup && (
        <SetupWizard firstRun={setupFirstRun} onBusyChange={busy => { setupBusy.current = busy; }} onClose={closeSetup} />
      )}
      {showRunNoFile && <RunNoFileDialog onClose={() => setShowRunNoFile(false)} />}
      <TerminalSwitcher
        isOpen={showTerminalSwitcher}
        onClose={() => setShowTerminalSwitcher(false)}
        onNewTerminal={() => { setShowTerminalSwitcher(false); void openTerminal(); }}
        onSelectTerminal={handleSwitcherSelect}
      />
      <DestinationOverlay />
      <SwarmPopoutHost />
      <ToastContainer />
      <NotificationContainer />
      <DiagnosticReportDialog />
      <RemoteStudio />
      <ChatDeleteConfirmation />
    </div>
    </WorkspaceErrorBoundary>
  );
};
