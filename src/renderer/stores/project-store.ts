import { confirmAllRightPanelClose, runAllRightPanelCleanup } from '../lib/right-panel-owners';
import { terminalArchiveId } from '../lib/terminal-io';
import { retainedTerminalArchive } from '../lib/terminal-history';
import { create } from 'zustand';
import type {
  SpvProjectData, SpvTerminalConfig, SpvLayoutNode,
  RecentProject, PanelNode, TerminalSession,
} from '../../shared/types';
import { SPV_FORMAT_VERSION, SPV_MAGIC } from '../../shared/types';
import { terminalSerializeAddons } from './terminal-store';
import { useToastStore } from './toast-store';
import { confirmUnsavedChanges } from '../components/common/UnsavedChangesDialog';
import type { WorkspaceApplyContext } from './enhanced-workspace-store';

export interface ReviewedProjectSwitch {
  assertIdle(): Promise<void>;
  restore(context: WorkspaceApplyContext): Promise<void>;
}

interface ProjectStore {
  currentProject: SpvProjectData | null;
  currentFilePath: string | null;
  isDirty: boolean;
  isRestoringWorkspace: boolean;
  lastSaved: string | null;
  recentProjects: RecentProject[];
  showProjectManager: boolean;
  autosaveTimer: ReturnType<typeof setInterval> | null;

  newProject: (name: string, description?: string, defaultCwd?: string) => Promise<string | null>;
  openProject: () => Promise<boolean>;
  openProjectFromPath: (filePath: string) => Promise<boolean>;
  adoptOpenedProject: (result: { data: SpvProjectData; filePath: string }) => boolean;
  requestOpenProject: () => Promise<boolean>;
  requestNewProject: (name: string, description?: string, defaultCwd?: string) => Promise<boolean>;
  requestCloseProject: () => Promise<boolean>;
  saveCurrentSession: () => Promise<boolean>;
  isSwitchingProject: boolean;
  requestOpenProjectFromPath: (filePath: string) => Promise<boolean>;
  confirmDiscardCurrentProject: () => Promise<boolean>;
  saveProject: () => Promise<boolean>;
  saveProjectAs: () => Promise<boolean>;
  closeProject: () => void;
  markDirty: () => void;
  setWorkspaceName: (name: string) => void;
  setProjectName: (name: string) => void;

  saveSession: (sessions: TerminalSession[], layout: PanelNode | null, activeId: string | null, sidebarCollapsed: boolean, activeView: string, workspace?: {
    dockLayout?: unknown;
    terminalSessionIds?: string[];
    openFilePaths?: string[];
    activeFilePath?: string | null;
    explorerRootPath?: string | null;
    explorerExpandedPaths?: string[];
    explorerShowHidden?: boolean;
    openRows?: SpvProjectData['openRows'];
    currentWorkspaceId?: string | null;
    workspaceStates?: Record<string, import('../../shared/types').WorkspaceData>;
    mediaState?: unknown;
    floatingPanels?: SpvProjectData['floatingPanels'];
  }) => Promise<boolean>;
  loadSession: () => Promise<SpvProjectData | null>;

  loadRecent: () => Promise<void>;
  removeFromRecent: (filePath: string) => void;
  togglePinRecent: (filePath: string) => void;

  openProjectManager: () => void;
  closeProjectManager: () => void;

  isTemporary: () => boolean;
  handleBeforeClose: (beforeConfirm?: () => Promise<void>) => Promise<void>;
  /** Closes the window to open it again: what is open is kept as it is, so nothing is asked about saving it. False: it stayed open. */
  closeToReturn: (beforeConfirm: () => Promise<void>) => Promise<boolean>;

  startAutosave: (intervalMs: number) => void;
  stopAutosave: () => void;

  buildProjectSnapshot: (sessions: TerminalSession[], layout: PanelNode | null, activeId: string | null, sidebarCollapsed: boolean, activeView: string) => SpvProjectData;

  liveSnapshotProvider: (() => SpvProjectData) | null;
  setLiveSnapshotProvider: (fn: (() => SpvProjectData) | null) => void;

  projectSwitcher: ((openFn: (() => Promise<boolean>) | null, reviewed?: ReviewedProjectSwitch) => Promise<boolean>) | null;
  setProjectSwitcher: (fn: ((openFn: (() => Promise<boolean>) | null, reviewed?: ReviewedProjectSwitch) => Promise<boolean>) | null) => void;

  applyProject: (data: SpvProjectData) => {
    terminals: SpvTerminalConfig[];
    layout: SpvLayoutNode | null;
    activeTerminalIndex: number;
    sidebarCollapsed: boolean;
    activeView: string;
  };
}

function createProjectId(): string {
  return `proj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function terminalCompositionKey(sessions: readonly TerminalSession[]): string {
  return JSON.stringify(sessions.filter(s => !s.background || s.workspaceParked).map(s => [
    s.id, s.workspaceId, !!s.background, s.name, s.cwd, s.shell,
    s.resumeCliId ? 'agent' : s.type, s.resumeCliId || s.cliId,
    s.agentId, s.agentAvatar, s.conversationId, !!s.autoAccept, s.permission ?? '', !!s.modeRead, s.historyKey, s.archiveId,
    s.ssh ?? null, s.sshTyped ?? null,
  ]));
}

export function buildTerminalConfigs(sessions: TerminalSession[]): SpvTerminalConfig[] {
  return sessions
    .filter((s) => !s.background)
    .map((s) => {
      let scrollback: string | undefined;
      try {
        const addon = terminalSerializeAddons.get(s.id);
        if (addon) {
          scrollback = addon.serialize();
        }
      } catch { }

      return {
        name: s.name,
        cwd: s.cwd,
        shell: s.shell || undefined,
        type: s.resumeCliId ? 'agent' : s.type,
        agentId: s.agentId,
        agentAvatar: s.agentAvatar,
        cliId: s.resumeCliId || s.cliId,
        conversationId: s.conversationId,
        autoAccept: s.autoAccept || undefined,
        permission: s.permission || undefined,
        modeRead: s.modeRead || undefined,
        guiMode: s.guiMode || undefined,
        chatDeck: s.chatDeck,
        ssh: s.ssh,
        sshTyped: s.sshTyped,
        scrollback,
        historyKey: s.historyKey,
        archiveId: s.archiveId || terminalArchiveId(s.id) || retainedTerminalArchive(s.id),
      };
    });
}

function isSamePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const norm = (p: string) => p.replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

let folderGoneSaid: string | null = null;
let projectChanges: Promise<unknown> = Promise.resolve();
function queueProjectChange(work: () => Promise<boolean>): Promise<boolean> {
  const run = projectChanges.then(async () => {
    useProjectStore.setState({ isSwitchingProject: true });
    try { return await work(); }
    catch (error) {
      useToastStore.getState().addToast('error', `Could not change project: ${String(error)}`);
      return false;
    } finally { useProjectStore.setState({ isSwitchingProject: false }); }
  });
  projectChanges = run.catch(() => undefined);
  return run;
}

let projectRevision = 0;
let saveAsRequest = 0;
let projectNameRequest = 0;
function projectDocumentWitness(): () => boolean {
  const revision = projectRevision;
  const { currentProject, currentFilePath } = useProjectStore.getState();
  const projectId = currentProject?.metadata?.id ?? null;
  return () => revision === projectRevision
    && (useProjectStore.getState().currentProject?.metadata?.id ?? null) === projectId
    && useProjectStore.getState().currentFilePath === currentFilePath;
}

async function endWindow(beforeConfirm?: () => Promise<void>, clearSession = false): Promise<boolean> {
  if (!await runAllRightPanelCleanup()) return false;
  await beforeConfirm?.();
  if (clearSession) await window.spalestudio.projectClearSession();
  for (let attempt = 1; ; attempt++) {
    try {
      await window.spalestudio.confirmClose();
      return true;
    } catch (error) {
      if (attempt >= CLOSE_ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, CLOSE_RETRY_MS));
    }
  }
}

async function prepareNewProject(name: string, description = '', defaultCwd = ''): Promise<{ data: SpvProjectData; filePath: string } | null> {
  let data: SpvProjectData = {
    magic: SPV_MAGIC, formatVersion: SPV_FORMAT_VERSION, appVersion: '1.0.0',
    metadata: { id: createProjectId(), name, description, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    layout: null, terminals: [], openRows: { entries: [], activeKey: null },
    activeTerminalIndex: 0, sidebarCollapsed: false, activeView: 'terminals', drafts: {}, snippets: [],
  };
  let filePath: string | null | false = await window.spalestudio.projectCreateFile(name, defaultCwd, data);
  if (!filePath) {
    filePath = await window.spalestudio.projectSaveAs(data);
    if (filePath === false) {
      useToastStore.getState().addToast('error', 'Could not write the new project file. The current project was kept open.');
      return null;
    }
    if (filePath) {
      const chosenName = filePath.split(/[/\\]/).pop()?.replace(/\.spv$/i, '') || name;
      data = { ...data, metadata: { ...data.metadata, name: chosenName } };
    }
  }
  return filePath ? { data, filePath } : null;
}

const CLOSE_ATTEMPTS = 6;
const CLOSE_RETRY_MS = 1000;

export const useProjectStore = create<ProjectStore>((set, get) => ({
  isRestoringWorkspace: false,
  currentProject: null,
  currentFilePath: null,
  isDirty: false,
  lastSaved: null,
  recentProjects: [],
  showProjectManager: false,
  autosaveTimer: null,
  liveSnapshotProvider: null,
  projectSwitcher: null,
  isSwitchingProject: false,

  newProject: async (name, description = '', defaultCwd = '') => {
    const current = projectDocumentWitness();
    const prepared = await prepareNewProject(name, description, defaultCwd);
    if (!prepared || !current()) return null;
    get().adoptOpenedProject(prepared);
    return prepared.filePath;
  },

  adoptOpenedProject: (result) => {
    const metadata = result?.data?.metadata;
    if (!metadata?.id) {
      useToastStore.getState().addToast('error', 'Could not open project: the file has no project identity.');
      return false;
    }
    projectRevision++;
    void window.spalestudio.projectCurrentSet?.(metadata.id);
    set({
      currentProject: result.data,
      isRestoringWorkspace: true,
      currentFilePath: result.filePath,
      isDirty: false,
      lastSaved: metadata.updatedAt,
    });

    window.spalestudio.setWindowTitle(`${metadata.name || 'SpaleStudio'} — SpaleStudio`);
    get().loadRecent();
    return true;
  },

  openProject: async () => {
    const result = await window.spalestudio.projectOpen();
    if (!result) return false;
    await window.spalestudio.projectCurrentSet?.(result.data.metadata?.id);
    return get().adoptOpenedProject(result);
  },

  openProjectFromPath: async (filePath) => {
    const result = await window.spalestudio.projectOpenPath(filePath);
    if (!result) {
      useToastStore.getState().addToast('error', `Could not open project: ${filePath}`);
      return false;
    }
    await window.spalestudio.projectCurrentSet?.(result.data.metadata?.id);
    return get().adoptOpenedProject(result);
  },

  confirmDiscardCurrentProject: async () => {
    const { currentProject, currentFilePath, isDirty } = get();
    if (!currentProject) return true;

    const isTemporary = !currentFilePath;
    if (!isTemporary && !isDirty) return true;

    const name = currentProject.metadata?.name || 'Untitled project';
    const choice = await confirmUnsavedChanges({
      title: 'Unsaved project',
      message: isTemporary
        ? `"${name}" has never been saved. Save it before opening another project?`
        : `Do you want to save the changes you made to "${name}"?`,
      detail: "Opening another project closes this one. Your changes will be lost if you don't save them.",
      saveLabel: isTemporary ? 'Save As…' : 'Save',
      discardLabel: "Don't Save",
    });

    if (choice === 'cancel') return false;
    if (choice === 'save') {
      const saved = isTemporary ? await get().saveProjectAs() : await get().saveProject();
      if (!saved) return false;
    }
    return true;
  },

  requestOpenProject: () => queueProjectChange(async () => {
    const result = await window.spalestudio.projectOpen();
    if (!result) return false;
    if (!(await get().confirmDiscardCurrentProject())) return false;
    const open = async () => get().adoptOpenedProject(result);
    const switcher = get().projectSwitcher;
    return switcher ? switcher(open) : open();
  }),

  requestOpenProjectFromPath: (filePath) => queueProjectChange(async () => {
    if (isSamePath(get().currentFilePath, filePath)) {
      useToastStore.getState().addToast('info', 'That project is already open.');
      return false;
    }

    const result = await window.spalestudio.projectOpenPath(filePath);
    if (!result) {
      useToastStore.getState().addToast('error', `Could not open project — the file is missing or unreadable: ${filePath}`);
      void get().loadRecent();
      return false;
    }

    if (!(await get().confirmDiscardCurrentProject())) return false;
    const open = async () => get().adoptOpenedProject(result);
    const switcher = get().projectSwitcher;
    return switcher ? switcher(open) : open();
  }),

  requestNewProject: (name, description, defaultCwd) => queueProjectChange(async () => {
    if (!(await get().confirmDiscardCurrentProject())) return false;
    const current = projectDocumentWitness();
    const prepared = await prepareNewProject(name, description, defaultCwd);
    if (!prepared || !current()) return false;
    const open = async () => get().adoptOpenedProject(prepared);
    const switcher = get().projectSwitcher;
    return switcher ? switcher(open) : open();
  }),

  requestCloseProject: () => queueProjectChange(async () => {
    if (!(await get().confirmDiscardCurrentProject())) return false;
    const switcher = get().projectSwitcher;
    if (switcher) return switcher(null);
    if (!(await get().saveCurrentSession())) return false;
    if (!await confirmAllRightPanelClose() || !await runAllRightPanelCleanup()) return false;
    get().closeProject();
    return true;
  }),

  saveCurrentSession: async () => {
    if (get().isRestoringWorkspace) return true;
    const { currentProject, liveSnapshotProvider } = get();
    if (!currentProject) return true;
    try {
      const snapshot = liveSnapshotProvider ? liveSnapshotProvider() : currentProject;
      if (snapshot.metadata?.id !== currentProject.metadata?.id) throw new Error('Project changed during capture.');
      const ok = await window.spalestudio.projectSaveSession({ ...snapshot, workspaceCapturedAt: new Date().toISOString() });
      if (ok === false) throw new Error('The project session could not be written.');
      return true;
    } catch (error) {
      useToastStore.getState().addToast('error', `The project was kept open because its session could not be saved: ${String(error)}`);
      return false;
    }
  },

  saveProject: async () => {
    if (get().isRestoringWorkspace) return false;
    const current = projectDocumentWitness();
    const { currentProject, currentFilePath, liveSnapshotProvider } = get();
    if (!currentProject || !currentFilePath) {
      return get().saveProjectAs();
    }

    let toWrite = currentProject;
    if (liveSnapshotProvider) {
      try {
        toWrite = {
          ...liveSnapshotProvider(),
          metadata: { ...currentProject.metadata, updatedAt: new Date().toISOString() },
        };
      } catch (err) {
        console.error('[SpaleStudio] Live snapshot failed, writing last known state:', err);
      }
    }

    const folder = currentFilePath.replace(/[\\/][^\\/]*$/, '');
    let folderThere = true;
    try { folderThere = folder ? (await window.spalestudio.fsStat(folder)).exists !== false : true; } catch { }
    if (!folderThere) {
      if (folderGoneSaid !== currentFilePath) {
        folderGoneSaid = currentFilePath;
        useToastStore.getState().addToast('error', `The project folder is gone (${folder}). Saving is paused until it is back.`);
      }
      return false;
    }
    folderGoneSaid = null;

    if (!current()) return false;
    const success = await window.spalestudio.projectSave(currentFilePath, toWrite);
    if (!current()) return false;
    if (success && get().currentFilePath === currentFilePath && get().currentProject?.metadata?.id === currentProject.metadata?.id) {
      set({ currentProject: toWrite, isDirty: false, lastSaved: new Date().toISOString() });
      window.spalestudio.setWindowTitle(`${toWrite.metadata?.name || 'SpaleStudio'} — SpaleStudio`);
    } else if (!success) {
      useToastStore.getState().addToast('error', `Could not save the project to ${currentFilePath}.`);
    }
    return success;
  },

  setLiveSnapshotProvider: (fn) => set({ liveSnapshotProvider: fn }),

  setProjectSwitcher: (fn) => set({ projectSwitcher: fn }),

  saveProjectAs: async () => {
    if (get().isRestoringWorkspace) return false;
    const request = ++saveAsRequest;
    const current = projectDocumentWitness();
    let project = get().currentProject;
    if (!project) {
      project = {
        magic: SPV_MAGIC,
        formatVersion: SPV_FORMAT_VERSION,
        appVersion: '1.0.0',
        metadata: {
          id: createProjectId(),
          name: 'Untitled Project',
          description: '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        layout: null,
        terminals: [],
        activeTerminalIndex: 0,
        sidebarCollapsed: false,
        activeView: 'terminals',
        drafts: {},
        snippets: [],
      };
    }

    if (get().liveSnapshotProvider && get().currentProject) {
      project = { ...get().liveSnapshotProvider!(), metadata: { ...project.metadata, updatedAt: new Date().toISOString() } };
    }
    const filePath = await window.spalestudio.projectSaveAs(project);
    if (request !== saveAsRequest || !current()) return false;
    if (filePath === false) {
      useToastStore.getState().addToast('error', 'Could not write the project file. Choose another folder and try again.');
      return false;
    }
    if (filePath) {
      const name = filePath.split(/[/\\]/).pop()?.replace(/\.spv$/i, '') || project.metadata?.name || 'Untitled project';
      project = { ...project, metadata: { ...project.metadata, name } };
      set({ currentProject: project, currentFilePath: filePath, isDirty: false, lastSaved: new Date().toISOString() });
      window.spalestudio.setWindowTitle(`${name} — SpaleStudio`);
      get().loadRecent();
      return true;
    }
    return false;
  },

  closeProject: () => {
    projectRevision++;
    set({
      currentProject: null,
      isRestoringWorkspace: false,
      currentFilePath: null,
      isDirty: false,
      lastSaved: null,
    });
    void window.spalestudio.projectCurrentSet?.(null);
    window.spalestudio.setWindowTitle('SpaleStudio');
  },

  markDirty: () => {
    if (get().isRestoringWorkspace) return;
    const { currentProject, currentFilePath } = get();
    set({ isDirty: true });
    if (currentProject) {
      const tag = currentFilePath ? '' : ' (Unsaved)';
      window.spalestudio.setWindowTitle(`* ${currentProject.metadata?.name || 'Untitled project'}${tag} — SpaleStudio`);
    }
  },

  setProjectName: (name) => {
    const { currentProject, currentFilePath } = get();
    if (!currentProject) return;
    const trimmed = name.trim();
    if (!trimmed || trimmed === currentProject.metadata?.name) return;
    const request = ++projectNameRequest;
    const current = projectDocumentWitness();

    const updated: SpvProjectData = {
      ...currentProject,
      metadata: { ...currentProject.metadata, name: trimmed, updatedAt: new Date().toISOString() },
    };
    set({ currentProject: updated, isDirty: true });

    if (currentFilePath) {
      void window.spalestudio.projectRenameFile(currentFilePath, updated).then((nextPath) => {
        if (request !== projectNameRequest || !current()) return;
        set({
          isDirty: false,
          lastSaved: new Date().toISOString(),
          currentFilePath: nextPath || currentFilePath,
        });
        window.spalestudio.setWindowTitle(`${trimmed} — SpaleStudio`);
        void get().loadRecent();
      });
    } else {
      window.spalestudio.setWindowTitle(`${trimmed} (Unsaved) — SpaleStudio`);
      window.dispatchEvent(new CustomEvent('spalestudio:flush-session'));
    }
  },

  setWorkspaceName: (name) => {
    const current = projectDocumentWitness();
    const { currentProject, currentFilePath } = get();
    if (!currentProject) return;

    const updated: SpvProjectData = {
      ...currentProject,
      workspaceName: name,
      metadata: { ...currentProject.metadata, updatedAt: new Date().toISOString() },
    };
    set({ currentProject: updated, isDirty: true });

    if (currentFilePath) {
      void window.spalestudio.projectSave(currentFilePath, updated).then((ok) => {
        if (ok && current() && get().currentProject === updated) set({ isDirty: false, lastSaved: new Date().toISOString() });
      });
    } else if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('spalestudio:flush-session'));
    }
  },

  saveSession: async (sessions, layout, activeId, sidebarCollapsed, activeView, workspace) => {
    if (get().isRestoringWorkspace) return false;
    if (!get().currentProject) return true;
    const snapshot = get().buildProjectSnapshot(sessions, layout, activeId, sidebarCollapsed, activeView);
    if (workspace) {
      snapshot.dockLayout = workspace.dockLayout;
      snapshot.terminalSessionIds = workspace.terminalSessionIds;
      snapshot.openFilePaths = workspace.openFilePaths;
      snapshot.activeFilePath = workspace.activeFilePath;
      snapshot.explorerRootPath = workspace.explorerRootPath;
      snapshot.explorerExpandedPaths = workspace.explorerExpandedPaths;
      snapshot.explorerShowHidden = workspace.explorerShowHidden;
      snapshot.openRows = workspace.openRows;
      snapshot.currentWorkspaceId = workspace.currentWorkspaceId;
      snapshot.workspaceStates = workspace.workspaceStates;
      snapshot.mediaState = workspace.mediaState;
      snapshot.floatingPanels = workspace.floatingPanels;
    }
    snapshot.workspaceCapturedAt = new Date().toISOString();
    return (await window.spalestudio.projectSaveSession(snapshot)) !== false;
  },

  loadSession: async () => {
    return window.spalestudio.projectLoadSession(get().currentProject?.metadata?.id);
  },

  loadRecent: async () => {
    const recent = await window.spalestudio.projectGetRecent();
    set({ recentProjects: Array.isArray(recent) ? recent : [] });
  },

  removeFromRecent: async (filePath) => {
    if (get().currentFilePath === filePath && !(await get().requestCloseProject())) return;
    set({ recentProjects: get().recentProjects.filter((r) => r.filePath !== filePath) });
    await window.spalestudio.projectRemoveRecent(filePath);
  },

  togglePinRecent: async (filePath) => {
    const next = get().recentProjects.map((r) =>
      r.filePath === filePath ? { ...r, pinned: !r.pinned } : r
    );
    set({ recentProjects: next });
    await window.spalestudio.projectSetRecentPinned(
      filePath,
      next.find((r) => r.filePath === filePath)?.pinned === true,
    );
  },

  openProjectManager: () => set({ showProjectManager: true }),
  closeProjectManager: () => set({ showProjectManager: false }),

  isTemporary: () => !get().currentFilePath,

  handleBeforeClose: async (beforeConfirm) => {
    if (!await confirmAllRightPanelClose()) return;
    const confirmClose = (clearSession = false) => endWindow(beforeConfirm, clearSession);
    const { isDirty, currentFilePath, currentProject } = get();
    const isTemporary = !currentFilePath;

    if (!isTemporary && !isDirty) {
      await confirmClose();
      return;
    }

    if (!currentProject) {
      await confirmClose(true);
      return;
    }

    const response = await window.spalestudio.showCloseDialog(isTemporary);

    if (response === 0) {
      const saved = isTemporary
        ? await get().saveProjectAs()
        : await get().saveProject();
      if (saved) {
        await confirmClose();
      }
    } else if (response === 1) {
      await confirmClose(isTemporary);
    }
  },

  closeToReturn: async (beforeConfirm) => await confirmAllRightPanelClose() && await endWindow(beforeConfirm),

  startAutosave: (intervalMs) => {
    get().stopAutosave();
    const timer = setInterval(() => {
      const { isDirty, currentFilePath, currentProject } = get();
      if (!get().isSwitchingProject && !get().isRestoringWorkspace && isDirty && currentFilePath && currentProject) {
        get().saveProject();
      }
    }, intervalMs);
    set({ autosaveTimer: timer });
  },

  stopAutosave: () => {
    const { autosaveTimer } = get();
    if (autosaveTimer) {
      clearInterval(autosaveTimer);
      set({ autosaveTimer: null });
    }
  },

  buildProjectSnapshot: (sessions, layout, activeId, sidebarCollapsed, activeView) => {
    const { currentProject } = get();

    const terminals: SpvTerminalConfig[] = buildTerminalConfigs(sessions);

    const visibleSessions = sessions.filter((s) => !s.background);
    const activeTerminalIndex = activeId
      ? visibleSessions.findIndex((s) => s.id === activeId)
      : 0;

    function convertLayout(node: PanelNode | null): SpvLayoutNode | null {
      if (!node) return null;
      if (node.type === 'terminal' && node.terminalId) {
        const idx = visibleSessions.findIndex((s) => s.id === node.terminalId);
        return { type: 'terminal', terminalIndex: idx >= 0 ? idx : 0 };
      }
      if (node.type === 'split' && node.children) {
        return {
          type: 'split',
          direction: node.direction,
          ratio: node.ratio,
          children: node.children.map((c) => convertLayout(c)!).filter(Boolean),
        };
      }
      return null;
    }

    return {
      magic: SPV_MAGIC,
      formatVersion: SPV_FORMAT_VERSION,
      appVersion: '1.0.0',
      metadata: currentProject?.metadata || {
        id: createProjectId(),
        name: 'Untitled Session',
        description: '',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      workspaceName: currentProject?.workspaceName,
      layout: convertLayout(layout),
      terminals,
      activeTerminalIndex: activeTerminalIndex >= 0 ? activeTerminalIndex : 0,
      sidebarCollapsed,
      activeView,
      drafts: {},
      snippets: currentProject?.snippets || [],
      theme: currentProject?.theme,
      settingsOverrides: currentProject?.settingsOverrides,
    };
  },

  applyProject: (data) => {
    return {
      terminals: data.terminals,
      layout: data.layout,
      activeTerminalIndex: data.activeTerminalIndex,
      sidebarCollapsed: data.sidebarCollapsed,
      activeView: data.activeView,
    };
  },
}));

if (import.meta.env?.DEV) {
  (window as unknown as { __spaleProject?: unknown }).__spaleProject = useProjectStore;
}
