import { claimLegacy, projectDirOf, snapshotKeyFor, SWARM_SNAPSHOT_KEY } from '../lib/swarm/snapshot-scope';
import { useProjectStore } from './project-store';
import { create, type StateCreator, type StoreApi, type UseBoundStore } from 'zustand';
import { useResourceStore, reportResources } from './resource-store';
import { estimateBytes } from '../lib/byte-budget';
import { saveSwarm, historyCall, historyProject, recentMessages, ensureSwarmDurable, loadSwarm, coldSwarm, allowSwarmHistory, forgetSwarmHistory, projectHistoryIndex } from '../lib/swarm/history';
import { useEnhancedWorkspaceStore } from './enhanced-workspace-store';
import { useToastStore } from './toast-store';
import { acceptOwnedRecord } from '../lib/entity-isolation';
import { foreignHistoryMessage } from '../../shared/entity-names';
const toastError = (message: string) => useToastStore.getState().addToast('error', message);
import type {
  SwarmAgent, SwarmAgentStatus, SwarmDelivery, SwarmGoal, SwarmMessage, SwarmPlanEvent, SwarmRecord, SwarmStatus, SwarmTask,
} from '../lib/swarm/types';
import { applyPlanEvents, isSupersededPlanEvent, tasksWithLists } from '../lib/swarm/plan-fold';
import type { PlanState } from '../lib/swarm/plan-fold';
import { IDLE_FINISH_TEXT } from '../lib/swarm/lifecycle';
import { swarmDebug } from '../lib/swarm/debug-log';
import type { PendingChoice } from '../lib/swarm/choice-requests';

export { SWARM_SNAPSHOT_KEY } from '../lib/swarm/snapshot-scope';
const projectIdNow = (): string | null => useProjectStore.getState().currentProject?.metadata?.id ?? null;
export const SWARM_SELECT_AGENT_EVENT = 'spalestudio:swarm-select-agent';
const SNAPSHOT_VERSION = 1;
const MAX_MESSAGES_IN_MEMORY = 500;
const MAX_MESSAGES_PERSISTED = 100;
const MAX_PLAN_EVENT_IDS = 2000;
const PERSIST_DEBOUNCE_MS = 1500;

const TRANSIENT_AGENT_FIELDS: ReadonlySet<string> = new Set(['agentId', 'lastActivityAt', 'activityText']);

export function currentSwarmWorkspaceId(): string {
  return useEnhancedWorkspaceStore.getState().currentWorkspaceId ?? 'default';
}

export type SwarmPanelView = 'chooser' | 'wizard' | 'swarm';

interface SwarmStoreState {
  swarms: Record<string, SwarmRecord>;
  choices: PendingChoice[];
  setChoiceRequests: (workspaceId: string, requests: PendingChoice[]) => void;
  removeChoiceRequest: (workspaceId: string, id: string) => void;
  rev: number;
  hydrated: boolean;
  hydratedFor: string | null;
  rehydrate: () => void;
  openRequested: boolean;
  requestOpen: () => void;
  consumeOpenRequest: () => void;

  view: SwarmPanelView | null;
  openedWorkspaceId: string | null;
  openPanel: () => void;
  showChooser: () => void;
  showWizard: () => void;
  openSaved: (workspaceId: string) => void;
  ensureHistoryLoaded: (workspaceId: string) => Promise<boolean>;
  releaseInactiveHistory: () => Promise<void>;
  applyResourceBudget: () => Promise<void>;

  hydrate: () => void;
  upsertSwarm: (record: SwarmRecord) => void;
  destroySwarm: (workspaceId: string) => Promise<void>;
  setSwarmStatus: (workspaceId: string, status: SwarmStatus) => void;
  setSwarmGoal: (workspaceId: string, goal: string) => void;
  patchSwarm: (workspaceId: string, patch: Partial<Pick<SwarmRecord, 'ownBranches' | 'checkCommand' | 'merges' | 'agentView'>>) => void;
  setAgents: (workspaceId: string, agents: SwarmAgent[]) => void;
  addAgent: (workspaceId: string, agent: SwarmAgent) => void;
  removeAgent: (workspaceId: string, agentId: string) => void;
  updateAgent: (workspaceId: string, agentId: string, patch: Partial<SwarmAgent>) => void;
  patchAgents: (workspaceId: string, patches: Array<{ agentId: string } & Partial<SwarmAgent>>) => void;
  setAgentStatus: (workspaceId: string, agentId: string, status: SwarmAgentStatus, activityText?: string) => void;
  addMessage: (message: SwarmMessage) => Promise<boolean>;
  markMessagesRead: (workspaceId: string, ids: string[]) => void;
  setMessageDelivery: (workspaceId: string, id: string, entries: SwarmDelivery[]) => void;
  removeMessage: (workspaceId: string, id: string) => void;
  applyPlanEvents: (workspaceId: string, events: SwarmPlanEvent[]) => SwarmPlanEvent[];
  markCompleted: (workspaceId: string) => void;
}

function deriveSwarmStatus(agents: SwarmAgent[], previous: SwarmStatus): SwarmStatus {
  if (previous === 'completed') return 'completed';
  if (agents.length === 0) return previous === 'error' ? 'error' : 'idle';
  if (agents.some((a) => a.status === 'running' || a.status === 'spawning')) return 'active';
  if (agents.every((a) => a.status === 'error')) return 'error';
  if (agents.some((a) => !!a.sessionId)) return 'active';
  return previous === 'error' ? 'error' : 'idle';
}

function planForRecord(record: SwarmRecord): PlanState {
  return { goals: record.goals, tasks: record.tasks, removed: record.removedTaskIds ?? [] };
}

export function stampFinish(a: SwarmAgent, at: number): SwarmAgent {
  const finished = a.status === 'done' || a.status === 'error';
  if (finished && a.finishedAt === undefined) return { ...a, finishedAt: at };
  if (!finished && a.finishedAt !== undefined) return { ...a, finishedAt: undefined };
  return a;
}

export function assignCurrentTasks(agents: SwarmAgent[], tasks: SwarmTask[]): SwarmAgent[] {
  return agents.map((a) => {
    const mine = tasks.filter((t) => t.ownerAgentLabel?.toLowerCase() === a.label.toLowerCase() && t.status !== 'done' && t.status !== 'cancelled');
    const cur = mine.find((t) => t.status === 'building' || t.status === 'planning' || t.status === 'review') ?? mine[0];
    if ((cur?.id ?? undefined) === a.currentTaskId && (cur?.goalId ?? undefined) === a.currentGoalId) return a;
    return { ...a, currentTaskId: cur?.id, currentGoalId: cur?.goalId };
  });
}

const hot = import.meta.hot;
interface StoreRuntime {
  persistTimers: Map<string, ReturnType<typeof setTimeout>>;
  persistVersions: Map<string, number>;
  sequence: number;
  historyPromise: Promise<void>;
  openGeneration: number;
}
const storeRuntime: StoreRuntime = hot?.data.storeRuntime as StoreRuntime | undefined ?? {
  persistTimers: new Map(), persistVersions: new Map(), sequence: 0,
  historyPromise: Promise.resolve(), openGeneration: 0,
};
const { persistTimers, persistVersions } = storeRuntime;
export const waitForSwarmHistory=():Promise<void>=>storeRuntime.historyPromise;
function swarmMessageBudget(workspaceId:string):number {
  const state=useSwarmStore.getState();
  const records=Object.values(state.swarms).filter(s=>!s.historyCold);
  const focused=(id:string)=>state.view==='swarm'&&state.openedWorkspaceId===id;
  const total=useResourceStore.getState().snapshot?.budgets.swarmCacheBytes??2*1024*1024;
  const weights=records.reduce((sum,s)=>sum+(focused(s.workspaceId)?4:1),0)||1;
  return Math.max(4096,Math.floor(total*(focused(workspaceId)?4:1)/weights));
}


function persist(swarms: Record<string, SwarmRecord>,projectId=useSwarmStore.getState().hydratedFor ?? projectIdNow()): void {
  const snapshotKey=snapshotKeyFor(projectId);
  const prior=persistTimers.get(snapshotKey);
  if(prior) clearTimeout(prior);
  const version=++storeRuntime.sequence;
  persistVersions.set(snapshotKey,version);
  persistTimers.set(snapshotKey,setTimeout(async () => {
    persistTimers.delete(snapshotKey);
    const slim: Record<string, SwarmRecord> = {};
    for (const [id, s] of Object.entries(swarms)) {
      const scoped={...s,projectId:s.projectId??projectId};
      try {await saveSwarm(scoped);slim[id]=coldSwarm(scoped);}
      catch(error) {
        console.warn('[swarm] disk history snapshot failed',error);
        swarmDebug('save', { failed: true, source: 'swarm' }, id);
        slim[id]={...scoped,historyFallback:true,messages:s.messages.slice(-MAX_MESSAGES_PERSISTED),planEventIds:s.planEventIds.slice(-MAX_PLAN_EVENT_IDS)};
        const current=useSwarmStore.getState();
        if(current.hydratedFor===projectId&&current.swarms[id]===s) useSwarmStore.setState({swarms:{...current.swarms,[id]:{...s,historyError:String(error)}},rev:current.rev+1});
      }
    }
    if(persistVersions.get(snapshotKey)!==version) return;
    persistVersions.delete(snapshotKey);
    try {
      const key = snapshotKey;
      localStorage.setItem(key, JSON.stringify({ version: SNAPSHOT_VERSION, savedAt: Date.now(), swarms: slim }));
    } catch (e) {
      console.warn('[swarm] snapshot not saved', e);
      swarmDebug('save', { failed: true, source: 'renderer' });
    }
  }, PERSIST_DEBOUNCE_MS));
}

function readSnapshot(key: string): Record<string, SwarmRecord> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { swarms?: Record<string, SwarmRecord> };
    const swarms = parsed?.swarms;
    if (!swarms || typeof swarms !== 'object') return {};
    const out: Record<string, SwarmRecord> = {};
    for (const [id, s] of Object.entries(swarms)) {
      if (!s || typeof s !== 'object' || !Array.isArray(s.agents)) continue;
      if (!acceptOwnedRecord('swarm', id, s, 'resident snapshot', undefined, 'workspaceId')) continue;
      out[id] = {
        ...s,
        messages: Array.isArray(s.messages) ? s.messages : [],
        goals: Array.isArray(s.goals) ? s.goals : [],
        tasks: tasksWithLists(s.tasks),
        planEventIds: Array.isArray(s.planEventIds) ? s.planEventIds : [],
        removedTaskIds: Array.isArray(s.removedTaskIds) ? s.removedTaskIds : [],
        boardProjectId: typeof s.boardProjectId === 'string' ? s.boardProjectId : undefined,
        boardTaskIds: s.boardTaskIds && typeof s.boardTaskIds === 'object' && !Array.isArray(s.boardTaskIds) ? s.boardTaskIds : undefined,
        supportingKnowledge: Array.isArray(s.supportingKnowledge) ? s.supportingKnowledge : [],
        selectedSkills: Array.isArray(s.selectedSkills) ? s.selectedSkills : [],
        customSkills: Array.isArray(s.customSkills) ? s.customSkills.filter((k) => !!k && typeof k.id === 'string' && typeof k.body === 'string') : undefined,
        skillOverrides: s.skillOverrides && typeof s.skillOverrides === 'object' && !Array.isArray(s.skillOverrides) ? s.skillOverrides : undefined,
      };
    }
    return out;
  } catch {
    return {};
  }
}

const createSwarmState: StateCreator<SwarmStoreState> = (set, get) => {
  const mutate = (workspaceId: string, fn: (s: SwarmRecord) => SwarmRecord | null, opts?: { persist?: boolean }) => {
    const cur = get().swarms[workspaceId];
    if (!cur||(cur.historyCold&&opts?.persist!==false)) return;
    const next = fn(cur);
    if (!next || next === cur) return;
    const swarms = { ...get().swarms, [workspaceId]: next };
    set({ swarms, rev: get().rev + 1 });
    if (opts?.persist !== false) persist(swarms);
  };

  return {
    swarms: {},
    choices: [],
    setChoiceRequests: (workspaceId, requests) => {
      const old = get().choices.filter((r) => r.workspaceId === workspaceId);
      if (old.length === requests.length && old.every((r, i) => r.id === requests[i].id && r.body === requests[i].body && r.sessionId === requests[i].sessionId)) return;
      set({ choices: [...get().choices.filter((r) => r.workspaceId !== workspaceId), ...requests] });
    },
    removeChoiceRequest: (workspaceId, id) => set({ choices: get().choices.filter((r) => r.workspaceId !== workspaceId || r.id !== id) }),
    rev: 0,
    hydrated: false,
    hydratedFor: null,
    openRequested: false,
    requestOpen: () => set({ openRequested: true }),
    consumeOpenRequest: () => { if (get().openRequested) set({ openRequested: false }); },

    view: null,
    openedWorkspaceId: null,

    openPanel: () => {
      get().hydrate();
      set({ view: Object.keys(get().swarms).length > 0 ? 'chooser' : 'wizard' });
    },
    showChooser: () => { get().hydrate(); storeRuntime.openGeneration++;set({ view: 'chooser' }); void get().releaseInactiveHistory(); },
    showWizard: () => {storeRuntime.openGeneration++;set({ view: 'wizard' });},
    openSaved: (workspaceId) => {
      const project=get().hydratedFor;
      const generation=++storeRuntime.openGeneration;
      void storeRuntime.historyPromise.then(()=>get().ensureHistoryLoaded(workspaceId)).then(ok=>{
        const shown=get().swarms[workspaceId];
        if(ok && shown && !acceptOwnedRecord('swarm',workspaceId,shown,'open saved swarm',toastError,'workspaceId')) return;
        if(!ok && shown?.historyError?.includes(foreignHistoryMessage('swarm'))) toastError(foreignHistoryMessage('swarm'));
        if(ok && get().hydratedFor===project && generation===storeRuntime.openGeneration) set({view:'swarm',openedWorkspaceId:workspaceId});
      });
    },
    applyResourceBudget: async () => {
      await get().releaseInactiveHistory();
      for(const [workspaceId,record] of Object.entries(get().swarms)) {
        if(record.historyCold) continue;
        const tail=recentMessages(record.messages,MAX_MESSAGES_IN_MEMORY,swarmMessageBudget(workspaceId));
        if(tail===record.messages) continue;
        try {
          await saveSwarm(record);
          if(get().swarms[workspaceId]!==record) continue;
          set({swarms:{...get().swarms,[workspaceId]:{...record,messages:tail,historyMore:true}},rev:get().rev+1});
        } catch(error) {mutate(workspaceId,s=>({...s,historyError:String(error)}),{persist:false});}
      }
    },
    ensureHistoryLoaded: async (workspaceId) => {
      const record=get().swarms[workspaceId];
      if(!record) return false;
      if(!record.historyCold) return true;
      try {
        const loaded=await loadSwarm(record);
        if(get().swarms[workspaceId]!==record) return !get().swarms[workspaceId]?.historyCold;
        set({swarms:{...get().swarms,[workspaceId]:loaded},rev:get().rev+1});
        return true;
      } catch(error) {
        if(get().swarms[workspaceId]===record) mutate(workspaceId,s=>({...s,historyError:String(error)}),{persist:false});
        return false;
      }
    },
    releaseInactiveHistory: async () => {
      const policy = useResourceStore.getState().snapshot;
      if (policy?.settings.releaseInactive === false && (policy.managed !== true || policy.pressure !== 'critical')) return;
      for(const [workspaceId,record] of Object.entries(get().swarms)) {
        if(record.historyCold || (get().view==='swarm' && get().openedWorkspaceId===workspaceId)
          || record.agents.some(a=>a.sessionId||a.scheduling==='queued'||a.status==='spawning')) continue;
        try {
          await saveSwarm(record);
          if(get().swarms[workspaceId]!==record || (get().view==='swarm' && get().openedWorkspaceId===workspaceId)) continue;
          set({swarms:{...get().swarms,[workspaceId]:coldSwarm(record)},rev:get().rev+1});
        } catch(error) {
          if(get().swarms[workspaceId]===record) mutate(workspaceId,s=>({...s,historyError:String(error)}),{persist:false});
        }
      }
    },

    hydrate: () => {
      const pid = projectIdNow();
      if (get().hydrated && get().hydratedFor === pid) return;
      let swarms = readSnapshot(snapshotKeyFor(pid));
      let legacyCleanup:{original:string|null;rest:Record<string,SwarmRecord>}|undefined;
      let additionalLegacy:Record<string,SwarmRecord>={};
      if (pid) {
        let original:string|null=null;
        try { original=localStorage.getItem(SWARM_SNAPSHOT_KEY); } catch { }
        const legacy = readSnapshot(SWARM_SNAPSHOT_KEY);
        if (Object.keys(legacy).length > 0) {
          const { claimed, rest } = claimLegacy(legacy, pid, projectDirOf(useProjectStore.getState().currentFilePath));
          if (Object.keys(claimed).length > 0) {
            additionalLegacy=claimed;
            swarms = { ...claimed, ...swarms };
            legacyCleanup={original,rest};
          }
        }
      }
      set({ swarms, hydrated: true, hydratedFor: pid, rev: get().rev + 1 });
      const source=swarms;
      storeRuntime.historyPromise=projectHistoryIndex(pid,source,additionalLegacy).then(async index=>{
        if(legacyCleanup) try {
          if(localStorage.getItem(SWARM_SNAPSHOT_KEY)===legacyCleanup.original)
            localStorage.setItem(SWARM_SNAPSHOT_KEY,JSON.stringify({version:SNAPSHOT_VERSION,savedAt:Date.now(),swarms:legacyCleanup.rest}));
        } catch { }
        for(const [id,record] of Object.entries(index)) {
          if(record.agents.some(a=>a.sessionId) || (get().hydratedFor===pid && get().view==='swarm' && get().openedWorkspaceId===id)) index[id]=await loadSwarm(record);
        }
        if(get().hydratedFor!==pid) return;
        const current=get().swarms;
        const merged={...current};
        for(const id of Object.keys(source)) if(current[id]===source[id]&&!index[id]) delete merged[id];
        for(const [id,record] of Object.entries(index)) {
          if(!current[id] || current[id]===source[id]) merged[id]=record;
        }
        set({swarms:merged,rev:get().rev+1});
      }).catch(error=>{
        if(get().hydratedFor!==pid) return;
        set({swarms:Object.fromEntries(Object.entries(get().swarms).map(([id,s])=>[id,{...s,historyError:String(error)}])),rev:get().rev+1});
      });
    },
    rehydrate: () => {
      if (get().hydratedFor === projectIdNow() && get().hydrated) return;
      storeRuntime.openGeneration++;
      set({ hydrated: false, openedWorkspaceId: null, view: 'chooser' });
      get().hydrate();
    },

    upsertSwarm: (record) => {
      if (record.projectId === undefined) record = { ...record, projectId: projectIdNow() };
      const goals = Array.isArray(record.goals) ? record.goals : [];
      const tasks = tasksWithLists(record.tasks);
      if (goals !== record.goals || tasks !== record.tasks) record = { ...record, goals, tasks };
      allowSwarmHistory(record);
      const swarms = { ...get().swarms, [record.workspaceId]: record };
      set({ swarms, rev: get().rev + 1 });
      persist(swarms);
    },

    destroySwarm: async (workspaceId) => {
      const record=get().swarms[workspaceId];
      if(!record) return;
      try {await forgetSwarmHistory(record);}
      catch(error) {mutate(workspaceId,s=>({...s,historyError:String(error)}),{persist:false});throw error;}
      if(get().swarms[workspaceId]?.projectId!==record.projectId) return;
      const swarms = { ...get().swarms };
      delete swarms[workspaceId];
      const wasOpen = get().openedWorkspaceId === workspaceId;
      set({
        swarms,
        rev: get().rev + 1,
        ...(wasOpen ? { openedWorkspaceId: null, view: Object.keys(swarms).length > 0 ? 'chooser' as const : 'wizard' as const } : {}),
      });
      persist(swarms);
    },

    setSwarmStatus: (workspaceId, status) => mutate(workspaceId, (s) => (s.status === status ? s : { ...s, status })),

    setSwarmGoal: (workspaceId, goal) => mutate(workspaceId, (s) => ({ ...s, goal })),

    patchSwarm: (workspaceId, patch) => mutate(workspaceId, (s) => ({ ...s, ...patch })),

    setAgents: (workspaceId, agents) => mutate(workspaceId, (s) => {
      const now = Date.now();
      const stamped = agents.map((a) => stampFinish(a, now));
      return { ...s, agents: stamped, status: deriveSwarmStatus(stamped, s.status) };
    }),

    addAgent: (workspaceId, agent) => mutate(workspaceId, (s) => ({ ...s, agents: [...s.agents, agent] })),

    removeAgent: (workspaceId, agentId) => mutate(workspaceId, (s) => {
      const agents = s.agents.filter((a) => a.id !== agentId);
      return { ...s, agents, status: deriveSwarmStatus(agents, s.status) };
    }),

    updateAgent: (workspaceId, agentId, patch) => mutate(workspaceId, (s) => {
      let changed = false;
      const now = Date.now();
      const agents = s.agents.map((a) => {
        if (a.id !== agentId) return a;
        changed = true;
        const next = { ...a, ...patch };
        return 'finishedAt' in patch ? next : stampFinish(next, now);
      });
      if (!changed) return s;
      return { ...s, agents, status: deriveSwarmStatus(agents, s.status) };
    }),

    patchAgents: (workspaceId, patches) => {
      const durable = patches.some((p) => Object.keys(p).some((k) => !TRANSIENT_AGENT_FIELDS.has(k)));
      mutate(workspaceId, (s) => {
        if (patches.length === 0) return s;
        const byId = new Map(patches.map((p) => [p.agentId, p]));
        const agents = s.agents.map((a) => {
          const p = byId.get(a.id);
          if (!p) return a;
          const { agentId: _id, ...rest } = p;
          return { ...a, ...rest };
        });
        const status = deriveSwarmStatus(agents, s.status);
        return { ...s, agents, status };
      }, { persist: durable });
    },

    setAgentStatus: (workspaceId, agentId, status, activityText) => mutate(workspaceId, (s) => {
      const now = Date.now();
      const agents = s.agents.map((a) => {
        if (a.id !== agentId) return a;
        if (a.status === status && activityText === undefined) return a;
        return stampFinish({ ...a, status, ...(activityText !== undefined ? { activityText } : {}), lastActivityAt: now }, now);
      });
      return { ...s, agents, status: deriveSwarmStatus(agents, s.status) };
    }),

    addMessage: async (message) => {
      const cur = get().swarms[message.workspaceId];
      if (!cur||cur.historyCold) return false;
      if (cur.messages.some((m) => m.id === message.id)) return false;
      try {
        await ensureSwarmDurable({...cur,projectId:cur.projectId??get().hydratedFor});
        const saved=await historyCall('append',{projectId:historyProject(cur.projectId??get().hydratedFor),workspaceId:message.workspaceId,message});
        if(saved.inserted===false) return false;
      } catch(error) {
        mutate(message.workspaceId,s=>({...s,historyError:'History could not be saved. New mail remains in its disk inbox. '+String(error)}),{persist:false});
        throw error;
      }
      if(get().swarms[message.workspaceId]?.projectId!==cur.projectId) return false;
      if(get().swarms[message.workspaceId]?.messages.some(m=>m.id===message.id)) return false;
      mutate(message.workspaceId, (s) => {
        const budget=swarmMessageBudget(message.workspaceId);
        const preview=message.content.length*2>Math.min(128*1024,budget-1024)?{...message,content:message.content.slice(0,Math.min(2000,Math.max(256,Math.floor((budget-1024)/2)))),historyLarge:true}:message;
        const all=[...s.messages,preview].sort((a,b)=>a.timestamp-b.timestamp);
        const tail=recentMessages(all,MAX_MESSAGES_IN_MEMORY,budget);
        return {...s,messages:tail,historyMore:s.historyMore||tail.length<all.length,historyError:undefined};
      });
      return true;
    },

    setMessageDelivery: (workspaceId, id, entries) => mutate(workspaceId, (s) => {
      const i = s.messages.findIndex((m) => m.id === id);
      if (i < 0) return s;
      const labels = new Set(entries.map((e) => e.label));
      const delivery = [...(s.messages[i].delivery ?? []).filter((e) => !labels.has(e.label)), ...entries];
      const messages = s.messages.slice();
      messages[i] = { ...messages[i], delivery };
      return { ...s, messages };
    }),

    removeMessage: (workspaceId, id) => mutate(workspaceId, (s) => ({ ...s, messages: s.messages.filter((m) => m.id !== id) })),

    markMessagesRead: (workspaceId, ids) => mutate(workspaceId, (s) => {
      const set = new Set(ids);
      let changed = false;
      const messages = s.messages.map((m) => {
        if (!set.has(m.id) || m.read) return m;
        changed = true;
        return { ...m, read: true };
      });
      return changed ? { ...s, messages } : s;
    }),

    applyPlanEvents: (workspaceId, events) => {
      const cur = get().swarms[workspaceId];
      if (!cur||cur.historyCold) return [];
      const known = new Set(cur.planEventIds);
      const savedPlan = planForRecord(cur);
      const fresh = events.filter((e) => !known.has(e.id) && !isSupersededPlanEvent(savedPlan,e));
      if (fresh.length === 0) return [];
      mutate(workspaceId, (s) => {
        const plan = applyPlanEvents(planForRecord(s), fresh);
        const agents = assignCurrentTasks(s.agents, plan.tasks);
        return {
          ...s,
          goals: plan.goals,
          tasks: plan.tasks,
          removedTaskIds: plan.removed ?? [],
          agents,
          planEventIds: [...s.planEventIds, ...fresh.map((e) => e.id)].slice(-MAX_PLAN_EVENT_IDS),
        };
      });
      return fresh;
    },

    markCompleted: (workspaceId) => mutate(workspaceId, (s) => (s.status === 'completed' ? s : { ...s, status: 'completed', completedAt: Date.now() })),
  };
};

const previousStore = hot?.data.swarmStore as UseBoundStore<StoreApi<SwarmStoreState>> | undefined;
export const useSwarmStore: UseBoundStore<StoreApi<SwarmStoreState>> = previousStore ?? create<SwarmStoreState>(createSwarmState);
if (previousStore) {
  const previous = previousStore.getState();
  const fresh = createSwarmState(previousStore.setState, previousStore.getState, previousStore);
  const data = Object.fromEntries(Object.entries(previous).filter(([, value]) => typeof value !== 'function'));
  previousStore.setState({ ...fresh, ...data }, true);
}

const onOpenSwarmBuilder = () => useSwarmStore.getState().requestOpen();
if (typeof window !== 'undefined') window.addEventListener('spalestudio:open-swarm-builder', onOpenSwarmBuilder);

export function selectSwarm(workspaceId: string) {
  return (s: SwarmStoreState) => s.swarms[workspaceId] ?? null;
}

export function lastRunAt(s: SwarmRecord): number {
  let t = s.completedAt ?? s.createdAt;
  for (const a of s.agents) {
    if (a.lastActivityAt > t) t = a.lastActivityAt;
    if (a.startedAt !== undefined && a.startedAt > t) t = a.startedAt;
  }
  const last = s.messages[s.messages.length - 1];
  if (last && last.timestamp > t) t = last.timestamp;
  return t;
}

export function savedSwarms(swarms: Record<string, SwarmRecord>): SwarmRecord[] {
  return Object.values(swarms).sort((a, b) => lastRunAt(b) - lastRunAt(a));
}

export function liveAgents(record: SwarmRecord, aliveSessionIds: Set<string>): SwarmAgent[] {
  return record.agents.filter((a) => !!a.sessionId && aliveSessionIds.has(a.sessionId));
}

export function reconcileWithLiveTerminals(aliveSessionIds: Set<string>, workspaceId: string, skipAgentIds?: ReadonlySet<string>): void {
  const st = useSwarmStore.getState();
  const s = st.swarms[workspaceId];
  if (!s) return;
  let changed = false;
  const agents = s.agents.map((a) => {
    if (!a.sessionId || aliveSessionIds.has(a.sessionId) || skipAgentIds?.has(a.id)) return a;
    changed = true;
    const wasLive = a.status === 'spawning' || a.status === 'running' || a.status === 'idle';
    return {
      ...a,
      sessionId: undefined,
      pid: undefined,
      lastSessionId: a.sessionId ?? a.lastSessionId,
      status: wasLive ? 'done' as const : a.status,
      finishedAt: a.finishedAt ?? (wasLive ? a.lastActivityAt : undefined),
      activityText: wasLive ? IDLE_FINISH_TEXT : a.activityText,
    };
  });
  if (changed) st.setAgents(workspaceId, agents);
}

if (import.meta.env?.DEV && typeof window !== 'undefined') {
  (window as unknown as { __spaleSwarm?: unknown }).__spaleSwarm = useSwarmStore;
}

const measuredArrays=new WeakMap<object,number>();
const measured=(value:object):number=>{let bytes=measuredArrays.get(value);if(bytes===undefined){bytes=estimateBytes(value);measuredArrays.set(value,bytes);}return bytes;};
const offSwarmResources = useSwarmStore.subscribe((state,previous)=>{
  const records=Object.values(state.swarms);
  const changed=state.view!==previous.view||state.openedWorkspaceId!==previous.openedWorkspaceId
    || records.length!==Object.keys(previous.swarms).length
    || records.some(s=>{const old=previous.swarms[s.workspaceId];return !old||old.historyCold!==s.historyCold||old.messages!==s.messages||old.tasks!==s.tasks||old.goals!==s.goals;});
  if(!changed) return;
  reportResources('swarm-cache',records.map(s=>({
    id:'swarm-cache:'+s.workspaceId,owner:'swarm:'+s.workspaceId,kind:'swarm',
    estimatedBytes:measured(s.messages)+measured(s.tasks)+measured(s.goals),
    priority:state.openedWorkspaceId===s.workspaceId&&state.view==='swarm'?'high':'low',
    lastAccessed:lastRunAt(s),visible:state.openedWorkspaceId===s.workspaceId&&state.view==='swarm',
    focused:false,dirty:!!s.historyError,reconstructable:true,durable:!s.historyError,
  })));
});
const offResourceBudget = useResourceStore.subscribe((state,previous)=>{
  if(state.snapshot&&(state.snapshot.budgets.swarmCacheBytes!==previous.snapshot?.budgets.swarmCacheBytes
    ||state.snapshot.pressure!==previous.snapshot?.pressure)) void useSwarmStore.getState().applyResourceBudget();
});

if (hot) {
  hot.dispose(data => {
    data.swarmStore = useSwarmStore;
    data.storeRuntime = storeRuntime;
    offSwarmResources(); offResourceBudget();
    if (typeof window !== 'undefined') window.removeEventListener('spalestudio:open-swarm-builder', onOpenSwarmBuilder);
  });
  if (import.meta.hot) import.meta.hot.accept();
}
