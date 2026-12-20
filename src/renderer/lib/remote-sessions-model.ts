import type { ChatItem, ChatToolCode } from '../../shared/chat-types';
import type { TerminalSession } from '../../shared/types';
import type { OpenEntry, OpenKind } from '../stores/open-workspaces-store';
import { isNegativeOption, pickAlwaysOption, pickOneTimeOption, type AgentPrompt, type AgentPromptOption } from '../../shared/agent-prompt';
import { tileChatItems, type HistoryMessage } from '../components/terminal/tile-chat-items';
import { workspaceTerminals } from '../stores/sidebar-rows';
import { shellKindOf } from '../components/terminal/menu/shell-quote';

export const REMOTE_PROTOCOL = 1;
export const TRANSCRIPT_LIMIT = 60;
export const TRANSCRIPT_MOST = 200;
export const SCREEN_ITEM_ID = 'screen';
export const OTHER_WORKSPACE_ID = 'default';
export const OTHER_WORKSPACE_NAME = 'Other sessions';
export const FIRST_PROMPT_RETRY = /not ready|not been confirmed|is changing|could not be confirmed|still awaiting confirmation|Terminal is not ready/i;
export const SEND_ANOTHER_WAY = /has not been confirmed/i;

export type RemoteSessionState = 'working' | 'asking' | 'idle' | 'ended';
export type RemoteToolStatus = 'running' | 'ok' | 'error';

export interface RemoteTool {
  name: string;
  title: string;
  detail?: string;
  status: RemoteToolStatus;
  added?: number;
  removed?: number;
  /** What the call ran or wrote, as the tile's chat draws it when its row is opened (at most `CODE_MOST` characters). */
  code?: ChatToolCode;
}

const CODE_MOST = 12000;
const PAGE_MOST_BYTES = 512 * 1024;

export interface RemoteItem {
  id: string;
  at: string | null;
  role: 'user' | 'assistant' | 'tool' | 'system';
  kind?: 'command' | 'output';
  text?: string;
  tool?: RemoteTool;
  truncated?: boolean;
  running?: boolean;
}

export interface RemoteSession {
  id: string;
  historyKey: string | null;
  name: string;
  cliId: string | null;
  kind: 'agent' | 'terminal';
  cwd: string | null;
  workspaceId: string | null;
  swarm: { id: string; role: string } | null;
  started: boolean;
  state: RemoteSessionState;
  activity: string | null;
  question: string | null;
  questionDetail: string | null;
  choices: string[];
  /** What the agent wrote under each of them, '' where nothing; empty when it wrote nothing at all. */
  choiceNotes: string[];
  createdAt: string;
}

export interface RemoteWorkspace { id: string; name: string; path: string | null; sessionIds: string[] }

export interface RemoteTranscriptPage { items: RemoteItem[]; cursor: string; more: boolean; reset: boolean; truncated: boolean }

export function isoTime(ms: number | null | undefined): string | null {
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
}

function oneLine(text: string, most = 120): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > most ? `${flat.slice(0, most - 1)}…` : flat;
}

function clip(text: string, most: number): string {
  return text.length > most ? `${text.slice(0, most)}…` : text;
}

const leafName = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export function screenSaysWorking(screen: string): boolean {
  const recent = screen.replace(/\s+$/, '').split(/\r?\n/).slice(-14).join('\n').slice(-1800);
  return /esc\s*(?:to\s*)?interrupt/i.test(recent) || /(?:^|\s)\p{L}{3,}(?:…|\.\.\.)\s*\(/mu.test(recent);
}

export function remoteSessionState(facts: { ended: boolean; asking: boolean; turnRunning: boolean; busyScreen: boolean }): RemoteSessionState {
  if (facts.ended) return 'ended';
  if (facts.asking) return 'asking';
  return facts.turnRunning || facts.busyScreen ? 'working' : 'idle';
}

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'apply_patch', 'edit', 'write', 'patch', 'str_replace_editor', 'str_replace_based_edit_tool']);
const READ_TOOLS = new Set(['Read', 'NotebookRead', 'read', 'view', 'read_file']);
const SEARCH_TOOLS = new Set(['Grep', 'Glob', 'LS', 'grep', 'glob', 'list', 'search', 'codebase_search']);
const LOOKUP_TOOLS = new Set(['WebFetch', 'WebSearch', 'web_search', 'webfetch', 'websearch']);
const HELPER_TOOLS = new Set(['Task', 'Agent', 'Workflow', 'spawn_agent', 'task']);

export function toolActivity(kind: 'command' | 'tool', name: string, title: string, detail: string): string {
  if (kind === 'command') return oneLine(`Running ${title || name}`);
  if (EDIT_TOOLS.has(name) || title === 'Edit') return oneLine(detail ? `Editing ${leafName(detail)}` : 'Editing files');
  if (READ_TOOLS.has(name)) return oneLine(detail ? `Reading ${leafName(detail)}` : 'Reading files');
  if (SEARCH_TOOLS.has(name)) return oneLine(detail ? `Searching ${detail}` : 'Searching the code');
  if (LOOKUP_TOOLS.has(name)) return oneLine(detail ? `Looking up ${detail}` : 'Looking something up');
  if (HELPER_TOOLS.has(name)) return 'Starting helpers';
  return oneLine(detail ? `${title || name} ${detail}` : title || name);
}

function changedLines(before: string, after: string): { added: number; removed: number } {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { added: b.length - start - end, removed: a.length - start - end };
}

function lineCount(text: string): number {
  if (!text) return 0;
  return text.split(/\r?\n/).length - (/\r?\n$/.test(text) ? 1 : 0);
}

export function editCounts(name: string, body: string): { added: number; removed: number } | null {
  if (name === 'apply_patch' || /^\*\*\* Begin Patch/m.test(body)) {
    let added = 0;
    let removed = 0;
    for (const row of body.split(/\r?\n/)) {
      if (row.startsWith('***') || row.startsWith('+++') || row.startsWith('---') || row.startsWith('@@')) continue;
      if (row.startsWith('+')) added++;
      else if (row.startsWith('-')) removed++;
    }
    return added || removed ? { added, removed } : null;
  }
  let input: Record<string, unknown> | null = null;
  try { const parsed = JSON.parse(body); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) input = parsed as Record<string, unknown>; } catch { return null; }
  if (!input) return null;
  if (name === 'Write' && typeof input.content === 'string') return { added: lineCount(input.content), removed: 0 };
  const pairs: unknown[] = name === 'MultiEdit' && Array.isArray(input.edits) ? input.edits : name === 'Edit' ? [input] : [];
  let added = 0;
  let removed = 0;
  let counted = false;
  for (const pair of pairs) {
    const edit = pair as { old_string?: unknown; new_string?: unknown } | null;
    if (typeof edit?.old_string !== 'string' || typeof edit.new_string !== 'string') continue;
    const change = changedLines(edit.old_string, edit.new_string);
    added += change.added;
    removed += change.removed;
    counted = true;
  }
  return counted ? { added, removed } : null;
}

function remoteItem(item: ChatItem, open: boolean, call: HistoryMessage | undefined, at: string | null): { item: RemoteItem; activity: string | null } {
  if (item.kind === 'user' || item.kind === 'assistant') return { item: { id: item.id, at, role: item.kind, text: item.text }, activity: null };
  if (item.kind === 'command' || item.kind === 'tool') {
    const head = call ? /^Tool: ([^\n]+)(?:\n([\s\S]*))?$/.exec(call.text) : null;
    const name = head?.[1].trim() || (item.kind === 'command' ? 'command' : item.title || 'tool');
    const detail = item.detail ?? '';
    const title = item.kind === 'command' ? item.title || name : [item.title || name, detail].filter(Boolean).join(' ');
    const status: RemoteToolStatus = item.status === 'failed' ? 'error' : item.status === 'completed' ? 'ok' : open ? 'running' : 'ok';
    const counts = head ? editCounts(name, head[2] ?? '') : null;
    const output = item.text.replace(/^(?:[ \t]*\r?\n)+|\s+$/g, '');
    const code = item.code && (item.code.text.length > CODE_MOST ? { ...item.code, text: item.code.text.slice(0, CODE_MOST), cut: true } : item.code);
    return {
      item: { id: item.id, at, role: 'tool', tool: { name, title, ...(output ? { detail: clip(output, 4000) } : {}), status, ...(counts ?? {}), ...(code ? { code } : {}) } },
      activity: status === 'running' ? toolActivity(item.kind, name, item.kind === 'command' ? title : item.title || name, detail) : null,
    };
  }
  return { item: { id: item.id, at, role: 'system', text: item.text }, activity: null };
}

export function historyTranscript(messages: readonly HistoryMessage[], options: { cwd?: string; live: boolean; at: (messageId: string) => string | null }): { items: RemoteItem[]; activity: string | null } {
  const chat = tileChatItems(messages, options.cwd);
  const calls = new Map(messages.map(message => [message.id, message]));
  let lastUser = -1;
  chat.forEach((item, index) => { if (item.kind === 'user') lastUser = index; });
  let activity: string | null = null;
  const items = chat.map((item, index) => {
    const built = remoteItem(item, options.live && index > lastUser, calls.get(item.id), options.at(item.id));
    if (built.activity) activity = built.activity;
    return built.item;
  });
  return { items, activity };
}

export function reportedTranscript(reports: readonly { id: string; role: 'user' | 'assistant'; text: string; at: number }[]): RemoteItem[] {
  return reports.map(report => ({ id: report.id, at: isoTime(report.at), role: report.role, text: report.text }));
}

export function screenTranscript(screen: string, at: number | undefined): RemoteItem[] {
  const rows = screen.replace(/\r/g, '').split('\n').map(row => row.replace(/\s+$/, ''));
  while (rows.length && !rows[rows.length - 1]) rows.pop();
  while (rows.length && !rows[0]) rows.shift();
  const text = rows.slice(-80).join('\n');
  return text ? [{ id: SCREEN_ITEM_ID, at: isoTime(at), role: 'system', text }] : [];
}

const unsettled = (item: RemoteItem): boolean => item.id === SCREEN_ITEM_ID || item.tool?.status === 'running' || item.running === true;

export function encodeTranscriptCursor(conversation: string, itemId: string): string {
  return `${encodeURIComponent(conversation)}|${encodeURIComponent(itemId)}`;
}

export function decodeTranscriptCursor(cursor: string | undefined): { conversation: string; itemId: string } | null {
  if (!cursor) return null;
  const split = cursor.indexOf('|');
  if (split < 0 || cursor.indexOf('|', split + 1) >= 0) return null;
  try {
    return { conversation: decodeURIComponent(cursor.slice(0, split)), itemId: decodeURIComponent(cursor.slice(split + 1)) };
  } catch {
    return null;
  }
}

export function transcriptLimit(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? Math.min(value, TRANSCRIPT_MOST) : TRANSCRIPT_LIMIT;
}

export function transcriptPage(conversation: string, items: readonly RemoteItem[], request: { after?: string; limit?: unknown }): RemoteTranscriptPage {
  const limit = transcriptLimit(request.limit);
  const previous = decodeTranscriptCursor(request.after);
  let start = -1;
  let reset = !!request.after;
  if (previous && previous.conversation === conversation) {
    const found = previous.itemId ? items.findIndex(item => item.id === previous.itemId) : -1;
    if (!previous.itemId || found >= 0) { start = found + 1; reset = false; }
  }
  const latest = start < 0;
  if (latest) start = Math.max(0, items.length - limit);
  const page = items.slice(start, start + limit);
  // A page travels as one message, and the control channel takes at most 1 MiB in one: past `PAGE_MOST_BYTES` the
  // newest page gives up its oldest rows and a later page its newest, so no page grows near it.
  let bytes = page.reduce((sum, item) => sum + JSON.stringify(item).length + 1, 0);
  while (page.length > 1 && bytes > PAGE_MOST_BYTES) {
    const dropped = latest ? page.shift() : page.pop();
    if (latest) start += 1;
    bytes -= JSON.stringify(dropped).length + 1;
  }
  const end = start + page.length;
  const open = items.findIndex((item, index) => index >= start && unsettled(item));
  const settled = open >= 0 && open < end ? open : end;
  return {
    items: page,
    cursor: encodeTranscriptCursor(conversation, settled > 0 ? items[settled - 1].id : ''),
    more: end < items.length,
    reset,
    truncated: latest && start > 0,
  };
}

export type PromptFamily = 'powershell' | 'cmd' | 'posix';

export interface TerminalCommand { line: number; prompt: string; command: string; output: string[]; open: boolean }

export const OUTPUT_MOST_LINES = 200;

const PROMPTS: Record<PromptFamily, RegExp> = {
  powershell: /^((?:\([^()\s]+\) )?PS [^>]*>) ?(.*)$/,
  cmd: /^((?:\([^()\s]+\) )?[A-Za-z]:\\[^>]*>)(.*)$/,
  posix: /^((?:\([^()\s]+\) )?(?:[\w.-]+@[\w.-]+(?::[^\s$#]*)?[$#]|\$)) ?(.*)$/,
};
const POSIX_PROMPT_HEAD = /^\S+@\S+ (?:MINGW|MSYS|UCRT|CLANG)\w*\b/;

export function promptFamily(shell: string | null | undefined): PromptFamily {
  const kind = shellKindOf(shell);
  return kind === 'pwsh' || kind === 'powershell' ? 'powershell' : kind === 'cmd' ? 'cmd' : 'posix';
}

function trimBlankEdges(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start].trim()) start++;
  while (end > start && !lines[end - 1].trim()) end--;
  return lines.slice(start, end);
}

export function terminalCommands(lines: readonly string[], cursorRow: number | null, family: PromptFamily): TerminalCommand[] | null {
  const prompt = PROMPTS[family];
  const marks: Array<{ line: number; prompt: string; command: string }> = [];
  lines.forEach((text, line) => {
    const match = prompt.exec(text.trimEnd());
    if (match) marks.push({ line, prompt: match[1], command: match[2].trim() });
  });
  if (!marks.length) return null;
  let last = lines.length - 1;
  while (last >= 0 && !lines[last].trim()) last--;
  const live = cursorRow ?? last;
  const commands: TerminalCommand[] = [];
  marks.forEach((mark, index) => {
    const next = marks[index + 1];
    if ((!next && mark.line >= live) || !mark.command) return;
    let output = lines.slice(mark.line + 1, next ? next.line : Math.max(last + 1, mark.line + 1)).map((line) => line.trimEnd());
    if (family === 'posix' && next && POSIX_PROMPT_HEAD.test(output[output.length - 1] ?? '')) output = output.slice(0, -1);
    commands.push({ line: mark.line, prompt: mark.prompt, command: mark.command, output: trimBlankEdges(output), open: !next });
  });
  return commands;
}

function textHash(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index++) hash = ((hash * 33) ^ text.charCodeAt(index)) >>> 0;
  return hash.toString(36);
}

export function terminalTranscript(commands: readonly TerminalCommand[], options: { at: (id: string) => string | null; mostLines?: number; screen?: string; screenAt?: number }): RemoteItem[] {
  const most = options.mostLines ?? OUTPUT_MOST_LINES;
  const items: RemoteItem[] = [];
  commands.forEach((command, index) => {
    const id = `${index}:${textHash(`${command.prompt}\n${command.command}`)}`;
    items.push({ id, at: options.at(id), role: 'user', kind: 'command', text: command.command });
    if (!command.output.length && !command.open) return;
    const outputId = `${id}:out`;
    items.push({
      id: outputId, at: options.at(outputId), role: 'assistant', kind: 'output', text: command.output.slice(-most).join('\n'),
      ...(command.output.length > most ? { truncated: true } : {}), ...(command.open ? { running: true } : {}),
    });
  });
  if (commands[commands.length - 1]?.open && options.screen) items.push(...screenTranscript(options.screen, options.screenAt));
  return items;
}

export function transcriptMark(conversation: string, items: readonly RemoteItem[]): string {
  const last = items[items.length - 1];
  const running = items.filter(item => item.tool?.status === 'running' || item.running).map(item => item.id);
  return [conversation, items.length, last?.id ?? '', last?.tool?.status ?? '', (last?.text ?? last?.tool?.detail ?? '').length, running.join(',')].join('|');
}

function choiceList(prompt: AgentPrompt): string {
  return prompt.options.map((option, index) => `${option.index || index + 1}. ${option.label}`).join('; ');
}

const answerable = (option: AgentPromptOption | null | undefined): option is AgentPromptOption => !!option && !!option.keys && !/^[\r\n]+$/.test(option.keys);
const normalLabel = (label: string): string => label.trim().toLowerCase().replace(/\s+/g, ' ');

function exactChoice(options: readonly AgentPromptOption[], wanted: string): AgentPromptOption | null {
  const found = options.filter(option => normalLabel(option.label) === normalLabel(wanted));
  return found.length === 1 ? found[0] : null;
}

function namedChoice(options: readonly AgentPromptOption[], wanted: string): AgentPromptOption | null {
  if (/^\d{1,2}$/.test(wanted)) {
    const number = Number(wanted);
    return options.find(option => option.index === number) ?? (options.every(option => option.index === 0) ? options[number - 1] ?? null : null);
  }
  const exact = exactChoice(options, wanted);
  if (exact) return exact;
  const started = options.filter(option => normalLabel(option.label).startsWith(normalLabel(wanted)));
  return started.length === 1 ? started[0] : null;
}

export function pickAnswer(prompt: AgentPrompt, answer: string): AgentPromptOption | string {
  if (!prompt.options.some(answerable)) return 'SpaleStudio could not read the choices of this question. Answer it on the computer.';
  const wanted = answer.trim();
  const word = wanted.toLowerCase();
  if (!wanted) return `Say which choice: ${choiceList(prompt)}`;
  const keyword = word === 'yes' ? pickOneTimeOption(prompt) : word === 'always' ? pickAlwaysOption(prompt) : word === 'no' ? prompt.options.find(isNegativeOption) ?? null : undefined;
  if (keyword !== undefined) {
    const found = answerable(keyword) ? keyword : exactChoice(prompt.options, wanted);
    if (answerable(found)) return found;
    const missing = word === 'yes' ? 'plain yes' : word === 'always' ? '"don\'t ask again" choice' : 'choice that refuses';
    return `This question has no ${missing}. Send one of its choices: ${choiceList(prompt)}`;
  }
  const found = namedChoice(prompt.options, wanted);
  return answerable(found) ? found : `No choice matches "${oneLine(wanted, 60)}". Choices: ${choiceList(prompt)}`;
}

const UNLISTED_KINDS: ReadonlySet<OpenKind> = new Set(['chat', 'emulator', 'dashboard', 'plugins', 'skills']);

function sharedFolder(sessions: readonly TerminalSession[]): string | null {
  const folders = new Map<string, string>();
  for (const session of sessions) {
    const cwd = session.cwd?.trim();
    const key = cwd?.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
    if (cwd && key && !folders.has(key)) folders.set(key, cwd);
  }
  return folders.size === 1 ? [...folders.values()][0] : null;
}

/**
 * What another computer's sidebar shows of this one, as one string: the SpaleSpaces open here and the terminals, each
 * with what its row is drawn from. When it changes, the computers linked to this one are told at once (`spaces`).
 */
export function spacesMark(entries: readonly Pick<OpenEntry, 'key' | 'name' | 'workspaceId' | 'swarmWorkspaceId' | 'contents'>[],
  closing: Readonly<Record<string, string>>,
  sessions: readonly Pick<TerminalSession, 'id' | 'name' | 'workspaceId' | 'cliId' | 'isActive' | 'runtimeState' | 'launchState' | 'background'>[]): string {
  return JSON.stringify([
    entries.map((one) => [one.key, one.name, one.workspaceId ?? '', one.swarmWorkspaceId ?? '', one.contents.join(','), one.key in closing]),
    sessions.map((one) => [one.id, one.name, one.workspaceId ?? '', one.cliId ?? '', one.isActive, one.runtimeState ?? '', one.launchState ?? '', !!one.background]),
  ]);
}

/**
 * The SpaleSpaces as other computers see them. One the person closed here is gone at once, as it is from the screen
 * here, while its programs are still being ended: its terminals stay in it, so they do not stand under "Other sessions".
 */
export function shownRemoteWorkspaces(input: Parameters<typeof remoteWorkspaces>[0], closing: Readonly<Record<string, string>>): RemoteWorkspace[] {
  return remoteWorkspaces(input).filter((one) => !(one.id in closing));
}

export function remoteWorkspaces(input: {
  entries: readonly OpenEntry[];
  sessions: readonly TerminalSession[];
  listed: ReadonlySet<string>;
  currentWorkspaceId: string | null;
  swarmRoots: Readonly<Record<string, string>>;
}): RemoteWorkspace[] {
  const claimed = new Set<string>();
  const workspaces: RemoteWorkspace[] = [];
  for (const entry of input.entries) {
    if (entry.contents.length && entry.contents.every(kind => UNLISTED_KINDS.has(kind))) continue;
    const own = [
      ...(entry.contents.includes('terminals') ? workspaceTerminals(input.sessions, entry.workspaceId, input.currentWorkspaceId) : []),
      ...(entry.swarmWorkspaceId ? input.sessions.filter(session => session.workspaceId === entry.swarmWorkspaceId) : []),
    ].filter(session => input.listed.has(session.id) && !claimed.has(session.id));
    for (const session of own) claimed.add(session.id);
    workspaces.push({
      id: entry.key,
      name: entry.name,
      path: sharedFolder(own) ?? (entry.swarmWorkspaceId ? input.swarmRoots[entry.swarmWorkspaceId] ?? null : null),
      sessionIds: [...new Set(own.map(session => session.id))],
    });
  }
  const rest = input.sessions.filter(session => input.listed.has(session.id) && !claimed.has(session.id));
  if (rest.length) workspaces.push({ id: OTHER_WORKSPACE_ID, name: OTHER_WORKSPACE_NAME, path: sharedFolder(rest), sessionIds: rest.map(session => session.id) });
  return workspaces;
}

export function ptyStarted(facts: { outputSeen: boolean; attached: boolean; nativeListed: boolean; native?: { pid?: number | null; isActive?: boolean } }): boolean {
  if (facts.outputSeen) return true;
  if (!facts.nativeListed) return facts.attached;
  return !!facts.native && (facts.native.pid != null || facts.native.isActive === false);
}

export function listedSession(session: TerminalSession): boolean {
  return !session.chatOwned && (session.type === 'agent' || !!session.cliId || !session.background || !!session.workspaceParked);
}
