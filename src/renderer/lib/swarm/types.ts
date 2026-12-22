import type { SwarmSkill } from './skills';

export type SwarmRole = 'coordinator' | 'builder' | 'scout' | 'reviewer' | 'verifier' | 'custom';

export type SwarmShape = 'swarm' | 'pair';

export function isPairRoster(agents: Array<{ role: SwarmRole }>): boolean {
  return agents.length === 2 && !agents.some((a) => a.role === 'coordinator');
}

export function swarmShapeOf(s: { shape?: SwarmShape; agents: Array<{ role: SwarmRole }> }): SwarmShape {
  return s.shape ?? (isPairRoster(s.agents) ? 'pair' : 'swarm');
}
export type SwarmAgentStatus = 'standby' | 'spawning' | 'running' | 'idle' | 'done' | 'error';
export type SwarmStatus = 'idle' | 'active' | 'completed' | 'error';
export type SwarmLaunchMode = 'normal' | 'plan';
export type SwarmMessageType = 'message' | 'status' | 'escalation' | 'worker_done' | 'swarm_complete' | 'resource_yield';
export type SwarmGoalStatus = 'active' | 'completed' | 'blocked' | 'cancelled';
export type SwarmTaskStatus = 'open' | 'assigned' | 'planning' | 'building' | 'review' | 'done' | 'blocked' | 'cancelled';

export const SWARM_ROLES: SwarmRole[] = ['coordinator', 'builder', 'scout', 'reviewer', 'verifier', 'custom'];

export interface SwarmAgent {
  wslPlanId?: string;
  wslLinuxPath?: string;
  id: string;
  workspaceId: string;
  label: string;
  role: SwarmRole;
  agentType: string;
  autoApprove: boolean;
  launchMode: SwarmLaunchMode;
  approvalMode?: SwarmApprovalMode;
  startedMode?: 'skip' | 'auto' | 'edits' | 'manual' | 'plan';
  model?: string;
  effort?: string;
  serviceTier?: string;
  status: SwarmAgentStatus;
  scheduling?: 'queued' | 'admitted' | 'parked';
  resourceReason?: string;
  cooperativeHandoff?: boolean;
  handoffReason?: string;
  resourceNonce?: string;
  resourceCheckpoint?: string;
  activityText?: string;
  sessionId?: string;
  lastSessionId?: string;
  pid?: number;
  paneId: string;
  cwd?: string;
  currentTaskId?: string;
  currentGoalId?: string;
  startedAt?: number;
  finishedAt?: number;
  createdAt: number;
  lastActivityAt: number;
  errorMessage?: string;
  retryCount?: number;
  swarmScopeId?: string;
  roleBrief?: string;
  signedMail?: boolean;
  nativeSessionId?: string;
  archiveId?: string;
  historyKey?: string;
  historyOwner?: string;
  sessionSuspended?: { status: SwarmAgentStatus; at: number };
  usage?: AgentUsage;
  branch?: SwarmAgentBranch;
}

export interface SwarmAgentBranch {
  name: string;
  path: string;
  cwd: string;
  base: string;
}

export type SwarmMergeState = 'merged' | 'undone' | 'conflict' | 'checks_failed' | 'nothing' | 'missing' | 'error';

export interface SwarmMerge {
  id: string;
  branch: string;
  agentLabel: string;
  by: string;
  at: number;
  state: SwarmMergeState;
  commit?: string;
  files?: string[];
  message?: string;
}

export interface AgentUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  fresh?: number;
  total: number;
  turns?: number;
  model?: string;
  source: string;
  speed?: import('../../../shared/types').AgentSpeed;
  at: number;
}

export interface SwarmMessage {
  historyLarge?: boolean;
  id: string;
  workspaceId: string;
  fromAgentId: string;
  fromAgentLabel: string;
  toAgentId?: string | null;
  toAgentLabel?: string | null;
  content: string;
  timestamp: number;
  type: SwarmMessageType;
  read: boolean;
  sig?: string;
  unverified?: boolean;
  delivery?: SwarmDelivery[];
}

export type SwarmDeliveryState =
  | 'typed'
  | 'busy'
  | 'held'
  | 'started'
  | 'respawned'
  | 'inbox';

export interface SwarmDelivery {
  label: string;
  state: SwarmDeliveryState;
}

export interface SwarmGoalRevision {
  eventId: string;
  title: string;
  description?: string;
  timestamp: number;
  actorLabel: string;
  created?: boolean;
}

export interface SwarmGoal {
  id: string;
  workspaceId: string;
  title: string;
  description?: string;
  status: SwarmGoalStatus;
  createdAt: number;
  updatedAt: number;
  createdBy?: string;
  updatedBy?: string;
  revisions?: SwarmGoalRevision[];
}

export interface SwarmTaskNote {
  id: string;
  agentLabel: string;
  text: string;
  timestamp: number;
}

export interface SwarmTaskReview {
  reviewerAgentLabel: string;
  state: 'queued' | 'active' | 'returned' | 'approved' | 'unavailable';
  assignedAt: number;
  startedAt?: number;
  completedAt?: number;
  updatedAt: number;
  updatedBy: string;
}

export interface SwarmTask {
  authorAgentIds?: string[];
  authorHistoryComplete?: boolean;
  id: string;
  workspaceId: string;
  goalId: string;
  title: string;
  description?: string;
  status: SwarmTaskStatus;
  ownerAgentLabel?: string;
  review?: SwarmTaskReview | null;
  ownedFiles: string[];
  acceptanceCriteria: string[];
  dependsOn: string[];
  notes: SwarmTaskNote[];
  blockedReason?: string;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  createdBy?: string;
  updatedBy?: string;
}

export interface SwarmPlanEvent {
  id: string;
  type: 'goal_created' | 'goal_updated' | 'task_created' | 'task_updated' | 'task_note_added' | 'task_removed';
  timestamp: number;
  actorLabel: string;
  workspaceId: string;
  goal?: Partial<SwarmGoal> & { id: string };
  task?: Partial<Omit<SwarmTask, 'notes'>> & { id: string };
  taskId?: string;
  note?: SwarmTaskNote;
}

export interface SwarmKnowledgeFile {
  sourcePath: string;
  fileName: string;
  size?: number;
  modified?: string;
  stagedFileName?: string;
  stagedPath?: string;
  stagedRelativePath?: string;
  addedAt?: string;
}

export interface SwarmRecord {
  workflowRevision?: string;
  historyCold?: boolean;
  historyFallback?: boolean;
  historyTaskCount?: number;
  historyGoalsTruncated?: boolean;
  historyBefore?: number;
  historyMore?: boolean;
  historyCount?: number;
  historyError?: string;
  workspaceId: string;
  ownerKey?: string;
  name: string;
  rootPath: string;
  goal: string;
  supportingKnowledge: SwarmKnowledgeFile[];
  selectedSkills: string[];
  customSkills?: SwarmSkill[];
  skillOverrides?: Record<string, string>;
  shape?: SwarmShape;
  status: SwarmStatus;
  createdAt: number;
  completedAt?: number;
  agents: SwarmAgent[];
  messages: SwarmMessage[];
  goals: SwarmGoal[];
  tasks: SwarmTask[];
  planEventIds: string[];
  removedTaskIds?: string[];
  boardProjectId?: string;
  boardTaskIds?: Record<string, string>;
  mailSecret?: string;
  projectId?: string | null;
  lazyWorkers?: boolean;
  ownBranches?: boolean;
  agentView?: SwarmAgentView;
  checkCommand?: string;
  merges?: SwarmMerge[];
}

export type SwarmApprovalMode = 'edits' | 'auto';
export type SwarmAgentView = 'terminal' | 'chat';

export interface SwarmAgentConfig {
  accountScope?: string;
  wslPlanId?: string;
  wslLinuxPath?: string;
  label: string;
  role: SwarmRole;
  agentType: string;
  autoApprove: boolean;
  launchMode: SwarmLaunchMode;
  approvalMode?: SwarmApprovalMode;
  model?: string;
  effort?: string;
  serviceTier?: string;
  roleBrief?: string;
  mailToken?: string;
  resourceNonce?: string;
}

export interface SwarmCreateRequest {
  name: string;
  nameAuto?: boolean;
  goal: string;
  rootPath: string;
  shape?: SwarmShape;
  agents: SwarmAgentConfig[];
  supportingKnowledge: SwarmKnowledgeFile[];
  selectedSkills: string[];
  customSkills?: SwarmSkill[];
  skillOverrides?: Record<string, string>;
  agentView?: SwarmAgentView;
}

export const OPERATOR_LABEL = '@operator';
export const SYSTEM_LABEL = 'SpaleStudio';

export const ROLE_LABEL: Record<SwarmRole, string> = {
  coordinator: 'Coordinator',
  builder: 'Builder',
  scout: 'Scout',
  reviewer: 'Reviewer',
  verifier: 'Verifier',
  custom: 'Custom',
};

export const ROLE_DESCRIPTION: Record<SwarmRole, string> = {
  coordinator: 'Breaks the goal into owned tasks with acceptance criteria, and resolves blockers',
  builder: 'Implements one assigned change and its tests, inside its own file scope',
  scout: 'Answers a named question about the code and returns file and symbol references',
  reviewer: 'Reads the patch against its acceptance criteria and returns findings',
  verifier: 'Runs the checks and the app, and records what passed, failed, or was never run',
  custom: 'Follows the brief you write for it',
};
