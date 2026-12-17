import { create } from 'zustand';
import type { ChatPermissionMode, ChatProviderCapabilities, ChatThreadConfig } from '../../shared/chat-types';

type ProviderPreferences = Partial<Pick<ChatThreadConfig, 'model' | 'effort' | 'mode' | 'plan'>>;
export interface ChatPreferences { version: 1; provider?: string; folder?: string; providers: Record<string, ProviderPreferences> }
export type ChatPreferencePatch = Partial<Pick<ChatThreadConfig, 'provider' | 'model' | 'effort' | 'mode' | 'plan' | 'cwd'>>;
export interface ChatPreferenceChange { order: number }
const empty = (): ChatPreferences => ({ version: 1, providers: {} });
const modes = new Set<ChatPermissionMode>(['ask', 'acceptEdits', 'fullAccess', 'readOnly']);
const providerId = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9_-]{1,64}$/i.test(v);
const token = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && !/[\s\x00-\x1f\x7f]/.test(v);
const folder = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 4096 && !/[\x00-\x1f\x7f]/.test(v);
const STORAGE_KEY = 'spalestudio.chat-preferences.v1';

export function parseChatPreferences(value: unknown): ChatPreferences {
  if (!value || typeof value !== 'object') return empty();
  const v = value as Record<string, unknown>;
  if (v.version !== 1) return empty();
  const result = empty();
  if (providerId(v.provider)) result.provider = v.provider;
  if (folder(v.folder)) result.folder = v.folder;
  if (v.providers && typeof v.providers === 'object' && !Array.isArray(v.providers)) {
    for (const [id, raw] of Object.entries(v.providers).slice(0, 64)) {
      if (!providerId(id) || id === '__proto__' || !raw || typeof raw !== 'object') continue;
      const row = raw as Record<string, unknown>, next: ProviderPreferences = {};
      if (row.model === null || token(row.model, 256)) next.model = row.model as string | null;
      if (row.effort === null || token(row.effort, 64)) next.effort = row.effort as string | null;
      if (modes.has(row.mode as ChatPermissionMode)) next.mode = row.mode as ChatPermissionMode;
      if (typeof row.plan === 'boolean') next.plan = row.plan;
      result.providers[id] = next;
    }
  }
  return result;
}

export function resolveChatPreferences(preferences: ChatPreferences, providers: readonly ChatProviderCapabilities[], cwd: string, preferred?: string | null, exactProvider?: string): ChatThreadConfig {
  const capable = providers.filter(p => p.installed && p.modes.length > 0);
  const desired = exactProvider ?? preferences.provider ?? preferred;
  const provider = capable.find(p => p.provider === desired) ?? capable.find(p => p.provider === preferred) ?? capable[0]
    ?? providers.find(p => p.provider === desired) ?? providers[0];
  const id = provider?.provider ?? desired ?? 'claude';
  const saved = preferences.providers[id] ?? {};
  const model = saved.model && provider?.models.some(m => m.id === saved.model) ? saved.model : null;
  const modelValid = saved.model === undefined || saved.model === null || saved.model === model;
  const selectedModel = provider?.models.find(m => m.id === model) ?? provider?.models.find(m => m.isDefault) ?? provider?.models[0];
  const effort = modelValid && saved.effort && selectedModel?.efforts.some(e => e.id === saved.effort) ? saved.effort : null;
  return { provider: id, cwd: preferences.folder ?? cwd, model, effort,
    mode: saved.mode && provider?.modes.includes(saved.mode) ? saved.mode : provider?.modes[0] ?? 'ask',
    plan: !!saved.plan && !!provider?.supportsPlan };
}

/** What a person last chose for a new chat, kept under one key: each computer whose chats are used here has its own. */
export function createChatPreferences(storageKey: string) {
  let order = 0;
  const applied = new Map<string, number>();
  function storedPreferences(): ChatPreferences {
    try { return parseChatPreferences(JSON.parse(localStorage.getItem(storageKey) ?? 'null')); } catch { return empty(); }
  }

  const useChatPreferencesStore = create<{ preferences: ChatPreferences; error: string }>(() => ({
    preferences: storedPreferences(), error: '',
  }));

  function beginChatPreferenceChange(): ChatPreferenceChange {
    return { order: ++order };
  }
  function chatPreferenceOrder(): number { return order; }
  function isLatestChatPreferenceChange(change: ChatPreferenceChange): boolean {
    return change.order === order;
  }

  function preferredChatConfig(providers: readonly ChatProviderCapabilities[], cwd: string, preferred?: string | null): ChatThreadConfig {
    return resolveChatPreferences(useChatPreferencesStore.getState().preferences, providers, cwd, preferred);
  }
  function chatConfigForProvider(providers: readonly ChatProviderCapabilities[], provider: string, cwd: string): ChatThreadConfig {
    return resolveChatPreferences(useChatPreferencesStore.getState().preferences, providers, cwd, provider, provider);
  }

  function rememberChatPreferences(provider: string, patch: ChatPreferencePatch, providers: readonly ChatProviderCapabilities[], change = beginChatPreferenceChange()): void {
    const state = useChatPreferencesStore.getState();
    const cap = providers.find(p => p.provider === provider && p.installed && p.modes.length > 0);
    const current = state.preferences;
    const next: ChatPreferences = { ...current, providers: { ...current.providers } };
    const row = { ...current.providers[provider] };
    let changed = false;
    const apply = (key: string, write: () => void) => {
      if ((applied.get(key) ?? -1) > change.order) return;
      applied.set(key, change.order); write(); changed = true;
    };
    if (cap) {
      apply('provider', () => { next.provider = provider; });
      if (patch.model === null || (token(patch.model, 256) && cap.models.some(m => m.id === patch.model))) {
        apply(provider + ':model', () => { row.model = patch.model; });
      }
      const model = row.model ? cap.models.find(m => m.id === row.model) : cap.models.find(m => m.isDefault) ?? cap.models[0];
      if (patch.effort === null || (token(patch.effort, 64) && model?.efforts.some(e => e.id === patch.effort))) {
        apply(provider + ':effort', () => { row.effort = patch.effort; });
      }
      if (patch.mode && cap.modes.includes(patch.mode)) apply(provider + ':mode', () => { row.mode = patch.mode; });
      if (typeof patch.plan === 'boolean' && (!patch.plan || cap.supportsPlan)) apply(provider + ':plan', () => { row.plan = patch.plan; });
      next.providers[provider] = row;
    }
    if (folder(patch.cwd)) apply('folder', () => { next.folder = patch.cwd; });
    if (!changed) return;
    let error = '';
    try { localStorage.setItem(storageKey, JSON.stringify(next)); }
    catch { error = 'Chat settings could not be remembered on this computer.'; }
    useChatPreferencesStore.setState({ preferences: next, error });
  }

  function rememberChatFolder(cwd: string, change = beginChatPreferenceChange()): void {
    rememberChatPreferences('', { cwd }, [], change);
  }
  return {
    useChatPreferencesStore, beginChatPreferenceChange, chatPreferenceOrder, isLatestChatPreferenceChange, preferredChatConfig, chatConfigForProvider, rememberChatPreferences, rememberChatFolder,
  };
}
export type ChatPreferencesOf = ReturnType<typeof createChatPreferences>;

/** Those of this computer. */
export const chatPreferencesHere = createChatPreferences(STORAGE_KEY);
export const {
  useChatPreferencesStore, beginChatPreferenceChange, chatPreferenceOrder, isLatestChatPreferenceChange, preferredChatConfig, chatConfigForProvider, rememberChatPreferences, rememberChatFolder,
} = chatPreferencesHere;
