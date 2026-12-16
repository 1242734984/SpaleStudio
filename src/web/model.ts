import type { ChatItem, ChatThreadStatus } from '../shared/chat-types';
import type { AgentPrompt } from '../shared/agent-prompt';
import type { FileEntry, GitChangedFile, GitRepoStatus } from '../shared/types';
import type { RemoteItem, RemoteSession, RemoteSessionState, RemoteTranscriptPage, RemoteWorkspace } from '../renderer/lib/remote-sessions-model';
import type { SwarmAgentStatus, SwarmMessage, SwarmMessageType, SwarmRole, SwarmStatus } from '../renderer/lib/swarm/types';
import { buildChatBlocks } from '../renderer/components/swarm/chat-model';
import { tr } from '../renderer/lib/i18n-runtime';

// What the page draws from what the protocol sends. Pure, so scripts can hold it without a browser.

/** The id remote-sessions-model gives the screen of an agent whose conversation SpaleStudio cannot read. */
export const SCREEN_ITEM_ID = 'screen';
export const TRANSCRIPT_PAGE = 200;

const COMMAND_TOOLS = new Set(['Bash', 'PowerShell', 'shell', 'shell_command', 'exec_command', 'exec', 'local_shell', 'container.exec', 'unified_exec', 'command']);
const SWITCH = /^[^\n]{1,80} → [^\n]{1,80}$/;

/**
 * The rows a tile's chat would draw for the same conversation. The protocol sends a tool's name, a title that is its
 * name and argument together, and its output; a tile draws the name in bold, the argument beside it and the output
 * when opened. A terminal's command and its output become one "Run" row, as a command an agent runs is drawn.
 */
export function chatItemsOf(items: readonly RemoteItem[]): ChatItem[] {
  const out: ChatItem[] = [];
  const base = (item: RemoteItem) => ({ id: item.id, createdAt: 0, seq: out.length, streaming: false });
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (item.id === SCREEN_ITEM_ID) continue;
    if (item.role === 'user' && item.kind === 'command') {
      const output = items[index + 1]?.kind === 'output' && items[index + 1].id === `${item.id}:out` ? items[++index] : null;
      out.push({ ...base(item), kind: 'command', title: item.text ?? '', text: output?.text ?? '', status: output?.running ? null : 'completed' });
      continue;
    }
    if (item.role === 'user') { out.push({ ...base(item), kind: 'user', text: item.text ?? '' }); continue; }
    if (item.role === 'assistant' && item.kind === 'output') { out.push({ ...base(item), kind: 'command', title: '', text: item.text ?? '', status: item.running ? null : 'completed' }); continue; }
    if (item.role === 'assistant') { if (item.text?.trim()) out.push({ ...base(item), kind: 'assistant', text: item.text }); continue; }
    if (item.role === 'tool' && item.tool) {
      const tool = item.tool;
      const status = tool.status === 'ok' ? 'completed' : tool.status === 'error' ? 'failed' : null;
      const code = tool.code && typeof tool.code.text === 'string' && typeof tool.code.language === 'string' ? { code: tool.code } : {};
      if (COMMAND_TOOLS.has(tool.name)) { out.push({ ...base(item), kind: 'command', title: tool.title, text: tool.detail ?? '', status, ...code }); continue; }
      const space = tool.title.indexOf(' ');
      out.push({ ...base(item), kind: 'tool', title: space > 0 ? tool.title.slice(0, space) : tool.title || tool.name, detail: space > 0 ? tool.title.slice(space + 1) : '', text: tool.detail ?? '', status, ...code });
      continue;
    }
    const text = item.text?.trim() ?? '';
    if (text) out.push({ ...base(item), kind: 'note', text, ...(SWITCH.test(text) ? { detail: 'switch' } : {}) });
  }
  return out;
}

/** The screen of an agent is all there is when SpaleStudio cannot read its conversation. */
export const onlyScreen = (items: readonly RemoteItem[]): boolean => items.length > 0 && items.every((item) => item.id === SCREEN_ITEM_ID);

export function chatStatus(state: RemoteSessionState | undefined): ChatThreadStatus {
  return state === 'working' ? 'running' : state === 'asking' ? 'waiting' : 'idle';
}

export interface Transcript { items: RemoteItem[]; cursor: string; truncated: boolean }

/** The item a transcript cursor ends at (see encodeTranscriptCursor), or null when it ends before the first. */
export function cursorItem(cursor: string): string | null {
  const split = cursor.indexOf('|');
  if (split < 0) return null;
  try { return decodeURIComponent(cursor.slice(split + 1)) || null; } catch { return null; }
}

/**
 * A page read after `after` holds everything that follows the item that cursor ended at, settled or not, so what this
 * page kept after that item is replaced by the page. A page that starts again (reset) replaces everything.
 * Null when the page cannot be joined to what is kept: read the latest page instead.
 */
export function mergeTranscript(kept: Transcript | undefined, page: RemoteTranscriptPage, after: string | undefined): Transcript | null {
  if (!after || page.reset || !kept) return { items: page.items, cursor: page.cursor, truncated: page.truncated };
  const itemId = cursorItem(after);
  const at = itemId ? kept.items.findIndex((item) => item.id === itemId) : -1;
  if (itemId && at < 0) return null;
  return { items: [...kept.items.slice(0, at + 1), ...page.items], cursor: page.cursor, truncated: kept.truncated };
}

export interface ProjectGroup { workspace: RemoteWorkspace; sessions: RemoteSession[] }

/**
 * The agents under the project they belong to. A session says its workspace itself and its pushes keep that fresh,
 * so it is placed by that; the workspace list gives the names, folders and order.
 */
export function projectGroups(workspaces: readonly RemoteWorkspace[], sessions: readonly RemoteSession[]): ProjectGroup[] {
  const placed = new Set<string>();
  const groups = workspaces.map((workspace) => {
    const own = sessions.filter((session) => session.workspaceId === workspace.id);
    own.forEach((session) => placed.add(session.id));
    return { workspace, sessions: own };
  });
  const rest = sessions.filter((session) => !placed.has(session.id));
  if (rest.length) {
    const other = groups.find((group) => group.workspace.id === 'default');
    if (other) other.sessions.push(...rest);
    else groups.push({ workspace: { id: 'default', name: 'Other sessions', path: null, sessionIds: rest.map((s) => s.id) }, sessions: rest });
  }
  return groups.filter((group) => group.sessions.length || group.workspace.path);
}

const AFFIRMATIVE = /^\s*(?:yes|y|allow|approve|accept|proceed|continue|run it|apply)\b/i;
const NEGATIVE = /^\s*(?:no|n|deny|reject|cancel|stop|abort|quit|esc)\b/i;

/**
 * The question an agent asks, in the shape the app's answer buttons draw. The protocol sends the question and the
 * labels of its choices but not whether it asks for a permission: a choice that says yes beside one that says no is
 * taken for one, the way the tile marks its yes.
 */
export function promptOf(session: Pick<RemoteSession, 'question' | 'questionDetail' | 'choices'> & Partial<Pick<RemoteSession, 'choiceNotes'>>): AgentPrompt | null {
  if (!session.question && !session.choices.length) return null;
  const options = session.choices.map((label, index) => ({
    index: index + 1, label, keys: String(index + 1), ...(session.choiceNotes?.[index] ? { description: session.choiceNotes[index] } : {}),
    ...(label === 'Type something else' && index === session.choices.length - 1 ? { typed: true as const } : {}),
  }));
  const permission = session.choices.some((label) => AFFIRMATIVE.test(label)) && session.choices.some((label) => NEGATIVE.test(label));
  return { kind: permission ? 'permission' : 'choice', question: session.question ?? '', ...(session.questionDetail ? { detail: session.questionDetail } : {}), options };
}

export const promptKey = (session: Pick<RemoteSession, 'id' | 'question' | 'choices'>): string => [session.id, session.question ?? '', ...session.choices].join('\u0000');

export function stateWords(session: Pick<RemoteSession, 'state' | 'activity' | 'started'>): string {
  if (session.state === 'working') return session.activity || 'Working';
  if (session.state === 'asking') return 'Waiting for an answer';
  if (session.state === 'ended') return 'Ended';
  return session.started ? 'Idle' : 'Not started';
}

export const folderOf = (session: RemoteSession | null, workspace: RemoteWorkspace | null | undefined): string | null => session?.cwd || workspace?.path || null;
export const leaf = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export interface GitGroup { area: 'conflicted' | 'staged' | 'unstaged' | 'untracked'; title: string; files: GitChangedFile[] }

export function gitGroups(status: GitRepoStatus): GitGroup[] {
  const order: GitGroup[] = [
    { area: 'conflicted', title: 'Conflicts', files: [] },
    { area: 'staged', title: 'Staged', files: [] },
    { area: 'unstaged', title: 'Changes', files: [] },
    { area: 'untracked', title: 'Not tracked yet', files: [] },
  ];
  for (const file of status.files) order.find((group) => group.area === changeArea(file))?.files.push(file);
  return order.filter((group) => group.files.length);
}

export type ChangeKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'untracked' | 'conflicted';
const CHANGE_KINDS: ReadonlySet<string> = new Set(['modified', 'added', 'deleted', 'renamed', 'copied', 'untracked', 'conflicted']);
const KIND_OF_LETTER: Record<string, ChangeKind> = { M: 'modified', T: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'copied', U: 'conflicted' };

/** The group a changed file belongs in. The app names a conflict's area `conflict`. */
export function changeArea(file: { area: string }): GitGroup['area'] {
  return file.area === 'conflict' ? 'conflicted' : (file.area as GitGroup['area']);
}

/**
 * What happened to a changed file. The app sends Git's own two letters as `status` (`.M`, `A.`, `??`, `UU`): the
 * first is the staged side, the second the working folder's, and the file's `area` says which side its row is.
 */
export function changeKind(file: { status: string; area: string }): ChangeKind {
  const status = String(file.status ?? '');
  if (CHANGE_KINDS.has(status)) return status as ChangeKind;
  if (changeArea(file) === 'conflicted') return 'conflicted';
  if (status === '??' || file.area === 'untracked') return 'untracked';
  const [index, folder] = [status.charAt(0) || '.', status.charAt(1) || '.'];
  const letter = file.area === 'staged' ? (index !== '.' ? index : folder) : (folder !== '.' ? folder : index);
  return KIND_OF_LETTER[letter] ?? 'modified';
}

export function sortedEntries(entries: readonly FileEntry[]): FileEntry[] {
  return [...entries].sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export const joinPath = (dir: string, name: string): string => (dir ? `${dir.replace(/\/+$/, '')}/${name}` : name);
export const parentOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/** A name typed for a new file or a rename: one plain name, not a path that leaves the folder. */
export function nameProblem(name: string): string {
  const clean = name.trim();
  if (!clean) return 'Type a name.';
  if (clean === '.' || clean === '..' || /[\\/:*?"<>|]/.test(clean)) return 'A name cannot hold \\ / : * ? " < > | or be . or ..';
  return '';
}

export function byteSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10 * 1024 ? 1 : 0)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

// ------------------------------------------------------------------------------------------- SpaleChat and Swarm

/** A SpaleChat conversation as `overview` lists it (the native `ChatThreadSummary`; only what the page reads). */
export interface RemoteChatSummary { id: string; title: string; provider: string; cwd: string; status: ChatThreadStatus; updatedAt: number; pendingApprovals?: number; lastError?: string | null }
/** `chat.read`. */
export interface RemoteChat { id: string; title: string; provider: string; status: ChatThreadStatus; items: Array<{ id: string; kind: ChatItem['kind']; text: string; title: string | null; at: number; streaming: boolean }> }
export interface RemoteSwarmAgent { id: string; label: string; role: SwarmRole; agentType: string; status: SwarmAgentStatus; activityText?: string; errorMessage?: string; sessionId?: string | null }
/** A Swarm as `overview` lists it (`safeSwarm` without its messages). */
export interface RemoteSwarmSummary { workspaceId: string; name: string; rootPath: string; goal: string; status: SwarmStatus; createdAt: number; agents: RemoteSwarmAgent[] }
/** `swarm.read`: the Swarm with each agent's session and its newest 100 messages. */
export interface RemoteSwarm extends RemoteSwarmSummary { messages: Array<{ id: string; fromAgentId: string; toAgentId?: string | null; content: string; timestamp: number; type: SwarmMessageType }> }

/** SpaleChat's rows as its pane draws them. `chat.read` sends no approval's details, so a question waits for the window. */
export function chatThreadItems(chat: Pick<RemoteChat, 'items'>): ChatItem[] {
  return chat.items.filter((item) => item.kind !== 'approval').map((item, seq) => ({
    id: item.id, kind: item.kind, text: item.text ?? '', title: item.title, createdAt: item.at || 0, seq, streaming: !!item.streaming,
  }));
}

export function chatWords(status: ChatThreadStatus | undefined): string {
  return status === 'running' ? 'Working' : status === 'waiting' ? 'Waiting for an answer' : status === 'error' ? 'Stopped with an error' : 'Idle';
}

export function swarmWords(status: SwarmStatus | undefined): string {
  return status === 'active' ? 'Working' : status === 'completed' ? 'Done' : status === 'error' ? 'Stopped with an error' : 'Idle';
}

/** The messages a Swarm's chat shows (the window's `buildChatBlocks`), as transcript rows: who wrote to whom, then what. */
export function swarmChatItems(swarm: RemoteSwarm): ChatItem[] {
  const labels = new Map(swarm.agents.map((agent) => [agent.id, agent.label]));
  const label = (id: string | null | undefined) => (id ? labels.get(id) ?? id : null);
  const messages: SwarmMessage[] = swarm.messages.map((m) => ({
    id: m.id, workspaceId: swarm.workspaceId, fromAgentId: m.fromAgentId, fromAgentLabel: label(m.fromAgentId) ?? '', toAgentId: m.toAgentId ?? null,
    toAgentLabel: label(m.toAgentId), content: m.content, timestamp: m.timestamp, type: m.type, read: true,
  }));
  const blocks = buildChatBlocks(messages, [], swarm.agents.map((agent) => ({ id: agent.id, label: agent.label, role: agent.role, cli: agent.agentType })));
  const out: ChatItem[] = [];
  const row = (item: Omit<ChatItem, 'seq' | 'streaming'>) => out.push({ ...item, seq: out.length, streaming: false });
  for (const block of blocks) {
    if (block.kind === 'sys') { row({ id: block.key, kind: 'note', text: block.msg.content.trim(), createdAt: block.at }); continue; }
    if (block.kind !== 'run') continue;
    const who = block.mine ? null
      : block.to.kind === 'all' ? tr('From {0} to everyone', block.label)
        : block.to.kind === 'you' ? tr('From {0} to you', block.label) : tr('From {0} to {1}', block.label, block.to.label);
    const mine = block.to.kind === 'all' ? null : block.to.kind === 'you' ? null : tr('From you to {0}', block.to.label);
    const header = who ?? mine;
    if (header) row({ id: `${block.key}:who`, kind: 'note', text: header, createdAt: block.at });
    for (const message of block.messages) row({ id: message.id, kind: block.mine ? 'user' : 'assistant', text: message.content, createdAt: message.timestamp });
  }
  return out;
}

/** A message with files: what was written, then each file's path as its terminal would get it dropped in. */
export function withFiles(text: string, inserts: readonly string[]): string {
  const files = inserts.filter(Boolean).join(' ');
  if (!files) return text;
  return text ? `${text} ${files}` : files;
}

/** The most one file sent to an agent may be (`agent.attach`), and how much of it one message carries: the app's own numbers. */
export { ATTACH_MOST_BYTES, ATTACH_PART_BYTES } from '../renderer/lib/attachment-name';
/** How many files one message carries. */
export const ATTACH_MOST_FILES = 10;
