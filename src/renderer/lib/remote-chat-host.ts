import type { ChatEvent, ChatItem, ChatOp, ChatProviderCapabilities, ChatThreadSummary } from '../../shared/chat-types';
import type { CliAccountsAnswer, CliSlashCommandsAnswer, UsageLimits } from '../../shared/types';
import type { SshComputer } from './ssh-computers';
import { createChatStore, lastChatAgent, sortedChatThreads, type ChatApi } from '../stores/chat-store';
import { createCliAccounts } from '../stores/cli-accounts-store';
import { createUsageLimits } from '../stores/usage-limits-store';
import { useRemoteStudio } from '../stores/remote-studio-store';
import { useSettingsStore } from '../stores/settings-store';
import { useToastStore } from '../stores/toast-store';
import { pickFolder } from '../components/common/FolderPicker';
import { ATTACH_PART_BYTES, rawBytes } from './attachment-name';
import { createChatPreferences } from './chat-preferences';
import type { ChatHost } from './chat-host';
import { slashCommandsOf } from './cli-slash-commands';
import { heardChats } from './other-spaces';
import { folderAsTyped, foldersOn } from './space-on-computer';

// SpaleChat on another computer. Nothing is drawn here: its page is the one SpaleChat of `components/chat`, on a chat
// store of that computer's own, whose calls go to the SpaleStudio there (`chat.threads`) and whose events come from it.

type Params = Record<string, unknown>;
type Answer = Params & { ok?: boolean; error?: string };

const RENEW_MS = 20_000;
const UNKNOWN = /does not do that/i;
/** What an older SpaleStudio there (one from before its chats could be used from here) cannot be asked. */
export const OLDER = (name: string): string => `The SpaleStudio on ${name} is an older version and cannot do that from here. Update it there first.`;

const said = (failure: unknown): string => String((failure as Error)?.message ?? failure).replace(/^Error:\s*/, '');
export const reachOf = (computer: SshComputer) => ({ id: computer.id, host: computer.host, user: computer.user, port: computer.port ?? 0, keyFile: useSettingsStore.getState().settings.sshKeyFile ?? '' });

/** Unsent text for that computer's chats: it stays here, so it never meets what is being written there. */
function draftsOf(computerId: string) {
  const key = (id: string) => `spalestudio.chatDraft.${computerId}.${id}`;
  return {
    get: (id: string) => { try { return localStorage.getItem(key(id)) ?? ''; } catch { return ''; } },
    set: (id: string, value: string) => { try { if (value) localStorage.setItem(key(id), value); else localStorage.removeItem(key(id)); } catch { /* the store has it for as long as the window is open */ } },
  };
}

/**
 * The chats of a SpaleStudio older than `chat.threads`, through what it does have: `overview`, `chat.read`,
 * `chat.send` and `chat.create`. What it has no way for is refused with the reason, and SpaleChat shows that.
 */
export function olderChatApi(name: string, call: (method: string, params?: Params) => Promise<any>): { api: ChatApi; changed: (emit: (event: ChatEvent) => void) => Promise<void>; folder: () => Promise<string> } {
  const seqs = new Map<string, number>();
  const open = new Map<string, string>();
  // How much it tells of a chat depends on how old it is: what it leaves out is as in a chat where nothing was chosen.
  const rows = async (): Promise<ChatThreadSummary[]> => ((await call('overview')).chats ?? []).map((one: Partial<ChatThreadSummary>) => ({
    title: 'Chat', provider: 'claude', cwd: '', model: null, effort: null, mode: 'ask', plan: false, status: 'idle', nativeSessionId: null, createdAt: one.updatedAt ?? 0, updatedAt: 0,
    hasContent: true, lastError: null, usage: { inputTokens: 0, outputTokens: 0, costUsd: null }, activeTurnId: null, pendingApprovals: 0, ...one,
  }));
  const read = async (id: string): Promise<{ summary: ChatThreadSummary; items: ChatItem[] }> => {
    const [chat, all] = await Promise.all([call('chat.read', { id }), rows()]);
    const summary = all.find((one) => one.id === id);
    if (!summary) throw new Error('That conversation is not there any more.');
    const items = (chat.items ?? []).map((item: { id: string; kind: ChatItem['kind']; text: string; title?: string | null; at: number; streaming: boolean }): ChatItem => {
      const key = `${id} ${item.id}`;
      if (!seqs.has(key)) seqs.set(key, seqs.size + 1);
      return { id: item.id, kind: item.kind === 'approval' ? 'note' : item.kind, text: item.kind === 'approval' ? `${item.title || item.text || 'The agent asks something.'} Answer it on ${name}.` : item.text, title: item.title, createdAt: item.at ?? 0, seq: seqs.get(key)!, streaming: !!item.streaming };
    });
    return { summary: { ...summary, status: chat.status ?? summary.status }, items };
  };
  const api: ChatApi = async (op, input) => {
    const id = String(input.id ?? '');
    if (op === 'list') return { ok: true, threads: await rows() };
    if (op === 'providers') {
      const listed: Array<{ id: string; name: string }> = (await call('create.options')).providers ?? [];
      return { ok: true, providers: listed.map((one): ChatProviderCapabilities => ({ provider: one.id, label: one.name, installed: true, modelsSource: 'none', models: [], modes: ['ask'], supportsPlan: false, supportsResume: true, checkedAt: Date.now() })) };
    }
    if (op === 'get') {
      const { summary, items } = await read(id);
      open.set(id, JSON.stringify(items));
      return { ok: true, thread: { ...summary, items: input.before ? [] : items, moreItems: false, draft: '', draftRevision: 0 } };
    }
    if (op === 'create') {
      const made = await call('chat.create', { provider: input.provider, cwd: input.cwd, ...(input.title ? { title: input.title } : {}) });
      const { summary, items } = await read(made.id);
      open.set(made.id, JSON.stringify(items));
      return { ok: true, thread: { ...summary, items, moreItems: false, draft: '', draftRevision: 0 } };
    }
    if (op === 'send') {
      if (Array.isArray(input.attachments) && input.attachments.length) throw new Error(OLDER(name));
      return await call('chat.send', { id, text: input.text }) as Answer;
    }
    throw new Error(OLDER(name));
  };
  return {
    api,
    changed: async (emit) => {
      for (const [id, before] of open) {
        try {
          const { summary, items } = await read(id);
          const text = JSON.stringify(items);
          if (text !== before) { open.set(id, text); for (const item of items) emit({ type: 'item', threadId: id, item }); }
          emit({ type: 'thread', thread: summary });
        } catch { open.delete(id); }
      }
    },
    folder: async () => String((await call('create.options')).folders?.[0] ?? ''),
  };
}

export interface RemoteChatHost extends ChatHost {
  /** Keeps the chats of that computer live for as long as a page of them is open. */
  use: () => () => void;
  /** The SpaleStudio there is older and has only part of SpaleChat for another computer. */
  older: () => boolean;
}

const hosts = new Map<string, RemoteChatHost>();

/** SpaleChat of that computer: one for as long as the window is open, so its page opens where it was left. */
export function remoteChatHost(computer: SshComputer): RemoteChatHost {
  const key = `${computer.id} ${computer.name} ${computer.user}@${computer.host}:${computer.port ?? ''}`;
  const have = hosts.get(key);
  if (have) return have;
  const { name } = computer;

  const call = async (method: string, params: Params = {}): Promise<any> => {
    if (!window.spalestudio.remoteCall) throw new Error('This build cannot reach another SpaleStudio yet.');
    return window.spalestudio.remoteCall(name, method, params);
  };
  let home = '';
  let older: ReturnType<typeof olderChatApi> | null = null;
  let link: Promise<void> | null = null;
  const listeners = new Set<(event: ChatEvent) => void>();
  const emit = (event: ChatEvent) => { for (const listener of [...listeners]) listener(event); };

  /** Reaches that computer once and stays connected; asked again after the connection ended. */
  const reach = (): Promise<void> => {
    link ??= (async () => {
      if (!window.spalestudio.remoteConnect) throw new Error('This build cannot reach another SpaleStudio yet.');
      await window.spalestudio.remoteConnect(reachOf(computer), name);
      try {
        const told = await call('chat.watch');
        older = null;
        home = String(told?.folder || told?.folders?.[0] || '');
      } catch (failure) {
        if (!UNKNOWN.test(said(failure))) throw failure;
        older = olderChatApi(name, call);
        home = await older.folder().catch(() => '');
      }
    })().catch((failure) => { link = null; throw new Error(said(failure)); });
    return link;
  };

  const attach = async (input: Params): Promise<Answer> => {
    if (typeof input.data !== 'string') throw new Error(`A file on this computer is sent to ${name} when it is dropped or chosen here.`);
    const size = ATTACH_PART_BYTES / 3 * 4;
    let upload: string | undefined;
    for (let at = 0; ; at += size) {
      const data = input.data.slice(at, at + size);
      const more = at + size < input.data.length && rawBytes(data) > 0;
      const answer: Answer & { upload?: string } = await call('chat.threads', { op: 'attach', input: { id: input.id, name: input.name, data, more, ...(upload ? { upload } : {}) } });
      if (!more) return answer;
      upload = answer.upload;
    }
  };
  const api: ChatApi = async (op: ChatOp, input) => {
    if (op === 'stopIdle') return { ok: true };
    await reach();
    const result: Answer = older ? await older.api(op, input) : op === 'attach' ? await attach(input) : await call('chat.threads', { op, input });
    if (!result || result.ok === false || result.error) throw new Error(result?.error || `SpaleChat on ${name} could not ${op}.`);
    return result;
  };

  const preferences = createChatPreferences(`spalestudio.chat-preferences.${computer.id}`);
  const store = createChatStore({
    api,
    preferences,
    ofProject: false,
    providersKey: `spale.chat-providers.${computer.id}`,
    drafts: draftsOf(computer.id),
    listen: (take) => { listeners.add(take); return () => { listeners.delete(take); }; },
  });

  /** Everything that may have changed while nobody here was listening. */
  const readAgain = async (): Promise<void> => {
    const state = store.getState();
    await state.loadList();
    const id = store.getState().selectedId;
    if (!id || !store.getState().items[id]) return;
    try {
      const { thread } = await api('get', { id }) as Answer & { thread: ChatThreadSummary & { items: ChatItem[] } };
      const { items, ...summary } = thread;
      for (const item of items) emit({ type: 'item', threadId: id, item });
      emit({ type: 'thread', thread: summary });
    } catch (failure) { store.getState().setError(id, said(failure)); }
  };

  let olderTimer: ReturnType<typeof setTimeout> | null = null;
  const heard = (message: { computer?: string; event?: Params }): void => {
    if (message?.computer !== name || !message.event) return;
    const event = message.event as { kind?: string; events?: ChatEvent[] };
    if (event.kind === 'chat-events') { for (const one of event.events ?? []) emit(one); return; }
    if (event.kind === 'closed') { link = null; return; }
    if (event.kind === 'chat' && older && !olderTimer) olderTimer = setTimeout(() => { olderTimer = null; void store.getState().loadList(); void older?.changed(emit).catch(() => undefined); }, 200);
  };

  let users = 0;
  let stop: (() => void) | null = null;
  const use = (): (() => void) => {
    users += 1;
    if (users === 1) {
      const off = window.spalestudio.onRemoteEvent?.(heard);
      const sidebar = store.subscribe((state, before) => { if (state.listLoaded && !state.listError && state.threads !== before.threads) heardChats(computer.id, sortedChatThreads(state.threads).filter((one) => !state.isBlank(one.id))); });
      store.getState().wire();
      void reach().then(readAgain).catch((failure) => store.setState({ listLoaded: true, listError: said(failure) }));
      const renew = setInterval(() => {
        // A connection that ended is made again by the next renewal, and what happened meanwhile is read.
        if (link) { if (!older) void call('chat.watch').catch(() => { link = null; }); }
        else void reach().then(readAgain).catch(() => undefined);
      }, RENEW_MS);
      stop = () => { off?.(); sidebar(); clearInterval(renew); if (link && !older) void call('chat.unwatch').catch(() => undefined); link = null; };
    }
    let done = false;
    return () => { if (done) return; done = true; users -= 1; if (!users) { stop?.(); stop = null; } };
  };

  const show = (id: string | null) => {
    store.getState().select(id);
    const remote = useRemoteStudio.getState();
    if (remote.computer?.id === computer.id) remote.go({ kind: 'chat', ...(id ? { id } : {}) });
  };
  const notOlder = async <T,>(method: string, params: Params): Promise<T> => {
    await reach();
    if (older) throw new Error(OLDER(name));
    return call(method, params);
  };

  const host: RemoteChatHost = {
    computer: name,
    computerId: computer.id,
    store,
    api,
    preferences,
    accounts: createCliAccounts((op, input) => notOlder<CliAccountsAnswer>('chat.accounts', { op, input }), () => undefined),
    limits: createUsageLimits((input) => notOlder<UsageLimits>('chat.limits', input)),
    open: (id) => show(id),
    startNew: async (cwd) => {
      const blank = store.getState().blankChat(cwd);
      if (blank) { show(blank); return blank; }
      store.getState().select(null);
      try {
        await reach();
        const providers = await store.getState().loadProviders();
        const last = lastChatAgent(store.getState().threads, cwd, store.getState().selectedId);
        const config = preferences.preferredChatConfig(providers, home, last);
        const made = await store.getState().create({ ...config, cwd: cwd || config.cwd });
        show(made.id);
        return made.id;
      } catch (failure) {
        useToastStore.getState().addToast('error', `New chat: ${said(failure)}`);
        return null;
      }
    },
    folder: () => preferences.useChatPreferencesStore.getState().preferences.folder || home,
    resolveFolder: async (_startIn, signal) => {
      const known = preferences.useChatPreferencesStore.getState().preferences.folder || home;
      if (known) return known;
      const picked = await pickFolder({ title: `Where should your chats on ${name} live?`, confirmLabel: 'Use this folder', key: `chatHome.${computer.id}`, there: foldersOn(computer) });
      if (!picked || signal?.aborted) return null;
      preferences.rememberChatFolder(folderAsTyped(picked));
      return folderAsTyped(picked);
    },
    pickFolder: async (options) => {
      const picked = await pickFolder({ ...options, key: `${options.key ?? 'chatFolder'}.${computer.id}`, there: foldersOn(computer) });
      return picked ? folderAsTyped(picked) : null;
    },
    findFiles: async (root, query) => (await notOlder<{ files: Array<{ name: string; path: string; isDirectory: boolean }> }>('chat.files', { cwd: root, query })).files ?? [],
    saveAttachment: async (threadId, attachment, path) => {
      const { data } = await api('attachment', { id: threadId, attachmentId: attachment.id, raw: true });
      if (typeof data !== 'string') throw new Error(OLDER(name));
      const written = await window.spalestudio.fsWriteFileBase64(path, data);
      if (!written?.success) throw new Error(written?.error || 'The file was not written.');
    },
    use,
    older: () => !!older,
  };
  slashCommandsOf(name, (cli, cwd) => notOlder<CliSlashCommandsAnswer>('chat.commands', { cli, cwd }));
  for (const known of [...hosts.keys()]) if (known.startsWith(`${computer.id} `)) hosts.delete(known);
  hosts.set(key, host);
  return host;
}
