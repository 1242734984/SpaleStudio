import { beginChatPreferenceChange, rememberChatFolder, useChatPreferencesStore } from './chat-preferences';
import { useSettingsStore } from '../stores/settings-store';
import { DEFAULT_SETTINGS } from '../../shared/constants';


let activeFolderSelections=0;
export function chatFolderSelectionPending():boolean {return activeFolderSelections>0;}
export function chatFolder(): string {
  const state = useChatPreferencesStore.getState();
  if (state.preferences.folder) return state.preferences.folder;
  return useSettingsStore.getState().settings.chat?.folder ?? DEFAULT_SETTINGS.chat?.folder ?? '';
}

export async function setChatFolder(folder: string): Promise<void> {
  rememberChatFolder(folder);
  try {
    await useSettingsStore.getState().updateSettings({ chat: { folder } });
  } catch (error) {
    console.warn("[chat] the chats folder could not be saved to settings:", error);
  }
}

export async function chooseChatFolder(startIn?: string | null, signal?: AbortSignal): Promise<string | null> {
  activeFolderSelections++;
  const change = beginChatPreferenceChange();
  const request = new AbortController();
  const abort = () => request.abort();
  const current = () => !request.signal.aborted;
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  try {
    if (!current()) return null;
    // Brought when it is used: every chat face asks where chats go, and few of them ever pick a folder.
    const { pickFolder } = await import('../components/common/FolderPicker');
    if (!current()) return null;
    const folder = await pickFolder({
      title: 'Where should your chats live?',
      confirmLabel: 'Use this folder',
      key: 'chatHome',
      startIn: startIn || chatFolder() || null,
    });
    if (!folder || !current()) return null;
    rememberChatFolder(folder, change);
    return folder;
  } finally {
    activeFolderSelections--;
    signal?.removeEventListener('abort', abort);
  }
}

export async function resolveChatFolder(startIn?: string | null, signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) return null;
  const saved = chatFolder();
  if (saved) return saved;
  return chooseChatFolder(startIn, signal);
}
