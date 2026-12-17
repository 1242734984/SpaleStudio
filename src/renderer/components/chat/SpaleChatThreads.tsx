import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { confirmChatDeletion } from '../../stores/chat-delete-confirmation-store';
import { chatProviderLabel, useListedChats } from '../../stores/chat-store';
import { useProjectStore } from '../../stores/project-store';
import { useToastStore } from '../../stores/toast-store';
import { deleteCapturedChats } from '../../lib/bulk-chat-delete';
import { useChatHost } from '../../lib/chat-host';
import { useThreadMarks, watchChatThreadMarks } from '../../lib/chat-thread-marks';
import { ThreadsPanel, ThreadsShell, adjacentThreadId, threadWalkOrder, type ThreadsMode } from './ChatThreads';
import { threadPill, type ThreadRow } from './chat-threads-model';


const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const deletionScope = (): string => JSON.stringify([
  useProjectStore.getState().currentProject?.metadata.id ?? null,
  useProjectStore.getState().currentFilePath,
  useProjectStore.getState().isSwitchingProject,
]);

export const SpaleChatThreads: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const host = useChatHost();
  const { store: useChatStore, open: openChat } = host;
  const threads = useListedChats(useChatStore);
  const selectedId = useChatStore(s => s.selectedId);
  const providers = useChatStore(s => s.providers);
  const listLoaded = useChatStore(s => s.listLoaded);
  const listError = useChatStore(s => s.listError);
  const pinned = useThreadMarks(s => s.pinned);
  const unseen = useThreadMarks(s => s.unseen);
  const grouping = useThreadMarks(s => s.grouping);
  const collapsed = useThreadMarks(s => s.collapsed);
  const docked = useThreadMarks(s => s.open);
  const [mode, setModeState] = useState<ThreadsMode>('drawer');
  const modeNow = useRef<ThreadsMode>('drawer');
  const [drawer, setDrawer] = useState(false);
  const [creating, setCreating] = useState(false);
  const busy = useRef({ creating: false, deleting: false });
  const chat = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const store = useChatStore.getState();
    store.wire();
    // Read and unread are marks of the chats on this computer; another one keeps its own.
    if (host.computer) return;
    watchChatThreadMarks();
    if (!store.listLoaded) void store.loadList();
  }, []);

  const setMode = useCallback((next: ThreadsMode) => { modeNow.current = next; setModeState(next); }, []);
  const open = mode === 'dock' ? docked : drawer;
  const setOpen = useCallback((next: boolean) => {
    if (modeNow.current === 'dock') useThreadMarks.getState().setOpen(next); else setDrawer(next);
  }, []);
  const focusComposer = useCallback(() => {
    window.requestAnimationFrame(() => chat.current?.querySelector<HTMLTextAreaElement>('textarea:not([readonly])')?.focus({ preventScroll: true }));
  }, []);
  const settle = useCallback(() => {
    if (modeNow.current === 'drawer') setDrawer(false);
    focusComposer();
  }, [focusComposer]);

  const rows = useMemo<ThreadRow[]>(() => threads.map(thread => {
    const active = thread.status === 'running' || thread.status === 'waiting';
    const isUnseen = thread.id in unseen && !active;
    return {
      id: thread.id, title: thread.title, provider: thread.provider, cwd: thread.cwd, updatedAt: thread.updatedAt,
      pill: threadPill(thread, isUnseen), pinned: thread.id in pinned, unread: isUnseen,
    };
  }), [threads, pinned, unseen]);
  const providerLabel = useCallback((provider: string) => chatProviderLabel(providers, provider), [providers]);

  const openThread = useCallback((id: string) => { openChat(id); settle(); }, [settle, openChat]);
  const newThread = useCallback(async (cwd?: string) => {
    if (busy.current.creating) return;
    busy.current.creating = true; setCreating(true);
    try {
      if (await host.startNew(cwd)) settle();
    } catch (error) {
      useToastStore.getState().addToast('error', `New thread: ${errorText(error)}`);
    } finally {
      busy.current.creating = false; setCreating(false);
    }
  }, [settle, host]);

  const remove = useCallback(async (id: string) => {
    const thread = useChatStore.getState().threads[id];
    if (!thread || busy.current.deleting || useProjectStore.getState().isSwitchingProject) return;
    busy.current.deleting = true;
    const scope = deletionScope();
    let changed = false;
    const observe = () => { if (deletionScope() !== scope) changed = true; };
    const releaseProject = useProjectStore.subscribe(observe);
    try {
      const result = await deleteCapturedChats([{ id }], {
        isCurrent: () => !changed && deletionScope() === scope,
        confirm: () => confirmChatDeletion('Delete thread',
          `Delete "${thread.title}"? Its agent process will stop. The conversation, message history, draft and attachments stored by Studio will be permanently deleted. This cannot be undone.`, 'Delete'),
        remove: target => useChatStore.getState().remove(target),
        errorFor: target => useChatStore.getState().errors[target],
      });
      if (result.error) useToastStore.getState().addToast('error', result.error);
      else if (result.deleted) useThreadMarks.getState().forget(id);
    } catch (error) {
      useToastStore.getState().addToast('error', errorText(error));
    } finally {
      releaseProject();
      busy.current.deleting = false;
    }
  }, []);

  const step = useCallback((direction: 'previous' | 'next') => {
    const marks = useThreadMarks.getState();
    const next = adjacentThreadId(threadWalkOrder(rows, marks.grouping, marks.collapsed), useChatStore.getState().selectedId, direction);
    if (next) { openChat(next); focusComposer(); }
  }, [rows, focusComposer, openChat]);

  const swap = useRef<{ id: string | null; phase: '' | 'a' | 'b' }>({ id: selectedId, phase: '' });
  if (swap.current.id !== selectedId) swap.current = { id: selectedId, phase: swap.current.phase === 'a' ? 'b' : 'a' };

  const marks = useThreadMarks.getState();
  return (
    <ThreadsShell layout="auto" open={open} onOpenChange={setOpen} onModeChange={setMode} label="Threads" rows={rows} onStep={step} onNew={() => { void newThread(); }}
      panel={<ThreadsPanel label="Threads" rows={rows} selectedId={selectedId} grouping={grouping} collapsed={collapsed} providerLabel={providerLabel}
        loading={!listLoaded} error={listError} onRetry={() => { void useChatStore.getState().loadList(); }}
        emptyText="No threads yet. Start one and it stays here." creating={creating}
        onOpen={openThread} onGrouping={marks.setGrouping} onToggleGroup={marks.toggleCollapsed} onClose={() => setOpen(false)}
        onNew={cwd => { void newThread(cwd); }} onRename={(id, title) => { void useChatStore.getState().rename(id, title); }}
        onDelete={id => { void remove(id); }} onPin={marks.togglePin} onMarkUnread={marks.markUnseen} />}>
      <div ref={chat} className="cth-swap" data-swap={swap.current.phase || undefined}>{children}</div>
    </ThreadsShell>
  );
};
