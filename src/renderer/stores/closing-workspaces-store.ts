import { create } from 'zustand';

/**
 * Workspaces the person closed or deleted whose programs are still being ended. They are gone from the screen at
 * once: the sidebar leaves them out and the work area shows nothing of them. They stay open underneath, with their
 * terminals, until every program in them has ended; one that does not end brings its workspace back.
 */
interface ClosingWorkspaces {
  /** The name of each, by the key of its open row (`OpenEntry.key`). */
  names: Record<string, string>;
}
export const useClosingWorkspacesStore = create<ClosingWorkspaces>(() => ({ names: {} }));

export function workspaceLeaves(entryKey: string, name: string): void {
  useClosingWorkspacesStore.setState((state) => ({ names: { ...state.names, [entryKey]: name } }));
}
export function workspaceLeft(entryKey: string): void {
  useClosingWorkspacesStore.setState((state) => {
    if (!(entryKey in state.names)) return state;
    const names = { ...state.names };
    delete names[entryKey];
    return { names };
  });
}
