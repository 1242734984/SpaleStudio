import React from 'react';
import { ChatHostContext, hereChat, useChatHost, type ChatHost } from '../../lib/chat-host';
import { ChatPane } from '../chat/ChatPane';
import { SpaleChatThreads } from '../chat/SpaleChatThreads';

const Page: React.FC = () => {
  const { store } = useChatHost();
  const selectedId = store(s => s.selectedId);
  return <SpaleChatThreads><ChatPane threadId={selectedId} onCreated={id => store.getState().select(id)} /></SpaleChatThreads>;
};

/** SpaleChat: the chats of this computer, or of the one `host` is. */
export const SpaleChatPanel: React.FC<{ restoreThreadId?: string; host?: ChatHost }> = ({ host = hereChat }) => (
  <ChatHostContext.Provider value={host}><Page key={host.computerId} /></ChatHostContext.Provider>
);
