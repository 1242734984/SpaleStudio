import { api, useChatStore } from './chat-store';

// Stands in for src/renderer/lib/chat-host.ts in the web page's build (see WEB_STAND_INS in vite.renderer.config.ts):
// the conversation drawing asks it whose SpaleChat a thread is of, and the page draws agents, which are in none.

const host = { computer: '', computerId: '', store: useChatStore, api, saveAttachment: async () => { throw new Error('SpaleChat is unavailable in this window.'); } };
export const useChatHost = (): typeof host => host;
