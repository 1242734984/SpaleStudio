import { create } from 'zustand';
import { AGENT_CLI_BY_ID } from '../../shared/agent-clis';
import { useTerminalStore } from '../stores/terminal-store';
import { useEnhancedWorkspaceStore } from '../stores/enhanced-workspace-store';
import { useNotificationStore } from '../stores/notification-store';
import { terminalArchiveId } from './terminal-io';
import { subscribeTileConversations, tileConversation, tileTurnEndedAt, tileTurnRunning, watchTileConversations } from './tile-conversation';
import { interruptTile, sendToTile } from './tile-senders';
import { slashCommandName } from '../../shared/cli-slash-commands';
import type { HistoryMessage } from '../components/terminal/tile-chat-items';
import {
  addressees, answerTo, catchUp, deliveryRef, deliveryText, settled, sinceAsked, threadTitle,
  type AgentEntry, type RoomEntry, type RoomMember, type RoomThread, type YouEntry,
} from './group-chat-model';


const STORAGE_KEY = 'spale.group-chats.v1';
const MAX_THREADS = 80;
const MAX_ENTRIES = 500;
const MAX_TEXT = 24_000;
const SAVE_MS = 400;
const READABLE = new Set(['claude', 'codex']);
const FOLLOW_MS = 1_000;
const LAST_WORDS_MS = 700;
const QUIET_MS = 8_000;
const UNHEARD_MS = 45_000;
const GIVE_UP_MS = 30 * 60_000;

export const cliName = (cli: string): string => AGENT_CLI_BY_ID[cli]?.name ?? cli;

export const roomScope = (): string => useEnhancedWorkspaceStore.getState().currentWorkspaceId ?? 'default';
export const useRoomScope = (): string => useEnhancedWorkspaceStore((s) => s.currentWorkspaceId) ?? 'default';

interface Saved { threads: Record<string, RoomThread>; current: Record<string, string>; listOpen: boolean }
interface GroupChatState extends Saved {
  shown: Record<string, boolean>;
  show: (scope: string, shown: boolean) => void;
  open: (scope: string, id: string | null) => void;
  rename: (id: string, title: string) => void;
  remove: (id: string) => void;
  setListOpen: (open: boolean) => void;
}

function load(): Saved {
  const saved: Saved = { threads: {}, current: {}, listOpen: false };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const read = raw ? JSON.parse(raw) as Partial<Saved> : null;
    if (!read || typeof read !== 'object') return saved;
    for (const thread of Object.values(read.threads ?? {})) {
      if (!thread || typeof thread.id !== 'string' || typeof thread.scope !== 'string' || !Array.isArray(thread.entries)) continue;
      saved.threads[thread.id] = settled({ ...thread, title: String(thread.title ?? 'Group chat'), createdAt: Number(thread.createdAt) || 0, updatedAt: Number(thread.updatedAt) || 0 });
    }
    for (const [scope, id] of Object.entries(read.current ?? {})) if (typeof id === 'string' && saved.threads[id]?.scope === scope) saved.current[scope] = id;
    saved.listOpen = read.listOpen === true;
  } catch { }
  return saved;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function saveSoon(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    try {
      const { threads, current, listOpen } = useGroupChat.getState();
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ threads, current, listOpen }));
    } catch { }
  }, SAVE_MS);
}

function bounded(threads: Record<string, RoomThread>, current: Record<string, string>): Record<string, RoomThread> {
  const all = Object.values(threads);
  if (all.length <= MAX_THREADS) return threads;
  const onShow = new Set(Object.values(current));
  const kept = all.sort((a, b) => b.updatedAt - a.updatedAt).filter((thread, at) => at < MAX_THREADS || onShow.has(thread.id));
  return Object.fromEntries(kept.map((thread) => [thread.id, thread]));
}

export const useGroupChat = create<GroupChatState>()((set, get) => ({
  ...load(),
  shown: {},
  show: (scope, shown) => { if (!!get().shown[scope] !== shown) set({ shown: { ...get().shown, [scope]: shown } }); },
  open: (scope, id) => {
    const current = { ...get().current };
    if (id && get().threads[id]?.scope === scope) current[scope] = id; else delete current[scope];
    set({ current });
    saveSoon();
  },
  rename: (id, title) => {
    const thread = get().threads[id];
    const next = title.replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!thread || !next || next === thread.title) return;
    set({ threads: { ...get().threads, [id]: { ...thread, title: next } } });
    saveSoon();
  },
  remove: (id) => {
    const thread = get().threads[id];
    if (!thread) return;
    const threads = { ...get().threads }; delete threads[id];
    const current = { ...get().current };
    if (current[thread.scope] === id) delete current[thread.scope];
    for (const [memberId, jobs] of queues) queues.set(memberId, jobs.filter((job) => job.threadId !== id));
    set({ threads, current });
    saveSoon();
  },
  setListOpen: (open) => { if (open !== get().listOpen) { set({ listOpen: open }); saveSoon(); } },
}));

function change(threadId: string, entries: (entries: RoomEntry[]) => RoomEntry[], touch = true): void {
  const state = useGroupChat.getState();
  const thread = state.threads[threadId];
  if (!thread) return;
  const next = entries(thread.entries);
  if (next === thread.entries) return;
  useGroupChat.setState({ threads: { ...state.threads, [threadId]: { ...thread, entries: next.length > MAX_ENTRIES ? next.slice(-MAX_ENTRIES) : next, updatedAt: touch ? Date.now() : thread.updatedAt } } });
  saveSoon();
}
function patch(threadId: string, entryId: string, with_: Partial<AgentEntry>): void {
  change(threadId, (entries) => {
    const at = entries.findIndex((entry) => entry.id === entryId);
    const entry = entries[at];
    if (!entry || entry.kind !== 'agent') return entries;
    if ((Object.keys(with_) as Array<keyof AgentEntry>).every((key) => entry[key] === with_[key])) return entries;
    const next = entries.slice();
    next[at] = { ...entry, ...with_ };
    return next;
  });
}
const entryOf = (threadId: string, entryId: string): AgentEntry | null => {
  const entry = useGroupChat.getState().threads[threadId]?.entries.find((candidate) => candidate.id === entryId);
  return entry?.kind === 'agent' ? entry : null;
};

let serial = 0;
const newId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${(++serial).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;


export interface RoomTransport {
  state(memberId: string): 'gone' | 'stopped' | 'busy' | 'free';
  send(memberId: string, text: string): Promise<void>;
  running(memberId: string): boolean;
  endedSince(memberId: string, since: number): boolean;
  readable(memberId: string): boolean;
  answer(memberId: string, ref: string): Promise<{ heard: boolean; text: string; rows?: HistoryMessage[] } | null>;
  stop(memberId: string): void;
  subscribe(listener: () => void): () => void;
}

const sessionOf = (id: string) => useTerminalStore.getState().sessions.find((session) => session.id === id);
const archiveOf = (id: string): string | undefined => terminalArchiveId(id) ?? sessionOf(id)?.archiveId;
const turnRunning = (id: string): boolean => { const session = sessionOf(id); return !!session && tileTurnRunning(id, archiveOf(id), session.cliId ?? 'claude'); };
const asking = (id: string): boolean => useNotificationStore.getState().notifications.some((n) => n.sessionId === id && !!n.prompt);

interface Reader { conversation: string; cursor?: string; messages: HistoryMessage[]; reading: boolean }
const readers = new Map<string, Reader>();
const KEEP_HEARD = 400;

async function hear(memberId: string, cli: string, nativeId: string): Promise<HistoryMessage[]> {
  const conversation = `${cli}\u0000${nativeId}`;
  let reader = readers.get(memberId);
  if (!reader || reader.conversation !== conversation) { reader = { conversation, messages: [], reading: false }; readers.set(memberId, reader); }
  if (reader.reading) return reader.messages;
  reader.reading = true;
  try {
    for (let page = 0; page < (reader.cursor ? 8 : 80); page++) {
      const result = await window.spalestudio.providerHistoryRead({ provider: cli, id: nativeId, live: true, ...(reader.cursor ? { cursor: reader.cursor } : {}) });
      const seen = new Set(reader.messages.map((message) => message.id));
      for (const message of result.messages ?? []) if (!seen.has(message.id)) reader.messages.push(message);
      if (result.nextCursor) reader.cursor = result.nextCursor;
      if (!result.more) break;
    }
    if (reader.messages.length > KEEP_HEARD) reader.messages = reader.messages.slice(-KEEP_HEARD);
  } catch { } finally {
    reader.reading = false;
  }
  return reader.messages;
}

const tiles: RoomTransport = {
  state: (id) => {
    const session = sessionOf(id);
    if (!session) return 'gone';
    if (session.isActive === false) return 'stopped';
    return turnRunning(id) || asking(id) ? 'busy' : 'free';
  },
  send: (id, text) => sendToTile(id, text),
  running: (id) => { const session = sessionOf(id); return !!session && session.isActive !== false && turnRunning(id); },
  endedSince: (id, since) => { const session = sessionOf(id); return !!session && tileTurnEndedAt(id, archiveOf(id), session.cliId ?? '') >= since; },
  readable: (id) => READABLE.has(sessionOf(id)?.cliId ?? ''),
  answer: async (id, ref) => {
    const session = sessionOf(id);
    const cli = session?.cliId ?? '';
    const nativeId = session && READABLE.has(cli) ? tileConversation(id, archiveOf(id), cli) : null;
    if (!nativeId) return null;
    const heard = await hear(id, cli, nativeId);
    return { ...answerTo(heard, ref), rows: sinceAsked(heard, ref) };
  },
  stop: (id) => interruptTile(id),
  subscribe: (listener) => {
    watchTileConversations();
    const offs = [subscribeTileConversations(listener), useNotificationStore.subscribe(listener), useTerminalStore.subscribe(listener)];
    return () => { for (const off of offs) off(); };
  },
};

const transports = new Map<string, RoomTransport>();
const transportOf = (scope: string): RoomTransport => transports.get(scope) ?? transports.get(scope.slice(0, scope.indexOf(':') + 1)) ?? tiles;
const listening = new Set<RoomTransport>();
export function registerRoomTransport(scope: string, transport: RoomTransport): void {
  if (transports.get(scope) === transport) return;
  transports.set(scope, transport);
  if (!listening.has(transport)) { listening.add(transport); transport.subscribe(pump); }
}


export const useRoomRows = create<Record<string, HistoryMessage[]>>()(() => ({}));
const keepRows = (entryId: string, rows: HistoryMessage[] | null): void => {
  const known = useRoomRows.getState();
  if (rows ? known[entryId]?.length === rows.length && known[entryId].at(-1)?.id === rows.at(-1)?.id : !known[entryId]) return;
  const next = { ...known };
  if (rows) next[entryId] = rows; else delete next[entryId];
  useRoomRows.setState(next, true);
};

interface Job { scope: string; threadId: string; entryId: string; memberId: string; ref: string; text: string; command?: boolean }
const queues = new Map<string, Job[]>();
const answering = new Map<string, Job>();
const sending = new Set<string>();

function pump(): void {
  for (const [memberId, jobs] of queues) {
    if (!jobs.length) { queues.delete(memberId); continue; }
    if (sending.has(memberId) || answering.has(memberId)) continue;
    const via = transportOf(jobs[0].scope);
    const state = via.state(memberId);
    if (state === 'gone' || state === 'stopped') {
      queues.delete(memberId);
      for (const job of jobs) patch(job.threadId, job.entryId, { state: 'failed', error: state === 'stopped' ? 'This agent has stopped. Start it again in its tab, then send again.' : 'This agent is no longer here.' });
      continue;
    }
    if (state === 'busy') continue;
    const job = jobs.shift()!;
    sending.add(memberId);
    via.send(memberId, job.text).then(() => {
      sending.delete(memberId);
      if (!entryOf(job.threadId, job.entryId)) { pump(); return; }
      if (job.command) { patch(job.threadId, job.entryId, { state: 'elsewhere', at: Date.now(), error: undefined }); pump(); return; }
      answering.set(memberId, job);
      patch(job.threadId, job.entryId, { state: 'working', at: Date.now(), error: undefined });
      follow(job);
    }, (error: unknown) => {
      sending.delete(memberId);
      patch(job.threadId, job.entryId, { state: 'failed', error: error instanceof Error ? error.message : String(error) });
      pump();
    });
  }
}


function follow(job: Job): void {
  const via = transportOf(job.scope);
  const began = Date.now();
  let sawTurn = false, heard = false, lastText = '', changedAt = began, ended = 0, over = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let off = () => {};
  const settle = (state: AgentEntry['state'], text: string) => {
    if (over) return;
    over = true;
    if (timer) clearTimeout(timer);
    off();
    if (answering.get(job.memberId) === job) answering.delete(job.memberId);
    keepRows(job.entryId, null);
    patch(job.threadId, job.entryId, { state, text: text.slice(0, MAX_TEXT) });
    pump();
  };
  const look = async () => {
    if (over) return;
    timer = undefined;
    if (!entryOf(job.threadId, job.entryId)) { settle('done', lastText); return; }
    const running = via.running(job.memberId);
    const endReported = via.endedSince(job.memberId, began);
    if (running) { sawTurn = true; ended = 0; } else if (!ended && (sawTurn || endReported)) ended = Date.now();
    const answer = await via.answer(job.memberId, job.ref);
    if (over) return;
    if (answer) {
      heard = heard || answer.heard;
      if (answer.rows) keepRows(job.entryId, answer.rows);
      if (answer.text !== lastText) { lastText = answer.text; changedAt = Date.now(); patch(job.threadId, job.entryId, { text: lastText.slice(0, MAX_TEXT) }); }
    }
    const now = Date.now();
    const state = via.state(job.memberId);
    const gone = state === 'gone' || state === 'stopped';
    if (ended && now - ended >= LAST_WORDS_MS) { settle(lastText.trim() ? 'done' : 'elsewhere', lastText); return; }
    if (!running && !sawTurn && heard && lastText.trim() && now - changedAt >= QUIET_MS) { settle('done', lastText); return; }
    if (gone || (!running && !sawTurn && !heard && now - began >= UNHEARD_MS) || now - began >= GIVE_UP_MS) { settle(lastText.trim() ? 'done' : 'elsewhere', lastText); return; }
    timer = setTimeout(() => { void look(); }, ended ? LAST_WORDS_MS : FOLLOW_MS);
  };
  off = via.subscribe(() => { if (over || !timer) return; clearTimeout(timer); timer = setTimeout(() => { void look(); }, 60); });
  timer = setTimeout(() => { void look(); }, 400);
}

let watching = false;
function watch(): void {
  if (watching) return;
  watching = true;
  tiles.subscribe(pump);
}


export interface RoomSend { scope: string; text: string; members: readonly RoomMember[]; toIds?: readonly string[] }

export function sayInRoom({ scope, text, members, toIds }: RoomSend): string | null {
  const said = text.trim();
  if (!said || !members.length) return null;
  watch();
  const read = addressees(said, members);
  const ids = toIds ? members.map((member) => member.id).filter((id) => toIds.includes(id)) : read.ids;
  if (!ids.length) return null;
  const everyone = members.length > 1 && ids.length === members.length;
  const state = useGroupChat.getState();
  let thread = state.threads[state.current[scope] ?? ''];
  const now = Date.now();
  if (!thread || thread.scope !== scope) {
    thread = { id: newId('gc'), scope, title: threadTitle(said), createdAt: now, updatedAt: now, entries: [] };
    const current = { ...state.current, [scope]: thread.id };
    useGroupChat.setState({ threads: bounded({ ...state.threads, [thread.id]: thread }, current), current });
  }
  const before = thread.entries;
  const command = slashCommandName(said) !== null;
  const you: YouEntry = { id: newId('y'), kind: 'you', at: now, text: said, toIds: ids, toNames: ids.map((id) => members.find((member) => member.id === id)!.name), everyone };
  const answers: AgentEntry[] = [];
  for (const id of ids) {
    const me = members.find((member) => member.id === id)!;
    const ref = deliveryRef();
    const entry: AgentEntry = { id: newId('a'), kind: 'agent', at: now, memberId: id, name: me.name, cli: me.cli, ref, text: '', state: 'queued', ...(command ? { command } : {}) };
    answers.push(entry);
    const job: Job = { scope, threadId: thread.id, entryId: entry.id, memberId: id, ref, command,
      text: command ? said : deliveryText({ me, members, toIds: ids, everyone, text: said, ref, since: catchUp(before, me.name), cliName }) };
    queues.set(id, [...(queues.get(id) ?? []), job]);
  }
  change(thread.id, (entries) => [...entries, you, ...answers]);
  pump();
  return thread.id;
}

export function answeringInRoom(scope: string, memberId: string): boolean {
  const state = useGroupChat.getState();
  const thread = state.threads[state.current[scope] ?? ''];
  return !!thread?.entries.some((entry) => entry.kind === 'agent' && entry.memberId === memberId && entry.state === 'working' && transportOf(scope).readable(memberId));
}

export function sendAgain(threadId: string, entryId: string, members: readonly RoomMember[]): boolean {
  const thread = useGroupChat.getState().threads[threadId];
  const at = thread?.entries.findIndex((entry) => entry.id === entryId) ?? -1;
  const failed = thread?.entries[at];
  if (!thread || !failed || failed.kind !== 'agent' || failed.state !== 'failed') return false;
  const me = members.find((member) => member.name === failed.name);
  let youAt = at;
  while (youAt >= 0 && thread.entries[youAt].kind !== 'you') youAt--;
  const you = thread.entries[youAt];
  if (!me || !you || you.kind !== 'you') return false;
  watch();
  const ref = deliveryRef();
  patch(threadId, entryId, { state: 'queued', error: undefined, ref, text: '', memberId: me.id, cli: me.cli });
  const toIds = members.filter((member) => you.toNames.includes(member.name)).map((member) => member.id);
  const command = slashCommandName(you.text) !== null;
  const job: Job = { scope: thread.scope, threadId, entryId, memberId: me.id, ref, command,
    text: command ? you.text.trim() : deliveryText({ me, members, toIds, everyone: you.everyone, text: you.text, ref, since: catchUp(thread.entries.slice(0, youAt), me.name), cliName }) };
  queues.set(me.id, [...(queues.get(me.id) ?? []), job]);
  pump();
  return true;
}

export function takeBack(threadId: string, entryId: string): string | null {
  const entry = entryOf(threadId, entryId);
  if (!entry || entry.state !== 'queued') return null;
  const jobs = queues.get(entry.memberId) ?? [];
  if (!jobs.some((job) => job.entryId === entryId)) return null;
  queues.set(entry.memberId, jobs.filter((job) => job.entryId !== entryId));
  let words: string | null = null;
  change(threadId, (entries) => {
    const at = entries.findIndex((candidate) => candidate.id === entryId);
    let from = at;
    while (from >= 0 && entries[from].kind !== 'you') from--;
    let to = at + 1;
    while (to < entries.length && entries[to].kind !== 'you') to++;
    const you = entries[from];
    if (you?.kind === 'you' && to - from === 2) { words = you.text; return [...entries.slice(0, from), ...entries.slice(to)]; }
    return entries.filter((candidate) => candidate.id !== entryId);
  });
  return words;
}

export function stopAnswer(scope: string, memberId: string): void { transportOf(scope).stop(memberId); }
