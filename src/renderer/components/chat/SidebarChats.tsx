import { confirmChatDeletion } from '../../stores/chat-delete-confirmation-store';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { chatThreadStatusText, type ChatThreadSummary } from '../../../shared/chat-types';
import { ContextMenu } from '../common/ContextMenu';
import { KindMark } from '../layout/home-marks';
import { OpenMark, openMarkKind } from '../layout/open-marks';
import { api, chatProviderLabel, useChatStore, useListedChats } from '../../stores/chat-store';
import { useToastStore } from '../../stores/toast-store';
import { openNewSpaleChat, openSpaleChat } from '../../lib/open-spale-chat';
import { resolveChatFolder } from '../../lib/chat-folder';
import { useFileExplorerStore } from '../../stores/file-explorer-store';
import { SidebarBulkActionButton } from '../layout/SidebarBulkActionButton';
import { captureChatDeletionTargets, deleteCapturedChats } from '../../lib/bulk-chat-delete';
import { useProjectStore } from '../../stores/project-store';
import { useDestinationStore } from '../../stores/destination-store';
import { useThreadMarks, watchChatThreadMarks } from '../../lib/chat-thread-marks';
import { forgetChat, keptComputer, openThere, type ShownComputer } from '../../lib/other-spaces';
import { remoteChatHost } from '../../lib/remote-chat-host';
import { useRemoteStudio } from '../../stores/remote-studio-store';
import { ComputerMark, useFolded } from '../layout/SidebarComputers';
import type { OtherChat } from '../../../shared/types';
import './SidebarChats.css';



const TITLE_MAX = 160;
const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const deletionScope = () => JSON.stringify([
  useProjectStore.getState().currentProject?.metadata.id ?? null,
  useProjectStore.getState().currentFilePath,
  useProjectStore.getState().isSwitchingProject,
]);
const isActive = (t: Pick<ChatThreadSummary, 'status'>) => t.status === 'running' || t.status === 'waiting';
const NO_COMPUTERS: readonly ShownComputer[] = [];

/** Whose chats the rows under it are: this computer's, or another one's. A press folds them away. */
const ChatsOf: React.FC<{ name: string; count: number; state?: ShownComputer['state']; open: boolean; onFold: () => void; children?: React.ReactNode }> = ({ name, count, state, open, onFold, children }) => (
  <div className={`sb-chats-of${open && count > 0 ? ' is-open' : ''}`}>
    <button type="button" className="sb-chats-of-name" aria-expanded={count > 0 ? open : undefined} disabled={count === 0} onClick={onFold}
      title={count === 0 ? `No chats on ${name}` : open ? `Hide the chats on ${name}` : `Show the chats on ${name}`}>
      <ComputerMark state={state} size={13} />
      <span>{name}</span>
      {count > 0 && <span className="sb-computer-said">{count}</span>}
      {count > 0 && <ChevronRight size={12} strokeWidth={1.9} aria-hidden="true" />}
    </button>
    {children}
  </div>
);

const ChatThere: React.FC<{ computer: ShownComputer; chat: OtherChat; label: string; now: number; selected: boolean; busy: boolean; onDelete: () => void }> = ({ computer, chat, label, now, selected, busy, onDelete }) => {
  const thread = { status: chat.status ?? 'idle', hasContent: true, updatedAt: chat.updatedAt ?? now } as ChatThreadSummary;
  const working = isActive(thread);
  const status = chat.updatedAt === null && !working ? '' : chatThreadStatusText(thread, now);
  return (
    <div className="sb-chat-entry">
      <button type="button" className={`sb-chat-row${selected ? ' is-selected' : ''}`} aria-current={selected ? 'true' : undefined}
        aria-label={`${chat.title}, ${label}, on ${computer.name}${status ? `, ${status}` : ''}`} title={`${chat.title}\nOn ${computer.name}`}
        onClick={() => void openThere(computer, null, { kind: 'chat', id: chat.id })}
        onKeyDown={(event) => { if (event.key === 'Delete') { event.preventDefault(); onDelete(); } }}>
        <span className="sb-chat-mark" aria-hidden="true"><OpenMark kind={openMarkKind(chat.provider)} size={15} /></span>
        <span className="sb-chat-body">
          <span className="sb-chat-line">
            <strong>{chat.title}</strong>
            {status && <span className={`sb-chat-status${working ? ' is-active' : ''}${chat.status === 'error' ? ' is-failed' : ''}`}>{working && <i aria-hidden="true" />}{status}</span>}
          </span>
          <span className="sb-chat-meta">{label}</span>
        </span>
      </button>
      <button type="button" className="sb-chat-delete" aria-label={'Delete ' + chat.title} title="Delete chat" disabled={busy} onClick={onDelete}><Trash2 size={11} aria-hidden="true" /></button>
    </div>
  );
};

export const SidebarChats: React.FC<{ collapsed: boolean; computers?: readonly ShownComputer[] }> = ({ collapsed, computers = NO_COMPUTERS }) => {
  const threads = useChatStore(s => s.threads);
  const rows = useListedChats(useChatStore);
  const selectedId = useChatStore(s => s.selectedId);
  const chatVisible = useDestinationStore(s => s.open === 'chat');
  const providers = useChatStore(s => s.providers);
  const unseen = useThreadMarks(s => s.unseen);
  const active = useMemo(() => rows.filter(isActive).length, [rows]);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const wanted = query.trim().toLowerCase();
  const shownRows = useMemo(() => (wanted ? rows.filter(thread => thread.title.toLowerCase().includes(wanted)) : rows), [rows, wanted]);
  const others = useMemo(() => computers.filter((one) => one.state === 'on').map((computer) => ({
    computer, chats: (computer.chats ?? []).filter((chat) => !wanted || chat.title.toLowerCase().includes(wanted)),
  })), [computers, wanted]);
  const chatsThere = useMemo(() => computers.reduce((sum, one) => sum + (one.chats?.length ?? 0), 0), [computers]);
  const onPage = useRemoteStudio((s) => (s.computer && s.pick.kind === 'chat' ? `${s.computer.id} ${s.pick.id ?? ''}` : ''));
  const remotePage = useRemoteStudio((s) => s.computer !== null);
  const [isFolded, fold] = useFolded();
  const total = rows.length + chatsThere;
  const closeSearch = useCallback(() => { setSearching(false); setQuery(''); }, []);
  const [now, setNow] = useState(() => Date.now());
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);
  useEffect(() => {
    const store = useChatStore.getState();
    if (!store.listLoaded) void store.loadList();
    store.wire();
    watchChatThreadMarks();
    void store.loadProviders().catch(() => { });
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const newChat = useCallback(async () => {
    if (creating) return;
    setCreating(true);
    useRemoteStudio.getState().close();
    try {
      // The first chat asks where chats go; an empty one that is there already is only opened again.
      const folder = useChatStore.getState().blankChat() || await resolveChatFolder(useFileExplorerStore.getState().rootPath);
      if (folder) await openNewSpaleChat();
    } finally { setCreating(false); }
  }, [creating]);

  const deleteChats = useCallback(async (thread?: ChatThreadSummary) => {
    if (deletingRef.current || useProjectStore.getState().isSwitchingProject) return;
    const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    deletingRef.current = true;
    setDeleting(true);
    setMenu(null);
    const scope = deletionScope();
    let changed = false;
    const observe = () => { if (deletionScope() !== scope) changed = true; };
    const releaseProject = useProjectStore.subscribe(observe);
    const isCurrent = () => !changed && deletionScope() === scope;
    try {
      const targets = thread ? [{ id: thread.id }] : (await captureChatDeletionTargets(
        before => api('list', { limit: 200, ...(before ? { before } : {}) }), isCurrent,
      ));
      const result = await deleteCapturedChats(targets, {
        isCurrent,
        confirm: count => confirmChatDeletion(
          thread ? 'Delete chat' : 'Delete all chats',
          (thread ? 'Delete "' + thread.title + '"?' : 'Delete all ' + count + ' chats on this computer?')
            + ' Their agent processes will stop. Conversations, message history, drafts and attachments stored by Studio will be permanently deleted. This cannot be undone.',
          thread ? 'Delete' : 'Delete all',
        ),
        remove: id => useChatStore.getState().remove(id),
        errorFor: id => useChatStore.getState().errors[id],
      });
      if (result.error) useToastStore.getState().addToast('error',
        (result.deleted ? result.deleted + ' chats deleted. ' : '') + result.error);
    } catch (error) {
      useToastStore.getState().addToast('error', errorText(error));
    } finally {
      releaseProject();
      deletingRef.current = false;
      setDeleting(false);
      window.requestAnimationFrame(() => {
        if (!returnFocus?.isConnected || returnFocus.matches(':disabled') || document.querySelector('dialog:modal')) return;
        const focused = document.activeElement;
        if (focused === document.body || focused === document.documentElement || focused === returnFocus) returnFocus.focus({preventScroll:true});
      });
    }
  }, []);
  const remove = useCallback((thread: ChatThreadSummary) => deleteChats(thread), [deleteChats]);

  const deleteThere = useCallback(async (computer: ShownComputer, chat: OtherChat) => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      const saved = await keptComputer(computer);
      if (!saved || !await confirmChatDeletion('Delete chat', `Delete "${chat.title}" on ${computer.name}? Its agent process will stop. The conversation, message history and attachments stored by SpaleStudio there will be permanently deleted. This cannot be undone.`, 'Delete')) return;
      const { store } = remoteChatHost(saved);
      if (await store.getState().remove(chat.id)) forgetChat(computer.id, chat.id);
      else useToastStore.getState().addToast('error', store.getState().errors[chat.id] || `The chat on ${computer.name} could not be deleted.`);
    } catch (error) {
      useToastStore.getState().addToast('error', errorText(error));
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }, []);

  const beginRename = useCallback((thread: ChatThreadSummary) => setRenaming({ id: thread.id, value: thread.title }), []);
  const commitRename = useCallback(() => {
    if (!renaming) return;
    const { id, value } = renaming;
    setRenaming(null);
    const title = value.trim().slice(0, TITLE_MAX);
    const current = useChatStore.getState().threads[id];
    if (!title || !current || title === current.title) return;
    void useChatStore.getState().rename(id, title);
  }, [renaming]);

  if (collapsed) {
    return <>
      <div className="sb-head sb-head--rail sb-chats-rail">
        <button type="button" className="sb-rail-add sb-chats-rail-btn" aria-label={`Chats${rows.length ? ` (${rows.length})` : ''}`} title="Chats" onClick={() => openSpaleChat()}>
          <KindMark kind="chat" size={18} />
          {active > 0 && <span className="sb-chats-rail-dot" aria-hidden="true" />}
        </button>
      </div>
      <div className="sb-fill" aria-hidden="true" />
    </>;
  }

  const menuThread = menu ? threads[menu.id] : undefined;
  return <>
    <div className="sb-chats">
      <div className="sb-head">
        <div className="sb-head-title">
          <span className="sb-head-mark" aria-hidden="true"><KindMark kind="chat" size={15} /></span>
          <span className="sb-head-label">Chats</span>
          <span className="sb-head-count" aria-label={`${total} chats`}>{total}</span>
        </div>
        <div className="sb-head-actions">
          <button type="button" className="sb-head-btn" title="Find a chat" aria-label="Find a chat" aria-expanded={searching} onClick={() => { if (searching) closeSearch(); else setSearching(true); }}>
            <Search size={13} />
          </button>
          <SidebarBulkActionButton label="Delete all chats" disabled={deleting || rows.length === 0} onClick={() => { void deleteChats(); }} />
          <button type="button" className="sb-head-btn sb-head-add" title="New chat" aria-label="New chat" disabled={creating || deleting} onClick={() => { void newChat(); }}>
            <Plus size={14} />
          </button>
        </div>
      </div>
      {searching && <label className="sb-chat-search">
        <Search size={12} aria-hidden="true" />
        <input type="search" autoFocus value={query} placeholder="Find a chat" aria-label="Find a chat" spellCheck={false}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); closeSearch(); } }} />
      </label>}
      <nav className="sb-chat-list" aria-label="Chats">
        {others.length > 0
          ? (
            <ChatsOf name="This computer" count={shownRows.length} open={!isFolded('chats here')} onFold={() => fold('chats here')}>
              <button type="button" className="sb-head-btn sb-computer-act is-add" title="New chat on this computer" aria-label="New chat on this computer" disabled={creating || deleting}
                onClick={() => { void newChat(); }}><Plus size={13} /></button>
            </ChatsOf>
          )
          : rows.length === 0 && (
            <button type="button" className="sb-chat-first" disabled={creating || deleting} onClick={() => { void newChat(); }}>
              <span className="sb-chat-first-mark" aria-hidden="true"><KindMark kind="chat" size={15} /></span>
              <span><b>Start a chat</b><span>It stays here, with everything in it.</span></span>
            </button>
          )}
        {total > 0 && wanted && shownRows.length === 0 && others.every((one) => one.chats.length === 0) && <p className="sb-chat-empty">No chat matches that.</p>}
        {(others.length === 0 || !isFolded('chats here')) && shownRows.map(thread => {
          if (renaming?.id === thread.id) {
            return (
              <form key={thread.id} className="sb-chat-rename" aria-label={`Rename ${thread.title}`} onSubmit={event => { event.preventDefault(); commitRename(); }}>
                <input aria-label="Chat title" value={renaming.value} maxLength={TITLE_MAX} autoFocus spellCheck={false}
                  onChange={event => setRenaming({ id: thread.id, value: event.target.value })}
                  onFocus={event => event.currentTarget.select()}
                  onBlur={commitRename}
                  onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); setRenaming(null); } }} />
                <button type="submit" aria-label="Save chat title" disabled={!renaming.value.trim()} onMouseDown={event => event.preventDefault()}><Check size={12} /></button>
                <button type="button" aria-label="Cancel chat rename" onMouseDown={event => event.preventDefault()} onClick={() => setRenaming(null)}><X size={12} /></button>
              </form>
            );
          }
          const selected = chatVisible && !remotePage && thread.id === selectedId;
          const label = chatProviderLabel(providers, thread.provider);
          const working = isActive(thread);
          const failed = thread.status === 'error' && thread.hasContent;
          const done = thread.status === 'idle' && thread.hasContent && thread.id in unseen;
          const status = done ? 'Done' : chatThreadStatusText(thread, now);
          return (
            <div key={thread.id} className="sb-chat-entry">
            <button type="button"
              className={`sb-chat-row${selected ? ' is-selected' : ''}${menu?.id === thread.id ? ' has-menu' : ''}`}
              aria-current={selected ? 'true' : undefined} aria-haspopup="menu" aria-expanded={menu?.id === thread.id}
              aria-label={`${thread.title}, ${label}, ${status}`} title={`${thread.title} — right-click for actions`}
              onClick={() => { useRemoteStudio.getState().close(); openSpaleChat(thread.id); }}
              onDoubleClick={event => { event.preventDefault(); beginRename(thread); }}
              onContextMenu={event => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY, id: thread.id }); }}
              onKeyDown={event => {
                if (event.key === 'F2') { event.preventDefault(); beginRename(thread); }
                else if (event.key === 'Delete') { event.preventDefault(); void remove(thread); }
                else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                  event.preventDefault();
                  const rect = event.currentTarget.getBoundingClientRect();
                  setMenu({ x: rect.left + 24, y: rect.top + rect.height - 4, id: thread.id });
                }
              }}>
              <span className="sb-chat-mark" aria-hidden="true"><OpenMark kind={openMarkKind(thread.provider)} size={15} /></span>
              <span className="sb-chat-body">
                <span className="sb-chat-line">
                  <strong key={thread.title}>{thread.title}</strong>
                  <span className={`sb-chat-status${working ? ' is-active' : ''}${failed ? ' is-failed' : ''}${done ? ' is-done' : ''}`}>{working && <i aria-hidden="true" />}{status}</span>
                </span>
                <span className="sb-chat-meta">{label}</span>
              </span>
            </button>
            <button type="button" className="sb-chat-delete" aria-label={'Delete ' + thread.title} title="Delete chat"
              disabled={deleting} onClick={() => { void remove(thread); }}><Trash2 size={11} aria-hidden="true" /></button>
            </div>
          );
        })}
        {others.map(({ computer, chats }) => {
          const key = `chats ${computer.id}`;
          const open = !isFolded(key);
          return (
            <React.Fragment key={computer.id}>
              <ChatsOf name={computer.name} count={chats.length} state={computer.state} open={open} onFold={() => fold(key)}>
                <button type="button" className="sb-head-btn sb-computer-act is-add" title={`New chat on ${computer.name}`} aria-label={`New chat on ${computer.name}`}
                  onClick={() => void openThere(computer, null, { kind: 'new', what: 'chat' })}><Plus size={13} /></button>
              </ChatsOf>
              {open && chats.map((chat) => (
                <ChatThere key={chat.id} computer={computer} chat={chat} label={chatProviderLabel(providers, chat.provider ?? '')} now={now} selected={onPage === `${computer.id} ${chat.id}`}
                  busy={deleting} onDelete={() => { void deleteThere(computer, chat); }} />
              ))}
            </React.Fragment>
          );
        })}
      </nav>
    </div>
    <div className="sb-fill" aria-hidden="true" />
    {menu && menuThread && (
      <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
        { label: 'Rename…', icon: <Pencil size={13} />, onClick: () => beginRename(menuThread) },
        { label: 'Delete', icon: <Trash2 size={13} />, onClick: () => { void remove(menuThread); } },
      ]} />
    )}
  </>;
};
