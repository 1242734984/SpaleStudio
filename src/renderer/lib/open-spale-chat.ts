import { resolveChatPreferences, useChatPreferencesStore } from './chat-preferences';
import { useDestinationStore } from '../stores/destination-store';
import { useToastStore } from '../stores/toast-store';
import { lastChatAgent, sortedChatThreads, useChatStore } from '../stores/chat-store';
import { useFileExplorerStore } from '../stores/file-explorer-store';
import { chatFolder } from './chat-folder';
import { PARK_SPACE_SETUP_EVENT, useSpaceStageStore } from '../stores/space-stage-store';
import { flushAllAgentDrafts, hasUnsavedAgentDrafts, setAgentDraftCloseLocked } from '../components/terminal/agent-session-gui-drafts';

export const SPALE_CHAT_TAB = 'dock_spale_chat';
let navigationEpoch = 0;
let creationQueue: Promise<unknown> = Promise.resolve();

function showChat(): void {
  window.dispatchEvent(new Event(PARK_SPACE_SETUP_EVENT));
  useDestinationStore.getState().show('chat');
}

export function openSpaleChat(threadId?: string): void {
  navigationEpoch++;
  const store=useChatStore.getState();
  if(threadId!==undefined || store.pendingCreation!==null)store.select(threadId ?? store.selectedId);
  showChat();
}

/**
 * A chat with nothing in it, in `folder` or where chats go. One that is there already is opened again: a press on
 * "Chat" is not yet a chat, and each would otherwise leave an empty row behind.
 */
export function openNewSpaleChat(folder?: string): Promise<string | null> {
  const store = useChatStore.getState();
  const blank = store.pendingCreation === null ? store.blankChat(folder) : null;
  if (blank) { openSpaleChat(blank); return Promise.resolve(blank); }
  const selected = store.selectedId ? store.threads[store.selectedId] : undefined;
  const latest = sortedChatThreads(store.threads)[0];
  const cwd = folder || chatFolder() || useFileExplorerStore.getState().rootPath || selected?.cwd || latest?.cwd || '';
  const preferences = useChatPreferencesStore.getState().preferences;
  const preferred = lastChatAgent(store.threads, folder, store.selectedId);
  const epoch = ++navigationEpoch;
  store.beginCreation(epoch);
  showChat();
  const task = creationQueue.catch(() => undefined).then(async () => {
    try {
      const current = useChatStore.getState();
      const made = current.blankChat(folder);
      if (made) {
        if (epoch === navigationEpoch) current.finishCreation(epoch, made);
        return made;
      }
      const providers = current.providers.length ? current.providers : await current.loadProviders();
      const config = { ...resolveChatPreferences(preferences, providers, cwd, preferred), ...(folder ? { cwd: folder } : {}) };
      const created = await current.create(config);
      if (epoch === navigationEpoch && useDestinationStore.getState().open === 'chat' &&
          !useSpaceStageStore.getState().stage) useChatStore.getState().finishCreation(epoch,created.id);
      return created.id;
    } catch (error) {
      useToastStore.getState().addToast('error', `New chat: ${String((error as Error)?.message ?? error)}`);
      return null;
    } finally {
      useChatStore.getState().finishCreation(epoch);
    }
  });
  creationQueue = task;
  return task;
}

export async function closeSpaleChat(): Promise<boolean> {
  navigationEpoch++;
  setAgentDraftCloseLocked(true);
  try {
    await flushAllAgentDrafts();
    if (hasUnsavedAgentDrafts()) throw new Error('A draft is still waiting to be saved.');
  } catch (error) {
    setAgentDraftCloseLocked(false);
    useToastStore.getState().addToast('error', `SpaleChat stays open: a draft could not be saved. ${String((error as Error)?.message ?? error)}`);
    return false;
  }
  setAgentDraftCloseLocked(false);
  void useChatStore.getState().stopIdle();
  return true;
}
