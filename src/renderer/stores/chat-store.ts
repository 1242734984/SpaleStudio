import { chatPreferencesHere, preferredChatConfig, type ChatPreferencesOf } from '../lib/chat-preferences';
import { useMemo } from 'react';
import { create } from 'zustand';
import type {
  ChatAttachment, ChatEvent, ChatItem, ChatOp, ChatPermissionMode, ChatProviderCapabilities, ChatThread, ChatThreadConfig, ChatThreadSummary, ChatUsage,
} from '../../shared/chat-types';
import {
  chatDraftKey, draftByteLength, MAX_AGENT_DRAFT_BYTES, observeAgentDraftRevision, pendingDrafts, replaceAgentDraftRevision,
  saveDraft, trackPendingAgentSend, waitForAgentDraftSave,
} from '../components/terminal/agent-session-gui-drafts';
import { useProjectStore } from './project-store';


export const CHAT_ITEMS_IN_MEMORY = 400;
export const CHAT_PROVIDERS_FRESH_MS = 10 * 60 * 1000;
export const CHAT_DRAFT_DEBOUNCE_MS = 600;
const LIST_LIMIT = 100;
const OLDER_PAGE = 100;

export interface ChatDraftState {
  value: string;
  loaded: boolean;
  error: string;
}

export type ChatBusy = 'attachment' | 'send' | 'configuration' | 'cancel' | 'approve' | undefined;

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const openProjectId = (): string | null => useProjectStore.getState().currentProject?.metadata.id ?? null;
const inProject = (projectId?: string | null): Record<string, string> => (projectId ? { projectId } : {});

const deletedIds = new Set<string>();
const deleted = (id: string): boolean => deletedIds.has(id);

type BridgeAnswer = Record<string, unknown> & { ok?: boolean; error?: string };
export async function api(op: ChatOp, input: Record<string, unknown>): Promise<BridgeAnswer> {
  const bridge = window.spalestudio?.chatThreads;
  if (typeof bridge !== 'function') throw new Error('SpaleChat is unavailable in this window.');
  const result = await bridge(op, input);
  if (op === 'delete' && result?.ok === true && !result.error && typeof input.id === 'string') deletedIds.add(input.id);
  if (!result || result.ok === false || result.error) throw new Error(result?.error || `SpaleChat could not ${op}.`);
  return result;
}

export type ChatApi = (op: ChatOp, input: Record<string, unknown>) => Promise<BridgeAnswer>;

/** Where a chat store has its chats: on this computer, or in the SpaleStudio of another one (`lib/remote-chat-host.ts`). */
export interface ChatSource {
  api: ChatApi;
  /** Hands over every event of those chats; null while there is nothing to listen to. */
  listen: (take: (event: ChatEvent) => void) => (() => void) | null;
  preferences: ChatPreferencesOf;
  /** This computer lists the chats of the project that is open; another one's list is its own. */
  ofProject: boolean;
  providersKey: string;
  /** Unsent text. This computer saves it with the chat; for another one it stays in this window's own storage. */
  drafts?: { get: (id: string) => string; set: (id: string, value: string) => void };
}

const summaryOf = (thread: ChatThread): ChatThreadSummary => {
  const { items: _items, moreItems: _more, draft: _draft, draftRevision: _revision, ...summary } = thread;
  return summary;
};

const bySeq = (a: ChatItem, b: ChatItem) => a.seq - b.seq;

function upsert(list: ChatItem[], item: ChatItem): ChatItem[] {
  const index = list.findIndex(existing => existing.id === item.id);
  if (index >= 0) {
    const next = list.slice();
    next[index] = item;
    return next;
  }
  const next = [...list, item];
  if (next.length > 1 && item.seq < next[next.length - 2].seq) next.sort(bySeq);
  return next;
}

export const chatProviderLabel = (providers: ChatProviderCapabilities[], id: string): string =>
  providers.find(p => p.provider === id)?.label || (id ? id.charAt(0).toUpperCase() + id.slice(1) : 'Agent');

export const chatCapable = (p: ChatProviderCapabilities): boolean => p.installed && p.modes.length > 0;

export function chatDefaultConfig(providers: ChatProviderCapabilities[], cwd: string, preferred?: string | null): ChatThreadConfig {
  return preferredChatConfig(providers, cwd, preferred);
}

export const sortedChatThreads = (threads: Record<string, ChatThreadSummary>): ChatThreadSummary[] =>
  Object.values(threads).sort((a, b) => b.updatedAt - a.updatedAt);

const placeKey = (path: string): string => path.replace(/[\\/]+$/, '').toLowerCase();
/** The agent a new chat starts with when none was chosen before: the last one used in that folder, else in the chat on show, else the newest. */
export function lastChatAgent(threads: Record<string, ChatThreadSummary>, folder?: string | null, selectedId?: string | null): string | null {
  const newest = sortedChatThreads(threads);
  return (folder ? newest.find(thread => placeKey(thread.cwd) === placeKey(folder)) : undefined)?.provider
    ?? (selectedId ? threads[selectedId]?.provider : undefined) ?? newest[0]?.provider ?? null;
}

/** The chats a list shows, newest first: every one but those with nothing in them. */
export function useListedChats(useStore: ChatStore): ChatThreadSummary[] {
  const threads = useStore(s => s.threads);
  const blank = useStore(s => Object.keys(s.threads).filter(s.isBlank).join(' '));
  return useMemo(() => {
    const hidden = new Set(blank.split(' '));
    return sortedChatThreads(threads).filter(thread => !hidden.has(thread.id));
  }, [threads, blank]);
}

export type ChatDraftAttachment = ChatAttachment & { previewUrl?: string; uploading?: boolean; uploadError?: string };
export interface ChatPendingSend {
  item: ChatItem & { attachments: ChatDraftAttachment[] };
  phase: 'uploading' | 'sending' | 'sent';
  turnId?: string;
}

interface ChatState {
  threads: Record<string, ChatThreadSummary>;
  items: Record<string, ChatItem[]>;
  moreItems: Record<string, boolean>;
  /** How many tokens the agent wrote in the turn that runs now, by chat. Nothing for a turn whose start was not seen. */
  turnTokens: Record<string, number>;
  drafts: Record<string, ChatDraftState>;
  attachments: Record<string, ChatDraftAttachment[]>;
  outgoing: Record<string, ChatPendingSend | undefined>;
  errors: Record<string, string>;
  busy: Record<string, ChatBusy>;
  selectedId: string | null;
  pendingCreation: number | null;
  beginCreation: (intent: number) => void;
  finishCreation: (intent: number, id?: string) => void;
  providers: ChatProviderCapabilities[];
  providersAt: number;
  providersLoading: boolean;
  listLoaded: boolean;
  listError: string;

  wire: () => void;
  loadProviders: (force?: boolean) => Promise<ChatProviderCapabilities[]>;
  loadList: () => Promise<void>;
  open: (id: string) => Promise<void>;
  loadOlder: (id: string) => Promise<void>;
  select: (id: string | null) => void;
  setDraft: (id: string, value: string) => void;
  persistDraft: (id: string) => Promise<void>;
  reloadDraft: (id: string) => Promise<void>;
  create: (config: ChatThreadConfig, title?: string) => Promise<ChatThreadSummary>;
  send: (id: string, text: string) => Promise<boolean>;
  attach: (id: string, input: {name?: string; data?: string; path?: string}) => Promise<void>;
  stageFiles: (id: string, files: File[], paths?: string[]) => Promise<void>;
  detach: (id: string, attachmentId: string) => Promise<void>;
  cancel: (id: string) => Promise<void>;
  approve: (id: string, requestId: string, decision: string) => Promise<void>;
  rename: (id: string, title: string) => Promise<void>;
  configure: (id: string, patch: Partial<Pick<ChatThreadConfig, 'provider' | 'model' | 'effort' | 'mode' | 'plan' | 'cwd'>>) => Promise<void>;
  remove: (id: string) => Promise<boolean>;
  stopIdle: () => Promise<void>;
  /** Nothing of the person's is in that chat yet, so no list shows it. */
  isBlank: (id: string) => boolean;
  /** The chat with nothing in it that is there already, of `cwd` when one is named. */
  blankChat: (cwd?: string) => string | null;
  setError: (id: string, message: string) => void;
  dismissError: (id: string) => void;
  handleEvent: (event: ChatEvent) => void;
}

const draftTimers = new Map<string, number>();
const attachmentUploads = new Map<string, Promise<ChatDraftAttachment>>();
function releaseAttachmentPreviews(attachments: readonly ChatDraftAttachment[]): void {
  for (const url of new Set(attachments.map(a => a.previewUrl).filter(Boolean))) {
    setTimeout(() => URL.revokeObjectURL(url!), 1000);
  }
}
function readUploadFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}
const PROVIDERS_CACHE_KEY = 'spale.chat-providers.v1';
function loadCachedProviders(key: string): { providers: ChatProviderCapabilities[]; at: number } {
  try {
    const raw = localStorage.getItem(key);
    const value = raw ? JSON.parse(raw) : null;
    if (value && Array.isArray(value.providers) && typeof value.at === 'number')
      return { providers: value.providers as ChatProviderCapabilities[], at: value.at };
  } catch { }
  return { providers: [], at: 0 };
}
function saveCachedProviders(key: string, providers: ChatProviderCapabilities[]): void {
  try {
    const text = JSON.stringify({ providers, at: Date.now() });
    if (text.length <= 256 * 1024) localStorage.setItem(key, text);
  } catch { }
}

export function createChatStore(source: ChatSource) {
  const { api, preferences: { beginChatPreferenceChange, rememberChatPreferences }, ofProject, providersKey, drafts: ownDrafts } = source;
  const cachedProviders = loadCachedProviders(providersKey);
  let wired: (() => void) | null = null;
  /** What each running turn's chat had written before it. */
  const turnFrom = new Map<string, number>();
  let projectWired: (() => void) | null = null;
  let providersInFlight: Promise<ChatProviderCapabilities[]> | null = null;
  const currentProjectId = (): string | null => (ofProject ? openProjectId() : null);
  return create<ChatState>()((rawSet, get) => {
  const set: typeof rawSet = (partial: any, replace?: any) => rawSet((state: ChatState) => {
    const patch = typeof partial === 'function' ? partial(state) : partial;
    const ids = deletedIds;
    if (!ids.size) return patch;
    const clean = { ...patch };
    for (const key of ['threads', 'items', 'moreItems', 'drafts', 'attachments', 'outgoing', 'errors', 'busy'] as const) {
      if (!clean[key]) continue;
      const value = { ...clean[key] };
      for (const id of Object.keys(value)) if (ids.has(id)) delete value[id];
      clean[key] = value;
    }
    if ('selectedId' in clean && clean.selectedId && ids.has(clean.selectedId)) clean.selectedId = null;
    return clean;
  }, replace);
  return ({
  threads: {},
  items: {},
  moreItems: {},
  turnTokens: {},
  drafts: {},
  attachments: {},
  outgoing: {},
  errors: {},
  busy: {},
  selectedId: null,
  pendingCreation: null,
  providers: cachedProviders.providers,
  providersAt: cachedProviders.at,
  providersLoading: false,
  listLoaded: false,
  listError: '',

  wire: () => {
    if (!projectWired && ofProject) {
      let listed = currentProjectId();
      projectWired = useProjectStore.subscribe(state => {
        const next = state.currentProject?.metadata.id ?? null;
        if (next === listed) return;
        listed = next;
        set({ threads: {}, selectedId: null, pendingCreation: null, listLoaded: false, listError: '' });
        if (next) void get().loadList();
      });
    }
    if (wired) return;
    wired = source.listen(event => { get().handleEvent(event); });
  },

  loadProviders: async (force = false) => {
    const state = get();
    if (!force && state.providers.length && Date.now() - state.providersAt < CHAT_PROVIDERS_FRESH_MS) return state.providers;
    if (providersInFlight) return providersInFlight;
    set({ providersLoading: true });
    providersInFlight = (async () => {
      try {
        const result = await api('providers', {});
        const providers = Array.isArray(result.providers) ? (result.providers as ChatProviderCapabilities[]) : [];
        set({ providers, providersAt: Date.now(), providersLoading: false });
        saveCachedProviders(providersKey, providers);
        return providers;
      } catch (error) {
        set({ providersLoading: false });
        throw error;
      } finally { providersInFlight = null; }
    })();
    return providersInFlight;
  },

  loadList: async () => {
    const project=currentProjectId();
    try {
      const result = await api('list', { limit: LIST_LIMIT, ...inProject(project) });
      if (project !== currentProjectId()) return;
      const listed = Array.isArray(result.threads) ? (result.threads as ChatThreadSummary[]) : [];
      set(state => {
        const threads: Record<string, ChatThreadSummary> = {};
        for (const thread of listed) threads[thread.id] = state.threads[thread.id] && state.threads[thread.id].updatedAt > thread.updatedAt ? state.threads[thread.id] : thread;
        return { threads, listLoaded: true, listError: '' };
      });
    } catch (error) {
      set({ listLoaded: true, listError: errorText(error) });
    }
  },

  open: async id => {
    if (deleted(id) || get().items[id]) return;
    try {
      const result = await api('get', { id });
      if (deleted(id)) return;
      const thread = result.thread as ChatThread;
      if (!thread || thread.id !== id) throw new Error('This chat could not be read.');
      const key = chatDraftKey(id);
      let draftError = '';
      if (!ownDrafts) { try { observeAgentDraftRevision(key, thread.draftRevision); } catch (error) { draftError = errorText(error); } }
      const pending = ownDrafts ? { value: ownDrafts.get(id), error: '' } : pendingDrafts.get(key);
      set(state => ({
        threads: { ...state.threads, [id]: summaryOf(thread) },
        items: { ...state.items, [id]: thread.items.slice(-CHAT_ITEMS_IN_MEMORY) },
        attachments: { ...state.attachments, [id]: thread.draftAttachments ?? [] },
        moreItems: { ...state.moreItems, [id]: thread.moreItems || thread.items.length > CHAT_ITEMS_IN_MEMORY },
        drafts: { ...state.drafts, [id]: { value: pending?.value ?? thread.draft ?? '', loaded: true, error: pending?.error ?? draftError } },
      }));
    } catch (error) {
      get().setError(id, errorText(error));
    }
  },

  loadOlder: async id => {
    const current = get().items[id];
    if (!current?.length || !get().moreItems[id]) return;
    try {
      const result = await api('get', { id, before: current[0].seq, limit: OLDER_PAGE });
      const thread = result.thread as ChatThread;
      set(state => {
        const known = new Set((state.items[id] ?? []).map(item => item.id));
        const older = thread.items.filter(item => !known.has(item.id));
        return {
          items: { ...state.items, [id]: [...older, ...(state.items[id] ?? [])].sort(bySeq) },
          moreItems: { ...state.moreItems, [id]: thread.moreItems },
        };
      });
    } catch (error) {
      get().setError(id, errorText(error));
    }
  },

  beginCreation: intent => set({ selectedId: null, pendingCreation: intent }),
  finishCreation: (intent, id) => {
    if (get().pendingCreation !== intent) return;
    set({ pendingCreation: null, ...(id && !deleted(id) ? { selectedId: id } : {}) });
  },
  select: id => {
    if (id && deleted(id)) return;
    set({ selectedId: id, pendingCreation: null });
    if (id) void get().open(id);
  },

  setDraft: (id, value) => {
    if (deleted(id)) return;
    if (ownDrafts) ownDrafts.set(id, value); else pendingDrafts.set(chatDraftKey(id), { value });
    const tooLong = draftByteLength(value) > MAX_AGENT_DRAFT_BYTES;
    set(state => ({ drafts: { ...state.drafts, [id]: { value, loaded: state.drafts[id]?.loaded ?? false, error: tooLong ? 'Draft exceeds 16 KiB. Shorten it before saving or sending.' : '' } } }));
    if (ownDrafts) return;
    const timer = draftTimers.get(id);
    if (timer) window.clearTimeout(timer);
    draftTimers.set(id, window.setTimeout(() => { draftTimers.delete(id); void get().persistDraft(id); }, CHAT_DRAFT_DEBOUNCE_MS));
  },

  persistDraft: async id => {
    if (deleted(id)) return;
    const key = chatDraftKey(id);
    if (!get().drafts[id]?.loaded || !pendingDrafts.has(key)) return;
    try {
      await saveDraft(key);
      set(state => (state.drafts[id] ? { drafts: { ...state.drafts, [id]: { ...state.drafts[id], error: '' } } } : {}));
    } catch (error) {
      set(state => (state.drafts[id] ? { drafts: { ...state.drafts, [id]: { ...state.drafts[id], error: errorText(error) } } } : {}));
    }
  },

  reloadDraft: async id => {
    if (deleted(id)) return;
    const key = chatDraftKey(id);
    try {
      const confirmed = await window.spalestudio.showConfirmDialog('Reload saved draft?', 'This replaces the text in this window with the saved draft. Local edits in this window will be discarded.', 'Reload saved draft');
      if (!confirmed) return;
      await waitForAgentDraftSave(key);
      const result = await api('get', { id, limit: 1 });
      if (deleted(id)) return;
      const thread = result.thread as ChatThread;
      replaceAgentDraftRevision(key, thread.draftRevision);
      set(state => ({ drafts: { ...state.drafts, [id]: { value: thread.draft ?? '', loaded: true, error: '' } } }));
    } catch (error) {
      set(state => (state.drafts[id] ? { drafts: { ...state.drafts, [id]: { ...state.drafts[id], error: errorText(error) } } } : {}));
    }
  },

  create: async (config, title) => {
    const result = await api('create', { ...config, ...(title ? { title } : {}), ...inProject(currentProjectId()) });
    const thread = result.thread as ChatThread;
    if (!thread?.id) throw new Error('The chat could not be created.');
    const key = chatDraftKey(thread.id);
    if (!ownDrafts) { try { observeAgentDraftRevision(key, thread.draftRevision ?? 0); } catch { } }
    set(state => ({
      threads: { ...state.threads, [thread.id]: summaryOf(thread) },
      items: { ...state.items, [thread.id]: thread.items ?? [] },
      attachments: { ...state.attachments, [thread.id]: thread.draftAttachments ?? [] },
      moreItems: { ...state.moreItems, [thread.id]: false },
      drafts: { ...state.drafts, [thread.id]: { value: '', loaded: true, error: '' } },
    }));
    return summaryOf(thread);
  },

  attach: async (id, input) => {
    const result = await api('attach', {id, ...input});
    const attachment = result.attachment as ChatAttachment;
    if (!attachment?.id) throw new Error('The file could not be attached.');
    set(s => ({attachments: {...s.attachments, [id]: [...(s.attachments[id] ?? []), attachment]}}));
  },

  stageFiles: async (id, files, paths = []) => {
    const inputs = [...files.map(file => ({ file, path: '' })), ...paths.map(path => ({ file: undefined, path }))];
    const staged: ChatDraftAttachment[] = inputs.map(({ file, path }) => ({
      id: `upload:${crypto.randomUUID()}`, name: file?.name ?? path.split(/[\\/]/).pop() ?? 'File',
      path, size: file?.size ?? 0, mimeType: file?.type || 'application/octet-stream', uploading: true,
      previewUrl: file?.type.startsWith('image/') ? URL.createObjectURL(file) : undefined,
    }));
    set(s => ({ attachments: { ...s.attachments, [id]: [...(s.attachments[id] ?? []), ...staged] } }));
    let previous: Promise<unknown> = Promise.resolve();
    const work = staged.map((attachment, index) => {
      const task = previous.then(async () => {
        const { file, path } = inputs[index];
        const result = await api('attach', { id, ...(file ? { name: file.name, data: await readUploadFile(file) } : { path }) });
        const native = result.attachment as ChatAttachment;
        if (!native?.id) throw new Error(`Could not upload ${attachment.name}`);
        const ready: ChatDraftAttachment = { ...native, previewUrl: attachment.previewUrl };
        set(s => {
          const outgoing = s.outgoing[id];
          return {
            attachments: { ...s.attachments, [id]: (s.attachments[id] ?? []).map(a => a.id === attachment.id ? ready : a) },
            ...(outgoing ? { outgoing: { ...s.outgoing, [id]: { ...outgoing, item: { ...outgoing.item, attachments: outgoing.item.attachments.map(a => a.id === attachment.id ? ready : a) } } } } : {}),
          };
        });
        return ready;
      }).catch(error => {
        const message = errorText(error);
        set(s => ({ attachments: { ...s.attachments, [id]: (s.attachments[id] ?? []).map(a => a.id === attachment.id ? { ...a, uploading: false, uploadError: message } : a) } }));
        throw error;
      }).finally(() => { attachmentUploads.delete(attachment.id); });
      attachmentUploads.set(attachment.id, task);
      previous = task.catch(() => {});
      return task;
    });
    await trackPendingAgentSend(Promise.allSettled(work).then(results => {
      const failed = results.find(r => r.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
    }));
  },

  detach: async (id, attachmentId) => {
    try {
      const attachment = get().attachments[id]?.find(a => a.id === attachmentId);
      if (!attachmentId.startsWith('upload:')) await trackPendingAgentSend(api('detach', {id, attachmentId}));
      if (attachment) releaseAttachmentPreviews([attachment]);
      set(s => ({attachments: {...s.attachments, [id]: (s.attachments[id] ?? []).filter(a => a.id !== attachmentId)}}));
    } catch(error) { get().setError(id, errorText(error)); }
  },

  send: async (id, text) => {
    const message = text;
    const state = get();
    const thread = state.threads[id];
    const attachments = state.attachments[id] ?? [];
    if (!thread || (!message.trim() && !attachments.length) || state.busy[id]) return false;
    if (thread.status === 'running' || thread.status === 'waiting') { get().setError(id, 'The agent is still working. Stop it, or send when it is done.'); return false; }
    if (draftByteLength(message) > MAX_AGENT_DRAFT_BYTES) { get().setError(id, 'A message is at most 16 KiB. Shorten it before sending.'); return false; }
    const requestId = crypto.randomUUID();
    const ready = Promise.all(attachments.map(a => attachmentUploads.get(a.id) ?? (a.uploadError ? Promise.reject(new Error(a.uploadError)) : Promise.resolve(a))));
    void ready.catch(() => {});
    set(s => ({ busy: { ...s.busy, [id]: 'send' }, errors: { ...s.errors, [id]: '' }, outgoing: { ...s.outgoing, [id]: {
      phase: attachments.length ? 'uploading' : 'sending',
      item: { id: `pending:${requestId}`, kind: 'user', text: message, attachments, streaming: false, createdAt: Date.now(), seq: (s.items[id]?.at(-1)?.seq ?? 0) + 1 },
    } } }));
    return trackPendingAgentSend((async () => {
      const key = chatDraftKey(id);
      try {
        const timer = draftTimers.get(id);
        if (timer) { window.clearTimeout(timer); draftTimers.delete(id); }
        if (pendingDrafts.has(key)) await saveDraft(key);
        const uploaded = await ready;
        if (deleted(id)) return false;
        set(s => ({ outgoing: { ...s.outgoing, [id]: s.outgoing[id] ? { ...s.outgoing[id]!, phase: 'sending' } : undefined } }));
        const result = await api('send', { id, text: message, requestId, attachments: uploaded.map(a => a.id) });
        releaseAttachmentPreviews(uploaded);
        if (deleted(id)) return false;
        set(s => ({
          attachments: { ...s.attachments, [id]: (s.attachments[id] ?? []).filter(a => !uploaded.some(sent => sent.id === a.id)) },
          outgoing: { ...s.outgoing, [id]: s.outgoing[id] ? { ...s.outgoing[id]!, turnId: result.turnId as string } : undefined },
        }));
        set(s => ({
          threads: s.threads[id] ? { ...s.threads, [id]: { ...s.threads[id], status: 'running', hasContent: true, lastError: null } } : s.threads,
        }));
        if ((get().drafts[id]?.value ?? '') === text) {
          if (ownDrafts) ownDrafts.set(id, ''); else pendingDrafts.set(key, { value: '' });
          set(s => ({ drafts: { ...s.drafts, [id]: { value: '', loaded: true, error: '' } } }));
          void get().persistDraft(id);
        }
        return true;
      } catch (error) {
        set(s => ({ outgoing: { ...s.outgoing, [id]: undefined } }));
        get().setError(id, errorText(error));
        return false;
      } finally {
        set(s => ({ busy: { ...s.busy, [id]: undefined } }));
      }
    })());
  },

  cancel: async id => {
    if (get().busy[id] === 'cancel') return;
    set(s => ({ busy: { ...s.busy, [id]: 'cancel' } }));
    try { await api('cancel', { id }); }
    catch (error) { get().setError(id, errorText(error)); }
    finally { set(s => ({ busy: { ...s.busy, [id]: undefined } })); }
  },

  approve: async (id, requestId, decision) => {
    try {
      await api('approve', { id, requestId, decision });
      set(s => {
        const list = s.items[id];
        if (!list) return {};
        return { items: { ...s.items, [id]: list.map(item => item.approval?.requestId === requestId && !item.approval.decision ? { ...item, approval: { ...item.approval, decision } } : item) } };
      });
    } catch (error) {
      get().setError(id, errorText(error));
    }
  },

  rename: async (id, title) => {
    const clean = title.trim();
    if (!clean) return;
    try {
      const result = await api('rename', { id, title: clean });
      const thread = result.thread as ChatThreadSummary | undefined;
      set(s => ({ threads: { ...s.threads, [id]: thread ?? { ...s.threads[id], title: clean } } }));
    } catch (error) {
      get().setError(id, errorText(error));
    }
  },

  configure: async (id, patch) => {
    if (!get().threads[id] || get().busy[id] || deleted(id)) return;
    const change = beginChatPreferenceChange();
    set(s => ({ busy: { ...s.busy, [id]: 'configuration' } }));
    try {
      const result = await api('configure', { id, ...patch });
      const thread = result.thread as ChatThreadSummary | undefined;
      if (result.ok !== true || !thread || thread.id !== id || Object.entries(patch).some(([key, value]) => thread[key as keyof ChatThreadConfig] !== value)) {
        throw new Error(patch.cwd !== undefined ? 'The working folder could not be saved. Your draft was kept.' : 'The chat settings could not be saved. Your previous choices were kept.');
      }
      if (deleted(id)) return;
      set(s => ({ threads: { ...s.threads, [id]: thread } }));
      rememberChatPreferences(thread.provider, patch, get().providers, change);
    } catch (error) {
      get().setError(id, errorText(error));
    } finally {
      set(s => ({ busy: { ...s.busy, [id]: undefined } }));
    }
  },

  remove: async id => {
    try {
      const result = await api('delete', { id });
      if (result.ok !== true) throw new Error('SpaleChat did not confirm deletion.');
    } catch (error) {
      get().setError(id, errorText(error));
      return false;
    }
    const timer = draftTimers.get(id);
    if (timer) { window.clearTimeout(timer); draftTimers.delete(id); }
    pendingDrafts.delete(chatDraftKey(id));
    get().handleEvent({ type: 'removed', threadId: id });
    return true;
  },

  stopIdle: async () => {
    try { await api('stopIdle', {}); } catch { }
  },

  isBlank: id => {
    const s = get(), thread = s.threads[id];
    return !!thread?.blank && thread.status === 'idle' && !thread.hasContent && !s.outgoing[id] && !s.attachments[id]?.length
      && !(s.drafts[id]?.loaded ? s.drafts[id].value : ownDrafts?.get(id));
  },
  blankChat: cwd => {
    const s = get();
    return sortedChatThreads(s.threads).find(thread => s.isBlank(thread.id) && (!cwd || placeKey(thread.cwd) === placeKey(cwd)))?.id ?? null;
  },

  setError: (id, message) => set(s => ({ errors: { ...s.errors, [id]: message } })),
  dismissError: id => set(s => {
    const errors = { ...s.errors, [id]: '' };
    const thread = s.threads[id];
    return thread?.lastError ? { errors, threads: { ...s.threads, [id]: { ...thread, lastError: null } } } : { errors };
  }),

  handleEvent: event => {
    switch (event.type) {
      case 'thread': {
        const thread = event.thread;
        if (!thread?.id) return;
        if (ofProject && thread.projectId && thread.projectId !== currentProjectId()) return;
        set(s => {
          const from = turnFrom.get(thread.id), wrote = from === undefined ? 0 : (thread.usage?.outputTokens ?? 0) - from;
          return { threads: { ...s.threads, [thread.id]: thread }, ...(wrote > 0 && wrote !== s.turnTokens[thread.id] ? { turnTokens: { ...s.turnTokens, [thread.id]: wrote } } : {}) };
        });
        return;
      }
      case 'item':
      case 'approval': {
        const { threadId, item } = event;
        if (!item?.id) return;
        const pending = get().outgoing[threadId];
        const sent = pending && item.kind === 'user' && pending.phase === 'sending'
          && (pending.turnId ? pending.turnId === item.turnId : item.text === pending.item.text
            && item.seq >= pending.item.seq
            && (item.attachments ?? []).map(a => a.id).sort().join(',') === pending.item.attachments.map(a => a.id).sort().join(','));
        set(s => {
          const list = s.items[threadId];
          const patch: Partial<ChatState> = sent ? { outgoing: { ...s.outgoing, [threadId]: undefined } } : {};
          if (list) {
            let next = upsert(list, item);
            let more = s.moreItems[threadId] ?? false;
            if (next.length > CHAT_ITEMS_IN_MEMORY) { next = next.slice(-CHAT_ITEMS_IN_MEMORY); more = true; }
            patch.items = { ...s.items, [threadId]: next };
            if (more !== s.moreItems[threadId]) patch.moreItems = { ...s.moreItems, [threadId]: more };
          }
          const thread = s.threads[threadId];
          if (thread) {
            const waiting = event.type === 'approval' && !item.approval?.decision;
            patch.threads = { ...s.threads, [threadId]: { ...thread, hasContent: true, blank: false, updatedAt: Math.max(thread.updatedAt, item.createdAt || 0), ...(waiting ? { status: 'waiting' as const } : {}) } };
          }
          return patch;
        });
        return;
      }
      case 'delta': {
        const { threadId, itemId, text } = event;
        if (!text) return;
        set(s => {
          const list = s.items[threadId];
          if (!list) return {};
          const index = list.findIndex(item => item.id === itemId);
          if (index < 0) return {};
          const next = list.slice();
          next[index] = { ...next[index], text: next[index].text + text, streaming: true };
          return { items: { ...s.items, [threadId]: next } };
        });
        return;
      }
      case 'turn': {
        const { threadId, turnId, status, usage, error } = event;
        if (status === 'started') turnFrom.set(threadId, get().threads[threadId]?.usage?.outputTokens ?? 0); else turnFrom.delete(threadId);
        set(s => {
          const thread = s.threads[threadId];
          const patch: Partial<ChatState> = {};
          if (s.turnTokens[threadId]) { patch.turnTokens = { ...s.turnTokens }; delete patch.turnTokens[threadId]; }
          if (thread) {
            const ended = status !== 'started';
            patch.threads = {
              ...s.threads,
              [threadId]: {
                ...thread,
                status: status === 'started' ? 'running' : status === 'failed' ? 'error' : 'idle',
                activeTurnId: ended ? null : turnId,
                hasContent: true,
                lastError: status === 'failed' ? (error || 'The agent could not finish this turn.') : status === 'started' ? null : thread.lastError,
                pendingApprovals: ended ? 0 : thread.pendingApprovals,
                usage: usage ?? thread.usage,
                updatedAt: Date.now(),
              },
            };
          }
          const list = s.items[threadId];
          if (list && status !== 'started' && list.some(item => item.streaming && (item.turnId ?? turnId) === turnId)) {
            patch.items = { ...s.items, [threadId]: list.map(item => item.streaming && (item.turnId ?? turnId) === turnId ? { ...item, streaming: false } : item) };
          }
          return patch;
        });
        return;
      }
      case 'removed': {
        const { threadId } = event;
        deletedIds.add(threadId);
        const timer = draftTimers.get(threadId);
        if (timer) { window.clearTimeout(timer); draftTimers.delete(threadId); }
        pendingDrafts.delete(chatDraftKey(threadId));
        ownDrafts?.set(threadId, '');
        set(s => {
          const threads = { ...s.threads }; delete threads[threadId];
          const items = { ...s.items }; delete items[threadId];
          const moreItems = { ...s.moreItems }; delete moreItems[threadId];
          const drafts = { ...s.drafts }; delete drafts[threadId];
          releaseAttachmentPreviews(s.attachments[threadId] ?? []);
          const attachments = { ...s.attachments }; delete attachments[threadId];
          const outgoing = { ...s.outgoing }; delete outgoing[threadId];
          const errors = { ...s.errors }; delete errors[threadId];
          const busy = { ...s.busy }; delete busy[threadId];
          return { threads, items, moreItems, drafts, attachments, outgoing, errors, busy, selectedId: s.selectedId === threadId ? null : s.selectedId };
        });
        return;
      }
      case 'providers': {
        if (Array.isArray(event.providers)) set({ providers: event.providers, providersAt: Date.now() });
        return;
      }
      default:
        return;
    }
  },
});
});
}
export type ChatStore = ReturnType<typeof createChatStore>;

/** The chats of this computer. */
export const useChatStore = createChatStore({
  api,
  listen: take => {
    const subscribe = window.spalestudio?.onChatEvent;
    return typeof subscribe === 'function' ? subscribe(take) : null;
  },
  preferences: chatPreferencesHere,
  ofProject: true,
  providersKey: PROVIDERS_CACHE_KEY,
});

export const chatUsageOf = (thread: ChatThreadSummary | undefined): ChatUsage | null => thread?.usage ?? null;
