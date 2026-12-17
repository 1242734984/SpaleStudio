import type { ChatAttachment } from '../../shared/chat-types';

// Stands in for src/renderer/stores/chat-store.ts in the web page's build (see WEB_STAND_INS in
// vite.renderer.config.ts). The conversation drawing imports that store for SpaleChat's own threads: retrying an
// answer and reading attachments. The page draws an agent's conversation, which has neither, so those paths are never
// taken; this keeps their imports whole without the app's native bridge.

export type ChatDraftAttachment = ChatAttachment & { previewUrl?: string; uploading?: boolean; uploadError?: string };

export async function api(_op: string, _input: Record<string, unknown>): Promise<Record<string, unknown>> {
  throw new Error('SpaleChat is unavailable in this window.');
}

export interface WebChatState {
  threads: Record<string, undefined>;
  providers: never[];
  busy: Record<string, undefined>;
  send: (threadId: string, text: string) => Promise<void>;
}

const state: WebChatState = { threads: {}, providers: [], busy: {}, send: async () => { throw new Error('SpaleChat is unavailable in this window.'); } };

export const useChatStore = Object.assign(<T>(select: (current: WebChatState) => T): T => select(state), {
  getState: (): WebChatState => state,
  subscribe: (_listener: () => void) => () => undefined,
});
