import { create } from 'zustand';
import type { WorkspaceData, RecentWorkspace } from '../../shared/types';
import { isEmptyGrid } from './empty-workspaces-rules';
import { useProjectStore } from './project-store';
import { useToastStore } from './toast-store';
import { useDestinationStore } from './destination-store';
import { useTerminalStore } from './terminal-store';
import { dockProjectFloatingPanels, type ProjectFloatingPanel } from './floating-store';
import { closedWhileLoading, forgetClosedWhileLoading, suspendRowTrackingKeepingRows, useOpenWorkspacesStore } from './open-workspaces-store';
import { prepareWorkspaceHistoryBranch, withWorkspaceTerminalHistory } from '../lib/workspace-terminal-history';
import { cleanEntityName, duplicateEntityNameMessage, entityNameError, entityNamedLike, entityOwnerKey, freeEntityName } from '../../shared/entity-names';
import { acceptOwnedRecord, claimTerminalHistory, ownedSpaceRecord } from '../lib/entity-isolation';


export function spacesInScope(list: readonly RecentWorkspace[], projectId: string | null): RecentWorkspace[] {
  return list.filter(w => (w.projectId ?? null) === projectId);
}

export function spaceNameError(name: string, exceptId?: string | null): string | null {
  const scope = spacesInScope(useEnhancedWorkspaceStore.getState().workspaceList, activeProjectId());
  return entityNameError('space', scope, name, exceptId);
}

export function freeSpaceName(wanted: string, exceptId?: string | null): string {
  return freeEntityName(spacesInScope(useEnhancedWorkspaceStore.getState().workspaceList, activeProjectId()), wanted, exceptId, 'SpaleSpace');
}

async function savedSpaceNames(projectId: string | null): Promise<RecentWorkspace[]> {
  try { return spacesInScope(await window.spalestudio.workspaceList(projectId) ?? [], projectId); }
  catch { return spacesInScope(useEnhancedWorkspaceStore.getState().workspaceList, projectId); }
}

const toastError = (message: string) => useToastStore.getState().addToast('error', message);
let refusedOpen: string | null = null;

async function ownedSpaceRecordOrNull(id: string, loaded: WorkspaceData, where: string): Promise<WorkspaceData | null> {
  const owned = await ownedSpaceRecord(id, loaded, where, toastError);
  if ('data' in owned) return owned.data;
  refusedOpen = id;
  return null;
}

let identityRequest = 0;
let projectEpoch = 0;
let projectTransition = false;
let projectLaunchAbort: AbortController | null = null;
const openAborts = new Set<AbortController>();
export interface WorkspaceApplyContext { signal: AbortSignal; isCurrent(): boolean; sourceWorkspaceId?: string | null }
export function captureWorkspaceProjectContext(allowDuringTransition = false): WorkspaceApplyContext {
  const epoch = projectEpoch, projectId = activeProjectId();
  const admitted = allowDuringTransition || !projectTransition;
  projectLaunchAbort ??= new AbortController();
  return { signal: projectLaunchAbort.signal,
    isCurrent: () => admitted && epoch === projectEpoch && activeProjectId() === projectId };
}
function projectWitness(): () => boolean {
  const epoch = projectEpoch, projectId = activeProjectId();
  return () => epoch === projectEpoch && !projectTransition && activeProjectId() === projectId;
}
export function beginWorkspaceProjectTransition(): Promise<void> {
  projectTransition = true; projectEpoch++; identityRequest++; listRequest++;
  projectLaunchAbort?.abort(); projectLaunchAbort = null;
  for (const controller of openAborts) controller.abort();
  return Promise.all([openQueue, saveQueue]).then(() => undefined);
}
export function endWorkspaceProjectTransition(): void { projectTransition = false; }

let openQueue: Promise<void> = Promise.resolve();
const openInFlight = new Map<string, Promise<boolean>>();
let creationSequence = 0;
const workspaceSettledListeners = new Set<(projectId: string) => void>();
let successfulOpen: { projectId: string; epoch: number } | null = null;
export function onWorkspaceOpenSettled(listener: (projectId: string) => void): () => void {
  workspaceSettledListeners.add(listener);
  return () => { workspaceSettledListeners.delete(listener); };
}
function finishWorkspaceOpen(key: string, run: Promise<boolean>, succeeded: boolean): void {
  if (openInFlight.get(key) === run) openInFlight.delete(key);
  const projectId = activeProjectId();
  if (succeeded && projectId) successfulOpen = { projectId, epoch: projectEpoch };
  if (openInFlight.size || projectTransition) return;
  const completed = successfulOpen;
  successfulOpen = null;
  if (!completed || completed.epoch !== projectEpoch || completed.projectId !== projectId) return;
  for (const listener of workspaceSettledListeners) {
    try { listener(completed.projectId); }
    catch (error) { console.warn('[workspace] settled cleanup failed', error); }
  }
}
function identifyOutgoingWorkspace(): void {
  const state = useEnhancedWorkspaceStore.getState();
  if (state.currentWorkspaceId) return;
  const gathered = state.liveStateProvider?.();
  if (!gathered || isEmptyGrid(gathered)) return;
  const ids = new Set(gathered.terminalSessionIds ?? []);
  if (!ids.size) return;
  const sessions = useTerminalStore.getState().sessions.filter(session => ids.has(session.id));
  if (sessions.length !== ids.size || sessions.some(session => session.chatOwned)) return;
  const owners = new Set(sessions.map(session => session.workspaceId).filter((id): id is string => !!id));
  const rows = useOpenWorkspacesStore.getState();
  const projectId = activeProjectId();
  if (owners.size) {
    if (owners.size !== 1 || sessions.some(session => !session.workspaceId)) return;
    const id = [...owners][0];
    const record = state.workspaceRecovery[id] ?? (state.currentWorkspace?.id === id ? state.currentWorkspace : undefined);
    const ownedRecord = record && (!record.projectId || record.projectId === projectId) ? record : undefined;
    const row = rows.entries.find(entry => entry.workspaceId === id && entry.contents.includes('terminals'));
    const listed = state.workspaceList.find(entry => entry.id === id && (!entry.projectId || entry.projectId === projectId));
    if (!row && !ownedRecord && !listed) return;
    const name = ownedRecord?.name || row?.workspaceName || row?.name || listed?.name || 'SpaleSpace';
    useEnhancedWorkspaceStore.setState({ currentWorkspaceId: id,
      currentWorkspace: { ...ownedRecord, ...gathered, id, name, projectId } as WorkspaceData });
    rows.ensureWorkspaceRow(id, name, false);
    return;
  }
  if (sessions.some(session => session.background || session.workspaceParked)) return;
  const id = 'live-' + crypto.randomUUID();
  const name = gathered.name || deriveWorkspaceName(gathered);
  useTerminalStore.setState(s => ({ sessions: s.sessions.map(t => ids.has(t.id) ? { ...t, workspaceId: id } : t) }));
  useEnhancedWorkspaceStore.setState({ currentWorkspaceId: id,
    currentWorkspace: { ...gathered, id, name, projectId } as WorkspaceData });
  const active = rows.entries.find(row => row.key === rows.activeKey);
  rows.ensureWorkspaceRow(id, name, !!active && !active.spaceDraftId && !active.workspaceId && active.contents.includes('terminals'));
}

let saveQueue: Promise<void> = Promise.resolve();
function queueWorkspaceSave(work: (isCurrent: () => boolean) => Promise<void>): Promise<void> {
  return queueWorkspaceSaveResult(async isCurrent => { await work(isCurrent); return true; }).then(() => undefined);
}
function queueWorkspaceSaveResult(work: (isCurrent: () => boolean) => Promise<boolean>): Promise<boolean> {
  const isCurrent = projectWitness();
  const guarded = async () => (isCurrent() ? work(isCurrent) : false);
  const run = saveQueue.then(guarded, guarded);
  saveQueue = run.then(() => undefined, () => undefined);
  return run;
}

export function isWorkspaceOpenInFlight(): boolean {
  return projectTransition || openInFlight.size > 0;
}

function activeProjectId(): string | null {
  return useProjectStore.getState().currentProject?.metadata.id ?? null;
}

function activeProjectName(): string | null {
  const proj = useProjectStore.getState().currentProject;
  if (!proj) return null;
  const named = (proj.metadata.name || '').trim();
  if (named) return named;
  const path = useProjectStore.getState().currentFilePath || '';
  const base = path.split(/[\\/]/).pop() || '';
  return base.replace(/\.spv$/i, '') || null;
}

function deriveWorkspaceName(gathered: Partial<WorkspaceData>): string {
  const project = useProjectStore.getState().currentProject;
  const fromProject = (project?.workspaceName || project?.metadata?.name || '').trim();
  if (fromProject && !/^untitled/i.test(fromProject)) return fromProject;

  const root = gathered.explorerRootPath;
  if (root) {
    const base = root.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
    if (base) return base;
  }

  return `Workspace ${new Date().toLocaleDateString()}`;
}


interface EnhancedWorkspaceStore {
  currentWorkspace: WorkspaceData | null;
  currentWorkspaceId: string | null;
  workspaceRecovery: Record<string, WorkspaceData>;
  workspaceOpenChecker: ((id: string) => boolean) | null;
  setWorkspaceOpenChecker: (fn: ((id: string) => boolean) | null) => void;
  exportWorkspaceRecovery: () => Record<string, WorkspaceData>;
  importWorkspaceRecovery: (states: Record<string, WorkspaceData> | undefined) => void;
  clearWorkspaceRecovery: () => void;
  workspaceList: RecentWorkspace[];
  isDirty: boolean;
  isAutoSaving: boolean;
  lastSaved: string | null;
  openWorkspaceManager: boolean;

  saveWorkspace: (stateGatherer: () => Partial<WorkspaceData>) => Promise<void>;
  saveWorkspaceAs: (name: string, stateGatherer: () => Partial<WorkspaceData>) => Promise<boolean>;
  renameWorkspace: (id: string, name: string) => Promise<boolean>;
  loadWorkspace: (id: string) => Promise<WorkspaceData | null>;
  loadLastWorkspace: () => Promise<WorkspaceData | null>;
  restoreWorkspaceIdentity: (workspaceId: string | null) => Promise<void>;
  openWorkspace: (id: string) => Promise<boolean>;
  openWorkspaceNow: (id: string, isCurrent?: () => boolean, isSelected?: () => boolean) => Promise<boolean>;
  openLastWorkspace: () => Promise<boolean>;
  workspaceCreator: ((context: WorkspaceApplyContext) => Promise<boolean>) | null;
  setWorkspaceCreator: (fn: ((context: WorkspaceApplyContext) => Promise<boolean>) | null) => void;
  createWorkspace: (work: (context: WorkspaceApplyContext) => Promise<void>) => Promise<boolean>;
  reviewedWorkspaceApplier: ((data:WorkspaceData,context:WorkspaceApplyContext,sessionIds:string[])=>Promise<boolean>)|null;
  setReviewedWorkspaceApplier: (fn:((data:WorkspaceData,context:WorkspaceApplyContext,sessionIds:string[])=>Promise<boolean>)|null)=>void;
  loadWorkspaceList: () => Promise<void>;
  deleteWorkspace: (id: string) => Promise<boolean>;
  markDirty: () => void;
  markClean: () => void;
  setOpenWorkspaceManager: (open: boolean) => void;

  workspaceApplier: ((data: WorkspaceData, context?: WorkspaceApplyContext) => Promise<boolean>) | null;
  setWorkspaceApplier: (fn: ((data: WorkspaceData, context?: WorkspaceApplyContext) => Promise<boolean>) | null) => void;

  liveStateProvider: (() => Partial<WorkspaceData>) | null;
  setLiveStateProvider: (fn: (() => Partial<WorkspaceData>) | null) => void;
  gatherLiveState: () => Partial<WorkspaceData>;
}

function captureOutgoingWorkspace(state: EnhancedWorkspaceStore, floatingPanels: ProjectFloatingPanel[]): Record<string, WorkspaceData> {
  const recovery = state.exportWorkspaceRecovery();
  const id = state.currentWorkspaceId;
  if (id && recovery[id]) recovery[id] = { ...recovery[id], floatingPanels };
  return recovery;
}


let listRequest = 0;

export const useEnhancedWorkspaceStore = create<EnhancedWorkspaceStore>((set, get) => ({
  currentWorkspace: null,
  currentWorkspaceId: null,
  workspaceRecovery: {},
  workspaceOpenChecker: null,
  setWorkspaceOpenChecker: (fn) => set({ workspaceOpenChecker: fn }),
  exportWorkspaceRecovery: () => {
    const state = get();
    const states = { ...state.workspaceRecovery };
    const sessions = useTerminalStore.getState().sessions;
    for (const [key, data] of Object.entries(states)) {
      const live = sessions.filter(s => s.workspaceId === key && s.workspaceParked);
      if (!live.length) continue;
      const byId = new Map((data.terminalSessionIds ?? []).map((id, i) => [id, data.terminalConfigs?.[i]]));
      states[key] = { ...data, terminalSessionIds: live.map(s => s.id),
        terminalConfigs: live.map(s => ({ ...byId.get(s.id), name: s.name, cwd: s.cwd, shell: s.shell,
          type: s.resumeCliId ? 'agent' : s.type, cliId: s.resumeCliId || s.cliId, agentId: s.agentId,
          agentAvatar: s.agentAvatar, historyKey: s.historyKey, archiveId: s.archiveId,
          conversationId: s.conversationId, autoAccept: s.autoAccept, permission: s.permission, modeRead: s.modeRead, guiMode: s.guiMode || undefined, chatDeck: s.chatDeck, ssh: s.ssh, sshTyped: s.sshTyped })) };
    }
    const id = state.currentWorkspaceId;
    if (id && state.workspaceOpenChecker?.(id)) {
      const gathered = state.liveStateProvider?.();
      if (gathered && !isEmptyGrid(gathered)) states[id] = {
        ...state.currentWorkspace, ...gathered, id,
        name: gathered.name || state.currentWorkspace?.name || deriveWorkspaceName(gathered),
        projectId: activeProjectId(),
      } as WorkspaceData;
    }
    return Object.fromEntries(Object.entries(states).filter(([key]) => state.workspaceOpenChecker?.(key)));
  },
  importWorkspaceRecovery: (states) => {
    const projectId = activeProjectId();
    const valid = Object.entries(states ?? {}).slice(0, 128).filter(([id, data]) => {
      if (!data || typeof data !== 'object') return false;
      if (!acceptOwnedRecord('space', id, data, 'restart recovery')) return false;
      return (!data.projectId || data.projectId === projectId)
        && (Array.isArray(data.terminalConfigs) || Array.isArray(data.terminalSessionIds)) && !isEmptyGrid(data);
    });
    set({ workspaceRecovery: Object.fromEntries(valid) });
  },
  clearWorkspaceRecovery: () => set({ workspaceRecovery: {}, currentWorkspace: null, currentWorkspaceId: null,
    workspaceList: [], isDirty: false, lastSaved: null, openWorkspaceManager: false }),
  workspaceList: [],
  isDirty: false,
  isAutoSaving: false,
  lastSaved: null,
  openWorkspaceManager: false,
  workspaceApplier: null,
  workspaceCreator: null,
  reviewedWorkspaceApplier:null,
  setReviewedWorkspaceApplier:(fn)=>set({reviewedWorkspaceApplier:fn}),
  setWorkspaceCreator: (fn) => set({ workspaceCreator: fn }),
  createWorkspace: async (work) => {
    const current = projectWitness();
    if (!current()) return false;
    const key = '__creating_workspace_' + (++creationSequence);
    const run = openQueue.then(() => suspendRowTrackingKeepingRows(async () => {
      if (!current()) return false;
      const creator = get().workspaceCreator;
      if (!creator) throw new Error('The workspace creator is not ready.');
      const controller = new AbortController();
      const context = { signal: controller.signal, isCurrent: current, sourceWorkspaceId: get().currentWorkspaceId };
      openAborts.add(controller);
      try {
        const floatingPanels = await dockProjectFloatingPanels();
        if (!current()) return false;
        identifyOutgoingWorkspace();
        context.sourceWorkspaceId = get().currentWorkspaceId;
        set({ workspaceRecovery: captureOutgoingWorkspace(get(), floatingPanels) });
        if (!await creator(context) || !current()) return false;
        await work(context);
        return current();
      } finally { openAborts.delete(controller); }
    }));
    openInFlight.set(key, run);
    openQueue = run.then(() => undefined, () => undefined);
    return run.then(result => { finishWorkspaceOpen(key, run, result && current()); return result; },
      error => { finishWorkspaceOpen(key, run, false); throw error; });
  },

  saveWorkspace: (stateGatherer) => queueWorkspaceSave(async (operationCurrent) => {
    try {
      const current = get().currentWorkspace;
      const gathered = stateGatherer();
      const sourceWorkspaceId = get().currentWorkspaceId;
      const projectId = activeProjectId();
      if (isEmptyGrid(gathered) || isEmptyGrid({
        terminalConfigs: gathered.terminalConfigs ?? current?.terminalConfigs ?? [],
        terminalSessionIds: gathered.terminalSessionIds ?? current?.terminalSessionIds ?? [],
      })) return;
      const existing = (current?.name || gathered.name || '').trim();
      const derived = !existing || /^untitled$/i.test(existing);
      const ownId = sourceWorkspaceId ?? current?.id ?? null;
      let name = derived ? deriveWorkspaceName(gathered) : existing;
      const cached = spacesInScope(get().workspaceList, projectId);
      const scope = derived || !ownId || !cached.some(w => w.id === ownId) || entityNamedLike(cached, name, ownId)
        ? await savedSpaceNames(projectId) : cached;
      if (!operationCurrent()) return;
      const saved = ownId ? scope.find(w => w.id === ownId)?.name : undefined;
      if (entityNamedLike(scope, name, ownId)) name = derived || !saved ? freeEntityName(scope, name, ownId, 'SpaleSpace') : saved;
      const data: Partial<WorkspaceData> = {
        ...current,
        ...gathered,
        name,
        projectId: activeProjectId() ?? current?.projectId ?? null,
        projectName: activeProjectName() ?? current?.projectName ?? null,
      };

      const id = await window.spalestudio.workspaceSave(data);
      if (!id) throw new Error('The workspace was not saved.');
      if (!operationCurrent() || get().currentWorkspaceId !== sourceWorkspaceId || activeProjectId() !== projectId) return;
      set({
        currentWorkspaceId: id,
        currentWorkspace: { ...current, ...gathered, name, id, ownerKey: entityOwnerKey('space', id) } as WorkspaceData,
        isDirty: false,
        lastSaved: new Date().toISOString(),
      });

      await get().loadWorkspaceList();
    } catch (e) {
      if (!operationCurrent()) return;
      console.error('[Workspace] Failed to save workspace:', e);
      useToastStore.getState().addToast('error', 'Failed to save workspace.');
    }
  }),

  saveWorkspaceAs: (requestedName, stateGatherer) => queueWorkspaceSaveResult(async (operationCurrent) => {
    const name = cleanEntityName(requestedName);
    try {
      const gathered = stateGatherer();
      if (isEmptyGrid({
        terminalConfigs: gathered.terminalConfigs ?? [],
        terminalSessionIds: gathered.terminalSessionIds ?? [],
      })) {
        useToastStore.getState().addToast('info', `"${name}" was not saved - a SpaleSpace with no shell open has nothing to save.`);
        return false;
      }
      const sourceWorkspaceId = get().currentWorkspaceId;
      const projectId = activeProjectId();
      const stillCurrent = () => operationCurrent() && get().currentWorkspaceId === sourceWorkspaceId && activeProjectId() === projectId;
      if (!name || entityNamedLike(await savedSpaceNames(projectId), name)) {
        if (operationCurrent() && name) toastError(duplicateEntityNameMessage('space', name));
        return false;
      }
      if (!stillCurrent()) return false;
      const branch = await prepareWorkspaceHistoryBranch(
        { ...gathered, id: sourceWorkspaceId ?? gathered.id },
        useTerminalStore.getState().sessions,
        window.spalestudio,
      );
      if (!stillCurrent()) return false;
      const data: Partial<WorkspaceData> = {
        ...branch.data,
        name,
        projectId,
        projectName: activeProjectName(),
      };

      const id = await window.spalestudio.workspaceSaveAs(name, data);
      if (!id) {
        if (entityNamedLike(await savedSpaceNames(projectId), name)) {
          if (operationCurrent()) toastError(duplicateEntityNameMessage('space', name));
          return false;
        }
        throw new Error('The workspace was not saved.');
      }
      void claimTerminalHistory('space', id, data.terminalConfigs ?? [], 'save as').catch(() => {});
      if (!stillCurrent()) return true;
      try {
        const rebound = branch.bindings.length
          ? await window.spalestudio.terminalHistoryForkBatch(branch.bindings)
          : [];
        if (!stillCurrent()) return true;
        const byId = new Map(rebound.map((binding) => [binding.sessionId, binding]));
        useTerminalStore.setState((state) => ({
          sessions: state.sessions.map((session) => {
            const binding = byId.get(session.id);
            return binding ? {
              ...session,
              historyKey: binding.historyKey,
              archiveId: binding.archiveId ?? session.archiveId,
              workspaceId: stillCurrent() ? id : session.workspaceId,
            } : session;
          }),
        }));
      } catch (e) {
        if (!operationCurrent()) return true;
        console.error('[Workspace] Saved copy, but could not transfer live terminal history:', e);
        useToastStore.getState().addToast('info', `Saved "${name}". Open it from Saved to continue there; the current terminals remain in their original SpaleSpace.`);
        await get().loadWorkspaceList();
        return true;
      }
      if (stillCurrent()) {
        set({
          currentWorkspaceId: id,
          currentWorkspace: { ...data, id, ownerKey: entityOwnerKey('space', id) } as WorkspaceData,
          isDirty: false,
          lastSaved: new Date().toISOString(),
        });
      }
      await get().loadWorkspaceList();
      return true;
    } catch (e) {
      if (!operationCurrent()) return false;
      console.error('[Workspace] Failed to save workspace as:', e);
      useToastStore.getState().addToast('error', `Failed to save workspace "${name}".`);
      return false;
    }
  }),

  renameWorkspace: async (id, requestedName) => {
    const name = cleanEntityName(requestedName);
    try {
      if (!name) return false;
      const listed = get().workspaceList.find(w => w.id === id);
      const projectId = listed ? listed.projectId ?? null : activeProjectId();
      const problem = entityNameError('space', await savedSpaceNames(projectId), name, id);
      if (problem) {
        toastError(problem);
        return false;
      }
      if (await window.spalestudio.workspaceRename(id, name) === false) {
        toastError(entityNameError('space', await savedSpaceNames(projectId), name, id) ?? `Could not rename the Space to "${name}".`);
        return false;
      }

      const current = get().currentWorkspace;
      if (current && get().currentWorkspaceId === id) {
        set({ currentWorkspace: { ...current, name } });
        useProjectStore.getState().setWorkspaceName(name);
      }

      await get().loadWorkspaceList();
      return true;
    } catch (e) {
      console.error('[Workspace] Failed to rename workspace:', e);
      return false;
    }
  },

  loadWorkspace: async (id: string) => {
    const current = projectWitness();
    if (!current()) return null;
    if (refusedOpen === id) refusedOpen = null;
    try {
      let cached: WorkspaceData | undefined = get().exportWorkspaceRecovery()[id] ?? get().workspaceRecovery[id];
      if (cached && !acceptOwnedRecord('space', id, cached, 'recovery cache')) {
        const recovery = { ...get().workspaceRecovery };
        delete recovery[id];
        set({ workspaceRecovery: recovery });
        cached = undefined;
      }
      const loaded = cached ?? await window.spalestudio.workspaceLoad(id);
      if (!current()) return null;
      const data = loaded ? await ownedSpaceRecordOrNull(id, loaded, cached ? 'recovery cache' : 'saved record') : null;
      if (!current()) return null;
      if (data && (!data.projectId || data.projectId === activeProjectId())) {
        set({
          currentWorkspace: data,
          currentWorkspaceId: data.id,
          isDirty: false,
          lastSaved: new Date().toISOString(),
        });
      }
      return data && (!data.projectId || data.projectId === activeProjectId()) ? data : null;
    } catch (e) {
      if (!current()) return null;
      console.error('[Workspace] Failed to load workspace:', e);
      return null;
    }
  },

  loadLastWorkspace: async () => {
    const current = projectWitness();
    if (!current()) return null;
    try {
      const loaded = await window.spalestudio.workspaceGetLast(activeProjectId());
      if (!current()) return null;
      const data = loaded?.id ? await ownedSpaceRecordOrNull(loaded.id, loaded, 'recent list') : null;
      if (!current()) return null;
      if (data && (!data.projectId || data.projectId === activeProjectId())) {
        set({
          currentWorkspace: data,
          currentWorkspaceId: data.id,
          isDirty: false,
          lastSaved: new Date().toISOString(),
        });
      }
      return data && (!data.projectId || data.projectId === activeProjectId()) ? data : null;
    } catch (e) {
      if (!current()) return null;
      console.error('[Workspace] Failed to load last workspace:', e);
      return null;
    }
  },

  restoreWorkspaceIdentity: async (workspaceId) => {
    const request = ++identityRequest;
    const projectId = activeProjectId(), epoch = projectEpoch;
    const current = () => request === identityRequest && epoch === projectEpoch && activeProjectId() === projectId;
    set({ currentWorkspace: null, currentWorkspaceId: null, isDirty: false });
    if (!workspaceId) return;
    try {
      const loaded = get().workspaceRecovery[workspaceId] ?? await window.spalestudio.workspaceLoad(workspaceId);
      if (!current()) return;
      if (!loaded || !acceptOwnedRecord('space', workspaceId, loaded, 'restart restore', toastError)) return;
      const data = await withWorkspaceTerminalHistory(loaded);
      if (!current()) return;
      if (data.id !== workspaceId || (data.projectId && data.projectId !== projectId)) return;
      set({ currentWorkspace: data, currentWorkspaceId: data.id, isDirty: false });
    } catch { }
  },

  openWorkspace: async (id: string) => {
    const current = projectWitness();
    if (!current()) return false;
    forgetClosedWhileLoading(id);
    const pending = openInFlight.get(id);
    if (pending) return pending;
    const rows=useOpenWorkspacesStore.getState();
    const selected=rows.entries.find(row=>row.key===rows.activeKey);
    const destination=useDestinationStore.getState().open;
    const sameSelection=()=>{
      const state=useOpenWorkspacesStore.getState();
      const row=state.entries.find(entry=>entry.key===state.activeKey);
      return state.activeKey===rows.activeKey && row?.workspaceId===selected?.workspaceId
        && row?.spaceDraftId===selected?.spaceDraftId && row?.swarmWorkspaceId===selected?.swarmWorkspaceId
        && useDestinationStore.getState().open===destination;
    };
    const run = openQueue.then(() => current() ? get().openWorkspaceNow(id, current, sameSelection) : false);
    openInFlight.set(id, run);
    openQueue = run.then(() => undefined, () => undefined);
    return run.then(result => { finishWorkspaceOpen(id, run, result && current()); return result; },
      error => { finishWorkspaceOpen(id, run, false); throw error; });
  },

  openWorkspaceNow: (id: string, current = projectWitness(), isSelected?: () => boolean) => suspendRowTrackingKeepingRows(async () => {
    if (!current()) return false;
    if (get().currentWorkspaceId === id && useTerminalStore.getState().sessions.some(s =>
      !s.background && !s.chatOwned && (!s.workspaceId || s.workspaceId === id))) {
      const rows = useOpenWorkspacesStore.getState();
      if (isSelected && !isSelected()) return true;
      rows.ensureWorkspaceRow(id, get().currentWorkspace?.name || 'SpaleSpace');
      const owner = useOpenWorkspacesStore.getState().entries.find(row => row.workspaceId === id && row.contents.includes('terminals'));
      if (owner) useOpenWorkspacesStore.getState().activate(owner.key);
      return true;
    }
    const toast = useToastStore.getState();
    const sourceRowKey = useOpenWorkspacesStore.getState().activeKey;
    const sourceDestination = useDestinationStore.getState().open;
    const stillSelected = isSelected ?? (() => useOpenWorkspacesStore.getState().activeKey === sourceRowKey
      && useDestinationStore.getState().open === sourceDestination);
    let floatingPanels: ProjectFloatingPanel[];
    try {
      floatingPanels = await dockProjectFloatingPanels();
    } catch (error) {
      if (current()) toast.addToast('error', error instanceof Error ? error.message : 'Could not return the detached panels. The workspace was kept open.');
      return false;
    }
    if (!current()) return false;
    identifyOutgoingWorkspace();
    const requestedRecovery = get().workspaceRecovery[id];
    const outgoingRecovery = captureOutgoingWorkspace(get(), floatingPanels);
    if (requestedRecovery && !outgoingRecovery[id]) outgoingRecovery[id] = requestedRecovery;
    set({ workspaceRecovery: outgoingRecovery });
    const prevWorkspace = get().currentWorkspace;
    const prevWorkspaceId = get().currentWorkspaceId;
    const previousFlags = { isDirty: get().isDirty, lastSaved: get().lastSaved };

    const data = await get().loadWorkspace(id);
    if (!current()) return false;
    if (!data) {
      if (refusedOpen !== id) toast.addToast('error', 'Could not open that workspace — it may have been deleted.');
      await get().loadWorkspaceList();
      return false;
    }

    const applier = get().workspaceApplier;
    if (!applier) {
      set({ currentWorkspace: prevWorkspace, currentWorkspaceId: prevWorkspaceId, ...previousFlags });
      console.error('[Workspace] No workspace applier registered');
      toast.addToast('error', `Could not restore workspace "${data.name}".`);
      return false;
    }

    const controller = new AbortController();
    openAborts.add(controller);
    const restorePrevious = async () => {
      if (!current()) return;
      set({ currentWorkspace: prevWorkspace, currentWorkspaceId: prevWorkspaceId, ...previousFlags });
      if (prevWorkspaceId && useTerminalStore.getState().sessions.some(s =>
        s.workspaceId === prevWorkspaceId && s.workspaceParked)) {
        const previous = get().workspaceRecovery[prevWorkspaceId] ?? prevWorkspace;
        if (previous) {
          try { await applier(previous, { signal: controller.signal, isCurrent: current, sourceWorkspaceId: id }); }
          catch (error) { console.warn('[Workspace] Could not restore the previous view', error); }
        }
      }
    };
    try {
      const applied = await applier(data, { signal: controller.signal, isCurrent: current, sourceWorkspaceId: prevWorkspaceId });
      if (!current()) return false;
      if (!applied) {
        await restorePrevious();
        return false;
      }
      if (closedWhileLoading(data.id)) return false;
      const foreground = stillSelected();
      useOpenWorkspacesStore.getState().ensureWorkspaceRow(data.id, data.name, foreground);
      if (foreground) {
        useDestinationStore.getState().close();
        const owner=useOpenWorkspacesStore.getState().entries.find(row=>row.workspaceId===data.id && row.contents.includes('terminals'));
        if(owner)useOpenWorkspacesStore.getState().activate(owner.key);
      }
      toast.addToast('success', `Opened workspace "${data.name}"`);
      await get().loadWorkspaceList();
      return true;
    } catch (e) {
      if (!current()) return false;
      await restorePrevious();
      if (!current()) return false;
      console.error('[Workspace] Failed to apply workspace:', e);
      toast.addToast('error', `Failed to open workspace "${data.name}".`);
      return false;
    } finally { openAborts.delete(controller); }
  }),

  openLastWorkspace: async () => {
    const current = projectWitness();
    if (!current()) return false;
    const last = await window.spalestudio.workspaceGetLast(activeProjectId());
    if (!current()) return false;
    if (!last) {
      useToastStore.getState().addToast('info', 'No saved workspace to reopen yet.');
      return false;
    }
    return get().openWorkspace(last.id);
  },

  loadWorkspaceList: async () => {
    const seq = ++listRequest;
    const current = projectWitness();
    if (!current()) return;
    try {
      const list = await window.spalestudio.workspaceList(activeProjectId());
      if (seq !== listRequest || !current()) return;
      set({ workspaceList: list });
    } catch (e) {
      console.error('[Workspace] Failed to load workspace list:', e);
    }
  },

  deleteWorkspace: async (id: string) => {
    try {
      const ok = await window.spalestudio.workspaceDelete(id);

      if (get().currentWorkspaceId === id) {
        set({ currentWorkspace: null, currentWorkspaceId: null, isDirty: false });
        try {
          const previous = await window.spalestudio.workspaceGetLast(activeProjectId());
          if (previous) await get().openWorkspace(previous.id);
        } catch { }
      }

      await get().loadWorkspaceList();
      return ok !== false;
    } catch (e) {
      console.error('[Workspace] Failed to delete workspace:', e);
      return false;
    }
  },

  markDirty: () => set({ isDirty: true }),

  markClean: () => set({ isDirty: false }),

  setOpenWorkspaceManager: (open: boolean) => set({ openWorkspaceManager: open }),

  setWorkspaceApplier: (fn) => set({ workspaceApplier: fn }),

  liveStateProvider: null,
  setLiveStateProvider: (fn) => set({ liveStateProvider: fn }),

  gatherLiveState: () => {
    const provider = get().liveStateProvider;
    if (provider) {
      try {
        return provider();
      } catch (e) {
        console.error('[Workspace] Live state provider failed:', e);
      }
    }
    return (get().currentWorkspace ?? {}) as Partial<WorkspaceData>;
  },
}));
