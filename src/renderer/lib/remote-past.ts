import { create } from 'zustand';

export interface RemotePast {
  conversation: string;
  state: 'loading' | 'ready' | 'failed';
  error: string;
}

/** By terminal: what is known here of the conversation its agent holds on another computer. */
export const useRemotePastStore = create<{ byId: Record<string, RemotePast> }>(() => ({ byId: {} }));

export const setRemotePast = (id: string, past: RemotePast | null): void => useRemotePastStore.setState((state) => {
  const byId = { ...state.byId };
  if (past) byId[id] = past; else delete byId[id];
  return { byId };
});
