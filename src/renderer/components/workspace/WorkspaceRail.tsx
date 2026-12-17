import { beginSpaceLaunch, bindSpaceTerminal, finishSpaceLaunch, dismissSpaceLaunch, inOrderOf, updateSpaceCliPreparation, useSpaceLaunchStore } from '../../stores/space-launch-store';
import { loadSpaceSetupCatalog, saveSpaceSetupCatalog, spaceSetupStage, type SpaceSetupCatalog, type SpaceSetupDraft, type SpaceWizardDraft } from '../../lib/space-setup-drafts';
import React, { useRef, useCallback, useEffect, useMemo, useState } from 'react';
import { useDestinationStore } from '../../stores/destination-store';
import { useSettingsStore } from '../../stores/settings-store';
import { WorkspaceSetupWizard } from './WorkspaceSetupWizard';
import { WorkspaceEditor } from './WorkspaceEditor';
import { EDIT_WORKSPACE_EVENT, changeWorkspaceFolder, currentWorkspaceName, renameCurrentWorkspace } from './WorkspaceActions';
import { isCustomBucket, type CustomCommand } from './AgentAllocator';
import { FRESH_CUSTOM, seedFromLive } from './seed-shells';
import { sshComputer, sshComputers, useSshComputers } from '../../stores/ssh-computers-store';
import { SSH_PLAIN } from '../../lib/ssh-computers';
import { openSshSession } from '../../lib/ssh-open';
import { sshLaunchPending } from '../../lib/ssh-launch';
import { POWERSHELL_BUCKET, isPowerShell, pickPowerShell } from '../../lib/powershell';
import { detectShellsOnce } from '../../lib/detected-shells';
import { PLAIN_BUCKET, bucketOfShell, planSpaceEdit, type LiveShell } from '../../lib/space-edit-plan';
import { NEW_SPACE_ON_EVENT, computerOfShells, foldersOn, foldersUsedOn, rememberFolderOn, shellsThere } from '../../lib/space-on-computer';
import { createTerminalSession, createAgentSession, createCommandSession, properName, CliNotFoundError, CliInstallingError } from '../../lib/create-terminal-session';
import { agentUpdateFinished, agentUpdateUnderway } from '../../lib/resource-provider';
import { useDockStore } from '../../stores/dock-store';
import { useToastStore } from '../../stores/toast-store';
import { useTerminalStore, buildGridLayout } from '../../stores/terminal-store';
import { useCliCapsStore } from '../../stores/cli-caps-store';
import { spacePermissionFor, spacePermissionLaunch } from '../../lib/agent-launch-options';
import { rememberedSkipPermissions, rememberSkipPermissions, rememberedSpaceApproval, rememberSpaceApproval, type SpaceApproval } from '../../lib/skip-permissions-memory';
import { recentSpaceFolderChoices, rememberSpaceFolder } from '../../lib/recent-space-folders';
import { useEnhancedWorkspaceStore, captureWorkspaceProjectContext, freeSpaceName, spaceNameError, type WorkspaceApplyContext } from '../../stores/enhanced-workspace-store';
import { useFileExplorerStore } from '../../stores/file-explorer-store';
import { useGitStore } from '../../stores/git-store';
import { useProjectStore } from '../../stores/project-store';
import { AGENT_CMD, AGENT_CLIS, getAgentCli } from '../../../shared/agent-clis';
import type { CliPreparationProgress, TerminalSession } from '../../../shared/types';
import { pickFolder } from '../common/FolderPicker';
import { ensureMemoryMcp, MEMORY_MCP_CLIS, MEMORY_MCP_CUSTOM } from '../../lib/memory/capture';
import { pairController } from '../../lib/pair/controller';
import { CANCEL_SPACE_SETUP_EVENT, PARK_SPACE_SETUP_EVENT, OPEN_SPACE_SETUP_EVENT, SPACE_SETUP_REMOVED_EVENT, SPACE_SETUP_ROWS_RESTORED_EVENT, useSpaceStageStore } from '../../stores/space-stage-store';
import { stepStage } from '../../stores/stage-store';
import { SPACE_SETUP_STEPS } from '../../lib/workspace-wizard-steps';
import { rememberWorkspaceTypeReturn } from '../../lib/workspace-wizard-navigation';
import { useOpenWorkspacesStore, workAreaEmpty } from '../../stores/open-workspaces-store';
import { entityNameError, freeEntityName } from '../../../shared/entity-names';
import type { RecentWorkspace } from '../../../shared/types';

function spaceNameScope(list: readonly RecentWorkspace[] | undefined, projectId: string | null): readonly RecentWorkspace[] {
  return projectId ? list ?? [] : (list ?? []).filter(w => w.projectId == null);
}
import { pasteThenSubmit } from '../../lib/terminal-input';

type WizStep = 'start' | 'open' | 'layout' | 'agents';

type WizMode = 'create' | 'edit';

const setupCliName = (id: string): string => getAgentCli(id)?.name ?? id;
const CUSTOM_ID = '__custom__';

const commandOf = new Map<string, string>();

/** Terminals opened as PowerShell here: what tells them from plain ones where PowerShell is the default shell. */
const askedPowerShell = new Set<string>();

const liveSessions = (): TerminalSession[] =>
  useTerminalStore.getState().sessions.filter((s) => !s.background);

const sshOf = new Map<string, { computer: string; cli: string }>();

/** What a terminal on another computer was opened to run there, when it is no agent: a command, or its PowerShell. */
const ranThere = new Map<string, Pick<LiveShell, 'command' | 'powershell'>>();

function sshIdentity(s: TerminalSession): { computer: string; cli: string } | undefined {
  if (s.ssh?.computer) return { computer: s.ssh.computer, cli: s.ssh.cli || SSH_PLAIN };
  return sshLaunchPending(s.id) ? sshOf.get(s.id) : undefined;
}

function describeLive(sessions: TerminalSession[]): LiveShell[] {
  const plainIsPowerShell = isPowerShell(useSettingsStore.getState().settings.terminal.defaultShell);
  return sessions.filter((s) => !s.background).map((s) => {
    const ssh = sshIdentity(s);
    if (ssh) return { id: s.id, ssh, ...(ssh.cli === SSH_PLAIN ? ranThere.get(s.id) : {}) };
    if (s.type === 'agent') return { id: s.id, ...(s.cliId ? { cliId: s.cliId } : {}) };
    const command = sshOf.has(s.id) ? '' : commandOf.get(s.id)?.trim() ?? '';
    if (command) return { id: s.id, command };
    const powershell = askedPowerShell.has(s.id) || (!plainIsPowerShell && !sshOf.has(s.id) && isPowerShell(s.shell));
    return { id: s.id, ...(powershell ? { powershell } : {}) };
  });
}

const spaceProjectId = (): string | null => useProjectStore.getState().currentProject?.metadata.id ?? null;

const EditorShells: React.FC<{ children: (live: LiveShell[]) => React.ReactElement }> = ({ children }) => {
  const sessions = useTerminalStore((s) => s.sessions);
  const live = useMemo(() => describeLive(sessions), [sessions]);
  return children(live);
};

export const WorkspaceRail: React.FC = () => {
  const [wizardOpen, setWizardOpen] = useState(false);
  const [draftId, setDraftId] = useState<string | null>(null);
  const draftIdRef = useRef<string | null>(null);
  const catalog = useRef<SpaceSetupCatalog>({drafts:[],activeId:null});
  const catalogProject = useRef<string | null>(spaceProjectId());
  const [wizardParked, setWizardParked] = useState(false);
  const releaseSwarmReturn = useRef<(() => void) | null>(null);
  useEffect(() => {
    const clear = () => { releaseSwarmReturn.current?.(); releaseSwarmReturn.current = null; };
    window.addEventListener('spalestudio:open-swarm-builder', clear);
    return () => { clear(); window.removeEventListener('spalestudio:open-swarm-builder', clear); };
  }, []);
  const running = useRef(false);
  const savedOpenRequest = useRef<AbortController | null>(null);
  const savedOpenDraftId = useRef<string | null>(null);
  useEffect(() => () => savedOpenRequest.current?.abort(), []);
  const [launchProgress, setLaunchProgress] = useState<string | null>(null);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [withStart, setWithStart] = useState(false);
  const newTerminalKeys = useSettingsStore((s) => s.settings.shortcuts.find((b) => b.id === 'newTerminal')?.keys);
  const [mode, setMode] = useState<WizMode>('create');
  const [compact, setCompact] = useState(false);
  const [step, setStep] = useState<WizStep>('layout');
  const [folder, setFolder] = useState('');
  const [name, setName] = useState('');
  const savedSpaces = useEnhancedWorkspaceStore((s) => s.workspaceList);
  const [layout, setLayout] = useState(4);
  const [allocation, setAllocation] = useState<Record<string, number>>({});
  const [customCommands, setCustomCommands] = useState<CustomCommand[]>(FRESH_CUSTOM);
  const [isSwarm, setIsSwarm] = useState(false);
  const [swarmGoal, setSwarmGoal] = useState('');
  const [pairShape, setPairShape] = useState<{ mainIndex: number; reviewerIndex: number } | null>(null);
  const [skipPermissions, setSkipPermissions] = useState(() => rememberedSkipPermissions('space'));
  const chooseSkipPermissions = useCallback((on: boolean) => { rememberSkipPermissions('space', on); setSkipPermissions(on); }, []);
  const [approval, setApproval] = useState<SpaceApproval>(() => rememberedSpaceApproval());
  const chooseApproval = useCallback((value: SpaceApproval) => { rememberSpaceApproval(value); setApproval(value); }, []);
  const [agentView, setAgentView] = useState<'terminal' | 'chat'>('terminal');
  const [computerId, setComputerId] = useState<string | null>(null);
  const savedComputers = useSshComputers();
  const there = computerId ? savedComputers.find((one) => one.id === computerId) ?? null : null;
  const [recentFolders, setRecentFolders] = useState<string[]>([]);
  const [presets, setPresets] = useState<Array<{ id: string; name: string; terminals: number }>>([]);

  const activeRowKey = useOpenWorkspacesStore((state) => state.activeKey);
  const wizardPlacement = useRef({ rowKey: activeRowKey, projectId: spaceProjectId() });
  const wizardState = useRef({ open: wizardOpen, parked: wizardParked, mode, isSwarm, step });
  wizardState.current = { open: wizardOpen, parked: wizardParked, mode, isSwarm, step };
  const draftSnapshot = useRef<{id:string|null;value:SpaceWizardDraft}>({id:null,value:null!});
  draftSnapshot.current = {id:draftId,value:{parked:wizardParked,withStart,step,folder,name,layout,allocation,customCommands,isSwarm,swarmGoal,pairShape,skipPermissions,approval,agentView,computer:computerId}};
  const bringWizardForward = useCallback(() => {
    const id=draftIdRef.current;
    const saved=catalog.current.drafts.find(d=>d.id===id);
    if(saved)useOpenWorkspacesStore.getState().ensureSpaceSetupRow(saved.id,saved.value.name || (saved.value.step === 'start' ? 'Create workspace' : ''),true);
    wizardPlacement.current = { rowKey: useOpenWorkspacesStore.getState().activeKey, projectId: spaceProjectId() };
    setWizardParked(false);
    useDestinationStore.getState().close();
  }, []);
  const resumeDraftRef = useRef<(id:string)=>boolean>(()=>false);
  const resumeParkedDraft = useCallback((target:'space'|'type') => {
    // One being made for another computer is gone back to from that computer, not from here.
    const saved=catalog.current.drafts.find(d=>d.id===draftIdRef.current&&!d.value.computer) ?? catalog.current.drafts.filter(d=>!d.value.computer).at(-1);
    if(!saved || !saved.value.parked || (target==='space'&&saved.value.isSwarm))return false;
    if(target==='space'&&saved.value.step==='start')saved.value={...saved.value,step:'open'};
    return resumeDraftRef.current(saved.id);
  },[]);
  useEffect(() => {
    if (wizardOpen && !wizardParked && !running.current
      && activeRowKey !== wizardPlacement.current.rowKey) setWizardParked(true);
  }, [activeRowKey, wizardOpen, wizardParked]);
  const wizardVisible = wizardOpen && !wizardParked;

  const loadWizardLists = useCallback(async (current: string) => {
    try {
      setRecentFolders(await recentSpaceFolderChoices(current));
    } catch { setRecentFolders([]); }

    try {
      const projectId = useProjectStore.getState().currentProject?.metadata.id ?? null;
      setPresets(await window.spalestudio.workspacePresets?.(projectId) ?? []);
    } catch { setPresets([]); }
  }, []);

  const catalogSaveFailed=useRef(false);
  const publishCatalog = useCallback(() => {
    const saved=saveSpaceSetupCatalog(catalogProject.current,catalog.current);
    if(!saved && !catalogSaveFailed.current)useToastStore.getState().addToast('error','Space setup could not be saved. Keep this window open to preserve your changes.');
    catalogSaveFailed.current=!saved;
    useSpaceStageStore.getState().setDrafts(catalog.current.drafts.map(draft=>spaceSetupStage(draft,setupCliName)));
  },[]);
  const stashCurrent = useCallback((parked=true) => {
    const id=draftIdRef.current;
    const record=catalog.current.drafts.find(d=>d.id===id);
    if(record) {
      if(draftSnapshot.current.id===id)record.value={...draftSnapshot.current.value,parked};
      else record.value={...record.value,parked};
    }
    if(parked)catalog.current.activeId=null;
    publishCatalog();
  },[publishCatalog]);
  const parkWizard = useCallback(() => {
    if(running.current)return;
    stashCurrent(true);
    wizardState.current={...wizardState.current,parked:true};
    setWizardParked(true);
    useSpaceStageStore.getState().setStage(null);
  },[stashCurrent]);
  const hydrateDraft = useCallback((record:SpaceSetupDraft,parked=false) => {
    const d=record.value;
    draftIdRef.current=record.id;setDraftId(record.id);
    setMode('create');setCompact(false);setWithStart(d.withStart);setStep(d.step);setFolder(d.folder);setName(d.name);setLayout(d.layout);
    setAllocation(d.allocation);setCustomCommands(d.customCommands.length?d.customCommands:FRESH_CUSTOM());
    setIsSwarm(d.isSwarm);setSwarmGoal(d.swarmGoal);setPairShape(d.pairShape);setSkipPermissions(d.skipPermissions===true);setApproval(d.approval==='edits'||d.approval==='auto'?d.approval:'ask');setAgentView(d.agentView==='chat'?'chat':'terminal');setComputerId(d.computer??null);setLaunchError(null);
    wizardState.current={open:true,parked,mode:'create',isSwarm:d.isSwarm,step:d.step};
    useOpenWorkspacesStore.getState().ensureSpaceSetupRow(record.id,d.name || (d.step === 'start' ? 'Create workspace' : ''),!parked);
    wizardPlacement.current={rowKey:useOpenWorkspacesStore.getState().activeKey,projectId:catalogProject.current};
    setWizardOpen(true);setWizardParked(parked);
    if(!parked){useDestinationStore.getState().close();useSpaceStageStore.getState().setStage(spaceSetupStage(record,setupCliName));}
    else useSpaceStageStore.getState().setStage(null);
    void loadWizardLists(d.folder);
  },[loadWizardLists]);
  const resumeDraft = useCallback((id:string) => {
    if(running.current || catalogProject.current!==spaceProjectId())return false;
    stashCurrent(true);
    const record=catalog.current.drafts.find(d=>d.id===id);
    if(!record)return false;
    record.value={...record.value,parked:false};catalog.current.activeId=id;
    hydrateDraft(record);publishCatalog();return true;
  },[stashCurrent,hydrateDraft,publishCatalog]);
  resumeDraftRef.current=resumeDraft;
  const newDraft = useCallback((patch:Partial<SpaceWizardDraft>={}) => {
    stashCurrent(true);
    releaseSwarmReturn.current?.();releaseSwarmReturn.current=null;
    const id=crypto.randomUUID();
    const record:SpaceSetupDraft={id,value:{parked:false,withStart:false,step:'open',folder:useFileExplorerStore.getState().rootPath||'',
      name:'',layout:4,allocation:{},customCommands:FRESH_CUSTOM(),isSwarm:false,swarmGoal:'',pairShape:null,skipPermissions:rememberedSkipPermissions('space'),approval:rememberedSpaceApproval(),agentView:'terminal',...patch}};
    catalog.current.drafts.push(record);catalog.current.activeId=id;
    hydrateDraft(record);publishCatalog();return id;
  },[stashCurrent,hydrateDraft,publishCatalog]);
  const forgetDraft = useCallback((id:string) => {
    catalog.current.drafts=catalog.current.drafts.filter(d=>d.id!==id);
    if(catalog.current.activeId===id)catalog.current.activeId=null;
    if(draftIdRef.current===id){draftIdRef.current=null;setDraftId(null);setWizardOpen(false);useSpaceStageStore.getState().setStage(null);}
    publishCatalog();
  },[publishCatalog]);

  useEffect(() => {
    const resetWizard = () => {
      bringWizardForward();
      releaseSwarmReturn.current?.(); releaseSwarmReturn.current = null;
      setLaunchError(null);
      setIsSwarm(false);
      setSwarmGoal('');
      setName('');
      setAllocation({});
      setCustomCommands(FRESH_CUSTOM());
      setPairShape(null);
      setWithStart(false);
      setComputerId(null);
    };

    const openNew = (event: Event) => {
      const fresh=(event as CustomEvent<{fresh?:boolean}>).detail?.fresh===true;
      if(running.current||(!fresh&&resumeParkedDraft('space')))return;
      newDraft();
    };

    const openOn = (event: Event) => {
      const id = (event as CustomEvent<{ computerId?: string }>).detail?.computerId;
      if (running.current || !id || !sshComputer(id)) return;
      const begun = catalog.current.drafts.find(draft => draft.value.computer === id);
      if (begun) resumeDraftRef.current(begun.id);
      else newDraft({ computer: id, step: 'agents', folder: foldersUsedOn(id)[0] ?? '' });
    };

    const openEdit = (asEditor: boolean) => {
      if (running.current) return;
      stashCurrent(true);draftIdRef.current=null;setDraftId(null);
      resetWizard();
      const shells = liveSessions();
      const all = describeLive(shells);
      const on = asEditor ? computerOfShells(all) : null;
      const elsewhere = on && sshComputer(on) ? on : null;
      const live = elsewhere ? shellsThere(elsewhere, all) : all;
      setComputerId(elsewhere);
      const seeded = seedFromLive(live);
      setCustomCommands(seeded.rows);
      const root = elsewhere ? shells.find((s) => s.ssh?.folder)?.ssh?.folder ?? '' : useFileExplorerStore.getState().rootPath || '';
      setMode('edit');
      setCompact(asEditor);
      setStep('agents');
      setFolder(root);
      setLayout(Math.max(1, live.length || 4));
      setAllocation(seeded.allocation);
      if (asEditor) setName(currentWorkspaceName());
      setWizardOpen(true);
      if (!elsewhere) void loadWizardLists(root);
    };
    const openAgents = () => openEdit(false);
    const openEditor = () => openEdit(true);

    const openSwarm = () => { if(!running.current)newDraft({isSwarm:true,step:'agents'}); };
    const openNewAgents = () => { if(!running.current)newDraft({withStart:true,step:'start'}); };

    window.addEventListener('spalestudio:new-workspace', openNew);
    window.addEventListener(NEW_SPACE_ON_EVENT, openOn);
    window.addEventListener('spalestudio:new-workspace-agents', openNewAgents);
    window.addEventListener('spalestudio:new-swarm', openSwarm);
    window.addEventListener('spalestudio:configure-agents', openAgents);
    window.addEventListener(EDIT_WORKSPACE_EVENT, openEditor);
    return () => {
      window.removeEventListener(EDIT_WORKSPACE_EVENT, openEditor);
      window.removeEventListener('spalestudio:new-workspace', openNew);
      window.removeEventListener(NEW_SPACE_ON_EVENT, openOn);
      window.removeEventListener('spalestudio:new-workspace-agents', openNewAgents);
      window.removeEventListener('spalestudio:new-swarm', openSwarm);
      window.removeEventListener('spalestudio:configure-agents', openAgents);
    };
  }, []);

  const liveProjectId = useProjectStore((s) => s.currentProject?.metadata.id ?? null);
  const returnProject = useRef(liveProjectId);
  useEffect(() => {
    if (returnProject.current === liveProjectId) return;
    returnProject.current = liveProjectId;
    releaseSwarmReturn.current?.(); releaseSwarmReturn.current = null;
  }, [liveProjectId]);
  const restoreOwnedDrafts=useCallback(()=>{
    const owners=new Set(useOpenWorkspacesStore.getState().entries.flatMap(row=>row.spaceDraftId?[row.spaceDraftId]:[]));
    catalog.current=loadSpaceSetupCatalog(catalogProject.current);
    catalog.current={drafts:catalog.current.drafts.filter(d=>owners.has(d.id)),activeId:catalog.current.activeId&&owners.has(catalog.current.activeId)?catalog.current.activeId:null};
    draftIdRef.current=null;setDraftId(null);setWizardOpen(false);setWizardParked(true);
    useSpaceStageStore.getState().setDrafts(catalog.current.drafts.map(draft=>spaceSetupStage(draft,setupCliName)));
    const selected=catalog.current.drafts.find(d=>d.id===catalog.current.activeId) ?? catalog.current.drafts.at(-1);
    if(selected)hydrateDraft(selected,selected.id!==catalog.current.activeId||!!selected.value.parked);
    else useSpaceStageStore.getState().setStage(null);
  },[hydrateDraft]);
  useEffect(()=>{
    const restored=(event:Event)=>{if((event as CustomEvent<{projectId:string|null}>).detail?.projectId===spaceProjectId()){catalogProject.current=spaceProjectId();restoreOwnedDrafts();}};
    window.addEventListener(SPACE_SETUP_ROWS_RESTORED_EVENT,restored);
    return()=>window.removeEventListener(SPACE_SETUP_ROWS_RESTORED_EVENT,restored);
  },[restoreOwnedDrafts]);
  const restoredFor = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if(restoredFor.current===liveProjectId)return;
    if(restoredFor.current!==undefined)stashCurrent(true);
    restoredFor.current=liveProjectId;catalogProject.current=liveProjectId;
    restoreOwnedDrafts();
  },[liveProjectId]);

  useEffect(() => {
    if(!draftId || draftId!==draftIdRef.current || catalogProject.current!==liveProjectId)return;
    if(!wizardOpen){if(!running.current)forgetDraft(draftId);return;}
    if(mode!=='create')return;
    const save=()=>{
      if (savedOpenDraftId.current === draftId || draftIdRef.current !== draftId) return;
      const record=catalog.current.drafts.find(d=>d.id===draftId);
      if(!record)return;
      record.value={parked:wizardParked,withStart,step,folder,name,layout,allocation,customCommands,isSwarm,swarmGoal,pairShape,skipPermissions,approval,agentView,computer:computerId};
      catalog.current.activeId=wizardParked?null:draftId;
      useOpenWorkspacesStore.getState().ensureSpaceSetupRow(draftId,name || (step === 'start' ? 'Create workspace' : ''),false);
      publishCatalog();
    };
    if(wizardParked){save();return;}
    const timer=setTimeout(save,250);return()=>clearTimeout(timer);
  },[draftId,wizardOpen,wizardParked,mode,withStart,step,folder,name,layout,allocation,customCommands,isSwarm,swarmGoal,pairShape,skipPermissions,approval,agentView,computerId,launchProgress,liveProjectId]);

  useEffect(() => {
    const set = useSpaceStageStore.getState().setStage;
    if (!wizardVisible) { set(null); return undefined; }
    const total = mode === 'create' ? SPACE_SETUP_STEPS.length : SPACE_SETUP_STEPS.length - 1;
    const label =
      mode === 'edit' && compact ? 'Editing'
        : step === 'start' ? 'Choosing workspace type'
        : step === 'open' ? stepStage('Start', 1, total)
          : step === 'layout' ? stepStage('Layout', mode === 'create' ? 2 : 1, total)
            : stepStage('Agents', total, total);
    set({
      ...(mode==='create' && draftId ? {draftId} : {}),
      name: mode === 'edit' ? null : name,
      step: label,
      mode,
      workspaceId: mode === 'edit' ? useEnhancedWorkspaceStore.getState().currentWorkspaceId : null,
    });
    return () => { useSpaceStageStore.getState().setStage(null); };
  }, [wizardVisible, mode, compact, step, name, withStart, draftId]);

  const cancelWizard = useCallback(async ():Promise<boolean> => {
    if(running.current)return false;
    const id=draftIdRef.current;
    if(id){if(!await useOpenWorkspacesStore.getState().cancelSpaceSetupRow(id))return false;forgetDraft(id);}
    else setWizardOpen(false);
    if(workAreaEmpty()&&useDestinationStore.getState().open===null)useDestinationStore.getState().land();
    return true;
  },[forgetDraft]);

  const openSavedSpace = useCallback(async (workspaceId: string): Promise<void> => {
    if (running.current || savedOpenRequest.current) return;
    const sourceDraftId = draftIdRef.current;
    const sourceRow = useOpenWorkspacesStore.getState().entries.find(row => row.spaceDraftId === sourceDraftId);
    if (!sourceDraftId || !sourceRow || useOpenWorkspacesStore.getState().activeKey !== sourceRow.key) return;
    const context = captureWorkspaceProjectContext();
    if (!context.isCurrent()) return;
    const request = new AbortController();
    savedOpenRequest.current = request;
    savedOpenDraftId.current = sourceDraftId;
    parkWizard();
    const name = useEnhancedWorkspaceStore.getState().workspaceList.find(row => row.id === workspaceId)?.name || 'SpaleSpace';
    const opening = useOpenWorkspacesStore.getState().beginSavedSpaceOpen(sourceDraftId, workspaceId, name);
    if (!opening) { savedOpenRequest.current = null; savedOpenDraftId.current = null; return; }
    useDestinationStore.getState().close();
    const loadingToken = useSpaceLaunchStore.getState().launch?.workspaceId === workspaceId ? undefined : beginSpaceLaunch({
      workspaceId, ownerRowKey: opening.rowKey, projectId: catalogProject.current, name, rows: [],
    });
    let moved = false;
    let lastRowKey: string | null = opening.rowKey;
    const destination = useDestinationStore.getState().open;
    const releaseRows = useOpenWorkspacesStore.subscribe(state => {
      if (state.activeKey === lastRowKey) return;
      lastRowKey = state.activeKey;
      if (state.activeKey !== opening.rowKey) moved = true;
    });
    const releaseDestination = useDestinationStore.subscribe(state => { if (state.open !== destination) moved = true; });
    const current = () => !request.signal.aborted && context.isCurrent() && catalogProject.current === spaceProjectId();
    const showFailure = () => {
      if (!current() || moved || draftIdRef.current !== sourceDraftId
        || !useOpenWorkspacesStore.getState().entries.some(row => row.key === sourceRow.key && row.spaceDraftId === sourceDraftId)) return;
      bringWizardForward();
      setWizardOpen(true);
      useToastStore.getState().addToast('error', 'Could not open that Space. Your setup was kept; try again.');
    };
    let settled = false;
    try {
      const opened = await useEnhancedWorkspaceStore.getState().openWorkspace(workspaceId);
      if (!current()) return;
      const owned = useOpenWorkspacesStore.getState().finishSavedSpaceOpen(opening, opened);
      settled = true;
      if (!opened) { showFailure(); return; }
      if (owned && opening.cold) forgetDraft(sourceDraftId);
    } catch {
      if (current()) { useOpenWorkspacesStore.getState().finishSavedSpaceOpen(opening, false); settled = true; showFailure(); }
    } finally {
      if (!settled) useOpenWorkspacesStore.getState().finishSavedSpaceOpen(opening, false);
      if (loadingToken !== undefined) dismissSpaceLaunch(loadingToken);
      releaseRows(); releaseDestination();
      if (savedOpenRequest.current === request) savedOpenRequest.current = null;
      if (savedOpenDraftId.current === sourceDraftId) savedOpenDraftId.current = null;
    }
  }, [parkWizard, bringWizardForward, forgetDraft]);

  useEffect(() => {
    const cancel=(event:Event)=>{
      if(running.current)return;
      const id=(event as CustomEvent<{draftId?:string}>).detail?.draftId;
      if(id && id!==draftIdRef.current)void useOpenWorkspacesStore.getState().cancelSpaceSetupRow(id).then(ok=>{if(ok)forgetDraft(id);});
      else void cancelWizard();
    };
    const open=(event:Event)=>{const id=(event as CustomEvent<{draftId?:string}>).detail?.draftId;if(id)resumeDraft(id);};
    const removed=(event:Event)=>{const id=(event as CustomEvent<{draftId?:string}>).detail?.draftId;if(id)forgetDraft(id);};
    window.addEventListener(CANCEL_SPACE_SETUP_EVENT,cancel);window.addEventListener(PARK_SPACE_SETUP_EVENT,parkWizard);
    window.addEventListener(OPEN_SPACE_SETUP_EVENT,open);window.addEventListener(SPACE_SETUP_REMOVED_EVENT,removed);
    return()=>{window.removeEventListener(CANCEL_SPACE_SETUP_EVENT,cancel);window.removeEventListener(PARK_SPACE_SETUP_EVENT,parkWizard);
      window.removeEventListener(OPEN_SPACE_SETUP_EVENT,open);window.removeEventListener(SPACE_SETUP_REMOVED_EVENT,removed);};
  },[cancelWizard,parkWizard,resumeDraft,forgetDraft]);

  useEffect(() => {
    if (!wizardVisible) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !running.current && !e.defaultPrevented) cancelWizard(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [wizardVisible]);

  /** One shell of a SpaleSpace on another computer: that computer's agent, its PowerShell, a command typed there, or a plain terminal. */
  const spawnThere = useCallback(async (bucket: string | null, signal?: AbortSignal) => {
    const computer = sshComputer(computerId ?? undefined);
    if (!computer) throw new Error('That computer is not saved here any more.');
    const cli = bucket && AGENT_CMD[bucket] ? bucket : SSH_PLAIN;
    const command = bucket && isCustomBucket(bucket) ? customCommands.find((c) => c.id === bucket)?.command.trim() ?? '' : '';
    const run = bucket === POWERSHELL_BUCKET ? 'powershell' : command;
    const session = await openSshSession(computer, cli, { signal, name: properName(null) }, true,
      skipPermissions ? 'skip' : approval, undefined, { ...(folder ? { folder } : {}), ...(run ? { run } : {}) });
    sshOf.set(session.id, { computer: computer.id, cli });
    if (bucket === POWERSHELL_BUCKET) ranThere.set(session.id, { powershell: true });
    else if (command) ranThere.set(session.id, { command });
    if (cli !== SSH_PLAIN && agentView === 'chat') {
      session.guiMode = true;
      useTerminalStore.getState().setGuiMode(session.id, true);
    }
    return session;
  }, [computerId, folder, customCommands, skipPermissions, approval, agentView]);

  const spawn = useCallback(async (bucket: string, cwd: string | undefined, signal?: AbortSignal, onPreparationProgress?: (progress: CliPreparationProgress) => void) => {
    if (isCustomBucket(bucket)) {
      const row = customCommands.find((c) => c.id === bucket);
      const command = row?.command.trim() ?? '';
      const computer = row?.ssh ? sshComputer(row.ssh.computer) : undefined;
      if (row?.ssh && computer && command) {
        const session = await openSshSession(computer, row.ssh.cli, { cwd, signal, onPreparationProgress }, true, skipPermissions ? 'skip' : approval);
        commandOf.set(session.id, command);
        sshOf.set(session.id, { computer: computer.id, cli: row.ssh.cli });
        return session;
      }
      if (cwd) await ensureMemoryMcp(cwd, MEMORY_MCP_CUSTOM);
      const session = command
        ? await createCommandSession({ cwd, name: command.slice(0, 32), command, resourceProvider: 'unknown', signal, onPreparationProgress }, true)
        : await createTerminalSession({ cwd, signal }, true);
      if (command) commandOf.set(session.id, command);
      return session;
    }
    if (bucket === POWERSHELL_BUCKET) {
      const shell = pickPowerShell(await detectShellsOnce());
      if (!shell) throw new Error('PowerShell was not found on this computer.');
      const session = await createTerminalSession({ cwd, signal, shell: shell.path }, true);
      askedPowerShell.add(session.id);
      return session;
    }
    const cli = bucket === CUSTOM_ID ? undefined : AGENT_CMD[bucket];
    if (!cli) return createTerminalSession({ cwd, signal }, true);
    const level = spacePermissionFor(bucket, skipPermissions ? 'skip' : approval, useCliCapsStore.getState().caps[bucket]?.permissionModes);
    const flags = spacePermissionLaunch(bucket, level);
    const session = await createAgentSession({ cwd, cli, signal, onPreparationProgress,
      ...(flags ? { launchArgs: flags.args, env: flags.env } : {}) }, true);
    if (level !== 'ask') {
      const patch = level === 'skip' ? { autoAccept: true } : { permission: level };
      Object.assign(session, patch);
      useTerminalStore.setState((s) => ({ sessions: s.sessions.map((x) => (x.id === session.id ? { ...x, ...patch } : x)) }));
    }
    if (agentView === 'chat') {
      session.guiMode = true;
      useTerminalStore.getState().setGuiMode(session.id, true);
    }
    return session;
  }, [customCommands, skipPermissions, approval, agentView]);

  const ensureMemoryFor = async (buckets: string[], cwd: string | undefined): Promise<void> => {
    if (!cwd) return;
    const named = [...new Set(buckets)].filter((b) => MEMORY_MCP_CLIS.includes(b));
    const clis = buckets.some((b) => isCustomBucket(b)) ? [...new Set([...named, MEMORY_MCP_CUSTOM])] : named;
    if (clis.length === 0) return;
    await Promise.all(clis.map((c) => ensureMemoryMcp(cwd, c)));
  };

  const reveal = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const wanted = new Set(ids);
    useTerminalStore.setState((s) => {
      const sessions = s.sessions.map((x) => (wanted.has(x.id) ? { ...x, background: false } : x));
      const visible = sessions.filter((x) => !x.background).map((x) => x.id);
      return {
        sessions,
        activeId: ids[0] ?? s.activeId,
        layout: visible.length ? buildGridLayout(visible) : s.layout,
      };
    });
    retile();
  }, []);

  /** The terminals that had to wait, shown in the places their tiles have kept, with nothing else moved or left. */
  const revealInPlace = (slots: readonly (string | null)[]) => useTerminalStore.setState((s) => {
    const sessions = inOrderOf(s.sessions.map((x) => (slots.includes(x.id) ? { ...x, background: false } : x)), slots, (x) => x.id);
    const visible = sessions.filter((x) => !x.background).map((x) => x.id);
    return { sessions, layout: visible.length ? buildGridLayout(visible) : s.layout };
  });

  const failureMessage = (err: unknown): string => {
    if (err instanceof CliInstallingError) return err.cli + ' is being installed. Wait for installation to finish.';
    if (err instanceof CliNotFoundError) return (getAgentCli(err.cli)?.name || err.cli) + ' was not found. ' + err.detail;
    if (err instanceof Error && err.name === 'AbortError') return 'Launch cancelled. The workspace changed.';
    return err instanceof Error ? err.message : String(err);
  };

  const sortForGrid = (sessions: TerminalSession[]): TerminalSession[] => {
    const rank = new Map(AGENT_CLIS.map((a, i) => [a.id, i]));
    return [...sessions].sort((a, b) => {
      const ra = a.type === 'agent' ? (rank.get(a.cliId ?? '') ?? 900) : 1000;
      const rb = b.type === 'agent' ? (rank.get(b.cliId ?? '') ?? 900) : 1000;
      return ra - rb;
    });
  };

  const retile = () => {
    const ordered = sortForGrid(liveSessions());
    if (ordered.length === 0) return;

    useTerminalStore.setState((s) => {
      const rank = new Map(ordered.map((x, i) => [x.id, i]));
      const fg = s.sessions
        .filter((x) => !x.background)
        .sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
      let i = 0;
      const sessions = s.sessions.map((x) => (x.background ? x : fg[i++]));
      const visible = sessions.filter((x) => !x.background).map((x) => x.id);
      return { sessions, layout: visible.length ? buildGridLayout(visible) : s.layout };
    });

    useDockStore.getState().arrangeTerminalGrid(
      ordered.map((s) => ({
        sessionId: s.id,
        name: s.name,
        isAgent: s.type === 'agent',
        avatar: s.agentAvatar,
      })),
    );
  };

  const seedGoal = async (sessionIds: string[], goal: string): Promise<void> => {
    const text = goal.trim();
    if (!text || sessionIds.length === 0) return;
    await new Promise((r) => setTimeout(r, 2500));
    const seeded: Promise<void>[] = [];
    for (const id of sessionIds) {
      seeded.push(pasteThenSubmit(id, text).catch((err) => {
        console.warn('[swarm] could not hand the goal to', id, err);
      }));
      await new Promise((r) => setTimeout(r, 180));
    }
    await Promise.all(seeded);
  };

  const armPairLink = async (created: string[]): Promise<void> => {
    if (!pairShape || !folder) return;
    const main = created[pairShape.mainIndex];
    const reviewer = created[pairShape.reviewerIndex];
    if (!main || !reviewer || main === reviewer) return;
    const workspaceId = useEnhancedWorkspaceStore.getState().currentWorkspaceId ?? 'default';
    const r = await pairController.armPair({
      workspaceId, mainSessionId: main, reviewerSessionId: reviewer, cwd: folder,
    });
    if (!r.ok) useToastStore.getState().addToast('info', r.error ?? 'The pair was not linked.');
  };

  const launchNew = async (withAgents: boolean): Promise<void> => {
    await useEnhancedWorkspaceStore.getState().createWorkspace(context => createNewGrid(withAgents, context));
  };

  const createNewGrid = async (withAgents: boolean, context: WorkspaceApplyContext): Promise<void> => {
    const assertCurrent = () => {
      if (!context.isCurrent() || context.signal.aborted) throw new DOMException('Workspace changed', 'AbortError');
    };
    assertCurrent();
    const signal = context.signal;
    const total = Math.max(1, layout);
    const on = sshComputer(computerId ?? undefined);
    const cwd = on ? undefined : folder || undefined;
    let made = 0;

    console.log(
      `[workspace] launch grid=${total} agents=${withAgents ? 'on' : 'off'} allocation=`,
      JSON.stringify(allocation),
    );

    const requestedBuckets = withAgents ? Object.entries(allocation).flatMap(([bucket, count]) => Array.from({ length: Math.max(0, Math.min(count, total)) }, () => bucket)).slice(0, total) : [];
    const launchRows = Array.from({ length: total }, (_, index) => {
      const bucket = requestedBuckets[index];
      const agent = bucket ? getAgentCli(bucket) : undefined;
      const row = bucket && isCustomBucket(bucket) ? customCommands.find(item => item.id === bucket) : undefined;
      const command = row?.command.trim();
      const remote = row?.ssh && row.ssh.cli !== SSH_PLAIN ? getAgentCli(row.ssh.cli) : undefined;
      const where = row?.ssh ? sshComputer(row.ssh.computer)?.name : undefined;
      return { key: String(index), name: agent?.name || remote?.name || where || command?.slice(0, 32) || (bucket === POWERSHELL_BUCKET ? 'PowerShell' : `Terminal ${index + 1}`), ...(agent || remote ? { cliId: (agent ?? remote)!.id } : {}) };
    });
    const launchToken = beginSpaceLaunch({ workspaceId: useEnhancedWorkspaceStore.getState().currentWorkspaceId,
      ownerRowKey: useOpenWorkspacesStore.getState().entries.find(row => row.spaceDraftId === draftIdRef.current)?.key ?? null,
      projectId: spaceProjectId(), name: name.trim() || 'SpaleSpace', ...(on ? { computer: on.id } : {}),
      rows: launchRows });
    setWizardOpen(false);
    const slots: (string | null)[] = launchRows.map(() => null);
    const openedIds = () => slots.filter((id): id is string => !!id);
    let shown = false;
    const launchDraftId=draftIdRef.current;
    const opened = (slot: number, session: TerminalSession) => {
      if(made===0 && launchDraftId)useOpenWorkspacesStore.getState().completeSpaceSetupRow(launchDraftId);
      bindSpaceTerminal(launchToken, String(slot), session);
      slots[slot] = session.id;
      made++;
    };
    try {
    try {
      if (withAgents && !on) {
        setLaunchProgress('Preparing agent memory…');
        await ensureMemoryFor(
          Object.entries(allocation).filter(([, n]) => n > 0).map(([bucket]) => bucket),
          cwd,
        );
        assertCurrent();
      }
      const filled = total - requestedBuckets.length;
      if (withAgents && filled > 0) {
        console.log(`[workspace] ${filled} slot(s) had no agent assigned — opening plain terminals`);
      }
      // An agent whose CLI is being updated opens last: an update takes minutes, and the other terminals do not need it.
      const queue = launchRows.map((_, slot) => slot);
      const waiting = new Set<number>();
      for (let slot = queue.shift(); slot !== undefined; slot = queue.shift()) {
        const bucket = requestedBuckets[slot];
        const row = slot;
        const progress = (value: CliPreparationProgress) => {
          if (context.isCurrent() && !signal.aborted) updateSpaceCliPreparation(launchToken, value, String(row));
        };
        const cli = !on && bucket && !isCustomBucket(bucket) ? AGENT_CMD[bucket] : undefined;
        if (cli && waiting.has(slot)) {
          if (!shown) { shown = true; reveal(openedIds()); }
          await agentUpdateFinished(cli, progress); assertCurrent();
        } else if (cli && await agentUpdateUnderway(cli, progress)) {
          assertCurrent();
          waiting.add(slot); queue.push(slot);
          continue;
        }
        assertCurrent();
        setLaunchProgress(`Opening shell ${made + 1} of ${total}…`);
        opened(slot, await (on ? spawnThere(bucket ?? null, signal) : bucket ? spawn(bucket, cwd, signal, progress) : createTerminalSession({ cwd, signal }, true))); assertCurrent();
      }
    } catch (err) {
      if (!context.isCurrent() || signal.aborted) throw err;
      if (made > 0) {
        setWizardOpen(false);
        throw new Error(made + ' of ' + total + ' shells opened. ' + failureMessage(err));
      }
      dismissSpaceLaunch(launchToken);
      setWizardOpen(true);
      throw err;
    } finally {
      if (context.isCurrent() && !signal.aborted) { if (shown) revealInPlace(slots); else reveal(openedIds()); }
    }

    assertCurrent();
    if (withAgents && isSwarm && swarmGoal.trim()) {
      void seedGoal(openedIds(), swarmGoal);
    }

    if (folder && !on) {
      useFileExplorerStore.getState().setRootPath(folder);
      useGitStore.getState().setRepoPath(folder);
    }
    retile();
    setWizardOpen(false);

    const ws = useEnhancedWorkspaceStore.getState();
    const scope = spaceNameScope(ws.workspaceList, spaceProjectId());
    const finalName = name.trim() || freeEntityName(scope, 'SpaleSpace', null, 'SpaleSpace');

    setLaunchProgress('Saving workspace…');
    const previousId = ws.currentWorkspaceId;
    await ws.saveWorkspaceAs(finalName, () => ws.gatherLiveState());
    assertCurrent();
    if (useEnhancedWorkspaceStore.getState().currentWorkspaceId === previousId) {
      throw new Error(entityNameError('space', spaceNameScope(useEnhancedWorkspaceStore.getState().workspaceList, spaceProjectId()), finalName)
        ?? 'Shells opened, but the workspace could not be saved.');
    }
    useToastStore.getState().addToast('success', `Created workspace "${finalName}".`);
    if (on) rememberFolderOn(on.id, folder); else if (folder) rememberSpaceFolder(folder);
    finishSpaceLaunch(launchToken, useEnhancedWorkspaceStore.getState().currentWorkspaceId);
    if (withAgents) await armPairLink(openedIds());
    } finally {
      if (context.isCurrent() && !signal.aborted) finishSpaceLaunch(launchToken, useEnhancedWorkspaceStore.getState().currentWorkspaceId);
      else dismissSpaceLaunch(launchToken);
    }
  };

  const applyEdit = async (): Promise<void> => {
    const total = Math.max(1, layout);
    const cwd = useFileExplorerStore.getState().rootPath || undefined;
    const on = compact ? sshComputer(computerId ?? undefined) : undefined;
    const live = describeLive(liveSessions());
    const plan = planSpaceEdit(on ? shellsThere(on.id, live) : live, total, allocation, customCommands);
    const addedIds: string[] = [];
    if (!on) await ensureMemoryFor([...new Set(plan.open)], cwd);

    try {
      for (const id of plan.close) useTerminalStore.getState().removeSession(id);
      for (const bucket of plan.open) addedIds.push((await (on ? spawnThere(bucket) : spawn(bucket, cwd))).id);
      for (let i = 0; i < plan.plain; i++) addedIds.push((await (on ? spawnThere(null) : createTerminalSession({ cwd }, true))).id);
      if (on && addedIds.length) rememberFolderOn(on.id, folder);
    } finally {
      reveal(addedIds);
      if (addedIds.length === 0) retile();
      useEnhancedWorkspaceStore.getState().markDirty();
    }
    setWizardOpen(false);
  };

  const runLaunch = async (withAgents: boolean): Promise<void> => {
    if (running.current) return;
    const duplicate = mode === 'create' ? entityNameError('space', spaceNameScope(useEnhancedWorkspaceStore.getState().workspaceList, spaceProjectId()), name) : null;
    if (duplicate) { setLaunchError(duplicate); return; }
    running.current = true;
    setLaunchError(null);
    setLaunchProgress(mode === 'create' ? 'Preparing workspace…' : 'Applying changes…');
    try {
      await (mode === 'create' ? launchNew(withAgents) : applyEdit());
    } catch (err) {
      const message = failureMessage(err);
      console.error('[workspace] launch failed', err);
      setLaunchError(message);
      useToastStore.getState().addToast('error', message);
    } finally {
      running.current = false;
      setLaunchProgress(null);
    }
  };

  if (!wizardOpen) return null;

  const changeLayout = (n: number) => {
    setLayout(n);
    setAllocation((prev) => {
      let used = 0;
      const next: Record<string, number> = {};
      for (const [id, c] of Object.entries(prev)) {
        const v = Math.min(c, Math.max(0, n - used));
        if (v > 0) next[id] = v;
        used += v;
      }
      return next;
    });
  };

  const pickFolderThere = async (computer: NonNullable<typeof there>) => {
    const picked = await pickFolder({ title: `Folder on ${computer.name}`, startIn: folder || null, there: foldersOn(computer) });
    if (picked) setFolder(picked);
  };

  if (mode === 'create' && computerId) {
    if (!wizardVisible) return null;
    const scope = spaceNameScope(savedSpaces, spaceProjectId());
    const taken = entityNameError('space', scope, name);
    return (
      <WorkspaceEditor
        creating
        there={there}
        computers={savedComputers}
        onComputer={(id) => { setComputerId(id); setFolder(foldersUsedOn(id)[0] ?? ''); }}
        name={name}
        onNameChange={setName}
        nameError={there ? taken : 'That computer is not saved here any more.'}
        nameSuggestion={there && taken ? freeEntityName(scope, name, null, 'SpaleSpace') : null}
        folder={folder}
        onChangeFolder={() => { if (there) void pickFolderThere(there); }}
        layout={layout}
        onLayoutChange={changeLayout}
        allocation={allocation}
        onAllocationChange={setAllocation}
        customCommands={customCommands}
        onCustomCommandsChange={setCustomCommands}
        live={[]}
        skipPermissions={skipPermissions}
        onSkipPermissionsChange={chooseSkipPermissions}
        approval={approval}
        onApprovalChange={chooseApproval}
        agentView={agentView}
        onAgentViewChange={setAgentView}
        progress={launchProgress}
        error={launchError}
        onApply={() => { if (there && !taken) void runLaunch(true); }}
        onCancel={() => { void cancelWizard(); }}
      />
    );
  }

  if (mode === 'edit' && compact) {
    if (!wizardVisible) return null;
    const currentId = useEnhancedWorkspaceStore.getState().currentWorkspaceId;
    const taken = name.trim() ? spaceNameError(name, currentId) : null;
    const mixShells = () => {
      const seeded = seedFromLive(describeLive(liveSessions()));
      setComputerId(null);
      setCustomCommands(seeded.rows);
      setAllocation(seeded.allocation);
      setLayout(Math.max(1, liveSessions().length));
      setFolder(useFileExplorerStore.getState().rootPath || '');
    };
    return (
      <EditorShells>
        {(live) => (
          <WorkspaceEditor
            name={name}
            onNameChange={setName}
            nameError={taken}
            nameSuggestion={taken ? freeSpaceName(name, currentId) : null}
            there={there}
            onMix={mixShells}
            folder={folder}
            onChangeFolder={() => { if (there) { void pickFolderThere(there); return; } void changeWorkspaceFolder().then(() => setFolder(useFileExplorerStore.getState().rootPath || '')); }}
            layout={layout}
            onLayoutChange={changeLayout}
            allocation={allocation}
            onAllocationChange={setAllocation}
            customCommands={customCommands}
            onCustomCommandsChange={setCustomCommands}
            live={there ? shellsThere(there.id, live) : live}
            skipPermissions={skipPermissions}
            onSkipPermissionsChange={chooseSkipPermissions}
            approval={approval}
            onApprovalChange={chooseApproval}
            agentView={agentView}
            onAgentViewChange={setAgentView}
            progress={launchProgress}
            error={launchError}
            onApply={() => { if (taken) return; renameCurrentWorkspace(name); void runLaunch(true); }}
            onCancel={() => { void cancelWizard(); }}
          />
        )}
      </EditorShells>
    );
  }

  const creating = mode === 'create';
  const nameScope = spaceNameScope(savedSpaces, spaceProjectId());
  const nameError = creating ? entityNameError('space', nameScope, name) : null;

  return (
    <div
      role="region"
      aria-label={creating ? 'New workspace' : 'Configure this workspace'}
      className="stg-overlay"
      hidden={!wizardVisible}
      style={!wizardVisible ? { display: 'none' } : undefined}
    >
      <WorkspaceSetupWizard
        step={step}
        mode={mode}
        workspaceName={name}
        onWorkspaceNameChange={setName}
        workspaceNameError={nameError}
        workspaceNameSuggestion={nameError ? freeEntityName(nameScope, name, null, 'SpaleSpace') : null}
        folder={folder}
        recentFolders={recentFolders}
        presets={presets}
        layout={layout}
        allocation={allocation}
        customCommands={customCommands}
        onCustomCommandsChange={setCustomCommands}
        onStepChange={setStep}
        onPickFolder={async () => {
          const d = await pickFolder({ title: 'Workspace folder', startIn: folder || null, key: 'workspaceFolder' });
          if (!d) return;
          setFolder(d);
          void loadWizardLists(d);
        }}
        onPickRecent={(p) => { setFolder(p); void loadWizardLists(p); }}
        onPickPreset={(id) => {
          const preset = presets.find((p) => p.id === id);
          if (!preset) return;
          setLayout(preset.terminals);
          setAllocation((prev) => {
            let used = 0;
            const next: Record<string, number> = {};
            for (const [agent, count] of Object.entries(prev)) {
              const v = Math.min(count, Math.max(0, preset.terminals - used));
              if (v > 0) next[agent] = v;
              used += v;
            }
            return next;
          });
        }}
        onLayoutChange={changeLayout}
        onAllocationChange={setAllocation}
        onPairChange={setPairShape}
        swarmGoal={isSwarm ? swarmGoal : undefined}
        onSwarmGoalChange={isSwarm ? setSwarmGoal : undefined}
        skipPermissions={skipPermissions}
        onSkipPermissionsChange={chooseSkipPermissions}
        approval={approval}
        onApprovalChange={chooseApproval}
        agentView={agentView}
        onAgentViewChange={isSwarm ? undefined : setAgentView}
        launchProgress={launchProgress}
        launchError={launchError}
        onLaunch={() => { void runLaunch(true); }}
        onSkip={() => { void runLaunch(false); }}
        onBack={cancelWizard}
        withStart={withStart}
        onPickSpace={() => setStep('open')}
        onOpenSaved={(id) => { void openSavedSpace(id); }}
        onPickSwarm={() => {
          const sourceDraftId = draftIdRef.current;
          if (!sourceDraftId || running.current) return;
          parkWizard();
          const source = catalog.current.drafts.find(record => record.id === sourceDraftId);
          if (!source) return;
          const choice = useOpenWorkspacesStore.getState().chooseSwarmForSetup(sourceDraftId);
          if (!choice) { bringWizardForward(); return; }
          forgetDraft(sourceDraftId);
          useDestinationStore.getState().close();
          useDockStore.getState().toggleSwarm();
          window.dispatchEvent(new CustomEvent('spalestudio:open-swarm-builder'));
          releaseSwarmReturn.current = rememberWorkspaceTypeReturn({
            rowKey: choice.rowKey, projectId: catalogProject.current,
            onBack: () => {
              if (!choice.restore()) return;
              const record = { ...source, value: { ...source.value, parked: false, step: 'start' as const } };
              catalog.current.drafts.push(record);
              catalog.current.activeId = record.id;
              hydrateDraft(record);
              publishCatalog();
            },
          });
        }}
        onQuickTerminal={() => {
          void cancelWizard().then(allowed=>{if(allowed)window.dispatchEvent(new CustomEvent('spalestudio:new-terminal'));});
        }}
        onSshTerminal={(id) => {
          const computer = sshComputer(id);
          if (!computer) return;
          void cancelWizard().then(allowed => {
            if (allowed) void openSshSession(computer, SSH_PLAIN, { cwd: useFileExplorerStore.getState().rootPath || undefined }).catch(() => { });
          });
        }}
        onSshSetup={() => {
          setStep('agents');
          setTimeout(() => document.querySelector('.stg-ssh')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 120);
        }}
        quickTerminalKeys={newTerminalKeys}
      />
    </div>
  );
};
