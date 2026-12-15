import { forgetTerminalArchive } from '../lib/terminal-history';
import { forgetAgentGuiRequest } from '../lib/agent-session-input';
import { terminalArchiveId } from '../lib/terminal-io';
import { useToastStore } from './toast-store';
import { create } from 'zustand';
import type { TerminalSession, PanelNode, SplitDirection } from '../../shared/types';
import { endTerminalIO } from '../lib/terminal-io';
import { forgetTerminalLines } from '../lib/swarm/agent-focus';
import { captureMemory } from '../lib/memory/capture';
import { trackTerminalClose } from '../lib/terminal-close';
import { writeTerminal } from '../lib/terminal-input';
import { terminalNamedLike } from '../lib/terminal-names';
import { forgetAgentScreen } from '../lib/agent-screen';
interface TerminalStore {
  sessions: TerminalSession[];
  activeId: string | null;
  layout: PanelNode | null;
  fullscreenId: string | null;
  minimizedIds: Set<string>;
  draggingId: string | null;

  addSession: (session: TerminalSession, background?: boolean) => void;
  removeSession: (id: string) => void;
  closeSessionAndWait: (id: string) => Promise<void>;
  closeSessionsAndWait: (ids: readonly string[]) => Promise<void>;
  removeStoppedSessions: (sessions: readonly TerminalSession[]) => void;
  setActive: (id: string) => void;
  setLayout: (layout: PanelNode) => void;
  splitPanel: (targetId: string, direction: SplitDirection, newSession: TerminalSession) => void;
  toggleFullscreen: (id: string) => void;
  updateSessionConversation: (sessionId: string, conversationId: number) => void;
  minimizeSession: (id: string) => void;
  restoreSession: (id: string) => void;
  renameSession: (id: string, name: string) => boolean;
  setSessionCwd: (id: string, cwd: string) => void;
  toggleAutoAccept: (id: string) => void;
  setGuiMode: (id: string, guiMode: boolean) => void;
  setChatDeck: (places: Record<string, number | null>, faces?: Record<string, boolean>) => void;
  reorderSession: (fromIndex: number, toIndex: number) => void;
  setDraggingId: (id: string | null) => void;
  moveSessionToTarget: (draggedId: string, targetId: string) => void;
  moveSessionOrder: (id: string, direction: 'up' | 'down') => void;
}

function gridIds(sessions: TerminalSession[]): string[] {
  return sessions.filter((s) => !s.background).map((s) => s.id);
}

function createLeaf(terminalId: string): PanelNode {
  return { id: `panel_${terminalId}`, type: 'terminal', terminalId };
}

const AGENT_EXIT_GRACE_MS = 1200;
async function closeAgentPtyGently(id: string): Promise<void> {
  const write = () => {
    try { void Promise.resolve(writeTerminal(id, '\x03')).catch(() => {}); }
    catch { }
  };
  // Most agents leave at the second Ctrl+C: the rest of the grace is only for one that does not.
  await new Promise<void>(resolve => {
    const done = () => { window.clearTimeout(again); window.clearTimeout(grace); off?.(); resolve(); };
    const off = window.spalestudio.onTerminalExit?.(ended => { if (ended === id) done(); });
    const again = window.setTimeout(write, 250);
    const grace = window.setTimeout(done, AGENT_EXIT_GRACE_MS);
    write();
  });
  await window.spalestudio.terminalClose(id);
}

function insertSplit(
  node: PanelNode,
  targetTerminalId: string,
  direction: SplitDirection,
  newTerminalId: string
): PanelNode {
  if (node.type === 'terminal' && node.terminalId === targetTerminalId) {
    return {
      id: `split_${Date.now()}`,
      type: 'split',
      direction,
      children: [node, createLeaf(newTerminalId)],
      ratio: 0.5,
    };
  }

  if (node.type === 'split' && node.children) {
    return {
      ...node,
      children: node.children.map((child) =>
        insertSplit(child, targetTerminalId, direction, newTerminalId)
      ),
    };
  }

  return node;
}

function removeFromLayout(node: PanelNode, terminalId: string): PanelNode | null {
  if (node.type === 'terminal') {
    return node.terminalId === terminalId ? null : node;
  }

  if (node.type === 'split' && node.children) {
    const filtered = node.children
      .map((child) => removeFromLayout(child, terminalId))
      .filter(Boolean) as PanelNode[];

    if (filtered.length === 0) return null;
    if (filtered.length === 1) return filtered[0];

    return { ...node, children: filtered };
  }

  return node;
}

function findAllTerminalIds(node: PanelNode): string[] {
  if (node.type === 'terminal' && node.terminalId) return [node.terminalId];
  if (node.type === 'split' && node.children) {
    return node.children.flatMap(findAllTerminalIds);
  }
  return [];
}

let gridSplitSeq = 0;

function buildBalancedAxis(leaves: PanelNode[], direction: SplitDirection): PanelNode {
  if (leaves.length === 1) return leaves[0];
  const mid = Math.ceil(leaves.length / 2);
  const left = buildBalancedAxis(leaves.slice(0, mid), direction);
  const right = buildBalancedAxis(leaves.slice(mid), direction);
  return {
    id: `split_grid_${Date.now()}_${gridSplitSeq++}`,
    type: 'split',
    direction,
    children: [left, right],
    ratio: mid / leaves.length,
  };
}

export function buildGridLayout(ids: string[]): PanelNode {
  const leaves = ids.map(createLeaf);
  const n = leaves.length;
  if (n === 0) {
    return createLeaf('');
  }
  if (n === 1) return leaves[0];

  const PRESET_COLS: Record<number, number> = {
    2: 2,
    4: 2,
    6: 3,
    8: 4,
    10: 5,
    12: 4,
  };
  const cols = PRESET_COLS[n] ?? Math.ceil(Math.sqrt(n));

  const columns: PanelNode[][] = Array.from({ length: cols }, () => []);
  leaves.forEach((leaf, i) => {
    columns[i % cols].push(leaf);
  });

  const columnNodes = columns
    .filter((col) => col.length > 0)
    .map((col) => buildBalancedAxis(col, 'vertical'));

  return buildBalancedAxis(columnNodes, 'horizontal');
}

function retireTerminalSessions(state: TerminalStore, targets: readonly TerminalSession[]): Partial<TerminalStore> {
  const removed = state.sessions.filter(current => targets.some(target =>
    target.id === current.id && target.createdAt === current.createdAt));
  if (!removed.length) return state;
  const ids = new Set(removed.map(session => session.id));
  for (const session of removed) {
    // After this change of the store is done: what follows from it reads the store.
    queueMicrotask(() => forgetAgentScreen(session.id));
    if (session.type === 'agent' && session.agentId && session.cwd) {
      window.spalestudio.updateAgent(session.agentId, { lastCwd: session.cwd } as any).catch(() => {});
    }
    if (session.cwd) captureMemory('tile-close', {
      cwd: session.cwd, agent: session.cliId || 'terminal', session: session.id, text: session.name ?? '',
    });
    forgetAgentGuiRequest(session.id, session.archiveId);
    endTerminalIO(session.id);
  }
  const sessions = state.sessions.filter(session => !ids.has(session.id));
  const remainingIds = gridIds(sessions);
  return {
    sessions,
    layout: removed.some(session => !session.background)
      ? remainingIds.length ? buildGridLayout(remainingIds) : null : state.layout,
    activeId: !state.activeId || ids.has(state.activeId) ? remainingIds[0] ?? null : state.activeId,
    fullscreenId: state.fullscreenId && ids.has(state.fullscreenId) ? null : state.fullscreenId,
    minimizedIds: new Set([...state.minimizedIds].filter(id => !ids.has(id))),
    draggingId: state.draggingId && ids.has(state.draggingId) ? null : state.draggingId,
  };
}

export const useTerminalStore = create<TerminalStore>((set, get) => ({
  sessions: [],
  activeId: null,
  layout: null,
  fullscreenId: null,
  minimizedIds: new Set<string>(),
  draggingId: null,

  addSession: (session, background) => {
    if (background) {
      set({ sessions: [...get().sessions, { ...session, background: true }] });
      return;
    }

    const newSessions = [...get().sessions, session];
    set({
      sessions: newSessions,
      activeId: session.id,
      layout: buildGridLayout(gridIds(newSessions)),
    });
  },

  closeSessionAndWait: async (id) => {
    const session = get().sessions.find(s => s.id === id);
    if (!session) return;
    await trackTerminalClose(id, async () => {
      await (session.type === 'agent' ? closeAgentPtyGently(id) : window.spalestudio.terminalClose(id));
      set(state => retireTerminalSessions(state, [session]));
    });
  },

  removeStoppedSessions: (sessions) => set(state => retireTerminalSessions(state, sessions)),

  closeSessionsAndWait: async (ids) => {
    const selected = new Set(ids);
    const targets = get().sessions.filter(session => selected.has(session.id) && !session.chatOwned);
    const results = await Promise.allSettled(targets.map(session => trackTerminalClose(session.id, () =>
      session.type === 'agent' ? closeAgentPtyGently(session.id) : window.spalestudio.terminalClose(session.id))));
    const acknowledged = targets.filter((_, index) => results[index].status === 'fulfilled');
    set(state => retireTerminalSessions(state, acknowledged));
    const failed = results.find(result => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
  },

  removeSession: (id) => {
    const session = get().sessions.find(item => item.id === id);
    void trackTerminalClose(id, () => session?.type === 'agent'
      ? closeAgentPtyGently(id)
      : window.spalestudio.terminalClose(id)).catch(error => {
      console.error('[Terminal] Close failed:', error);
      useToastStore.getState().addToast('error', `Could not finish closing "${session?.name || 'Terminal'}": ${error instanceof Error ? error.message : String(error)}`);
    });
    if (session) set(state => retireTerminalSessions(state, [session]));
  },

  setActive: (id) => set({ activeId: id }),

  setLayout: (layout) => set({ layout }),

  splitPanel: (targetId, direction, newSession) => {
    const { layout } = get();
    if (!layout) return;

    set({
      sessions: [...get().sessions, newSession],
      activeId: newSession.id,
      layout: insertSplit(layout, targetId, direction, newSession.id),
    });
  },

  toggleFullscreen: (id) => {
    set((state) => ({
      fullscreenId: state.fullscreenId === id ? null : id,
    }));
  },

  updateSessionConversation: (sessionId, conversationId) => {
    set({
      sessions: get().sessions.map((s) =>
        s.id === sessionId ? { ...s, conversationId } : s
      ),
    });
  },

  minimizeSession: (id) => {
    const next = new Set(get().minimizedIds);
    next.add(id);
    const newActiveId = get().activeId === id ? null : get().activeId;
    let fallback = newActiveId;
    if (!fallback) {
      const visible = get().sessions.filter(s => !next.has(s.id));
      fallback = visible[0]?.id || null;
    }
    set({ minimizedIds: next, activeId: fallback });
  },

  restoreSession: (id) => {
    const next = new Set(get().minimizedIds);
    next.delete(id);
    set({ minimizedIds: next, activeId: id });
  },

  renameSession: (id, name) => {
    const sessions = get().sessions;
    const session = sessions.find((s) => s.id === id);
    if (!session) return false;
    if (terminalNamedLike(sessions, session, name)) {
      useToastStore.getState().addToast('error', `Another terminal in this workspace is already called "${name.trim()}". Choose a different name.`);
      return false;
    }
    set({
      sessions: sessions.map((s) =>
        s.id === id ? { ...s, name } : s
      ),
    });
    return true;
  },

  setSessionCwd: (id, cwd) => {
    set({
      sessions: get().sessions.map((s) =>
        s.id === id ? { ...s, cwd } : s
      ),
    });
  },

  toggleAutoAccept: (id) => {
    set({
      sessions: get().sessions.map((s) =>
        s.id === id ? { ...s, autoAccept: !s.autoAccept } : s
      ),
    });
  },

  setGuiMode: (id, guiMode) => {
    if (!get().sessions.some(s => s.id === id && !!s.guiMode !== guiMode)) return;
    set({ sessions: get().sessions.map(s => s.id === id ? { ...s, guiMode } : s) });
  },

  setChatDeck: (places, faces = {}) => {
    const changed = (s: TerminalSession) => (s.id in places && s.chatDeck !== (places[s.id] ?? undefined))
      || (s.id in faces && !!s.guiMode !== faces[s.id]);
    if (!get().sessions.some(changed)) return;
    set({ sessions: get().sessions.map(s => {
      if (!changed(s)) return s;
      const next = { ...s };
      if (s.id in places) { if (places[s.id] === null) delete next.chatDeck; else next.chatDeck = places[s.id]!; }
      if (s.id in faces) next.guiMode = faces[s.id];
      return next;
    }) });
  },

  reorderSession: (fromIndex, toIndex) => {
    const sessions = [...get().sessions];
    if (fromIndex < 0 || fromIndex >= sessions.length || toIndex < 0 || toIndex >= sessions.length) return;
    const [moved] = sessions.splice(fromIndex, 1);
    sessions.splice(toIndex, 0, moved);
    set({ sessions });
  },

  setDraggingId: (id) => set({ draggingId: id }),

  moveSessionToTarget: (draggedId, targetId) => {
    if (draggedId === targetId) { set({ draggingId: null }); return; }
    const sessions = [...get().sessions];
    const from = sessions.findIndex((s) => s.id === draggedId);
    if (from < 0) { set({ draggingId: null }); return; }
    const [moved] = sessions.splice(from, 1);
    const to = sessions.findIndex((s) => s.id === targetId);
    if (to < 0) { set({ draggingId: null }); return; }
    sessions.splice(to, 0, moved);
    set({
      sessions,
      activeId: draggedId,
      draggingId: null,
      layout: buildGridLayout(gridIds(sessions)),
    });
  },

  moveSessionOrder: (id, direction) => {
    const sessions = [...get().sessions];
    const visibleIdx: number[] = [];
    sessions.forEach((s, i) => { if (!s.background) visibleIdx.push(i); });
    const here = visibleIdx.findIndex((i) => sessions[i].id === id);
    if (here < 0) return;
    const there = direction === 'up' ? here - 1 : here + 1;
    if (there < 0 || there >= visibleIdx.length) return;

    const a = visibleIdx[here];
    const b = visibleIdx[there];
    [sessions[a], sessions[b]] = [sessions[b], sessions[a]];

    set({ sessions, layout: buildGridLayout(gridIds(sessions)) });
  },
}));

useTerminalStore.subscribe((state, previous) => {
  if (state.sessions === previous.sessions) return;
  const live = new Set(state.sessions.map(session => session.id));
  for (const session of previous.sessions) if (!live.has(session.id)) {
    forgetAgentGuiRequest(session.id, session.archiveId);
    forgetTerminalLines(session.id);
    endTerminalIO(session.id);
    forgetTerminalArchive(session.id);
    pendingScrollback.delete(session.id);
    pendingAdoptionRepaint.delete(session.id);
  }
});

import type { Terminal } from '@xterm/xterm';
import type { SerializeAddon } from '@xterm/addon-serialize';
export const terminalInstances = new Map<string, Terminal>();
export const terminalSerializeAddons = new Map<string, SerializeAddon>();

export const pendingScrollback = new Map<string, string>();

export const pendingAdoptionRepaint = new Set<string>();
