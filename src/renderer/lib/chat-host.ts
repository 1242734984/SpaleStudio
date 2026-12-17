import { createContext, useContext } from 'react';
import type { MenuFile } from '../components/chat/ComposerMenu';
import { useChatStore, api, type ChatApi, type ChatStore } from '../stores/chat-store';
import { useCliAccountsStore, type CliAccountsStore } from '../stores/cli-accounts-store';
import { useUsageLimitsStore, type UsageLimitsStore } from '../stores/usage-limits-store';
import { chatPreferencesHere, type ChatPreferencesOf } from './chat-preferences';
import { chatFolder, resolveChatFolder } from './chat-folder';
import type { PickFolderOptions } from '../components/common/FolderPicker';
import { openNewSpaleChat, openSpaleChat } from './open-spale-chat';

/**
 * The computer whose chats SpaleChat shows. There is one SpaleChat: its page, list and composer are the same for
 * every computer and take what differs from here, so nothing of it is written twice. `hereChat` is this computer;
 * `lib/remote-chat-host.ts` makes the others.
 */
export interface ChatHost {
  /** The name that computer is saved under, empty for this one, and its id among the saved ones. */
  computer: string;
  computerId: string;
  store: ChatStore;
  api: ChatApi;
  preferences: ChatPreferencesOf;
  accounts: CliAccountsStore;
  limits: UsageLimitsStore;
  open: (id: string) => void;
  /** A chat with nothing in it, in `cwd` or where chats go: the one that is there already, else a new one. */
  startNew: (cwd?: string) => Promise<string | null>;
  folder: () => string;
  /** The folder a chat works in when none was chosen yet; asks the person when there is none. */
  resolveFolder: (startIn?: string | null, signal?: AbortSignal) => Promise<string | null>;
  pickFolder: (options: PickFolderOptions) => Promise<string | null>;
  findFiles: (root: string, query: string) => Promise<MenuFile[]>;
  saveAttachment: (threadId: string, attachment: { id: string; name: string }, path: string) => Promise<void>;
}

export const hereChat: ChatHost = {
  computer: '',
  computerId: '',
  store: useChatStore,
  api,
  preferences: chatPreferencesHere,
  accounts: useCliAccountsStore,
  limits: useUsageLimitsStore,
  open: (id) => openSpaleChat(id),
  startNew: (cwd) => openNewSpaleChat(cwd),
  folder: chatFolder,
  resolveFolder: resolveChatFolder,
  // Brought when it is used: every chat face asks for its host, and few of them ever pick a folder.
  pickFolder: async (options) => (await import('../components/common/FolderPicker')).pickFolder(options),
  findFiles: async (root, query) => await window.spalestudio.fsSearch?.(root, query) ?? [],
  saveAttachment: async (threadId, attachment, path) => { await api('saveAttachment', { id: threadId, attachmentId: attachment.id, path }); },
};

export const ChatHostContext = createContext<ChatHost>(hereChat);
export const useChatHost = (): ChatHost => useContext(ChatHostContext);
