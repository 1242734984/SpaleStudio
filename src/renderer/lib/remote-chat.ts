import type { ChatEvent, ChatOp, ChatThreadSummary } from '../../shared/chat-types';
import type { CliAccountsAnswer, CliSlashCommandsAnswer, UsageLimits } from '../../shared/types';
import { AGENT_CLI_BY_ID } from '../../shared/agent-clis';
import { chatCapable, useChatStore } from '../stores/chat-store';
import { useProjectStore } from '../stores/project-store';
import { useFileExplorerStore } from '../stores/file-explorer-store';
import { chatFolder } from './chat-folder';
import { readCliSlashCommands, foundSlashCommands } from './cli-slash-commands';
import { ATTACH_MOST_BYTES, ATTACH_PART_BYTES, rawBytes } from './attachment-name';

// SpaleChat for the SpaleStudio of another computer (`chat.*` in docs/protocol.md). Its page there is the same
// SpaleChat, on a chat store whose calls come here: `chat.threads` is the window's own `chatThreads`, and
// `chat.watch` hands on the same events the window gets, as they happen.

type Params = Record<string, unknown>;
type Method = (p: Params, conn: number) => Promise<unknown> | unknown;
type Push = (conn: number, event: Record<string, unknown>) => void;

/** What SpaleChat's page asks for. Not here: what writes a file on this computer, and what only its own window needs. */
export const CHAT_OPS: ReadonlySet<ChatOp> = new Set<ChatOp>([
  'providers', 'list', 'get', 'create', 'configure', 'rename', 'attach', 'detach', 'attachment', 'artifact', 'send', 'cancel', 'approve', 'delete',
]);
const WATCH_EXPIRES_MS = 45_000;
const GATHER_MS = 40;
const UPLOADS_MOST = 8;
const UPLOAD_STALE_MS = 120_000;
const FILES_MOST = 60;

const str = (value: unknown, most: number): string => (typeof value === 'string' ? value.slice(0, most) : '');
const record = (value: unknown): Params => (value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Params) } : {});

/** Events gathered over a moment: the pieces of one answer, which come many times a second, as one piece. */
export function joinChatEvents(events: readonly ChatEvent[]): ChatEvent[] {
  const out: ChatEvent[] = [];
  for (const event of events) {
    const last = out[out.length - 1];
    if (event.type === 'delta' && last?.type === 'delta' && last.threadId === event.threadId && last.itemId === event.itemId) out[out.length - 1] = { ...last, text: last.text + event.text };
    else out.push(event);
  }
  return out;
}

const watchers = new Map<number, number>();
let off: (() => void) | null = null;
let waiting: ChatEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function flush(push: Push): void {
  timer = null;
  const events = joinChatEvents(waiting);
  waiting = [];
  const now = Date.now();
  for (const [conn, renewed] of watchers) if (now - renewed > WATCH_EXPIRES_MS) watchers.delete(conn);
  if (!watchers.size) { off?.(); off = null; return; }
  for (const conn of watchers.keys()) push(conn, { kind: 'chat-events', events });
}

function watch(conn: number, push: Push): void {
  watchers.set(conn, Date.now());
  off ??= window.spalestudio.onChatEvent?.((event) => {
    waiting.push(event);
    timer ??= setTimeout(() => flush(push), GATHER_MS);
  }) ?? null;
}

interface Upload { conn: number; thread: string; name: string; data: string[]; bytes: number; at: number }
const uploads = new Map<string, Upload>();

/** One file for a chat, in parts as `agent.attach` takes them: a line of the protocol holds no whole one. */
async function attach(conn: number, input: Params, call: Call): Promise<unknown> {
  for (const [id, upload] of uploads) if (Date.now() - upload.at > UPLOAD_STALE_MS) uploads.delete(id);
  if (typeof input.data !== 'string' || rawBytes(input.data) > ATTACH_PART_BYTES) throw new Error('A part of a file is base64 of at most 2097150 bytes.');
  let id = str(input.upload, 64);
  let upload = uploads.get(id);
  if (!id) {
    if (uploads.size >= UPLOADS_MOST) throw new Error('Too many files are on their way at once. Send them one after another.');
    id = crypto.randomUUID();
    upload = { conn, thread: str(input.id, 200), name: str(input.name, 300).trim() || 'File', data: [], bytes: 0, at: Date.now() };
    uploads.set(id, upload);
  }
  if (!upload || upload.conn !== conn) throw new Error('That file is not on its way any more. Send it again.');
  upload.data.push(input.data);
  upload.bytes += rawBytes(input.data);
  upload.at = Date.now();
  if (upload.bytes > ATTACH_MOST_BYTES) { uploads.delete(id); throw new Error('Each attachment must be 20 MiB or smaller.'); }
  if (input.more === true) return { ok: true, upload: id };
  uploads.delete(id);
  return call('attach', { id: upload.thread, name: upload.name, data: upload.data.join('') });
}

type Call = (op: ChatOp, input: Params) => Promise<Params & { ok?: boolean; error?: string }>;

/** The accounts of this computer by name: what a chip lists, and nothing of what signs them in. */
const accountNames = (answer: CliAccountsAnswer): CliAccountsAnswer => ({
  ok: answer.ok, ...(answer.error ? { error: answer.error } : {}),
  accounts: (answer.accounts ?? []).map(({ id, cli, name, kind }) => ({ id, cli, name, kind })),
  active: answer.active ?? {}, ownNames: answer.ownNames ?? {},
  // The scopes of chats alone: those of terminals are names of sessions here.
  scopes: Object.fromEntries(Object.entries(answer.scopes ?? {}).filter(([scope]) => scope.startsWith('chat:'))),
});

/** Whether a chat stands in a list: one with nothing in it yet does not. */
export const chatListed = (thread: Pick<ChatThreadSummary, 'blank' | 'status'>): boolean => !thread.blank || thread.status !== 'idle';

export function remoteChatMethods(helpers: {
  push: Push;
  projectFolder: (value: unknown) => Promise<{ path: string }>;
  knownFolders: () => string[];
}): Record<string, Method> {
  const call: Call = (op, input) => window.spalestudio.chatThreads(op, input);
  const home = () => chatFolder() || useFileExplorerStore.getState().rootPath || '';
  /** A folder to look for files in: one of a chat, or one SpaleStudio has open. */
  const looksIn = async (value: unknown): Promise<string> => {
    const path = str(value, 2000).trim();
    const same = (one: string) => one.replace(/[\\/]+$/, '').toLowerCase() === path.replace(/[\\/]+$/, '').toLowerCase();
    if (path && [home(), ...Object.values(useChatStore.getState().threads).map((thread) => thread.cwd)].some((one) => !!one && same(one))) return path;
    return (await helpers.projectFolder(path)).path;
  };
  return {
    'chat.watch': (_p, conn) => {
      watch(conn, helpers.push);
      return { ok: true, folder: home(), folders: helpers.knownFolders() };
    },
    'chat.unwatch': (_p, conn) => { watchers.delete(conn); return { ok: true }; },

    'chat.threads': async (p, conn) => {
      const op = str(p.op, 40) as ChatOp;
      if (!CHAT_OPS.has(op)) throw new Error('chat.threads does not do that.');
      const input = record(p.input);
      if (op === 'attach') return attach(conn, input, call);
      if (op === 'providers') {
        const chat = useChatStore.getState();
        return { ok: true, providers: await chat.loadProviders() };
      }
      if (op === 'create') {
        const provider = useChatStore.getState().providers.find((one) => one.provider === input.provider);
        if (provider && !chatCapable(provider)) throw new Error(provider.reason || `${provider.label} cannot chat on this computer.`);
        const projectId = useProjectStore.getState().currentProject?.metadata.id;
        return call('create', { ...input, cwd: str(input.cwd, 2000).trim(), ...(projectId ? { projectId } : {}) });
      }
      return call(op, input);
    },

    'chat.accounts': async (p) => {
      const op = str(p.op, 20);
      if (op !== 'list' && op !== 'assign' && op !== 'activate') throw new Error('Accounts are added, named and removed in SpaleStudio on their own computer.');
      const input = record(p.input);
      if (op === 'assign' && !str(input.scope, 200).startsWith('chat:')) throw new Error('Only the account of a chat is chosen this way.');
      const answer = await window.spalestudio.cliAccounts?.(op, input);
      if (!answer) throw new Error('Accounts are unavailable.');
      if (op !== 'list') void useChatStore.getState().stopIdle();
      return accountNames(answer);
    },

    'chat.limits': async (p): Promise<UsageLimits> => {
      const answer = await window.spalestudio.usageLimits?.({ cli: str(p.cli, 40), account: str(p.account, 200), force: p.force === true });
      if (!answer) throw new Error('Usage limits are unavailable.');
      return answer;
    },

    'chat.commands': async (p): Promise<CliSlashCommandsAnswer> => {
      const cli = str(p.cli, 40);
      if (!AGENT_CLI_BY_ID[cli]) throw new Error('There is no such agent.');
      const cwd = await looksIn(p.cwd);
      await readCliSlashCommands(cli, cwd);
      return { cli, cwd, pending: false, commands: foundSlashCommands(cli, cwd).map((one) => ({ ...one })) };
    },

    'chat.files': async (p) => {
      const query = str(p.query, 200).trim();
      if (!query) return { files: [] };
      const found = await window.spalestudio.fsSearch(await looksIn(p.cwd), query);
      return { files: (found ?? []).slice(0, FILES_MOST).map(({ name, path, isDirectory }) => ({ name, path, isDirectory })) };
    },
  };
}
