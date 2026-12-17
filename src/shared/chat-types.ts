export type ChatProviderId = string;

export type ChatPermissionMode = 'ask' | 'acceptEdits' | 'fullAccess' | 'readOnly';

export type ChatItemKind = 'user' | 'assistant' | 'reasoning' | 'tool' | 'command' | 'error' | 'note' | 'approval';
export type ChatItemStatus = 'inProgress' | 'completed' | 'failed';
export type ChatThreadStatus = 'idle' | 'running' | 'waiting' | 'error';

export interface ChatApprovalOption { id: string; label: string; detail?: string; destructive?: boolean; }
export interface ChatApproval {
  requestId: string;
  kind: 'tool' | 'command' | 'fileChange' | 'permission' | 'question';
  summary: string;
  detail?: string;
  options: ChatApprovalOption[];
  decision?: string;
}

export interface ChatAttachment {
  id: string;
  name: string;
  path: string;
  mimeType: string;
  size: number;
  sourcePath?: string;
}

/**
 * What a tool call ran or wrote, drawn as code when its row is opened (`components/chat/tool-code.ts`): the full
 * command, the file's content, or an edit as a diff (`language: 'diff'`). `name` is the file's name, `cut` says the
 * history held only the start of it.
 */
export interface ChatToolCode { language: string; text: string; name?: string; cut?: boolean }

export interface ChatItem {
  id: string;
  kind: ChatItemKind;
  text: string;
  code?: ChatToolCode;
  title?: string | null;
  detail?: string | null;
  status?: ChatItemStatus | null;
  streaming: boolean;
  exitCode?: number | null;
  createdAt: number;
  seq: number;
  turnId?: string | null;
  approval?: ChatApproval;
  attachments?: ChatAttachment[];
}

export interface ChatUsage { inputTokens: number; outputTokens: number; costUsd: number | null; }

export interface ChatThreadConfig {
  provider: ChatProviderId;
  cwd: string;
  model: string | null;
  effort: string | null;
  mode: ChatPermissionMode;
  plan: boolean;
}

export interface ChatThreadSummary extends ChatThreadConfig {
  id: string;
  title: string;
  status: ChatThreadStatus;
  nativeSessionId: string | null;
  createdAt: number;
  updatedAt: number;
  hasContent: boolean;
  lastError: string | null;
  usage: ChatUsage;
  activeTurnId: string | null;
  pendingApprovals: number;
  projectId?: string;
  /** Nothing of the person's is in it yet: no message, unsent text, file or name of their own. No list shows it. */
  blank?: boolean;
}

export interface ChatThread extends ChatThreadSummary {
  items: ChatItem[];
  moreItems: boolean;
  draft: string;
  draftRevision: number;
  draftAttachments?: ChatAttachment[];
}

export interface ChatModelChoice {
  id: string;
  label: string;
  detail?: string;
  isDefault?: boolean;
  efforts: Array<{ id: string; label: string; detail?: string; isDefault?: boolean }>;
}
export interface ChatProviderCapabilities {
  provider: ChatProviderId;
  label: string;
  installed: boolean;
  modelsSource: 'catalogue' | 'help' | 'binary' | 'none';
  models: ChatModelChoice[];
  modes: ChatPermissionMode[];
  supportsPlan: boolean;
  supportsResume: boolean;
  checkedAt: number;
  reason?: string;
}


export type ChatOp =
  | 'browserOwner'
  | 'providers'
  | 'models'
  | 'list'
  | 'create'
  | 'get'
  | 'rename'
  | 'configure'
  | 'draft'
  | 'attach' | 'detach' | 'attachment' | 'artifact' | 'saveAttachment'
  | 'send'
  | 'cancel'
  | 'approve'
  | 'delete'
  | 'stopIdle';

export type ChatEvent =
  | { type: 'thread'; thread: ChatThreadSummary }
  | { type: 'item'; threadId: string; item: ChatItem }
  | { type: 'delta'; threadId: string; itemId: string; text: string }
  | { type: 'turn'; threadId: string; turnId: string; status: 'started' | 'completed' | 'failed' | 'interrupted'; usage?: ChatUsage; error?: string }
  | { type: 'approval'; threadId: string; item: ChatItem }
  | { type: 'removed'; threadId: string }
  | { type: 'providers'; providers: ChatProviderCapabilities[] };

export interface ChatApi {
  chatThreads: (op: ChatOp, input: Record<string, unknown>) => Promise<Record<string, unknown> & { ok?: boolean; error?: string }>;
  onChatEvent: (callback: (event: ChatEvent) => void) => () => void;
}


export const CHAT_MODE_LABEL: Record<ChatPermissionMode, { title: string; detail: string }> = {
  ask: { title: 'Ask before acting', detail: 'Every edit and command asks here first' },
  acceptEdits: { title: 'Auto-accept edits', detail: 'Edits apply; everything else asks' },
  fullAccess: { title: 'Full access', detail: 'A turn runs to the end without asking' },
  readOnly: { title: 'Read only', detail: 'Reads and plans, changes nothing' },
};

export const CHAT_EFFORT_LABEL: Record<string, { title: string; detail: string }> = {
  none: { title: 'None', detail: 'No extended thinking' },
  low: { title: 'Low', detail: 'Answers fast, thinks little' },
  medium: { title: 'Medium', detail: 'Balanced thinking' },
  high: { title: 'High', detail: 'Thinks before it answers' },
  xhigh: { title: 'Extra High', detail: 'Longest deliberation' },
  max: { title: 'Max', detail: 'Maximum reasoning depth' },
  ultra: { title: 'Ultra', detail: 'Maximum reasoning with delegation' },
};


export function chatThreadStatusText(t: ChatThreadSummary, now: number): string {
  if (!t.hasContent) return 'Draft';
  if (t.status === 'running') return 'Working';
  if (t.status === 'waiting') return 'Approval';
  if (t.status === 'error') return 'Failed';
  const age = Math.max(0, now - t.updatedAt);
  if (age < 60_000) return 'now';
  if (age < 3_600_000) return `${Math.floor(age / 60_000)}m`;
  if (age < 86_400_000) return `${Math.floor(age / 3_600_000)}h`;
  return `${Math.floor(age / 86_400_000)}d`;
}


export function chatUsageText(usage: ChatUsage | undefined | null): string | null {
  if (!usage) return null;
  const total = (usage.inputTokens || 0) + (usage.outputTokens || 0);
  if (total === 0) return null;
  return total >= 1000 ? `${(total / 1000).toFixed(1)}k tokens` : `${total} tokens`;
}
